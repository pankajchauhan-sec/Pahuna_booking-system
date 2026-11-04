import { Body, Controller, Get, HttpCode, Inject, Post, Req as R, Res } from '@nestjs/common';
import { hash, verify } from '@node-rs/argon2';
import { ARGON2, audit, withTenant, type Db } from '@pahuna/db';
import { canOpen, LoginInput, NewPassword, PinInput, ROLES, type Area, type Role } from '@pahuna/domain';
import { sql } from 'drizzle-orm';
import type { FastifyReply } from 'fastify';
import { z } from 'zod';
import { DB, fail, parse, Public, type Req } from '../common.js';
import { AllowWhenReadOnly } from './access.guard.js';
import { Sessions, sha256 } from './sessions.js';

const MAX_TRIES = 5, LOCK_MINUTES = 15;
const COUNTER_ROLES: Role[] = ['owner', 'manager', 'frontdesk', 'captain'];
const AREAS: Area[] = ['desk', 'bookings', 'hk', 'pos', 'kds', 'billing', 'admin', 'staffapp'];
// Verifying against a dummy hash when the account doesn't exist keeps response times the same (no account probing).
const DUMMY = hash('not-a-real-password', ARGON2);

type Row = { id: string; name: string; role: Role; status: 'invited' | 'active' | 'removed'; password_hash: string | null; locked: boolean; failed_logins: number };
type Outcome = { ok: true; token: string; user: Pick<Row, 'id' | 'name' | 'role'> } | { ok: false; status: number; code: string; message: string };

@Controller('auth')
export class AuthController {
  constructor(@Inject(DB) private readonly db: Db, @Inject(Sessions) private readonly sessions: Sessions) {}

  /** Public facts for the sign-in page of this web address. */
  @Public() @Get('site')
  site(@R() req: Req) {
    const t = req.tenant!;
    return { name: t.name, city: t.city, logoUrl: t.logo_url, mode: t.mode, signIn: t.mode === 'local' ? ['email'] : ['mobile', 'email'],
      // Offline edition: the sign-in screen warns about a wrong PC date or an expiring licence before anyone signs in.
      ...(req.clock ? { clock: req.clock, licence: req.licence, access: req.access } : {}) };
  }

  @Public() @Post('login') @HttpCode(200)
  async login(@R() req: Req, @Body() body: unknown, @Res({ passthrough: true }) reply: FastifyReply) {
    const input = parse(LoginInput, body);
    if (req.tenant!.mode === 'local' && input.id.kind !== 'email') fail(422, 'invalid_input', 'On this computer, sign in with your registered email.');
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
        return { ok: false, status: 401, code: 'invalid_credentials', message: 'Mobile/email or password is not right.' };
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
    return this.describe(req, out.user);
  }

  @Post('logout') @HttpCode(204) @AllowWhenReadOnly()
  async logout(@R() req: Req, @Res({ passthrough: true }) reply: FastifyReply) {
    await withTenant(this.db, req.tenant!.id, async tx => {
      await this.sessions.revoke(tx, req.user!.sessionId);
      await audit(tx, { actorId: req.user!.id, actorLabel: req.user!.name, action: 'auth.logout' });
    });
    this.sessions.clearCookie(reply);
  }

  @Get('me')
  me(@R() req: Req) { return this.describe(req, req.user!); }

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
    return this.describe(req, out.user);
  }

  /** Who can take over this counter with their PIN (names and roles only). */
  @Get('counter') @AllowWhenReadOnly()
  async counter(@R() req: Req) {
    if (!COUNTER_ROLES.includes(req.user!.role)) return [];
    return withTenant(this.db, req.tenant!.id, async tx => ((await tx.execute(sql`select id, name, role from app_user
      where status = 'active' and pin_hash is not null and role in (${sql.join(COUNTER_ROLES.map(r => sql`${r}`), sql`, `)}) order by (role <> 'owner'), name`)).rows as { id: string; name: string; role: Role }[])
      .map(u => ({ ...u, current: u.id === req.user!.id, roleName: { en: ROLES[u.role].en, hi: ROLES[u.role].hi } })));
  }

  /** Shared counter: whoever is signed in hands over to a colleague who types their 4-digit PIN. */
  @Post('switch') @HttpCode(200) @AllowWhenReadOnly()
  async switchUser(@R() req: Req, @Body() body: unknown, @Res({ passthrough: true }) reply: FastifyReply) {
    const { userId, pin } = parse(z.object({ userId: z.string().uuid(), pin: PinInput }), body);
    if (!COUNTER_ROLES.includes(req.user!.role)) fail(403, 'role_not_allowed', 'PIN switching is only for shared counters.');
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
    return this.describe(req, out.user);
  }

  private describe(req: Req, u: { id: string; name: string; role: Role }) {
    const t = req.tenant!;
    return {
      user: { id: u.id, name: u.name, role: u.role, roleName: { en: ROLES[u.role].en, hi: ROLES[u.role].hi } },
      property: { id: t.id, name: t.name, city: t.city, plan: t.plan, status: t.status, mode: t.mode },
      access: req.access, areas: AREAS.filter(a => canOpen(t.plan, u.role, a)), ...(req.licence ? { licence: req.licence, clock: req.clock } : {}),
    };
  }
}
