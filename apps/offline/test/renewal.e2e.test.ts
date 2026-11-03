/**
 * Licence renewal and Cynatech alerts, on real PostgreSQL: a cloud API, one genuine hotel PC, and the ways people try
 * to get around the licence (second PC, copied files, faked computer id, edited licence, wrong clock, leaked key).
 */
import { createApp, loadConfig } from '@pahuna/api';
import { acknowledgeAlert, issueKey, listAlerts, revokeKey } from '@pahuna/db';
import { freePort, seedDemo, startTestDatabase, type RunningDb } from '@pahuna/db/testing';
import { generateKey } from '@pahuna/domain';
import { generateKeyPairSync, randomBytes } from 'node:crypto';
import { cpSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { activate, OfflineError, paths, renew, startLocalServer, type LocalServer } from '../src/index.js';

const PW = 'Pahuna@2026', DAY = 86_400_000;
const PC = 'c'.repeat(64), OTHER_PC = 'd'.repeat(64);
const { privateKey, publicKey } = generateKeyPairSync('ed25519');
const PUB = publicKey.export({ type: 'spki', format: 'pem' }).toString();

let cloudDb: RunningDb, cloudUrl: string, closeCloud: () => Promise<void>, keys: Record<string, string>;
let home: string, local: LocalServer | undefined;

beforeAll(async () => {
  cloudDb = await startTestDatabase();
  keys = (await seedDemo(cloudDb.ownerUrl)).activationKeys;
  const port = await freePort();
  const cloud = await createApp(loadConfig({ DATABASE_URL: cloudDb.appUrl, BASE_DOMAINS: 'cynatech.in', COOKIE_SECURE: 'false',
    LICENCE_PRIVATE_KEY: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString() }));
  await cloud.app.listen({ port, host: '127.0.0.1' });
  cloudUrl = `http://127.0.0.1:${port}`; closeCloud = cloud.close;
  home = mkdtempSync(join(tmpdir(), 'pahuna-renew-'));
  await activate({ key: keys.gangaview!, cloudUrl, home, publicKeyPem: PUB, fingerprint: PC, deviceName: 'RECEPTION-PC', dbPort: await freePort() });
}, 240_000);
afterAll(async () => { await local?.stop(); await closeCloud?.(); await cloudDb?.stop(); });

const err = async (p: Promise<unknown>) => { try { await p; } catch (e) { return e as OfflineError; } throw new Error('expected an error'); };
const newAlerts = async (kind: string) => (await listAlerts(cloudDb.ownerUrl)).filter(a => a.kind === kind);
const start = async (o: { now?: Date; fingerprint?: string } = {}) => {
  await local?.stop(); local = undefined;
  local = await startLocalServer({ home, publicKeyPem: PUB, fingerprint: o.fingerprint ?? PC, appPort: await freePort(), host: '127.0.0.1',
    renewOnStart: false, ...(o.now ? { now: () => o.now! } : {}) });
  return local;
};
const site = async () => (await fetch(`${local!.url}/auth/site`)).json() as Promise<any>;
const signInAndWrite = async () => {
  const ok = await fetch(`${local!.url}/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-pahuna': '1' }, body: JSON.stringify({ id: 'ritu.bhatt@gmail.com', password: PW }) });
  const cookie = ok.headers.get('set-cookie')!.split(';')[0]!;
  const w = await fetch(`${local!.url}/staff`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-pahuna': '1', cookie }, body: JSON.stringify({ name: 'Test Person', mobile: `90000${Math.floor(10000 + Math.random() * 89999)}`, role: 'housekeeper' }) });
  return { status: w.status, body: await w.json() as { reason?: string } };
};

describe('alerts for Cynatech at activation', () => {
  it('the hotel app itself cannot read the alerts (Cynatech-only data)', async () => {
    const c = new pg.Client({ connectionString: cloudDb.appUrl }); await c.connect();
    await expect(c.query('SELECT * FROM licence_alert')).rejects.toThrow(/permission denied/);
    await c.end();
  });
  it('the same key tried on a second PC → refused, and Cynatech sees which PC it is active on', async () => {
    const e = await err(activate({ key: keys.gangaview!, cloudUrl, home: mkdtempSync(join(tmpdir(), 'pahuna-x-')), publicKeyPem: PUB, fingerprint: OTHER_PC, deviceName: 'BLACKMARKET-PC' }));
    expect(e.code).toBe('already_active');
    const [a] = await newAlerts('reuse_attempt');
    expect(a).toMatchObject({ property: 'gangaview', detail: { device: 'BLACKMARKET-PC', activeOn: 'RECEPTION-PC' } });
  });
  it('someone guessing keys → alert with no property', async () => {
    const guess = generateKey(n => randomBytes(n)); // passes the typo check, but was never issued
    const e = await err(activate({ key: guess, cloudUrl, home: mkdtempSync(join(tmpdir(), 'pahuna-x-')), publicKeyPem: PUB, fingerprint: OTHER_PC }));
    expect(e.code).toBe('unknown_key');
    expect((await newAlerts('unknown_key'))[0]?.property).toBeNull();
  });
});

describe('renewal', () => {
  it('the genuine PC renews: fresh 60-day licence, tied to the request, with the server’s real time', async () => {
    await start();
    await signInAndWrite(); // some activity in the local database
    const before = JSON.parse(readFileSync(paths(home).licence, 'utf8')).payload;
    expect(await local!.renewNow()).toBe(true);
    const after = JSON.parse(readFileSync(paths(home).licence, 'utf8')).payload;
    expect(Date.parse(after.issuedAt)).toBeGreaterThanOrEqual(Date.parse(before.issuedAt));
    expect(after.nonce).toMatch(/^[A-Za-z0-9_-]{16,}$/);
    expect(after.auditSeq).toBeGreaterThan(0);
    expect(await newAlerts('renewal_rejected')).toHaveLength(0);
  });

  it('a copy of the install with a faked computer id but its own key can’t renew → Cynatech alerted', async () => {
    const copy = mkdtempSync(join(tmpdir(), 'pahuna-copy-'));
    for (const f of ['licence.json', 'settings.json']) cpSync(join(home, f), join(copy, f));
    writeFileSync(paths(copy).deviceKey, generateKeyPairSync('ed25519').privateKey.export({ type: 'pkcs8', format: 'pem' }));
    expect((await err(renew({ home: copy, publicKeyPem: PUB, fingerprint: PC }))).code).toBe('renewal_rejected');
    expect(await newAlerts('renewal_rejected')).toHaveLength(1);
  });

  it('an edited licence is replaced by the genuine one when online, and reported', async () => {
    await local?.stop(); local = undefined;
    const f = paths(home).licence, lic = JSON.parse(readFileSync(f, 'utf8'));
    lic.payload.plan = 'both'; writeFileSync(f, JSON.stringify(lic));
    await start();
    expect(local!.licence.plan).toBe('rooms');
    const [a] = await newAlerts('tamper_reported');
    expect(a).toMatchObject({ property: 'gangaview', detail: { kind: 'licence_tampered' } });
  });
});

describe('wrong PC clock: warned on the sign-in screen, before anyone signs in', () => {
  it('clock set back: the sign-in screen says so, with the earliest correct date; Cynatech hears at the next renewal', async () => {
    await start({ now: new Date(Date.now() - 5 * DAY) });
    const s = await site();
    expect(s.clock).toMatchObject({ state: 'behind' });
    expect(Date.parse(s.clock.notBefore)).toBeGreaterThan(Date.now() - 60_000);
    expect(s.access).toEqual({ mode: 'read_only', reason: 'clock_behind' });
    await local!.renewNow();
    expect((await newAlerts('tamper_reported')).some(a => a.detail.kind === 'clock_behind')).toBe(true);
    expect(await newAlerts('clock_wrong')).toHaveLength(1);
  });

  it('clock ahead (e.g. BIOS reset): once online, the real time is known, the screen says so, and writes wait for the fix', async () => {
    await start({ now: new Date(Date.now() + 20 * DAY) });
    expect((await site()).clock.state).toBe('ok');  // offline, a later date can't be told apart from real time passing
    await local!.renewNow();
    const s = await site();
    expect(s.clock.state).toBe('ahead');
    expect(Math.abs(Date.parse(s.clock.realTime) - Date.now())).toBeLessThan(60_000);
    expect((await signInAndWrite())).toMatchObject({ status: 402, body: { reason: 'clock_ahead' } });
  });

  it('after the fix the hotel works normally again', async () => {
    await start();
    expect((await site()).clock.state).toBe('ok');
    expect((await signInAndWrite()).status).toBe(201);
  });
});

describe('Cynatech controls', () => {
  it('revoking a key (leaked or sold on) turns the PC view-only at its next renewal', async () => {
    expect(await revokeKey(cloudDb.ownerUrl, 'gangaview', 'Test Admin')).toBe(1);
    await start();
    expect(await local!.renewNow()).toBe(true);
    expect(local!.licence.status).toBe('suspended');
    expect(await signInAndWrite()).toMatchObject({ status: 402, body: { reason: 'suspended' } });
    expect((await newAlerts('revoked_key_used'))[0]?.detail).toMatchObject({ during: 'renewal' });
  });

  it('a new key moves the hotel to a new PC; the old key stays dead', async () => {
    const key = await issueKey(cloudDb.ownerUrl, 'gangaview', 'Test Admin');
    const r = await activate({ key, cloudUrl, home: mkdtempSync(join(tmpdir(), 'pahuna-new-')), publicKeyPem: PUB, fingerprint: OTHER_PC, dbPort: await freePort() });
    expect(r.property.slug).toBe('gangaview');
    expect((await err(activate({ key: keys.gangaview!, cloudUrl, home: mkdtempSync(join(tmpdir(), 'pahuna-x-')), publicKeyPem: PUB, fingerprint: PC }))).code).toBe('unknown_key');
  });

  it('alerts can be marked as handled', async () => {
    const open = await listAlerts(cloudDb.ownerUrl);
    expect(open.length).toBeGreaterThan(3);
    expect(await acknowledgeAlert(cloudDb.ownerUrl, open[0]!.id, 'Test Admin')).toBe(true);
    expect((await listAlerts(cloudDb.ownerUrl)).length).toBe(open.length - 1);
    expect((await listAlerts(cloudDb.ownerUrl, { all: true })).find(a => a.id === open[0]!.id)?.seenBy).toBe('Test Admin');
  });
});
