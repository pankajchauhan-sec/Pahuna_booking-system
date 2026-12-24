/**
 * Daily running, no internet needed: check the licence → start the local PostgreSQL → apply any new migrations →
 * start the same API the cloud runs, fixed to this one property → back up every night.
 * Whenever the internet is there, the licence renews in the background (at start and every 6 hours) and the hotel's
 * data syncs to the cloud (every 2 minutes), so the owner's phone shows the day "as of" the last sync.
 * The desk PC opens http://localhost:8080; phones on the hotel Wi-Fi use http://<this PC's IP>:8080.
 */
import { createApp, loadConfig } from '@pahuna/api';
import { startEmbedded } from '@pahuna/db/embedded';
import type { AccessMode, LicenceIdentity, LicencePayload, LicenceState, PcSyncStatus } from '@pahuna/domain';
import pg from 'pg';
import { dbClient } from './db-client.js';
import { backup, copyBackup, newestBackup } from './backup.js';
import { OfflineError } from './errors.js';
import { LocalLicenceGate, plausibleUntil } from './gate.js';
import { ensureIdKey, loadSettings, paths, withUsableDbPort } from './home.js';
import { checkLicence, deviceFingerprint } from './licence.js';
import { sendIdentityRequest } from './request.js';
import { renew } from './renew.js';
import { addReport } from './reports.js';
import { enableTracking, queueEverything, readNotices, sendSyncHealth, syncNow, syncStatus, type SyncResult } from './sync.js';
import { Updater, type UpdaterOptions } from './online-update.js';
import { relayOrders } from './orders.js';
import { ONLINE_POLL_MS } from '@pahuna/domain';

export interface LocalServer {
  url: string; licence: LicencePayload; licenceState: LicenceState; access: AccessMode;
  /** Renew now (also runs by itself). Resolves to false when offline or refused; the app keeps running either way. */
  renewNow: () => Promise<boolean>;
  /** Send changes to the cloud now (also runs by itself every 2 minutes). null when offline or refused. */
  syncNow: () => Promise<SyncResult | null>;
  /** 1.3.0: the online update (also checked after every sync). */
  updater: Updater;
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
  /** Sync to the cloud in the background (default true). Also fetches online orders (add-on) every 15 seconds. */
  syncInBackground?: boolean;
  /** The installed version, reported with each sync (the fleet screen shows it). */
  appVersion?: string;
  /** S10 (D-38): the signed manifest's hash of the installed build (null when unpackaged). */
  manifestHash?: string | null;
  /** 1.3.0: Cynatech's release public key; without it (unpackaged), no online updates. */
  releasePublicKey?: string;
  /** Tests: stand-ins for starting the installer and for the download. */
  updateLaunch?: UpdaterOptions['launch']; updateFetch?: typeof fetch;
}
const SYNC_EVERY_MS = 2 * 60_000;
/** 1.4.2: a sync still running after this long is treated as stuck, so the next one can start. */
const SYNC_STUCK_MS = 10 * 60_000;

export async function startLocalServer(o: StartOptions): Promise<LocalServer> {
  const p = paths(o.home), fingerprint = o.fingerprint ?? deviceFingerprint();
  const build = { version: o.appVersion ?? 'dev', manifestHash: o.manifestHash ?? null };
  const renewOpts = { home: o.home, publicKeyPem: o.publicKeyPem, fingerprint, build, ...(o.cloudUrl ? { cloudUrl: o.cloudUrl } : {}), ...(o.now ? { now: o.now } : {}) };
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
  await enableTracking(db.ownerUrl, s.database); // before the API opens its connections
  let api: Awaited<ReturnType<typeof createApp>> | undefined, gate: LocalLicenceGate | undefined;
  // 1.3.0: online updates (only a packaged build knows Cynatech's release key and its own version).
  const updater = new Updater({ home: o.home, ownerUrl: db.ownerUrl, backupsDir: p.backups, publicKeyPem: o.releasePublicKey ?? '', installed: build.version,
    ...(o.updateLaunch ? { launch: o.updateLaunch } : {}), ...(o.updateFetch ? { fetch: o.updateFetch } : {}), ...(o.now ? { now: o.now } : {}) });
  updater.startup();
  // Filled in once the database is up (below); the API's Admin → Business details calls them through the gate.
  const notReady = () => Promise.reject(Object.assign(new Error('Pahuna is still starting.'), { code: 'starting' }));
  const syncHooks: { status: () => Promise<PcSyncStatus>; now: () => Promise<PcSyncStatus> } = { status: notReady, now: notReady };
  try {
    gate = new LocalLicenceGate(chk.payload, p.clock, await newestActivity(db.ownerUrl, chk.payload), {
      ...(o.now ? { clock: o.now } : {}), onReport: kind => addReport(o.home, kind, o.now?.()), notices: () => readNotices(o.home),
      updater,
      sync: { status: () => syncHooks.status(), now: () => syncHooks.now() },
      sendRequest: r => sendIdentityRequest({ home: o.home, fingerprint, ...(o.cloudUrl ? { cloudUrl: o.cloudUrl } : {}), ...(o.now ? { now: o.now } : {}), ...r }),
    });
    api = await createApp(loadConfig({
      DATABASE_URL: db.appUrl, FIXED_SITE: chk.payload.slug, BASE_DOMAINS: 'localhost', ID_KEY_FILE: ensureIdKey(o.home),
      COOKIE_SECURE: 'false', TRUST_PROXY: 'false', APP_ORIGIN_TEMPLATE: `http://localhost:${s.appPort}`,
    }), { licenceGate: gate, ...(o.webRoot ? { webRoot: o.webRoot } : {}) });
    await api.app.listen({ port: s.appPort, host: o.host ?? '0.0.0.0' });
  } catch (e) { await api?.close().catch(() => {}); await db.stop(); throw e; }

  // Nightly backup: checked every hour, so a PC that was switched off at night still backs up when it comes back.
  const nightly = async () => {
    const last = newestBackup(p.backups);
    if (!last || Date.now() - last.at.getTime() > 23 * 3_600_000) {
      const file = await backup(db.ownerUrl, p.backups).catch(e => { console.error('Backup failed:', e); return null; });
      // The second copy (another disk or a USB drive) is what survives a dead hard disk.
      const copyTo = loadSettings(o.home).backupCopyDir;
      if (file && copyTo) copyBackup(file, copyTo, o.home).catch(e => console.error(`Backup copy to ${copyTo} failed:`, (e as Error).message));
    }
  };
  const server: LocalServer = {
    url: `http://localhost:${s.appPort}`, licence: chk.payload, licenceState: gate.check().licence, access: gate.check().access,
    updater,
    renewNow: async () => {
      try {
        const l = await renew({ ...renewOpts, auditSeq: await newestAuditId(db.ownerUrl) });
        gate!.renewed(l.payload); server.licence = l.payload;
        if (l.payload.identity) await applyIdentity(db.ownerUrl, l.payload.propertyId, l.payload.identity).catch(e => console.error('Identity update:', (e as Error).message));
        return true;
      } catch (e) {
        console.error('Licence renewal:', (e as Error).message); // 1.4.2: "no internet" too, with its reason (at most every hour)
        return false;
      }
    },
    syncNow: async () => (await runSync()).result,
    stop: async () => { clearInterval(hourly); clearInterval(syncer); clearInterval(orders); gate!.save(); await api!.close(); await db.stop(); },
  };
  /**
   * One sync, then the health note to the cloud (1.4.2). Only one runs at a time; one that hasn't finished after
   * SYNC_STUCK_MS is treated as stuck (a lost connection that never ends), so the next one can start instead of
   * every later sync being skipped for good. Problems go to the log once each (not every 2 minutes), and when
   * syncing works again, the log says so.
   */
  let syncing: Promise<{ result: SyncResult | null; problem: string | null }> | null = null, syncingSince = 0, syncSeq = 0, loggedProblem: string | null = null, healthBusy = false;
  const runSync = (): Promise<{ result: SyncResult | null; problem: string | null }> => {
    if (syncing && Date.now() - syncingSince < SYNC_STUCK_MS) return syncing;
    if (syncing) console.error(`Sync: the last sync was still running after ${SYNC_STUCK_MS / 60_000} minutes; starting a new one.`);
    syncingSince = Date.now();
    const mine = ++syncSeq;
    const run = (async () => {
      let result: SyncResult | null = null, problem: string | null = null;
      try {
        const st = loadSettings(o.home), b = newestBackup(p.backups);
        result = await syncNow({ ownerUrl: db.ownerUrl, home: o.home, fingerprint, ...(o.cloudUrl ? { cloudUrl: o.cloudUrl } : {}),
          meta: { appVersion: build.version, manifestHash: build.manifestHash, backupAt: b?.at.toISOString() ?? null, backupCopyAt: st.backupCopiedAt ?? null } });
        if (loggedProblem) console.log(`Sync: working again (${result.sent} changes sent).`);
        loggedProblem = null;
        // Cynatech changed the plan, status, dates or identity after our licence was signed: fetch the new one now.
        if (result.licenceChangedAt && Date.parse(result.licenceChangedAt) > Date.parse(server.licence.issuedAt)) { lastRenewTry = Date.now(); await server.renewNow(); }
        void updater.check(); // downloads a newer offered build in the background; never installs
      } catch (e) {
        problem = (e as { why?: string }).why ?? (e instanceof OfflineError ? e.code : 'pc_error');
        if (problem !== loggedProblem) console.error('Sync:', (e as Error).message);
        loggedProblem = problem;
      }
      // How it went, to Cynatech's console; the reply may ask for everything again (console: "Send everything again").
      if (!healthBusy) {
        healthBusy = true;
        try {
          const reply = await sendSyncHealth({ ownerUrl: db.ownerUrl, home: o.home, fingerprint, appVersion: build.version, ...(o.cloudUrl ? { cloudUrl: o.cloudUrl } : {}) });
          if (reply?.resend) {
            await queueEverything(db.ownerUrl, o.home);
            console.log('Sync: Cynatech asked for all data again; it is queued and goes with the next sync.');
            await sendSyncHealth({ ownerUrl: db.ownerUrl, home: o.home, fingerprint, appVersion: build.version, ...(o.cloudUrl ? { cloudUrl: o.cloudUrl } : {}) }); // "done" for the console
          }
        } catch (e) { console.error('Sync note:', (e as Error).message); } finally { healthBusy = false; }
      }
      // Cleared before the result is handed back, so a Sync now right after this one really runs again.
      if (syncSeq === mine) syncing = null;
      return { result, problem };
    })();
    syncing = run;
    return run;
  };
  const syncStatusNow = async (): Promise<PcSyncStatus> => {
    const s = await syncStatus(db.ownerUrl);
    return { lastSynced: s.pushedAt?.toISOString() ?? null, triedAt: s.triedAt?.toISOString() ?? null, problem: s.lastError, waiting: s.waiting, running: !!syncing };
  };
  syncHooks.status = syncStatusNow;
  syncHooks.now = async () => { await runSync(); return syncStatusNow(); };
  const syncer = setInterval(() => { if (o.syncInBackground !== false) void runSync(); }, SYNC_EVERY_MS); syncer.unref();
  // D-124 online orders: new orders from the cloud, and what happened to them back to it (only while the add-on is on).
  let relaying = false, relayQuietUntil = 0;
  const orders = setInterval(() => {
    if (o.syncInBackground === false || relaying || Date.now() < relayQuietUntil) return;
    relaying = true;
    relayOrders({ ownerUrl: db.ownerUrl, home: o.home, fingerprint, ...(o.cloudUrl ? { cloudUrl: o.cloudUrl } : {}), ...(o.now ? { now: o.now } : {}) })
      .then(r => { if (!r.on) relayQuietUntil = Date.now() + 60_000; }) // add-on off: look again in a minute (cheap: one local query)
      .catch(e => { if (!(e instanceof OfflineError && (e.code === 'no_internet' || e.code === 'not_activated'))) console.error('Online orders:', (e as Error).message); })
      .finally(() => { relaying = false; });
  }, ONLINE_POLL_MS); orders.unref();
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
  const c = dbClient(ownerUrl);
  await c.connect();
  try {
    const r = await c.query<{ at: Date | null }>(
      'SELECT max(at) AS at FROM audit_event WHERE at <= $1 AND ($2::bigint IS NULL OR id > $2 OR at <= $3)',
      [plausibleUntil(l), l.auditSeq ?? null, l.issuedAt]);
    return r.rows[0]?.at ? [r.rows[0].at] : [];
  } finally { await c.end(); }
}

/**
 * A renewed licence carries the business identity as Cynatech set it (S9). It is signed, so it is copied into the local
 * property row: a corrected GSTIN, address or invoice prefix reaches the next bill, and the logo and white label the screens.
 */
async function applyIdentity(ownerUrl: string, propertyId: string, i: LicenceIdentity): Promise<void> {
  const c = dbClient(ownerUrl);
  await c.connect();
  try {
    await c.query(`UPDATE property SET name = $2, legal_name = $3, address = $4, city = $5, gstin = $6, regime = $7, state_code = $8, invoice_prefix = $9
      WHERE id = $1 AND (name, legal_name, address, city, gstin, regime, state_code, invoice_prefix) IS DISTINCT FROM ($2, $3, $4, $5, $6, $7, $8, $9)`,
      [propertyId, i.name, i.legalName, i.address, i.city, i.gstin, i.regime, i.stateCode, i.invoicePrefix]);
    // The logo and the white label (add-on) come from clouds updated since 2026-12; an older cloud leaves them out.
    if (i.brand !== undefined) {
      await c.query(`UPDATE property SET logo_url = $2, white_label = $3, brand_name = $4, brand_color = $5
        WHERE id = $1 AND (logo_url, white_label, brand_name, brand_color) IS DISTINCT FROM ($2, $3, $4, $5)`,
        [propertyId, i.logoUrl ?? null, !!i.brand, i.brand?.name ?? null, i.brand?.color ?? null]);
    }
    // Online orders (add-on, D-124), from clouds updated since 2026-12-20.
    if (i.onlineOrders !== undefined) await c.query('UPDATE property SET online_orders = $2 WHERE id = $1 AND online_orders IS DISTINCT FROM $2', [propertyId, i.onlineOrders]);
  } finally { await c.end(); }
}

async function newestAuditId(ownerUrl: string): Promise<number | null> {
  const c = dbClient(ownerUrl);
  await c.connect();
  try { const r = await c.query<{ id: string | null }>('SELECT max(id) AS id FROM audit_event'); return r.rows[0]?.id ? Number(r.rows[0].id) : null; }
  finally { await c.end(); }
}
