/**
 * One-time activation (needs internet once): key → cloud → signed licence + the property and owner login →
 * local PostgreSQL is created and filled → licence.json saved. After this the PC runs with no internet.
 */
import { startEmbedded } from '@pahuna/db/embedded';
import { isValidKey, type LicencePayload } from '@pahuna/domain';
import { createPrivateKey, createPublicKey, generateKeyPairSync } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { hostname } from 'node:os';
import pg from 'pg';
import { OfflineError } from './errors.js';
import { loadSettings, paths, saveSettings, withUsableDbPort } from './home.js';
import { deviceFingerprint, verifyLicence, type LicenceFile } from './licence.js';

export interface ActivateOptions {
  key: string; cloudUrl: string; home: string; publicKeyPem: string;
  fingerprint?: string; deviceName?: string; dbPort?: number;
}
type Prop = { id: string; slug: string; name: string; legal_name: string; address: string; city: string; gstin: string | null; regime: string;
  state_code: string; invoice_prefix: string; plan: string; status: string; trial_ends_at: string | null; valid_until: string | null };
type Owner = { id: string; name: string; email: string | null; mobile: string | null; password_hash: string | null; pin_hash: string | null };

export async function activate(o: ActivateOptions): Promise<{ property: Pick<Prop, 'name' | 'slug'>; licence: LicencePayload }> {
  if (!isValidKey(o.key)) throw new OfflineError('invalid_key', 'This key has a typo. Check each character again (keys never use 0, O, 1 or I).');
  const fingerprint = o.fingerprint ?? deviceFingerprint();
  const p = paths(o.home), s = await withUsableDbPort(o.home, loadSettings(o.home, o.dbPort ? { dbPort: o.dbPort } : {}));
  let res: Response;
  try {
    res = await fetch(new URL('/licence/activate', o.cloudUrl), {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ key: o.key, device: { fingerprint, name: o.deviceName ?? hostname(), publicKey: devicePublicKey(p.deviceKey) } }), signal: AbortSignal.timeout(30_000),
    });
  } catch { throw new OfflineError('no_internet', 'Activation needs the internet once. Connect this computer (a phone hotspot is fine) and try again.'); }
  const body = await res.json().catch(() => ({})) as { code?: string; message?: string; licence?: LicenceFile; property?: Prop; owner?: Owner };
  if (!res.ok) throw new OfflineError(body.code ?? 'activation_failed', body.message ?? `Activation failed (${res.status}).`);
  const { licence, property, owner } = body as { licence: LicenceFile; property: Prop; owner: Owner };
  // Never trust the network blindly: the licence must carry Cynatech's signature and this computer's id.
  if (!verifyLicence(licence, o.publicKeyPem) || licence.payload.device !== fingerprint)
    throw new OfflineError('bad_signature', 'The activation reply could not be verified. Check the computer’s date and time, then try again.');

  const db = await startEmbedded({ dir: p.db, port: s.dbPort, ownerPassword: s.ownerPassword, appPassword: s.appPassword, database: s.database, persistent: true, quiet: true });
  try { await bootstrap(db.ownerUrl, property, owner); } finally { await db.stop(); }
  writeFileSync(p.licence, JSON.stringify(licence, null, 2));
  saveSettings(o.home, { cloudUrl: o.cloudUrl, propertyId: property.id, ...(o.dbPort ? { dbPort: o.dbPort } : {}) });
  return { property: { name: property.name, slug: property.slug }, licence: licence.payload };
}

/** The local database gets the same property id and owner login as the cloud, so later sync lines up row for row. */
async function bootstrap(ownerUrl: string, p: Prop, o: Owner) {
  const c = new pg.Client({ connectionString: ownerUrl });
  await c.connect();
  try {
    await c.query('BEGIN');
    await c.query(`INSERT INTO property (id, slug, name, legal_name, address, city, gstin, regime, state_code, invoice_prefix, plan, status, trial_ends_at, valid_until, mode)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,'local')
      ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name, legal_name = EXCLUDED.legal_name, plan = EXCLUDED.plan, status = EXCLUDED.status,
        trial_ends_at = EXCLUDED.trial_ends_at, valid_until = EXCLUDED.valid_until`,
      [p.id, p.slug, p.name, p.legal_name, p.address, p.city, p.gstin, p.regime, p.state_code, p.invoice_prefix, p.plan, p.status, p.trial_ends_at, p.valid_until]);
    await c.query(`INSERT INTO app_user (id, property_id, name, mobile, email, role, status, password_hash, pin_hash)
      VALUES ($1,$2,$3,$4,$5,'owner',$6,$7,$8)
      ON CONFLICT (id) DO UPDATE SET email = EXCLUDED.email, password_hash = coalesce(EXCLUDED.password_hash, app_user.password_hash), pin_hash = EXCLUDED.pin_hash`,
      [o.id, p.id, o.name, o.mobile, o.email, o.password_hash ? 'active' : 'invited', o.password_hash, o.pin_hash]);
    await c.query('COMMIT');
  } catch (e) { await c.query('ROLLBACK'); throw e; } finally { await c.end(); }
}

/** This PC's own key pair: the private half never leaves the PC and signs every licence renewal. Kept on reinstall. */
function devicePublicKey(file: string): string {
  if (!existsSync(file)) writeFileSync(file, generateKeyPairSync('ed25519').privateKey.export({ type: 'pkcs8', format: 'pem' }), { mode: 0o600 });
  return createPublicKey(createPrivateKey(readFileSync(file, 'utf8'))).export({ type: 'spki', format: 'pem' }).toString();
}
