/**
 * Room reports (S8): occupancy and revenue by day and by room type, the front desk's arrivals / departures / in-house
 * lists, bookings by source with what cancellations and no-shows cost, guest mix and repeat guests, housekeeping.
 */
import { billFor, countryName, daysBetween, kpiRates, nightsToBill, pct, per, type ReportTable } from '@pahuna/domain';
import { sql } from 'drizzle-orm';
import { inHouseStays, linesOf, propertyOf, routedNightsOf, supplierOf } from '../desk/data.js';
import { withNights } from '../desk/desk.controller.js';
import { bizDay, cols, inRange, iso, num, rows, table, type Ctx } from './kit.js';

/** ADR and RevPAR are averages: shown to the whole rupee, like the owner summary. */
const rupee = (paise: number | null) => (paise == null ? paise : Math.round(paise / 100) * 100);

const ROOM_CODES = sql`('ROOM', 'ROOM_CP', 'ROOM_MAP')`;
/** What the guest has paid on a folio (net of refunds and undone payments). */
const PAID = sql`(select coalesce(sum(case l.kind when 'payment' then l.amount_paise when 'refund' then -l.amount_paise
    else case o.kind when 'refund' then -l.amount_paise else l.amount_paise end end), 0)
  from folio_line l left join folio_line o on o.id = l.reverses_id
  where l.folio_id = f.id and l.pay_mode <> 'company' and (l.kind in ('payment', 'refund') or (l.kind = 'reversal' and o.kind in ('payment', 'refund'))))`;
const mask = (phone: unknown) => (phone ? `XXXXXX${String(phone).slice(-4)}` : '');

// ---- 4. occupancy and revenue ---------------------------------------------------------------------------
/**
 * Closed days come from the night audit's numbers (day_kpi), exactly as the owner summary shows them. Days not closed
 * yet (today) are worked out now and marked open: room revenue then counts tonight's rate for guests in house.
 */
export async function occupancy(c: Ctx): Promise<ReportTable[]> {
  const to = c.to < c.today ? c.to : c.today;
  const days = c.from > to ? [] : await rows(c.tx, sql`with days as (select g::date as d from generate_series(${c.from}::date, ${to}::date, interval '1 day') g)
    select days.d::text as date, k.business_date is not null as closed, k.rooms_total, k.rooms_ooo, k.rooms_sold, k.room_revenue::text as room_revenue,
      (select count(*) from room where active)::int as live_rooms, (select count(*) from room where active and ooo_reason is not null)::int as live_ooo,
      (select count(*) from stay s where s.status in ('in_house', 'checked_out') and s.room_id is not null and s.arrival <= days.d
         and (s.status = 'in_house' or coalesce((s.checked_out_at at time zone 'Asia/Kolkata')::date, s.departure) > days.d))::int as live_sold,
      (select coalesce(sum(l.amount_paise), 0) from folio_line l where l.business_date = days.d and l.kind in ('charge', 'discount', 'reversal') and l.charge_code in ${ROOM_CODES})::text as live_posted,
      (select coalesce(sum(s.rate_paise), 0) from stay s where s.status = 'in_house' and s.arrival <= days.d
         and not exists (select 1 from folio_line l where l.stay_id = s.id and l.business_date = days.d and l.kind = 'charge' and l.charge_code in ${ROOM_CODES}))::text as live_pending
    from days left join day_kpi k on k.business_date = days.d order by days.d`);
  const byDay = days.map(d => {
    const closed = d.closed === true;
    const total = closed ? num(d.rooms_total) : num(d.live_rooms), ooo = closed ? num(d.rooms_ooo) : num(d.live_ooo), sold = closed ? num(d.rooms_sold) : num(d.live_sold);
    const revenue = closed ? num(d.room_revenue) : num(d.live_posted) + num(d.live_pending);
    const k = kpiRates({ roomsTotal: total, roomsOoo: ooo, roomsSold: sold, roomRevenue: revenue });
    return { date: d.date as string, state: closed ? 'closed' : 'open', available: Math.max(0, total - ooo), ooo, sold, occupancy: k.occupancyPct, revenue, adr: rupee(k.adrPaise), revpar: rupee(k.revparPaise) };
  });
  const avail = byDay.reduce((a, d) => a + d.available, 0), sold = byDay.reduce((a, d) => a + d.sold, 0), rev = byDay.reduce((a, d) => a + d.revenue, 0);
  const types = await rows(c.tx, sql`select rt.name_en, rt.name_hi, (select count(*) from room r where r.room_type_id = rt.id and r.active)::int as rooms,
      (count(l.id) filter (where l.kind = 'charge') - count(l.id) filter (where l.kind = 'reversal'))::int as nights, coalesce(sum(l.amount_paise), 0)::text as revenue
    from room_type rt left join stay s on s.room_type_id = rt.id
      left join folio_line l on l.stay_id = s.id and l.business_date between ${c.from}::date and ${to}::date and l.kind in ('charge', 'discount', 'reversal') and l.charge_code in ${ROOM_CODES}
    where rt.active group by rt.id order by rt.sort, rt.name_en`);
  const span = c.from > to ? 0 : daysBetween(c.from, to) + 1, typeRev = types.reduce((a, t) => a + num(t.revenue), 0);
  const byType = types.map(t => {
    const available = num(t.rooms) * span, nights = num(t.nights), revenue = num(t.revenue);
    return { type: (c.q.lang === 'hi' && t.name_hi) ? t.name_hi as string : t.name_en as string, rooms: num(t.rooms), available, nights, occupancy: pct(nights, available), revenue, adr: rupee(per(revenue, nights)), revpar: rupee(per(revenue, available)), share: pct(revenue, typeRev) };
  });
  const tAvail = byType.reduce((a, t) => a + t.available, 0), tNights = byType.reduce((a, t) => a + t.nights, 0);
  return [
    table('by_day', cols('date:date state:enum available:int ooo:int sold:int occupancy:pct revenue:money adr:money revpar:money'), byDay,
      { totals: { state: null, occupancy: pct(sold, avail), adr: rupee(per(rev, sold)), revpar: rupee(per(rev, avail)) } }),
    table('by_type', cols('type:text rooms:int available:int nights:int occupancy:pct revenue:money adr:money revpar:money share:pct'), byType,
      { totals: { occupancy: pct(tNights, tAvail), adr: rupee(per(typeRev, tNights)), revpar: rupee(per(typeRev, tAvail)), share: byType.length ? 100 : 0 }, note: 'type_posted_nights' }),
  ];
}

// ---- 5. arrivals, departures, in house ----------------------------------------------------------------
export async function frontDesk(c: Ctx): Promise<ReportTable[]> {
  const d = c.from;
  const base = sql`from stay s join folio f on f.stay_id = s.id join booking b on b.id = s.booking_id join guest g on g.id = b.guest_id
    join room_type rt on rt.id = s.room_type_id left join room r on r.id = s.room_id`;
  const pick = sql`b.ref, g.name as guest, g.phone, r.number as room, rt.name_en as type, s.arrival::text as arrival, s.departure::text as departure, s.adults, s.children, s.plan,
    b.source, s.status, s.id, ${PAID}::text as paid, (s.checked_out_at at time zone 'Asia/Kolkata')::date::text as out_day`;
  const arrivals = await rows(c.tx, sql`select ${pick} ${base} where s.arrival = ${d} and s.status in ('hold', 'confirmed', 'in_house', 'checked_out') order by r.number nulls last, b.ref`);
  const departures = await rows(c.tx, sql`select ${pick} ${base} where (s.status = 'in_house' and s.departure = ${d})
      or (s.status = 'checked_out' and (s.checked_out_at at time zone 'Asia/Kolkata')::date = ${d}) order by r.number`);
  const staying = await rows(c.tx, sql`select ${pick} ${base} where s.arrival <= ${d} and (
      (s.status = 'in_house' and (s.departure > ${d} or ${d}::date <= ${c.today}::date))
      or (s.status = 'checked_out' and (s.checked_out_at at time zone 'Asia/Kolkata')::date > ${d})
      or (s.status = 'confirmed' and ${d}::date >= ${c.today}::date and s.departure > ${d})) order by r.number nulls last, b.ref`);
  // Balances of guests in house now, as the rack shows them (if they left today).
  const sup = supplierOf(await propertyOf(c.tx)), ih = await inHouseStays(c.tx), lines = await linesOf(c.tx, ih.map(s => s.folioId)), routed = await routedNightsOf(c.tx, ih);
  const balance = new Map(ih.map(s => { const posted = lines.get(s.folioId)!; return [s.id, billFor(withNights(s, posted, routed.get(s.id) ?? [], nightsToBill(s.arrival, c.today)).lines, sup).balancePaise]; }));
  const pax = (r: Record<string, unknown>) => `${num(r.adults)}${num(r.children) ? `+${num(r.children)}` : ''}`;
  const nights = (r: Record<string, unknown>) => daysBetween(r.arrival as string, r.departure as string);
  return [
    table('arrivals', cols('ref:int room:text guest:text phone:text type:text nights:int pax:text plan:text source:enum status:enum paid:money'), arrivals.map(r => ({
      ref: num(r.ref), room: (r.room as string | null) ?? '', guest: r.guest as string, phone: (r.phone as string | null) ?? '', type: r.type as string, nights: nights(r), pax: pax(r),
      plan: r.plan as string, source: r.source as string, status: r.status as string, paid: num(r.paid) })), { totals: { ref: null } }),
    table('departures', cols('room:text guest:text phone:text arrival:date nights:int status:enum paid:money balance:money'), departures.map(r => ({
      room: (r.room as string | null) ?? '', guest: r.guest as string, phone: (r.phone as string | null) ?? '', arrival: r.arrival as string,
      nights: daysBetween(r.arrival as string, (r.out_day as string | null) ?? (r.departure as string)), status: r.status as string, paid: num(r.paid), balance: balance.get(r.id as string) ?? 0 }))),
    table('in_house', cols('room:text guest:text phone:text arrival:date departure:date pax:text plan:text status:enum'), staying.map(r => ({
      room: (r.room as string | null) ?? '', guest: r.guest as string, phone: (r.phone as string | null) ?? '', arrival: r.arrival as string, departure: r.departure as string,
      pax: pax(r), plan: r.plan as string, status: r.status as string })), { totals: { pax: String(staying.reduce((a, r) => a + num(r.adults) + num(r.children), 0)) } }),
  ];
}

// ---- 9. bookings by source; cancellations and no-shows ---------------------------------------------------
export async function bookings(c: Ctx): Promise<ReportTable[]> {
  const mix = await rows(c.tx, sql`select b.source, count(distinct b.id)::int as bookings, count(s.id) filter (where s.status not in ('cancelled', 'no_show'))::int as rooms,
      coalesce(sum(s.departure - s.arrival) filter (where s.status not in ('cancelled', 'no_show')), 0)::int as nights,
      coalesce(sum((s.departure - s.arrival) * s.rate_paise) filter (where s.status not in ('cancelled', 'no_show')), 0)::text as value,
      count(s.id) filter (where s.status = 'cancelled')::int as cancelled, count(s.id) filter (where s.status = 'no_show')::int as no_shows,
      coalesce(sum((s.departure - s.arrival) * s.rate_paise) filter (where s.status in ('cancelled', 'no_show')), 0)::text as lost
    from booking b join stay s on s.booking_id = b.id where ${inRange(c, bizDay(c, 'b.created_at'))} group by b.source order by 5 desc`);
  const total = mix.reduce((a, m) => a + num(m.value), 0);
  const lost = await rows(c.tx, sql`select b.ref, g.name as guest, b.source, s.status, s.arrival::text as arrival, s.departure - s.arrival as nights, rt.name_en as type,
      coalesce(s.cancel_reason, '') as reason, ((s.departure - s.arrival) * s.rate_paise)::text as lost, ${PAID}::text as paid, s.cancelled_at
    from stay s join folio f on f.stay_id = s.id join booking b on b.id = s.booking_id join guest g on g.id = b.guest_id join room_type rt on rt.id = s.room_type_id
    where s.status in ('cancelled', 'no_show') and ${inRange(c, bizDay(c, 's.cancelled_at'))} order by s.cancelled_at`);
  return [
    table('by_source', cols('source:enum bookings:int rooms:int nights:int value:money share:pct cancelled:int noShows:int lost:money'), mix.map(m => ({
      source: m.source as string, bookings: num(m.bookings), rooms: num(m.rooms), nights: num(m.nights), value: num(m.value), share: pct(num(m.value), total),
      cancelled: num(m.cancelled), noShows: num(m.no_shows), lost: num(m.lost) })), { totals: { share: mix.length ? 100 : 0 }, note: 'by_booking_date' }),
    table('lost', cols('at:datetime ref:int guest:text source:enum status:enum arrival:date nights:int type:text reason:text lost:money paid:money'), lost.map(l => ({
      at: iso(l.cancelled_at), ref: num(l.ref), guest: l.guest as string, source: l.source as string, status: l.status as string, arrival: l.arrival as string, nights: num(l.nights),
      type: l.type as string, reason: l.reason as string, lost: num(l.lost), paid: num(l.paid) })), { totals: { ref: null } }),
  ];
}

// ---- 13. guests: where they come from, who comes back ----------------------------------------------------
export async function guests(c: Ctx): Promise<ReportTable[]> {
  const lang = c.q.lang === 'hi' ? 'hi' : 'en';
  const stays = sql`stay s join booking b on b.id = s.booking_id join guest g on g.id = b.guest_id
    where s.checked_in_at is not null and ${inRange(c, bizDay(c, 's.checked_in_at'))}`;
  const nights = sql`greatest(1, coalesce((s.checked_out_at at time zone 'Asia/Kolkata')::date, s.departure) - s.arrival)`;
  const nat = await rows(c.tx, sql`select g.nationality, count(distinct g.id)::int as guests, count(*)::int as stays, sum(${nights})::int as nights from ${stays} group by 1 order by 2 desc, 1`);
  const cities = await rows(c.tx, sql`select coalesce(nullif(initcap(trim(g.city)), ''), '—') as city, count(distinct g.id)::int as guests, count(*)::int as stays
    from ${stays} and g.nationality = 'IND' group by 1 order by 2 desc, 1 limit 30`);
  const repeat = await rows(c.tx, sql`with mine as (select distinct g.id from ${stays})
    select g.name, g.phone, g.city, count(s.id)::int as visits, min(s.arrival)::text as first, max(s.arrival)::text as last,
      coalesce((select sum(d.total_paise) from document d join folio f on f.id = d.folio_id join stay x on x.id = f.stay_id join booking xb on xb.id = x.booking_id where xb.guest_id = g.id), 0)::text as spend
    from guest g join booking b on b.guest_id = g.id join stay s on s.booking_id = b.id
    where g.id in (select id from mine) and s.checked_in_at is not null group by g.id having count(s.id) > 1 order by 4 desc, 6 desc limit 200`);
  const indian = nat.filter(n => n.nationality === 'IND'), foreign = nat.filter(n => n.nationality !== 'IND');
  const sum = (l: typeof nat, k: string) => l.reduce((a, n) => a + num(n[k]), 0);
  return [
    table('mix', cols('kind:enum guests:int stays:int nights:int'), [
      { kind: 'indian', guests: sum(indian, 'guests'), stays: sum(indian, 'stays'), nights: sum(indian, 'nights') },
      { kind: 'foreign', guests: sum(foreign, 'guests'), stays: sum(foreign, 'stays'), nights: sum(foreign, 'nights') }]),
    table('nationality', cols('country:text guests:int stays:int nights:int'), nat.map(n => ({ country: countryName(n.nationality as string, lang), guests: num(n.guests), stays: num(n.stays), nights: num(n.nights) }))),
    table('cities', cols('city:text guests:int stays:int'), cities.map(x => ({ city: x.city as string, guests: num(x.guests), stays: num(x.stays) })), { note: 'city_not_state' }),
    table('repeat', cols('guest:text phone:text city:text visits:int first:date last:date spend:money'), repeat.map(r => ({
      guest: r.name as string, phone: mask(r.phone), city: r.city as string, visits: num(r.visits), first: r.first as string, last: r.last as string, spend: num(r.spend) })), { totals: { visits: null } }),
  ];
}

// ---- 14. housekeeping --------------------------------------------------------------------------------------
export async function housekeeping(c: Ctx): Promise<ReportTable[]> {
  const people = await rows(c.tx, sql`select u.name, count(*) filter (where e.action = 'clean')::int as cleaned, count(*) filter (where e.action = 'service')::int as serviced,
      round(avg(e.minutes) filter (where e.action in ('clean', 'service') and e.minutes is not null), 1)::text as avg_mins,
      max(e.minutes) filter (where e.action in ('clean', 'service'))::int as longest, count(*) filter (where e.action = 'failed')::int as failed
    from room_status_event e join app_user u on u.id = coalesce(e.assignee, e.actor_id)
    where e.action in ('clean', 'service', 'failed') and ${inRange(c, bizDay(c, 'e.at'))} group by u.id, u.name order by 2 desc, 1`);
  const avgAll = await rows(c.tx, sql`select round(avg(e.minutes), 1)::text as a, max(e.minutes)::int as m from room_status_event e
    where e.action in ('clean', 'service') and e.minutes is not null and ${inRange(c, bizDay(c, 'e.at'))}`);
  // Out of order: from each "out of order" to the next "back in service" of the same room.
  const ev = await rows(c.tx, sql`select a.entity_id as room_id, a.action, a.at, a.actor_label, a.data->>'reason' as reason, coalesce(r.number, a.data->>'room') as room
    from audit_event a left join room r on r.id::text = a.entity_id where a.action in ('room.out_of_order', 'room.back_in_service') order by a.at, a.id`);
  type Period = { room: string; from: string | null; to: string | null; reason: string; by: string };
  const periods: Period[] = [], open = new Map<string, Period>();
  for (const e of ev) {
    const id = e.room_id as string;
    if (e.action === 'room.out_of_order') {
      if (open.has(id)) open.get(id)!.reason = e.reason as string; // the reason was changed while out of order
      else { const p = { room: e.room as string, from: iso(e.at), to: null, reason: (e.reason as string | null) ?? '', by: e.actor_label as string }; open.set(id, p); periods.push(p); }
    } else if (open.has(id)) { open.get(id)!.to = iso(e.at); open.delete(id); }
  }
  // Rooms out of order since before Pahuna kept these steps.
  for (const r of await rows(c.tx, sql`select id, number, ooo_reason from room where active and ooo_reason is not null`))
    if (!open.has(r.id as string)) periods.push({ room: r.number as string, from: null, to: null, reason: r.ooo_reason as string, by: '' });
  const startOf = (iso_: string | null) => (iso_ ? new Date(Date.parse(iso_) + 330 * 60_000).toISOString().slice(0, 10) : null);
  const now = Date.now();
  const ooo = periods.filter(p => (startOf(p.from) ?? '0000') <= c.to && (startOf(p.to) ?? '9999') >= c.from)
    .map(p => ({ room: p.room, from: p.from, to: p.to, days: p.from ? Math.round(((p.to ? Date.parse(p.to) : now) - Date.parse(p.from)) / 8_640_000) / 10 : null, reason: p.reason, by: p.by }));
  return [
    table('by_person', cols('person:text cleaned:int serviced:int avgMins:num1 longest:mins failed:int'), people.map(p => ({
      person: p.name as string, cleaned: num(p.cleaned), serviced: num(p.serviced), avgMins: p.avg_mins == null ? null : Number(p.avg_mins), longest: p.longest == null ? null : num(p.longest), failed: num(p.failed) })),
      { totals: { avgMins: avgAll[0]?.a == null ? null : Number(avgAll[0].a), longest: avgAll[0]?.m == null ? null : num(avgAll[0].m) } }),
    table('out_of_order', cols('room:text from:datetime to:datetime days:num1 reason:text by:text'), ooo, { totals: false }),
  ];
}

