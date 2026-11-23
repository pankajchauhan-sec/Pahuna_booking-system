/**
 * Credentials for a new Cynatech console account (admin.cynatech.in): a one-time password and the authenticator
 * secret, shown once to the person creating it. Used by Pahuna Admin → Console users and by `pnpm --filter @pahuna/db
 * platform add`. Only the password's hash is stored; the TOTP secret has to be stored as is (the server computes codes).
 */
import { hash } from '@node-rs/argon2';
import { randomBytes } from 'node:crypto';
import { ARGON2 } from './seed.js';

const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
export function base32(b: Uint8Array): string {
  let bits = '', out = '';
  for (const x of b) bits += x.toString(2).padStart(8, '0');
  for (let i = 0; i + 5 <= bits.length; i += 5) out += B32[parseInt(bits.slice(i, i + 5), 2)];
  return out;
}

export interface ConsoleCredentials { password: string; passwordHash: string; totpSecret: string; otpauth: string }

/** The otpauth:// link an authenticator app scans as a QR code. */
export const otpauthUrl = (email: string, secret: string) => `otpauth://totp/Pahuna%20Admin:${encodeURIComponent(email)}?secret=${secret}&issuer=Cynatech`;

export async function newConsoleCredentials(email: string): Promise<ConsoleCredentials> {
  const password = randomBytes(12).toString('base64url'), totpSecret = base32(randomBytes(20));
  return { password, passwordHash: await hash(password, ARGON2), totpSecret, otpauth: otpauthUrl(email, totpSecret) };
}
