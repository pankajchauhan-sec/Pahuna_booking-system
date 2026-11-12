/**
 * Every console action goes through platform_call() in the database (migration 0017): it checks the console session
 * and the person's role again, runs the action, and writes the console audit log in the same transaction.
 */
import type { Db } from '@pahuna/db';
import { consoleCan, type ConsoleAction, type ConsoleRole } from '@pahuna/domain';
import { sql } from 'drizzle-orm';
import { fail } from '../common.js';

const STATUS: Record<string, number> = { not_found: 404, slug_taken: 409, email_taken: 409, no_change: 409, role_not_allowed: 403, no_owner_yet: 409, not_yourself: 409, no_slot: 409, not_activated: 409, licence_old: 409 };

export async function consoleCall<T = Record<string, unknown>>(db: Db, u: { role: ConsoleRole; tokenHash: Buffer }, action: ConsoleAction, args: Record<string, unknown> = {}): Promise<T> {
  if (!consoleCan(u.role, action)) return fail(403, 'role_not_allowed', 'Your console role can’t do this. Ask a Cynatech admin.');
  try {
    const r = (await db.execute(sql`select platform_call(${u.tokenHash}, ${action}, ${JSON.stringify(args)}::jsonb) as r`)).rows[0] as { r: T };
    return r.r;
  } catch (e) {
    const err = ((e as { cause?: { code?: string; message?: string } }).cause ?? e) as { code?: string; message?: string };
    if (err.code === '28000') return fail(401, 'signed_out', 'Please sign in.');
    if (err.code === '42501') return fail(403, 'role_not_allowed', 'Your console role can’t do this. Ask a Cynatech admin.');
    if (err.code === 'P0001' && err.message?.includes('|')) {
      const [code, message] = err.message.split('|', 2) as [string, string];
      return fail(STATUS[code] ?? 422, code, message);
    }
    if (err.code === '23505') return fail(409, 'duplicate', 'That is already in use.');
    if (err.code === '23514' || err.code === '22P02' || err.code === '22007' || err.code === '22008') return fail(422, 'invalid_input', 'Some details are not valid. Check them and try again.');
    throw e;
  }
}
