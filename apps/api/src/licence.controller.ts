import { Body, Controller, HttpCode, Inject, Post, Req as R } from '@nestjs/common';
import type { Db } from '@pahuna/db';
import { canonicalJson, formatKey, isValidKey, keyBody, LICENCE_DAYS, type LicencePayload } from '@pahuna/domain';
import { sql } from 'drizzle-orm';
import { createHash, createPrivateKey, sign, type KeyObject } from 'node:crypto';
import { z } from 'zod';
import { CONFIG, DB, fail, NoTenant, parse, type Req } from './common.js';
import type { Config } from './config.js';

const ActivateInput = z.object({
  key: z.string().max(40),
  device: z.object({ fingerprint: z.string().regex(/^[a-f0-9]{64}$/), name: z.string().trim().min(1).max(80) }),
});

/** Very small per-IP limiter: activation is rare, so 10 tries a minute per address is plenty and stops key guessing. */
const tries = new Map<string, { n: number; t: number }>();
function limit(ip: string) {
  const now = Date.now(), e = tries.get(ip);
  if (!e || now - e.t > 60_000) { tries.set(ip, { n: 1, t: now }); return; }
  if (++e.n > 10) fail(429, 'too_many', 'Too many activation attempts. Wait a minute and try again.');
}

/**
 * Cloud endpoint used once by the offline Windows edition (apps/offline): activation key → a signed licence plus what the
 * PC needs to run alone. The licence is renewed on every later sync.
 */
@Controller('licence') @NoTenant()
export class LicenceController {
  private readonly key: KeyObject | null;
  constructor(@Inject(DB) private readonly db: Db, @Inject(CONFIG) cfg: Config) {
    this.key = cfg.LICENCE_PRIVATE_KEY ? createPrivateKey(cfg.LICENCE_PRIVATE_KEY.replace(/\\n/g, '\n')) : null;
  }

  @Post('activate') @HttpCode(200)
  async activate(@R() req: Req, @Body() body: unknown) {
    limit(req.ip);
    if (!this.key) return fail(503, 'licensing_off', 'Activation is not available on this server.');
    const input = parse(ActivateInput, body);
    if (!isValidKey(input.key)) return fail(422, 'invalid_key', 'This key has a typo. Check each character again.');
    const keyHash = createHash('sha256').update(formatKey(keyBody(input.key))).digest();
    const r = (await this.db.execute(sql`select activate_licence(${keyHash}, ${input.device.fingerprint}, ${input.device.name}) as r`)).rows[0] as { r: Record<string, any> };
    const out = r.r;
    if (out.error === 'unknown_key') return fail(404, 'unknown_key', 'This key was replaced or cancelled. Ask Cynatech for your current key.');
    if (out.error === 'already_active') return fail(409, 'already_active', `This key is already in use on ${out.device ?? 'another computer'}. Ask Cynatech to move it to this computer.`);
    if (out.error === 'not_offline_plan') return fail(422, 'not_offline_plan', 'This property uses the online version. Open its web address instead.');
    const p = out.property, now = new Date();
    const payload: LicencePayload = {
      v: 1, propertyId: p.id, slug: p.slug, name: p.name, plan: p.plan, status: p.status,
      trialEndsAt: p.trial_ends_at ? new Date(p.trial_ends_at).toISOString() : null, validUntil: p.valid_until ? new Date(p.valid_until).toISOString() : null,
      device: input.device.fingerprint, issuedAt: now.toISOString(), expiresAt: new Date(now.getTime() + LICENCE_DAYS * 86_400_000).toISOString(),
    };
    const signature = sign(null, Buffer.from(canonicalJson(payload)), this.key).toString('base64');
    return { licence: { payload, signature }, property: p, owner: out.owner };
  }
}
