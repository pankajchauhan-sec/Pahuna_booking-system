import { Inject, Injectable, SetMetadata, type CanActivate, type ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { resolveProperty, withTenant, type Db } from '@pahuna/db';
import { sql } from 'drizzle-orm';
import { accessMode, AREA_MODULE, hasModule, roleCanOpen, type Area, type ReadOnlyReason } from '@pahuna/domain';
import { AREA, CONFIG, DB, fail, LICENCE_GATE, NO_TENANT, PUBLIC, type LicenceGate, type Req } from '../common.js';
import type { Config } from '../config.js';
import { siteFromHost } from '../tenancy.js';
import { COOKIE, Sessions } from './sessions.js';

const READ_ONLY_OK = 'pahuna:read_only_ok';
/** Writes that must still work when the account is view-only (signing out, switching user). */
export const AllowWhenReadOnly = () => SetMetadata(READ_ONLY_OK, true);
const SUPPORT_OK = 'pahuna:support_ok';
/** The only writes a read-only support session may make (signing out, the print log). */
export const AllowForSupport = () => SetMetadata(SUPPORT_OK, true);
const SAFE = new Set(['GET', 'HEAD', 'OPTIONS']);
const READ_ONLY_WHY: Record<ReadOnlyReason, string> = {
  trial_ended: 'Your free trial has ended. Everything is view-only until you choose a plan; your data is safe.',
  suspended: 'This account is view-only right now. Please contact Cynatech.',
  expired: 'This account is view-only right now. Please contact Cynatech.',
  licence_expired: 'This computer has not renewed its licence for too long. Connect to the internet once to renew; your data is safe.',
  clock_behind: 'This computer’s date and time are set in the past. Correct the clock (bills must carry the real date), then reload.',
  clock_ahead: 'This computer’s date and time are ahead of the real time. Correct the clock (bills must carry the real date), then reload.',
};

/**
 * Runs before every route, in this order:
 * 1. property from the web address (404 if none)   2. anti-CSRF header on writes
 * 3. session → user (401)   4. plan module + role for the route's area (403)   5. view-only subscription blocks writes (402)
 */
@Injectable()
export class AccessGuard implements CanActivate {
  constructor(@Inject(Reflector) private readonly reflector: Reflector, @Inject(DB) private readonly db: Db,
    @Inject(CONFIG) private readonly cfg: Config, @Inject(Sessions) private readonly sessions: Sessions,
    @Inject(LICENCE_GATE) private readonly gate: LicenceGate | null) {}

  /** An offline-edition hotel whose PC is activated: cached for a minute (one small query per hotel). */
  private readonly onPc = new Map<string, { v: boolean; until: number }>();
  private async runsOnPc(propertyId: string): Promise<boolean> {
    const c = this.onPc.get(propertyId);
    if (c && c.until > Date.now()) return c.v;
    const v = await withTenant(this.db, propertyId, async tx =>
      (await tx.execute(sql`select exists (select 1 from licence_key where activated_at is not null and revoked_at is null) as v`)).rows[0] as { v: boolean });
    this.onPc.set(propertyId, { v: v.v, until: Date.now() + 60_000 });
    return v.v;
  }

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const meta = <T>(key: string) => this.reflector.getAllAndOverride<T>(key, [ctx.getHandler(), ctx.getClass()]);
    if (meta<boolean>(NO_TENANT)) return true;
    const req = ctx.switchToHttp().getRequest<Req>();

    const slug = this.cfg.FIXED_SITE ?? siteFromHost(req.headers.host, this.cfg.BASE_DOMAINS);
    const tenant = slug ? await resolveProperty(this.db, slug) : null;
    if (!tenant || (this.gate && tenant.id !== this.gate.propertyId)) return fail(404, 'no_property', 'There is no property at this address.');
    if (this.gate) {
      const g = this.gate.check();
      req.tenant = { ...tenant, plan: g.plan };
      req.access = g.access; req.licence = g.licence; req.clock = g.clock;
    } else {
      req.tenant = tenant;
      req.access = accessMode({ status: tenant.status, trialEndsAt: tenant.trial_ends_at, validUntil: tenant.valid_until }, new Date());
      req.cloudCopy = tenant.mode === 'local' && await this.runsOnPc(tenant.id);
    }

    const writing = !SAFE.has(req.method);
    // Browsers can't add custom headers cross-site without CORS, so this (plus SameSite cookies) stops CSRF.
    if (writing && req.headers['x-pahuna'] !== '1') return fail(403, 'csrf', 'Request blocked. Reload the page and try again.');
    if (meta<boolean>(PUBLIC)) return true;

    const token = (req.cookies as Record<string, string | undefined> | undefined)?.[COOKIE];
    const user = token ? await this.sessions.lookup(tenant.id, token) : null;
    if (!user) return fail(401, 'signed_out', 'Please sign in.');
    req.user = user;

    const area = meta<Area>(AREA);
    if (area) {
      const mod = AREA_MODULE[area];
      // The plan as this request sees it: on the offline PC, from the signed licence (req.tenant), not the PC's own database.
      if (mod && !hasModule(req.tenant!.plan, mod)) return fail(403, 'module_not_in_plan', 'This is not part of your plan. Ask Cynatech to add it.');
      if (!roleCanOpen(user.role, area)) return fail(403, 'role_not_allowed', 'Your role can’t open this.');
      if (req.cloudCopy && area !== 'owner') return fail(403, 'runs_on_pc', 'This hotel runs on its own PC. Open Pahuna there; here you can see the owner’s summary.');
    }
    // Cynatech's "Open as client" is read-only unless an admin allowed changes when opening it (S9).
    if (writing && user.support?.readOnly && !meta<boolean>(SUPPORT_OK))
      return fail(403, 'support_read_only', 'This is a read-only support session. Nothing can be changed from here.');
    if (writing && req.access.mode === 'read_only' && !meta<boolean>(READ_ONLY_OK))
      return fail(402, 'subscription_inactive', READ_ONLY_WHY[req.access.reason], { reason: req.access.reason });
    return true;
  }
}
