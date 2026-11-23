#!/usr/bin/env node
/**
 * Everything for local development in one terminal (`npx pnpm@10.34.9 dev` from the repo root):
 *   PostgreSQL 16 (./.pgdata, kept between runs) → migrations → demo data → API on :3000 → the app on :5173.
 * If `pnpm db:up` is already running, its database is used instead of starting another one. Ctrl+C stops everything.
 * Developer laptops only: fixed demo passwords, no HTTPS.
 */
import { createApp, loadConfig } from '../dist/index.js';
import { freePort, startEmbedded } from '@pahuna/db/embedded';
import { DEMO_PASSWORD, seedDemo } from '@pahuna/db/testing';
import { spawn } from 'node:child_process';
import { generateKeyPairSync, randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { createServer } from 'node:net';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const OWNER_PW = process.env.PAHUNA_DEV_OWNER_PASSWORD ?? 'dev-owner-only', APP_PW = process.env.PAHUNA_DEV_APP_PASSWORD ?? 'dev-app-only';
const urls = port => ({ ownerUrl: `postgres://postgres:${OWNER_PW}@127.0.0.1:${port}/pahuna`, appUrl: `postgres://pahuna_app:${APP_PW}@127.0.0.1:${port}/pahuna` });
const canListen = port => new Promise(ok => { const s = createServer().once('error', () => ok(false)).listen(port, '127.0.0.1', () => s.close(() => ok(true))); });
const answers = async url => { const c = new pg.Client({ connectionString: url, connectionTimeoutMillis: 1500 }); try { await c.connect(); await c.end(); return true; } catch { return false; } };

// 1. Database: reuse a running `pnpm db:up`, else start one. Windows can reserve port 54329 (Hyper-V/WSL ranges), so fall back to a free port.
let port = Number(process.env.PAHUNA_PGPORT ?? 54329), db = null;
if (await answers(urls(port).ownerUrl)) console.log(`Using the database already running on :${port}.`);
else {
  if (!(await canListen(port))) { port = await freePort(); console.log(`Port 54329 is taken or reserved by Windows; the database uses :${port} this time.`); }
  process.stdout.write('Starting PostgreSQL 16 (first run takes a minute)… ');
  db = await startEmbedded({ dir: join(root, process.env.PAHUNA_DEV_DATA_DIR ?? '.pgdata'), port, database: 'pahuna', persistent: true, quiet: true, ownerPassword: OWNER_PW, appPassword: APP_PW });
  console.log('ready.');
}
const { ownerUrl, appUrl } = urls(port);

// 2. Demo hotels (safe to run every time).
const seeded = await seedDemo(ownerUrl);
const newKeys = Object.entries(seeded?.activationKeys ?? {});

// 3. Developer-only keys in ./secrets (git ignores it): the ID master key, and a stand-in for UIDAI's QR signing key so
//    `node apps/api/scripts/sample-aadhaar-qr.mjs` can make a test QR that verifies. Real UIDAI certificates: D-57.
const secrets = join(root, 'secrets'), idKey = join(secrets, 'dev-id.key'), uidaiPub = join(secrets, 'dev-uidai.pub.pem');
if (!existsSync(idKey)) { mkdirSync(secrets, { recursive: true }); writeFileSync(idKey, randomBytes(32).toString('base64')); }
if (!existsSync(uidaiPub)) {
  const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  writeFileSync(join(secrets, 'dev-uidai.key.pem'), privateKey.export({ type: 'pkcs8', format: 'pem' }));
  writeFileSync(uidaiPub, publicKey.export({ type: 'spki', format: 'pem' }));
}

// 4. API on :3000. Invite links point at the app on :5173.
if (!(await canListen(3000))) { console.error('Port 3000 is already in use (another API running?). Stop it and try again.'); await db?.stop(); process.exit(1); }
const api = await createApp(loadConfig({ DATABASE_URL: appUrl, BASE_DOMAINS: 'localhost', COOKIE_SECURE: 'false', APP_ORIGIN_TEMPLATE: 'http://{slug}.localhost:5173',
  ID_KEY_FILE: idKey, AADHAAR_QR_CERT_FILE: uidaiPub,
  // Preview of the offline edition on this PC: the licence key whose .pub a preview build carries (PAHUNA_BUILD_CLOUD_URL).
  ...(process.env.PAHUNA_DEV_LICENCE_KEY_FILE ? { LICENCE_PRIVATE_KEY: readFileSync(process.env.PAHUNA_DEV_LICENCE_KEY_FILE, 'utf8') } : {}) }));
await api.app.listen({ port: 3000, host: '127.0.0.1' });

// 5. The app (Vite), in this same terminal.
const viteBin = join(dirname(createRequire(join(root, 'apps', 'web', 'package.json')).resolve('vite/package.json')), 'bin', 'vite.js');
const vite = spawn(process.execPath, [viteBin, '--clearScreen', 'false'], { cwd: join(root, 'apps', 'web'), stdio: ['ignore', 'ignore', 'inherit'] });

console.log(`
  Pahuna is running. Open one of these (each address is a different demo hotel):

    http://pineridge.localhost:5173       Hotel Pine Ridge (rooms + restaurant)   negi@pineridge.in  or  98370 00001
    http://doondhaba.localhost:5173       Doon Dhaba (restaurant only)            aman@doondhaba.com
    http://gangaview.localhost:5173       Ganga View (offline edition, trial)     ritu.bhatt@gmail.com
    http://himalayannest.localhost:5173   Himalayan Nest (trial over: view-only)  deepak@himalayannest.in
    http://admin.localhost:5173           Pahuna Admin (Cynatech console)         ops@cynatech.in + code: node apps/api/scripts/console-code.mjs

  Password for every demo account: ${DEMO_PASSWORD}     Counter PIN: 1234
  API: http://localhost:3000   Database: ${ownerUrl}
  Ctrl+C stops everything.
`);
// Offline-edition demo hotels get an activation key once, when first seeded (for trying the installer against this cloud).
for (const [slug, key] of newKeys) console.log(`  Activation key for ${slug}: ${key}`);

let stopping = false;
const stop = async () => {
  if (stopping) return; stopping = true;
  vite.kill(); await api.close().catch(() => {}); await db?.stop().catch(() => {});
  process.exitCode = 0;
};
process.on('SIGINT', () => void stop()); process.on('SIGTERM', () => void stop());
vite.on('exit', code => { if (!stopping) { console.error(`The app server stopped (code ${code}).`); void stop(); } });
