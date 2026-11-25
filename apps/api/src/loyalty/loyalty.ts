/**
 * Loyalty points (D-121): the parts the restaurant's settle, the desk's checkout and credit notes call. A member is a
 * mobile number; the balance is the sum of their moves. Each member is locked while their points change, so two
 * counters can't spend the same points.
 */
import type { Tx } from '@pahuna/db';
import { LOYALTY_DEFAULTS, pointsFor, pointsToReverse, redeemProblem, type LoyaltySettings } from '@pahuna/domain';
import { sql } from 'drizzle-orm';
import { fail } from '../common.js';

export async function loyaltySettings(tx: Tx): Promise<LoyaltySettings> {
  const r = (await tx.execute(sql`select loyalty_on as on, loyalty_per_100 as "per100", loyalty_point_paise as "pointPaise", loyalty_min_redeem as "minRedeem" from property_setting`)).rows[0];
  return (r as unknown as LoyaltySettings | undefined) ?? LOYALTY_DEFAULTS;
}
export async function lockMember(tx: Tx, phone: string) {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtext('loyalty:' || current_property_id()::text || ${phone}))`);
}
export async function balanceOf(tx: Tx, phone: string): Promise<number> {
  return ((await tx.execute(sql`select coalesce(sum(points), 0)::int as b from loyalty_move where phone = ${phone}`)).rows[0] as { b: number }).b;
}

/** Pay with points: checked against the balance and the rules, then taken off. Returns the points used. */
export async function redeemPoints(tx: Tx, a: { phone: string | null; amountPaise: number; billPaise: number; userId: string; note: string }): Promise<number> {
  if (!a.phone) return fail(422, 'no_member', 'Add the customer’s mobile first: points belong to a mobile number.');
  const s = await loyaltySettings(tx);
  if (a.amountPaise % s.pointPaise !== 0) return fail(422, 'points_amount', `Points pay in steps of ₹${(s.pointPaise / 100).toFixed(2)}.`);
  const points = a.amountPaise / s.pointPaise;
  await lockMember(tx, a.phone);
  const problem = redeemProblem(s, await balanceOf(tx, a.phone), points, a.billPaise);
  if (problem) return fail(422, 'points_refused', problem);
  await tx.execute(sql`insert into loyalty_move (property_id, phone, kind, points, note, created_by) values (current_property_id(), ${a.phone}, 'redeem', ${-points}, ${a.note.slice(0, 120)}, ${a.userId})`);
  return points;
}

/** A paid bill earns points for its customer, once; nothing when points are off or the bill has no mobile. */
export async function earnPoints(tx: Tx, a: { phone: string | null; documentId: string; paise: number; userId: string; note: string }): Promise<number> {
  if (!a.phone || !/^[6-9]\d{9}$/.test(a.phone)) return 0;
  const s = await loyaltySettings(tx);
  const points = s.on ? pointsFor(a.paise, s.per100) : 0;
  if (points < 1) return 0;
  await lockMember(tx, a.phone);
  await tx.execute(sql`insert into loyalty_move (property_id, phone, kind, points, document_id, note, created_by)
    values (current_property_id(), ${a.phone}, 'earn', ${points}, ${a.documentId}, ${a.note.slice(0, 120)}, ${a.userId}) on conflict (document_id) where kind = 'earn' do nothing`);
  return points;
}

/** A credit note takes back what its bill earned, in proportion (several partial ones never take back more than all). */
export async function reversePoints(tx: Tx, a: { originalId: string; creditNoteId: string; creditPaise: number; billPaise: number; userId: string; number: string }): Promise<void> {
  const e = (await tx.execute(sql`select phone, points from loyalty_move where document_id = ${a.originalId} and kind = 'earn'`)).rows[0] as { phone: string; points: number } | undefined;
  if (!e) return;
  await lockMember(tx, e.phone);
  const back = -((await tx.execute(sql`select coalesce(sum(m.points), 0)::int as n from loyalty_move m join document d on d.id = m.document_id
    where m.kind = 'reverse' and d.original_id = ${a.originalId}`)).rows[0] as { n: number }).n;
  const n = Math.min(e.points - back, pointsToReverse(e.points, a.creditPaise, a.billPaise));
  if (n > 0) await tx.execute(sql`insert into loyalty_move (property_id, phone, kind, points, document_id, note, created_by)
    values (current_property_id(), ${e.phone}, 'reverse', ${-n}, ${a.creditNoteId}, ${`Credit note ${a.number}`.slice(0, 120)}, ${a.userId})`);
}
