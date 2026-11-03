#!/usr/bin/env node
/**
 * pahuna-local: the offline edition's command line. The Windows installer (S4) wraps these as a service and a setup screen.
 *   pahuna-local activate PHN-XXXX-XXXX-XXXX-XXXX     once, needs internet
 *   pahuna-local start                                 every day; no internet needed
 *   pahuna-local backup | status
 *   pahuna-local renew                                 renew the licence now (also automatic whenever online)
 *   pahuna-local restore <file.json.gz>                into a fresh install only
 *   pahuna-local make-keys <private-key-path>          Cynatech only: create the licence signing key pair
 */
import { startEmbedded } from '@pahuna/db/embedded';
import { generateKeyPairSync } from 'node:crypto';
import { existsSync, writeFileSync } from 'node:fs';
import { activate } from './activate.js';
import { backup, newestBackup, restore } from './backup.js';
import { OfflineError } from './errors.js';
import { defaultHome, loadSettings, paths } from './home.js';
import { checkLicence, deviceFingerprint, publicKey } from './licence.js';
import { renew } from './renew.js';
import { startLocalServer } from './server.js';

const [cmd, arg] = process.argv.slice(2);
const home = defaultHome();
const cloudUrl = process.env.PAHUNA_CLOUD_URL ?? 'https://api.cynatech.in';

async function withDb<T>(fn: (ownerUrl: string) => Promise<T>): Promise<T> {
  const s = loadSettings(home), p = paths(home);
  const db = await startEmbedded({ dir: p.db, port: s.dbPort, ownerPassword: s.ownerPassword, appPassword: s.appPassword, database: s.database, persistent: true, quiet: true });
  try { return await fn(db.ownerUrl); } finally { await db.stop(); }
}

try {
  switch (cmd) {
    case 'activate': {
      if (!arg) throw new OfflineError('usage', 'Usage: pahuna-local activate PHN-XXXX-XXXX-XXXX-XXXX');
      const r = await activate({ key: arg, cloudUrl, home, publicKeyPem: publicKey() });
      console.log(`Activated for ${r.property.name}. Licence valid until ${r.licence.expiresAt.slice(0, 10)}.\nNext: pahuna-local start`);
      break;
    }
    case 'start': {
      const s = await startLocalServer({ home, publicKeyPem: publicKey() });
      console.log(`${s.licence.name} is running at ${s.url} (licence: ${s.licenceState.state}). Phones on this Wi-Fi use this PC's IP address. Ctrl+C stops it.`);
      if (s.access.mode === 'read_only' && s.access.reason === 'clock_behind') console.warn("WARNING: this PC's date and time are set in the past. Pahuna is view-only until the clock is corrected.");
      else if (s.access.mode === 'read_only' && s.access.reason === 'clock_ahead') console.warn("WARNING: this PC's date and time are ahead of the real time. Pahuna is view-only until the clock is corrected.");
      else if (s.access.mode === 'read_only') console.warn(`View-only: ${s.access.reason.replace('_', ' ')}.`);
      const stop = async () => { await s.stop(); process.exit(0); };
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
    case 'make-keys': {
      if (!arg) throw new OfflineError('usage', 'Usage: pahuna-local make-keys <where to save the PRIVATE key, outside the repo>');
      const { privateKey, publicKey: pub } = generateKeyPairSync('ed25519');
      writeFileSync(arg, privateKey.export({ type: 'pkcs8', format: 'pem' }), { mode: 0o600, flag: 'wx' }); // never overwrites
      console.log(`Private key saved to ${arg}. Put it ONLY in the cloud server's LICENCE_PRIVATE_KEY.\nEmbed this public key in apps/offline/src/licence.ts:\n${pub.export({ type: 'spki', format: 'pem' })}`);
      break;
    }
    default: console.log('Commands: activate <key> | start | renew | backup | restore <file> | status | make-keys <path>');
  }
} catch (e) {
  console.error(e instanceof OfflineError ? e.message : e);
  process.exit(1);
}
