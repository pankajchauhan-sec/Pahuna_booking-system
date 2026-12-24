#!/usr/bin/env node
/**
 * pahuna-local: the offline edition's command line. The Windows installer (S4) wraps these as a service and a setup screen.
 *   pahuna-local activate PHN-XXXX-XXXX-XXXX-XXXX     once, needs internet
 *   pahuna-local start                                 every day; no internet needed
 *   pahuna-local backup | status
 *   pahuna-local renew                                 renew the licence now (also automatic whenever online)
 *   pahuna-local restore <file.json.gz>                into a fresh install only
 *   pahuna-local verify                                check the installed program files against Cynatech's signed list
 *   pahuna-local sync                                  send the hotel's changes to the cloud now (also automatic)
 *   pahuna-local backup-copy <folder> | off            also copy every nightly backup to a second disk / USB drive
 *   pahuna-local update <drive or folder>              install an update from a USB drive (signed by Cynatech)
 *   pahuna-local make-keys <private-key-path>          Cynatech only: create a signing key pair (licence or release)
 */
import { startEmbedded } from '@pahuna/db/embedded';
import { generateKeyPairSync } from 'node:crypto';
import { appendFileSync, existsSync, mkdirSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { format } from 'node:util';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkPassword, formatKey, isValidKey, keyBody, ruleMessage } from '@pahuna/domain';
import { activate } from './activate.js';
import { backup, newestBackup, restore } from './backup.js';
import { OfflineError } from './errors.js';
import { defaultHome, loadSettings, paths, saveSettings, withUsableDbPort } from './home.js';
import { checkInstall, isPackaged, RELEASE_PUBLIC_KEY, type InstallCheck } from './integrity.js';
import { checkLicence, deviceFingerprint, publicKey } from './licence.js';
import { renew } from './renew.js';
import { addReport } from './reports.js';
import { startLocalServer } from './server.js';
import { syncNow, syncStatus } from './sync.js';
import { checkUpdate, runInstaller } from './update.js';

const [cmd, arg] = process.argv.slice(2);
const home = defaultHome();

/**
 * Everything `pahuna.exe start` prints also goes to logs\pahuna.log, so "Pahuna did not start" or "it doesn't sync"
 * can be explained. 1.4.2: always, not only without a console (a PC that starts it with a console window logged
 * nothing). Kept to about 1 MB plus one older file.
 */
if (cmd === 'start') {
  const dir = paths(home).logs, file = join(dir, 'pahuna.log');
  try {
    mkdirSync(dir, { recursive: true });
    if (existsSync(file) && statSync(file).size > 1_000_000) renameSync(file, join(dir, 'pahuna.old.log'));
    const tty = !!process.stdout.isTTY, shown = { info: console.log.bind(console), warn: console.warn.bind(console), error: console.error.bind(console) };
    const write = (level: 'info' | 'warn' | 'error') => (...a: unknown[]) => {
      if (tty) shown[level](...a);
      try { appendFileSync(file, `${new Date().toISOString()} ${level} ${format(...a)}\r\n`); } catch { /* a full disk must not stop Pahuna */ }
    };
    console.log = console.info = write('info'); console.warn = write('warn'); console.error = write('error');
    console.log(`Starting Pahuna (${process.execPath})`);
    process.on('uncaughtException', e => { console.error('Stopped by an unexpected error:', e); process.exit(1); });
  } catch { /* no log folder: carry on without a log */ }
}
/** Baked in by scripts/package.mjs when PAHUNA_BUILD_CLOUD_URL is set (e.g. a preview build against a test cloud). */
declare const __PAHUNA_CLOUD_URL__: string | undefined;
const cloudUrl = process.env.PAHUNA_CLOUD_URL ?? (typeof __PAHUNA_CLOUD_URL__ === 'string' && __PAHUNA_CLOUD_URL__ ? __PAHUNA_CLOUD_URL__ : 'https://api.cynatech.in');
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
      // S14: a typo is caught here, before the PC calls the cloud.
      if (!isValidKey(arg)) throw new OfflineError('invalid_key', `"${arg}" is not a Pahuna key. A key looks like PHN-XXXX-XXXX-XXXX-XXXX (16 letters and digits, never 0, O, 1 or I). Check each character again.`);
      if (formatKey(keyBody(arg)) !== arg.trim().toUpperCase()) console.log(`Using the key ${formatKey(keyBody(arg))}.`);
      let r: Awaited<ReturnType<typeof activate>>;
      try { r = await activate({ key: arg, cloudUrl, home, publicKeyPem: publicKey() }); }
      catch (e) {
        // D-78: the owner never opened the cloud invite, so there is no password to copy. Set one for this PC now.
        if (!(e instanceof OfflineError && e.code === 'owner_password_needed')) throw e;
        console.log(e.message);
        const pw = await askNewPassword();
        r = await activate({ key: arg, cloudUrl, home, publicKeyPem: publicKey(), ownerPassword: pw });
        console.log('The owner signs in on this PC with that password. It is this PC’s own; the online copy is separate.');
      }
      console.log(`Activated for ${r.property.name}. Licence valid until ${r.licence.expiresAt.slice(0, 10)}.\nNext: pahuna-local start`);
      break;
    }
    case 'start': {
      const web = await webRoot();
      const s = await startLocalServer({ home, publicKeyPem: publicKey(), ...(web ? { webRoot: web } : {}), appVersion: install?.ok ? install.version : 'dev',
        manifestHash: install?.ok ? install.manifestHash : null, ...(install?.ok ? { releasePublicKey: RELEASE_PUBLIC_KEY } : {}) });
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
      const l = await renew({ home, publicKeyPem: publicKey(), build: { version: install?.ok ? install.version : 'dev', manifestHash: install?.ok ? install.manifestHash : null } });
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
      const chk = checkLicence(paths(home).licence, publicKey(), deviceFingerprint()), last = newestBackup(paths(home).backups), st = loadSettings(home);
      const sync = await withDb(url => syncStatus(url)).catch(() => null);
      console.log({ home, licence: chk.ok ? { property: chk.payload.name, ...chk.state, expiresAt: chk.payload.expiresAt } : chk.reason, lastBackup: last?.at.toISOString() ?? 'never',
        backupCopy: st.backupCopyDir ? { folder: st.backupCopyDir, last: st.backupCopiedAt ?? 'not yet' } : 'off (pahuna-local backup-copy <folder>)',
        sync: sync ? { lastSynced: sync.pushedAt?.toISOString() ?? 'never', waiting: sync.waiting, lastError: sync.lastError } : 'unknown' });
      break;
    }
    case 'sync': {
      const r = await withDb(url => syncNow({ ownerUrl: url, home, fingerprint: deviceFingerprint(), meta: { appVersion: install?.ok ? install.version : 'dev', manifestHash: install?.ok ? install.manifestHash : null,
        backupAt: newestBackup(paths(home).backups)?.at.toISOString() ?? null, backupCopyAt: loadSettings(home).backupCopiedAt ?? null } }));
      console.log(`Synced: ${r.sent} rows in ${r.batches} batch(es). The cloud is up to date.`);
      break;
    }
    case 'backup-copy': {
      if (!arg) throw new OfflineError('usage', 'Usage: pahuna-local backup-copy <folder on another disk or a USB drive> | off');
      if (arg === 'off') { saveSettings(home, { backupCopyDir: undefined }); console.log('Second backup copy turned off.'); break; }
      if (!isFolder(arg)) throw new OfflineError('usage', `${arg} is not a folder this PC can see. Plug in the drive, then give its folder, like E:\PahunaBackup.`);
      saveSettings(home, { backupCopyDir: arg });
      console.log(`Every nightly backup will also be copied to ${arg}, with the key for guest IDs. Keep that drive safe.`);
      break;
    }
    case 'update': {
      if (!arg) throw new OfflineError('usage', 'Usage: pahuna-local update <USB drive or folder, e.g. E:\\>');
      if (!isFolder(arg)) throw new OfflineError('usage', `${arg} is not a drive or folder this PC can see. Plug in the USB drive and try again.`);
      const u = await checkUpdate(arg, RELEASE_PUBLIC_KEY, install?.ok ? install.version : '0.0.0');
      console.log(`Installing Pahuna ${u.version}. Pahuna stops for a minute and starts again by itself; the hotel's data is kept.`);
      runInstaller(u.installer);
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
    default: console.log('Commands: activate <key> | start | renew | sync | backup | backup-copy <folder>|off | restore <file> | status | verify | update <drive> | make-keys <path>');
  }
}

const isFolder = (p: string) => { try { return statSync(p).isDirectory(); } catch { return false; } };

/** Asks twice on the console, without showing what is typed. The same password policy as everywhere (validation.ts). */
async function askNewPassword(): Promise<string> {
  for (let tries = 0; ; tries++) {
    if (tries >= 5) throw new OfflineError('usage', 'No password was set. Run the activation again when you are ready.');
    const a = await askHidden('Owner’s new password for this PC (8+ characters, letters too): ');
    const ok = checkPassword(a);
    if (!ok.ok) { console.log(ruleMessage(ok.code, 'en', ok.params)); continue; }
    const b = await askHidden('Type it again: ');
    if (a !== b) console.log('The two did not match. Try again.');
    else return a;
  }
}
function askHidden(prompt: string): Promise<string> {
  return new Promise(resolve => {
    const stdin = process.stdin;
    process.stdout.write(prompt);
    let text = '';
    const onData = (buf: Buffer) => {
      for (const ch of buf.toString('utf8')) {
        if (ch === '\r' || ch === '\n') {
          stdin.removeListener('data', onData); if (stdin.isTTY) stdin.setRawMode(false); stdin.pause(); process.stdout.write('\n'); resolve(text); return;
        }
        if (ch === '\u0003') process.exit(130);
        if (ch === '\u007f' || ch === '\b') text = text.slice(0, -1); else text += ch;
      }
    };
    if (stdin.isTTY) stdin.setRawMode(true);
    stdin.resume(); stdin.on('data', onData);
  });
}

// exitCode rather than process.exit(): embedded PostgreSQL's exit hooks complain about a forced exit.
main().catch((e: unknown) => {
  // On Windows the database's own last log lines come with the error (packages/db embedded.ts); elsewhere
  // embedded-postgres rejects without a reason when the database won't start (e.g. port or disk trouble).
  console.error(e instanceof OfflineError || e instanceof Error ? e.message
    : 'The local database did not start. Restart the computer; if it happens again, call Cynatech.');
  process.exitCode = 1;
});
