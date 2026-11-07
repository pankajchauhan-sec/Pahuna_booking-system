import { Body, Controller, Get, HttpCode, Inject, Param, ParseUUIDPipe, Post, Req as R } from '@nestjs/common';
import { audit, emit, withTenant, type Db, type Tx } from '@pahuna/db';
import { AddStaffInput, canManageStaff, RemoveStaffInput, type Role } from '@pahuna/domain';
import { sql } from 'drizzle-orm';
import { networkInterfaces } from 'node:os';
import { CONFIG, DB, fail, parse, RequiresArea, type Req } from '../common.js';
import type { Config } from '../config.js';
import { AllowWhenReadOnly } from '../auth/access.guard.js';
import { newToken, Sessions, sha256 } from '../auth/sessions.js';

const pgCode = (e: unknown) => ((e as { cause?: { code?: string } }).cause ?? (e as { code?: string })).code;
const PUBLIC_COLS = sql`id, name, mobile, email, role, status, last_active_at, removed_at, removed_reason, created_at, (pin_hash is not null) as has_pin,
  (select count(*)::int from session s where s.user_id = app_user.id and s.paired_by is not null and s.revoked_at is null and s.expires_at > now()) as phones`;
const PAIR_MINUTES = 10;

/** Admin → Staff & access. Only the owner adds, removes and restores people; nobody can create another owner. */
@Controller('staff') @RequiresArea('admin')
export class StaffController {
  constructor(@Inject(DB) private readonly db: Db, @Inject(CONFIG) private readonly cfg: Config, @Inject(Sessions) private readonly sessions: Sessions) {}

  private owner(req: Req) { if (!canManageStaff(req.user!.role)) fail(403, 'role_not_allowed', 'Only the owner manages staff.'); }
  private inviteUrl(req: Req, token: string) { return `${this.cfg.APP_ORIGIN_TEMPLATE.replace('{slug}', req.tenant!.slug)}/invite#${token}`; }
  private async newInvite(tx: Tx, userId: string) {
    const token = newToken();
    await tx.execute(sql`update app_user set invite_token_hash = ${sha256(token)}, invite_expires_at = now() + make_interval(hours => ${this.cfg.INVITE_HOURS}) where id = ${userId}`);
    return token;
  }

  @Get()
  list(@R() req: Req) {
    this.owner(req);
    return withTenant(this.db, req.tenant!.id, async tx => (await tx.execute(sql`select ${PUBLIC_COLS} from app_user
      order by (role <> 'owner'), (status = 'removed'), name`)).rows);
  }

  @Post() @HttpCode(201)
  async add(@R() req: Req, @Body() body: unknown) {
    this.owner(req);
    const input = parse(AddStaffInput, body);
    try {
      return await withTenant(this.db, req.tenant!.id, async tx => {
        const u = (await tx.execute(sql`insert into app_user (property_id, name, mobile, role, status)
          values (current_property_id(), ${input.name}, ${input.mobile}, ${input.role}, 'invited') returning ${PUBLIC_COLS}`)).rows[0] as { id: string };
        const token = await this.newInvite(tx, u.id);
        await audit(tx, { actorId: req.user!.id, actorLabel: req.user!.name, action: 'staff.add', entity: 'app_user', entityId: u.id, data: { name: input.name, role: input.role } });
        // The worker sends the invite on WhatsApp. The link is also returned so the owner can share it another way.
        await emit(tx, 'staff.invited', { userId: u.id, name: input.name, mobile: input.mobile, inviteUrl: this.inviteUrl(req, token) });
        return { user: u, inviteUrl: this.inviteUrl(req, token) };
      });
    } catch (e) {
      if (pgCode(e) === '23505') fail(409, 'mobile_in_use', 'Someone on your staff already uses this number.');
      throw e;
    }
  }

  /**
   * Removing access signs the person out of every device at once; their history stays in reports and the audit log.
   * Allowed even when the property is view-only (trial over, licence expired): locking out someone who left is a safety step.
   */
  @Post(':id/remove') @HttpCode(200) @AllowWhenReadOnly()
  async remove(@R() req: Req, @Param('id', new ParseUUIDPipe()) id: string, @Body() body: unknown) {
    this.owner(req);
    const input = parse(RemoveStaffInput, body);
    if (id === req.user!.id) fail(422, 'cannot_remove_self', 'You can’t remove your own access.');
    return withTenant(this.db, req.tenant!.id, async tx => {
      const u = (await tx.execute(sql`select id, name, role, status from app_user where id = ${id} for update`)).rows[0] as { id: string; name: string; role: Role; status: string } | undefined;
      if (!u || u.status === 'removed') return fail(404, 'not_found', 'No current staff member with this id.');
      if (u.role === 'owner') return fail(422, 'cannot_remove_owner', 'The owner’s access is changed only by Cynatech.');
      if (input.reassignTo) {
        const to = (await tx.execute(sql`select role from app_user where id = ${input.reassignTo} and status = 'active' and id <> ${id}`)).rows[0] as { role: Role } | undefined;
        if (!to) return fail(422, 'invalid_reassign', 'Pick an active colleague to take over their work.');
      }
      await tx.execute(sql`update app_user set status = 'removed', removed_at = now(), removed_by = ${req.user!.id}, removed_reason = ${input.reason},
        invite_token_hash = null, invite_expires_at = null where id = ${id}`);
      await this.sessions.revokeAllFor(tx, id);
      await audit(tx, { actorId: req.user!.id, actorLabel: req.user!.name, action: 'staff.remove', entity: 'app_user', entityId: id, data: { name: u.name, reason: input.reason, reassignTo: input.reassignTo ?? null } });
      await emit(tx, 'staff.removed', { userId: id, reassignTo: input.reassignTo ?? null });
      return (await tx.execute(sql`select ${PUBLIC_COLS} from app_user where id = ${id}`)).rows[0];
    });
  }

  /**
   * The owner pairs a staff member's phone: a one-time code for a QR, valid PAIR_MINUTES. Housekeepers can be paired
   * straight after being added (no password needed); others once they are active.
   */
  @Post(':id/pair') @HttpCode(201)
  pair(@R() req: Req, @Param('id', new ParseUUIDPipe()) id: string) {
    this.owner(req);
    return withTenant(this.db, req.tenant!.id, async tx => {
      const u = (await tx.execute(sql`select name, role, status from app_user where id = ${id}`)).rows[0] as { name: string; role: Role; status: string } | undefined;
      if (!u || u.status === 'removed') return fail(404, 'not_found', 'No current staff member with this id.');
      if (u.role === 'owner') return fail(422, 'owner_uses_password', 'The owner signs in with their password.');
      if (u.status === 'invited' && u.role !== 'housekeeper') return fail(409, 'invite_pending', `${u.name} must first set a password from their invite.`);
      const token = newToken();
      const r = (await tx.execute(sql`insert into device_pairing (property_id, user_id, token_hash, created_by, expires_at)
        values (current_property_id(), ${id}, ${sha256(token)}, ${req.user!.id}, now() + make_interval(mins => ${PAIR_MINUTES})) returning expires_at`)).rows[0] as { expires_at: string };
      await audit(tx, { actorId: req.user!.id, actorLabel: req.user!.name, action: 'device.pair_code', entity: 'app_user', entityId: id, data: { name: u.name } });
      return { token, expiresAt: new Date(r.expires_at).toISOString() };
    });
  }

  /** Signs out every paired phone of this person (lost or changed phone). Their account stays. */
  @Post(':id/unpair') @HttpCode(200) @AllowWhenReadOnly()
  unpair(@R() req: Req, @Param('id', new ParseUUIDPipe()) id: string) {
    this.owner(req);
    return withTenant(this.db, req.tenant!.id, async tx => {
      const r = await tx.execute(sql`update session set revoked_at = now() where user_id = ${id} and paired_by is not null and revoked_at is null`);
      await audit(tx, { actorId: req.user!.id, actorLabel: req.user!.name, action: 'device.unpaired', entity: 'app_user', entityId: id, data: { phones: r.rowCount ?? 0 } });
      return { phones: r.rowCount ?? 0 };
    });
  }

  /** The computer's addresses on the hotel network, so the QR opens on a phone (the owner's browser may be on "localhost"). */
  @Get('lan')
  lan(@R() req: Req) {
    this.owner(req);
    return Object.values(networkInterfaces()).flat().filter(a => a && a.family === 'IPv4' && !a.internal).map(a => a!.address);
  }

  @Post(':id/restore') @HttpCode(200)
  async restore(@R() req: Req, @Param('id', new ParseUUIDPipe()) id: string) {
    this.owner(req);
    try {
      return await withTenant(this.db, req.tenant!.id, async tx => {
        const u = (await tx.execute(sql`update app_user set status = case when password_hash is null then 'invited' else 'active' end,
          removed_at = null, removed_by = null, removed_reason = null, failed_logins = 0, locked_until = null
          where id = ${id} and status = 'removed' returning id, name, status`)).rows[0] as { id: string; name: string; status: string } | undefined;
        if (!u) return fail(404, 'not_found', 'No removed staff member with this id.');
        const inviteUrl = u.status === 'invited' ? this.inviteUrl(req, await this.newInvite(tx, id)) : null;
        await audit(tx, { actorId: req.user!.id, actorLabel: req.user!.name, action: 'staff.restore', entity: 'app_user', entityId: id, data: { name: u.name } });
        return { user: (await tx.execute(sql`select ${PUBLIC_COLS} from app_user where id = ${id}`)).rows[0], inviteUrl };
      });
    } catch (e) {
      if (pgCode(e) === '23505') fail(409, 'mobile_in_use', 'This number now belongs to someone else on your staff.');
      throw e;
    }
  }
}
