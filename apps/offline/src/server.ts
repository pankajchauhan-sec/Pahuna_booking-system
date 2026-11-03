/**
 * Daily running, no internet needed: check the licence → start the local PostgreSQL → apply any new migrations →
 * start the same API the cloud runs, fixed to this one property → back up every night.
 * The desk PC opens http://localhost:8080; phones on the hotel Wi-Fi use http://<this PC's IP>:8080.
 */
import { createApp, loadConfig } from '@pahuna/api';
import { startEmbedded } from '@pahuna/db/embedded';
import type { LicencePayload, LicenceState } from '@pahuna/domain';
import { backup, newestBackup } from './backup.js';
import { OfflineError } from './errors.js';
import { loadSettings, paths } from './home.js';
import { checkLicence, deviceFingerprint } from './licence.js';

export interface LocalServer { url: string; licence: LicencePayload; licenceState: LicenceState; stop: () => Promise<void> }

const WHY = {
  missing: 'This computer is not activated yet. Run: pahuna-local activate <your key>',
  tampered: 'The licence file was changed or damaged. Activate again with your key, or call Cynatech.',
  other_device: 'This licence belongs to a different computer. Ask Cynatech to move your key to this PC.',
} as const;

export async function startLocalServer(o: { home: string; publicKeyPem: string; fingerprint?: string; appPort?: number; dbPort?: number; host?: string }): Promise<LocalServer> {
  const p = paths(o.home);
  const chk = checkLicence(p.licence, o.publicKeyPem, o.fingerprint ?? deviceFingerprint());
  if (!chk.ok) throw new OfflineError(`licence_${chk.reason}`, WHY[chk.reason]);
  const s = loadSettings(o.home, { ...(o.appPort ? { appPort: o.appPort } : {}), ...(o.dbPort ? { dbPort: o.dbPort } : {}) });

  const db = await startEmbedded({ dir: p.db, port: s.dbPort, ownerPassword: s.ownerPassword, appPassword: s.appPassword, database: s.database, persistent: true, quiet: true });
  let api: Awaited<ReturnType<typeof createApp>> | undefined;
  try {
    api = await createApp(loadConfig({
      DATABASE_URL: db.appUrl, FIXED_SITE: chk.payload.slug, BASE_DOMAINS: 'localhost',
      COOKIE_SECURE: 'false', APP_ORIGIN_TEMPLATE: `http://localhost:${s.appPort}`,
    }));
    await api.app.listen({ port: s.appPort, host: o.host ?? '0.0.0.0' });
  } catch (e) { await api?.close().catch(() => {}); await db.stop(); throw e; }

  // Nightly backup: checked every hour, so a PC that was switched off at night still backs up when it comes back.
  const nightly = async () => {
    const last = newestBackup(p.backups);
    if (!last || Date.now() - last.at.getTime() > 23 * 3_600_000) await backup(db.ownerUrl, p.backups).catch(e => console.error('Backup failed:', e));
  };
  const timer = setInterval(nightly, 3_600_000); timer.unref();
  void nightly();

  return {
    url: `http://localhost:${s.appPort}`, licence: chk.payload, licenceState: chk.state,
    stop: async () => { clearInterval(timer); await api!.close(); await db.stop(); },
  };
}
