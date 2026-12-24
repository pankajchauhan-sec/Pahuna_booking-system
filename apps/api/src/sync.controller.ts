import { Body, Controller, Get, HttpCode, Inject, Post, Req as R } from '@nestjs/common';
import { withTenant, type Db, type Tx } from '@pahuna/db';
import { canonicalJson, istDate, networkOf, ownerDay, REPLICATED, SYNC_STALE_HOURS, type SyncBatch, type SyncHealthRequest } from '@pahuna/domain';
import { sql } from 'drizzle-orm';
import { createPublicKey, verify } from 'node:crypto';
import { z } from 'zod';
import { DB, fail, NoTenant, parse, RequiresArea, type Req } from './common.js';

const SyncRowIn = z.object({ t: z.string().refine(t => t in REPLICATED, 'unknown table'), k: z.string().max(80), c: z.number().int().positive(), d: z.record(z.string(), z.unknown()) });
const PushInput = z.object({
  batch: z.object({
    v: z.literal(1), propertyId: z.string().uuid(), fingerprint: z.string().min(8).max(200), from: z.number().int().min(0), to: z.number().int().min(0),
    rows: z.array(SyncRowIn).max(5000), meta: z.object({ appVersion: z.string().max(40), backupAt: z.string().nullable(), backupCopyAt: z.string().nullable(), manifestHash: z.string().regex(/^[0-9a-f]{64}$/).nullable().optional() }), sentAt: z.string(),
  }).refine(b => b.to >= b.from && b.rows.every(r => r.c <= b.to), 'bad range'),
  signature: z.string().max(200),
});

const iso = z.string().datetime({ offset: true }).nullable();
const HealthInput = z.object({
  request: z.object({
    v: z.literal(1), propertyId: z.string().uuid(), fingerprint: z.string().min(8).max(200), at: z.string().datetime({ offset: true }),
    triedAt: iso, pushedAt: iso, lastError: z.string().max(120).nullable(), waiting: z.number().int().min(0).max(100_000_000),
    appVersion: z.string().max(40), resentAt: iso,
  }).strict(),
  signature: z.string().max(200),
});

const tries = new Map<string, { n: number; at: number }>();
function limit(ip: string) {
  const now = Date.now(), e = tries.get(ip);
  if (!e || now - e.at > 60_000) { tries.set(ip, { n: 1, at: now }); return; }
  if (++e.n > 120) fail(429, 'too_many', 'Too many sync requests from this connection. Wait a minute.');
}

/**
 * Cloud side of the offline edition's sync (S4). The PC signs each batch with its device key, as for licence renewal;
 * only the activated PC of that hotel can send. Rows are stored as the hotel's read-only copy.
 */
@Controller('sync') @NoTenant()
export class SyncController {
  constructor(@Inject(DB) private readonly db: Db) {}

  @Post('push') @HttpCode(200)
  async push(@R() req: Req, @Body() body: unknown) {
    limit(req.ip);
    const { batch, signature } = parse(PushInput, body) as { batch: SyncBatch; signature: string };
    const dev = (await this.db.execute(sql`select licence_device(${batch.propertyId}, ${batch.fingerprint}) as d`)).rows[0] as { d: { keyId: string; publicKey: string | null } | null };
    let ok = false;
    try { ok = !!dev.d?.publicKey && verify(null, Buffer.from(canonicalJson(batch)), createPublicKey(dev.d.publicKey), Buffer.from(signature, 'base64')); } catch { ok = false; }
    if (!ok) return fail(403, 'not_this_pc', 'This computer is not the activated PC of this hotel.');
    // S10: the network it synced from (D-36) and, from PCs that say so, the build it runs (D-38).
    await this.db.execute(sql`select licence_seen_note(${dev.d!.keyId}, ${networkOf(req.ip)}, 'sync', ${batch.from})`);
    const acked = (await this.db.execute(sql`select replica_apply(${batch.propertyId}, ${batch.fingerprint.slice(0, 12)}, ${batch.to}, ${JSON.stringify(batch.rows)}::jsonb,
      ${JSON.stringify(batch.meta)}::jsonb) as a`)).rows[0] as { a: string };
    if (batch.meta.manifestHash !== undefined) await this.db.execute(sql`select build_seen(${dev.d!.keyId}, ${batch.meta.appVersion}, ${batch.meta.manifestHash})`);
    // S9: the reply also says when Cynatech last changed this hotel's licence (plan, status, dates, identity, key), so
    // the PC renews at once instead of within 6 hours, and carries Cynatech's announcements for the banner. A faked
    // reply could at most make the PC renew early; the plan itself only ever comes from the signed licence.
    // 1.3.0: and the newest build Cynatech offers. A faked offer can't install anything: the PC checks Cynatech's release
    // signature and the file's hash, and only the owner's click starts the installer.
    const extra = ((await this.db.execute(sql`select sync_reply(${batch.propertyId}) as r`)).rows[0] as { r: { licenceChangedAt: string | null; notices: unknown[]; update?: unknown } }).r;
    return { ackedTo: Number(acked.a), licenceChangedAt: extra.licenceChangedAt ? new Date(extra.licenceChangedAt).toISOString() : null, notices: extra.notices, update: extra.update ?? null };
  }

  /**
   * 1.4.2: the PC's note after each sync attempt, sent even when the sync itself failed: when it last tried, when we
   * last took its changes, how many are waiting and the problem's code. Cynatech's console shows it on the client page.
   * The reply says whether Cynatech asked for all the data again. No clock check: a PC with a wrong clock must still
   * be able to say what's wrong.
   */
  @Post('health') @HttpCode(200)
  async health(@R() req: Req, @Body() body: unknown) {
    limit(req.ip);
    const { request, signature } = parse(HealthInput, body) as { request: SyncHealthRequest; signature: string };
    const dev = (await this.db.execute(sql`select licence_device(${request.propertyId}, ${request.fingerprint}) as d`)).rows[0] as { d: { keyId: string; publicKey: string | null } | null };
    let ok = false;
    try { ok = !!dev.d?.publicKey && verify(null, Buffer.from(canonicalJson(request)), createPublicKey(dev.d.publicKey), Buffer.from(signature, 'base64')); } catch { ok = false; }
    if (!ok) return fail(403, 'not_this_pc', 'This computer is not the activated PC of this hotel.');
    const r = (await this.db.execute(sql`select sync_health_note(${request.propertyId}, ${JSON.stringify(request)}::jsonb) as r`)).rows[0] as { r: { resend: boolean } };
    return { resend: r.r.resend };
  }
}

/** Live tables or the cloud's copy, as plain rows for ownerDay(). */
async function rowsOf(tx: Tx, copy: boolean, tbl: string, where = sql`true`): Promise<Record<string, unknown>[]> {
  if (copy) return ((await tx.execute(sql`select data from replica_row where tbl = ${tbl} and ${where}`)).rows as { data: Record<string, unknown> }[]).map(r => r.data);
  return ((await tx.execute(sql`select to_jsonb(t) as data from ${sql.identifier(tbl)} t where ${where}`)).rows as { data: Record<string, unknown> }[]).map(r => r.data);
}

/** The owner's day at a glance (design: owner phone). For an offline hotel on the cloud: its last synced copy, "as of". */
@Controller('owner') @RequiresArea('owner')
export class OwnerController {
  constructor(@Inject(DB) private readonly db: Db) {}

  @Get('today')
  today(@R() req: Req) {
    const copy = !!req.cloudCopy, today = istDate();
    return withTenant(this.db, req.tenant!.id, async tx => {
      const status = copy ? (await tx.execute(sql`select synced_at, app_version, backup_at from replica_status`)).rows[0] as { synced_at: string; app_version: string; backup_at: string | null } | undefined : undefined;
      // Live tables: only what the summary needs (stays still open or touching the last week; this month's lines and invoices).
      const stays = await rowsOf(tx, copy, 'stay', copy ? sql`true` : sql`status in ('in_house', 'confirmed') or departure >= ${today}::date - 7`);
      const day = ownerDay({
        today, stays,
        rooms: await rowsOf(tx, copy, 'room'),
        bookings: await rowsOf(tx, copy, 'booking', copy ? sql`true` : sql`id in (select booking_id from stay where status in ('in_house', 'confirmed') or departure >= ${today}::date - 7)`),
        guests: await rowsOf(tx, copy, 'guest', copy ? sql`true` : sql`id in (select guest_id from booking b join stay s on s.booking_id = b.id where s.status = 'in_house')`),
        lines: await rowsOf(tx, copy, 'folio_line', copy ? sql`(data->>'business_date')::date >= ${today}::date - 2` : sql`business_date >= ${today}::date - 2`),
        documents: await rowsOf(tx, copy, 'document', copy ? sql`(data->>'doc_date')::date >= ${today}::date - 30` : sql`doc_date >= ${today}::date - 30`),
      });
      const asOf = copy ? (status?.synced_at ? new Date(status.synced_at).toISOString() : null) : new Date().toISOString();
      return { ...day, source: copy ? 'synced_copy' : 'live', asOf,
        stale: copy && (!asOf || Date.now() - Date.parse(asOf) > SYNC_STALE_HOURS * 3_600_000), appVersion: status?.app_version ?? null,
        backupAt: status?.backup_at ? new Date(status.backup_at).toISOString() : null };
    });
  }
}
