/**
 * S10: the first-run setup wizard for a new hotel (owner or manager, cloud and offline) and its spreadsheet import.
 * The wizard's own steps use the existing Admin endpoints (/setup/rooms…, /pos/admin…); this controller adds what they
 * lack: where the hotel stands, which steps were done or skipped (resumable), and importing from an .xlsx / .csv with a
 * preview that names every bad row, then all or nothing: rooms, the menu, stock, guests, and from the program the hotel
 * used before, its reservations and old bills (D-100). Every list also exports as the same sheet.
 */
import { Body, Controller, Get, HttpCode, Inject, Injectable, Param, Post, Query, Req as R, Res, type CanActivate, type ExecutionContext } from '@nestjs/common';
import { audit, emit, withTenant, type Db, type Tx } from '@pahuna/db';
import {
  checkBillSheet, checkBookingSheet, checkGuestSheet, checkMenuSheet, checkRoomSheet, checkStockSheet, hasModule, IMPORT_COLUMNS, istDate, posDay, SETUP_STEP_MODULE, SETUP_STEPS,
  SetupProgressInput, type BillImportRow, type BookingImportRow, type GuestImportRow, type ImportKind, type ImportResult, type MenuImportRow, type RoomImportRow, type RowError,
  type SetupStep, type StockImportRow,
} from '@pahuna/domain';
import { sql } from 'drizzle-orm';
import type { FastifyReply } from 'fastify';
import { z } from 'zod';
import { DB, fail, parse, type Req } from '../common.js';
import { billKeys, bookingClashes, bookingFacts, exportRows, saveBills, saveBookings } from './moving.js';
import { readSheet, SheetError, writeCsv, writeXlsx } from './sheets.js';

const BOSSES = ['owner', 'manager'];
const boss = (req: Req) => { if (!BOSSES.includes(req.user!.role)) fail(403, 'role_not_allowed', 'The owner or a manager sets up the hotel.'); };
/** What each import needs in the plan: rooms, guests and bookings the hotel side, the menu and stock the restaurant; old bills any. */
const KIND_MODULE: Record<ImportKind, 'rooms' | 'rest' | null> = { rooms: 'rooms', guests: 'rooms', bookings: 'rooms', menu: 'rest', stock: 'rest', bills: null };
const kindOf = (req: Req, k: string): ImportKind => {
  if (!(k in KIND_MODULE)) return fail(404, 'not_found', 'Import rooms, the menu, stock, guests, bookings or old bills.');
  const kind = k as ImportKind, m = KIND_MODULE[kind];
  if (m && !hasModule(req.tenant!.plan, m)) return fail(403, 'module_not_in_plan', 'This is not part of your plan. Ask Cynatech to add it.');
  return kind;
};
/** Lists of people's details leave only with the owner (like "Download all my data"); the rest with the owner or a manager. */
const OWNER_EXPORT: ImportKind[] = ['guests', 'bookings', 'bills'];
const SHEET_NAME: Record<ImportKind, string> = { rooms: 'Rooms', menu: 'Menu', stock: 'Stock', guests: 'Guests', bookings: 'Bookings', bills: 'Bills' };
const HELP: Record<ImportKind, string[]> = {
  rooms: ['One line per room. Replace the three example lines with your rooms.', 'Room type: the same name for every room of that type (Deluxe, Suite…).',
    'Rates: rupees per night. Room only (EP) is needed for each new room type; with breakfast (CP) and with breakfast and dinner (MAP) are optional.',
    'Put the rates on the first line of each type; later lines of that type can leave them empty.', 'Max guests: 1 to 12 (2 when empty). Floor: any short text, like 1 or G.',
    'A room list exported from your old hotel software also works: Room No, Room Type, Rack Rate, Max Adult are understood.',
    'Then in Pahuna: Setup → Import from Excel → choose this file → check the preview → Import.'],
  menu: ['One line per dish. Replace the three example lines with your menu.', 'Category: Starters, Main course, Breads… (created if new).',
    'Price: rupees, before GST. Veg: yes or no (Veg / Non Veg / Egg also work).', 'Kitchen station: where the KOT goes (Tandoor, Main kitchen…); created if new, the first station when empty.',
    'Short code: up to 6 letters or digits for quick search (optional).',
    'A menu exported from your old billing software also works: Category Name, Item Name, Item Type, Price are understood.',
    'Then in Pahuna: Setup → Import from Excel → choose this file → check the preview → Import.'],
  stock: ['One line per stock item. Replace the three example lines with yours.', 'Unit: kg, g, litre, ml, pcs, packet or dozen (Kgs, Ltr, Nos also work).',
    'In stock now: what is on the shelf today; it becomes the opening stock. Running low at: you get an alert at or below it (optional).',
    'Price per unit: rupees per kg / litre / piece, before GST (optional).', 'Then in Pahuna: Restaurant → Stock → Import from Excel.'],
  guests: ['One line per guest: the name, and the mobile, email and city if you have them.', 'Only these are brought in: no ID numbers, no addresses.',
    'A guest whose mobile is already in Pahuna is left out. Mobiles are cleaned (+91, 0 and spaces removed).',
    'A guest list exported from your old hotel software also works: Guest Name, Mobile No, Email ID, City are understood.',
    'Then in Pahuna: Guests → Import from Excel.'],
  bookings: ['Bookings still to come, from your old software: one line per room booked. Replace the three example lines.',
    'Dates: 15/12/2026 (day first), 2026-12-15 or 15-Dec-2026. Give the departure date or the number of nights.',
    'Room type: exactly as in Pahuna (set up your rooms first). Room number: only if the room is already chosen.',
    'Meal plan: EP, CP or MAP (EP when empty). Rate per night: rupees; empty takes the room type\'s price in Pahuna.',
    'Advance paid: what the guest already paid in the old software. It shows on the bill as "Paid before Pahuna" and is not counted as today\'s money.',
    'Stays already over, and guests already in the hotel, are left out: check those guests in at the desk.',
    'Old booking number: a booking brought in once is left out the next time, so the same file can be imported again.',
    'Then in Pahuna: Bookings → Import from Excel.'],
  bills: ['Your old software\'s bill register (bill-wise, one line per bill). Replace the three example lines.',
    'Bill date: 02/11/2026 (day first), 2026-11-02 or 02-Nov-2026. Amounts in rupees; a credit note or refund can be negative.',
    'Old bills are kept as a record to look up, print and export. They keep their own numbers and are not part of Pahuna\'s GST reports: they were filed from the old software.',
    'A bill brought in once (same number and date) is left out the next time. Up to 5,000 bills in one file.',
    'Then in Pahuna: Billing → Old bills → Import from Excel.'],
};

interface Counts { types: number; rooms: number; outlets: number; tables: number; stations: number; items: number; printers: number; staff: number }
async function counts(tx: Tx): Promise<Counts> {
  const r = (await tx.execute(sql`select
    (select count(*)::int from room_type where active) as types, (select count(*)::int from room where active) as rooms,
    (select count(*)::int from outlet where active) as outlets, (select count(*)::int from dining_table where active) as tables,
    (select count(*)::int from station where active) as stations, (select count(*)::int from menu_item where active) as items,
    (select count(*)::int from printer where active) as printers, (select count(*)::int from app_user where status <> 'removed' and role <> 'owner') as staff`)).rows[0] as unknown as Counts;
  return r;
}
const autoDone = (c: Counts): Record<SetupStep, boolean> => ({
  types: c.types > 0, rooms: c.rooms > 0, restaurant: c.outlets > 0 && c.tables > 0, menu: c.items > 0, printers: c.printers > 0, staff: c.staff > 0,
});
/** The wizard runs while a Rooms hotel has no rooms or a Restaurant hotel has no menu, and nobody closed it. */
export const setupNeeded = (plan: Parameters<typeof hasModule>[0], c: Counts) => (hasModule(plan, 'rooms') && c.rooms === 0) || (hasModule(plan, 'rest') && c.items === 0);

/**
 * Managers may use the rooms and restaurant setup endpoints while the setup wizard is still open (a new hotel), so the
 * person setting up need not be the owner; once the owner closes it (or everything is set up), those settings are the
 * owner's again (D-81).
 */
@Injectable()
export class SetupGuard implements CanActivate {
  constructor(@Inject(DB) private readonly db: Db) {}
  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const req = ctx.switchToHttp().getRequest<Req>();
    if (req.user?.role !== 'manager') return true;
    const open = await withTenant(this.db, req.tenant!.id, async tx => {
      const s = (await tx.execute(sql`select setup_steps from property_setting`)).rows[0] as { setup_steps: Record<string, string> } | undefined;
      return !s?.setup_steps?.closed && setupNeeded(req.tenant!.plan, await counts(tx));
    });
    if (!open) return fail(403, 'owner_only', 'Only the owner changes this now. Managers help only while the hotel is first set up.');
    return true;
  }
}

const ImportInput = z.object({
  fileName: z.string().trim().min(1).max(200),
  data: z.string().max(1_000_000, 'This file is too large. Keep it under 700 KB (about 5,000 rows).'),
  commit: z.boolean().default(false),
}).strict();

@Controller('setup')
export class SetupWizardController {
  constructor(@Inject(DB) private readonly db: Db) {}

  @Get('wizard')
  wizard(@R() req: Req) {
    boss(req);
    const plan = req.tenant!.plan;
    return withTenant(this.db, req.tenant!.id, async tx => {
      const c = await counts(tx), done = autoDone(c);
      const saved = ((await tx.execute(sql`select setup_steps from property_setting`)).rows[0] as { setup_steps: Record<string, string> } | undefined)?.setup_steps ?? {};
      const steps = SETUP_STEPS.filter(s => { const m = SETUP_STEP_MODULE[s]; return !m || hasModule(plan, m); })
        .map(step => ({ step, state: done[step] ? 'done' : saved[step] === 'skipped' ? 'skipped' : saved[step] === 'done' ? 'done' : 'open' }));
      return { needed: setupNeeded(plan, c), closed: !!saved.closed, steps, counts: c, canInvite: req.user!.role === 'owner' };
    });
  }

  /** Mark a step done, skipped or open again; or close the wizard (the owner, or a manager once nothing is missing). */
  @Post('wizard') @HttpCode(200)
  progress(@R() req: Req, @Body() body: unknown) {
    boss(req);
    const close = (body as { close?: unknown } | null)?.close === true;
    const p = close ? null : parse(SetupProgressInput, body);
    return withTenant(this.db, req.tenant!.id, async tx => {
      const patch = close ? { closed: new Date().toISOString() } : { [p!.step]: p!.state };
      await tx.execute(sql`insert into property_setting (property_id, setup_steps) values (current_property_id(), ${JSON.stringify(patch)}::jsonb)
        on conflict (property_id) do update set setup_steps = property_setting.setup_steps || excluded.setup_steps, updated_at = now()`);
      await audit(tx, { actorId: req.user!.id, actorLabel: req.user!.name, action: close ? 'setup.wizard_closed' : 'setup.wizard_step', data: patch });
      return { ok: true };
    });
  }

  /** The template to fill: .xlsx (with a help sheet) or .csv, headings in English or Hindi. */
  @Get('import/:kind/template')
  template(@R() req: Req, @Param('kind') k: string, @Query('format') format: string | undefined, @Query('lang') lang: string | undefined, @Res({ passthrough: true }) reply: FastifyReply) {
    boss(req);
    const kind = kindOf(req, k), hi = lang === 'hi', cols = IMPORT_COLUMNS[kind];
    const rows = [cols.map(c => (hi ? c.hi : c.en)), ...[0, 1, 2].map(i => cols.map(c => c.example[i] ?? ''))];
    const name = `pahuna-${kind}-template`;
    if (format === 'csv') {
      reply.header('content-type', 'text/csv; charset=utf-8').header('content-disposition', `attachment; filename="${name}.csv"`);
      return writeCsv(rows);
    }
    reply.header('content-type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet').header('content-disposition', `attachment; filename="${name}.xlsx"`);
    return Buffer.from(writeXlsx([{ name: SHEET_NAME[kind], rows }, { name: 'How to fill', rows: [['How to fill this sheet'], ...HELP[kind].map(h => [h])] }]));
  }

  /** The hotel's own list as the same sheet the import reads: to keep, to check, or to take to another program. */
  @Get('export/:kind')
  async export(@R() req: Req, @Param('kind') k: string, @Query('lang') lang: string | undefined, @Res({ passthrough: true }) reply: FastifyReply) {
    boss(req);
    const kind = kindOf(req, k);
    if (OWNER_EXPORT.includes(kind) && (req.user!.role !== 'owner' || req.user!.support)) return fail(403, 'role_not_allowed', 'Only the owner can export lists of guests, bookings or bills.');
    const hi = lang === 'hi', cols = IMPORT_COLUMNS[kind];
    const rows = await withTenant(this.db, req.tenant!.id, async tx => {
      const r = await exportRows(tx, kind);
      await audit(tx, { actorId: req.user!.id, actorLabel: req.user!.name, action: 'data.export_list', data: { kind, rows: r.length } });
      return r;
    });
    reply.header('content-type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
      .header('content-disposition', `attachment; filename="${req.tenant!.slug}-${kind}-${istDate()}.xlsx"`);
    return Buffer.from(writeXlsx([{ name: SHEET_NAME[kind], rows: [cols.map(c => (hi ? c.hi : c.en)), ...rows] }]));
  }

  /**
   * Preview (commit: false) or import (commit: true). The file arrives as base64. Every problem is listed by line in
   * plain words; with any problem nothing is imported, and the import itself is one transaction.
   */
  @Post('import/:kind') @HttpCode(200)
  async import(@R() req: Req, @Param('kind') k: string, @Body() body: unknown) {
    boss(req);
    const kind = kindOf(req, k), input = parse(ImportInput, body);
    let table: string[][];
    try { table = readSheet(input.fileName, Buffer.from(input.data, 'base64')); }
    catch (e) { return fail(422, 'unreadable', e instanceof SheetError ? e.message : 'This file could not be read. Save it as .xlsx or .csv and try again.'); }
    const today = istDate();
    return withTenant(this.db, req.tenant!.id, async tx => {
      const r: ImportResult<unknown> & { knownTypes?: string[] } = kind === 'rooms' ? await this.checkRooms(tx, table) : kind === 'menu' ? await this.checkMenu(tx, table)
        : kind === 'stock' ? checkStockSheet(table, { names: ((await tx.execute(sql`select name_en from stock_item where active`)).rows as { name_en: string }[]).map(x => x.name_en) })
        : kind === 'bookings' ? checkBookingSheet(table, await bookingFacts(tx, today))
        : kind === 'bills' ? checkBillSheet(table, { today, keys: await billKeys(tx) })
        : checkGuestSheet(table, { mobiles: ((await tx.execute(sql`select distinct phone from guest where phone is not null`)).rows as { phone: string }[]).map(x => x.phone) });
      if (kind === 'bookings') r.errors = [...r.errors, ...await bookingClashes(tx, (r.rows as BookingImportRow[]).filter(x => !r.errors.some(e => e.line === x.line)), today)]
        .sort((a, b) => a.line - b.line);
      const summary = kind === 'rooms' ? roomSummary(r.rows as RoomImportRow[], r.knownTypes ?? []) : kind === 'menu' ? menuSummary(r.rows as MenuImportRow[])
        : kind === 'stock' ? { items: r.rows.length } : kind === 'bookings' ? bookingSummary(r.rows as BookingImportRow[]) : kind === 'bills' ? billSummary(r.rows as BillImportRow[])
        : { guests: r.rows.length, withMobile: (r.rows as GuestImportRow[]).filter(g => g.mobile).length };
      const skipped = r.skipped ?? [];
      if (!input.commit) return { kind, rows: r.rows.length, errors: r.errors, skipped, summary, preview: r.rows.slice(0, 100) };
      if (r.errors.length) return fail(422, 'import_errors', `Nothing was imported: ${r.errors.length} ${r.errors.length === 1 ? 'line needs' : 'lines need'} fixing first.`, { errors: r.errors });
      if (kind === 'rooms') await this.saveRooms(tx, r.rows as RoomImportRow[]);
      else if (kind === 'menu') await this.saveMenu(tx, r.rows as MenuImportRow[]);
      else if (kind === 'stock') await this.saveStock(tx, req, r.rows as StockImportRow[]);
      else if (kind === 'bookings') await saveBookings(tx, req.user!.id, today, r.rows as BookingImportRow[]);
      else if (kind === 'bills') await saveBills(tx, req.user!.id, input.fileName, r.rows as BillImportRow[]);
      else await this.saveGuests(tx, r.rows as GuestImportRow[]);
      await audit(tx, { actorId: req.user!.id, actorLabel: req.user!.name, action: `setup.import_${kind}`, data: { file: input.fileName.slice(0, 120), rows: r.rows.length, skipped: skipped.length, ...summary } });
      if (kind === 'rooms' || kind === 'menu') await emit(tx, kind === 'rooms' ? 'setup.changed' : 'menu.changed', { what: 'import' });
      return { kind, imported: r.rows.length, summary };
    }).catch((e: unknown) => {
      const code = ((e as { cause?: { code?: string } }).cause ?? (e as { code?: string })).code;
      if (code === '23505' || code === '23514' || code === '23P01') return fail(409, 'import_conflict', 'Nothing was imported: something in the file changed in Pahuna meanwhile (a room, dish or booking added by someone else). Preview again.');
      throw e;
    });
  }

  private async checkRooms(tx: Tx, table: string[][]) {
    const types = (await tx.execute(sql`select name_en as "nameEn" from room_type where active`)).rows as { nameEn: string }[];
    const rooms = ((await tx.execute(sql`select number from room where active`)).rows as { number: string }[]).map(r => r.number);
    return { ...checkRoomSheet(table, { types, rooms }), knownTypes: types.map(t => t.nameEn.toLowerCase()) };
  }
  private async checkMenu(tx: Tx, table: string[][]) {
    const items = (await tx.execute(sql`select c.name_en as category, i.name_en as name from menu_item i join menu_category c on c.id = i.category_id where i.active`)).rows as { category: string; name: string }[];
    const r = checkMenuSheet(table, { items });
    const outlet = (await tx.execute(sql`select id from outlet where active order by created_at limit 1`)).rows[0];
    const errors: RowError[] = outlet ? r.errors : [{ line: 1, message: 'Set up the restaurant first (its name and bill series), then import the menu.' }, ...r.errors];
    return { ...r, errors, knownTypes: [] as string[] };
  }

  private async saveRooms(tx: Tx, rows: RoomImportRow[]) {
    const ids = new Map<string, string>();
    for (const t of (await tx.execute(sql`select id, lower(name_en) as k from room_type where active`)).rows as { id: string; k: string }[]) ids.set(t.k, t.id);
    for (const r of rows) {
      const k = r.type.toLowerCase();
      if (!ids.has(k)) {
        const first = rows.find(x => x.type.toLowerCase() === k && x.rates.EP !== null)!;
        const id = ((await tx.execute(sql`insert into room_type (property_id, name_en, name_hi, max_guests, rate_ep, rate_cp, rate_map, sort)
          values (current_property_id(), ${first.type}, ${rows.find(x => x.type.toLowerCase() === k && x.typeHi)?.typeHi ?? ''}, ${first.maxGuests ?? 2},
            ${first.rates.EP}, ${first.rates.CP}, ${first.rates.MAP}, (select coalesce(max(sort), -1) + 1 from room_type)) returning id`)).rows[0] as { id: string }).id;
        ids.set(k, id);
      }
      await tx.execute(sql`insert into room (property_id, room_type_id, number, floor) values (current_property_id(), ${ids.get(k)!}, ${r.number}, ${r.floor})`);
    }
  }

  /** Opening stock: each item, and what is on the shelf now as a purchase (at its price, when given). */
  private async saveStock(tx: Tx, req: Req, rows: StockImportRow[]) {
    for (const r of rows) {
      const id = ((await tx.execute(sql`insert into stock_item (property_id, name_en, name_hi, unit, low_at_milli) values (current_property_id(), ${r.name}, ${r.nameHi}, ${r.unit}, ${r.lowAtMilli}) returning id`)).rows[0] as { id: string }).id;
      if (r.qtyMilli > 0) await tx.execute(sql`insert into stock_move (property_id, stock_item_id, kind, qty_milli, cost_paise, note, business_date, created_by)
        values (current_property_id(), ${id}, 'purchase', ${r.qtyMilli}, ${r.costPaise === null ? 0 : Math.round(r.costPaise * r.qtyMilli / 1000)}, 'Opening stock (import)', ${posDay()}, ${req.user!.id})`);
    }
  }

  /** Guest profiles only: name, mobile, email, city. No consent is recorded: none was given to Pahuna. */
  private async saveGuests(tx: Tx, rows: GuestImportRow[]) {
    for (const r of rows) await tx.execute(sql`insert into guest (property_id, name, phone, email, city) values (current_property_id(), ${r.name}, ${r.mobile}, ${r.email}, ${r.city})`);
  }

  private async saveMenu(tx: Tx, rows: MenuImportRow[]) {
    const outlet = ((await tx.execute(sql`select id from outlet where active order by created_at limit 1`)).rows[0] as { id: string }).id;
    const stations = new Map<string, string>(), cats = new Map<string, string>();
    for (const s of (await tx.execute(sql`select id, lower(name_en) as k from station where active order by name_en`)).rows as { id: string; k: string }[]) stations.set(s.k, s.id);
    for (const c of (await tx.execute(sql`select id, lower(name_en) as k from menu_category where outlet_id = ${outlet} and active`)).rows as { id: string; k: string }[]) cats.set(c.k, c.id);
    const station = async (name: string) => {
      const n = name || [...stations.keys()][0] || 'Kitchen', k = n.toLowerCase();
      if (!stations.has(k)) stations.set(k, ((await tx.execute(sql`insert into station (property_id, name_en, name_hi) values (current_property_id(), ${n}, '') returning id`)).rows[0] as { id: string }).id);
      return stations.get(k)!;
    };
    let sort = 0;
    for (const r of rows) {
      const k = r.category.toLowerCase();
      if (!cats.has(k)) cats.set(k, ((await tx.execute(sql`insert into menu_category (property_id, outlet_id, name_en, name_hi, sort)
        values (current_property_id(), ${outlet}, ${r.category}, '', ${cats.size}) returning id`)).rows[0] as { id: string }).id);
      await tx.execute(sql`insert into menu_item (property_id, category_id, station_id, name_en, name_hi, short_code, price_paise, veg, notes, sort)
        values (current_property_id(), ${cats.get(k)!}, ${await station(r.station)}, ${r.name}, ${r.nameHi}, ${r.shortCode}, ${r.pricePaise}, ${r.veg}, '[]'::jsonb, ${sort++})`);
    }
  }
}

function roomSummary(rows: RoomImportRow[], known: string[]) {
  const types = [...new Set(rows.map(r => r.type))];
  return { rooms: rows.length, newTypes: types.filter(t => !known.includes(t.toLowerCase())), existingTypes: types.filter(t => known.includes(t.toLowerCase())) };
}
function bookingSummary(rows: BookingImportRow[]) {
  const dates = rows.filter(r => r.arrival).map(r => r.arrival).sort();
  return { bookings: rows.length, nights: rows.reduce((a, r) => a + r.nights, 0), advancePaise: rows.reduce((a, r) => a + r.advancePaise, 0), from: dates[0] ?? null, to: dates.at(-1) ?? null };
}
function billSummary(rows: BillImportRow[]) {
  const dates = rows.filter(r => r.date).map(r => r.date).sort();
  return { bills: rows.length, totalPaise: rows.reduce((a, r) => a + r.totalPaise, 0), from: dates[0] ?? null, to: dates.at(-1) ?? null };
}
function menuSummary(rows: MenuImportRow[]) {
  return { items: rows.length, categories: [...new Set(rows.map(r => r.category))], stations: [...new Set(rows.map(r => r.station).filter(Boolean))], veg: rows.filter(r => r.veg).length };
}
