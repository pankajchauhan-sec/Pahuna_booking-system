import { Body, Controller, Get, HttpCode, Inject, Post, Req as R, Res } from '@nestjs/common';
import { hash, verify } from '@node-rs/argon2';
import { ARGON2, audit, DEMO_PASSWORD, withTenant, type Db } from '@pahuna/db';
import { canOpen, LoginInput, NewPassword, NewPin, PinInput, ROLES, type Area, type Notice, type Role } from '@pahuna/domain';
import { sql } from 'drizzle-orm';
import type { FastifyReply } from 'fastify';
import { z } from 'zod';
import { CONFIG, DB, fail, LICENCE_GATE, parse, Public, type LicenceGate, type Req } from '../common.js';
import type { Config } from '../config.js';
import { demoLogins } from '../demo.js';
import { tellCynatech } from '../audit/notify.js';
import { updateStatusOf } from '../admin/update.controller.js';
import { AllowForSupport, AllowWhenReadOnly } from './access.guard.js';
import { Sessions, sha256 } from './sessions.js';

const MAX_TRIES = 5, LOCK_MINUTES = 15;
/** Wrong reset codes per property (offline PC: one property, one process). */
const resetTries = new Map<string, { n: number; until: number }>();
const COUNTER_ROLES: Role[] = ['owner', 'manager', 'frontdesk', 'captain'];
const AREAS: Area[] = ['desk', 'bookings', 'hk', 'guests', 'registers', 'pos', 'kds', 'stock', 'billing', 'owner', 'reports', 'admin', 'staffapp', 'setup'];
// Verifying against a dummy hash when the account doesn't exist keeps response times the same (no account probing).
const DUMMY = hash('not-a-real-password', ARGON2);

type Row = { id: string; name: string; role: Role; status: 'invited' | 'active' | 'removed'; password_hash: string | null; locked: boolean; failed_logins: number };
type Outcome = { ok: true; token: string; user: Pick<Row, 'id' | 'name' | 'role'> } | { ok: false; status: number; code: string; message: string };

@Controller('auth')
export class AuthController {
  constructor(@Inject(DB) private readonly db: Db, @Inject(Sessions) private readonly sessions: Sessions, @Inject(LICENCE_GATE) private readonly gate: LicenceGate | null,
    @Inject(CONFIG) private readonly cfg: Config) {}

  /** Public facts for the sign-in page of this web address. */
  @Public() @Get('site')
  async site(@R() req: Req, @Res({ passthrough: true }) reply: FastifyReply) {
    const t = req.tenant!;
    // The public demo (DEMO_MODE): its sign-in page lists who to sign in as. The password is the seed's shared demo password.
    const demo = this.cfg.DEMO_MODE ? { password: DEMO_PASSWORD, logins: demoLogins(await withTenant(this.db, t.id, async tx => (await tx.execute(sql`select name, role, email, mobile from app_user
      where status = 'active' and password_hash is not null`)).rows as { name: string; role: Role; email: string | null; mobile: string | null }[])) } : undefined;
    // The phone app's connect screen checks an address from its own origin; these fields are public, no cookies involved.
    reply.header('access-control-allow-origin', '*');
    // White label (add-on): the client's own product name and colour, shown before anyone signs in.
    const b = await withTenant(this.db, t.id, async tx => (await tx.execute(sql`select white_label, brand_name, brand_color from property`)).rows[0] as
      { white_label: boolean; brand_name: string | null; brand_color: string | null } | undefined);
    const brand = b?.white_label && b.brand_name && b.brand_color ? { name: b.brand_name, color: b.brand_color } : null;
    return { name: t.name, city: t.city, logoUrl: t.logo_url, brand, mode: t.mode, signIn: ['mobile', 'email'], // D-54: the offline PC accepts mobile numbers too
      // Offline edition: the sign-in screen warns about a wrong PC date or an expiring licence before anyone signs in.
      ...(req.clock ? { clock: req.clock, licence: req.licence, access: req.access } : {}),
      // S10 (D-77): the offline PC can take the owner's one-time reset code from Cynatech, without internet.
      ...(this.gate?.resetCheck ? { pcReset: true } : {}), ...(demo ? { demo } : {}),
      // The cloud's copy of a hotel that runs on its own PC: only the owner's summary, with its own password (staff and PC passwords never leave the PC).
      ...(req.cloudCopy ? { cloudCopy: true } : {}) };
  }

  /**
   * "Owner: forgot your password?" on the hotel's web address: a request to Cynatech (console → Requests, and Cynatech's
   * WhatsApp when set up). Cynatech calls the owner's registered mobile, then sends a one-time reset link. Nothing about
   * the owner is shown here; one open request per 30 minutes. The offline PC uses its reset code instead.
   */
  @Public() @Post('owner-reset-request') @HttpCode(200)
  async ownerResetRequest(@R() req: Req) {
    const t = req.tenant!;
    if (this.gate?.resetCheck) fail(409, 'use_pc_reset', 'On this computer, use the reset code from Cynatech.');
    const o = await withTenant(this.db, t.id, async tx => {
      const owner = (await tx.execute(sql`select name, mobile from app_user where role = 'owner' and status = 'active' order by created_at limit 1`)).rows[0] as { name: string; mobile: string | null } | undefined;
      if (!owner) return null;
      const recent = (await tx.execute(sql`select 1 from identity_request where property_id = ${t.id} and status = 'open' and changes ? 'ownerReset' and at > now() - interval '30 minutes'`)).rows.length > 0;
      if (recent) return null;
      await tx.execute(sql`insert into identity_request (property_id, requested_by_name, changes, note) values (${t.id}, 'Sign-in screen',
        ${JSON.stringify({ ownerReset: `${owner.name} · ${owner.mobile ?? 'no mobile on file'}` })}::jsonb,
        'The owner forgot the password. Call the owner on the registered mobile to check it is them, then send the owner reset link.')`);
      await audit(tx, { actorId: null, actorLabel: 'Sign-in screen', action: 'owner.reset_requested', data: { owner: owner.name } });
      return owner;
    });
    if (o) void tellCynatech(this.cfg, `Pahuna: ${t.name} (${t.city ?? ''}) — the owner ${o.name} forgot the password. Call ${o.mobile ?? 'the owner'} to check, then send the reset link from the console.`).catch(() => {});
    return { ok: true };
  }

  @Public() @Post('login') @HttpCode(200)
  async login(@R() req: Req, @Body() body: unknown, @Res({ passthrough: true }) reply: FastifyReply) {
    const input = parse(LoginInput, body);
    // Failure counters must be saved even though the request fails, so the transaction returns an outcome instead of throwing.
    const out = await withTenant(this.db, req.tenant!.id, async (tx): Promise<Outcome> => {
      const where = input.id.kind === 'email' ? sql`email = ${input.id.value}` : sql`mobile = ${input.id.value}`;
      const u = (await tx.execute(sql`select id, name, role, status, password_hash, coalesce(locked_until > now(), false) as locked, failed_logins from app_user
        where ${where} order by (status = 'removed'), created_at desc limit 1`)).rows[0] as Row | undefined;
      if (u?.locked) // compared in the database: never trust string-vs-Date comparisons in JS
        return { ok: false, status: 429, code: 'locked', message: `Too many tries. Wait ${LOCK_MINUTES} minutes, or reset your password with a WhatsApp code.` };
      const good = u?.password_hash ? await verify(u.password_hash, input.password) : (await verify(await DUMMY, input.password), false);
      if (!u || !good) {
        if (u) {
          const n = u.failed_logins + 1;
          await tx.execute(sql`update app_user set failed_logins = ${n}, locked_until = ${n >= MAX_TRIES ? sql`now() + make_interval(mins => ${LOCK_MINUTES})` : null} where id = ${u.id}`);
          await audit(tx, { actorId: u.id, actorLabel: u.name, action: 'auth.login_failed', data: { attempt: n } });
        }
        return { ok: false, status: 401, code: 'invalid_credentials', message: 'Mobile/email or password is incorrect.' };
      }
      if (u.status === 'removed') return { ok: false, status: 403, code: 'access_removed', message: `This account no longer has access to ${req.tenant!.name}. Talk to the owner.` };
      if (u.status === 'invited') return { ok: false, status: 403, code: 'invite_pending', message: 'Finish setting your password from the WhatsApp invite first.' };
      await tx.execute(sql`update app_user set failed_logins = 0, locked_until = null, last_active_at = now() where id = ${u.id}`);
      const token = await this.sessions.create(tx, u.id, req.headers['user-agent']);
      await audit(tx, { actorId: u.id, actorLabel: u.name, action: 'auth.login' });
      return { ok: true, token, user: { id: u.id, name: u.name, role: u.role } };
    });
    if (!out.ok) return fail(out.status, out.code, out.message);
    this.sessions.setCookie(reply, out.token);
    return await this.describe(req, out.user);
  }

  @Post('logout') @HttpCode(204) @AllowWhenReadOnly() @AllowForSupport()
  async logout(@R() req: Req, @Res({ passthrough: true }) reply: FastifyReply) {
    await withTenant(this.db, req.tenant!.id, async tx => {
      await this.sessions.revoke(tx, req.user!.sessionId);
      await audit(tx, { actorId: req.user!.id, actorLabel: req.user!.name, action: 'auth.logout' });
    });
    this.sessions.clearCookie(reply);
  }

  /** Who is signed in. Also says when Cynatech support is looking at this account right now (a banner for everyone). */
  @Get('me')
  async me(@R() req: Req) {
    const s = await withTenant(this.db, req.tenant!.id, async tx => (await tx.execute(sql`select agent_name, reason, expires_at, read_only from support_session
      where used_at is not null and ended_at is null and expires_at > now() order by created_at desc limit 1`)).rows[0] as { agent_name: string; reason: string; expires_at: string; read_only: boolean } | undefined);
    return { ...await this.describe(req, req.user!),
      ...(req.user!.support ? { support: req.user!.support } : {}),
      ...(s ? { supportActive: { agent: s.agent_name, reason: s.reason, until: new Date(s.expires_at).toISOString(), readOnly: s.read_only } } : {}) };
  }

  /** Cynatech's announcements for this hotel (S9): from the database on the cloud, from the last sync on an offline PC. */
  /** 1.3.0: the offline PC's online update, for the banner (everyone sees it; only the owner can start it). */
  @Get('update-status') @AllowWhenReadOnly() @AllowForSupport()
  updateStatus() { return { update: updateStatusOf(this.gate) }; }

  @Get('notices') @AllowWhenReadOnly()
  async notices(@R() req: Req): Promise<Notice[]> {
    if (this.gate) return this.gate.notices?.() ?? [];
    return ((await this.db.execute(sql`select announcements_for(${req.tenant!.id}) as n`)).rows[0] as { n: Notice[] }).n;
  }

  /**
   * "Open as client" (S9): Cynatech's console made a one-time link (…/support#<token>, 30 minutes by default). It signs
   * this browser in as the owner, labelled as the agent, read-only unless an admin chose otherwise; the hotel's own audit
   * log records it, and the hotel's screens show a banner while it lasts.
   */
  @Public() @Post('support') @HttpCode(200)
  async support(@R() req: Req, @Body() body: unknown, @Res({ passthrough: true }) reply: FastifyReply) {
    const { token } = parse(z.object({ token: z.string().min(20).max(100) }), body);
    const out = await withTenant(this.db, req.tenant!.id, async tx => {
      const s = (await tx.execute(sql`update support_session set used_at = now() where token_hash = ${sha256(token)} and used_at is null and ended_at is null and expires_at > now()
        returning id, agent_name, reason, read_only, expires_at`)).rows[0] as { id: string; agent_name: string; reason: string; read_only: boolean; expires_at: string } | undefined;
      if (!s) return null;
      const o = (await tx.execute(sql`select id, name, role from app_user where role = 'owner' and status = 'active'`)).rows[0] as Pick<Row, 'id' | 'name' | 'role'> | undefined;
      if (!o) return null;
      const until = new Date(s.expires_at);
      await audit(tx, { actorLabel: `Cynatech support: ${s.agent_name}`, action: 'support.started', entity: 'support_session', entityId: s.id,
        data: { reason: s.reason, readOnly: s.read_only, until: until.toISOString() } });
      return { user: o, until, session: await this.sessions.create(tx, o.id, req.headers['user-agent'], undefined, { id: s.id, until }),
        support: { id: s.id, agent: s.agent_name, readOnly: s.read_only, until: until.toISOString() } };
    });
    if (!out) return fail(410, 'support_invalid', 'This support link has expired or was already used. Open the client again from the console.');
    this.sessions.setCookie(reply, out.session, false, Math.max(60, Math.round((out.until.getTime() - Date.now()) / 1000)));
    return { ...await this.describe(req, { ...out.user, name: `Cynatech support: ${out.support.agent}` }), support: out.support };
  }

  /** The owner's password reset link that Cynatech sent (…/reset#<token>, 24 hours, one use). Every other session ends. */
  @Public() @Post('reset-password') @HttpCode(200)
  async resetPassword(@R() req: Req, @Body() body: unknown, @Res({ passthrough: true }) reply: FastifyReply) {
    const { token, password } = parse(z.object({ token: z.string().min(20).max(100), password: NewPassword }), body);
    const pw = await hash(password, ARGON2);
    const out = await withTenant(this.db, req.tenant!.id, async tx => {
      const u = (await tx.execute(sql`update app_user set password_hash = ${pw}, reset_token_hash = null, reset_expires_at = null, failed_logins = 0, locked_until = null, last_active_at = now()
        where reset_token_hash = ${sha256(token)} and reset_expires_at > now() and status = 'active' returning id, name, role`)).rows[0] as Pick<Row, 'id' | 'name' | 'role'> | undefined;
      if (!u) return null;
      await this.sessions.revokeAllFor(tx, u.id);
      await audit(tx, { actorId: u.id, actorLabel: u.name, action: 'auth.password_reset', entity: 'app_user', entityId: u.id });
      return { user: u, session: await this.sessions.create(tx, u.id, req.headers['user-agent']) };
    });
    if (!out) return fail(410, 'reset_invalid', 'This link has expired or was already used. Ask Cynatech for a new one.');
    this.sessions.setCookie(reply, out.session);
    return await this.describe(req, out.user);
  }

  /**
   * S10 (D-77): "Forgot password?" on the offline PC. The owner reads Cynatech's one-time code (from the console) and
   * chooses a new password, with no internet: the PC checks the code against its signed licence. Each code works
   * once; five wrong codes lock this for 15 minutes. The code is never stored or logged, only its day and slot.
   */
  @Public() @Post('pc-reset') @HttpCode(200)
  async pcReset(@R() req: Req, @Body() body: unknown, @Res({ passthrough: true }) reply: FastifyReply) {
    if (!this.gate?.resetCheck) return fail(404, 'not_here', 'Reset codes are only for the offline edition. Ask Cynatech for a reset link.');
    const { code, password } = parse(z.object({ code: z.string().trim().min(10).max(20), password: NewPassword }), body);
    const lock = resetTries.get(req.tenant!.id);
    if (lock && lock.until > Date.now()) return fail(429, 'locked', `Too many wrong codes. Try again in ${Math.ceil((lock.until - Date.now()) / 60_000)} minutes.`);
    const r = this.gate.resetCheck(code);
    if (!r.ok) {
      const n = (lock?.n ?? 0) + 1;
      resetTries.set(req.tenant!.id, n >= MAX_TRIES ? { n: 0, until: Date.now() + LOCK_MINUTES * 60_000 } : { n, until: 0 });
      await withTenant(this.db, req.tenant!.id, tx => audit(tx, { actorLabel: 'Sign-in screen', action: 'auth.pc_reset_failed', data: { reason: r.reason, attempt: n } }));
      if (r.reason === 'expired') return fail(410, 'code_expired', 'This code has expired. Ask Cynatech for a new one.');
      if (r.reason === 'unavailable') return fail(409, 'renew_first', 'This PC needs to renew its licence once (connect to the internet) before it can take a reset code.');
      return fail(422, 'wrong_code', 'This code is not right for this PC. Check each character, or ask Cynatech again.');
    }
    resetTries.delete(req.tenant!.id);
    const pw = await hash(password, ARGON2);
    const out = await withTenant(this.db, req.tenant!.id, async tx => {
      const o = (await tx.execute(sql`select id from app_user where role = 'owner' and status <> 'removed'`)).rows[0] as { id: string } | undefined;
      if (!o) return 'no_owner' as const;
      const used = await tx.execute(sql`insert into pc_reset_use (property_id, day, slot, user_id) values (current_property_id(), ${r.day}, ${r.slot}, ${o.id}) on conflict do nothing returning day`);
      if (!used.rows.length) return 'used' as const;
      const u = (await tx.execute(sql`update app_user set password_hash = ${pw}, status = 'active', invite_token_hash = null, invite_expires_at = null,
        failed_logins = 0, locked_until = null, last_active_at = now() where id = ${o.id} returning id, name, role`)).rows[0] as Pick<Row, 'id' | 'name' | 'role'>;
      await this.sessions.revokeAllFor(tx, u.id);
      await audit(tx, { actorId: u.id, actorLabel: u.name, action: 'auth.pc_reset_used', entity: 'app_user', entityId: u.id, data: { day: r.day, slot: r.slot } });
      return { user: u, session: await this.sessions.create(tx, u.id, req.headers['user-agent']) };
    });
    if (out === 'used') return fail(410, 'code_used', 'This code was already used. Ask Cynatech for a new one.');
    if (out === 'no_owner') return fail(404, 'no_owner', 'This PC has no owner account. Call Cynatech.');
    this.sessions.setCookie(reply, out.session);
    return await this.describe(req, out.user);
  }

  /** The WhatsApp invite link lands here: set a password, become active, and you're signed in. */
  @Public() @Post('accept-invite') @HttpCode(200)
  async acceptInvite(@R() req: Req, @Body() body: unknown, @Res({ passthrough: true }) reply: FastifyReply) {
    const { token, password } = parse(z.object({ token: z.string().min(20).max(100), password: NewPassword }), body);
    const pw = await hash(password, ARGON2);
    const out = await withTenant(this.db, req.tenant!.id, async tx => {
      const u = (await tx.execute(sql`update app_user set status = 'active', password_hash = ${pw}, invite_token_hash = null, invite_expires_at = null, last_active_at = now()
        where invite_token_hash = ${sha256(token)} and invite_expires_at > now() and status = 'invited' returning id, name, role`)).rows[0] as Pick<Row, 'id' | 'name' | 'role'> | undefined;
      if (!u) return null;
      await audit(tx, { actorId: u.id, actorLabel: u.name, action: 'staff.invite_accepted', entity: 'app_user', entityId: u.id });
      return { user: u, session: await this.sessions.create(tx, u.id, req.headers['user-agent']) };
    });
    if (!out) return fail(410, 'invite_invalid', 'This invite link has expired or was already used. Ask the owner to send a new one.');
    this.sessions.setCookie(reply, out.session);
    return await this.describe(req, out.user);
  }

  /**
   * A phone scans the owner's pairing QR: the one-time code (10 minutes) signs this phone in as that person.
   * A housekeeper invited without a password becomes active this way. Recorded: who paired whom, when, on what device.
   */
  @Public() @Post('pair') @HttpCode(200)
  async pair(@R() req: Req, @Body() body: unknown, @Res({ passthrough: true }) reply: FastifyReply) {
    const { token } = parse(z.object({ token: z.string().min(20).max(100) }), body);
    const out = await withTenant(this.db, req.tenant!.id, async tx => {
      const p = (await tx.execute(sql`select d.id, d.user_id, d.created_by, u.name, u.role, u.status, u.password_hash is not null as has_pw, o.name as by_name
        from device_pairing d join app_user u on u.id = d.user_id join app_user o on o.id = d.created_by
        where d.token_hash = ${sha256(token)} and d.used_at is null and d.expires_at > now() for update of d`)).rows[0] as
        { id: string; user_id: string; created_by: string; name: string; role: Role; status: string; has_pw: boolean; by_name: string } | undefined;
      if (!p || p.status === 'removed') return null;
      if (p.status === 'invited') {
        if (p.role !== 'housekeeper' && !p.has_pw) return null; // others still set a password from their invite first
        await tx.execute(sql`update app_user set status = 'active', invite_token_hash = null, invite_expires_at = null where id = ${p.user_id}`);
      }
      await tx.execute(sql`update app_user set last_active_at = now() where id = ${p.user_id}`);
      const session = await this.sessions.create(tx, p.user_id, req.headers['user-agent'], { by: p.created_by });
      const sid = ((await tx.execute(sql`select id from session where user_id = ${p.user_id} order by created_at desc limit 1`)).rows[0] as { id: string }).id;
      await tx.execute(sql`update device_pairing set used_at = now(), device = ${req.headers['user-agent']?.slice(0, 200) ?? null}, session_id = ${sid} where id = ${p.id}`);
      await audit(tx, { actorId: p.created_by, actorLabel: p.by_name, action: 'device.paired', entity: 'app_user', entityId: p.user_id,
        data: { name: p.name, device: req.headers['user-agent']?.slice(0, 120) ?? null } });
      return { user: { id: p.user_id, name: p.name, role: p.role }, session };
    });
    if (!out) return fail(410, 'pairing_invalid', 'This code has expired or was already used. Ask the owner to show a new one.');
    this.sessions.setCookie(reply, out.session, true);
    return await this.describe(req, out.user);
  }

  /**
   * Who can take over this counter (names and roles only). Someone without a PIN yet (new, or reset by the owner or a
   * manager) is listed too: they set one here with their password (POST /auth/counter-pin).
   */
  @Get('counter') @AllowWhenReadOnly()
  async counter(@R() req: Req) {
    if (!COUNTER_ROLES.includes(req.user!.role)) return [];
    return withTenant(this.db, req.tenant!.id, async tx => ((await tx.execute(sql`select id, name, role, pin_hash is not null as has_pin from app_user
      where status = 'active' and password_hash is not null and role in (${sql.join(COUNTER_ROLES.map(r => sql`${r}`), sql`, `)}) order by (role <> 'owner'), name`)).rows as { id: string; name: string; role: Role; has_pin: boolean }[])
      .map(u => ({ id: u.id, name: u.name, role: u.role, hasPin: u.has_pin, current: u.id === req.user!.id, roleName: { en: ROLES[u.role].en, hi: ROLES[u.role].hi } })));
  }

  /**
   * A counter person without a PIN takes over with their password once and chooses a new 4-digit PIN. Wrong passwords
   * count towards the same sign-in lock as the login screen.
   */
  @Post('counter-pin') @HttpCode(200) @AllowWhenReadOnly()
  async counterPin(@R() req: Req, @Body() body: unknown, @Res({ passthrough: true }) reply: FastifyReply) {
    const { userId, password, pin } = parse(z.object({ userId: z.string().uuid(), password: z.string().min(1).max(128), pin: NewPin }).strict(), body);
    if (!COUNTER_ROLES.includes(req.user!.role) || req.user!.support) fail(403, 'role_not_allowed', 'PIN switching is only for shared counters.');
    const h = await hash(pin, ARGON2);
    const out = await withTenant(this.db, req.tenant!.id, async (tx): Promise<Outcome> => {
      const t = (await tx.execute(sql`select id, name, role, pin_hash, password_hash, failed_logins, coalesce(locked_until > now(), false) as locked from app_user
        where id = ${userId} and status = 'active' for update`)).rows[0] as { id: string; name: string; role: Role; pin_hash: string | null; password_hash: string | null; failed_logins: number; locked: boolean } | undefined;
      if (!t?.password_hash || !COUNTER_ROLES.includes(t.role)) return { ok: false, status: 404, code: 'no_pin', message: 'This person can’t use PIN switching here.' };
      if (t.pin_hash) return { ok: false, status: 409, code: 'has_pin', message: `${t.name} already has a PIN. Use it, or ask the owner to reset it.` };
      if (t.locked) return { ok: false, status: 429, code: 'locked', message: `Too many tries. Wait ${LOCK_MINUTES} minutes.` };
      if (!(await verify(t.password_hash, password))) {
        const n = t.failed_logins + 1;
        await tx.execute(sql`update app_user set failed_logins = ${n}, locked_until = ${n >= MAX_TRIES ? sql`now() + make_interval(mins => ${LOCK_MINUTES})` : null} where id = ${t.id}`);
        await audit(tx, { actorId: t.id, actorLabel: t.name, action: 'auth.login_failed', data: { attempt: n, at: 'counter' } });
        return { ok: false, status: 401, code: 'wrong_password', message: 'That password is not right.' };
      }
      await tx.execute(sql`update app_user set pin_hash = ${h}, pin_failed = 0, pin_locked_until = null, failed_logins = 0, locked_until = null, last_active_at = now() where id = ${t.id}`);
      await this.sessions.revoke(tx, req.user!.sessionId);
      const token = await this.sessions.create(tx, t.id, req.headers['user-agent']);
      await audit(tx, { actorId: t.id, actorLabel: t.name, action: 'profile.pin_set', entity: 'app_user', entityId: t.id, data: { at: 'counter', from: req.user!.id } });
      return { ok: true, token, user: { id: t.id, name: t.name, role: t.role } };
    });
    if (!out.ok) return fail(out.status, out.code, out.message);
    this.sessions.setCookie(reply, out.token);
    return await this.describe(req, out.user);
  }

  /** Shared counter: whoever is signed in hands over to a colleague who types their 4-digit PIN. */
  @Post('switch') @HttpCode(200) @AllowWhenReadOnly()
  async switchUser(@R() req: Req, @Body() body: unknown, @Res({ passthrough: true }) reply: FastifyReply) {
    const { userId, pin } = parse(z.object({ userId: z.string().uuid(), pin: PinInput }), body);
    if (!COUNTER_ROLES.includes(req.user!.role) || req.user!.support) fail(403, 'role_not_allowed', 'PIN switching is only for shared counters.');
    const out = await withTenant(this.db, req.tenant!.id, async (tx): Promise<Outcome> => {
      const t = (await tx.execute(sql`select id, name, role, pin_hash, pin_failed, coalesce(pin_locked_until > now(), false) as locked from app_user where id = ${userId} and status = 'active'`)).rows[0] as
        { id: string; name: string; role: Role; pin_hash: string | null; pin_failed: number; locked: boolean } | undefined;
      if (!t?.pin_hash || !COUNTER_ROLES.includes(t.role)) return { ok: false, status: 404, code: 'no_pin', message: 'This person can’t use PIN switching here.' };
      if (t.locked) return { ok: false, status: 429, code: 'locked', message: 'Locked for 5 minutes. Ask the manager.' };
      if (!(await verify(t.pin_hash, pin))) {
        const n = t.pin_failed + 1, left = MAX_TRIES - n;
        await tx.execute(sql`update app_user set pin_failed = ${left <= 0 ? 0 : n}, pin_locked_until = ${left <= 0 ? sql`now() + interval '5 minutes'` : null} where id = ${t.id}`);
        return { ok: false, status: 401, code: 'wrong_pin', message: left > 0 ? `Wrong PIN. ${left} tries left before a 5-minute lock.` : 'Locked for 5 minutes. Ask the manager.' };
      }
      await tx.execute(sql`update app_user set pin_failed = 0, pin_locked_until = null, last_active_at = now() where id = ${t.id}`);
      await this.sessions.revoke(tx, req.user!.sessionId);
      const token = await this.sessions.create(tx, t.id, req.headers['user-agent']);
      await audit(tx, { actorId: t.id, actorLabel: t.name, action: 'auth.pin_switch', data: { from: req.user!.id } });
      return { ok: true, token, user: { id: t.id, name: t.name, role: t.role } };
    });
    if (!out.ok) return fail(out.status, out.code, out.message);
    this.sessions.setCookie(reply, out.token);
    return await this.describe(req, out.user);
  }

  private async describe(req: Req, u: { id: string; name: string; role: Role }) {
    const t = req.tenant!;
    // S10 (D-41): whether this person has a counter PIN yet (the shell asks for one), and the language they chose.
    const p = await withTenant(this.db, t.id, async tx => (await tx.execute(sql`select pin_hash is not null as has_pin, lang from app_user where id = ${u.id}`)).rows[0] as { has_pin: boolean; lang: 'en' | 'hi' | null } | undefined);
    return {
      profile: { hasPin: !!p?.has_pin, lang: p?.lang ?? null, counter: COUNTER_ROLES.includes(u.role) },
      user: { id: u.id, name: u.name, role: u.role, roleName: { en: ROLES[u.role].en, hi: ROLES[u.role].hi } },
      property: { id: t.id, name: t.name, city: t.city, plan: t.plan, status: t.status, mode: t.mode },
      access: req.access, areas: AREAS.filter(a => canOpen(t.plan, u.role, a) && (!req.cloudCopy || a === 'owner')), cloudCopy: !!req.cloudCopy, ...(req.licence ? { licence: req.licence, clock: req.clock } : {}),
      ...(this.cfg.DEMO_MODE ? { demo: true } : {}), // the public demo: a banner on every screen
    };
  }
}
