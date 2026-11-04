#!/usr/bin/env node
/**
 * pahuna-local: the offline edition's command line. The Windows installer (S4) wraps these as a service and a setup screen.
 *   pahuna-local activate PHN-XXXX-XXXX-XXXX-XXXX     once, needs internet
 *   pahuna-local start                                 every day; no internet needed
 *   pahuna-local backup | status
 *   pahuna-local renew                                 renew the licence now (also automatic whenever online)
 *   pahuna-local restore <file.json.gz>                into a fresh install only
 *   pahuna-local verify                                check the installed program files against Cynatech's signed list
 *   pahuna-local make-keys <private-key-path>          Cynatech only: create a signing key pair (licence or release)
 */
import { startEmbedded } from '@pahuna/db/embedded';
import { generateKeyPairSync } from 'node:crypto';
import { existsSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { activate } from './activate.js';
import { backup, newestBackup, restore } from './backup.js';
import { OfflineError } from './errors.js';
import { defaultHome, loadSettings, paths, withUsableDbPort } from './home.js';
import { checkInstall, isPackaged, RELEASE_PUBLIC_KEY, type InstallCheck } from './integrity.js';
import { checkLicence, deviceFingerprint, publicKey } from './licence.js';
import { renew } from './renew.js';
import { addReport } from './reports.js';
import { startLocalServer } from './server.js';

const [cmd, arg] = process.argv.slice(2);
const home = defaultHome();
const cloudUrl = process.env.PAHUNA_CLOUD_URL ?? 'https://api.cynatech.in';
/** The app's screens: beside pahuna.exe when packaged, otherwise the apps/web build in this repo. */
async function webRoot(): Promise<string | undefined> {
  const dir = (await isPackaged()) ? join(dirname(process.execPath), 'web') : fileURLToPath(new URL('../../web/dist/', import.meta.url));
  return existsSync(join(dir, 'index.html')) ? dir : undefined;
}

async function withDb<T>(fn: (ownerUrl: string) => Promise<T>): Promise<T> {
  const s = await withUsableDbPort(home, loadSettings(home)), p = paths(home);
  const db = await startEmbedded({ dir: p.db, port: s.dbPort, ownerPassword: s.ownerPassword, appPassword: s.appPassword, database: s.database, persistent: true, quiet: true });
  try { return await fn(db.ownerUrl); } finally { await db.stop(); }
}

/**
 * pahuna.exe checks its own files before doing anything. A changed copy refuses to run, and Cynatech hears about it
 * (straight away if the PC is online, otherwise with the next renewal).
 */
async function selfCheck(): Promise<InstallCheck | null> {
  if (!(await isPackaged())) return null;
  const r = await checkInstall(dirname(process.execPath), RELEASE_PUBLIC_KEY);
  if (r.ok || cmd === 'verify') return r;
  if (existsSync(paths(home).licence)) {
    addReport(home, 'app_modified');
    await renew({ home, publicKeyPem: publicKey() }).catch(() => {});
  }
  throw new OfflineError('app_modified', `Pahuna's program files were changed or damaged (${r.reason}${r.file ? `: ${r.file}` : ''}). `
    + 'Reinstall Pahuna from the link Cynatech sent you; your data is kept. If this keeps happening, call Cynatech.');
}

async function main(): Promise<void> {
  const install = await selfCheck();
  switch (cmd) {
    case 'activate': {
      if (!arg) throw new OfflineError('usage', 'Usage: pahuna-local activate PHN-XXXX-XXXX-XXXX-XXXX');
      const r = await activate({ key: arg, cloudUrl, home, publicKeyPem: publicKey() });
      console.log(`Activated for ${r.property.name}. Licence valid until ${r.licence.expiresAt.slice(0, 10)}.\nNext: pahuna-local start`);
      break;
    }
    case 'start': {
      const web = await webRoot();
      const s = await startLocalServer({ home, publicKeyPem: publicKey(), ...(web ? { webRoot: web } : {}) });
      console.log(`${s.licence.name} is running at ${s.url} (licence: ${s.licenceState.state}). Phones on this Wi-Fi use this PC's IP address. Ctrl+C stops it.`);
      if (s.access.mode === 'read_only' && s.access.reason === 'clock_behind') console.warn("WARNING: this PC's date and time are set in the past. Pahuna is view-only until the clock is corrected.");
      else if (s.access.mode === 'read_only' && s.access.reason === 'clock_ahead') console.warn("WARNING: this PC's date and time are ahead of the real time. Pahuna is view-only until the clock is corrected.");
      else if (s.access.mode === 'read_only') console.warn(`View-only: ${s.access.reason.replace('_', ' ')}.`);
      // Everything is closed after stop(), so the process ends by itself; the timer only covers a stuck connection.
      const stop = async () => { await s.stop(); setTimeout(() => process.exit(0), 3000).unref(); };
      process.on('SIGINT', stop); process.on('SIGTERM', stop);
      break;
    }
    case 'renew': {
      const l = await renew({ home, publicKeyPem: publicKey() });
      console.log(`Licence renewed until ${l.payload.expiresAt.slice(0, 10)} (${l.payload.status}).`);
      break;
    }
    case 'backup': console.log('Saved', await withDb(url => backup(url, paths(home).backups))); break;
    case 'restore': {
      if (!arg || !existsSync(arg)) throw new OfflineError('usage', 'Usage: pahuna-local restore <backup file>');
      console.table(await withDb(url => restore(arg, url)));
      break;
    }
    case 'status': {
      const chk = checkLicence(paths(home).licence, publicKey(), deviceFingerprint()), last = newestBackup(paths(home).backups);
      console.log({ home, licence: chk.ok ? { property: chk.payload.name, ...chk.state, expiresAt: chk.payload.expiresAt } : chk.reason, lastBackup: last?.at.toISOString() ?? 'never' });
      break;
    }
    case 'verify': {
      if (!install) { console.log('Not a packaged build (running under node): nothing to verify.'); break; }
      if (!install.ok) throw new OfflineError('app_modified', `Program files do NOT match Cynatech's signed list: ${install.reason}${install.file ? ` (${install.file})` : ''}.`);
      console.log(`Program files OK: Pahuna ${install.version}, ${install.files} files match Cynatech's signed list.`);
      break;
    }
    case 'make-keys': {
      if (!arg) throw new OfflineError('usage', 'Usage: pahuna-local make-keys <where to save the PRIVATE key, outside the repo>');
      const { privateKey, publicKey: pub } = generateKeyPairSync('ed25519');
      writeFileSync(arg, privateKey.export({ type: 'pkcs8', format: 'pem' }), { mode: 0o600, flag: 'wx' }); // never overwrites
      writeFileSync(`${arg}.pub`, pub.export({ type: 'spki', format: 'pem' }), { flag: 'wx' });
      console.log(`Private key saved to ${arg}, public key to ${arg}.pub. Cynatech needs two pairs, kept apart:\n`
        + '  licence key: ONLY on the cloud server (LICENCE_PRIVATE_KEY). Packaging bakes in its .pub (PAHUNA_LICENCE_PUBLIC_KEY_FILE).\n'
        + '  release key: ONLY on the build PC. Packaging signs the list of program files with it (PAHUNA_RELEASE_KEY_FILE).');
      break;
    }
    default: console.log('Commands: activate <key> | start | renew | backup | restore <file> | status | verify | make-keys <path>');
  }
}

// exitCode rather than process.exit(): embedded PostgreSQL's exit hooks complain about a forced exit.
main().catch((e: unknown) => {
  // embedded-postgres rejects without a reason when the database won't start (e.g. port or disk trouble).
  console.error(e instanceof OfflineError ? e.message : e ?? 'The local database did not start. Restart the computer; if it happens again, call Cynatech.');
  process.exitCode = 1;
});
