/**
 * The sync agent: whenever this PC is online, it sends every changed hotel row to the cloud, signed with the PC's
 * device key. The cloud keeps the latest copy of each row (the owner's phone reads it, "as of" the last sync).
 *
 * Resumable: the PC remembers the last change the cloud confirmed, and starts from there next time, after a power cut
 * or days without internet. Safe to repeat: sending the same rows again changes nothing on the cloud.
 * What never leaves the PC: encrypted passport numbers, Form C details, ID photos, staff, passwords, sessions.
 */
import { canonicalJson, REPLICATED, SYNC_BATCH_BYTES, type Notice, type UpdateOffer, type SyncBatch, type SyncHealthRequest, type SyncMeta, type SyncRow } from '@pahuna/domain';
import { createPrivateKey, sign } from 'node:crypto';
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import pg from 'pg';
import { dbClient } from './db-client.js';
import { netProblem, OfflineError } from './errors.js';
import { loadSettings, paths, saveSettings } from './home.js';

export interface SyncOptions {
  ownerUrl: string; home: string; fingerprint: string; meta: SyncMeta; cloudUrl?: string;
  /** Rows read per round (tests make it small to see several batches). */
  pageSize?: number; batchBytes?: number;
}
export interface SyncResult {
  sent: number; batches: number; ackedTo: number; upToDate: boolean;
  /** From the cloud's reply (S9): when Cynatech last changed this hotel's licence. Newer than ours → renew now. */
  licenceChangedAt?: string | null;
  /** Cynatech's announcements for this hotel, as of this sync. */
  notices?: Notice[];
  /** 1.3.0: the newest build Cynatech offers (null: none). Saved for online-update.ts, which checks it before using it. */
  update?: UpdateOffer | null;
}

/** The announcements the last sync brought, for the banner (an unreadable file just means none). */
export function readNotices(home: string): Notice[] {
  const f = paths(home).notices;
  if (!existsSync(f)) return [];
  try { const n = JSON.parse(readFileSync(f, 'utf8')) as Notice[]; return Array.isArray(n) ? n.filter(x => Date.parse(x.endsAt) > Date.now()) : []; } catch { return []; }
}

const tables = Object.keys(REPLICATED);
const keyCol = (t: string) => (t === 'property_setting' ? 'property_id' : t === 'day_kpi' ? 'business_date' : 'id');

/** Every row of every sent table, marked as changed once more (the cloud keeps the newest copy, so repeats are harmless). */
async function queueAll(c: pg.Client): Promise<void> {
  for (const t of tables) await c.query(`INSERT INTO sync_change (property_id, tbl, pk) SELECT property_id, $1, ${keyCol(t)}::text FROM ${pg.escapeIdentifier(t)}`, [t]);
}

/** The first sync after install or upgrade: every existing row is "changed" once. */
async function ensureStarted(c: pg.Client, propertyId: string): Promise<void> {
  const r = await c.query('INSERT INTO sync_state (property_id) VALUES ($1) ON CONFLICT DO NOTHING RETURNING property_id', [propertyId]);
  if (r.rowCount) await queueAll(c);
}

/** "Send everything again" (Cynatech asked from the console): queues every row for the next sync. */
export async function queueEverything(ownerUrl: string, home: string): Promise<void> {
  const c = dbClient(ownerUrl);
  await c.connect();
  try { await queueAll(c); } finally { await c.end(); }
  saveSettings(home, { resentAt: new Date().toISOString() });
}

/** The rows as they are now, minus the columns that stay on the PC. */
async function readRows(c: pg.Client, changes: { tbl: string; pk: string; id: string }[]): Promise<SyncRow[]> {
  const latest = new Map<string, { t: string; k: string; c: number }>();
  for (const ch of changes) latest.set(`${ch.tbl}|${ch.pk}`, { t: ch.tbl, k: ch.pk, c: Number(ch.id) });
  const out: SyncRow[] = [];
  for (const t of tables) {
    const want = [...latest.values()].filter(x => x.t === t);
    if (!want.length) continue;
    const drop = REPLICATED[t]!.length ? ` - ${REPLICATED[t]!.map(col => pg.escapeLiteral(col)).join(' - ')}` : '';
    const rows = (await c.query<{ k: string; d: Record<string, unknown> }>(
      `SELECT ${keyCol(t)}::text AS k, to_jsonb(x)${drop} AS d FROM ${pg.escapeIdentifier(t)} x WHERE ${keyCol(t)}::text = ANY($1)`, [want.map(w => w.k)])).rows;
    const byKey = new Map(rows.map(r => [r.k, r.d]));
    for (const w of want) { const d = byKey.get(w.k); if (d) out.push({ ...w, d }); }
  }
  return out.sort((a, b) => a.c - b.c);
}

export async function syncNow(o: SyncOptions): Promise<SyncResult> {
  const s = loadSettings(o.home), cloudUrl = o.cloudUrl ?? s.cloudUrl, propertyId = s.propertyId;
  if (!cloudUrl || !propertyId) throw new OfflineError('not_activated', 'This computer is not activated yet.');
  const key = createPrivateKey(readFileSync(paths(o.home).deviceKey, 'utf8'));
  const c = dbClient(o.ownerUrl);
  await c.connect();
  const result: SyncResult = { sent: 0, batches: 0, ackedTo: 0, upToDate: false };
  try {
    await ensureStarted(c, propertyId);
    for (;;) {
      const from = Number((await c.query<{ p: string }>('SELECT pushed_to::text AS p FROM sync_state WHERE property_id = $1', [propertyId])).rows[0]!.p);
      result.ackedTo = from;
      // 1.4.3: ordered by the number itself (sync_change.id). "ORDER BY id" sorted the text column named id, so "100"
      // came before "99": once the numbers grew a digit, the batch's `to` was too low and the cloud refused it ("bad range").
      const changes = (await c.query<{ id: string; tbl: string; pk: string }>('SELECT sync_change.id::text AS id, tbl, pk FROM sync_change WHERE sync_change.id > $1 ORDER BY sync_change.id LIMIT $2', [from, o.pageSize ?? 2000])).rows;
      // Nothing changed: one empty batch still tells the cloud this PC is alive, and brings back its reply (S9).
      if (!changes.length && result.batches > 0) { result.upToDate = true; break; }
      const rows = changes.length ? await readRows(c, changes) : [];
      // Fill one request up to the size limit; `to` covers every change up to the last row sent (later ones follow next round).
      const batchRows: SyncRow[] = [];
      let bytes = 0;
      for (const r of rows) {
        const size = Buffer.byteLength(JSON.stringify(r)); // bytes, not letters: Hindi names take 3 bytes a letter
        if (batchRows.length && bytes + size > (o.batchBytes ?? SYNC_BATCH_BYTES)) break;
        batchRows.push(r); bytes += size;
      }
      const to = !changes.length ? from : batchRows.length === rows.length ? Number(changes.at(-1)!.id) : batchRows.at(-1)!.c;
      const batch: SyncBatch = { v: 1, propertyId, fingerprint: o.fingerprint, from, to, rows: batchRows, meta: o.meta, sentAt: new Date().toISOString() };
      const signature = sign(null, Buffer.from(canonicalJson(batch)), key).toString('base64');
      let res: Response;
      try {
        res = await fetch(new URL('/sync/push', cloudUrl), { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ batch, signature }), signal: AbortSignal.timeout(60_000) });
      } catch (e) {
        const why = netProblem(e);
        await c.query('UPDATE sync_state SET tried_at = now(), last_error = $2 WHERE property_id = $1', [propertyId, why]);
        throw Object.assign(new OfflineError('no_internet', `Couldn't reach Cynatech's cloud (${why}); the hotel's data will sync next time.`), { why });
      }
      const body = await res.json().catch(() => ({})) as { ackedTo?: number; code?: string; message?: string; licenceChangedAt?: string | null; notices?: Notice[]; update?: UpdateOffer | null };
      if (!res.ok || body.ackedTo == null) {
        await c.query('UPDATE sync_state SET tried_at = now(), last_error = $2 WHERE property_id = $1', [propertyId, (body.code ?? `http_${res.status}`).slice(0, 60)]);
        throw Object.assign(new OfflineError(body.code ?? 'sync_failed', `${body.message ?? 'Sync failed'} (${body.code ?? `http_${res.status}`}).`), { why: body.code ?? `http_${res.status}` });
      }
      const acked = Math.min(to, body.ackedTo);
      await c.query('UPDATE sync_state SET pushed_to = greatest(pushed_to, $2), pushed_at = now(), tried_at = now(), last_error = null WHERE property_id = $1', [propertyId, acked]);
      // The cloud has these: the local note of them is no longer needed.
      await c.query('DELETE FROM sync_change WHERE id <= $1', [acked]);
      result.sent += batchRows.length; result.batches++; result.ackedTo = acked;
      if (body.licenceChangedAt !== undefined) result.licenceChangedAt = body.licenceChangedAt;
      if (Array.isArray(body.notices)) { result.notices = body.notices; writeFileSync(paths(o.home).notices, JSON.stringify(body.notices)); }
      // An older cloud sends no "update" at all: then the saved offer stays as it was.
      if (body.update !== undefined) {
        result.update = body.update && typeof body.update === 'object' ? body.update : null;
        if (result.update) writeFileSync(paths(o.home).updateOffer, JSON.stringify(result.update)); else rmSync(paths(o.home).updateOffer, { force: true });
      }
      if (!changes.length) { result.upToDate = true; break; }
    }
  } finally { await c.end(); }
  return result;
}

/** For `pahuna-local status` and the fleet: how far behind the cloud is. */
export async function syncStatus(ownerUrl: string): Promise<{ pushedAt: Date | null; triedAt: Date | null; lastError: string | null; waiting: number }> {
  const c = dbClient(ownerUrl);
  await c.connect();
  try {
    const s = (await c.query<{ pushed_at: Date | null; tried_at: Date | null; last_error: string | null; pushed_to: string }>('SELECT pushed_at, tried_at, last_error, pushed_to::text FROM sync_state LIMIT 1')).rows[0];
    const waiting = Number((await c.query<{ n: string }>('SELECT count(*)::text AS n FROM sync_change WHERE id > $1', [s?.pushed_to ?? 0])).rows[0]!.n);
    return { pushedAt: s?.pushed_at ?? null, triedAt: s?.tried_at ?? null, lastError: s?.last_error ?? null, waiting };
  } finally { await c.end(); }
}

/**
 * 1.4.2: after each sync attempt, a small signed note to the cloud with how it went (see SyncHealth), so Cynatech's
 * console shows why a PC isn't syncing. Returns the cloud's reply, or null when it couldn't be sent (an older cloud
 * without /sync/health answers 404: also null). Never throws.
 */
export async function sendSyncHealth(o: { ownerUrl: string; home: string; fingerprint: string; appVersion: string; cloudUrl?: string }): Promise<{ resend: boolean } | null> {
  try {
    const s = loadSettings(o.home), cloudUrl = o.cloudUrl ?? s.cloudUrl, propertyId = s.propertyId;
    if (!cloudUrl || !propertyId) return null;
    const st = await syncStatus(o.ownerUrl);
    const request: SyncHealthRequest = {
      v: 1, propertyId, fingerprint: o.fingerprint, at: new Date().toISOString(), appVersion: o.appVersion.slice(0, 40),
      triedAt: st.triedAt?.toISOString() ?? null, pushedAt: st.pushedAt?.toISOString() ?? null, lastError: st.lastError?.slice(0, 120) ?? null, waiting: st.waiting,
      resentAt: s.resentAt ?? null,
    };
    const signature = sign(null, Buffer.from(canonicalJson(request)), createPrivateKey(readFileSync(paths(o.home).deviceKey, 'utf8'))).toString('base64');
    const res = await fetch(new URL('/sync/health', cloudUrl), { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ request, signature }), signal: AbortSignal.timeout(20_000) });
    if (!res.ok) return null;
    const body = await res.json().catch(() => ({})) as { resend?: boolean };
    return { resend: body.resend === true };
  } catch { return null; }
}

/** Turns the change log on for this database (the cloud never does). New connections pick it up. */
export async function enableTracking(ownerUrl: string, database: string): Promise<void> {
  const c = dbClient(ownerUrl);
  await c.connect();
  try { await c.query(`ALTER DATABASE ${pg.escapeIdentifier(database)} SET pahuna.track_changes = 'on'`); } finally { await c.end(); }
}
