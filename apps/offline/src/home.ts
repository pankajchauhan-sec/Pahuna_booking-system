/**
 * Where the offline edition keeps everything on the hotel's PC:
 *
 *   C:\ProgramData\Pahuna\            (PAHUNA_HOME overrides; ~/.pahuna on Linux/macOS)
 *     settings.json                   local-only database passwords and ports (created on first run)
 *     licence.json                    signed by Cynatech; renewed on every sync
 *     clock.json                      latest time seen (the clock may not be set back)
 *     db\                             PostgreSQL 16 data
 *     backups\                        nightly backups, newest 14 kept
 *     logs\
 */
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

export function defaultHome(): string {
  if (process.env.PAHUNA_HOME) return process.env.PAHUNA_HOME;
  return process.platform === 'win32' ? join(process.env.ProgramData ?? 'C:\\ProgramData', 'Pahuna') : join(homedir(), '.pahuna');
}

export interface Settings { dbPort: number; appPort: number; ownerPassword: string; appPassword: string; database: string }

export const paths = (home: string) => ({
  home, settings: join(home, 'settings.json'), licence: join(home, 'licence.json'), clock: join(home, 'clock.json'),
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
