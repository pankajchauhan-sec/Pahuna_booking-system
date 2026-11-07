/**
 * The whole offline story on real PostgreSQL: a cloud API signs licences; a "hotel PC" (temp folder) activates with a key,
 * then runs on its own; the owner signs in with the registered email; backups restore with the audit chain intact.
 */
import { createApp, loadConfig } from '@pahuna/api';
import { freePort, seedDemo, startTestDatabase, type RunningDb } from '@pahuna/db/testing';
import { generateKeyPairSync } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { activate, backup, OfflineError, paths, restore, startLocalServer, type LocalServer } from '../src/index.js';

const PW = 'Pahuna@2026';
const PC = 'a'.repeat(64), OTHER_PC = 'b'.repeat(64);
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
  home = mkdtempSync(join(tmpdir(), 'pahuna-pc-'));
}, 240_000);
afterAll(async () => { await local?.stop(); await closeCloud?.(); await cloudDb?.stop(); });

const err = async (p: Promise<unknown>) => { try { await p; } catch (e) { return e as OfflineError; } throw new Error('expected an error'); };

describe('activation (needs internet once)', () => {
  it('catches a typo before calling the cloud', async () => {
    const e = await err(activate({ key: 'PHN-AAAA-AAAA-AAAA-AAAB', cloudUrl, home, publicKeyPem: PUB, fingerprint: PC }));
    expect(e.code).toBe('invalid_key');
  });
  it('explains when there is no internet', async () => {
    const e = await err(activate({ key: keys.gangaview!, cloudUrl: 'http://127.0.0.1:1', home, publicKeyPem: PUB, fingerprint: PC }));
    expect(e.code).toBe('no_internet');
  });
  it('refuses a reply signed by someone else', async () => {
    const fake = generateKeyPairSync('ed25519').publicKey.export({ type: 'spki', format: 'pem' }).toString();
    const e = await err(activate({ key: keys.gangaview!, cloudUrl, home: mkdtempSync(join(tmpdir(), 'pahuna-x-')), publicKeyPem: fake, fingerprint: PC }));
    expect(e.code).toBe('bad_signature');
  });
  it('activates: local database created with the property and owner login, licence saved', async () => {
    const r = await activate({ key: keys.gangaview!, cloudUrl, home, publicKeyPem: PUB, fingerprint: PC, deviceName: 'RECEPTION-PC', dbPort: await freePort() });
    expect(r.property.name).toBe('Ganga View Homestay');
    expect(Date.parse(r.licence.expiresAt) - Date.now()).toBeGreaterThan(59 * 86_400_000);
    expect(JSON.parse(readFileSync(paths(home).licence, 'utf8')).payload.slug).toBe('gangaview');
  });
  it('one key, one computer: a second PC is refused; the same PC can reinstall', async () => {
    const e = await err(activate({ key: keys.gangaview!, cloudUrl, home: mkdtempSync(join(tmpdir(), 'pahuna-y-')), publicKeyPem: PUB, fingerprint: OTHER_PC }));
    expect(e.code).toBe('already_active'); expect(e.message).toMatch(/RECEPTION-PC/);
    await activate({ key: keys.gangaview!, cloudUrl, home, publicKeyPem: PUB, fingerprint: PC });
  });
  it('an online (cloud) property has no activation key to use', async () => {
    expect(keys.pineridge).toBeUndefined();
  });
});

describe('running offline', () => {
  it('refuses to start on another computer', async () => {
    expect((await err(startLocalServer({ home, publicKeyPem: PUB, fingerprint: OTHER_PC, cloudUrl: 'http://127.0.0.1:1' }))).code).toBe('licence_other_device');
  });

  it('starts the same API for this one property; owner signs in with mobile or email', async () => {
    local = await startLocalServer({ home, publicKeyPem: PUB, fingerprint: PC, appPort: await freePort(), host: '127.0.0.1', renewOnStart: false });
    expect(local.licenceState.state).toBe('valid');
    const site = await (await fetch(`${local.url}/auth/site`)).json();
    expect(site).toMatchObject({ name: 'Ganga View Homestay', mode: 'local', signIn: ['mobile', 'email'] });
    const post = (body: object, cookie?: string) => fetch(`${local!.url}/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-pahuna': '1', ...(cookie ? { cookie } : {}) }, body: JSON.stringify(body) });
    expect((await post({ id: '94120 55550', password: PW })).status).toBe(200);
    const ok = await post({ id: 'ritu.bhatt@gmail.com', password: PW });
    expect(ok.status).toBe(200);
    const cookie = ok.headers.get('set-cookie')!.split(';')[0]!;
    const add = await fetch(`${local.url}/staff`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-pahuna': '1', cookie }, body: JSON.stringify({ name: 'Mohan Negi', mobile: '9000022222', role: 'housekeeper' }) });
    expect(add.status).toBe(201);
  });

  it('backs up automatically on first start, and restores into a fresh PC with the audit chain intact', async () => {
    const s = JSON.parse(readFileSync(paths(home).settings, 'utf8'));
    const ownerUrl = `postgres://postgres:${encodeURIComponent(s.ownerPassword)}@127.0.0.1:${s.dbPort}/${s.database}`;
    const file = await backup(ownerUrl, paths(home).backups);
    const fresh = await startTestDatabase();
    try {
      const counts = await restore(file, fresh.ownerUrl);
      expect(counts.property).toBe(1); expect(counts.app_user).toBe(2); expect(counts.audit_event).toBeGreaterThan(0);
      const c = new pg.Client({ connectionString: fresh.ownerUrl }); await c.connect();
      const pid = (await c.query('SELECT id FROM property')).rows[0].id;
      expect((await c.query('SELECT verify_audit_chain($1) AS bad', [pid])).rows[0].bad).toBeNull();
      await c.query(`INSERT INTO audit_event (property_id, actor_label, action) VALUES ($1, 'test', 'after.restore')`, [pid]); // ids continue
      expect((await c.query('SELECT verify_audit_chain($1) AS bad', [pid])).rows[0].bad).toBeNull();
      await c.end();
      expect((await err(restore(file, fresh.ownerUrl))).message).toMatch(/not empty/);
    } finally { await fresh.stop(); }
  });

  // Someone with the database password from settings.json, or control of the Windows clock, tries to stretch the trial.
  const DAY = 86_400_000;
  const ownerUrl = () => { const s = JSON.parse(readFileSync(paths(home).settings, 'utf8')); return `postgres://postgres:${encodeURIComponent(s.ownerPassword)}@127.0.0.1:${s.dbPort}/${s.database}`; };
  const restart = async (now: Date) => {
    await local?.stop();
    local = await startLocalServer({ home, publicKeyPem: PUB, fingerprint: PC, appPort: await freePort(), host: '127.0.0.1', now: () => now, renewOnStart: false });
    const ok = await fetch(`${local.url}/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-pahuna': '1' }, body: JSON.stringify({ id: 'ritu.bhatt@gmail.com', password: PW }) });
    const cookie = ok.headers.get('set-cookie')!.split(';')[0]!;
    const me: any = await (await fetch(`${local.url}/auth/me`, { headers: { cookie } })).json();
    const write = await fetch(`${local.url}/staff`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-pahuna': '1', cookie }, body: JSON.stringify({ name: 'Test Person', mobile: '9000033333', role: 'housekeeper' }) });
    return { me, write: { status: write.status, body: await write.json() as { reason: string; message: string } } };
  };

  it('editing plan and trial in the local database changes nothing: the signed licence decides', async () => {
    const c = new pg.Client({ connectionString: ownerUrl() }); await c.connect(); // the server (and its database) is still running
    await c.query(`UPDATE property SET plan = 'both', status = 'active', trial_ends_at = '2099-01-01', valid_until = '2099-01-01'`);
    await c.end();
    const trialOver = new Date(Date.parse(JSON.parse(readFileSync(paths(home).licence, 'utf8')).payload.trialEndsAt) + DAY);
    const r = await restart(trialOver);
    expect(r.me.property.plan).toBe('rooms');
    expect(r.me.areas).not.toContain('pos');
    expect(r.me.access).toEqual({ mode: 'read_only', reason: 'trial_ended' });
    expect(r.write).toMatchObject({ status: 402, body: { reason: 'trial_ended' } });
  });

  it('setting the Windows clock back is caught (from clock.json), and the trial does not reopen', async () => {
    const r = await restart(new Date());
    expect(local!.access).toEqual({ mode: 'read_only', reason: 'clock_behind' });
    expect(r.me.access.reason).toBe('clock_behind');
    expect(r.write).toMatchObject({ status: 402, body: { reason: 'clock_behind' } });
    expect(r.write.body.message).toMatch(/date and time/);
  });

  it('…and still caught after deleting clock.json, from the newest audit entry', async () => {
    await local?.stop(); local = undefined;
    rmSync(paths(home).clock);
    const r = await restart(new Date(Date.now() - 2 * DAY));
    expect(r.me.access.reason).toBe('clock_behind');
  });

  it('a hand-edited licence (e.g. a longer trial) is rejected while offline (online, it is replaced: see renewal tests)', async () => {
    await local?.stop(); local = undefined;
    const f = paths(home).licence, lic = JSON.parse(readFileSync(f, 'utf8'));
    lic.payload.expiresAt = '2099-01-01T00:00:00.000Z';
    writeFileSync(f, JSON.stringify(lic));
    expect((await err(startLocalServer({ home, publicKeyPem: PUB, fingerprint: PC, cloudUrl: 'http://127.0.0.1:1' }))).code).toBe('licence_tampered');
  });
});
