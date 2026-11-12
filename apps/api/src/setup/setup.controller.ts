/**
 * S10: the first-run setup wizard for a new hotel (owner or manager, cloud and offline) and its spreadsheet import.
 * The wizard's own steps use the existing Admin endpoints (/setup/rooms…, /pos/admin…); this controller adds what they
 * lack: where the hotel stands, which steps were done or skipped (resumable), and importing rooms or the menu from an
 * .xlsx / .csv with a preview that names every bad row, then all or nothing.
 */
import { Body, Controller, Get, HttpCode, Inject, Injectable, Param, Post, Query, Req as R, Res, type CanActivate, type ExecutionContext } from '@nestjs/common';
import { audit, emit, withTenant, type Db, type Tx } from '@pahuna/db';
import {
  checkMenuSheet, checkRoomSheet, hasModule, IMPORT_COLUMNS, SETUP_STEP_MODULE, SETUP_STEPS, SetupProgressInput,
  type ImportKind, type MenuImportRow, type RoomImportRow, type RowError, type SetupStep,
} from '@pahuna/domain';
import { sql } from 'drizzle-orm';
import type { FastifyReply } from 'fastify';
import { z } from 'zod';
import { DB, fail, parse, type Req } from '../common.js';
import { readSheet, SheetError, writeCsv, writeXlsx } from './sheets.js';

const BOSSES = ['owner', 'manager'];
const boss = (req: Req) => { if (!BOSSES.includes(req.user!.role)) fail(403, 'role_not_allowed', 'The owner or a manager sets up the hotel.'); };
const kindOf = (req: Req, k: string): ImportKind => {
  if (k !== 'rooms' && k !== 'menu') return fail(404, 'not_found', 'Import rooms or the menu.');
  if (!hasModule(req.tenant!.plan, k === 'rooms' ? 'rooms' : 'rest')) return fail(403, 'module_not_in_plan', 'This is not part of your plan. Ask Cynatech to add it.');
  return k;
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
    const help = kind === 'rooms'
      ? ['One line per room. Replace the three example lines with your rooms.', 'Room type: the same name for every room of that type (Deluxe, Suite…).',
        'Rates: rupees per night. Room only (EP) is needed for each new room type; with breakfast (CP) and with breakfast and dinner (MAP) are optional.',
        'Put the rates on the first line of each type; later lines of that type can leave them empty.', 'Max guests: 1 to 12 (2 when empty). Floor: any short text, like 1 or G.',
        'Then in Pahuna: Setup → Import from Excel → choose this file → check the preview → Import.']
      : ['One line per dish. Replace the three example lines with your menu.', 'Category: Starters, Main course, Breads… (created if new).',
        'Price: rupees, before GST. Veg: yes or no.', 'Kitchen station: where the KOT goes (Tandoor, Main kitchen…); created if new, the first station when empty.',
        'Short code: up to 6 letters or digits for quick search (optional).', 'Then in Pahuna: Setup → Import from Excel → choose this file → check the preview → Import.'];
    reply.header('content-type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet').header('content-disposition', `attachment; filename="${name}.xlsx"`);
    return Buffer.from(writeXlsx([{ name: kind === 'rooms' ? 'Rooms' : 'Menu', rows }, { name: 'How to fill', rows: [['How to fill this sheet'], ...help.map(h => [h])] }]));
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
    return withTenant(this.db, req.tenant!.id, async tx => {
      const r = kind === 'rooms' ? await this.checkRooms(tx, table) : await this.checkMenu(tx, table);
      const summary = kind === 'rooms' ? roomSummary(r.rows as RoomImportRow[], r.knownTypes) : menuSummary(r.rows as MenuImportRow[]);
      if (!input.commit) return { kind, rows: r.rows.length, errors: r.errors, summary, preview: r.rows.slice(0, 100) };
      if (r.errors.length) return fail(422, 'import_errors', `Nothing was imported: ${r.errors.length} ${r.errors.length === 1 ? 'line needs' : 'lines need'} fixing first.`, { errors: r.errors });
      if (kind === 'rooms') await this.saveRooms(tx, r.rows as RoomImportRow[]); else await this.saveMenu(tx, r.rows as MenuImportRow[]);
      await audit(tx, { actorId: req.user!.id, actorLabel: req.user!.name, action: `setup.import_${kind}`, data: { file: input.fileName.slice(0, 120), rows: r.rows.length, ...summary } });
      await emit(tx, kind === 'rooms' ? 'setup.changed' : 'menu.changed', { what: 'import' });
      return { kind, imported: r.rows.length, summary };
    }).catch((e: unknown) => {
      const code = ((e as { cause?: { code?: string } }).cause ?? (e as { code?: string })).code;
      if (code === '23505' || code === '23514') return fail(409, 'import_conflict', 'Nothing was imported: something in the file changed in Pahuna meanwhile (a room or dish added by someone else). Preview again.');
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
function menuSummary(rows: MenuImportRow[]) {
  return { items: rows.length, categories: [...new Set(rows.map(r => r.category))], stations: [...new Set(rows.map(r => r.station).filter(Boolean))], veg: rows.filter(r => r.veg).length };
}
