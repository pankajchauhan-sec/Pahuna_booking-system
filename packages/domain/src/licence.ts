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

/** New random key. `randomBytes` is injected so this stays pure (pass crypto.randomBytes on the server). */
export function generateKey(randomBytes: (n: number) => Uint8Array): string {
  const bytes = randomBytes(15);
  const body = [...bytes].map(b => KEY_ALPHABET[b % 32]).join('');
  return formatKey(body + keyCheckChar(body));
}
