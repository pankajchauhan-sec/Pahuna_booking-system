/**
 * Online orders (add-on, D-124).
 *   /order          the customer's side, no sign-in: the menu, placing an order, and its status page. Cloud only (the
 *                   address is <slug>.cynatech.in/order); for a hotel on its own PC the menu is the PC's synced copy.
 *   /online-orders  the restaurant's side: today's orders, accept (it becomes a delivery order) or reject, and the
 *                   owner's settings (hours, buildings, delivery charge, which dishes show online).
 *   /sync/orders    the offline PC fetches new orders and reports what happened to them, signed with its device key.
 */
import { Body, Controller, Get, HttpCode, Inject, Param, ParseUUIDPipe, Post, Req as R } from '@nestjs/common';
import { audit, emit, nextCounter, withTenant, type Db, type Tx } from '@pahuna/db';
import {
  AcceptOnlineInput, canonicalJson, ONLINE_ANSWER_MINUTES, ONLINE_MAX_BUILDINGS, ONLINE_PC_SILENT_MS, ONLINE_STATUSES, OnlineSettingsInput, onlineHoursOpen,
  istDate, PlaceOnlineOrderInput, posDay, RejectOnlineInput, type OnlineItemLine, type OnlineOrderView, type OnlineRelayRequest, type OnlineStatus,
} from '@pahuna/domain';
import { sql } from 'drizzle-orm';
import { createPublicKey, randomBytes, verify } from 'node:crypto';
import { z } from 'zod';
import { CONFIG, DB, fail, LICENCE_GATE, NoTenant, parse, Public, RequiresArea, type LicenceGate, type Req } from '../common.js';
import type { Config } from '../config.js';

type Row = Record<string, unknown>;
const BOSS = ['owner', 'manager'];

/** The owner's settings as stored (a hotel that never opened the page has no row yet: the defaults). */
interface Settings { open: boolean; outletId: string | null; minPaise: number; deliveryPaise: number; buildings: string[]; from: string; to: string; whatsapp: string; note: string }
function settingsOf(r: Row | undefined): Settings {
  return {
    open: !!r?.online_open, outletId: (r?.online_outlet_id as string | null) ?? null, minPaise: Number(r?.online_min_paise ?? 0), deliveryPaise: Number(r?.online_delivery_paise ?? 0),
    buildings: Array.isArray(r?.online_buildings) ? (r!.online_buildings as string[]) : [], from: (r?.online_from as string) ?? '10:00', to: (r?.online_to as string) ?? '23:00',
    whatsapp: (r?.online_whatsapp as string) ?? '', note: (r?.online_note as string) ?? '',
  };
}

/** The restaurant's menu and settings: its own tables (cloud hotel) or the copy its PC last synced (offline hotel). */
async function menuOf(tx: Tx, copy: boolean) {
  const rows = async (tbl: string) => copy
    ? ((await tx.execute(sql`select data from replica_row where tbl = ${tbl}`)).rows as { data: Row }[]).map(r => r.data)
    : ((await tx.execute(sql`select to_jsonb(t) as data from ${sql.identifier(tbl)} t`)).rows as { data: Row }[]).map(r => r.data);
  const s = settingsOf((await rows('property_setting'))[0]);
  const outlets = (await rows('outlet')).filter(o => o.active !== false).sort((a, b) => String(a.created_at).localeCompare(String(b.created_at)));
  const outlet = outlets.find(o => o.id === s.outletId) ?? outlets[0];
  const categories = (await rows('menu_category')).filter(c => c.active !== false && c.outlet_id === outlet?.id)
    .sort((a, b) => Number(a.sort) - Number(b.sort) || String(a.name_en).localeCompare(String(b.name_en)));
  const catIds = new Set(categories.map(c => c.id as string));
  const items = (await rows('menu_item')).filter(i => i.active !== false && i.online !== false && catIds.has(i.category_id as string))
    .sort((a, b) => Number(a.sort) - Number(b.sort) || String(a.name_en).localeCompare(String(b.name_en)));
  return { settings: s, outletId: (outlet?.id as string | undefined) ?? null, categories, items };
}

const viewOf = (r: Row): OnlineOrderView => ({
  id: r.id as string, ref: Number(r.ref), status: r.status as OnlineStatus, name: r.name as string, phone: r.phone as string, company: r.company as string,
  building: r.building as string, floor: r.floor as string, wanted: r.wanted as string, note: r.note as string, pay: r.pay as 'cash' | 'upi', items: r.items as OnlineItemLine[],
  subtotalPaise: Number(r.subtotal_paise), deliveryPaise: Number(r.delivery_paise), totalPaise: Number(r.total_paise), etaMin: (r.eta_min as number | null) ?? null,
  reason: (r.reason as string | null) ?? null, createdAt: iso(r.created_at)!, decidedAt: iso(r.decided_at), outAt: iso(r.out_at), deliveredAt: iso(r.delivered_at),
  posOrderId: (r.pos_order_id as string | null) ?? null, token: r.token as string,
});
const iso = (v: unknown) => (v ? new Date(v as string).toISOString() : null);
const ORDER_COLS = sql`id, ref, status, name, phone, company, building, floor, wanted, note, pay, items, subtotal_paise::text, delivery_paise::text, total_paise::text,
  eta_min, reason, token, pos_order_id, created_at, decided_at, out_at, delivered_at`;

/** Per-connection limits (in memory, per API process). `count: false` only checks (counted later, on success). */
const hits = new Map<string, { n: number; t: number }>();
function limit(key: string, max: number, windowMs: number, message: string, count = true) {
  const now = Date.now(), e = hits.get(key);
  if (!e || now - e.t > windowMs) {
    if (hits.size > 20_000) for (const [k, v] of hits) if (now - v.t > windowMs) hits.delete(k);
    if (count) hits.set(key, { n: 1, t: now });
    return;
  }
  if (e.n >= max) fail(429, 'too_many', message);
  if (count) e.n++;
}

type Closed = 'off' | 'paused' | 'hours' | 'pc_offline' | 'no_menu' | 'inactive';
const CLOSED_WHY: Record<Closed, string> = {
  off: 'This restaurant doesn’t take online orders.',
  paused: 'The restaurant has paused online orders for now. Please try again a little later.',
  hours: 'The restaurant is closed for online orders right now.',
  pc_offline: 'The restaurant can’t receive online orders right now. Please call them, or try again in a few minutes.',
  no_menu: 'The online menu isn’t ready yet.',
  inactive: 'This restaurant doesn’t take online orders.',
};

@Controller('order') @Public()
export class OrderPageController {
  constructor(@Inject(DB) private readonly db: Db, @Inject(CONFIG) private readonly cfg: Config) {}

  private notHere() { if (this.cfg.FIXED_SITE) fail(404, 'not_found', 'Online orders are placed on the restaurant’s web page, not on its computer.'); }

  private async state(tx: Tx, req: Req) {
    const p = (await tx.execute(sql`select online_orders from property where id = current_property_id()`)).rows[0] as { online_orders: boolean };
    const copy = !!req.cloudCopy;
    const m = await menuOf(tx, copy);
    let closed: Closed | null = null;
    if (!p.online_orders) closed = 'off';
    else if (req.access?.mode === 'read_only') closed = 'inactive';
    else if (!m.outletId || !m.items.length) closed = 'no_menu';
    else if (!m.settings.open) closed = 'paused';
    else if (!onlineHoursOpen(m.settings.from, m.settings.to)) closed = 'hours';
    else if (req.tenant!.mode === 'local') {
      // A hotel on its own PC: only while that PC is fetching orders, so nobody orders into a switched-off computer.
      const seen = (await tx.execute(sql`select seen_at from online_relay`)).rows[0] as { seen_at: string | null } | undefined;
      if (copy && (!seen?.seen_at || Date.now() - Date.parse(seen.seen_at) > ONLINE_PC_SILENT_MS)) closed = 'pc_offline';
    }
    return { on: p.online_orders, closed, m };
  }

  /** The order page: the restaurant, whether it is taking orders now, and the dishes (sold-out ones greyed out). */
  @Get('menu')
  menu(@R() req: Req) {
    this.notHere();
    return withTenant(this.db, req.tenant!.id, async tx => {
      const { on, closed, m } = await this.state(tx, req);
      if (!on) return fail(404, 'not_found', CLOSED_WHY.off);
      const s = m.settings;
      return {
        restaurant: { name: req.tenant!.name, city: req.tenant!.city, logoUrl: req.tenant!.logo_url, whatsapp: s.whatsapp || null },
        open: !closed, closed, closedWhy: closed ? CLOSED_WHY[closed] : null,
        hours: { from: s.from, to: s.to }, minPaise: s.minPaise, deliveryPaise: s.deliveryPaise, buildings: s.buildings, note: s.note,
        categories: m.categories.map(c => ({ id: c.id, nameEn: c.name_en, nameHi: c.name_hi })),
        items: m.items.map(i => ({ id: i.id, categoryId: i.category_id, nameEn: i.name_en, nameHi: i.name_hi, pricePaise: Number(i.price_paise), veg: !!i.veg, available: i.available !== false })),
      };
    });
  }

  @Post() @HttpCode(201)
  async place(@R() req: Req, @Body() body: unknown) {
    this.notHere();
    // Orders placed (not failed tries) per connection; an office shares one connection, so 10 in 10 minutes.
    const placeLimit = (count: boolean) => limit(`place:${req.ip}`, 10, 10 * 60_000, 'Too many orders from this connection in a short time. Please call the restaurant.', count);
    placeLimit(false);
    const i = parse(PlaceOnlineOrderInput, body);
    if (i.website) return { token: randomBytes(24).toString('base64url'), ref: 0 }; // a bot: pretend it worked
    const out = await withTenant(this.db, req.tenant!.id, async tx => {
      const { on, closed, m } = await this.state(tx, req);
      if (!on) return fail(404, 'not_found', CLOSED_WHY.off);
      if (closed) return fail(409, 'closed', CLOSED_WHY[closed], { closed });
      const s = m.settings;
      if (s.buildings.length && !s.buildings.includes(i.building)) return fail(422, 'invalid_input', 'Pick your building from the list.', { fields: { building: 'Pick your building from the list' } });
      if (i.wanted !== 'asap' && !onlineHoursOpen(s.from, s.to, atToday(i.wanted))) return fail(422, 'invalid_input', `Pick a time between ${s.from} and ${s.to}.`, { fields: { wanted: 'Outside the opening hours' } });
      const waiting = ((await tx.execute(sql`select count(*)::int as n from online_order where phone = ${i.phone} and status = 'new' and created_at > now() - interval '2 hours'`)).rows[0] as { n: number }).n;
      if (waiting >= 3) return fail(429, 'too_many', 'You already have orders waiting for the restaurant. Please wait for them, or call the restaurant.');
      // Prices, names and availability always come from the menu, never from the page.
      const menu = new Map(m.items.map(x => [x.id as string, x]));
      const qty = new Map<string, number>();
      for (const l of i.items) qty.set(l.itemId, Math.min(20, (qty.get(l.itemId) ?? 0) + l.qty));
      const lines: OnlineItemLine[] = [];
      for (const [itemId, q] of qty) {
        const it = menu.get(itemId);
        if (!it) return fail(422, 'not_on_menu', 'A dish in your cart is no longer on the menu. Please check your cart.');
        if (it.available === false) return fail(409, 'out_of_stock', `Sorry, ${it.name_en as string} is finished for today. Please remove it.`, { itemId });
        lines.push({ itemId, name: it.name_en as string, nameHi: (it.name_hi as string) ?? '', qty: q, unitPaise: Number(it.price_paise), veg: !!it.veg });
      }
      const subtotal = lines.reduce((a, l) => a + l.qty * l.unitPaise, 0);
      if (subtotal < s.minPaise) return fail(422, 'below_minimum', `The minimum order is ₹${s.minPaise / 100}.`);
      const ref = await nextCounter(tx, 'online', 1), token = randomBytes(24).toString('base64url');
      await tx.execute(sql`insert into online_order (property_id, ref, name, phone, company, building, floor, wanted, note, pay, items, subtotal_paise, delivery_paise, total_paise, token, ip)
        values (current_property_id(), ${ref}, ${i.name}, ${i.phone}, ${i.company}, ${i.building}, ${i.floor}, ${i.wanted}, ${i.note}, ${i.pay}, ${JSON.stringify(lines)}::jsonb,
          ${subtotal}, ${s.deliveryPaise}, ${subtotal + s.deliveryPaise}, ${token}, ${req.ip})`);
      await emit(tx, 'online.changed', {});
      return { token, ref };
    });
    placeLimit(true);
    return out;
  }

  /** The customer's status page (the secret in the link is the only key). */
  @Get('status/:token')
  status(@R() req: Req, @Param('token') token: string) {
    this.notHere();
    if (!/^[A-Za-z0-9_-]{24,64}$/.test(token)) return fail(404, 'not_found', 'No such order.');
    limit(`status:${req.ip}`, 120, 60_000, 'Too many requests. Wait a minute.');
    return withTenant(this.db, req.tenant!.id, async tx => {
      const r = (await tx.execute(sql`select ${ORDER_COLS} from online_order where token = ${token}`)).rows[0] as Row | undefined;
      if (!r) return fail(404, 'not_found', 'No such order.');
      const s = settingsOf((req.cloudCopy
        ? ((await tx.execute(sql`select data from replica_row where tbl = 'property_setting'`)).rows[0] as { data: Row } | undefined)?.data
        : ((await tx.execute(sql`select to_jsonb(t) as data from property_setting t`)).rows[0] as { data: Row } | undefined)?.data));
      const v = viewOf(r);
      const { phone: _p, token: _t, posOrderId: _o, ...shown } = v;
      return { ...shown, restaurant: { name: req.tenant!.name, logoUrl: req.tenant!.logo_url, whatsapp: s.whatsapp || null },
        unanswered: v.status === 'new' && Date.now() - Date.parse(v.createdAt) > ONLINE_ANSWER_MINUTES * 60_000 };
    });
  }
}
/** "13:30" today in India, as a Date (for the hours check). */
const atToday = (hhmm: string) => new Date(`${istDate()}T${hhmm}:00+05:30`);

@Controller('online-orders') @RequiresArea('pos')
export class OnlineOrdersController {
  constructor(@Inject(DB) private readonly db: Db, @Inject(CONFIG) private readonly cfg: Config, @Inject(LICENCE_GATE) private readonly gate: LicenceGate | null) {}
  private tx<T>(req: Req, fn: (tx: Tx) => Promise<T>) { return withTenant(this.db, req.tenant!.id, fn); }
  private boss(req: Req) { if (!BOSS.includes(req.user!.role)) fail(403, 'role_not_allowed', 'Only the owner or a manager changes the online order settings.'); }

  /** The public address of the order page: the cloud's for this hotel (an offline PC learns it from the cloud). */
  private async orderUrl(tx: Tx, req: Req): Promise<string | null> {
    if (!this.gate) return `${this.cfg.APP_ORIGIN_TEMPLATE.replace('{slug}', req.tenant!.slug)}/order`;
    return ((await tx.execute(sql`select order_url from online_relay`)).rows[0] as { order_url: string | null } | undefined)?.order_url ?? null;
  }
  private async addOn(tx: Tx) { return ((await tx.execute(sql`select online_orders from property where id = current_property_id()`)).rows[0] as { online_orders: boolean }).online_orders; }

  /** Today's online orders (and any still open from before), newest first. */
  @Get()
  list(@R() req: Req) {
    return this.tx(req, async tx => {
      const on = await this.addOn(tx);
      if (!on) return { on: false, orders: [] };
      const s = settingsOf((await tx.execute(sql`select * from property_setting`)).rows[0] as Row | undefined);
      const rows = (await tx.execute(sql`select ${ORDER_COLS} from online_order where created_at > now() - interval '20 hours' or status in ('new', 'accepted', 'out')
        order by created_at desc limit 200`)).rows as Row[];
      const seen = this.gate ? ((await tx.execute(sql`select seen_at from online_relay`)).rows[0] as { seen_at: string | null } | undefined)?.seen_at ?? null : null;
      return { on: true, open: s.open, hours: { from: s.from, to: s.to }, orderUrl: await this.orderUrl(tx, req), shop: req.tenant!.name,
        /** Offline PC: when it last reached the cloud for orders (null: never). */
        lastFetch: this.gate ? iso(seen) : undefined, orders: rows.map(viewOf) };
    });
  }

  /** Accept: it becomes a delivery order at the customer's prices; the screen then sends the KOT (POST /pos/orders/:id/kot). */
  @Post(':id/accept') @HttpCode(200)
  accept(@R() req: Req, @Param('id', new ParseUUIDPipe()) id: string, @Body() body: unknown) {
    const { etaMin } = parse(AcceptOnlineInput, body);
    return this.tx(req, async tx => {
      const r = (await tx.execute(sql`select ${ORDER_COLS} from online_order where id = ${id} for update`)).rows[0] as Row | undefined;
      if (!r) return fail(404, 'not_found', 'No such online order.');
      const o = viewOf(r);
      if (o.status !== 'new') return fail(409, 'already_decided', 'Someone already answered this order.');
      const s = settingsOf((await tx.execute(sql`select * from property_setting`)).rows[0] as Row | undefined);
      const outlet = (await tx.execute(sql`select id from outlet where active and (${s.outletId}::uuid is null or id = ${s.outletId}::uuid) order by created_at limit 1`)).rows[0] as { id: string } | undefined;
      if (!outlet) return fail(409, 'no_outlet', 'Set the outlet for online orders first (Admin → Online orders).');
      const items = new Map(((await tx.execute(sql`select id, station_id from menu_item where id in (${sql.join(o.items.map(l => sql`${l.itemId}`), sql`, `)})`)).rows as Row[]).map(x => [x.id as string, x]));
      const gone = o.items.find(l => !items.has(l.itemId));
      if (gone) return fail(409, 'not_on_menu', `${gone.name} is no longer on the menu here. Call the customer, then reject the order.`);
      const ref = await nextCounter(tx, `order:${outlet.id}`, 1);
      const address = [o.company, o.building, o.floor && `Floor ${o.floor}`].filter(Boolean).join(', ');
      const landmark = [`Online #${o.ref}`, o.wanted === 'asap' ? 'ASAP' : `At ${o.wanted}`, o.note].filter(Boolean).join(' · ').slice(0, 80);
      const p = (await tx.execute(sql`insert into pos_order (property_id, outlet_id, ref, business_date, kind, covers, guest_name, phone, opened_by,
          delivery_address, delivery_landmark, delivery_paise, rider, delivery_pay, delivery_status)
        values (current_property_id(), ${outlet.id}, ${ref}, ${posDay()}, 'delivery', 1, ${o.name}, ${o.phone}, ${req.user!.id},
          ${address}, ${landmark}, ${o.deliveryPaise}, '', ${o.pay}, 'preparing') returning id`)).rows[0] as { id: string };
      for (const l of o.items)
        await tx.execute(sql`insert into pos_line (property_id, order_id, item_id, station_id, name_en, name_hi, qty, unit_paise, notes, text, created_by)
          values (current_property_id(), ${p.id}, ${l.itemId}, ${items.get(l.itemId)!.station_id as string}, ${l.name}, ${l.nameHi}, ${l.qty}, ${l.unitPaise}, '[]'::jsonb, '', ${req.user!.id})`);
      await tx.execute(sql`update online_order set status = 'accepted', eta_min = ${etaMin}, pos_order_id = ${p.id}, decided_at = now() where id = ${id}`);
      await audit(tx, { actorId: req.user!.id, actorLabel: req.user!.name, action: 'online.accepted', entity: 'online_order', entityId: id, data: { ref: o.ref, order: ref, etaMin } });
      await emit(tx, 'pos.changed', { orderId: p.id });
      await emit(tx, 'online.changed', {});
      return { posOrderId: p.id, ref };
    });
  }

  @Post(':id/reject') @HttpCode(200)
  reject(@R() req: Req, @Param('id', new ParseUUIDPipe()) id: string, @Body() body: unknown) {
    const { reason } = parse(RejectOnlineInput, body);
    return this.tx(req, async tx => {
      const r = (await tx.execute(sql`update online_order set status = 'rejected', reason = ${reason}, decided_at = now() where id = ${id} and status = 'new' returning ref`)).rows[0] as { ref: number } | undefined;
      if (!r) return fail(409, 'already_decided', 'Someone already answered this order.');
      await audit(tx, { actorId: req.user!.id, actorLabel: req.user!.name, action: 'online.rejected', entity: 'online_order', entityId: id, data: { ref: r.ref, reason } });
      await emit(tx, 'online.changed', {});
      return { ok: true };
    });
  }

  /** The owner's settings, the outlets, and every dish with whether it shows online. */
  @Get('settings')
  settings(@R() req: Req) {
    return this.tx(req, async tx => {
      const s = settingsOf((await tx.execute(sql`select * from property_setting`)).rows[0] as Row | undefined);
      return {
        on: await this.addOn(tx), settings: s, orderUrl: await this.orderUrl(tx, req), maxBuildings: ONLINE_MAX_BUILDINGS,
        outlets: (await tx.execute(sql`select id, name_en as "nameEn" from outlet where active order by created_at`)).rows,
        items: ((await tx.execute(sql`select i.id, i.name_en as "nameEn", i.price_paise::text as price, i.veg, i.available, i.online, c.name_en as category, c.outlet_id as "outletId"
          from menu_item i join menu_category c on c.id = i.category_id where i.active and c.active order by c.sort, c.name_en, i.sort, i.name_en`)).rows as Row[])
          .map(i => ({ ...i, pricePaise: Number(i.price), price: undefined })),
      };
    });
  }

  @Post('settings') @HttpCode(200)
  save(@R() req: Req, @Body() body: unknown) {
    this.boss(req);
    const i = parse(OnlineSettingsInput, body);
    const buildings = [...new Set(i.buildings.map(b => b.trim()))];
    return this.tx(req, async tx => {
      if (i.outletId && !(await tx.execute(sql`select 1 from outlet where id = ${i.outletId} and active`)).rows[0]) return fail(404, 'not_found', 'No such outlet.');
      await tx.execute(sql`insert into property_setting (property_id, online_open, online_outlet_id, online_min_paise, online_delivery_paise, online_buildings, online_from, online_to, online_whatsapp, online_note)
        values (current_property_id(), ${i.open}, ${i.outletId}, ${i.minPaise}, ${i.deliveryPaise}, ${JSON.stringify(buildings)}::jsonb, ${i.from}, ${i.to}, ${i.whatsapp}, ${i.note})
        on conflict (property_id) do update set online_open = excluded.online_open, online_outlet_id = excluded.online_outlet_id, online_min_paise = excluded.online_min_paise,
          online_delivery_paise = excluded.online_delivery_paise, online_buildings = excluded.online_buildings, online_from = excluded.online_from, online_to = excluded.online_to,
          online_whatsapp = excluded.online_whatsapp, online_note = excluded.online_note`);
      await audit(tx, { actorId: req.user!.id, actorLabel: req.user!.name, action: 'online.settings', entity: 'property_setting', data: { open: i.open, from: i.from, to: i.to, buildings: buildings.length } });
      await emit(tx, 'online.changed', {});
      return { ok: true };
    });
  }

  /** Taking orders now, or paused (one tap at a busy lunch hour). Anyone at the counter can pause and reopen. */
  @Post('open') @HttpCode(200)
  open(@R() req: Req, @Body() body: unknown) {
    const { open } = parse(z.object({ open: z.boolean() }).strict(), body);
    return this.tx(req, async tx => {
      await tx.execute(sql`insert into property_setting (property_id, online_open) values (current_property_id(), ${open})
        on conflict (property_id) do update set online_open = excluded.online_open`);
      await audit(tx, { actorId: req.user!.id, actorLabel: req.user!.name, action: open ? 'online.opened' : 'online.paused', entity: 'property_setting' });
      await emit(tx, 'online.changed', {});
      return { ok: true, open };
    });
  }

  /** A dish on or off the online menu (it stays on the counter's menu either way). */
  @Post('items/:id') @HttpCode(200)
  item(@R() req: Req, @Param('id', new ParseUUIDPipe()) id: string, @Body() body: unknown) {
    this.boss(req);
    const { online } = parse(z.object({ online: z.boolean() }).strict(), body);
    return this.tx(req, async tx => {
      const r = (await tx.execute(sql`update menu_item set online = ${online}, updated_at = now() where id = ${id} and active returning name_en`)).rows[0];
      if (!r) return fail(404, 'not_found', 'No such dish.');
      await emit(tx, 'menu.changed', { itemId: id });
      return { ok: true };
    });
  }
}

const RelayInput = z.object({
  request: z.object({
    v: z.literal(1), propertyId: z.string().uuid(), fingerprint: z.string().min(8).max(200), nonce: z.string().regex(/^[A-Za-z0-9_-]{16,64}$/), at: z.string().datetime(),
    ack: z.array(z.string().uuid()).max(200),
    updates: z.array(z.object({ id: z.string().uuid(), status: z.enum(ONLINE_STATUSES), etaMin: z.number().int().min(5).max(180).nullable(),
      reason: z.string().max(120).nullable(), at: z.string().datetime() }).strict()).max(200),
  }).strict(),
  signature: z.string().max(200),
});
/** A status can only move forward; the end states never change again. */
const RANK: Record<OnlineStatus, number> = { new: 0, accepted: 1, out: 2, delivered: 3, rejected: 3, cancelled: 3 };

@Controller('sync') @NoTenant()
export class OnlineRelayController {
  constructor(@Inject(DB) private readonly db: Db, @Inject(CONFIG) private readonly cfg: Config) {}

  /**
   * The offline PC, every 15 seconds while online orders are on: "I now have these orders (ack), these changed
   * (updates); anything new?" Signed with its device key, like the sync. Repeating a request changes nothing.
   */
  @Post('orders') @HttpCode(200)
  async orders(@R() req: Req, @Body() body: unknown) {
    if (this.cfg.FIXED_SITE) return fail(404, 'not_found', 'Not available here.');
    limit(`relay:${req.ip}`, 40, 60_000, 'Too many requests from this connection. Wait a minute.');
    const { request, signature } = parse(RelayInput, body) as { request: OnlineRelayRequest; signature: string };
    const dev = (await this.db.execute(sql`select licence_device(${request.propertyId}, ${request.fingerprint}) as d`)).rows[0] as { d: { keyId: string; publicKey: string | null } | null };
    let ok = false;
    try { ok = !!dev.d?.publicKey && verify(null, Buffer.from(canonicalJson(request)), createPublicKey(dev.d.publicKey), Buffer.from(signature, 'base64')); } catch { ok = false; }
    if (!ok) return fail(403, 'not_this_pc', 'This computer is not the activated PC of this hotel.');
    if (Math.abs(Date.parse(request.at) - Date.now()) > 15 * 60_000) return fail(409, 'clock', 'This computer’s clock is wrong; online orders need the right time.');
    return withTenant(this.db, request.propertyId, async tx => {
      const p = (await tx.execute(sql`select slug, online_orders from property where id = current_property_id()`)).rows[0] as { slug: string; online_orders: boolean };
      const orderUrl = `${this.cfg.APP_ORIGIN_TEMPLATE.replace('{slug}', p.slug)}/order`;
      await tx.execute(sql`insert into online_relay (property_id, seen_at, order_url) values (current_property_id(), now(), ${orderUrl})
        on conflict (property_id) do update set seen_at = now(), order_url = excluded.order_url`);
      if (request.ack.length) await tx.execute(sql`update online_order set pulled_at = now() where pulled_at is null and id in (${sql.join(request.ack.map(a => sql`${a}`), sql`, `)})`);
      let changed = false;
      for (const u of request.updates) {
        const cur = (await tx.execute(sql`select status from online_order where id = ${u.id} for update`)).rows[0] as { status: OnlineStatus } | undefined;
        if (!cur || cur.status === u.status || RANK[u.status] < RANK[cur.status] || RANK[cur.status] === 3) continue;
        await tx.execute(sql`update online_order set status = ${u.status}, eta_min = coalesce(${u.etaMin}, eta_min), reason = coalesce(${u.reason}, reason),
          decided_at = coalesce(decided_at, ${u.at}::timestamptz),
          out_at = case when ${u.status} in ('out', 'delivered') then coalesce(out_at, ${u.at}::timestamptz) else out_at end,
          delivered_at = case when ${u.status} = 'delivered' then ${u.at}::timestamptz else delivered_at end
          where id = ${u.id}`);
        changed = true;
      }
      if (changed) await emit(tx, 'online.changed', {});
      const fresh = p.online_orders ? (await tx.execute(sql`select id, ref, name, phone, company, building, floor, wanted, note, pay, items, subtotal_paise::text, delivery_paise::text,
          total_paise::text, token, created_at from online_order where pulled_at is null and status = 'new' order by created_at limit 50`)).rows as Row[] : [];
      return { on: p.online_orders, orderUrl, orders: fresh.map(r => ({ ...r, created_at: iso(r.created_at) })) };
    });
  }
}
