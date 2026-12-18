/**
 * Pahuna Admin: Cynatech's own console at admin.<base domain> (D-25, D-26). Separate people from hotel staff, and
 * every sign-in needs the password and a 6-digit authenticator code (TOTP, RFC 6238; a code works once).
 * S4 brings the fleet screen: every hotel, cloud or offline, with its licence, last sync, backups and open alerts.
 * Reads across hotels go only through SECURITY DEFINER functions, after the console session is checked here.
 */
import { Body, Controller, Get, HttpCode, Inject, Param, ParseIntPipe, Post, Query, Req as R, Res, UseInterceptors } from '@nestjs/common';
import { verify as argonVerify } from '@node-rs/argon2';
import { type Db } from '@pahuna/db';
import { CONSOLE_ACTIONS, consoleCan, SYNC_STALE_HOURS, type ConsoleAction, type ConsoleRole } from '@pahuna/domain';
import { sql } from 'drizzle-orm';
import type { FastifyReply } from 'fastify';
import { createHmac, timingSafeEqual } from 'node:crypto';
import { z } from 'zod';
import { newToken, sha256 } from '../auth/sessions.js';
import { CONFIG, DB, fail, FailureLimit, NoTenant, parse, type Req } from '../common.js';
import type { Config } from '../config.js';
import { siteFromHost } from '../tenancy.js';
import { consoleCall } from './console-call.js';

export const ADMIN_COOKIE = 'pahuna_admin';
const SESSION_HOURS = 8, MAX_TRIES = 5, LOCK_MINUTES = 15;

// ---- TOTP ----------------------------------------------------------------------------------------
const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
export function base32Decode(s: string): Buffer {
  const clean = s.toUpperCase().replace(/[^A-Z2-7]/g, '');
  let bits = '';
  for (const ch of clean) bits += B32.indexOf(ch).toString(2).padStart(5, '0');
  return Buffer.from(bits.match(/.{8}/g)?.map(b => parseInt(b, 2)) ?? []);
}
export function totpAt(secret: string, step: number): string {
  const msg = Buffer.alloc(8);
  msg.writeBigUInt64BE(BigInt(step));
  const h = createHmac('sha1', base32Decode(secret)).update(msg).digest();
  const o = h[h.length - 1]! & 0xf;
  return String((h.readUInt32BE(o) & 0x7fffffff) % 1_000_000).padStart(6, '0');
}
/** The time step the code belongs to (now, or one step either side for a slow phone clock), or null. */
export function totpStep(secret: string, code: string, now = Date.now()): number | null {
  const step = Math.floor(now / 30_000);
  for (const s of [step, step - 1, step + 1]) {
    const want = Buffer.from(totpAt(secret, s)), got = Buffer.from(code.padStart(6, ' ').slice(0, 6));
    if (want.length === got.length && timingSafeEqual(want, got)) return s;
  }
  return null;
}

const LoginInput = z.object({ email: z.string().trim().toLowerCase().email().max(120), password: z.string().min(1).max(128), code: z.string().regex(/^\d{6}$/, 'Enter the 6-digit code from your authenticator app') });

export interface ConsoleUser { id: string; name: string; email: string; role: ConsoleRole; sessionId: string; tokenHash: Buffer }

/** Only at admin.<base domain>; never on a hotel's address, never on the offline PC. Writes need the x-pahuna header (CSRF). */
export function consoleHere(cfg: Config, req: Req) {
  if (cfg.FIXED_SITE || siteFromHost(req.headers.host, cfg.BASE_DOMAINS) !== 'admin') fail(404, 'not_found', 'Not found.');
  if (req.method !== 'GET' && req.headers['x-pahuna'] !== '1') fail(403, 'csrf', 'Request blocked. Reload the page and try again.');
}
/** The signed-in console person, or 401. The database checks the same session again on every console action. */
export async function consoleWho(db: Db, cfg: Config, req: Req): Promise<ConsoleUser> {
  consoleHere(cfg, req);
  const token = (req.cookies as Record<string, string | undefined> | undefined)?.[ADMIN_COOKIE];
  if (!token) return fail(401, 'signed_out', 'Please sign in.');
  const tokenHash = sha256(token);
  const r = (await db.execute(sql`select s.id as session_id, u.id, u.name, u.email, u.role from platform_session s join platform_user u on u.id = s.user_id
    where s.token_hash = ${tokenHash} and s.ended_at is null and s.expires_at > now() and u.active`)).rows[0] as { session_id: string; id: string; name: string; email: string; role: ConsoleRole } | undefined;
  if (!r) return fail(401, 'signed_out', 'Please sign in.');
  return { id: r.id, name: r.name, email: r.email, role: r.role, sessionId: r.session_id, tokenHash };
}

@Controller('platform') @NoTenant()
export class PlatformController {
  constructor(@Inject(DB) private readonly db: Db, @Inject(CONFIG) private readonly cfg: Config) {}

  private here(req: Req) { consoleHere(this.cfg, req); }
  private who(req: Req) { return consoleWho(this.db, this.cfg, req); }

  @Post('login') @HttpCode(200) @UseInterceptors(new FailureLimit('console', 10))
  async login(@R() req: Req, @Body() body: unknown, @Res({ passthrough: true }) reply: FastifyReply) {
    this.here(req);
    const input = parse(LoginInput, body);
    const u = (await this.db.execute(sql`select id, name, email, password_hash, totp_secret, failed, coalesce(locked_until > now(), false) as locked, last_totp
      from platform_user where email = ${input.email} and active`)).rows[0] as { id: string; name: string; email: string; password_hash: string; totp_secret: string; failed: number; locked: boolean; last_totp: string | null } | undefined;
    if (u?.locked) return fail(429, 'locked', `Too many tries. Wait ${LOCK_MINUTES} minutes.`);
    const step = u ? totpStep(u.totp_secret, input.code) : null;
    const good = !!u && await argonVerify(u.password_hash, input.password) && step !== null && (u.last_totp == null || step > Number(u.last_totp));
    if (!u || !good) {
      if (u) await this.db.execute(sql`update platform_user set failed = failed + 1, locked_until = case when failed + 1 >= ${MAX_TRIES} then now() + make_interval(mins => ${LOCK_MINUTES}) end where id = ${u.id}`);
      return fail(401, 'invalid_credentials', 'Email, password or code is not right.');
    }
    await this.db.execute(sql`update platform_user set failed = 0, locked_until = null, last_totp = ${step} where id = ${u.id}`);
    const token = newToken();
    await this.db.execute(sql`insert into platform_session (user_id, token_hash, expires_at) values (${u.id}, ${sha256(token)}, now() + make_interval(hours => ${SESSION_HOURS}))`);
    reply.setCookie(ADMIN_COOKIE, token, { httpOnly: true, secure: this.cfg.COOKIE_SECURE, sameSite: 'strict', path: '/', maxAge: SESSION_HOURS * 3600 });
    return { user: { name: u.name, email: u.email } };
  }

  @Get('me')
  async me(@R() req: Req) {
    const u = await this.who(req);
    return { user: { id: u.id, name: u.name, email: u.email, role: u.role }, can: (Object.keys(CONSOLE_ACTIONS) as ConsoleAction[]).filter(a => consoleCan(u.role, a)) };
  }

  @Post('logout') @HttpCode(204)
  async logout(@R() req: Req, @Res({ passthrough: true }) reply: FastifyReply) {
    const u = await this.who(req).catch(() => null);
    if (u) await this.db.execute(sql`update platform_session set ended_at = now() where id = ${u.sessionId}`);
    reply.clearCookie(ADMIN_COOKIE, { path: '/' });
  }

  /** Every hotel with what Cynatech needs to know: is it paid, is the PC alive, are backups and sync recent. */
  @Get('fleet')
  async fleet(@R() req: Req) {
    await this.who(req);
    const rows = (await this.db.execute(sql`select * from platform_fleet()`)).rows as Record<string, unknown>[];
    const iso = (v: unknown) => (v ? new Date(v as string).toISOString() : null);
    return {
      staleHours: SYNC_STALE_HOURS,
      hotels: rows.map(r => {
        const warnings = fleetWarnings({ mode: r.mode as string, activatedAt: r.activated_at, syncedAt: r.synced_at, backupAt: r.backup_at, backupCopyAt: r.backup_copy_at,
          keyRevoked: !!r.key_revoked, seriousAlerts: Number(r.serious_alerts), status: r.status as string });
        return { id: r.id, slug: r.slug, name: r.name, city: r.city, mode: r.mode, plan: r.plan, status: r.status, trialEndsAt: iso(r.trial_ends_at), validUntil: iso(r.valid_until),
          device: r.device, activatedAt: iso(r.activated_at), renewedAt: iso(r.last_renewed_at), syncedAt: iso(r.synced_at), appVersion: r.app_version,
          backupAt: iso(r.backup_at), backupCopyAt: iso(r.backup_copy_at), openAlerts: Number(r.open_alerts), seriousAlerts: Number(r.serious_alerts), warnings };
      }),
    };
  }

  @Get('alerts')
  async alerts(@R() req: Req, @Query('all') all?: string) {
    await this.who(req);
    const rows = (await this.db.execute(sql`select * from platform_alerts(${all === '1'})`)).rows as Record<string, unknown>[];
    return { alerts: rows.map(a => ({ id: Number(a.id), at: new Date(a.at as string).toISOString(), kind: a.kind, property: a.property, slug: a.slug, detail: a.detail,
      seenBy: a.seen_by, seenAt: a.seen_at ? new Date(a.seen_at as string).toISOString() : null })) };
  }

  @Post('alerts/:id/ack') @HttpCode(200)
  async ack(@R() req: Req, @Param('id', ParseIntPipe) id: number) {
    const u = await this.who(req);
    await consoleCall(this.db, u, 'ack_alert', { alertId: id }); // S9: through the audited entry point
    return { ok: true };
  }
}

/** What needs a call from Cynatech, per hotel (the fleet and the console's clients list). */
export function fleetWarnings(r: { mode: string; activatedAt: unknown; syncedAt: unknown; backupAt: unknown; backupCopyAt: unknown; keyRevoked: boolean; seriousAlerts: number; status: string }): string[] {
  const hoursAgo = (v: unknown) => (v ? (Date.now() - new Date(v as string).getTime()) / 3_600_000 : null);
  const sync = hoursAgo(r.syncedAt), backup = hoursAgo(r.backupAt), offline = r.mode === 'local';
  return [
    offline && !r.activatedAt ? 'not_activated' : null,
    offline && r.activatedAt && (sync == null || sync > SYNC_STALE_HOURS) ? 'sync_stale' : null,
    offline && r.activatedAt && (backup == null || backup > 48) ? 'backup_old' : null,
    offline && r.activatedAt && !r.backupCopyAt ? 'no_second_copy' : null,
    r.keyRevoked ? 'key_revoked' : null,
    r.seriousAlerts > 0 ? 'serious_alerts' : null,
    r.status === 'suspended' ? 'suspended' : null,
  ].filter((w): w is string => !!w);
}
