/**
 * Approvals (design: "reason + manager PIN" sheet). An owner or manager doing the action approves it themselves.
 * Anyone else gets 403 `approval_needed`; the screen then asks a manager to type their PIN, and sends it with the
 * same request. Every approval is kept (who asked, who approved, why) in a table that can't be changed.
 */
import { verify } from '@node-rs/argon2';
import type { Tx } from '@pahuna/db';
import { APPROVERS, type ApprovalAction, type ApprovalInput, type Role } from '@pahuna/domain';
import { sql } from 'drizzle-orm';
import { fail, type Req } from '../common.js';

/** Wrong PINs per approver: 5 in 10 minutes, then that approver can't approve for a while. */
const wrong = new Map<string, { n: number; at: number }>();

export async function approve(tx: Tx, req: Req, action: ApprovalAction, approval: ApprovalInput | undefined,
  what: { reason?: string; entity?: string; entityId?: string; data?: Record<string, unknown> } = {}): Promise<{ id: string; name: string }> {
  const u = req.user!;
  let approver: { id: string; name: string };
  if (APPROVERS.includes(u.role)) approver = { id: u.id, name: u.name };
  else {
    if (!approval) return fail(403, 'approval_needed', 'A manager needs to approve this.', { action });
    const w = wrong.get(approval.approverId);
    if (w && w.n >= 5 && Date.now() - w.at < 10 * 60_000) return fail(429, 'approver_locked', 'Too many wrong PINs for this manager. Try again in 10 minutes.');
    const a = (await tx.execute(sql`select id, name, role, pin_hash from app_user where id = ${approval.approverId} and status = 'active'`)).rows[0] as
      { id: string; name: string; role: Role; pin_hash: string | null } | undefined;
    const ok = !!a?.pin_hash && APPROVERS.includes(a.role) && a.id !== u.id && await verify(a.pin_hash, approval.pin);
    if (!ok) {
      wrong.set(approval.approverId, { n: (w && Date.now() - w.at < 10 * 60_000 ? w.n : 0) + 1, at: Date.now() });
      return fail(403, 'approval_refused', 'That PIN is not right, or this person can’t approve.');
    }
    wrong.delete(approval.approverId);
    approver = { id: a!.id, name: a!.name };
  }
  await tx.execute(sql`insert into approval (property_id, action, requested_by, approved_by, reason, entity, entity_id, data)
    values (current_property_id(), ${action}, ${u.id}, ${approver.id}, ${(what.reason ?? '').slice(0, 200)}, ${what.entity ?? null}, ${what.entityId ?? null}, ${JSON.stringify(what.data ?? {})}::jsonb)`);
  return approver;
}

/** Managers and the owner who can approve on this screen (they have a PIN). */
export async function approvers(tx: Tx): Promise<{ id: string; name: string; role: Role }[]> {
  return (await tx.execute(sql`select id, name, role from app_user where status = 'active' and pin_hash is not null and role in ('owner', 'manager') order by (role <> 'manager'), name`)).rows as { id: string; name: string; role: Role }[];
}
