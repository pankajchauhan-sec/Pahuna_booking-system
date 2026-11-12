/**
 * The offline owner's one-time reset code (D-77; the design and its trade-off are D-80).
 *
 * An Ed25519 signature is 64 bytes (about 100 characters): too long to read out on a phone call. Instead:
 *  - the cloud derives a secret from the licence-signing private key, and from it one 10-character code per hotel,
 *    day (India time) and slot: HMAC(secret, property | day | slot), 50 bits;
 *  - every licence it signs carries, for each day the licence covers, a commitment to each code: scrypt(code, salt), 12
 *    bytes. The licence is signed, so the PC trusts the commitments as much as the licence itself;
 *  - the PC hashes what the owner types and compares. It never holds anything that makes a code: a copied licence.json
 *    is no help, and guessing a code against a commitment offline costs a scrypt per try (years for 50 bits).
 * The code works on its day and the next (the PC knows the day, not the minute Cynatech made it), once per slot.
 */
import { formatResetCode, istDay, KEY_ALPHABET, LICENCE_DAYS, RESET_CODE_LENGTH, RESET_SLOTS_PER_DAY, resetCodeBody, type LicenceResetCommitments } from '@pahuna/domain';
import { createHash, createHmac, scrypt, scryptSync, timingSafeEqual, type KeyObject } from 'node:crypto';

const SCRYPT = { N: 4096, r: 8, p: 1, maxmem: 32 * 1024 * 1024 } as const;
const HASH_BYTES = 12;
/** How many days a licence carries codes for: its 60 days, plus the day it was issued. */
export const RESET_DAYS = LICENCE_DAYS + 1;

const DAY_MS = 86_400_000;
export const addDay = (day: string, n: number) => new Date(Date.parse(`${day}T00:00:00Z`) + n * DAY_MS).toISOString().slice(0, 10);
const dayIndex = (from: string, day: string) => Math.round((Date.parse(`${day}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY_MS);

/** The cloud's code secret, derived from the licence private key (so there is no second secret to keep). */
export const resetSecret = (licenceKey: KeyObject): Buffer =>
  createHash('sha256').update('pahuna-pc-reset-v1|').update(licenceKey.export({ type: 'pkcs8', format: 'der' })).digest();

/** The code itself (10 characters, without the dash). */
export function resetCode(secret: Buffer, propertyId: string, day: string, slot: number): string {
  const mac = createHmac('sha256', secret).update(`${propertyId}|${day}|${slot}`).digest();
  let bits = 0n;
  for (const b of mac.subarray(0, 7)) bits = (bits << 8n) | BigInt(b);
  let out = '';
  for (let i = 0; i < RESET_CODE_LENGTH; i++) out += KEY_ALPHABET[Number((bits >> BigInt(5 * i)) & 31n)];
  return out;
}
export const shownCode = (secret: Buffer, propertyId: string, day: string, slot: number) => formatResetCode(resetCode(secret, propertyId, day, slot));

const salt = (propertyId: string, day: string, slot: number) => `pahuna-reset|${propertyId}|${day}|${slot}`;
const commitAsync = (code: string, propertyId: string, day: string, slot: number) => new Promise<Buffer>((ok, fail) =>
  scrypt(code, salt(propertyId, day, slot), HASH_BYTES, SCRYPT, (e, k) => (e ? fail(e) : ok(k))));

/** What a licence carries (cloud). About a second of CPU on the thread pool; the event loop stays free. */
export async function resetCommitments(secret: Buffer, propertyId: string, issuedAt: Date): Promise<LicenceResetCommitments> {
  const from = istDay(issuedAt.toISOString())!, parts: Promise<Buffer>[] = [];
  for (let d = 0; d < RESET_DAYS; d++)
    for (let s = 0; s < RESET_SLOTS_PER_DAY; s++) { const day = addDay(from, d); parts.push(commitAsync(resetCode(secret, propertyId, day, s), propertyId, day, s)); }
  return { from, days: RESET_DAYS, slots: RESET_SLOTS_PER_DAY, h: Buffer.concat(await Promise.all(parts)).toString('base64') };
}

export type ResetCheck = { ok: true; day: string; slot: number } | { ok: false; reason: 'wrong' | 'expired' | 'unavailable' };
/**
 * The PC's check (no internet). `today` is the PC's trusted India day. A code made today or yesterday is accepted;
 * one from the five days before that is "expired" (so the owner hears why); anything else is wrong.
 */
export function checkResetCode(c: LicenceResetCommitments | undefined, propertyId: string, input: string, today: string): ResetCheck {
  if (!c) return { ok: false, reason: 'unavailable' };
  const code = resetCodeBody(input);
  if (code.length !== RESET_CODE_LENGTH) return { ok: false, reason: 'wrong' };
  const all = Buffer.from(c.h, 'base64');
  for (let back = 0; back < 7; back++) {
    const day = addDay(today, -back), i = dayIndex(c.from, day);
    if (i < 0 || i >= c.days) continue;
    for (let s = 0; s < c.slots; s++) {
      const want = all.subarray((i * c.slots + s) * HASH_BYTES, (i * c.slots + s + 1) * HASH_BYTES);
      if (want.length === HASH_BYTES && timingSafeEqual(scryptSync(code, salt(propertyId, day, s), HASH_BYTES, SCRYPT), want))
        return back <= 1 ? { ok: true, day, slot: s } : { ok: false, reason: 'expired' };
    }
  }
  return { ok: false, reason: 'wrong' };
}
