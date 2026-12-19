import { accessMode, type AccessMode, type Plan } from './access.js';

/**
 * Offline edition activation keys: PHN-XXXX-XXXX-XXXX-XXXX.
 * 32-character alphabet without 0/O and 1/I (easy to read out on a phone call); the 16th character is a checksum,
 * so a typo is caught on the activation screen before any network call. Keys are random; the server stores a hash.
 */
export const KEY_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

export function keyCheckChar(body15: string): string {
  let s = 0;
  for (let i = 0; i < body15.length; i++) s += (i + 1) * KEY_ALPHABET.indexOf(body15[i]!);
  return KEY_ALPHABET[s % 32]!;
}

/** Strip the PHN prefix, dashes and spaces; upper-case; drop characters not in the alphabet. */
export const keyBody = (input: string) =>
  [...input.toUpperCase().replace(/^\s*PHN-?/, '')].filter(c => KEY_ALPHABET.includes(c)).join('');

export const formatKey = (body: string) => (body ? `PHN-${body.match(/.{1,4}/g)!.join('-')}` : '');

export function isValidKey(input: string): boolean {
  const b = keyBody(input);
  return b.length === 16 && keyCheckChar(b.slice(0, 15)) === b[15];
}

// ---- signed licence file (offline edition) -----------------------------------------------------------
/**
 * What the cloud signs (Ed25519) and the offline PC keeps in licence.json. Valid for 60 days and renewed on every sync;
 * after that, 30 days of warnings, then new bookings are restricted. Billing, checkout and exports never lock.
 */
export interface LicencePayload {
  v: 1; propertyId: string; slug: string; name: string; plan: 'rooms' | 'rest' | 'both';
  status: 'trial' | 'active' | 'suspended'; trialEndsAt: string | null; validUntil: string | null;
  device: string; issuedAt: string; expiresAt: string;
  /** Renewals only: the newest audit entry id on the PC when it renewed. Older entries can't push the clock past issuedAt. */
  auditSeq?: number;
  /** Renewals only: echoes the PC's random nonce, so an old signed reply can't be replayed to wind the clock back. */
  nonce?: string;
  /**
   * Renewals only (S9): the business identity as Cynatech last set it in the console. The PC copies it into its own
   * database, so a corrected GSTIN or address reaches the bills; signed, so it can't be faked locally.
   */
  identity?: LicenceIdentity;
  /**
   * S10 (D-77, D-80): commitments to the owner's one-time "PC reset codes", one per day and slot from `from` for `days`
   * days. `h` is base64 of days × slots × 12 bytes (scrypt of each code). The PC can check a code Cynatech reads out on
   * the phone without internet, but can't work out a code from these.
   */
  reset?: LicenceResetCommitments;
}
export interface LicenceResetCommitments { from: string; days: number; slots: number; h: string }
export interface LicenceIdentity {
  name: string; legalName: string; address: string; city: string; gstin: string | null;
  regime: 'regular' | 'composition' | 'unregistered'; stateCode: string; invoicePrefix: string;
  /** White label (add-on): the logo, and the client's own name and colour, or null when off. Absent from older clouds. */
  logoUrl?: string | null; brand?: { name: string; color: string } | null;
  /** Online orders (add-on, D-124): on or off. Absent from clouds older than 2026-12-20. */
  onlineOrders?: boolean;
}

/** What the PC noticed while offline; sent with the next renewal and shown on the Cynatech dashboard. */
export type LicenceReportKind = 'licence_tampered' | 'licence_other_device' | 'clock_behind' | 'app_modified';
export interface LicenceReport { kind: LicenceReportKind; at: string }

/** Signed by the PC's own device key (created at activation), so only that computer can renew its licence. */
export interface RenewalRequest {
  v: 1; propertyId: string; fingerprint: string; deviceName: string; pcTime: string; auditSeq: number | null; reports: LicenceReport[]; nonce: string;
  /** S10 (D-38): the installed build, from its signed manifest. Absent on older PCs and unpackaged (dev) runs. */
  build?: { version: string; manifestHash: string | null };
}
/**
 * A Business details change asked for on an offline PC, sent to the cloud signed with the PC's device key (like a renewal),
 * so it lands in Cynatech's Requests inbox. `at` is the PC's time; a request more than a day off is refused as a replay.
 */
export interface PcIdentityRequest {
  v: 1; propertyId: string; fingerprint: string; nonce: string; at: string; by: string; changes: Record<string, string>; note?: string;
}
export const LICENCE_DAYS = 60, LICENCE_GRACE_DAYS = 30;

/** Stable JSON (sorted keys) so the bytes that were signed can be rebuilt exactly. */
export const canonicalJson = (o: object): string =>
  JSON.stringify(o, (_k, v) => (v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => a.localeCompare(b))) : v));

export type LicenceState = { state: 'valid'; daysLeft: number } | { state: 'grace'; daysLeft: number } | { state: 'expired' };
export function licenceState(p: Pick<LicencePayload, 'expiresAt'>, now: Date): LicenceState {
  const left = (Date.parse(p.expiresAt) - now.getTime()) / 86_400_000;
  if (left >= 0) return { state: 'valid', daysLeft: Math.floor(left) };
  if (left >= -LICENCE_GRACE_DAYS) return { state: 'grace', daysLeft: Math.floor(LICENCE_GRACE_DAYS + left) };
  return { state: 'expired' };
}

// ---- offline edition: what the licence allows, on a clock that can't be wound back -------------------
/** Small backward jumps (time sync, BIOS battery drift) are forgiven; anything bigger is treated as the clock being set back. */
export const CLOCK_TOLERANCE_MS = 10 * 60_000;
/** `aheadMs` is only known after the cloud has told the PC the real time (at renewal). */
export interface TrustedClock { now: Date; behindMs: number; aheadMs?: number }

/**
 * The hotel PC's clock is under the owner's control, so setting it back could stretch a trial or a licence.
 * Never use a time earlier than the latest one already seen: the signed issue time, the newest audit entry and the
 * saved high-water mark. Time can only move forward; `behindMs` says how far the PC clock is behind that.
 */
export function trustedClock(now: Date, seen: readonly (Date | string | null | undefined)[]): TrustedClock {
  const latest = Math.max(now.getTime(), ...seen.map(d => (d ? new Date(d).getTime() : NaN)).filter(Number.isFinite));
  return { now: new Date(latest), behindMs: latest - now.getTime() };
}

export interface OfflineAccess { plan: Plan; access: AccessMode; licence: LicenceState }

/**
 * Offline edition: plan and subscription come from the signed licence only. The local database also holds a copy, but
 * its passwords are on the PC, so that copy is never trusted. A clock set back far enough to matter makes the account
 * view-only until it is corrected: bills dated in the past are a GST problem as well as a licence one.
 */
export function offlineAccess(p: LicencePayload, clock: TrustedClock): OfflineAccess {
  const licence = licenceState(p, clock.now);
  const access: AccessMode = clock.behindMs > CLOCK_TOLERANCE_MS ? { mode: 'read_only', reason: 'clock_behind' }
    : (clock.aheadMs ?? 0) > CLOCK_TOLERANCE_MS ? { mode: 'read_only', reason: 'clock_ahead' }
    : licence.state === 'expired' ? { mode: 'read_only', reason: 'licence_expired' }
    : accessMode({ status: p.status, trialEndsAt: p.trialEndsAt ? new Date(p.trialEndsAt) : null, validUntil: p.validUntil ? new Date(p.validUntil) : null }, clock.now);
  return { plan: p.plan, access, licence };
}

/** New random key. `randomBytes` is injected so this stays pure (pass crypto.randomBytes on the server). */
export function generateKey(randomBytes: (n: number) => Uint8Array): string {
  const bytes = randomBytes(15);
  const body = [...bytes].map(b => KEY_ALPHABET[b % 32]).join('');
  return formatKey(body + keyCheckChar(body));
}
