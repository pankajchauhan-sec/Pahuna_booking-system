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

/** Stops the key: no new activations, and the PC's next renewal makes it view-only ('suspended'). */
export const revokeKey = (ownerUrl: string, slug: string, by: string) => withClient(ownerUrl, async c => {
  const r = await c.query<{ property_id: string; id: string }>(`UPDATE licence_key k SET revoked_at = now() FROM property p
    WHERE p.id = k.property_id AND p.slug = $1 AND k.revoked_at IS NULL RETURNING k.property_id, k.id`, [slug]);
  for (const k of r.rows) await c.query(`INSERT INTO audit_event (property_id, actor_label, action, entity, entity_id) VALUES ($1, $2, 'licence.revoked', 'licence_key', $3)`, [k.property_id, by, k.id]);
  return r.rowCount ?? 0;
});

/** Moving a hotel to a new PC, or replacing a leaked key: the old key is revoked and a new one returned (shown once). */
export const issueKey = (ownerUrl: string, slug: string, by: string) => withClient(ownerUrl, async c => {
  await c.query('BEGIN');
  try {
    const p = (await c.query<{ id: string; mode: string }>('SELECT id, mode FROM property WHERE slug = $1', [slug])).rows[0];
    if (!p) throw new Error(`No property at ${slug}.`);
    if (p.mode !== 'local') throw new Error(`${slug} uses the online version; it has no activation key.`);
    await c.query('UPDATE licence_key SET revoked_at = now() WHERE property_id = $1 AND revoked_at IS NULL', [p.id]);
    const key = generateKey(n => randomBytes(n));
    const id = (await c.query<{ id: string }>('INSERT INTO licence_key (property_id, key_hash) VALUES ($1, $2) RETURNING id',
      [p.id, createHash('sha256').update(formatKey(keyBody(key))).digest()])).rows[0]!.id;
    await c.query(`INSERT INTO audit_event (property_id, actor_label, action, entity, entity_id) VALUES ($1, $2, 'licence.key_issued', 'licence_key', $3)`, [p.id, by, id]);
    await c.query('COMMIT');
    return key;
  } catch (e) { await c.query('ROLLBACK'); throw e; }
});
