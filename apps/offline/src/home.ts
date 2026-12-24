/**
 * Where the offline edition keeps everything on the hotel's PC:
 *
 *   C:\ProgramData\Pahuna\            (PAHUNA_HOME overrides; ~/.pahuna on Linux/macOS)
 *     settings.json                   local-only database passwords and ports (created on first run)
 *     licence.json                    signed by Cynatech; renewed on every sync
 *     clock.json                      latest time seen (the clock may not be set back)
 *     device.key                      this PC's private key; signs licence renewals (never leaves the PC)
 *     id.key                          master key for guest IDs (passports, ID photos); a copy goes next to the backups
 *     reports.json                    tampering noticed while offline, sent to Cynatech with the next renewal
 *     db\                             PostgreSQL 16 data
 *     backups\                        nightly backups, newest 14 kept
 *     logs\
 */
import { freePort } from '@pahuna/db/embedded';
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { homedir } from 'node:os';
import { join } from 'node:path';

export function defaultHome(): string {
  if (process.env.PAHUNA_HOME) return process.env.PAHUNA_HOME;
  return process.platform === 'win32' ? join(process.env.ProgramData ?? 'C:\\ProgramData', 'Pahuna') : join(homedir(), '.pahuna');
}

export interface Settings {
  dbPort: number; appPort: number; ownerPassword: string; appPassword: string; database: string;
  /** Saved at activation: where to renew, and for which property (still known if licence.json is damaged). */
  cloudUrl?: string; propertyId?: string;
  /** A second disk or USB drive for a copy of every nightly backup (`pahuna-local backup-copy D:\PahunaBackups`). */
  backupCopyDir?: string; backupCopiedAt?: string;
  /** 1.4.2: when this PC last queued all its data again because Cynatech asked ("Send everything again"). */
  resentAt?: string;
}

export const paths = (home: string) => ({
  home, settings: join(home, 'settings.json'), licence: join(home, 'licence.json'), clock: join(home, 'clock.json'), deviceKey: join(home, 'device.key'), idKey: join(home, 'id.key'), reports: join(home, 'reports.json'), notices: join(home, 'notices.json'), updateOffer: join(home, 'update-offer.json'),
  db: join(home, 'db'), backups: join(home, 'backups'), logs: join(home, 'logs'),
});

/** Created once per PC. The database only listens on this computer, and these passwords never leave it. */
export function loadSettings(home: string, defaults: Partial<Settings> = {}): Settings {
  const p = paths(home);
  for (const d of [p.home, p.backups, p.logs]) mkdirSync(d, { recursive: true });
  if (existsSync(p.settings)) return { ...JSON.parse(readFileSync(p.settings, 'utf8')), ...defaults } as Settings;
  const s: Settings = {
    dbPort: 54320, appPort: 8080, database: 'pahuna',
    ownerPassword: randomBytes(18).toString('base64url'), appPassword: randomBytes(18).toString('base64url'), ...defaults,
  };
  writeFileSync(p.settings, JSON.stringify(s, null, 2), { mode: 0o600 });
  return s;
}

/**
 * The master key for guest IDs, made once per PC. Without it, encrypted passport numbers and ID photos in a backup
 * can't be read, so a copy is kept with the backups too (the owner copies that folder to a second disk).
 */
export function ensureIdKey(home: string): string {
  const p = paths(home);
  if (!existsSync(p.idKey)) writeFileSync(p.idKey, randomBytes(32).toString('base64'), { mode: 0o600 });
  const copy = join(p.backups, 'id.key');
  if (!existsSync(copy)) { mkdirSync(p.backups, { recursive: true }); writeFileSync(copy, readFileSync(p.idKey), { mode: 0o600 }); }
  return p.idKey;
}

export function saveSettings(home: string, patch: Partial<Settings>): void {
  writeFileSync(paths(home).settings, JSON.stringify({ ...loadSettings(home), ...patch }, null, 2), { mode: 0o600 });
}

const canListen = (port: number) => new Promise<boolean>(ok => {
  const srv = createServer().once('error', () => ok(false)).listen(port, '127.0.0.1', () => srv.close(() => ok(true)));
});

/**
 * Windows (Hyper-V, WSL, Docker) reserves blocks of ports, and the blocks can move at every reboot. If the database
 * port saved in settings.json can't be used today, take a free one and remember it.
 */
export async function withUsableDbPort(home: string, s: Settings): Promise<Settings> {
  if (await canListen(s.dbPort)) return s;
  const dbPort = await freePort();
  saveSettings(home, { dbPort });
  return { ...s, dbPort };
}
