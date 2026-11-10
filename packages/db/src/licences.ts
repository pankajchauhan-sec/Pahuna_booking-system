/**
 * Cynatech's licence controls, run with the owner connection on the cloud server (the Pahuna Admin dashboard will call
 * these; until then, `pnpm --filter @pahuna/db licences`). Keys are shown once and stored only as a hash.
 */
import { formatKey, generateKey, keyBody } from '@pahuna/domain';
import { createHash, randomBytes } from 'node:crypto';
import pg from 'pg';

export interface LicenceAlert {
  id: number; at: Date; kind: string; property: string | null; detail: Record<string, unknown>; seenAt: Date | null; seenBy: string | null;
}
/** Shown red on the dashboard; the rest are amber (worth a look, often innocent). */
export const SERIOUS_ALERTS = ['reuse_attempt', 'revoked_key_used', 'renewal_rejected', 'tamper_reported'];

async function withClient<T>(ownerUrl: string, f: (c: pg.Client) => Promise<T>): Promise<T> {
  const c = new pg.Client({ connectionString: ownerUrl });
  await c.connect();
  try { return await f(c); } finally { await c.end(); }
}

export const listAlerts = (ownerUrl: string, o: { all?: boolean; limit?: number } = {}) => withClient(ownerUrl, async c =>
  (await c.query<LicenceAlert>(`SELECT a.id::int, a.at, a.kind, p.slug AS property, a.detail, a.seen_at AS "seenAt", a.seen_by AS "seenBy"
    FROM licence_alert a LEFT JOIN property p ON p.id = a.property_id
    WHERE $1 OR a.seen_at IS NULL ORDER BY a.at DESC, a.id DESC LIMIT $2`, [o.all ?? false, o.limit ?? 100])).rows);

export const acknowledgeAlert = (ownerUrl: string, id: number, by: string) => withClient(ownerUrl, async c =>
  (await c.query('UPDATE licence_alert SET seen_at = now(), seen_by = $2 WHERE id = $1 AND seen_at IS NULL', [id, by])).rowCount === 1);

/** A new activation key (shown once) and the only thing stored: the SHA-256 of its canonical form. */
export function newActivationKey(): { key: string; hash: Buffer } {
  const key = generateKey(n => randomBytes(n));
  return { key, hash: activationKeyHash(key) };
}
export const activationKeyHash = (key: string) => createHash('sha256').update(formatKey(keyBody(key))).digest();

const propertyBySlug = async (c: pg.Client, slug: string) => {
  const p = (await c.query<{ id: string }>('SELECT id FROM property WHERE slug = $1', [slug])).rows[0];
  if (!p) throw new Error(`No property at ${slug}.`);
  return p.id;
};

/**
 * Stops the key: no new activations, and the PC's next renewal makes it view-only ('suspended'). Same database function
 * as the console's "Revoke key" (pc_key_revoke, migration 0017), so both log alike.
 */
export const revokeKey = (ownerUrl: string, slug: string, by: string) => withClient(ownerUrl, async c =>
  (await c.query<{ n: number }>('SELECT pc_key_revoke($1, $2) AS n', [await propertyBySlug(c, slug), by])).rows[0]!.n);

/** Moving a hotel to a new PC, or replacing a leaked key: the old key is revoked and a new one returned (shown once). */
export const issueKey = (ownerUrl: string, slug: string, by: string) => withClient(ownerUrl, async c => {
  const { key, hash } = newActivationKey();
  try { await c.query('SELECT pc_key_issue($1, $2, $3)', [await propertyBySlug(c, slug), hash, by]); }
  catch (e) { throw new Error(String((e as Error).message).replace(/^[a-z_]+\|/, '')); }
  return key;
});
