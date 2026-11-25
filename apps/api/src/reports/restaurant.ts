/**
 * Restaurant reports (S8): item-wise sales (by item, category and outlet), hourly sales and settlement by mode; KOT
 * cancellations and kitchen prep times; captain / waiter sales and table turnover.
 *
 * Sales are what was billed or posted to a room (before GST, after the order's discount), by the order's business
 * date. Settlement is money received (with GST), by the business day it was received.
 */
import { daysBetween, pct, per, type ReportTable } from '@pahuna/domain';
import { sql } from 'drizzle-orm';
import { bizDay, cols, dateIn, iso, num, rows, table, type Ctx } from './kit.js';

/** A line's value: quantity × (price + priced notes), as the bill makes it. */
const AMOUNT = sql`pl.qty * (pl.unit_paise + coalesce((select sum((n->>'pricePaise')::bigint) from jsonb_array_elements(pl.notes) n), 0))`;
const SOLD = sql`o.status in ('billed', 'settled', 'posted_to_room')`;
const outletIs = (c: Ctx) => (c.q.outlet ? sql`and o.outlet_id = ${c.q.outlet}` : sql``);
const name = (c: Ctx, en: unknown, hi: unknown) => (c.q.lang === 'hi' && hi ? hi as string : en as string);

export async function items(c: Ctx): Promise<ReportTable[]> {
  const lines = sql`pos_line pl join pos_order o on o.id = pl.order_id join menu_item mi on mi.id = pl.item_id join menu_category mc on mc.id = mi.category_id
    where pl.cancelled_at is null and ${SOLD} and ${dateIn(c, 'o.business_date')} ${outletIs(c)}`;
  const byItem = await rows(c.tx, sql`select pl.item_id, max(pl.name_en) as en, max(pl.name_hi) as hi, max(mc.name_en) as cat_en, max(mc.name_hi) as cat_hi,
      sum(pl.qty)::int as qty, sum(${AMOUNT})::text as amount from ${lines} group by pl.item_id order by 7 desc, 2`);
  const byCat = await rows(c.tx, sql`select mc.id, mc.name_en as en, mc.name_hi as hi, sum(pl.qty)::int as qty, sum(${AMOUNT})::text as amount, count(distinct pl.item_id)::int as items
    from ${lines} group by mc.id order by 5 desc`);
  const orders = sql`pos_order o join outlet ou on ou.id = o.outlet_id left join document d on d.id = o.document_id
    where ${SOLD} and ${dateIn(c, 'o.business_date')} ${outletIs(c)}`;
  const gross = sql`(select coalesce(sum(${AMOUNT}), 0) from pos_line pl where pl.order_id = o.id and pl.cancelled_at is null)`;
  // The optional service charge (D-13), before GST: from the bill's frozen lines, or the folio line for food sent to a room.
  const sc = sql`coalesce((select sum((l->>'taxablePaise')::bigint) from jsonb_array_elements(d.snapshot->'lines') l where l->>'chargeCode' = 'SERVICE_CHARGE'),
    (select sum(f.amount_paise) from folio_line f where f.pos_order_id = o.id and f.charge_code = 'SERVICE_CHARGE'), 0)`;
  const byOutlet = await rows(c.tx, sql`select ou.name_en as en, ou.name_hi as hi, count(*)::int as orders, sum(o.covers)::int as covers, sum(${gross})::text as gross,
      sum(case when o.status = 'posted_to_room' then 0 else o.discount_paise end)::text as discount, sum(${sc})::text as sc from ${orders} group by ou.id order by 5 desc`);
  const hourly = await rows(c.tx, sql`select extract(hour from coalesce(d.created_at, o.closed_at, o.opened_at) at time zone 'Asia/Kolkata')::int as h, count(*)::int as orders,
      sum(${gross} - case when o.status = 'posted_to_room' then 0 else o.discount_paise end)::text as net from ${orders} group by 1 order by 1`);
  const settled = await rows(c.tx, sql`select p.mode, count(distinct p.order_id)::int as bills, sum(p.amount_paise)::text as amount
    from pos_payment p join pos_order o on o.id = p.order_id where ${bizDay(c, 'p.created_at')} between ${c.from}::date and ${c.to}::date ${outletIs(c)} group by 1`);
  const room = await rows(c.tx, sql`select count(*)::int as bills, coalesce(sum(${gross}), 0)::text as amount from pos_order o where o.status = 'posted_to_room' and ${dateIn(c, 'o.business_date')} ${outletIs(c)}`);
  const refunds = await rows(c.tx, sql`select p.mode, count(*)::int as bills, sum(p.amount_paise)::text as amount
    from pos_refund p join pos_order o on o.id = p.order_id where ${bizDay(c, 'p.created_at')} between ${c.from}::date and ${c.to}::date ${outletIs(c)} group by 1`);
  // S15 credit: bills settled on a company's account or a customer's due (not money yet), and dues collected (money).
  const credit = await rows(c.tx, sql`select count(distinct p.order_id)::int as bills, coalesce(sum(p.amount_paise), 0)::text as amount
    from pos_payment p join pos_order o on o.id = p.order_id where p.mode in ('company', 'due') and ${bizDay(c, 'p.created_at')} between ${c.from}::date and ${c.to}::date ${outletIs(c)}`);
  const duesIn = await rows(c.tx, sql`select x.mode, count(distinct d.order_id)::int as bills, sum(x.amount_paise)::text as amount
    from pos_due_payment x join pos_due d on d.id = x.due_id join pos_order o on o.id = d.order_id where ${bizDay(c, 'x.created_at')} between ${c.from}::date and ${c.to}::date ${outletIs(c)} group by 1`);
  // Sales by order type (dine-in, takeaway, room service, delivery), with delivery charges apart from the food.
  const byKind = await rows(c.tx, sql`select o.kind, count(*)::int as orders, sum(${gross})::text as gross, sum(case when o.status = 'posted_to_room' then 0 else o.discount_paise end)::text as discount,
      sum(case when o.document_id is null then 0 else o.delivery_paise end)::text as delivery from ${orders} group by o.kind`);
  const unpaid = await rows(c.tx, sql`select count(*)::int as bills, coalesce(sum(d.total_paise), 0)::text as amount from pos_order o join document d on d.id = o.document_id
    where o.status = 'billed' and ${dateIn(c, 'o.business_date')} ${outletIs(c)}`);
  const itemTotal = byItem.reduce((a, i) => a + num(i.amount), 0);
  const outletRows = byOutlet.map(o => ({ outlet: name(c, o.en, o.hi), orders: num(o.orders), covers: num(o.covers), gross: num(o.gross), discount: -num(o.discount), net: num(o.gross) - num(o.discount), serviceCharge: num(o.sc), perCover: per(num(o.gross) - num(o.discount), num(o.covers)) }));
  const nets = outletRows.reduce((a, o) => a + o.net, 0), covers = outletRows.reduce((a, o) => a + o.covers, 0);
  const modes = ['cash', 'upi', 'card'].map(m => { const s = settled.find(x => x.mode === m); return { mode: m, bills: num(s?.bills), amount: num(s?.amount) }; });
  return [
    table('by_item', cols('item:text category:text qty:int amount:money share:pct'), byItem.map(i => ({ item: name(c, i.en, i.hi), category: name(c, i.cat_en, i.cat_hi), qty: num(i.qty), amount: num(i.amount), share: pct(num(i.amount), itemTotal) })),
      { totals: { share: byItem.length ? 100 : 0 }, note: 'before_discount_and_gst' }),
    table('by_category', cols('category:text items:int qty:int amount:money share:pct'), byCat.map(x => ({ category: name(c, x.en, x.hi), items: num(x.items), qty: num(x.qty), amount: num(x.amount), share: pct(num(x.amount), itemTotal) })),
      { totals: { share: byCat.length ? 100 : 0, items: byItem.length } }),
    table('by_outlet', cols('outlet:text orders:int covers:int gross:money discount:money net:money serviceCharge:money perCover:money'), outletRows, { totals: { perCover: per(nets, covers) } }),
    table('hourly', cols('hour:text orders:int net:money'), hourly.map(h => ({ hour: `${String(num(h.h)).padStart(2, '0')}:00`, orders: num(h.orders), net: num(h.net) }))),
    table('settlement', cols('mode:enum bills:int amount:money'), [...modes,
      ...refunds.map(r => ({ mode: `refund_${r.mode as string}`, bills: num(r.bills), amount: -num(r.amount) })),
      ...duesIn.map(r => ({ mode: `due_${r.mode as string}`, bills: num(r.bills), amount: num(r.amount) })),
      { mode: 'room', bills: num(room[0]?.bills), amount: num(room[0]?.amount) }, { mode: 'on_credit', bills: num(credit[0]?.bills), amount: num(credit[0]?.amount) },
      ...settled.filter(x => x.mode === 'points').map(x => ({ mode: 'points', bills: num(x.bills), amount: num(x.amount) })),
      { mode: 'unpaid', bills: num(unpaid[0]?.bills), amount: num(unpaid[0]?.amount) }], { note: 'settlement_with_gst' }),
    table('by_kind', cols('kind:enum orders:int gross:money discount:money delivery:money net:money'), ['dine_in', 'takeaway', 'room_service', 'delivery'].map(k => {
      const r = byKind.find(x => x.kind === k);
      return { kind: k, orders: num(r?.orders), gross: num(r?.gross), discount: -num(r?.discount), delivery: num(r?.delivery), net: num(r?.gross) - num(r?.discount) + num(r?.delivery) };
    }).filter(r => r.orders > 0), { note: 'before_gst' }),
  ];
}

export async function kot(c: Ctx): Promise<ReportTable[]> {
  const cancelled = await rows(c.tx, sql`select pl.cancelled_at as at, pl.name_en, pl.name_hi, pl.qty, (${AMOUNT})::text as amount, k.number as kot, st.name_en as station, pl.cancel_reason, u.name as by,
      (select a.name from approval ap join app_user a on a.id = ap.approved_by where ap.entity = 'pos_line' and ap.entity_id = pl.id::text order by ap.at desc limit 1) as approved_by
    from pos_line pl join kot k on k.id = pl.kot_id join station st on st.id = k.station_id join app_user u on u.id = pl.cancelled_by
    where pl.cancelled_at is not null and ${bizDay(c, 'pl.cancelled_at')} between ${c.from}::date and ${c.to}::date order by pl.cancelled_at`);
  const mins = sql`extract(epoch from k.ready_at - k.created_at) / 60`;
  const byStation = await rows(c.tx, sql`select st.name_en as en, st.name_hi as hi, count(*)::int as kots, round(avg(${mins})::numeric, 1)::text as avg, round(max(${mins})::numeric)::int as longest
    from kot k join station st on st.id = k.station_id where k.ready_at is not null and ${dateIn(c, 'k.business_date')} group by st.id order by 3 desc`);
  const byItem = await rows(c.tx, sql`select pl.item_id, max(pl.name_en) as en, max(pl.name_hi) as hi, count(distinct k.id)::int as kots, sum(pl.qty)::int as qty,
      round(avg(${mins})::numeric, 1)::text as avg, round(max(${mins})::numeric)::int as longest
    from pos_line pl join kot k on k.id = pl.kot_id where pl.cancelled_at is null and k.ready_at is not null and ${dateIn(c, 'k.business_date')} group by pl.item_id order by 6 desc limit 100`);
  const all = await rows(c.tx, sql`select round(avg(${mins})::numeric, 1)::text as avg, round(max(${mins})::numeric)::int as longest from kot k where k.ready_at is not null and ${dateIn(c, 'k.business_date')}`);
  const avgAll = all[0]?.avg == null ? null : Number(all[0].avg), longAll = all[0]?.longest == null ? null : num(all[0].longest);
  return [
    table('cancelled', cols('at:datetime item:text qty:int amount:money kot:int station:text reason:text by:text approvedBy:text'), cancelled.map(x => ({
      at: iso(x.at), item: name(c, x.name_en, x.name_hi), qty: num(x.qty), amount: num(x.amount), kot: num(x.kot), station: x.station as string, reason: (x.cancel_reason as string | null) ?? '',
      by: x.by as string, approvedBy: (x.approved_by as string | null) ?? '' })), { totals: { kot: null } }),
    table('prep_station', cols('station:text kots:int avgMins:num1 longest:mins'), byStation.map(s => ({ station: name(c, s.en, s.hi), kots: num(s.kots), avgMins: Number(s.avg), longest: num(s.longest) })),
      { totals: { avgMins: avgAll, longest: longAll }, note: 'prep_from_kot_to_ready' }),
    table('prep_item', cols('item:text kots:int qty:int avgMins:num1 longest:mins'), byItem.map(s => ({ item: name(c, s.en, s.hi), kots: num(s.kots), qty: num(s.qty), avgMins: Number(s.avg), longest: num(s.longest) })),
      { totals: false }),
  ];
}

export async function captains(c: Ctx): Promise<ReportTable[]> {
  const gross = sql`(select coalesce(sum(${AMOUNT}), 0) from pos_line pl where pl.order_id = o.id and pl.cancelled_at is null)`;
  const net = sql`(${gross} - case when o.status = 'posted_to_room' then 0 else o.discount_paise end)`;
  const where = sql`${SOLD} and ${dateIn(c, 'o.business_date')}`;
  const people = await rows(c.tx, sql`select u.name, count(*)::int as orders, sum(o.covers)::int as covers, sum(${gross})::text as gross, sum(${net})::text as net,
      (select coalesce(sum(pl.qty), 0) from pos_line pl join pos_order x on x.id = pl.order_id where x.opened_by = u.id and pl.cancelled_at is not null and pl.kot_id is not null
        and ${dateIn(c, 'x.business_date')})::int as cancelled
    from pos_order o join app_user u on u.id = o.opened_by where ${where} group by u.id, u.name order by 5 desc`);
  const tables = await rows(c.tx, sql`select ou.name_en as outlet, t.name as tbl, t.seats, count(o.id)::int as orders, coalesce(sum(o.covers), 0)::int as covers, coalesce(sum(${net}), 0)::text as net,
      round(avg(extract(epoch from o.closed_at - o.opened_at) / 60) filter (where o.closed_at is not null)::numeric)::int as mins
    from dining_table t join outlet ou on ou.id = t.outlet_id left join pos_order o on o.table_id = t.id and o.kind = 'dine_in' and ${where}
    where t.active group by ou.name_en, t.id order by ou.name_en, t.sort, t.name`);
  const span = daysBetween(c.from, c.to) + 1;
  const pRows = people.map(p => ({ person: p.name as string, orders: num(p.orders), covers: num(p.covers), gross: num(p.gross), net: num(p.net), perCover: per(num(p.net), num(p.covers)), cancelled: num(p.cancelled) }));
  const tRows = tables.map(t => ({ outlet: t.outlet as string, table: t.tbl as string, seats: num(t.seats), orders: num(t.orders), turns: Math.round((num(t.orders) / span) * 10) / 10,
    covers: num(t.covers), avgMins: t.mins == null ? null : num(t.mins), net: num(t.net) }));
  const sum = (l: { net: number; covers: number }[]) => ({ net: l.reduce((a, x) => a + x.net, 0), covers: l.reduce((a, x) => a + x.covers, 0) });
  const tOrders = tRows.reduce((a, t) => a + t.orders, 0);
  return [
    table('by_captain', cols('person:text orders:int covers:int gross:money net:money perCover:money cancelled:int'), pRows, { totals: { perCover: per(sum(pRows).net, sum(pRows).covers) } }),
    table('tables', cols('outlet:text table:text seats:int orders:int turns:num1 covers:int avgMins:mins net:money'), tRows,
      { totals: { seats: null, turns: tRows.length ? Math.round((tOrders / span / tRows.length) * 10) / 10 : 0, avgMins: null }, note: 'turns_per_day' }),
  ];
}
