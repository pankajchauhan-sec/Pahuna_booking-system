import { Body, Controller, HttpCode, Inject, Post, Req as R } from '@nestjs/common';
import type { Db } from '@pahuna/db';
import { canonicalJson, formatKey, IdentityFields, isValidKey, keyBody, LICENCE_DAYS, networkOf, type LicenceIdentity, type LicencePayload, type PcIdentityRequest, type RenewalRequest } from '@pahuna/domain';
import { sql } from 'drizzle-orm';
import { createHash, createPrivateKey, createPublicKey, sign, verify, type KeyObject } from 'node:crypto';
import { z } from 'zod';
import { CONFIG, DB, fail, NoTenant, parse, type Req } from './common.js';
import type { Config } from './config.js';
import { resetCommitments, resetSecret } from './pc-reset.js';

const ActivateInput = z.object({
  key: z.string().max(40),
  device: z.object({ fingerprint: z.string().regex(/^[a-f0-9]{64}$/), name: z.string().trim().min(1).max(80), publicKey: z.string().max(200).startsWith('-----BEGIN PUBLIC KEY-----') }),
});

const RenewInput = z.object({
  request: z.object({
    v: z.literal(1), propertyId: z.string().uuid(), fingerprint: z.string().regex(/^[a-f0-9]{64}$/), deviceName: z.string().max(80),
    pcTime: z.string().datetime(), auditSeq: z.number().int().nonnegative().nullable(),
    reports: z.array(z.object({ kind: z.enum(['licence_tampered', 'licence_other_device', 'clock_behind', 'app_modified']), at: z.string().datetime() }).strict()).max(20),
    nonce: z.string().regex(/^[A-Za-z0-9_-]{16,64}$/),
    build: z.object({ version: z.string().max(40), manifestHash: z.string().regex(/^[0-9a-f]{64}$/).nullable() }).strict().optional(),
  }).strict(),
  signature: z.string().max(200),
});

const PcRequestInput = z.object({
  request: z.object({
    v: z.literal(1), propertyId: z.string().uuid(), fingerprint: z.string().regex(/^[a-f0-9]{64}$/), nonce: z.string().regex(/^[A-Za-z0-9_-]{16,64}$/),
    at: z.string().datetime(), by: z.string().trim().min(1).max(80),
    changes: z.record(z.string(), z.string()), note: z.string().trim().max(500).optional(),
  }).strict(),
  signature: z.string().max(200),
});
/** The same fields and limits as a request from the website (admin/identity). */
const PcChanges = IdentityFields.omit({ regime: true }).partial().strict().refine(c => Object.keys(c).length > 0, 'Say what should change');

/** Very small per-IP limiter, per endpoint: activation and renewal are rare, so 10 a minute per address is plenty and stops key guessing. */
const tries = new Map<string, { n: number; t: number }>();
function limit(what: 'activate' | 'renew' | 'request', ip: string) {
  const id = `${what}:${ip}`, now = Date.now(), e = tries.get(id);
  if (!e || now - e.t > 60_000) { tries.set(id, { n: 1, t: now }); return; }
  if (++e.n > 10) fail(429, 'too_many', 'Too many attempts from this connection. Wait a minute and try again.');
}

/**
 * Cloud endpoint used once by the offline Windows edition (apps/offline): activation key → a signed licence plus what the
 * PC needs to run alone. The licence is renewed whenever the PC is online (see renew).
 */
@Controller('licence') @NoTenant()
export class LicenceController {
  private readonly key: KeyObject | null;
  private readonly resetKey: Buffer | null;
  constructor(@Inject(DB) private readonly db: Db, @Inject(CONFIG) cfg: Config) {
    this.key = cfg.LICENCE_PRIVATE_KEY ? createPrivateKey(cfg.LICENCE_PRIVATE_KEY.replace(/\\n/g, '\n')) : null;
    this.resetKey = this.key ? resetSecret(this.key) : null;
  }

  @Post('activate') @HttpCode(200)
  async activate(@R() req: Req, @Body() body: unknown) {
    limit('activate', req.ip);
    if (!this.key) return fail(503, 'licensing_off', 'Activation is not available on this server.');
    const input = parse(ActivateInput, body);
    if (!isValidKey(input.key)) return fail(422, 'invalid_key', 'This key has a typo. Check each character again.');
    const keyHash = createHash('sha256').update(formatKey(keyBody(input.key))).digest();
    const r = (await this.db.execute(sql`select activate_licence(${keyHash}, ${input.device.fingerprint}, ${input.device.name}, ${input.device.publicKey}, ${req.ip}) as r`)).rows[0] as { r: Record<string, any> };
    const out = r.r;
    if (out.error === 'unknown_key') return fail(404, 'unknown_key', 'This key was replaced or cancelled. Ask Cynatech for your current key.');
    if (out.error === 'already_active') return fail(409, 'already_active', `This key is already in use on ${out.device ?? 'another computer'}. Ask Cynatech to move it to this computer.`);
    if (out.error === 'not_offline_plan') return fail(422, 'not_offline_plan', 'This property uses the online version. Open its web address instead.');
    return { licence: await this.signLicence(out.property, input.device.fingerprint), property: out.property, owner: out.owner };
  }

  /**
   * Called by the PC whenever it is online (at least every 60 days). The request is signed with the PC's device key,
   * so a copied licence or a faked computer id can't renew; failures and anything the PC reports become alerts for
   * Cynatech. A revoked key gets a 'suspended' licence: the PC turns view-only, the hotel's data stays readable.
   */
  @Post('renew') @HttpCode(200)
  async renew(@R() req: Req, @Body() body: unknown) {
    limit('renew', req.ip);
    if (!this.key) return fail(503, 'licensing_off', 'Renewal is not available on this server.');
    const { request, signature } = parse(RenewInput, body) as { request: RenewalRequest; signature: string };
    const dev = (await this.db.execute(sql`select licence_device(${request.propertyId}, ${request.fingerprint}) as d`)).rows[0] as { d: { keyId: string; publicKey: string | null } | null };
    if (!dev.d) return fail(404, 'unknown_property', 'This computer is not registered with Cynatech. Activate it with your key.');
    let signedOk = false;
    try { signedOk = !!dev.d.publicKey && verify(null, Buffer.from(canonicalJson(request)), createPublicKey(dev.d.publicKey), Buffer.from(signature, 'base64')); }
    catch { signedOk = false; }
    const out = ((await this.db.execute(sql`select renew_licence(${dev.d.keyId}, ${request.fingerprint}, ${signedOk}, ${req.ip}, ${request.pcTime}, ${JSON.stringify(request.reports)}::jsonb) as r`))
      .rows[0] as { r: Record<string, any> }).r;
    if (out.error) return fail(403, 'renewal_rejected', 'This computer could not be verified. Cynatech has been notified; please call us.');
    // S10: where it renewed from (D-36: one licence used from two networks in turns) and which build it runs (D-38).
    await this.db.execute(sql`select licence_seen_note(${dev.d.keyId}, ${networkOf(req.ip)}, 'renew', ${request.auditSeq})`);
    if (request.build) await this.db.execute(sql`select build_seen(${dev.d.keyId}, ${request.build.version}, ${request.build.manifestHash})`);
    // S9: the identity as Cynatech last set it travels with every renewal, so a console edit reaches the PC.
    const identity = ((await this.db.execute(sql`select licence_identity(${request.propertyId}) as i`)).rows[0] as { i: LicenceIdentity | null }).i;
    return { licence: await this.signLicence(out.property, request.fingerprint, { auditSeq: request.auditSeq, nonce: request.nonce, identity }) };
  }

  /**
   * A Business details change asked for on an offline PC. Signed with the PC's device key like a renewal, so only the
   * activated PC can send one; it lands in the console's Requests inbox (identity_request) like one from the website.
   */
  @Post('request') @HttpCode(201)
  async identityRequest(@R() req: Req, @Body() body: unknown) {
    limit('request', req.ip);
    const { request, signature } = parse(PcRequestInput, body) as { request: PcIdentityRequest; signature: string };
    const changes = parse(PcChanges, request.changes);
    if (Math.abs(Date.now() - Date.parse(request.at)) > 86_400_000) return fail(422, 'stale_request', 'This request is too old. Check the date on this computer and send it again.');
    const dev = (await this.db.execute(sql`select licence_device(${request.propertyId}, ${request.fingerprint}) as d`)).rows[0] as { d: { keyId: string; publicKey: string | null } | null };
    let signedOk = false;
    try { signedOk = !!dev.d?.publicKey && verify(null, Buffer.from(canonicalJson(request)), createPublicKey(dev.d.publicKey), Buffer.from(signature, 'base64')); }
    catch { signedOk = false; }
    if (!dev.d || !signedOk) return fail(403, 'not_this_pc', 'This computer could not be verified. Call Cynatech.');
    const out = ((await this.db.execute(sql`select licence_identity_request(${dev.d.keyId}, ${request.nonce}, ${request.by}, ${JSON.stringify(changes)}::jsonb, ${request.note ?? null}) as r`))
      .rows[0] as { r: { id?: number; error?: string } }).r;
    if (out.error === 'too_many') return fail(429, 'too_many_requests', 'You already have requests waiting. Cynatech will answer them first.');
    if (out.error) return fail(403, 'not_this_pc', 'This computer could not be verified. Call Cynatech.');
    return { id: out.id };
  }

  /**
   * issuedAt is the server's real time: the PC also uses it to check its own clock. S10: every licence also carries the
   * commitments to the owner's reset codes for the days it covers (D-77).
   */
  private async signLicence(p: Record<string, any>, device: string, renewal?: { auditSeq: number | null; nonce: string; identity: LicenceIdentity | null }) {
    const now = new Date(), reset = await resetCommitments(this.resetKey!, p.id, now);
    const payload: LicencePayload = {
      v: 1, propertyId: p.id, slug: p.slug, name: p.name, plan: p.plan, status: p.status,
      trialEndsAt: p.trial_ends_at ? new Date(p.trial_ends_at).toISOString() : null, validUntil: p.valid_until ? new Date(p.valid_until).toISOString() : null,
      device, issuedAt: now.toISOString(), expiresAt: new Date(now.getTime() + LICENCE_DAYS * 86_400_000).toISOString(),
      reset,
      ...(renewal ? { nonce: renewal.nonce, ...(renewal.auditSeq != null ? { auditSeq: renewal.auditSeq } : {}), ...(renewal.identity ? { identity: renewal.identity } : {}) } : {}),
    };
    return { payload, signature: sign(null, Buffer.from(canonicalJson(payload)), this.key!).toString('base64') };
  }
}
