/**
 * Housekeeping steps shared by the supervisor's board, the housekeeper's phone and the front desk:
 * what every room needs today, assign, start, finish, report a problem. Every step is logged in room_status_event.
 */
import { emit, type Tx } from '@pahuna/db';
import { HK_PRIORITY, hkNeed, minutesBetween, type HkNeed, type LocalDate } from '@pahuna/domain';
import { sql } from 'drizzle-orm';
import { fail } from '../common.js';

export const HK_STAFF_ROLES = ['housekeeper', 'hksup'] as const;

export interface HkRoom {
  id: string; number: string; floor: string; type: { en: string; hi: string }; hk: 'clean' | 'dirty' | 'inspect'; oooReason: string | null; issue: string | null;
  need: HkNeed; priority: number; assignee: { id: string; name: string } | null; startedAt: string | null;
  /** Who is in the room (in house) or arriving into it today; departure for in-house guests. */
  guest: string | null; departure: LocalDate | null; arrivingToday: boolean;
}

export async function hkRooms(tx: Tx, today: LocalDate, where = sql`true`): Promise<HkRoom[]> {
  const rows = (await tx.execute(sql`select r.id, r.number, r.floor, rt.name_en, rt.name_hi, r.hk_status, r.ooo_reason, r.hk_issue, r.hk_assignee, u.name as assignee_name,
      r.hk_started_at, r.hk_service_date::text as service_date, s.arrival::text as ih_arrival, s.departure::text as ih_departure, g.name as ih_guest,
      (select g2.name from stay a join booking b2 on b2.id = a.booking_id join guest g2 on g2.id = b2.guest_id
        where a.room_id = r.id and a.status = 'confirmed' and a.arrival = ${today} limit 1) as arriving_guest
    from room r join room_type rt on rt.id = r.room_type_id left join app_user u on u.id = r.hk_assignee
      left join stay s on s.room_id = r.id and s.status = 'in_house' left join booking b on b.id = s.booking_id left join guest g on g.id = b.guest_id
    where r.active and ${where} order by r.floor, length(r.number), r.number`)).rows as Record<string, string | null>[]; // every column is selected, so each is present (null or text)
  return rows.map(r => {
    const need = hkNeed({ hk: r.hk_status as HkRoom['hk'], outOfOrder: !!r.ooo_reason, arrivingToday: !!r.arriving_guest, serviceDate: r.service_date ?? null,
      inHouse: r.ih_arrival ? { arrival: r.ih_arrival, departure: r.ih_departure! } : null }, today);
    return {
      id: r.id!, number: r.number!, floor: r.floor!, type: { en: r.name_en!, hi: r.name_hi! }, hk: r.hk_status as HkRoom['hk'], oooReason: r.ooo_reason ?? null, issue: r.hk_issue ?? null,
      need, priority: HK_PRIORITY[need], assignee: r.hk_assignee ? { id: r.hk_assignee, name: r.assignee_name! } : null,
      startedAt: r.hk_started_at ? new Date(r.hk_started_at).toISOString() : null,
      guest: r.ih_guest ?? r.arriving_guest ?? null, departure: r.ih_departure ?? null, arrivingToday: !!r.arriving_guest,
    };
  });
}

const one = async (tx: Tx, roomId: string, today: LocalDate) => {
  await tx.execute(sql`select id from room where id = ${roomId} and active for update`);
  const r = (await hkRooms(tx, today, sql`r.id = ${roomId}`))[0];
  if (!r) return fail(404, 'not_found', 'There is no such room.');
  return r;
};
const log = (tx: Tx, roomId: string, action: string, actorId: string, extra: { assignee?: string | null; note?: string | null; minutes?: number | null } = {}) =>
  tx.execute(sql`insert into room_status_event (property_id, room_id, action, assignee, note, minutes, actor_id)
    values (current_property_id(), ${roomId}, ${action}, ${extra.assignee ?? null}, ${extra.note ?? null}, ${extra.minutes ?? null}, ${actorId})`);

/** Give a room to a housekeeper (or take it back). Only active housekeeping staff can be given rooms. */
export async function assignRoom(tx: Tx, roomId: string, userId: string | null, actorId: string, today: LocalDate) {
  const r = await one(tx, roomId, today);
  if (userId) {
    const u = (await tx.execute(sql`select role from app_user where id = ${userId} and status = 'active'`)).rows[0] as { role: string } | undefined;
    if (!u || !(HK_STAFF_ROLES as readonly string[]).includes(u.role)) return fail(422, 'not_housekeeping', 'Pick someone from the housekeeping team.');
  }
  // A new person starts fresh; taking the room back stops the clock.
  await tx.execute(sql`update room set hk_assignee = ${userId}, hk_started_at = null where id = ${roomId}`);
  await log(tx, roomId, 'assign', actorId, { assignee: userId });
  await emit(tx, 'room.hk', { roomId, assignee: userId, room: r.number });
  return { ok: true };
}

export async function startRoom(tx: Tx, roomId: string, actor: { id: string; role: string }, today: LocalDate) {
  const r = await one(tx, roomId, today);
  if (r.need === 'none') return fail(409, 'nothing_to_do', `Room ${r.number} doesn’t need cleaning now.`);
  if (r.need === 'inspect') return fail(409, 'waiting_inspection', `Room ${r.number} is cleaned and waiting for the supervisor.`);
  if (r.need === 'after_checkout') return fail(409, 'guest_still_in', `The guest in room ${r.number} hasn’t checked out yet.`);
  // A housekeeper who starts an unassigned room takes it.
  const assignee = r.assignee?.id ?? ((HK_STAFF_ROLES as readonly string[]).includes(actor.role) ? actor.id : null);
  if (!assignee) return fail(422, 'assign_first', 'Give the room to someone first.');
  await tx.execute(sql`update room set hk_assignee = ${assignee}, hk_started_at = now() where id = ${roomId}`);
  await log(tx, roomId, 'start', actor.id, { assignee });
  await emit(tx, 'room.hk', { roomId, cleaning: true, room: r.number });
  return { ok: true };
}

/**
 * Done: a staying guest's room is serviced for today; an empty room becomes Ready, or, when the hotel has inspection
 * on (D-55), waits for the supervisor. `canInspect`: the board and the desk may pass a room waiting for inspection;
 * the housekeeper's phone may not (nobody passes their own work).
 */
export async function finishRoom(tx: Tx, roomId: string, actorId: string, today: LocalDate, canInspect = true) {
  const r = await one(tx, roomId, today);
  if (r.need === 'inspect') return canInspect ? inspectRoom(tx, roomId, true, null, actorId, today) : fail(409, 'waiting_inspection', `Room ${r.number} is waiting for the supervisor.`);
  if (r.need === 'after_checkout') return fail(409, 'guest_still_in', `The guest in room ${r.number} hasn’t checked out yet.`);
  if (r.need === 'none' && r.hk === 'clean') return fail(409, 'nothing_to_do', `Room ${r.number} is already clean.`);
  const minutes = r.startedAt ? minutesBetween(r.startedAt, new Date().toISOString()) : null;
  if (r.need === 'stayover') await tx.execute(sql`update room set hk_service_date = ${today}, hk_assignee = null, hk_started_at = null where id = ${roomId}`);
  else if (await inspectionOn(tx)) await tx.execute(sql`update room set hk_status = 'inspect', hk_started_at = null where id = ${roomId}`); // keeps who cleaned it
  else await tx.execute(sql`update room set hk_status = 'clean', hk_assignee = null, hk_started_at = null where id = ${roomId}`);
  await log(tx, roomId, r.need === 'stayover' ? 'service' : 'clean', actorId, { assignee: r.assignee?.id ?? null, minutes });
  await emit(tx, 'room.hk', { roomId, room: r.number });
  return { ok: true, minutes };
}

export const inspectionOn = async (tx: Tx) => !!((await tx.execute(sql`select hk_inspect from property_setting`)).rows[0] as { hk_inspect: boolean } | undefined)?.hk_inspect;

/** The supervisor checks a cleaned room: passed → Ready; not passed → back to the same person, with what to fix. */
export async function inspectRoom(tx: Tx, roomId: string, pass: boolean, note: string | null, actorId: string, today: LocalDate) {
  const r = await one(tx, roomId, today);
  if (r.need !== 'inspect') return fail(409, 'not_waiting', `Room ${r.number} is not waiting for inspection.`);
  if (pass) await tx.execute(sql`update room set hk_status = 'clean', hk_assignee = null where id = ${roomId}`);
  else await tx.execute(sql`update room set hk_status = 'dirty', hk_issue = coalesce(${note}, hk_issue) where id = ${roomId}`);
  await log(tx, roomId, pass ? 'inspected' : 'failed', actorId, { assignee: r.assignee?.id ?? null, note });
  await emit(tx, 'room.hk', { roomId, room: r.number });
  return { ok: true };
}

/** A problem seen in the room (tap leaking, bulb gone). It shows on the desk until someone clears it. */
export async function reportIssue(tx: Tx, roomId: string, note: string | null, actorId: string, today: LocalDate) {
  const r = await one(tx, roomId, today);
  await tx.execute(sql`update room set hk_issue = ${note} where id = ${roomId}`);
  await log(tx, roomId, note ? 'issue' : 'issue_cleared', actorId, { note });
  await emit(tx, 'room.hk', { roomId, issue: note, room: r.number });
  return { ok: true };
}

/** Called at checkout: the room needs cleaning; the person already given the room keeps it. */
export const logDirty = (tx: Tx, roomId: string, actorId: string) => log(tx, roomId, 'dirty', actorId);
