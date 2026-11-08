/**
 * Cynatech console accounts (admin.cynatech.in), on the cloud server:
 *   platform add <email> <name>     a new account: prints a one-time password and the authenticator secret, once
 *   platform disable <email>        stops an account and ends its sessions
 * The person adds the secret to an authenticator app (Google Authenticator, Microsoft Authenticator…) by scanning the
 * otpauth:// link as a QR, or typing the secret.
 */
import { hash } from '@node-rs/argon2';
import { randomBytes } from 'node:crypto';
import pg from 'pg';
import { ARGON2 } from '../seed.js';

const url = process.env.DATABASE_OWNER_URL;
if (!url) { console.error('Set DATABASE_OWNER_URL.'); process.exit(1); }
const [cmd, email, ...rest] = process.argv.slice(2);
const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
const base32 = (b: Buffer) => { let bits = '', out = ''; for (const x of b) bits += x.toString(2).padStart(8, '0'); for (let i = 0; i + 5 <= bits.length; i += 5) out += B32[parseInt(bits.slice(i, i + 5), 2)]; return out; };

const c = new pg.Client({ connectionString: url });
await c.connect();
try {
  if (cmd === 'add' && email && rest.length) {
    const password = randomBytes(12).toString('base64url'), secret = base32(randomBytes(20));
    await c.query('INSERT INTO platform_user (email, name, password_hash, totp_secret) VALUES ($1, $2, $3, $4)', [email.toLowerCase(), rest.join(' '), await hash(password, ARGON2), secret]);
    console.log(`Console account for ${rest.join(' ')} <${email}>. Shown once; send it privately:\n  password: ${password}\n  authenticator secret: ${secret}\n`
      + `  otpauth://totp/Pahuna%20Admin:${encodeURIComponent(email)}?secret=${secret}&issuer=Cynatech`);
  } else if (cmd === 'disable' && email) {
    const r = await c.query('UPDATE platform_user SET active = false WHERE email = $1 RETURNING id', [email.toLowerCase()]);
    if (r.rowCount) await c.query('UPDATE platform_session SET ended_at = now() WHERE user_id = $1 AND ended_at IS NULL', [r.rows[0].id]);
    console.log(r.rowCount ? 'Disabled; signed out everywhere.' : 'No such account.');
  } else console.log('Commands: add <email> <name> | disable <email>');
} finally { await c.end(); }
