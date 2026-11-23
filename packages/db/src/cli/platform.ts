/**
 * Cynatech console accounts (admin.cynatech.in), on the cloud server:
 *   platform add <email> <name> [admin|support|sales]   a new account: prints a one-time password and the authenticator secret, once
 *   platform disable <email>        stops an account and ends its sessions
 * The person adds the secret to an authenticator app (Google Authenticator, Microsoft Authenticator…) by scanning the
 * otpauth:// link as a QR, or typing the secret. Pahuna Admin → Console users does the same from the browser (S9), with
 * the same credentials helper; the console also writes it to its audit log.
 */
import pg from 'pg';
import { newConsoleCredentials } from '../console-accounts.js';

const url = process.env.DATABASE_OWNER_URL;
if (!url) { console.error('Set DATABASE_OWNER_URL.'); process.exit(1); }
const [cmd, email, ...rest] = process.argv.slice(2);

const c = new pg.Client({ connectionString: url });
await c.connect();
try {
  if (cmd === 'add' && email && rest.length) {
    const role = ['admin', 'support', 'sales'].includes(rest.at(-1)!) && rest.length > 1 ? rest.pop()! : 'admin';
    const cr = await newConsoleCredentials(email.toLowerCase());
    await c.query('INSERT INTO platform_user (email, name, role, password_hash, totp_secret) VALUES ($1, $2, $3, $4, $5)', [email.toLowerCase(), rest.join(' '), role, cr.passwordHash, cr.totpSecret]);
    console.log(`Console account (${role}) for ${rest.join(' ')} <${email}>. Shown once; send it privately:\n  password: ${cr.password}\n  authenticator secret: ${cr.totpSecret}\n  ${cr.otpauth}`);
  } else if (cmd === 'disable' && email) {
    const r = await c.query('UPDATE platform_user SET active = false, deactivated_at = now() WHERE email = $1 RETURNING id', [email.toLowerCase()]);
    if (r.rowCount) await c.query('UPDATE platform_session SET ended_at = now() WHERE user_id = $1 AND ended_at IS NULL', [r.rows[0].id]);
    console.log(r.rowCount ? 'Disabled; signed out everywhere.' : 'No such account.');
  } else console.log('Commands: add <email> <name> | disable <email>');
} finally { await c.end(); }
