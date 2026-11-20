import { Body, Controller, Get, HttpCode, Inject, Param, ParseUUIDPipe, Post, Query, Req as R } from '@nestjs/common';
import { audit, emit, nextCounter, nextDocSeq, withTenant, type Db, type Tx } from '@pahuna/db';
import { AddLinesInput, AvailabilityInput, billEscPos, CancelSentInput, CoversInput, EscPos, financialYear, formatInvoiceNo, gstinStateCode, isValidGstin, kotEscPos, lineAmount, MergeInput, MoveTableInput, NewOrderInput, posDay, PosDiscountInput, PosRefundInput, PostToRoomInput, refundBill, restaurantBill, routeKots, rupeesInWords, ServiceChargeInput, serviceChargeLabel, SettleInput, SplitInput, STATE_NAMES, tableLabel, zDay, type InvoiceSnapshot, type KotSlip, type OrderKind, type QuickNote, type Recipient } from '@pahuna/domain';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { CONFIG, DB, fail, parse, RequiresArea, type Req } from '../common.js';
import { AllowWhenReadOnly } from '../auth/access.guard.js';
import { approve } from '../controls/approvals.js';
import { DOC_ROW, issueCreditNote, type DocRow } from '../controls/credit.js';
import type { Config } from '../config.js';
import { kickMail } from '../billing/documents.controller.js';
import { EmailInvoiceInput, emailsOf, queueInvoiceEmail } from '../billing/mail.js';
import { pgConstraint, propertyOf, supplierOf, type Property } from '../desk/data.js';
import { Printing } from './printing.js';

type Row = Record<string, unknown>;
/** Hindi KOTs: the screen draws the slip and sends it as a picture; if it doesn't arrive in time, the English slip prints. */
const HINDI_WAIT_MS = 4000;
const RasterInput = z.object({ width: z.number().int().min(8).max(576), height: z.number().int().min(8).max(4000), bits: z.string().max(400_000) });
interface LineRow { id: string; item_id: string; station_id: string; name_en: string; name_hi: string; qty: number; unit_paise: string; notes: QuickNote[]; text: string; kot_id: string | null; cancelled_at: string | null; created_at: string }
interface OrderRow { id: string; outlet_id: string; ref: number; kind: OrderKind; table_id: string | null; table_name: string | null; stay_id: string | null; room: string | null; covers: number; guest_name: string; phone: string;
  status: string; document_id: string | null; opened_at: string; opened_by: string; captain: string; outlet: string; prefix: string; bill_printer_id: string | null; business_date: string;
  discount_paise: string; discount_reason: string | null; sc_bp: number; sc_waived_at: string | null; sc_waive_reason: string | null }

const ORDER_SQL = sql`select o.id, o.outlet_id, o.ref, o.kind, o.table_id, t.name as table_name, o.stay_id, r.number as room, o.covers, o.guest_name, o.phone, o.status, o.document_id,
    o.opened_at, o.opened_by, u.name as captain, ou.name_en as outlet, ou.prefix, ou.bill_printer_id, o.business_date::text as business_date, o.discount_paise::text, o.discount_reason,
    ou.service_charge_bp as sc_bp, o.sc_waived_at, o.sc_waive_reason
  from pos_order o join outlet ou on ou.id = o.outlet_id join app_user u on u.id = o.opened_by
  left join dining_table t on t.id = o.table_id left join stay s on s.id = o.stay_id left join room r on r.id = s.room_id`;
const orderById = async (tx: Tx, id: string, lock = false) =>
  (await tx.execute(sql`${ORDER_SQL} where o.id = ${id} ${lock ? sql`for update of o` : sql``}`)).rows[0] as OrderRow | undefined;
const linesOf = async (tx: Tx, orderId: string) =>
  (await tx.execute(sql`select id, item_id, station_id, name_en, name_hi, qty, unit_paise::text, notes, text, kot_id, cancelled_at, created_at from pos_line where order_id = ${orderId} order by created_at`)).rows as unknown as LineRow[];
/** An id list for `in (…)` (never empty: an empty list matches nothing). */
const ids = (a: string[]) => (a.length ? sql.join(a.map(x => sql`${x}`), sql`, `) : sql`null`);
const live = (lines: LineRow[]) => lines.filter(l => !l.cancelled_at);
const whereOf = (o: OrderRow) => tableLabel(o.kind, o.table_name, o.room, o.ref);
const lineText = (l: LineRow) => [l.name_en, ...l.notes.map(n => n.en)].join(', ');

const itemOf = (l: LineRow, qty = l.qty) => ({ description: lineText(l), qty, unitPaise: lineAmount({ qty: 1, unitPaise: Number(l.unit_paise), notes: l.notes }) });
/** The service charge this order carries now: the outlet's rate, unless the guest asked to remove it (D-13). */
const scBp = (o: OrderRow) => (o.sc_waived_at ? 0 : o.sc_bp);
/** The bill: each live line as a food charge, the discount and the optional service charge as their own lines (domain: restaurantBill). */
function billOf(p: Property, lines: LineRow[], date: string, recipient?: Recipient, discountPaise = 0, serviceChargeBp = 0) {
  return restaurantBill(live(lines).map(l => itemOf(l)), date, supplierOf(p), { recipient, discountPaise, serviceChargeBp });
}

/**
 * Restaurant POS (design R1–R6, Petpooja as the benchmark): the floor of tables, orders taken by captains on their
 * phones, KOTs to each kitchen station, bills from the outlet's own GST series, settle or post to a guest's room.
 */
@Controller('pos') @RequiresArea('pos')
export class PosController {
  /** Hindi KOTs waiting for their picture: the English fallback, ready to queue. */
  private readonly hindi = new Map<string, { timer: ReturnType<typeof setTimeout>; propertyId: string; printerId: string; userId: string; text: Uint8Array }>();
  constructor(@Inject(DB) private readonly db: Db, @Inject(Printing) private readonly printing: Printing, @Inject(CONFIG) private readonly cfg: Config) {}

  private tx<T>(req: Req, fn: (tx: Tx) => Promise<T>) { return withTenant(this.db, req.tenant!.id, fn); }
  private who(req: Req) { return { actorId: req.user!.id, actorLabel: req.user!.name }; }

  private async printKot(propertyId: string, kotId: string, printerId: string, userId: string, bytes: Uint8Array) {
    await withTenant(this.db, propertyId, async tx => {
      if (await this.printing.queue(tx, { printerId, kind: 'kot', refId: kotId, bytes, userId })) await tx.execute(sql`update kot set print_count = print_count + 1 where id = ${kotId}`);
    });
    this.printing.kick(propertyId);
  }

  /** The Hindi slip as a 1-bit picture (drawn by the screen, which has the fonts and shapes Devanagari). */
  @Post('kots/:id/raster') @HttpCode(200)
  async raster(@R() req: Req, @Param('id', new ParseUUIDPipe()) id: string, @Body() body: unknown) {
    const r = parse(RasterInput, body);
    const w = this.hindi.get(id);
    if (!w || w.propertyId !== req.tenant!.id) return { printed: false }; // too late: the English slip already went
    const bits = Buffer.from(r.bits, 'base64');
    if (bits.length !== Math.ceil(r.width / 8) * r.height) return fail(422, 'bad_raster', 'The slip picture is the wrong size.');
    clearTimeout(w.timer); this.hindi.delete(id);
    await this.printKot(w.propertyId, id, w.printerId, w.userId, new EscPos(r.width > 384 ? 80 : 58).raster(bits, r.width, r.height).feed(3).cut().bytes());
    return { printed: true };
  }

  /** Everything a POS screen needs once: outlets, the menu, stations, tables, printers. */
  @Get('setup')
  setup(@R() req: Req) {
    return this.tx(req, async tx => {
      const q = async (s: ReturnType<typeof sql>) => (await tx.execute(s)).rows as Row[];
      return {
        outlets: await q(sql`select id, name_en as "nameEn", name_hi as "nameHi", prefix, bill_printer_id as "billPrinterId", service_charge_bp as "serviceChargeBp" from outlet where active order by created_at`),
        stations: await q(sql`select id, name_en as "nameEn", name_hi as "nameHi", printer_id as "printerId", kot_language as "kotLanguage" from station where active order by name_en`),
        categories: await q(sql`select id, outlet_id as "outletId", name_en as "nameEn", name_hi as "nameHi", sort from menu_category where active order by sort, name_en`),
        items: (await q(sql`select id, category_id as "categoryId", station_id as "stationId", name_en as "nameEn", name_hi as "nameHi", short_code as "shortCode",
          price_paise::text as price, veg, notes, available, sort from menu_item where active order by sort, name_en`)).map(i => ({ ...i, pricePaise: Number(i.price), price: undefined })),
        tables: await q(sql`select id, outlet_id as "outletId", name, area, seats from dining_table where active order by sort, length(name), name`),
        printers: await q(sql`select id, name, kind, address, width from printer where active order by name`),
        inHouse: await q(sql`select s.id, r.number as room, g.name as guest from stay s join room r on r.id = s.room_id join booking b on b.id = s.booking_id
          join guest g on g.id = b.guest_id where s.status = 'in_house' order by length(r.number), r.number`),
      };
    });
  }

  /** The floor: every table's state, and the running takeaway / room-service orders. */
  @Get('floor')
  floor(@R() req: Req, @Query('outletId') outletId?: string) {
    return this.tx(req, async tx => {
      const orders = (await tx.execute(sql`${ORDER_SQL} where o.status in ('open', 'billed') ${outletId ? sql`and o.outlet_id = ${outletId}` : sql``} order by o.opened_at`)).rows as unknown as OrderRow[];
      const sums = new Map(((await tx.execute(sql`select order_id, sum(qty * (unit_paise + coalesce((select sum((n->>'pricePaise')::bigint) from jsonb_array_elements(notes) n), 0)))::text as amount,
          count(*) filter (where kot_id is null)::int as unsent, max(created_at) as last_at
        from pos_line where cancelled_at is null and order_id in (${ids(orders.map(o => o.id))}) group by order_id`)).rows as Row[]).map(r => [r.order_id as string, r]));
      const ready = new Map(((await tx.execute(sql`select order_id, count(*)::int as n from kot where status = 'ready' and order_id in (${ids(orders.map(o => o.id))}) group by order_id`)).rows as Row[])
        .map(r => [r.order_id as string, r.n as number]));
      return {
        orders: orders.map(o => ({ id: o.id, ref: o.ref, kind: o.kind, outletId: o.outlet_id, tableId: o.table_id, where: whereOf(o), status: o.status, covers: o.covers, captain: o.captain,
          openedAt: new Date(o.opened_at).toISOString(), amountPaise: Number(sums.get(o.id)?.amount ?? 0), unsent: (sums.get(o.id)?.unsent as number) ?? 0, readyKots: ready.get(o.id) ?? 0 })),
      };
    });
  }

  @Post('orders') @HttpCode(201)
  async open(@R() req: Req, @Body() body: unknown) {
    const input = parse(NewOrderInput, body);
    try {
      return await this.tx(req, async tx => {
        const outlet = (await tx.execute(sql`select id from outlet where id = ${input.outletId} and active`)).rows[0];
        if (!outlet) return fail(404, 'not_found', 'No such outlet.');
        if (input.stayId && !(await tx.execute(sql`select 1 from stay where id = ${input.stayId} and status = 'in_house'`)).rows[0]) return fail(409, 'not_in_house', 'That guest is not in the hotel.');
        const ref = await nextCounter(tx, `order:${input.outletId}`, 1);
        const o = (await tx.execute(sql`insert into pos_order (property_id, outlet_id, ref, business_date, kind, table_id, stay_id, covers, guest_name, phone, opened_by)
          values (current_property_id(), ${input.outletId}, ${ref}, ${posDay()}, ${input.kind}, ${input.kind === 'dine_in' ? input.tableId : null}, ${input.kind === 'room_service' ? input.stayId : null},
            ${input.covers}, ${input.guestName}, ${input.phone}, ${req.user!.id}) returning id`)).rows[0] as { id: string };
        await emit(tx, 'pos.changed', { orderId: o.id });
        return { id: o.id, ref };
      });
    } catch (e) {
      if (pgConstraint(e) === 'pos_order_one_per_table') return fail(409, 'table_busy', 'Someone just opened this table. Open its running order instead.');
      throw e;
    }
  }

  @Get('orders/:id')
  async one(@R() req: Req, @Param('id', new ParseUUIDPipe()) id: string) {
    return this.tx(req, async tx => {
      const o = await orderById(tx, id);
      if (!o) return fail(404, 'not_found', 'No such order.');
      const lines = await linesOf(tx, id), p = await propertyOf(tx);
      const kots = (await tx.execute(sql`select k.id, k.number, k.status, k.created_at, s.name_en as station from kot k join station s on s.id = k.station_id where k.order_id = ${id} order by k.number`)).rows as Row[];
      const pays = (await tx.execute(sql`select mode, amount_paise::text as amount from pos_payment where order_id = ${id} order by created_at`)).rows as Row[];
      const doc = o.document_id ? (await tx.execute(sql`select snapshot from document where id = ${o.document_id}`)).rows[0] as { snapshot: InvoiceSnapshot } | undefined : undefined;
      // Once billed, the totals are the bill's own (frozen); before that, worked out live.
      const bill = billOf(p, lines, o.business_date, undefined, Number(o.discount_paise), doc ? doc.snapshot.pos?.serviceChargeBp ?? 0 : scBp(o));
      const refunds = (await tx.execute(sql`select r.id, r.mode, r.amount_paise::text as amount, r.reason, r.items, r.created_at, d.id as document_id, d.number, u.name as by
        from pos_refund r join document d on d.id = r.document_id join app_user u on u.id = r.created_by where r.order_id = ${id} order by r.created_at`)).rows as Row[];
      const refundedQty = new Map<string, number>();
      for (const r of refunds) for (const it of r.items as { lineId: string; qty: number }[]) refundedQty.set(it.lineId, (refundedQty.get(it.lineId) ?? 0) + it.qty);
      return {
        id: o.id, ref: o.ref, kind: o.kind, status: o.status, outletId: o.outlet_id, outlet: o.outlet, where: whereOf(o), tableId: o.table_id, stayId: o.stay_id, room: o.room,
        covers: o.covers, guestName: o.guest_name, captain: o.captain, openedAt: new Date(o.opened_at).toISOString(), documentId: o.document_id,
        lines: lines.map(l => ({ id: l.id, itemId: l.item_id, name: { en: l.name_en, hi: l.name_hi }, qty: l.qty, unitPaise: Number(l.unit_paise), notes: l.notes, text: l.text,
          amountPaise: lineAmount({ qty: l.qty, unitPaise: Number(l.unit_paise), notes: l.notes }), kotId: l.kot_id, cancelled: !!l.cancelled_at, refundedQty: refundedQty.get(l.id) ?? 0 })),
        kots: kots.map(k => ({ id: k.id, number: k.number, status: k.status, station: k.station, at: new Date(k.created_at as string).toISOString() })),
        discountPaise: Number(o.discount_paise), discountReason: o.discount_reason,
        totals: doc ? doc.snapshot.totals : bill.tax.totals, regime: p.regime, payments: pays.map(x => ({ mode: x.mode, amountPaise: Number(x.amount) })),
        serviceCharge: { outletBp: o.sc_bp, bp: doc ? doc.snapshot.pos?.serviceChargeBp ?? 0 : scBp(o), paise: doc ? doc.snapshot.lines.filter(l => l.chargeCode === 'SERVICE_CHARGE').reduce((a, l) => a + l.taxablePaise, 0) : bill.serviceChargePaise,
          removed: !!o.sc_waived_at, reason: o.sc_waive_reason },
        refunds: refunds.map(r => ({ id: r.id, mode: r.mode, amountPaise: Number(r.amount), reason: r.reason, at: new Date(r.created_at as string).toISOString(), documentId: r.document_id, number: r.number, by: r.by })),
      };
    });
  }

  /** Items added by a captain; by default they go to the kitchen at once (one KOT per station). */
  @Post('orders/:id/lines') @HttpCode(200)
  async addLines(@R() req: Req, @Param('id', new ParseUUIDPipe()) id: string, @Body() body: unknown) {
    const input = parse(AddLinesInput, body);
    const out = await this.tx(req, async tx => {
      const o = await orderById(tx, id, true);
      if (!o) return fail(404, 'not_found', 'No such order.');
      if (o.status !== 'open') return fail(409, 'order_closed', 'This order is already billed. Start a new order for more items.');
      const items = new Map(((await tx.execute(sql`select i.id, i.name_en, i.name_hi, i.station_id, i.price_paise::text as price, i.notes, i.available, c.outlet_id
        from menu_item i join menu_category c on c.id = i.category_id where i.id in (${ids(input.lines.map(l => l.itemId))}) and i.active`)).rows as Row[]).map(r => [r.id as string, r]));
      for (const l of input.lines) {
        const it = items.get(l.itemId);
        if (!it || it.outlet_id !== o.outlet_id) return fail(422, 'not_on_menu', 'An item is not on this menu any more. Reload the menu.');
        if (!it.available) return fail(409, 'out_of_stock', `${it.name_en as string} is out of stock.`);
        const quick = (it.notes as QuickNote[]).filter(n => l.notes.includes(n.en));
        const notes = [...quick, ...(l.text ? [{ en: l.text, hi: '', pricePaise: 0 }] : [])];
        await tx.execute(sql`insert into pos_line (property_id, order_id, item_id, station_id, name_en, name_hi, qty, unit_paise, notes, text, created_by)
          values (current_property_id(), ${id}, ${l.itemId}, ${it.station_id as string}, ${it.name_en as string}, ${it.name_hi as string}, ${l.qty}, ${Number(it.price)}, ${JSON.stringify(notes)}::jsonb, ${l.text}, ${req.user!.id})`);
      }
      const kots = input.sendKot ? await this.sendKots(tx, req, o) : [];
      await emit(tx, 'pos.changed', { orderId: id });
      return { kots };
    });
    if (out.kots.length) this.printing.kick(req.tenant!.id);
    return out;
  }

  /** Send whatever is not yet in the kitchen. */
  @Post('orders/:id/kot') @HttpCode(200)
  async kot(@R() req: Req, @Param('id', new ParseUUIDPipe()) id: string) {
    const out = await this.tx(req, async tx => {
      const o = await orderById(tx, id, true);
      if (!o) return fail(404, 'not_found', 'No such order.');
      const kots = await this.sendKots(tx, req, o);
      if (!kots.length) return fail(409, 'nothing_to_send', 'Everything is already in the kitchen.');
      await emit(tx, 'pos.changed', { orderId: id });
      return { kots };
    });
    this.printing.kick(req.tenant!.id);
    return out;
  }

  private async sendKots(tx: Tx, req: Req, o: OrderRow): Promise<{ id: string; number: number; station: string; hindi: boolean }[]> {
    const pending = live(await linesOf(tx, o.id)).filter(l => !l.kot_id);
    const stations = new Map(((await tx.execute(sql`select s.id, s.name_en, s.printer_id, s.kot_language, p.width, p.kind from station s left join printer p on p.id = s.printer_id`)).rows as Row[]).map(s => [s.id as string, s]));
    const day = posDay(), out: { id: string; number: number; station: string; hindi: boolean }[] = [];
    for (const [stationId, lines] of routeKots(pending.map(l => ({ ...l, stationId: l.station_id })))) {
      const st = stations.get(stationId)!;
      const number = await nextCounter(tx, `kot:${o.outlet_id}:${day}`, 1);
      const k = (await tx.execute(sql`insert into kot (property_id, order_id, station_id, number, business_date, created_by) values (current_property_id(), ${o.id}, ${stationId}, ${number}, ${day}, ${req.user!.id})
        returning id, created_at`)).rows[0] as { id: string; created_at: string };
      await tx.execute(sql`update pos_line set kot_id = ${k.id} where id in (${ids(lines.map(l => l.id))})`);
      const slip: KotSlip = { outlet: o.outlet, station: st.name_en as string, number, where: whereOf(o), captain: req.user!.name, at: new Date(k.created_at).toISOString(),
        lines: lines.map(l => ({ qty: l.qty, name: l.name_en, notes: l.notes.map(n => n.en) })) };
      const text = kotEscPos(slip, (st.width as 58 | 80 | null) ?? 80), hindi = st.kot_language === 'hi' && st.printer_id && st.kind !== 'browser';
      if (hindi) {
        // Wait briefly for the screen's Hindi picture; the English slip prints if it doesn't come (after this transaction commits).
        const w = { propertyId: req.tenant!.id, printerId: st.printer_id as string, userId: req.user!.id, text };
        this.hindi.set(k.id, { ...w, timer: setTimeout(() => { if (this.hindi.delete(k.id)) void this.printKot(w.propertyId, k.id, w.printerId, w.userId, w.text).catch(() => {}); }, HINDI_WAIT_MS) });
      } else if (await this.printing.queue(tx, { printerId: st.printer_id as string | null, kind: 'kot', refId: k.id, bytes: text, userId: req.user!.id }))
        await tx.execute(sql`update kot set print_count = 1 where id = ${k.id}`);
      out.push({ id: k.id, number, station: st.name_en as string, hindi: !!hindi });
    }
    if (out.length) await emit(tx, 'kot.changed', { orderId: o.id });
    return out;
  }

  /** Before the kitchen has it: just gone. After: only with a reason (shown on the leak report, S6). */
  @Post('lines/:id/cancel') @HttpCode(200)
  cancelLine(@R() req: Req, @Param('id', new ParseUUIDPipe()) id: string, @Body() body: unknown) {
    return this.tx(req, async tx => {
      const l = (await tx.execute(sql`select l.id, l.kot_id, l.name_en, l.qty, o.status, o.id as order_id from pos_line l join pos_order o on o.id = l.order_id where l.id = ${id} and l.cancelled_at is null for update of l`)).rows[0] as Row | undefined;
      if (!l) return fail(404, 'not_found', 'No such item on the order.');
      if (l.status !== 'open') return fail(409, 'order_closed', 'The bill is already made.');
      const input = l.kot_id ? parse(CancelSentInput, body ?? {}) : null, reason = input?.reason ?? null;
      const needs = ((await tx.execute(sql`select coalesce((select kot_cancel_approval from property_setting where property_id = current_property_id()), true) as v`)).rows[0] as { v: boolean }).v;
      const by = input && needs ? await approve(tx, req, 'pos.cancel_sent', input.approval, { reason: input.reason, entity: 'pos_line', entityId: id, data: { item: l.name_en, qty: l.qty } }) : null;
      await tx.execute(sql`update pos_line set cancelled_at = now(), cancelled_by = ${req.user!.id}, cancel_reason = ${reason} where id = ${id}`);
      if (l.kot_id) await audit(tx, { ...this.who(req), action: 'pos.line_cancelled', entity: 'pos_line', entityId: id, data: { item: l.name_en, qty: l.qty, reason, approvedBy: by?.name ?? null } });
      await emit(tx, 'pos.changed', { orderId: l.order_id });
      return { ok: true };
    });
  }

  @Post('orders/:id/move') @HttpCode(200)
  async move(@R() req: Req, @Param('id', new ParseUUIDPipe()) id: string, @Body() body: unknown) {
    const { tableId } = parse(MoveTableInput, body);
    try {
      return await this.tx(req, async tx => {
        const o = await orderById(tx, id, true);
        if (!o || o.kind !== 'dine_in' || o.status !== 'open') return fail(409, 'cannot_move', 'Only a running table order can move.');
        const t = (await tx.execute(sql`select name from dining_table where id = ${tableId} and outlet_id = ${o.outlet_id} and active`)).rows[0] as { name: string } | undefined;
        if (!t) return fail(404, 'not_found', 'No such table in this outlet.');
        await tx.execute(sql`update pos_order set table_id = ${tableId} where id = ${id}`);
        await audit(tx, { ...this.who(req), action: 'pos.table_moved', entity: 'pos_order', entityId: id, data: { from: o.table_name, to: t.name } });
        await emit(tx, 'pos.changed', { orderId: id });
        return { ok: true };
      });
    } catch (e) {
      if (pgConstraint(e) === 'pos_order_one_per_table') return fail(409, 'table_busy', 'That table already has a running order. Merge the two instead.');
      throw e;
    }
  }

  /** Two tables become one bill: the other order's items move here. */
  @Post('orders/:id/merge') @HttpCode(200)
  merge(@R() req: Req, @Param('id', new ParseUUIDPipe()) id: string, @Body() body: unknown) {
    const { fromOrderId } = parse(MergeInput, body);
    return this.tx(req, async tx => {
      const into = await orderById(tx, id, true), from = await orderById(tx, fromOrderId, true);
      if (!into || !from || id === fromOrderId) return fail(404, 'not_found', 'No such order.');
      if (into.status !== 'open' || from.status !== 'open' || into.outlet_id !== from.outlet_id) return fail(409, 'cannot_merge', 'Only two running orders of the same outlet can be merged.');
      await tx.execute(sql`update pos_line set order_id = ${id} where order_id = ${fromOrderId}`);
      await tx.execute(sql`update kot set order_id = ${id} where order_id = ${fromOrderId}`);
      await tx.execute(sql`update pos_order set status = 'merged', merged_into = ${id}, closed_at = now() where id = ${fromOrderId}`);
      await tx.execute(sql`update pos_order set covers = covers + ${from.covers} where id = ${id}`);
      await audit(tx, { ...this.who(req), action: 'pos.merged', entity: 'pos_order', entityId: id, data: { from: whereOf(from), into: whereOf(into) } });
      await emit(tx, 'pos.changed', { orderId: id });
      return { ok: true };
    });
  }

  /** Separate bills: the chosen items become their own order, billed at once. */
  @Post('orders/:id/split') @HttpCode(201)
  split(@R() req: Req, @Param('id', new ParseUUIDPipe()) id: string, @Body() body: unknown) {
    const { lineIds } = parse(SplitInput, body);
    return this.tx(req, async tx => {
      const o = await orderById(tx, id, true);
      if (!o || o.status !== 'open') return fail(409, 'order_closed', 'Only a running order can be split.');
      const lines = live(await linesOf(tx, id));
      if (!lineIds.every(l => lines.some(x => x.id === l)) || lineIds.length >= lines.length) return fail(422, 'bad_split', 'Pick some, but not all, of the items.');
      const ref = await nextCounter(tx, `order:${o.outlet_id}`, 1);
      const n = (await tx.execute(sql`insert into pos_order (property_id, outlet_id, ref, business_date, kind, table_id, stay_id, covers, guest_name, opened_by, status)
        values (current_property_id(), ${o.outlet_id}, ${ref}, ${o.business_date}, ${o.kind}, ${o.table_id}, ${o.stay_id}, 1, ${o.guest_name}, ${req.user!.id}, 'billed') returning id`)).rows[0] as { id: string };
      await tx.execute(sql`update pos_line set order_id = ${n.id} where id in (${ids(lineIds)})`);
      const bill = await this.issueBill(tx, req, (await orderById(tx, n.id))!, {});
      await emit(tx, 'pos.changed', { orderId: id });
      return { orderId: n.id, ...bill };
    }).then(r => { this.printing.kick(req.tenant!.id); return r; });
  }

  /** How many guests sit at the table (for per-cover sales). Tables open with 2; a captain corrects it any time before the bill. */
  @Post('orders/:id/covers') @HttpCode(200)
  covers(@R() req: Req, @Param('id', new ParseUUIDPipe()) id: string, @Body() body: unknown) {
    const { covers } = parse(CoversInput, body);
    return this.tx(req, async tx => {
      const o = await orderById(tx, id, true);
      if (!o) return fail(404, 'not_found', 'No such order.');
      if (o.status !== 'open') return fail(409, 'already_billed', 'The bill is already made.');
      await tx.execute(sql`update pos_order set covers = ${covers} where id = ${id}`);
      await emit(tx, 'pos.changed', { orderId: id });
      return { ok: true };
    });
  }

  /** A discount on the food before the bill (0 removes it). Above the hotel's limit, a manager approves. */
  @Post('orders/:id/discount') @HttpCode(200)
  discount(@R() req: Req, @Param('id', new ParseUUIDPipe()) id: string, @Body() body: unknown) {
    const input = parse(PosDiscountInput, body);
    return this.tx(req, async tx => {
      const o = await orderById(tx, id, true);
      if (!o) return fail(404, 'not_found', 'No such order.');
      if (o.status !== 'open') return fail(409, 'already_billed', 'The bill is already made. A credit note is needed to change it.');
      const food = live(await linesOf(tx, id)).reduce((a, l) => a + lineAmount({ qty: l.qty, unitPaise: Number(l.unit_paise), notes: l.notes }), 0);
      if (input.amountPaise > food) return fail(422, 'discount_too_big', `The food is only ₹${(food / 100).toFixed(2)}.`);
      const limit = ((await tx.execute(sql`select coalesce((select discount_pct_desk from property_setting where property_id = current_property_id()), 10) as p`)).rows[0] as { p: number }).p;
      const by = input.amountPaise * 100 > food * limit ? await approve(tx, req, 'pos.discount', input.approval, { reason: input.reason, entity: 'pos_order', entityId: id, data: { amountPaise: input.amountPaise, of: food } }) : null;
      await tx.execute(sql`update pos_order set discount_paise = ${input.amountPaise}, discount_reason = ${input.amountPaise ? input.reason : null}, discount_by = ${input.amountPaise ? req.user!.id : null} where id = ${id}`);
      await audit(tx, { ...this.who(req), action: 'pos.discount', entity: 'pos_order', entityId: id, data: { amountPaise: input.amountPaise, of: food, reason: input.reason, approvedBy: by?.name ?? null } });
      await emit(tx, 'pos.changed', { orderId: id });
      return { ok: true };
    });
  }

  /** The GST invoice from the outlet's series. The order can then only be settled. */
  @Post('orders/:id/bill') @HttpCode(200)
  async bill(@R() req: Req, @Param('id', new ParseUUIDPipe()) id: string, @Body() body: unknown) {
    const { customer } = parse(z.object({ customer: SettleInput.shape.customer }), body ?? {});
    const out = await this.tx(req, async tx => {
      const o = await orderById(tx, id, true);
      if (!o) return fail(404, 'not_found', 'No such order.');
      if (o.status !== 'open') return fail(409, 'already_billed', 'This order already has its bill.');
      if (live(await linesOf(tx, id)).some(l => !l.kot_id)) return fail(409, 'kot_pending', 'Some items haven’t gone to the kitchen. Send the KOT first, or remove them.');
      return this.issueBill(tx, req, o, customer);
    });
    this.printing.kick(req.tenant!.id);
    return out;
  }

  private async issueBill(tx: Tx, req: Req, o: OrderRow, customer: { name?: string; gstin?: string }) {
    const lines = live(await linesOf(tx, o.id));
    if (!lines.length) return fail(422, 'empty', 'There is nothing on this order to bill.');
    const p = await propertyOf(tx), today = o.business_date;
    const gstin = customer.gstin ? customer.gstin : null;
    if (gstin && !isValidGstin(gstin)) return fail(422, 'bad_gstin', 'This GSTIN is not valid. Check it, or leave it empty.');
    const recipient: Recipient | undefined = gstin ? { name: customer.name || o.guest_name || 'Customer', gstin, stateCode: gstinStateCode(gstin) } : undefined;
    const bill = billOf(p, lines, today, recipient, Number(o.discount_paise), scBp(o));
    const docType = bill.tax.document, fy = financialYear(today), seq = await nextDocSeq(tx, docType, fy, `outlet:${o.outlet_id}`);
    const number = formatInvoiceNo(o.prefix, today, seq);
    const rState = recipient?.stateCode ?? null;
    const snapshot: InvoiceSnapshot = {
      v: 1, docType, number, date: today,
      supplier: { name: `${p.name} · ${o.outlet}`, legalName: p.legalName, address: p.address, gstin: p.gstin, phone: p.phone, stateCode: p.stateCode, stateName: STATE_NAMES[p.stateCode] ?? '', logoUrl: p.logoUrl, regime: p.regime },
      recipient: { name: customer.name || o.guest_name || 'Walk-in guest', gstin, address: '', stateCode: rState, stateName: rState ? STATE_NAMES[rState] ?? null : null },
      placeOfSupply: { code: bill.tax.placeOfSupply, name: STATE_NAMES[bill.tax.placeOfSupply] ?? '' },
      stay: null, pos: { outlet: o.outlet, where: whereOf(o), orderRef: o.ref, covers: o.covers, serviceChargeBp: scBp(o) },
      lines: bill.lines, totals: bill.tax.totals, notes: bill.tax.notes, payments: [], amountInWords: rupeesInWords(bill.tax.totals.grandTotalPaise), issuedBy: req.user!.name,
    };
    const t = bill.tax.totals;
    const doc = (await tx.execute(sql`insert into document (property_id, series, doc_type, fy, seq, number, doc_date, pos_order_id, recipient_name, recipient_gstin, place_of_supply,
        taxable_paise, cgst_paise, sgst_paise, igst_paise, non_gst_paise, round_off_paise, total_paise, snapshot, created_by)
      values (current_property_id(), ${`outlet:${o.outlet_id}`}, ${docType}, ${fy}, ${seq}, ${number}, ${today}, ${o.id}, ${snapshot.recipient.name}, ${gstin}, ${bill.tax.placeOfSupply},
        ${t.taxablePaise}, ${t.cgstPaise}, ${t.sgstPaise}, ${t.igstPaise}, ${t.nonGstPaise}, ${t.roundOffPaise}, ${t.grandTotalPaise}, ${JSON.stringify(snapshot)}::jsonb, ${req.user!.id}) returning id`)).rows[0] as { id: string };
    await tx.execute(sql`update pos_order set status = 'billed', document_id = ${doc.id} where id = ${o.id}`);
    const pr = (await tx.execute(sql`select width from printer where id = ${o.bill_printer_id}`)).rows[0] as { width: 58 | 80 } | undefined;
    await this.printing.queue(tx, { printerId: o.bill_printer_id, kind: 'bill', refId: doc.id, bytes: billEscPos(snapshot, pr?.width ?? 80), userId: req.user!.id });
    await audit(tx, { ...this.who(req), action: 'pos.billed', entity: 'document', entityId: doc.id, data: { number, totalPaise: t.grandTotalPaise, order: o.ref, serviceChargePaise: bill.serviceChargePaise } });
    await emit(tx, 'pos.changed', { orderId: o.id });
    return { documentId: doc.id, number, totalPaise: t.grandTotalPaise };
  }

  /** Paid: the payments must add up to the bill exactly (change for cash is the cashier's job). */
  @Post('orders/:id/settle') @HttpCode(200)
  async settle(@R() req: Req, @Param('id', new ParseUUIDPipe()) id: string, @Body() body: unknown) {
    const { payments } = parse(SettleInput, body);
    return this.tx(req, async tx => {
      const o = await orderById(tx, id, true);
      if (!o) return fail(404, 'not_found', 'No such order.');
      if (o.status !== 'billed') return fail(409, o.status === 'open' ? 'not_billed' : 'already_settled', o.status === 'open' ? 'Make the bill first.' : 'This bill is already settled.');
      const total = Number(((await tx.execute(sql`select total_paise::text as t from document where id = ${o.document_id}`)).rows[0] as { t: string }).t);
      const paid = payments.reduce((a, p) => a + p.amountPaise, 0);
      if (paid !== total) return fail(422, 'amount_mismatch', `The bill is ₹${(total / 100).toFixed(2)}; the payments add up to ₹${(paid / 100).toFixed(2)}.`);
      for (const p of payments) await tx.execute(sql`insert into pos_payment (property_id, order_id, mode, amount_paise, created_by) values (current_property_id(), ${id}, ${p.mode}, ${p.amountPaise}, ${req.user!.id})`);
      await tx.execute(sql`update pos_order set status = 'settled', closed_at = now() where id = ${id}`);
      await tx.execute(sql`update kot set status = 'served', served_at = coalesce(served_at, now()) where order_id = ${id} and status <> 'served'`);
      await audit(tx, { ...this.who(req), action: 'pos.settled', entity: 'pos_order', entityId: id, data: { payments } });
      await emit(tx, 'pos.changed', { orderId: id });
      return { ok: true };
    });
  }

  /**
   * Room service or a resident dining in: the food goes on the room's folio (one line, before tax) and the checkout
   * invoice charges the GST. No restaurant invoice is made, so nothing is billed twice.
   */
  @Post('orders/:id/post-to-room') @HttpCode(200)
  postToRoom(@R() req: Req, @Param('id', new ParseUUIDPipe()) id: string, @Body() body: unknown) {
    const { stayId } = parse(PostToRoomInput, body);
    return this.tx(req, async tx => {
      const o = await orderById(tx, id, true);
      if (!o) return fail(404, 'not_found', 'No such order.');
      if (o.status !== 'open') return fail(409, 'already_billed', 'This order already has its bill; settle it instead.');
      const lines = live(await linesOf(tx, id));
      if (!lines.length) return fail(422, 'empty', 'There is nothing on this order.');
      if (lines.some(l => !l.kot_id)) return fail(409, 'kot_pending', 'Send the KOT first.');
      // A group room that sends all its charges to the group's master folio posts the food there (S16).
      const s = (await tx.execute(sql`select s.id, case when s.route = 'all' and m.id is not null then m.id else f.id end as folio_id, r.number
        from stay s join folio f on f.stay_id = s.id and f.status = 'open' join room r on r.id = s.room_id
        left join folio m on m.booking_id = s.booking_id and m.kind = 'master' and m.status = 'open'
        where s.id = ${stayId} and s.status = 'in_house'`)).rows[0] as { id: string; folio_id: string; number: string } | undefined;
      if (!s) return fail(409, 'not_in_house', 'That guest is not in the hotel any more.');
      const amount = lines.reduce((a, l) => a + lineAmount({ qty: l.qty, unitPaise: Number(l.unit_paise), notes: l.notes }), 0);
      await tx.execute(sql`insert into folio_line (property_id, folio_id, stay_id, kind, charge_code, description, business_date, quantity, unit_paise, amount_paise, source, pos_order_id, created_by)
        values (current_property_id(), ${s.folio_id}, ${s.id}, 'charge', ${o.kind === 'room_service' ? 'FNB_ROOMSVC' : 'FNB'}, ${`${o.outlet} #${o.ref} (${lines.length} items)`},
          ${o.business_date}, 1, ${amount}, ${amount}, 'pos', ${id}, ${req.user!.id})`);
      // The optional service charge (D-13) is its own folio line, taxed with the food on the checkout invoice; the guest
      // can still have it undone at the desk (a reversal with a reason).
      const sc = billOf(await propertyOf(tx), lines, o.business_date, undefined, 0, scBp(o)).serviceChargePaise;
      if (sc > 0) await tx.execute(sql`insert into folio_line (property_id, folio_id, stay_id, kind, charge_code, description, business_date, quantity, unit_paise, amount_paise, source, pos_order_id, created_by)
        values (current_property_id(), ${s.folio_id}, ${s.id}, 'charge', 'SERVICE_CHARGE', ${`${serviceChargeLabel(scBp(o))} · ${o.outlet} #${o.ref}`},
          ${o.business_date}, 1, ${sc}, ${sc}, 'pos', ${id}, ${req.user!.id})`);
      await tx.execute(sql`update pos_order set status = 'posted_to_room', stay_id = ${s.id}, closed_at = now() where id = ${id}`);
      await audit(tx, { ...this.who(req), action: 'pos.posted_to_room', entity: 'pos_order', entityId: id, data: { room: s.number, amountPaise: amount, serviceChargePaise: sc, order: o.ref } });
      await emit(tx, 'pos.changed', { orderId: id });
      await emit(tx, 'folio.changed', { stayId: s.id });
      return { ok: true, room: s.number, amountPaise: amount, serviceChargePaise: sc };
    });
  }

  /** An order opened by mistake, nothing sent to the kitchen. */
  @Post('orders/:id/cancel') @HttpCode(200)
  cancel(@R() req: Req, @Param('id', new ParseUUIDPipe()) id: string) {
    return this.tx(req, async tx => {
      const o = await orderById(tx, id, true);
      if (!o || o.status !== 'open') return fail(409, 'cannot_cancel', 'Only a running order can be cancelled.');
      if (live(await linesOf(tx, id)).some(l => l.kot_id)) return fail(409, 'kot_sent', 'The kitchen already has items from this order. Cancel those items with a reason first.');
      await tx.execute(sql`update pos_line set cancelled_at = now(), cancelled_by = ${req.user!.id} where order_id = ${id} and cancelled_at is null`);
      await tx.execute(sql`update pos_order set status = 'cancelled', closed_at = now() where id = ${id}`);
      await emit(tx, 'pos.changed', { orderId: id });
      return { ok: true };
    });
  }

  /**
   * The optional service charge (D-13, CCPA guidelines 2022): the guest asks, staff remove it with one tap, no manager
   * needed (it is the guest's right), and it is recorded (who, when, why). On a running order it simply goes. On a bill
   * already made but not yet paid, the bill can't be edited: a credit note cancels it and a new bill without the
   * service charge is made in the same step. A paid bill is refunded instead.
   */
  @Post('orders/:id/service-charge') @HttpCode(200)
  async serviceCharge(@R() req: Req, @Param('id', new ParseUUIDPipe()) id: string, @Body() body: unknown) {
    const { on, reason } = parse(ServiceChargeInput, body);
    const why = reason || 'Guest asked to remove it';
    const out = await this.tx(req, async tx => {
      const o = await orderById(tx, id, true);
      if (!o) return fail(404, 'not_found', 'No such order.');
      if (o.status === 'open') {
        if (!on && !o.sc_bp) return fail(409, 'no_service_charge', 'This outlet charges no service charge.');
        if (on === !o.sc_waived_at) return { ok: true, documentId: null };
        await tx.execute(sql`update pos_order set sc_waived_at = ${on ? null : sql`now()`}, sc_waived_by = ${on ? null : req.user!.id}, sc_waive_reason = ${on ? null : why} where id = ${id}`);
        await audit(tx, { ...this.who(req), action: on ? 'pos.service_charge_restored' : 'pos.service_charge_removed', entity: 'pos_order', entityId: id, data: { order: o.ref, bp: o.sc_bp, reason: on ? null : why } });
        await emit(tx, 'pos.changed', { orderId: id });
        return { ok: true, documentId: null };
      }
      if (o.status !== 'billed') return fail(409, 'already_settled', 'This bill is paid. Refund the service charge with Refund instead.');
      if (on) return fail(409, 'already_billed', 'The bill is already made without it.');
      const d = (await tx.execute(sql`${DOC_ROW} where id = ${o.document_id}`)).rows[0] as unknown as DocRow;
      const sc = d.snapshot.lines.filter(l => l.chargeCode === 'SERVICE_CHARGE').reduce((a, l) => a + l.taxablePaise, 0);
      if (!sc) return fail(409, 'no_service_charge', 'This bill has no service charge.');
      if ((await tx.execute(sql`select 1 from document where original_id = ${d.id}`)).rows.length) return fail(409, 'already_credited', 'This bill already has a credit note.');
      const cn = await issueCreditNote(tx, d, `Service charge removed at the guest's request (${why})`, req.user!.name, req.user!.id);
      await tx.execute(sql`update pos_order set status = 'open', document_id = null, sc_waived_at = now(), sc_waived_by = ${req.user!.id}, sc_waive_reason = ${why} where id = ${id}`);
      await audit(tx, { ...this.who(req), action: 'pos.service_charge_removed', entity: 'pos_order', entityId: id, data: { order: o.ref, bp: o.sc_bp, amountPaise: sc, reason: why, creditNote: cn.number, against: d.number } });
      const r = d.snapshot.recipient;
      const bill = await this.issueBill(tx, req, (await orderById(tx, id, true))!, { name: r.gstin || r.name !== 'Walk-in guest' ? r.name : '', gstin: r.gstin ?? '' });
      return { ok: true, ...bill, creditNote: { documentId: cn.id, number: cn.number } };
    });
    if (out.documentId) this.printing.kick(req.tenant!.id);
    return out;
  }

  /**
   * Refund of a settled bill (D-66): some or all of its items, by quantity. A manager approves with their PIN; a credit
   * note from the credit-note series records it (tax at the bill's own rate, the items' share of the discount and the
   * service charge); the money goes back by cash, UPI or card and shows as money out in the collection report, the
   * cashier's shift and the leak report.
   */
  @Post('orders/:id/refund') @HttpCode(201)
  refund(@R() req: Req, @Param('id', new ParseUUIDPipe()) id: string, @Body() body: unknown) {
    const input = parse(PosRefundInput, body);
    return this.tx(req, async tx => {
      const o = await orderById(tx, id, true);
      if (!o) return fail(404, 'not_found', 'No such order.');
      if (o.status !== 'settled' || !o.document_id) return fail(409, 'not_settled', o.status === 'billed' ? 'This bill is not paid yet. Make a credit note instead.' : 'Only a paid bill can be refunded.');
      const d = (await tx.execute(sql`${DOC_ROW} where id = ${o.document_id}`)).rows[0] as unknown as DocRow;
      const before = (await tx.execute(sql`select items, amount_paise::text as amount from pos_refund where order_id = ${id}`)).rows as { items: { lineId: string; qty: number }[]; amount: string }[];
      if ((await tx.execute(sql`select 1 from document where original_id = ${d.id} and not partial`)).rows.length) return fail(409, 'already_credited', 'This bill was already refunded in full.');
      const lines = live(await linesOf(tx, id)), done = new Map<string, number>();
      for (const r of before) for (const it of r.items) done.set(it.lineId, (done.get(it.lineId) ?? 0) + it.qty);
      const want = new Map<string, number>();
      for (const it of input.items) want.set(it.lineId, (want.get(it.lineId) ?? 0) + it.qty);
      for (const [lineId, qty] of want) {
        const l = lines.find(x => x.id === lineId);
        if (!l) return fail(422, 'not_on_bill', 'An item is not on this bill.');
        if (qty > l.qty - (done.get(lineId) ?? 0)) return fail(422, 'too_many', `Only ${l.qty - (done.get(lineId) ?? 0)} × ${l.name_en} can still be refunded.`);
      }
      const all = lines.every(l => (done.get(l.id) ?? 0) + (want.get(l.id) ?? 0) === l.qty);
      const foodGross = lines.reduce((a, l) => a + lineAmount({ qty: l.qty, unitPaise: Number(l.unit_paise), notes: l.notes }), 0);
      const part = refundBill(d.snapshot, [...want].map(([lineId, qty]) => itemOf(lines.find(x => x.id === lineId)!, qty)), { foodGrossPaise: foodGross, discountPaise: Number(d.snapshot.lines.reduce((a, l) => a + (l.discountPaise ?? 0), 0)) });
      const refunded = before.reduce((a, r) => a + Number(r.amount), 0), left = Number(d.tot) - refunded;
      const totals = { ...part.tax.totals };
      // Rounding each refund to the rupee can't give back more than the bill: the last one takes what is left.
      if (all || totals.grandTotalPaise > left) { totals.roundOffPaise += left - totals.grandTotalPaise; totals.grandTotalPaise = left; }
      if (totals.grandTotalPaise <= 0) return fail(422, 'nothing_to_refund', 'There is nothing left to refund on this bill.');
      const approvedBy = await approve(tx, req, 'pos.refund', input.approval, { reason: input.reason, entity: 'pos_order', entityId: id,
        data: { number: d.number, amountPaise: totals.grandTotalPaise, mode: input.mode } });
      const full = all && !before.length;
      const cn = await issueCreditNote(tx, d, input.reason, req.user!.name, req.user!.id, full ? undefined : { lines: part.lines, totals });
      await tx.execute(sql`insert into pos_refund (property_id, order_id, document_id, mode, amount_paise, reason, items, created_by, approved_by)
        values (current_property_id(), ${id}, ${cn.id}, ${input.mode}, ${cn.totalPaise}, ${input.reason}, ${JSON.stringify([...want].map(([lineId, qty]) => ({ lineId, qty })))}::jsonb, ${req.user!.id}, ${approvedBy.id})`);
      await audit(tx, { ...this.who(req), action: 'pos.refund', entity: 'pos_order', entityId: id, data: {
        order: o.ref, against: d.number, creditNote: cn.number, amountPaise: cn.totalPaise, mode: input.mode, items: [...want].map(([lineId, qty]) => ({ item: lines.find(x => x.id === lineId)!.name_en, qty })),
        reason: input.reason, approvedBy: approvedBy.name } });
      await emit(tx, 'pos.changed', { orderId: id });
      return { documentId: cn.id, number: cn.number, amountPaise: cn.totalPaise, mode: input.mode, full };
    });
  }

  /** Email the bill (D-48): the guest's address typed in; queued, and sent when there is internet. */
  @Post('orders/:id/email') @HttpCode(202)
  async email(@R() req: Req, @Param('id', new ParseUUIDPipe()) id: string, @Body() body: unknown) {
    const input = parse(EmailInvoiceInput, body ?? {});
    const r = await this.tx(req, async tx => {
      const o = await orderById(tx, id);
      if (!o?.document_id) return fail(409, 'not_billed', 'There is no bill yet.');
      return queueInvoiceEmail(tx, req.user!, o.document_id, input);
    });
    kickMail(this.db, req.tenant!.id, this.cfg);
    return r;
  }

  @Get('orders/:id/emails')
  emails(@R() req: Req, @Param('id', new ParseUUIDPipe()) id: string) {
    return this.tx(req, async tx => {
      const o = await orderById(tx, id);
      if (!o?.document_id) return { guestEmail: null, emails: [] };
      return emailsOf(tx, o.document_id);
    });
  }

  /** The day's bills (restaurant business day): to reprint, email or refund one after the table has gone. */
  @Get('bills')
  bills(@R() req: Req, @Query('date') date?: string, @Query('outletId') outletId?: string) {
    const day = parse(zDay.default(posDay()), date);
    return this.tx(req, async tx => {
      const rows = (await tx.execute(sql`select o.id, o.ref, o.status, d.id as document_id, d.number, d.total_paise::text as total, d.recipient_name, d.created_at,
          coalesce((select sum(r.amount_paise) from pos_refund r where r.order_id = o.id), 0)::text as refunded,
          exists (select 1 from document x where x.original_id = d.id and not x.partial) as credited,
          (select string_agg(p.mode, ' + ' order by p.created_at) from pos_payment p where p.order_id = o.id) as modes
        from pos_order o join document d on d.id = o.document_id
        where o.business_date = ${day}::date and o.status in ('billed', 'settled') ${outletId ? sql`and o.outlet_id = ${outletId}` : sql``} order by d.created_at desc`)).rows as Row[];
      const orders = new Map(((await tx.execute(sql`${ORDER_SQL} where o.id in (${ids(rows.map(r => r.id as string))})`)).rows as unknown as OrderRow[]).map(o => [o.id, o]));
      return { date: day, bills: rows.map(r => ({ orderId: r.id, ref: r.ref, status: r.status, documentId: r.document_id, number: r.number, totalPaise: Number(r.total), refundedPaise: Number(r.refunded),
        credited: !!r.credited, recipient: r.recipient_name, modes: r.modes ?? '', at: new Date(r.created_at as string).toISOString(), where: orders.get(r.id as string) ? whereOf(orders.get(r.id as string)!) : '' })) };
    });
  }

  /** A restaurant bill or its credit note as issued, for the POS screen (captains have no Billing area). */
  @Get('documents/:id')
  async document(@R() req: Req, @Param('id', new ParseUUIDPipe()) id: string) {
    const r = await this.tx(req, async tx => (await tx.execute(sql`select d.id, d.snapshot from document d left join document o on o.id = d.original_id
      where d.id = ${id} and coalesce(d.pos_order_id, o.pos_order_id) is not null`)).rows[0] as { id: string; snapshot: object } | undefined);
    if (!r) return fail(404, 'not_found', 'No such bill.');
    return { id: r.id, ...r.snapshot };
  }
  @Post('documents/:id/printed') @HttpCode(204) @AllowWhenReadOnly()
  async printedBill(@R() req: Req, @Param('id', new ParseUUIDPipe()) id: string, @Body() body: unknown) {
    const { format } = parse(z.object({ format: z.enum(['a4', 'r80']) }), body ?? {});
    await this.tx(req, async tx => {
      const d = (await tx.execute(sql`select d.number from document d left join document o on o.id = d.original_id where d.id = ${id} and coalesce(d.pos_order_id, o.pos_order_id) is not null`)).rows[0] as { number: string } | undefined;
      if (!d) return fail(404, 'not_found', 'No such bill.');
      await audit(tx, { ...this.who(req), action: 'document.print', entity: 'document', entityId: id, data: { number: d.number, format } });
    });
  }

  /** Print the bill again (counted). */
  @Post('orders/:id/reprint') @HttpCode(200)
  async reprint(@R() req: Req, @Param('id', new ParseUUIDPipe()) id: string) {
    const out = await this.tx(req, async tx => {
      const o = await orderById(tx, id);
      if (!o?.document_id) return fail(409, 'not_billed', 'There is no bill yet.');
      const d = (await tx.execute(sql`select snapshot from document where id = ${o.document_id}`)).rows[0] as { snapshot: InvoiceSnapshot };
      const job = await this.printing.queue(tx, { printerId: o.bill_printer_id, kind: 'bill', refId: o.document_id, bytes: billEscPos(d.snapshot), userId: req.user!.id });
      await audit(tx, { ...this.who(req), action: 'document.print', entity: 'document', entityId: o.document_id, data: { number: d.snapshot.number, format: 'r80', reprint: true } });
      return { queued: !!job, documentId: o.document_id };
    });
    this.printing.kick(req.tenant!.id);
    return out;
  }
}

/** Kitchen display (design R5): open KOTs per station with timers; the cook marks them ready. Out-of-stock from here too. */
@Controller('kds') @RequiresArea('kds')
export class KdsController {
  constructor(@Inject(DB) private readonly db: Db) {}

  @Get()
  board(@R() req: Req, @Query('stationId') stationId?: string) {
    return withTenant(this.db, req.tenant!.id, async tx => {
      const kots = (await tx.execute(sql`select k.id, k.number, k.status, k.created_at, k.ready_at, s.id as station_id, s.name_en as station, s.name_hi as station_hi, o.kind, o.ref, t.name as table_name, r.number as room, u.name as captain
        from kot k join station s on s.id = k.station_id join pos_order o on o.id = k.order_id join app_user u on u.id = k.created_by
        left join dining_table t on t.id = o.table_id left join stay st on st.id = o.stay_id left join room r on r.id = st.room_id
        where k.status <> 'served' and (k.status <> 'ready' or k.ready_at > now() - interval '30 minutes') ${stationId ? sql`and k.station_id = ${stationId}` : sql``}
        order by k.created_at`)).rows as Row[];
      const lines = (await tx.execute(sql`select kot_id, qty, name_en, name_hi, notes, cancelled_at from pos_line where kot_id in (${ids(kots.map(k => k.id as string))}) order by created_at`)).rows as Row[];
      return {
        kots: kots.map(k => ({ id: k.id, number: k.number, status: k.status, stationId: k.station_id, station: k.station, stationHi: k.station_hi, at: new Date(k.created_at as string).toISOString(), captain: k.captain,
          where: tableLabel(k.kind as OrderKind, k.table_name as string | null, k.room as string | null, k.ref as number),
          lines: lines.filter(l => l.kot_id === k.id).map(l => ({ qty: l.qty, name: { en: l.name_en, hi: l.name_hi }, notes: (l.notes as QuickNote[]).map(n => ({ en: n.en, hi: n.hi })), cancelled: !!l.cancelled_at })) })),
      };
    });
  }

  @Post('kots/:id/status') @HttpCode(200)
  status(@R() req: Req, @Param('id', new ParseUUIDPipe()) id: string, @Body() body: unknown) {
    const { status } = parse(z.object({ status: z.enum(['preparing', 'ready', 'served']) }), body);
    return withTenant(this.db, req.tenant!.id, async tx => {
      const r = (await tx.execute(sql`update kot set status = ${status}, ready_at = case when ${status} = 'ready' then now() else ready_at end,
        served_at = case when ${status} = 'served' then now() else served_at end where id = ${id} returning order_id`)).rows[0] as { order_id: string } | undefined;
      if (!r) return fail(404, 'not_found', 'No such KOT.');
      await emit(tx, 'kot.changed', { orderId: r.order_id, status });
      return { ok: true };
    });
  }

  /** "Dal makhani is finished": greyed out on every captain's phone within a second. */
  @Post('items/:id/availability') @HttpCode(200)
  availability(@R() req: Req, @Param('id', new ParseUUIDPipe()) id: string, @Body() body: unknown) {
    const { available } = parse(AvailabilityInput, body);
    return withTenant(this.db, req.tenant!.id, async tx => {
      const r = (await tx.execute(sql`update menu_item set available = ${available}, updated_at = now() where id = ${id} and active returning name_en`)).rows[0] as { name_en: string } | undefined;
      if (!r) return fail(404, 'not_found', 'No such item.');
      await audit(tx, { actorId: req.user!.id, actorLabel: req.user!.name, action: available ? 'menu.back_in_stock' : 'menu.out_of_stock', entity: 'menu_item', entityId: id, data: { item: r.name_en } });
      await emit(tx, 'menu.changed', { itemId: id, available });
      return { ok: true };
    });
  }
}
