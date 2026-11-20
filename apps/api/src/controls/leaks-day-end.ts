/**
 * The leak report's S17 sections (design C-8), kept apart from the older ones in controls.controller.ts:
 *  - unbilledKots: food sent to the kitchen that was on no bill when its restaurant day ended (the #1 restaurant leak):
 *    the order is still open, or was billed only after the day had turned (4 am, D-49);
 *  - zeroClosed: an order closed at ₹0 after the kitchen had it: cancelled once every item was taken off, or billed at ₹0;
 *  - earlyCheckouts: a guest left before the booked date, had paid more in advance than the final bill, and no refund
 *    was recorded (the difference went on extra charges or undone payments).
 * Each line says who, when and how much, and links to the order or the folio. Rows have the same columns as the older
 * sections (id, at, what, amount, reason, by) plus link_kind / link_id.
 */
import type { Tx } from '@pahuna/db';
import { posDay } from '@pahuna/domain';
import { sql } from 'drizzle-orm';

type Row = Record<string, unknown>;

/** A restaurant line's value: quantity × (price + priced notes), as the bill counts it. */
export const LINE_VALUE = sql.raw(`l.qty * (l.unit_paise + coalesce((select sum((n->>'pricePaise')::bigint) from jsonb_array_elements(l.notes) n), 0))`);
/** "Order #12 · table 4" / "Order #13 · takeaway". */
const ORDER_WHAT = sql.raw(`concat('Order #', o.ref, case when t.name is not null then concat(' · table ', t.name) when o.kind = 'room_service' then ' · room service' else concat(' · ', o.kind) end)`);

export async function dayEndLeaks(tx: Tx, from: string, to: string, now = new Date()) {
  const range = (col: string) => sql`(${sql.raw(col)} at time zone 'Asia/Kolkata')::date between ${from}::date and ${to}::date`;
  const q = async (s: ReturnType<typeof sql>) => (await tx.execute(s)).rows as Row[];
  return {
    unbilledKots: await q(sql`with k as (
        select l.order_id, min(k.created_at) as first_kot, min(k.business_date) as day, sum(${LINE_VALUE}) as amount,
          (array_agg(k.created_by order by k.created_at))[1] as sent_by
        from pos_line l join kot k on k.id = l.kot_id
        where l.cancelled_at is null and k.business_date between ${from}::date and ${to}::date and k.business_date < ${posDay(now)}::date
        group by l.order_id)
      select o.id, k.first_kot as at, ${ORDER_WHAT} as what, k.amount, u.name as by,
        case when o.status = 'open' then 'Still open, no bill'
          else concat('Billed later, ', to_char(b.billed_at at time zone 'Asia/Kolkata', 'DD Mon HH24:MI')) end as reason,
        'order' as link_kind, o.id as link_id
      from k join pos_order o on o.id = k.order_id left join app_user u on u.id = k.sent_by left join dining_table t on t.id = o.table_id
        left join document d on d.id = o.document_id
        cross join lateral (select coalesce(d.created_at, case when o.status = 'posted_to_room' then o.closed_at end) as billed_at) b
      where o.status = 'open' or b.billed_at > ((k.day + 1)::timestamp + interval '4 hours') at time zone 'Asia/Kolkata'
      order by k.first_kot desc`),
    zeroClosed: await q(sql`select o.id, coalesce(d.created_at, o.closed_at) as at, ${ORDER_WHAT} as what,
        sum(case when o.status = 'cancelled' or l.cancelled_at is null then ${LINE_VALUE} else 0 end) as amount,
        case when o.status = 'cancelled' then 'Cancelled after the KOT' else 'Billed at ₹0' end as reason,
        coalesce(du.name, cu.name) as by, 'order' as link_kind, o.id as link_id
      from pos_order o join pos_line l on l.order_id = o.id and l.kot_id is not null
        left join dining_table t on t.id = o.table_id left join document d on d.id = o.document_id left join app_user du on du.id = d.created_by
        left join lateral (select x.cancelled_by from pos_line x where x.order_id = o.id and x.cancelled_by is not null order by x.cancelled_at desc limit 1) lc on true
        left join app_user cu on cu.id = lc.cancelled_by
      where (o.status = 'cancelled' or (o.status in ('billed', 'settled') and d.total_paise = 0)) and ${range('coalesce(d.created_at, o.closed_at)')}
      group by o.id, o.ref, o.kind, o.status, o.closed_at, t.name, d.created_at, du.name, cu.name
      order by 2 desc`),
    earlyCheckouts: await q(sql`select s.id, s.checked_out_at as at,
        concat('Room ', r.number, ' · ', g.name, ' · left ', s.booked_departure - s.departure, case when s.booked_departure - s.departure = 1 then ' night' else ' nights' end, ' early') as what,
        m.advance - inv.total as amount,
        concat('Paid ₹', round(m.advance / 100.0), ' in advance, bill ₹', round(inv.total / 100.0), ', no refund recorded') as reason,
        u.name as by, 'stay' as link_kind, s.id as link_id
      from stay s join room r on r.id = s.room_id join booking b on b.id = s.booking_id join guest g on g.id = b.guest_id join folio f on f.stay_id = s.id
        left join app_user u on u.id = s.checked_out_by
        cross join lateral (select coalesce(sum(l.amount_paise) filter (where l.kind = 'payment' and l.source <> 'checkout'), 0) as advance,
            count(*) filter (where l.kind = 'refund') as refunds from folio_line l where l.folio_id = f.id) m
        cross join lateral (select coalesce((select d.total_paise from document d where d.stay_id = s.id and d.doc_type <> 'credit_note' order by d.created_at desc limit 1), 0) as total) inv
      where s.status = 'checked_out' and s.booked_departure > s.departure and ${range('s.checked_out_at')} and m.refunds = 0 and m.advance > inv.total
      order by s.checked_out_at desc`),
  };
}

/** The bills printed more than once (one row per bill), with who printed last, the bill's amount and where it belongs. */
export async function reprintedBills(tx: Tx, from: string, to: string) {
  return (await tx.execute(sql`select x.entity_id as id, max(x.at) as at, max(x.data->>'number') as what, count(*) - 1 as times,
      (select y.actor_label from audit_event y where y.action = 'document.print' and y.entity_id = x.entity_id order by y.id desc limit 1) as by,
      max(d.total_paise) as amount,
      case when max(d.pos_order_id::text) is not null then 'order' when max(d.stay_id::text) is not null then 'stay' end as link_kind,
      coalesce(max(d.pos_order_id::text), max(d.stay_id::text)) as link_id
    from audit_event x left join document d on d.id::text = x.entity_id
    where x.action = 'document.print' and (x.at at time zone 'Asia/Kolkata')::date between ${from}::date and ${to}::date
    group by x.entity_id having count(*) > 1 order by 2 desc`)).rows as Row[];
}
