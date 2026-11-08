/**
 * Daily running, no internet needed: check the licence → start the local PostgreSQL → apply any new migrations →
 * start the same API the cloud runs, fixed to this one property → back up every night.
 * Whenever the internet is there, the licence renews in the background (at start and every 6 hours).
 * The desk PC opens http://localhost:8080; phones on the hotel Wi-Fi use http://<this PC's IP>:8080.
 */
import { createApp, loadConfig } from '@pahuna/api';
import { startEmbedded } from '@pahuna/db/embedded';
import type { AccessMode, LicencePayload, LicenceState } from '@pahuna/domain';
import pg from 'pg';
import { backup, newestBackup } from './backup.js';
import { OfflineError } from './errors.js';
import { LocalLicenceGate, plausibleUntil } from './gate.js';
import { ensureIdKey, loadSettings, paths, withUsableDbPort } from './home.js';
import { checkLicence, deviceFingerprint } from './licence.js';
import { renew } from './renew.js';
import { addReport } from './reports.js';

export interface LocalServer {
  url: string; licence: LicencePayload; licenceState: LicenceState; access: AccessMode;
  /** Renew now (also runs by itself). Resolves to false when offline or refused; the app keeps running either way. */
  renewNow: () => Promise<boolean>;
  stop: () => Promise<void>;
}

const WHY = {
  missing: 'This computer is not activated yet. Run: pahuna-local activate <your key>',
  tampered: 'The licence file was changed or damaged. Connect to the internet to restore it, or call Cynatech.',
  other_device: 'This licence belongs to a different computer. Ask Cynatech to move your key to this PC.',
} as const;
const RENEW_EVERY_MS = 6 * 3_600_000;

export interface StartOptions {
  home: string; publicKeyPem: string; fingerprint?: string; appPort?: number; dbPort?: number; host?: string;
  /** Overrides the cloud address saved at activation. */
  cloudUrl?: string;
  /** Stands in for the Windows clock (tests). */
  now?: () => Date;
  /** Renew in the background at start (default true). */
  renewOnStart?: boolean;
  /** The web app (apps/web build) to serve at / with the API under /api. Without it, only the API runs (tests). */
  webRoot?: string;
}

export async function startLocalServer(o: StartOptions): Promise<LocalServer> {
  const p = paths(o.home), fingerprint = o.fingerprint ?? deviceFingerprint();
  const renewOpts = { home: o.home, publicKeyPem: o.publicKeyPem, fingerprint, ...(o.cloudUrl ? { cloudUrl: o.cloudUrl } : {}), ...(o.now ? { now: o.now } : {}) };
  let chk = checkLicence(p.licence, o.publicKeyPem, fingerprint);
  if (!chk.ok && chk.reason !== 'missing') {
    // Report it, then try to heal: the cloud replaces a damaged licence for the genuine PC (and alerts Cynatech either way).
    addReport(o.home, chk.reason === 'tampered' ? 'licence_tampered' : 'licence_other_device', o.now?.());
    const healed = await renew(renewOpts).then(() => true, () => false);
    if (healed) chk = checkLicence(p.licence, o.publicKeyPem, fingerprint);
  }
  if (!chk.ok) throw new OfflineError(`licence_${chk.reason}`, WHY[chk.reason]);
  const s = await withUsableDbPort(o.home, loadSettings(o.home, { ...(o.appPort ? { appPort: o.appPort } : {}), ...(o.dbPort ? { dbPort: o.dbPort } : {}) }));

  const db = await startEmbedded({ dir: p.db, port: s.dbPort, ownerPassword: s.ownerPassword, appPassword: s.appPassword, database: s.database, persistent: true, quiet: true });
  let api: Awaited<ReturnType<typeof createApp>> | undefined, gate: LocalLicenceGate | undefined;
  try {
    gate = new LocalLicenceGate(chk.payload, p.clock, await newestActivity(db.ownerUrl, chk.payload), {
      ...(o.now ? { clock: o.now } : {}), onReport: kind => addReport(o.home, kind, o.now?.()),
    });
    api = await createApp(loadConfig({
      DATABASE_URL: db.appUrl, FIXED_SITE: chk.payload.slug, BASE_DOMAINS: 'localhost', ID_KEY_FILE: ensureIdKey(o.home),
      COOKIE_SECURE: 'false', APP_ORIGIN_TEMPLATE: `http://localhost:${s.appPort}`,
    }), { licenceGate: gate, ...(o.webRoot ? { webRoot: o.webRoot } : {}) });
    await api.app.listen({ port: s.appPort, host: o.host ?? '0.0.0.0' });
  } catch (e) { await api?.close().catch(() => {}); await db.stop(); throw e; }

  // Nightly backup: checked every hour, so a PC that was switched off at night still backs up when it comes back.
  const nightly = async () => {
    const last = newestBackup(p.backups);
    if (!last || Date.now() - last.at.getTime() > 23 * 3_600_000) await backup(db.ownerUrl, p.backups).catch(e => console.error('Backup failed:', e));
  };
  const server: LocalServer = {
    url: `http://localhost:${s.appPort}`, licence: chk.payload, licenceState: gate.check().licence, access: gate.check().access,
    renewNow: async () => {
      try {
        const l = await renew({ ...renewOpts, auditSeq: await newestAuditId(db.ownerUrl) });
        gate!.renewed(l.payload); server.licence = l.payload;
        return true;
      } catch (e) {
        if (!(e instanceof OfflineError && e.code === 'no_internet')) console.error('Licence renewal:', (e as Error).message);
        return false;
      }
    },
    stop: async () => { clearInterval(hourly); gate!.save(); await api!.close(); await db.stop(); },
  };
  let lastRenewTry = 0;
  const maybeRenew = () => { if (Date.now() - lastRenewTry > RENEW_EVERY_MS - 60_000) { lastRenewTry = Date.now(); void server.renewNow(); } };
  const hourly = setInterval(() => { void nightly(); maybeRenew(); }, 3_600_000); hourly.unref();
  void nightly();
  if (o.renewOnStart !== false) maybeRenew();
  return server;
}

/**
 * Newest real activity in the database (audit entries carry the PC's time and the app can't delete them). Entries made
 * before the last renewal can't count for more than that renewal's real time, so a past clock error stays corrected.
 */
async function newestActivity(ownerUrl: string, l: LicencePayload): Promise<Date[]> {
  const c = new pg.Client({ connectionString: ownerUrl });
  await c.connect();
  try {
    const r = await c.query<{ at: Date | null }>(
      'SELECT max(at) AS at FROM audit_event WHERE at <= $1 AND ($2::bigint IS NULL OR id > $2 OR at <= $3)',
      [plausibleUntil(l), l.auditSeq ?? null, l.issuedAt]);
    return r.rows[0]?.at ? [r.rows[0].at] : [];
  } finally { await c.end(); }
}

async function newestAuditId(ownerUrl: string): Promise<number | null> {
  const c = new pg.Client({ connectionString: ownerUrl });
  await c.connect();
  try { const r = await c.query<{ id: string | null }>('SELECT max(id) AS id FROM audit_event'); return r.rows[0]?.id ? Number(r.rows[0].id) : null; }
  finally { await c.end(); }
}
