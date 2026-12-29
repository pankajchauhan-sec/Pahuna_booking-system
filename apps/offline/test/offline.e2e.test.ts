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
import { queueEverything } from '../src/sync.js';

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

  it("syncs the hotel's day to the cloud, picks up where it stopped, and keeps guest secrets on the PC", async () => {
    // The hotel sets up its rooms and takes a guest on the PC (a fresh install has only the property and the owner).
    const pc = new pg.Client({ connectionString: ownerUrl() });
    await pc.connect();
    try {
      const p = (await pc.query(`SELECT id, (SELECT id FROM app_user WHERE role = 'owner' LIMIT 1) AS owner FROM property`)).rows[0];
      const type = (await pc.query(`INSERT INTO room_type (property_id, name_en, max_guests, rate_ep) VALUES ($1, 'Garden room', 3, 220000) RETURNING id`, [p.id])).rows[0].id;
      for (const n of ['1', '2', '3']) await pc.query(`INSERT INTO room (property_id, room_type_id, number) VALUES ($1, $2, $3)`, [p.id, type, n]);
      const g = (await pc.query(`INSERT INTO guest (property_id, name, phone) VALUES ($1, 'Meera Thakur', '9760088997') RETURNING id`, [p.id])).rows[0].id;
      await pc.query(`INSERT INTO id_document (property_id, guest_id, doc_type, masked_number, verified, created_by) VALUES ($1, $2, 'aadhaar', 'XXXX XXXX 8997', true, $3)`, [p.id, g, p.owner]);
    } finally { await pc.end(); }
    const first = await local!.syncNow();
    expect(first).toMatchObject({ upToDate: true });
    expect(first!.sent).toBeGreaterThanOrEqual(6);
    expect((await local!.syncNow())!.sent).toBe(0); // nothing new: nothing sent
    // 1.4.2 "Send everything again": every row is queued once more and goes with the next sync (repeats change nothing).
    await queueEverything(ownerUrl(), home);
    expect((await local!.syncNow())!.sent).toBeGreaterThanOrEqual(6); // the room type, 3 rooms, the guest and the ID record above
    // 1.4.3: change numbers that grow a digit (99 → 100) in one batch. Sorted as text, "100" came before "99", the batch
    // said "up to 99" while carrying change 101, and the cloud refused it ("bad range") for good.
    const seq = new pg.Client({ connectionString: ownerUrl() });
    await seq.connect();
    try { await seq.query(`SELECT setval('sync_change_id_seq', 95)`); } finally { await seq.end(); }
    await queueEverything(ownerUrl(), home);
    const crossing = await local!.syncNow();
    expect(crossing).toMatchObject({ upToDate: true });
    expect(crossing!.ackedTo).toBeGreaterThanOrEqual(101);
    const cloud = new pg.Client({ connectionString: cloudDb.ownerUrl });
    await cloud.connect();
    try {
      const pid = (await cloud.query(`SELECT id FROM property WHERE slug = 'gangaview'`)).rows[0].id;
      const t = Object.fromEntries((await cloud.query(`SELECT tbl, count(*)::int AS n FROM replica_row WHERE property_id = $1 GROUP BY tbl`, [pid])).rows.map(r => [r.tbl, r.n]));
      expect(t).toMatchObject({ room_type: 1, room: 3, guest: 1, id_document: 1 });
      expect(t.app_user).toBeUndefined(); // staff and passwords stay on the PC
      const ids = (await cloud.query(`SELECT data FROM replica_row WHERE property_id = $1 AND tbl = 'id_document'`, [pid])).rows;
      expect(ids.length).toBe(1);
      expect(Object.keys(ids[0].data)).not.toContain('number_enc');
      expect((await cloud.query(`SELECT app_version FROM replica_status WHERE property_id = $1`, [pid])).rows[0]).toMatchObject({ app_version: 'dev' });
    } finally { await cloud.end(); }
  });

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
