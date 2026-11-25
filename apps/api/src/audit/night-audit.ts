/**
 * The night audit (S7), for one property and one business day, inside the caller's transaction:
 *  1. post the night's room charge for every guest in house (once; the database refuses a second);
 *  2. guests who never arrived: marked no-show when nothing was paid; with an advance they are left for the desk to
 *     decide (refund or keep, D-52) and listed in the day's report;
 *  3. the day's numbers into day_kpi;
 *  4. the owner's day-end summary queued (WhatsApp / email), sent when there is internet;
 *  5. the day is locked (audited_through): the database refuses money dated on or before it (migration 0023, S17).
 */
import { audit, type Tx } from '@pahuna/db';
import { addDays, daySummaryText, isRoomCharge, nightsOf, type DayKpi, type LocalDate } from '@pahuna/domain';
import { sql } from 'drizzle-orm';
import { addLine, inHouseStays, linesOf, routedNightsOf } from '../desk/data.js';
import { nightFolio, withNights } from '../desk/desk.controller.js';

export interface AuditResult { date: LocalDate; nightsPosted: number; noShows: number; noShowsWithAdvance: { ref: number; guest: string; paidPaise: number }[]; kpi: DayKpi }

export async function closeDay(tx: Tx, date: LocalDate, by = 'night audit'): Promise<AuditResult> {
  const actor = ((await tx.execute(sql`select id from app_user where role = 'owner' and status = 'active' order by created_at limit 1`)).rows[0] as { id: string } | undefined)?.id;
  // 1. room nights
  let nightsPosted = 0;
  const stays = await inHouseStays(tx);
  const lines = await linesOf(tx, stays.map(s => s.folioId)), routed = await routedNightsOf(tx, stays);
  for (const s of stays) {
    if (!s.roomNumber || s.arrival > date || !actor) continue;
    // A group room's nights go to the group's master folio when it routes them there (S16).
    for (const n of withNights(s, lines.get(s.folioId) ?? [], routed.get(s.id) ?? [], nightsOf(s.arrival, addDays(date, 1))).toPost)
      if (await addLine(tx, { ...n, folioId: nightFolio(s), stayId: s.id, source: 'night_audit', userId: actor }, true)) nightsPosted++;
  }
  // 2. no-shows
  const missing = (await tx.execute(sql`select s.id, s.booking_id, b.ref, g.name, coalesce((select sum(case kind when 'payment' then amount_paise when 'refund' then -amount_paise else 0 end)
      from folio_line l where l.folio_id = f.id and l.kind in ('payment', 'refund')), 0)::text as paid
    from stay s join booking b on b.id = s.booking_id join guest g on g.id = b.guest_id join folio f on f.stay_id = s.id
    where s.status = 'confirmed' and s.arrival <= ${date}`)).rows as { id: string; booking_id: string; ref: number; name: string; paid: string }[];
  const withAdvance: AuditResult['noShowsWithAdvance'] = [];
  let noShows = 0;
  for (const m of missing) {
    if (Number(m.paid) > 0) { withAdvance.push({ ref: m.ref, guest: m.name, paidPaise: Number(m.paid) }); continue; }
    await tx.execute(sql`update stay set status = 'no_show', cancelled_at = now(), cancel_reason = 'Did not arrive (night audit)' where id = ${m.id}`);
    await tx.execute(sql`update booking set status = 'no_show' where id = ${m.booking_id} and not exists (select 1 from stay o where o.booking_id = ${m.booking_id} and o.status in ('hold', 'confirmed', 'in_house'))`);
    noShows++;
  }
  // 3. the day's numbers
  const n = (await tx.execute(sql`select
      (select count(*) from room where active)::int as rooms,
      (select count(*) from room where active and ooo_reason is not null)::int as ooo,
      (select count(*) from stay where status in ('in_house', 'checked_out') and room_id is not null and arrival <= ${date}
         and (status = 'in_house' or coalesce((checked_out_at at time zone 'Asia/Kolkata')::date, departure) > ${date}))::int as sold,
      (select count(*) from stay where (checked_in_at at time zone 'Asia/Kolkata')::date = ${date})::int as arrivals,
      (select count(*) from stay where (checked_out_at at time zone 'Asia/Kolkata')::date = ${date})::int as departures`)).rows[0] as Record<string, number>;
  const charges = (await tx.execute(sql`select l.charge_code, sum(l.amount_paise)::text as amount from folio_line l
      where l.business_date = ${date} and l.kind in ('charge', 'discount', 'reversal') and l.charge_code is not null and l.pay_mode is null group by l.charge_code`)).rows as { charge_code: string; amount: string }[];
  let room = 0, fnb = 0, other = 0;
  for (const c of charges) {
    const a = Number(c.amount);
    if (isRoomCharge(c.charge_code as never)) room += a; else if (c.charge_code === 'FNB' || c.charge_code === 'FNB_ROOMSVC' || c.charge_code === 'SERVICE_CHARGE') fnb += a; else other += a;
  }
  fnb += Number(((await tx.execute(sql`select coalesce(sum(taxable_paise), 0)::text as t from document where pos_order_id is not null and doc_date = ${date}
    or (doc_type = 'credit_note' and doc_date = ${date} and original_id in (select id from document where pos_order_id is not null))`)).rows[0] as { t: string }).t);
  const coll: Record<string, number> = {};
  for (const r of (await tx.execute(sql`select pay_mode as mode, sum(case kind when 'payment' then amount_paise else -amount_paise end)::text as a from folio_line
      where business_date = ${date} and kind in ('payment', 'refund') and pay_mode not in ('company', 'earlier', 'points') group by pay_mode
    union all select case when mode in ('company', 'due') then 'credit' else mode end, sum(amount_paise)::text from pos_payment where mode <> 'points' and (created_at at time zone 'Asia/Kolkata' - interval '4 hours')::date = ${date} group by 1
    union all select 'credit', sum(amount_paise)::text from folio_line where business_date = ${date} and kind = 'payment' and pay_mode = 'company'
    union all select mode, sum(amount_paise)::text from pos_due_payment where (created_at at time zone 'Asia/Kolkata' - interval '4 hours')::date = ${date} group by mode
    union all select mode, (-sum(amount_paise))::text from pos_refund where (created_at at time zone 'Asia/Kolkata' - interval '4 hours')::date = ${date} group by mode`)).rows as { mode: string; a: string }[])
    coll[r.mode] = (coll[r.mode] ?? 0) + Number(r.a);
  const kpi: DayKpi = { businessDate: date, roomsTotal: n.rooms!, roomsOoo: n.ooo!, roomsSold: n.sold!, roomRevenue: room, fnbRevenue: fnb, otherRevenue: other,
    collections: coll, arrivals: n.arrivals!, departures: n.departures!, noShows };
  await tx.execute(sql`insert into day_kpi (property_id, business_date, rooms_total, rooms_ooo, rooms_sold, room_revenue, fnb_revenue, other_revenue, collections, arrivals, departures, no_shows, closed_by)
    values (current_property_id(), ${date}, ${kpi.roomsTotal}, ${kpi.roomsOoo}, ${kpi.roomsSold}, ${room}, ${fnb}, ${other}, ${JSON.stringify(coll)}::jsonb, ${kpi.arrivals}, ${kpi.departures}, ${noShows}, ${by})
    on conflict do nothing`);
  // 4. the owner's summary
  const st = (await tx.execute(sql`select p.name, s.summary_enabled, s.summary_phones, s.summary_emails, s.summary_lang from property p left join property_setting s on s.property_id = p.id`)).rows[0] as
    { name: string; summary_enabled: boolean | null; summary_phones: string[] | null; summary_emails: string[] | null; summary_lang: 'en' | 'hi' | null };
  if (st.summary_enabled !== false) {
    const text = daySummaryText(st.name, kpi, st.summary_lang ?? 'en');
    for (const to of st.summary_phones ?? []) await tx.execute(sql`insert into notification (property_id, channel, recipient, kind, body) values (current_property_id(), 'whatsapp', ${to}, 'day_summary', ${text})`);
    for (const to of st.summary_emails ?? []) await tx.execute(sql`insert into notification (property_id, channel, recipient, kind, subject, body) values (current_property_id(), 'email', ${to}, 'day_summary', ${`${st.name}: day summary ${date.split('-').reverse().join('/')}`}, ${text})`);
  }
  // Restaurant orders still running at the close carry on into the next day: the closed day takes no new bills (S17 day lock).
  const ordersCarried = (await tx.execute(sql`update pos_order set business_date = ${addDays(date, 1)}::date where status = 'open' and business_date <= ${date}::date returning id`)).rows.length;
  await tx.execute(sql`insert into property_setting (property_id, audited_through) values (current_property_id(), ${date})
    on conflict (property_id) do update set audited_through = greatest(property_setting.audited_through, excluded.audited_through)`);
  await audit(tx, { actorLabel: by, action: 'night_audit.closed', entity: 'property', data: { date, nightsPosted, noShows, noShowsWithAdvance: withAdvance.length, roomsSold: kpi.roomsSold, ordersCarried } });
  return { date, nightsPosted, noShows, noShowsWithAdvance: withAdvance, kpi };
}
