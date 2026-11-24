import { Body, Controller, Get, HttpCode, Inject, Param, ParseUUIDPipe, Post, Req as R, UseGuards } from '@nestjs/common';
import { audit, emit, resolveProperty, withTenant, type Db, type Tx } from '@pahuna/db';
import { CategoryInput, EscPos, MenuItemInput, OutletSettingsInput, PrinterInput, StationInput, TableInput, DeskSettingsInput } from '@pahuna/domain';
import { sql } from 'drizzle-orm';
import { createHash, randomBytes } from 'node:crypto';
import { z } from 'zod';
import { CONFIG, DB, fail, NoTenant, parse, RequiresArea, type Req } from '../common.js';
import type { Config } from '../config.js';
import { pgConstraint } from '../desk/data.js';
import { siteFromHost } from '../tenancy.js';
import { Printing, windowsPrinters } from './printing.js';
import { WindowsPrinters } from '@pahuna/hub/windows-print';
import { SetupGuard } from '../setup/setup.controller.js';

const Remove = z.object({ active: z.literal(false) });

/** Admin → Restaurant: outlets, stations, menu (bilingual), tables, printers, and the Hub on the hotel's network. */
@Controller('pos/admin') @RequiresArea('setup') @UseGuards(SetupGuard)
export class PosAdminController {
  constructor(@Inject(DB) private readonly db: Db, @Inject(Printing) private readonly printing: Printing) {}

  private tx<T>(req: Req, fn: (tx: Tx) => Promise<T>) { return withTenant(this.db, req.tenant!.id, fn); }
  private async saved(tx: Tx, req: Req, what: string, id: string, data: Record<string, unknown>) {
    await audit(tx, { actorId: req.user!.id, actorLabel: req.user!.name, action: `setup.${what}`, entity: what, entityId: id, data });
    await emit(tx, 'menu.changed', { what });
    return { id };
  }
  private async upsert(req: Req, what: string, id: string | undefined, insert: (tx: Tx) => Promise<string>, update: (tx: Tx, id: string) => Promise<unknown[]>, data: Record<string, unknown>) {
    try {
      return await this.tx(req, async tx => {
        if (id) { if (!(await update(tx, id)).length) return fail(404, 'not_found', 'Not found.'); return this.saved(tx, req, what, id, data); }
        return this.saved(tx, req, what, await insert(tx), data);
      });
    } catch (e) {
      if (pgConstraint(e) === 'outlet_property_id_prefix_key') return fail(409, 'prefix_taken', 'Another outlet uses this bill prefix.');
      if (pgConstraint(e) === 'dining_table_name') return fail(409, 'table_exists', 'There is already a table with this name.');
      throw e;
    }
  }
  private static rows = async (tx: Tx, s: ReturnType<typeof sql>) => (await tx.execute(s)).rows as { id: string }[];

  @Get()
  all(@R() req: Req) {
    return this.tx(req, async tx => ({
      outlets: (await tx.execute(sql`select id, name_en as "nameEn", name_hi as "nameHi", prefix, bill_printer_id as "billPrinterId", service_charge_bp as "serviceChargeBp", active from outlet order by created_at`)).rows,
      stations: (await tx.execute(sql`select id, name_en as "nameEn", name_hi as "nameHi", printer_id as "printerId", kot_language as "kotLanguage", active from station order by name_en`)).rows,
      printers: (await tx.execute(sql`select p.id, p.name, p.kind, p.address, p.device, p.width, p.active,
          (select count(*)::int from print_job j where j.printer_id = p.id and j.status in ('queued', 'failed')) as waiting,
          (select max(printed_at) from print_job j where j.printer_id = p.id) as last_printed
        from printer p order by p.name`)).rows,
      hubs: (await tx.execute(sql`select id, name, created_at, last_seen_at, printers from hub_device where revoked_at is null order by created_at`)).rows,
      upiVpa: ((await tx.execute(sql`select upi_vpa from property_setting`)).rows[0] as { upi_vpa: string | null } | undefined)?.upi_vpa ?? null,
    }));
  }

  /** S15: the hotel's UPI ID for the QR at settle (the same setting as Admin → Rooms & rates; restaurant-only hotels set it here). */
  @Post('upi') @HttpCode(200)
  upi(@R() req: Req, @Body() body: unknown) {
    const { upiVpa } = parse(DeskSettingsInput.pick({ upiVpa: true }), body);
    return this.tx(req, async tx => {
      await tx.execute(sql`insert into property_setting (property_id, upi_vpa) values (current_property_id(), ${upiVpa})
        on conflict (property_id) do update set upi_vpa = excluded.upi_vpa, updated_at = now()`);
      await audit(tx, { actorId: req.user!.id, actorLabel: req.user!.name, action: 'setup.upi', data: { upiVpa } });
      await emit(tx, 'setup.changed', {});
      return { upiVpa };
    });
  }

  @Post('outlets') @HttpCode(200) outlet(@R() req: Req, @Body() b: unknown) { return this.outletSave(req, undefined, b); }
  @Post('outlets/:id') @HttpCode(200) outletUpdate(@R() req: Req, @Param('id', new ParseUUIDPipe()) id: string, @Body() b: unknown) { return this.outletSave(req, id, b); }
  private outletSave(req: Req, id: string | undefined, body: unknown) {
    const i = parse(OutletSettingsInput, body);
    return this.upsert(req, 'outlet', id,
      async tx => (await PosAdminController.rows(tx, sql`insert into outlet (property_id, name_en, name_hi, prefix, bill_printer_id, service_charge_bp)
        values (current_property_id(), ${i.nameEn}, ${i.nameHi}, ${i.prefix}, ${i.billPrinterId}, ${i.serviceChargeBp}) returning id`))[0]!.id,
      (tx, x) => PosAdminController.rows(tx, sql`update outlet set name_en = ${i.nameEn}, name_hi = ${i.nameHi}, prefix = ${i.prefix}, bill_printer_id = ${i.billPrinterId},
        service_charge_bp = ${i.serviceChargeBp} where id = ${x} returning id`), i);
  }

  @Post('stations') @HttpCode(200) station(@R() req: Req, @Body() b: unknown) { return this.stationSave(req, undefined, b); }
  @Post('stations/:id') @HttpCode(200) stationUpdate(@R() req: Req, @Param('id', new ParseUUIDPipe()) id: string, @Body() b: unknown) { return this.stationSave(req, id, b); }
  private stationSave(req: Req, id: string | undefined, body: unknown) {
    const i = parse(StationInput, body);
    return this.upsert(req, 'station', id,
      async tx => (await PosAdminController.rows(tx, sql`insert into station (property_id, name_en, name_hi, printer_id, kot_language) values (current_property_id(), ${i.nameEn}, ${i.nameHi}, ${i.printerId}, ${i.kotLanguage}) returning id`))[0]!.id,
      (tx, x) => PosAdminController.rows(tx, sql`update station set name_en = ${i.nameEn}, name_hi = ${i.nameHi}, printer_id = ${i.printerId}, kot_language = ${i.kotLanguage} where id = ${x} returning id`), i);
  }

  @Post('outlets/:outletId/categories') @HttpCode(200)
  category(@R() req: Req, @Param('outletId', new ParseUUIDPipe()) outletId: string, @Body() body: unknown) {
    const i = parse(CategoryInput, body);
    return this.upsert(req, 'menu_category', undefined,
      async tx => (await PosAdminController.rows(tx, sql`insert into menu_category (property_id, outlet_id, name_en, name_hi, sort) values (current_property_id(), ${outletId}, ${i.nameEn}, ${i.nameHi}, ${i.sort}) returning id`))[0]!.id,
      async () => [], i);
  }
  @Post('categories/:id') @HttpCode(200)
  categoryUpdate(@R() req: Req, @Param('id', new ParseUUIDPipe()) id: string, @Body() body: unknown) {
    const off = Remove.safeParse(body);
    const i = off.success ? null : parse(CategoryInput, body);
    return this.upsert(req, 'menu_category', id, async () => '', tx => PosAdminController.rows(tx, i
      ? sql`update menu_category set name_en = ${i.nameEn}, name_hi = ${i.nameHi}, sort = ${i.sort} where id = ${id} returning id`
      : sql`update menu_category set active = false where id = ${id} returning id`), i ?? { removed: true });
  }

  @Post('items') @HttpCode(200) item(@R() req: Req, @Body() b: unknown) { return this.itemSave(req, undefined, b); }
  @Post('items/:id') @HttpCode(200) itemUpdate(@R() req: Req, @Param('id', new ParseUUIDPipe()) id: string, @Body() b: unknown) {
    if (Remove.safeParse(b).success) return this.upsert(req, 'menu_item', id, async () => '', tx => PosAdminController.rows(tx, sql`update menu_item set active = false, updated_at = now() where id = ${id} returning id`), { removed: true });
    return this.itemSave(req, id, b);
  }
  private itemSave(req: Req, id: string | undefined, body: unknown) {
    const i = parse(MenuItemInput, body);
    return this.upsert(req, 'menu_item', id,
      async tx => (await PosAdminController.rows(tx, sql`insert into menu_item (property_id, category_id, station_id, name_en, name_hi, short_code, price_paise, veg, notes, sort)
        values (current_property_id(), ${i.categoryId}, ${i.stationId}, ${i.nameEn}, ${i.nameHi}, ${i.shortCode}, ${i.pricePaise}, ${i.veg}, ${JSON.stringify(i.notes)}::jsonb, ${i.sort}) returning id`))[0]!.id,
      (tx, x) => PosAdminController.rows(tx, sql`update menu_item set category_id = ${i.categoryId}, station_id = ${i.stationId}, name_en = ${i.nameEn}, name_hi = ${i.nameHi}, short_code = ${i.shortCode},
        price_paise = ${i.pricePaise}, veg = ${i.veg}, notes = ${JSON.stringify(i.notes)}::jsonb, sort = ${i.sort}, updated_at = now() where id = ${x} returning id`), i);
  }

  @Post('outlets/:outletId/tables') @HttpCode(200)
  table(@R() req: Req, @Param('outletId', new ParseUUIDPipe()) outletId: string, @Body() body: unknown) {
    const i = parse(TableInput, body);
    return this.upsert(req, 'dining_table', undefined,
      async tx => (await PosAdminController.rows(tx, sql`insert into dining_table (property_id, outlet_id, name, area, seats) values (current_property_id(), ${outletId}, ${i.name}, ${i.area}, ${i.seats}) returning id`))[0]!.id,
      async () => [], i);
  }
  @Post('tables/:id') @HttpCode(200)
  tableUpdate(@R() req: Req, @Param('id', new ParseUUIDPipe()) id: string, @Body() body: unknown) {
    const off = Remove.safeParse(body);
    const i = off.success ? null : parse(TableInput, body);
    return this.upsert(req, 'dining_table', id, async () => '', tx => PosAdminController.rows(tx, i
      ? sql`update dining_table set name = ${i.name}, area = ${i.area}, seats = ${i.seats} where id = ${id} returning id`
      : sql`update dining_table set active = false where id = ${id} and not exists (select 1 from pos_order where table_id = ${id} and status = 'open') returning id`), i ?? { removed: true });
  }

  @Post('printers') @HttpCode(200) printer(@R() req: Req, @Body() b: unknown) { return this.printerSave(req, undefined, b); }
  @Post('printers/:id') @HttpCode(200) printerUpdate(@R() req: Req, @Param('id', new ParseUUIDPipe()) id: string, @Body() b: unknown) { return this.printerSave(req, id, b); }
  private printerSave(req: Req, id: string | undefined, body: unknown) {
    const i = parse(PrinterInput, body);
    if (i.kind === 'windows' && !WindowsPrinters.supported) return fail(422, 'windows_only', 'A printer on this computer works with the offline edition on a Windows PC. For a cloud hotel, choose “Through the Pahuna Hub” and pick the printer on the Hub’s computer.');
    return this.upsert(req, 'printer', id,
      async tx => (await PosAdminController.rows(tx, sql`insert into printer (property_id, name, kind, address, device, width) values (current_property_id(), ${i.name}, ${i.kind}, ${i.address}, ${i.device}, ${i.width}) returning id`))[0]!.id,
      (tx, x) => PosAdminController.rows(tx, sql`update printer set name = ${i.name}, kind = ${i.kind}, address = ${i.address}, device = ${i.device}, width = ${i.width} where id = ${x} returning id`), i);
  }

  /** The printers installed in Windows on this computer (the offline edition's PC); empty on the cloud server. */
  @Get('windows-printers')
  async windowsList() {
    if (!WindowsPrinters.supported) return { supported: false, printers: [] as string[] };
    try { return { supported: true, printers: await windowsPrinters.list() }; } catch (e) { return fail(503, 'windows_printers', `Windows didn’t list its printers: ${(e as Error).message}`); }
  }

  /** A test slip: proves the address, the paper width and the cutter. */
  @Post('printers/:id/test') @HttpCode(200)
  async test(@R() req: Req, @Param('id', new ParseUUIDPipe()) id: string) {
    const r = await this.tx(req, async tx => {
      const p = (await tx.execute(sql`select name, width from printer where id = ${id} and active`)).rows[0] as { name: string; width: 58 | 80 } | undefined;
      if (!p) return fail(404, 'not_found', 'No such printer.');
      const bytes = new EscPos(p.width).align('center').bold().line('Pahuna test print').bold(false).line(p.name).line(new Date().toISOString().slice(0, 16).replace('T', ' ')).rule().feed(3).cut().bytes();
      return { queued: !!(await this.printing.queue(tx, { printerId: id, kind: 'test', refId: null, bytes, userId: req.user!.id })) };
    });
    this.printing.kick(req.tenant!.id);
    return r;
  }

  /** Pairs a Pahuna Hub (a small program on a PC on the hotel's network) for a cloud hotel. The token is shown once. */
  @Post('hubs') @HttpCode(201)
  hub(@R() req: Req, @Body() body: unknown) {
    const { name } = parse(z.object({ name: z.string().trim().min(2).max(60) }), body);
    const token = randomBytes(24).toString('base64url');
    return this.tx(req, async tx => {
      const h = (await tx.execute(sql`insert into hub_device (property_id, name, token_hash, created_by) values (current_property_id(), ${name}, ${createHash('sha256').update(token).digest()}, ${req.user!.id}) returning id`)).rows[0] as { id: string };
      await audit(tx, { actorId: req.user!.id, actorLabel: req.user!.name, action: 'setup.hub_paired', entity: 'hub_device', entityId: h.id, data: { name } });
      return { id: h.id, token };
    });
  }
  @Post('hubs/:id/remove') @HttpCode(200)
  hubRemove(@R() req: Req, @Param('id', new ParseUUIDPipe()) id: string) {
    return this.tx(req, async tx => {
      const r = (await tx.execute(sql`update hub_device set revoked_at = now() where id = ${id} and revoked_at is null returning id`)).rows[0];
      if (!r) return fail(404, 'not_found', 'No such Hub.');
      return { ok: true };
    });
  }
}

/**
 * The Hub's side (cloud hotels): it signs in with its token (Authorization: Bearer), picks up print jobs for "hub"
 * printers about once a second, prints them on the hotel's network, and reports back.
 */
@Controller('hub') @NoTenant()
export class HubController {
  constructor(@Inject(DB) private readonly db: Db, @Inject(CONFIG) private readonly cfg: Config) {}

  private async hub(req: Req): Promise<{ propertyId: string; hubId: string }> {
    const slug = this.cfg.FIXED_SITE ?? siteFromHost(req.headers.host, this.cfg.BASE_DOMAINS);
    const p = slug ? await resolveProperty(this.db, slug) : null;
    const token = /^Bearer (.+)$/.exec(String(req.headers.authorization ?? ''))?.[1];
    if (!p || !token) return fail(401, 'hub_unknown', 'This Hub is not paired with this hotel.');
    const h = await withTenant(this.db, p.id, async tx => (await tx.execute(sql`update hub_device set last_seen_at = now() where token_hash = ${createHash('sha256').update(token).digest()} and revoked_at is null returning id`)).rows[0] as { id: string } | undefined);
    if (!h) return fail(401, 'hub_unknown', 'This Hub is not paired with this hotel, or was removed.');
    return { propertyId: p.id, hubId: h.id };
  }

  @Get('jobs')
  async jobs(@R() req: Req) {
    const h = await this.hub(req);
    return withTenant(this.db, h.propertyId, async tx => {
      const jobs = (await tx.execute(sql`update print_job j set status = 'printing', attempts = attempts + 1 from printer p
        where p.id = j.printer_id and j.id in (select j2.id from print_job j2 join printer p2 on p2.id = j2.printer_id where p2.kind = 'hub' and (j2.status = 'queued'
          or (j2.status = 'printing' and j2.created_at < now() - interval '30 seconds')) and j2.attempts < 5 order by j2.created_at limit 10 for update of j2 skip locked)
        returning j.id, j.kind, j.bytes, p.address, p.device`)).rows as { id: string; kind: string; bytes: Buffer; address: string; device: string }[];
      return { jobs: jobs.map(j => ({ id: j.id, kind: j.kind, address: j.address, device: j.device, bytes: j.bytes.toString('base64') })) };
    });
  }

  /** The Hub says which printers are installed in Windows on its PC, so Admin can offer them by name. */
  @Post('printers') @HttpCode(200)
  async printers(@R() req: Req, @Body() body: unknown) {
    const h = await this.hub(req);
    const { printers } = parse(z.object({ printers: z.array(z.string().trim().min(1).max(120)).max(50) }), body);
    await withTenant(this.db, h.propertyId, tx => tx.execute(sql`update hub_device set printers = ${JSON.stringify(printers)}::jsonb, printers_at = now() where id = ${h.hubId}`));
    return { ok: true };
  }

  @Post('jobs/:id/done') @HttpCode(200)
  async done(@R() req: Req, @Param('id', new ParseUUIDPipe()) id: string, @Body() body: unknown) {
    const h = await this.hub(req);
    const { ok, error } = parse(z.object({ ok: z.boolean(), error: z.string().max(200).default('') }), body);
    return withTenant(this.db, h.propertyId, async tx => {
      await tx.execute(ok ? sql`update print_job set status = 'printed', printed_at = now(), error = null where id = ${id}`
        : sql`update print_job set status = case when attempts >= 5 then 'failed' else 'queued' end, error = ${error} where id = ${id}`);
      return { ok: true };
    });
  }
}
