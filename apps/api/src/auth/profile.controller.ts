/**
 * S10 (D-41): "My profile" for everyone signed in (change password, own counter PIN, language), and PIN resets by the
 * owner or a manager. A reset only clears the PIN: the person then sets a new one themselves, so nobody else ever
 * knows it. Every change is in the audit log (never the PIN or password itself).
 * Allowed when the account is view-only: these are safety steps, not hotel business.
 */
import { Body, Controller, Get, HttpCode, Inject, Param, ParseUUIDPipe, Post, Req as R } from '@nestjs/common';
import { hash, verify } from '@node-rs/argon2';
import { ARGON2, audit, withTenant, type Db } from '@pahuna/db';
import { canResetPin, NewPassword, NewPin, ROLES, type Role } from '@pahuna/domain';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { DB, fail, parse, type Req } from '../common.js';
import { AllowWhenReadOnly } from './access.guard.js';

const COUNTER_ROLES: Role[] = ['owner', 'manager', 'frontdesk', 'captain'];
const noSupport = (req: Req) => { if (req.user!.support) fail(403, 'support_read_only', 'Cynatech support can’t change this person’s password, PIN or language.'); };

@Controller('profile')
export class ProfileController {
  constructor(@Inject(DB) private readonly db: Db) {}

  @Get()
  get(@R() req: Req) {
    return withTenant(this.db, req.tenant!.id, async tx => {
      const u = (await tx.execute(sql`select id, name, mobile, email, role, lang, pin_hash is not null as has_pin, password_hash is not null as has_password
        from app_user where id = ${req.user!.id}`)).rows[0] as { id: string; name: string; mobile: string | null; email: string | null; role: Role; lang: 'en' | 'hi' | null; has_pin: boolean; has_password: boolean };
      return { id: u.id, name: u.name, mobile: u.mobile, email: u.email, role: u.role, roleName: { en: ROLES[u.role].en, hi: ROLES[u.role].hi },
        lang: u.lang, hasPin: u.has_pin, hasPassword: u.has_password, counter: COUNTER_ROLES.includes(u.role), mode: req.tenant!.mode };
    });
  }

  /** New password: the current one first. Every other session of this person ends (a phone left signed in, too). */
  @Post('password') @HttpCode(200) @AllowWhenReadOnly()
  async password(@R() req: Req, @Body() body: unknown) {
    noSupport(req);
    const { current, password } = parse(z.object({ current: z.string().min(1, 'Type your current password').max(128), password: NewPassword }).strict(), body);
    if (current === password) fail(422, 'invalid_input', 'Choose a password different from the current one.', { fields: { password: 'Choose a different password' } });
    const pw = await hash(password, ARGON2);
    return withTenant(this.db, req.tenant!.id, async tx => {
      const u = (await tx.execute(sql`select password_hash from app_user where id = ${req.user!.id} for update`)).rows[0] as { password_hash: string | null };
      if (!u.password_hash || !(await verify(u.password_hash, current))) {
        await audit(tx, { actorId: req.user!.id, actorLabel: req.user!.name, action: 'profile.password_wrong' });
        return fail(422, 'wrong_password', 'Your current password is not right.', { fields: { current: 'Not right' } });
      }
      await tx.execute(sql`update app_user set password_hash = ${pw}, failed_logins = 0, locked_until = null where id = ${req.user!.id}`);
      await tx.execute(sql`update session set revoked_at = now() where user_id = ${req.user!.id} and id <> ${req.user!.sessionId} and revoked_at is null`);
      await audit(tx, { actorId: req.user!.id, actorLabel: req.user!.name, action: 'profile.password_changed', entity: 'app_user', entityId: req.user!.id });
      return { ok: true };
    });
  }

  /**
   * Set or change your own counter PIN (4 to 6 digits, not an easy one). Changing an existing PIN needs the current PIN
   * or your password, so someone at an unattended counter can't change it.
   */
  @Post('pin') @HttpCode(200) @AllowWhenReadOnly()
  async pin(@R() req: Req, @Body() body: unknown) {
    noSupport(req);
    if (!COUNTER_ROLES.includes(req.user!.role)) fail(403, 'role_not_allowed', 'Counter PINs are for the owner, managers, front desk and captains.');
    const { pin, current } = parse(z.object({ pin: NewPin, current: z.string().max(128).optional() }).strict(), body);
    const h = await hash(pin, ARGON2);
    return withTenant(this.db, req.tenant!.id, async tx => {
      const u = (await tx.execute(sql`select pin_hash, password_hash from app_user where id = ${req.user!.id} for update`)).rows[0] as { pin_hash: string | null; password_hash: string | null };
      if (u.pin_hash) {
        const ok = !!current && ((await verify(u.pin_hash, current)) || (!!u.password_hash && (await verify(u.password_hash, current))));
        if (!ok) return fail(422, 'wrong_current', 'Type your current PIN or your password first.', { fields: { current: 'Not right' } });
      }
      await tx.execute(sql`update app_user set pin_hash = ${h}, pin_failed = 0, pin_locked_until = null where id = ${req.user!.id}`);
      await audit(tx, { actorId: req.user!.id, actorLabel: req.user!.name, action: u.pin_hash ? 'profile.pin_changed' : 'profile.pin_set', entity: 'app_user', entityId: req.user!.id });
      return { ok: true };
    });
  }

  @Post('lang') @HttpCode(200) @AllowWhenReadOnly()
  lang(@R() req: Req, @Body() body: unknown) {
    noSupport(req);
    const { lang } = parse(z.object({ lang: z.enum(['en', 'hi']) }).strict(), body);
    return withTenant(this.db, req.tenant!.id, async tx => {
      await tx.execute(sql`update app_user set lang = ${lang} where id = ${req.user!.id}`);
      await audit(tx, { actorId: req.user!.id, actorLabel: req.user!.name, action: 'profile.language', entity: 'app_user', entityId: req.user!.id, data: { lang } });
      return { lang };
    });
  }
}

/** Staff & access → counter PINs: who has one, and a reset by the owner (anyone else) or a manager (front desk, captains). */
@Controller('pins')
export class PinsController {
  constructor(@Inject(DB) private readonly db: Db) {}

  private boss(req: Req) {
    if (!['owner', 'manager'].includes(req.user!.role) || req.user!.support) fail(403, 'role_not_allowed', 'Only the owner or a manager resets PINs.');
  }

  @Get()
  list(@R() req: Req) {
    this.boss(req);
    return withTenant(this.db, req.tenant!.id, async tx => ((await tx.execute(sql`select id, name, role, pin_hash is not null as has_pin,
        coalesce(pin_locked_until > now(), false) as locked from app_user
      where status = 'active' and role in (${sql.join(COUNTER_ROLES.map(r => sql`${r}`), sql`, `)}) order by (role <> 'owner'), name`)).rows as
      { id: string; name: string; role: Role; has_pin: boolean; locked: boolean }[])
      .map(u => ({ id: u.id, name: u.name, role: u.role, roleName: { en: ROLES[u.role].en, hi: ROLES[u.role].hi }, hasPin: u.has_pin, locked: u.locked,
        canReset: u.has_pin && canResetPin(req.user!.role, u, req.user!.id) })));
  }

  @Post(':id/reset') @HttpCode(200) @AllowWhenReadOnly()
  reset(@R() req: Req, @Param('id', new ParseUUIDPipe()) id: string) {
    this.boss(req);
    return withTenant(this.db, req.tenant!.id, async tx => {
      const t = (await tx.execute(sql`select id, name, role, status from app_user where id = ${id} for update`)).rows[0] as { id: string; name: string; role: Role; status: string } | undefined;
      if (!t || t.status !== 'active') return fail(404, 'not_found', 'No current staff member with this id.');
      if (t.id === req.user!.id) return fail(422, 'own_pin', 'Change your own PIN in My profile.');
      if (t.role === 'owner') return fail(403, 'owner_pin', 'Nobody can reset the owner’s PIN. The owner changes it in My profile.');
      if (!canResetPin(req.user!.role, t, req.user!.id)) return fail(403, 'role_not_allowed', 'A manager can reset the PINs of front desk staff and captains only.');
      await tx.execute(sql`update app_user set pin_hash = null, pin_failed = 0, pin_locked_until = null where id = ${id}`);
      await audit(tx, { actorId: req.user!.id, actorLabel: req.user!.name, action: 'staff.pin_reset', entity: 'app_user', entityId: id, data: { name: t.name } });
      return { ok: true, name: t.name };
    });
  }
}
