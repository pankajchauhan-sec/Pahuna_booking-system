/**
 * Rooms free per type per night, and the lock that makes "sell the last Deluxe" safe.
 *
 * Every sale of a room type (new booking, walk-in, new dates, confirming a hold) first locks the room_type rows it
 * touches (lockTypes), then counts (freeNights), then writes. Two desks selling the last Deluxe at the same moment
 * queue on the lock: the second one counts after the first committed and gets "sold out". Rooms themselves are
 * still guarded by the database (stay_no_double_booking).
 */
import type { Tx } from '@pahuna/db';
import { addDays, freeByNight, nightsOf, occupyingNights, type LocalDate, type Occupying } from '@pahuna/domain';
import { sql } from 'drizzle-orm';

export async function lockTypes(tx: Tx, typeIds: string[]): Promise<void> {
  const ids = [...new Set(typeIds)].sort(); // one order everywhere: no deadlocks between two multi-type bookings
  if (ids.length) await tx.execute(sql`select id from room_type where id in (${sql.join(ids.map(i => sql`${i}`), sql`, `)}) order by id for update`);
}

/**
 * Free rooms per type for each night in [from, to). Capacity is the active rooms of the type; a room out of order
 * is taken off tonight only (it has no end date yet). `except` leaves out stays being moved or confirmed.
 */
export async function freeNights(tx: Tx, from: LocalDate, to: LocalDate, today: LocalDate, except: string[] = []): Promise<Record<string, Record<LocalDate, number>>> {
  const cap = (await tx.execute(sql`select t.id, count(r.id)::int as rooms, count(r.id) filter (where r.ooo_reason is not null)::int as ooo
    from room_type t left join room r on r.room_type_id = t.id and r.active where t.active group by t.id`)).rows as { id: string; rooms: number; ooo: number }[];
  const rows = (await tx.execute(sql`select id, room_type_id, status, arrival::text as arrival, departure::text as departure, hold_expires_at
    from stay where status in ('hold', 'confirmed', 'in_house') and arrival < ${to} and (departure > ${from} or status = 'in_house')`)).rows as
    { id: string; room_type_id: string; status: string; arrival: string; departure: string; hold_expires_at: string | null }[];
  const stays: Occupying[] = rows.filter(r => !except.includes(r.id)).flatMap(r => {
    const o = occupyingNights({ status: r.status, arrival: r.arrival, departure: r.departure, holdExpiresAt: r.hold_expires_at ? new Date(r.hold_expires_at).toISOString() : null }, today);
    return o ? [{ typeId: r.room_type_id, ...o }] : [];
  });
  const nights = nightsOf(from, to);
  const free = freeByNight(Object.fromEntries(cap.map(c => [c.id, c.rooms])), stays, nights);
  // Out of order tonight: one fewer room of that type to sell tonight.
  for (const c of cap) if (c.ooo && free[c.id]?.[today] !== undefined) free[c.id]![today]! -= c.ooo;
  return free;
}

export const nightsFrom = (arrival: LocalDate, nights: number) => ({ from: arrival, to: addDays(arrival, nights) });
