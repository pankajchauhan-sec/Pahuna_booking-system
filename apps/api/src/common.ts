import { HttpException, SetMetadata } from '@nestjs/common';
import type { ResolvedProperty } from '@pahuna/db';
import type { AccessMode, Area, LicenceState, Notice, PcSyncStatus, Plan, Role, UpdateStatus } from '@pahuna/domain';
import type { FastifyRequest } from 'fastify';
import type { output, ZodType } from 'zod';

export const DB = Symbol('DB');
export const CONFIG = Symbol('CONFIG');
export const LICENCE_GATE = Symbol('LICENCE_GATE');

/**
 * Offline edition only: the signed licence decides the plan and whether writes are allowed. The local database's copy
 * of those fields is ignored, because its passwords live on the hotel's PC. Absent in the cloud.
 */
export interface LicenceGate {
  propertyId: string;
  check(): { plan: Plan; access: AccessMode; licence: LicenceState; clock: ClockStatus };
  /** Cynatech's announcements, as the last sync brought them (S9). */
  notices?(): Notice[];
  /** S10 (D-77): checks the owner's one-time reset code against the signed licence, on the PC's trusted clock. */
  /** Offline PC: sends a Business details change request to Cynatech's cloud (signed with the device key). Rejects with
   *  an error whose `code` is 'no_internet' when the PC is offline. */
  sendRequest?(r: { by: string; changes: Record<string, string>; note?: string }): Promise<{ id: number }>;
  /** 1.3.0, offline PC: the online update (online-update.ts). Installing only ever starts from the owner's click. */
  updateStatus?(): UpdateStatus | undefined;
  installUpdate?(by: string): Promise<{ version: string }>;
  /** 1.4.2, offline PC: how its sync to the cloud is going, and Sync now (resolves after the attempt, with the new status). */
  syncStatus?(): Promise<PcSyncStatus>;
  syncNow?(): Promise<PcSyncStatus>;
  resetCheck?(code: string): { ok: true; day: string; slot: number } | { ok: false; reason: 'wrong' | 'expired' | 'unavailable' };
}
/**
 * Shown on the sign-in screen, before anyone signs in, so a wrong PC date is fixed first.
 * behind: earlier than a time already seen. ahead: later than the real time the cloud sent at the last renewal.
 * suspicious: later than the licence could ever be valid (e.g. BIOS reset to a future year); a warning only.
 */
export interface ClockStatus { state: 'ok' | 'behind' | 'ahead' | 'suspicious'; pcTime: string; notBefore?: string; realTime?: string }

export interface SessionUser {
  id: string; name: string; role: Role; sessionId: string;
  /** Cynatech's "Open as client" (S9): signed in as the owner, labelled as the agent, read-only unless an admin allowed changes. */
  support?: { id: string; agent: string; readOnly: boolean; until: string };
}
/**
 * `cloudCopy`: the cloud's view of a hotel that runs on its own PC (offline edition, activated). Only the owner's
 * summary from the synced copy is open there; the hotel works on its PC.
 */
export type Req = FastifyRequest & { tenant?: ResolvedProperty; user?: SessionUser; access?: AccessMode; licence?: LicenceState; clock?: ClockStatus; cloudCopy?: boolean };

/** Every error the API returns: { code, message }. `code` is stable for the UI; `message` is for people. */
export const fail = (status: number, code: string, message: string, extra: Record<string, unknown> = {}): never => {
  throw new HttpException({ code, message, ...extra }, status);
};

export function parse<S extends ZodType>(schema: S, body: unknown): output<S> {
  const r = schema.safeParse(body);
  if (!r.success) fail(422, 'invalid_input', r.error.issues[0]?.message ?? 'Invalid input', { fields: Object.fromEntries(r.error.issues.map(i => [i.path.join('.'), i.message])) });
  return (r as { data: output<S> }).data;
}

// Route metadata read by AccessGuard.
export const NO_TENANT = 'pahuna:no_tenant';
export const PUBLIC = 'pahuna:public';
export const AREA = 'pahuna:area';
/** Route works without a property (health checks). */
export const NoTenant = () => SetMetadata(NO_TENANT, true);
/** Route works without a signed-in user (login, invite acceptance). */
export const Public = () => SetMetadata(PUBLIC, true);
/** Route belongs to an area of the product: checked against the plan (module) and the role. */
export const RequiresArea = (area: Area) => SetMetadata(AREA, area);

/**
 * Per-connection limit on FAILED tries at the doors that take a password, PIN, code or invite (VAPT 2026-12). The
 * per-account lockout stops guessing one account; this stops trying one password across many accounts. Successful
 * sign-ins never count, so staff behind one connection are never blocked. In memory, per API process.
 * Fastify hooks (registered in app.ts), not a Nest interceptor, so no second copy of rxjs is loaded.
 */
const DOORS: Record<string, { door: string; max: number }> = {
  '/auth/login': { door: 'auth', max: 20 }, '/auth/support': { door: 'auth', max: 20 }, '/auth/reset-password': { door: 'auth', max: 20 },
  '/auth/pc-reset': { door: 'auth', max: 20 }, '/auth/owner-reset-request': { door: 'auth', max: 20 }, '/auth/accept-invite': { door: 'auth', max: 20 },
  '/auth/pair': { door: 'auth', max: 20 }, '/platform/login': { door: 'console', max: 10 },
};
const FAILED = new Set([401, 403, 404, 422, 429]);
const doorFails = new Map<string, { n: number; t: number }>();
type HookReq = { method: string; url: string; ip: string };
type HookReply = { statusCode: number; code(n: number): HookReply; send(b: unknown): unknown };
const doorOf = (req: HookReq) => (req.method === 'POST' ? DOORS[req.url.split('?')[0]!] : undefined);
export function failureLimits(app: { addHook(name: 'onRequest' | 'onResponse', fn: (req: HookReq, reply: HookReply) => Promise<unknown>): unknown }): void {
  app.addHook('onRequest', async (req, reply) => {
    const d = doorOf(req);
    if (!d) return;
    const e = doorFails.get(`${d.door}:${req.ip}`);
    if (e && Date.now() - e.t <= 60_000 && e.n >= d.max) return reply.code(429).send({ code: 'too_many', message: 'Too many tries from this connection. Wait a minute and try again.' });
  });
  app.addHook('onResponse', async (req, reply) => {
    const d = doorOf(req);
    if (!d || !FAILED.has(reply.statusCode)) return;
    const id = `${d.door}:${req.ip}`, now = Date.now(), cur = doorFails.get(id);
    if (!cur || now - cur.t > 60_000) {
      if (doorFails.size > 20_000) for (const [k, v] of doorFails) if (now - v.t > 60_000) doorFails.delete(k);
      doorFails.set(id, { n: 1, t: now });
    } else cur.n++;
  });
}
