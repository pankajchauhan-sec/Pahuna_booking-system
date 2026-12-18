/**
 * S10 on a real cloud API and a real activated PC (PostgreSQL on both sides):
 *  D-78 the owner who never opened the invite sets the PC's password while activating;
 *  D-77 Cynatech's one-time "PC reset code": used once, expires, bound to the hotel, checked with no internet;
 *  D-36 one licence renewing from two networks in turns, or two copies with their own databases;
 *  D-38 builds Cynatech never released.
 */
import { createApp, loadConfig, resetSecret, shownCode } from '@pahuna/api';
import { listAlerts } from '@pahuna/db';
import { DEMO_PLATFORM, freePort, seedDemo, startTestDatabase, type RunningDb } from '@pahuna/db/testing';
import { canonicalJson, istDay, type RenewalRequest, type UpdateStatus } from '@pahuna/domain';
import { createHmac, createPrivateKey, generateKeyPairSync, randomBytes, sign } from 'node:crypto';
import { createServer, request, type Server } from 'node:http';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { activate, loadSettings, OfflineError, paths, startLocalServer, type LocalServer, type StartOptions } from '../src/index.js';
import { signUpdate, type UpdateFile as SignedUpdate } from '../src/update.js';

const PC = 'f'.repeat(64), PC2 = '9'.repeat(64);
const { privateKey, publicKey } = generateKeyPairSync('ed25519');
const PUB = publicKey.export({ type: 'spki', format: 'pem' }).toString();
const SECRET = resetSecret(privateKey);
const DAY = 86_400_000;

let cloudDb: RunningDb, cloudPort = 0, cloudUrl = '', closeCloud: () => Promise<void>, ids: Record<string, string>, keys: Record<string, string>;
let home = '', home2 = '', local: LocalServer | undefined, consoleCookie = '';

function cloud(method: 'GET' | 'POST', path: string, body?: unknown, headers: Record<string, string> = {}): Promise<{ status: number; body: any; cookie: string }> { // eslint-disable-line @typescript-eslint/no-explicit-any
  return new Promise((ok, bad) => {
    const data = body === undefined ? undefined : JSON.stringify(body);
    const r = request({ host: '127.0.0.1', port: cloudPort, method, path, headers: { host: 'admin.cynatech.in', cookie: consoleCookie, 'x-pahuna': '1', ...(data ? { 'content-type': 'application/json' } : {}), ...headers } }, res => {
      let text = ''; res.setEncoding('utf8'); res.on('data', c => (text += c));
      res.on('end', () => ok({ status: res.statusCode ?? 0, body: text ? JSON.parse(text) : null, cookie: ([] as string[]).concat(res.headers['set-cookie'] ?? []).map(x => x.split(';')[0]!).join('; ') }));
    });
    r.on('error', bad); if (data) r.write(data); r.end();
  });
}
function totp(secret: string): string {
  const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  let bits = ''; for (const ch of secret) bits += B32.indexOf(ch).toString(2).padStart(5, '0');
  const key = Buffer.from(bits.match(/.{8}/g)!.map(b => parseInt(b, 2)));
  const msg = Buffer.alloc(8); msg.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30_000)));
  const h = createHmac('sha1', key).update(msg).digest(), o = h[h.length - 1]! & 0xf;
  return String((h.readUInt32BE(o) & 0x7fffffff) % 1_000_000).padStart(6, '0');
}
const err = async (p: Promise<unknown>) => { try { await p; } catch (e) { return e as OfflineError; } throw new Error('expected an error'); };
const post = async (path: string, body: unknown, cookie = '') => {
  const r = await fetch(`${local!.url}${path}`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-pahuna': '1', ...(cookie ? { cookie } : {}) }, body: JSON.stringify(body) });
  return { status: r.status, body: await r.json() as any, cookie: r.headers.get('set-cookie')?.split(';')[0] ?? '' }; // eslint-disable-line @typescript-eslint/no-explicit-any
};
const login = (password: string) => post('/auth/login', { id: 'ritu.bhatt@gmail.com', password });
const localDb = async <T>(q: string, args: unknown[] = []) => {
  const s = loadSettings(home), c = new pg.Client({ connectionString: `postgres://postgres:${s.ownerPassword}@127.0.0.1:${s.dbPort}/${s.database}` });
  await c.connect(); try { return (await c.query(q, args)).rows as T[]; } finally { await c.end(); }
};
const cloudDbQuery = async <T>(q: string, args: unknown[] = []) => {
  const c = new pg.Client({ connectionString: cloudDb.ownerUrl }); await c.connect();
  try { return (await c.query(q, args)).rows as T[]; } finally { await c.end(); }
};
const startPc = async (now?: Date, extra: Partial<StartOptions> = {}) => {
  await local?.stop(); local = undefined;
  const started = Date.now();
  local = await startLocalServer({ home, publicKeyPem: PUB, fingerprint: PC, appPort: await freePort(), host: '127.0.0.1', renewOnStart: false, syncInBackground: false,
    ...(now ? { now: () => new Date(now.getTime() + (Date.now() - started)) } : {}), appVersion: '1.0.0', manifestHash: 'ab'.repeat(32), ...extra });
  return local;
};

/** A renewal as the PC in `h` would send it, from a chosen public address (the cloud trusts X-Forwarded-For behind its proxy). */
async function renewFrom(h: string, fingerprint: string, ip: string, auditSeq: number | null, build?: RenewalRequest['build']) {
  const s = loadSettings(h);
  const req: RenewalRequest = { v: 1, propertyId: s.propertyId!, fingerprint, deviceName: 'BACK-OFFICE', pcTime: new Date().toISOString(), auditSeq, reports: [],
    nonce: randomBytes(18).toString('base64url'), ...(build ? { build } : {}) };
  const signature = sign(null, Buffer.from(canonicalJson(req)), createPrivateKey(readFileSync(paths(h).deviceKey, 'utf8'))).toString('base64');
  const r = await fetch(`${cloudUrl}/licence/renew`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-forwarded-for': ip }, body: JSON.stringify({ request: req, signature }) });
  expect(r.status).toBe(200);
}
const reuse = async (rule: string) => (await listAlerts(cloudDb.ownerUrl, { all: true })).filter(a => a.kind === 'reuse_attempt' && (a.detail as { rule?: string }).rule === rule);

beforeAll(async () => {
  cloudDb = await startTestDatabase();
  const seeded = await seedDemo(cloudDb.ownerUrl);
  ids = seeded.properties; keys = seeded.activationKeys;
  // Ritu never opened her invite: the cloud has no password for her.
  await cloudDbQuery(`UPDATE app_user SET status = 'invited', password_hash = NULL WHERE email = 'ritu.bhatt@gmail.com'`);
  cloudPort = await freePort();
  const c = await createApp(loadConfig({ DATABASE_URL: cloudDb.appUrl, BASE_DOMAINS: 'cynatech.in', COOKIE_SECURE: 'false',
    LICENCE_PRIVATE_KEY: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString() }));
  await c.app.listen({ port: cloudPort, host: '127.0.0.1' });
  closeCloud = c.close; cloudUrl = `http://127.0.0.1:${cloudPort}`;
  home = mkdtempSync(join(tmpdir(), 'pahuna-golive-')); home2 = mkdtempSync(join(tmpdir(), 'pahuna-golive2-'));
  consoleCookie = (await cloud('POST', '/platform/login', { email: DEMO_PLATFORM.email, password: 'Pahuna@2026', code: totp(DEMO_PLATFORM.totpSecret) })).cookie;
}, 240_000);
afterAll(async () => { await local?.stop(); await closeCloud?.(); await cloudDb?.stop(); });

describe('D-78: the owner sets the PC’s password while activating', () => {
  it('no password to copy: activation asks for one, and refuses a weak one', async () => {
    const opts = { key: keys.gangaview!, cloudUrl, home, publicKeyPem: PUB, fingerprint: PC, deviceName: 'RECEPTION-PC', dbPort: await freePort() };
    expect((await err(activate(opts))).code).toBe('owner_password_needed');
    expect((await err(activate({ ...opts, ownerPassword: 'short' }))).code).toBe('weak_password');
    await activate({ ...opts, ownerPassword: 'Ganga#View2026' });
  });
  it('the owner signs in on the PC with it; the cloud account stays as it was (separate)', async () => {
    await startPc();
    expect((await login('Ganga#View2026')).status).toBe(200);
    expect(await cloudDbQuery(`SELECT status, password_hash IS NULL AS none FROM app_user WHERE email = 'ritu.bhatt@gmail.com'`)).toEqual([{ status: 'invited', none: true }]);
    expect(await localDb(`SELECT count(*)::int AS n FROM audit_event WHERE action = 'owner.password_set_on_pc'`)).toEqual([{ n: 1 }]);
  });
  it('reinstalling on the same PC keeps that password and does not ask again', async () => {
    await local!.stop(); local = undefined;
    await activate({ key: keys.gangaview!, cloudUrl, home, publicKeyPem: PUB, fingerprint: PC });
    await startPc();
    expect((await login('Ganga#View2026')).status).toBe(200);
  });
});

describe('Business details: a change asked for on the PC reaches Cynatech’s Requests', () => {
  // A real-sized uploaded logo (about 40 KB), not only the picture header.
  const logo = () => { const b = Buffer.alloc(40_000); Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(b); b.writeUInt32BE(13, 8); b.write('IHDR', 12, 'latin1'); b.writeUInt32BE(300, 16); b.writeUInt32BE(300, 20); return `data:image/png;base64,${b.toString('base64')}`; };
  it('sent over the internet, signed with the PC’s key, with the uploaded logo; it lands in the console’s inbox', async () => {
    await startPc();
    const cookie = (await login('Ganga#View2026')).cookie;
    const r = await post('/admin/identity/requests', { changes: { city: 'Rishikesh', logoUrl: logo() }, note: 'Our new logo' }, cookie);
    expect(r.status).toBe(201);
    expect(r.body.cloud).toBe(true);
    expect(await cloudDbQuery(`SELECT property_id::text AS p, changes->>'city' AS city, changes->>'logoUrl' = $2 AS logo, note, status FROM identity_request WHERE id = $1`, [r.body.id, logo()]))
      .toEqual([{ p: ids.gangaview, city: 'Rishikesh', logo: true, note: 'Our new logo', status: 'open' }]);
    expect(await localDb(`SELECT count(*)::int AS n FROM audit_event WHERE action = 'identity.change_requested'`)).toEqual([{ n: 1 }]);
  });
  it('a request not signed by this PC’s key, or a day old, is refused', async () => {
    const s = loadSettings(home);
    const req = { v: 1, propertyId: s.propertyId!, fingerprint: PC, nonce: randomBytes(18).toString('base64url'), at: new Date().toISOString(), by: 'Someone', changes: { city: 'Fake' } };
    const send = (body: object, key = createPrivateKey(readFileSync(paths(home).deviceKey, 'utf8'))) => fetch(`${cloudUrl}/licence/request`, { method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ request: body, signature: sign(null, Buffer.from(canonicalJson(body)), key).toString('base64') }) });
    expect((await send(req, generateKeyPairSync('ed25519').privateKey)).status).toBe(403);
    expect((await send({ ...req, at: new Date(Date.now() - 2 * DAY).toISOString() })).status).toBe(422);
    expect(await cloudDbQuery(`SELECT count(*)::int AS n FROM identity_request WHERE changes->>'city' = 'Fake'`)).toEqual([{ n: 0 }]);
    // The same request sent twice (a retry) is kept once.
    const a = await (await send(req)).json() as { id: number }, b = await (await send(req)).json() as { id: number };
    expect(a.id).toBe(b.id);
  });
  it('no internet: the PC says so, and the screen offers WhatsApp instead', async () => {
    await local?.stop(); local = undefined;
    local = await startLocalServer({ home, publicKeyPem: PUB, fingerprint: PC, appPort: await freePort(), host: '127.0.0.1', renewOnStart: false, syncInBackground: false,
      cloudUrl: `http://127.0.0.1:${await freePort()}` });
    const cookie = (await login('Ganga#View2026')).cookie;
    const r = await post('/admin/identity/requests', { changes: { city: 'Haridwar' } }, cookie);
    expect(r.status).toBe(503);
    expect(r.body.code).toBe('no_internet');
    await startPc();
  });
});

describe('1.3.0: online update — offered in the console, downloaded by the PC, installed only on the owner’s click', () => {
  const rel = generateKeyPairSync('ed25519'), REL_PUB = rel.publicKey.export({ type: 'spki', format: 'pem' }).toString();
  const REL_PRIV = rel.privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
  const good = randomBytes(300_000), bad = Buffer.from(good); bad.writeUInt8(bad.readUInt8(1234) ^ 0xff, 1234);
  let serve = good, hits = 0, dl: Server, dlBase = '', file: SignedUpdate, releaseId = 0;
  const launched: string[] = [];
  const pcOpts = { releasePublicKey: REL_PUB, updateLaunch: (installer: string) => { launched.push(installer); },
    updateFetch: ((url: string, init?: RequestInit) => fetch(url.replace('https://downloads.example/', dlBase), init)) as typeof fetch };
  const status = async (cookie: string) => (await (await fetch(`${local!.url}/auth/update-status`, { headers: { cookie } })).json() as { update: UpdateStatus | null }).update;

  beforeAll(async () => {
    const dir = mkdtempSync(join(tmpdir(), 'pahuna-build-')), exe = join(dir, 'Pahuna-Setup-1.3.0.exe');
    writeFileSync(exe, good);
    file = await signUpdate(exe, '1.3.0', REL_PRIV);
    dl = createServer((req, res) => { hits++; res.writeHead(200, { 'content-type': 'application/octet-stream', 'content-length': serve.length }); res.end(serve); });
    await new Promise<void>(ok => dl.listen(0, '127.0.0.1', ok));
    dlBase = `http://127.0.0.1:${(dl.address() as { port: number }).port}/`;
  });
  afterAll(() => { dl?.close(); });

  it('the console checks the update file against the release, then offers it', async () => {
    releaseId = (await cloud('POST', '/platform/releases', { version: '1.3.0', hash: 'cd'.repeat(32), releasedOn: istDay(new Date().toISOString()), notes: 'online update test' })).body.id;
    const offer = { file, url: 'https://downloads.example/Pahuna-Setup-1.3.0.exe', whatsNew: 'Faster bills.', whatsNewHi: 'तेज़ बिल।' };
    expect((await cloud('POST', `/platform/releases/${releaseId}/offer`, { ...offer, url: 'http://downloads.example/x.exe' })).status).toBe(422);
    const other = await signUpdate(join(tmpdir(), 'x'), '1.2.9', REL_PRIV).catch(() => null);
    expect(other).toBeNull(); // no such file: signing needs the real installer
    const wrong = await cloud('POST', `/platform/releases/${releaseId}/offer`, { ...offer, file: { ...file, payload: { ...file.payload, version: '1.2.9' } } });
    expect([wrong.status, wrong.body.code]).toEqual([422, 'bad_update_file']);
    expect((await cloud('POST', `/platform/releases/${releaseId}/offer`, offer)).status).toBe(200);
    const listed = (await cloud('GET', '/platform/releases')).body.releases.find((r: { id: number }) => r.id === releaseId);
    expect(listed.offer).toMatchObject({ url: offer.url, whatsNew: 'Faster bills.', size: good.length });
  });

  it('the next sync brings it; the PC downloads and checks it, and the owner sees Update now (nothing installs by itself)', async () => {
    await startPc(undefined, pcOpts);
    const cookie = (await login('Ganga#View2026')).cookie;
    expect((await status(cookie))?.state).toBe('none');
    await local!.syncNow();
    await local!.updater.check();
    expect(await status(cookie)).toMatchObject({ state: 'ready', installed: '1.0.0', version: '1.3.0', whatsNew: 'Faster bills.', whatsNewHi: 'तेज़ बिल।' });
    expect(readFileSync(join(home, 'updates', 'Pahuna-Setup-1.3.0.exe')).equals(good)).toBe(true);
    expect(launched).toEqual([]);
    await local!.updater.check(); // already downloaded: not fetched again
    expect(hits).toBe(1);
  });

  it('Update now: a backup first, then the installer starts outside Pahuna; it is in the hotel’s audit log', async () => {
    const cookie = (await login('Ganga#View2026')).cookie;
    const before = readdirSync(join(home, 'backups')).length;
    const r = await post('/admin/update/install', {}, cookie);
    expect([r.status, r.body.version]).toEqual([202, '1.3.0']);
    expect(launched).toEqual([join(home, 'updates', 'Pahuna-Setup-1.3.0.exe')]);
    expect(readdirSync(join(home, 'backups')).length).toBe(before + 1);
    expect((await status(cookie))?.state).toBe('installing');
    expect(await localDb(`SELECT count(*)::int AS n FROM audit_event WHERE action = 'system.update_started'`)).toEqual([{ n: 1 }]);
  });

  it('Pahuna comes back on 1.3.0: the update is done and its installer cleaned up', async () => {
    await local!.stop(); local = undefined;
    local = await startLocalServer({ home, publicKeyPem: PUB, fingerprint: PC, appPort: await freePort(), host: '127.0.0.1', renewOnStart: false, syncInBackground: false,
      appVersion: '1.3.0', manifestHash: 'cd'.repeat(32), ...pcOpts });
    const cookie = (await login('Ganga#View2026')).cookie;
    await local.updater.check();
    expect((await status(cookie))?.state).toBe('none');
    expect(existsSync(join(home, 'updates', 'Pahuna-Setup-1.3.0.exe'))).toBe(false);
    expect(existsSync(join(home, 'updates', 'installing.json'))).toBe(false);
  });

  it('an install that did not finish: the owner is told, still on the old version, and can try again', async () => {
    writeFileSync(join(home, 'updates', 'installing.json'), JSON.stringify({ version: '1.3.0', from: '1.0.0', at: new Date().toISOString(), by: 'Ritu' }));
    await startPc(undefined, pcOpts);
    const cookie = (await login('Ganga#View2026')).cookie;
    expect(await status(cookie)).toMatchObject({ state: 'failed', installed: '1.0.0', version: '1.3.0' });
    expect((await status(cookie))?.error).toMatch(/did not finish/);
    await local!.updater.check(); // downloads it again (the clean-up only removes older installers; this one was removed above)
    expect(await status(cookie)).toMatchObject({ state: 'failed', version: '1.3.0' });
  });

  it('a download that does not match Cynatech’s signed file is thrown away', async () => {
    rmSync(join(home, 'updates'), { recursive: true, force: true });
    serve = bad;
    await startPc(undefined, pcOpts);
    const cookie = (await login('Ganga#View2026')).cookie;
    await local!.updater.check();
    const s = await status(cookie);
    expect(s?.state).toBe('failed');
    expect(s?.error).toMatch(/did not match/);
    expect(readdirSync(join(home, 'updates'))).toEqual([]);
    expect((await post('/admin/update/install', {}, cookie)).status).toBe(409);
    await local!.updater.check(); // the click started a fresh download (of the bad file again): let it finish
    serve = good;
  });

  it('an offer not signed with Cynatech’s release key is ignored', async () => {
    const fake = { ...file, signature: sign(null, Buffer.from(canonicalJson(file.payload)), generateKeyPairSync('ed25519').privateKey).toString('base64') };
    writeFileSync(paths(home).updateOffer, JSON.stringify({ file: fake, url: 'https://downloads.example/Pahuna-Setup-1.3.0.exe', whatsNew: '', whatsNewHi: '' }));
    const n = hits;
    await local!.updater.check();
    expect((await status((await login('Ganga#View2026')).cookie))?.state).toBe('none');
    expect(hits).toBe(n);
  });

  it('Cynatech stops offering it: the next sync takes the offer away', async () => {
    expect((await cloud('POST', `/platform/releases/${releaseId}/withdraw`)).status).toBe(200);
    await local!.syncNow();
    expect(existsSync(paths(home).updateOffer)).toBe(false);
    await local!.updater.check();
    expect((await status((await login('Ganga#View2026')).cookie))?.state).toBe('none');
    await startPc(); // back to the PC as the later tests expect it
  });
});

describe('D-77: PC reset code', () => {
  let first = '';
  it('the console makes a short code once (online hotels get a link instead); the logs never hold the code', async () => {
    expect((await cloud('POST', `/platform/clients/${ids.pineridge}/pc-reset-code`)).body.code).toBe('not_offline');
    const r = await cloud('POST', `/platform/clients/${ids.gangaview}/pc-reset-code`);
    expect(r.status).toBe(200);
    expect(r.body.code).toMatch(/^[A-HJ-NP-Z2-9]{5}-[A-HJ-NP-Z2-9]{5}$/);
    expect(Date.parse(r.body.validUntil) - Date.now()).toBeGreaterThan(23.9 * 3_600_000);
    first = r.body.code;
    const logs = await cloudDbQuery<{ t: string }>(`SELECT (SELECT string_agg(data::text, ' ') FROM console_audit WHERE action = 'pc_reset_code') || (SELECT string_agg(data::text, ' ') FROM audit_event WHERE action = 'owner.pc_reset_code') AS t`);
    expect(logs[0]!.t).toMatch(/"slot": 0/);
    expect(logs[0]!.t).not.toContain(first.replace('-', ''));
  });
  it('the PC offers "Forgot password?" and takes the code with no internet; the owner is signed in', async () => {
    expect(await (await fetch(`${local!.url}/auth/site`)).json()).toMatchObject({ pcReset: true });
    const r = await post('/auth/pc-reset', { code: first.toLowerCase().replace('-', ' '), password: 'River#Side2027' });
    expect(r.status).toBe(200); expect(r.body.user.role).toBe('owner');
    expect((await login('Ganga#View2026')).status).toBe(401);
    expect((await login('River#Side2027')).status).toBe(200);
    const audit = await localDb<{ data: { day: string; slot: number } }>(`SELECT data FROM audit_event WHERE action = 'auth.pc_reset_used'`);
    expect(audit).toEqual([{ data: { day: istDay(new Date().toISOString()), slot: 0 } }]);
  });
  it('a used code, a made-up code and another hotel’s code are refused', async () => {
    expect((await post('/auth/pc-reset', { code: first, password: 'Again#2027x' })).body.code).toBe('code_used');
    expect((await post('/auth/pc-reset', { code: 'ABCDE-FGHJK', password: 'Again#2027x' })).body.code).toBe('wrong_code');
    const other = shownCode(SECRET, ids.himalayannest!, istDay(new Date().toISOString())!, 1);
    expect((await post('/auth/pc-reset', { code: other, password: 'Again#2027x' })).body.code).toBe('wrong_code');
  });
  it('a code expires: a PC three days later says so', async () => {
    const r = await cloud('POST', `/platform/clients/${ids.gangaview}/pc-reset-code`);
    expect(r.status).toBe(200);
    await startPc(new Date(Date.now() + 3 * DAY));
    expect((await post('/auth/pc-reset', { code: r.body.code, password: 'Later#Date2027' })).body.code).toBe('code_expired');
    await startPc();
  });
  it('two codes a day at most', async () => {
    expect((await cloud('POST', `/platform/clients/${ids.gangaview}/pc-reset-code`)).body.code).toBe('no_slot');
  });
  it('five wrong codes lock it for 15 minutes', async () => {
    for (let i = 0; i < 5; i++) await post('/auth/pc-reset', { code: `ABCD${i}-FGHJK`.replace(/[01]/g, 'Q'), password: 'Again#2027x' });
    const r = await post('/auth/pc-reset', { code: 'ABCDE-FGHJK', password: 'Again#2027x' });
    expect(r.status).toBe(429); expect(r.body.code).toBe('locked');
  });
});

describe('D-36: one licence on two PCs', () => {
  it('two networks in turns, twice each, raise one alert; one switch to a hotspot and back does not', async () => {
    await activate({ key: keys.himalayannest!, cloudUrl, home: home2, publicKeyPem: PUB, fingerprint: PC2, deviceName: 'BACK-OFFICE', dbPort: await freePort() });
    await renewFrom(home2, PC2, '103.21.58.10', 10);   // hotel broadband
    await renewFrom(home2, PC2, '106.77.4.20', 11);    // phone hotspot
    await renewFrom(home2, PC2, '103.21.58.11', 12);   // back on broadband
    expect(await reuse('networks')).toEqual([]);
    await renewFrom(home2, PC2, '106.77.4.21', 13);    // and the hotspot again: A B A B
    const a = await reuse('networks');
    expect(a).toHaveLength(1);
    expect(a[0]!.detail).toMatchObject({ networks: expect.arrayContaining(['103.21.58.0/24', '106.77.4.0/24']), switches: 3 });
    await renewFrom(home2, PC2, '103.21.58.12', 14);
    expect(await reuse('networks')).toHaveLength(1); // once a day
  });
  it('two copies with their own databases: a counter going back on another network', async () => {
    await renewFrom(home2, PC2, '2401:4900:1c5a::5', 900);
    await renewFrom(home2, PC2, '49.36.10.4', 200);
    const a = await reuse('sessions');
    expect(a).toHaveLength(1);
    expect(a[0]!.detail).toMatchObject({ seq: 200, seenHigher: 900 });
  });
  it('the client page in the console lists them', async () => {
    const d = (await cloud('GET', `/platform/clients/${ids.himalayannest}`)).body;
    expect(d.alerts.filter((x: { kind: string }) => x.kind === 'reuse_attempt').length).toBeGreaterThanOrEqual(2);
  });
});

describe('D-38: builds Cynatech never released', () => {
  const known = 'ff'.repeat(32), unknown = 'ee'.repeat(32);
  const unknownAlerts = async (id: string) => (await listAlerts(cloudDb.ownerUrl, { all: true })).filter(a => a.kind === 'unknown_build' && a.property === (id === ids.gangaview ? 'gangaview' : 'himalayannest'));
  it('renewal: an unlisted hash alerts once; a listed one does not; development runs are quiet', async () => {
    expect((await cloud('POST', '/platform/releases', { version: '1.0.0', hash: known, releasedOn: '2026-11-12', notes: 'Pilot build' })).status).toBe(201);
    await renewFrom(home2, PC2, '103.21.58.10', 20, { version: '1.0.0', manifestHash: known });
    await renewFrom(home2, PC2, '103.21.58.10', 21, { version: 'dev', manifestHash: null });
    expect(await unknownAlerts(ids.himalayannest!)).toEqual([]);
    await renewFrom(home2, PC2, '103.21.58.10', 22, { version: '1.0.0', manifestHash: unknown });
    await renewFrom(home2, PC2, '103.21.58.10', 23, { version: '1.0.0', manifestHash: unknown });
    expect((await unknownAlerts(ids.himalayannest!)).map(a => a.detail)).toEqual([expect.objectContaining({ hash: unknown, version: '1.0.0' })]);
  });
  it('sync: the PC sends its build with every sync, and the console shows it', async () => {
    await local!.syncNow();
    expect((await unknownAlerts(ids.gangaview!)).map(a => a.detail)).toEqual([expect.objectContaining({ hash: 'ab'.repeat(32) })]);
    const releases = (await cloud('GET', '/platform/releases')).body.releases;
    expect(releases.find((r: { version: string }) => r.version === '1.0.0')).toMatchObject({ version: '1.0.0', hash: known });
  });
});
