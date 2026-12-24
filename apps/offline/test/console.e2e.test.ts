/**
 * S9: what Cynatech changes in the console reaches an offline hotel's PC only through what the PC can't fake: the
 * signed licence. The sync reply only says "renew now" (and brings announcements for the banner). Real cloud API,
 * real activated PC, real PostgreSQL on both sides.
 */
import { createApp, loadConfig } from '@pahuna/api';
import { DEMO_PLATFORM, freePort, seedDemo, startTestDatabase, type RunningDb } from '@pahuna/db/testing';
import { generateKeyPairSync } from 'node:crypto';
import { request } from 'node:http';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHmac } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { activate, startLocalServer, type LocalServer } from '../src/index.js';

const PW = 'Pahuna@2026', PC = 'e'.repeat(64);
const { privateKey, publicKey } = generateKeyPairSync('ed25519');
const PUB = publicKey.export({ type: 'spki', format: 'pem' }).toString();

let cloudDb: RunningDb, cloudPort = 0, closeCloud: () => Promise<void>, gangaview = '', home = '', local: LocalServer | undefined, consoleCookie = '';

/** The console lives at admin.<domain>: talk to the cloud with that Host header. */
function cloud(method: 'GET' | 'POST', path: string, body?: unknown, cookie = consoleCookie): Promise<{ status: number; body: any; cookie: string }> { // eslint-disable-line @typescript-eslint/no-explicit-any
  return new Promise((ok, bad) => {
    const data = body === undefined ? undefined : JSON.stringify(body);
    const r = request({ host: '127.0.0.1', port: cloudPort, method, path, headers: { host: 'admin.cynatech.in', cookie, 'x-pahuna': '1', ...(data ? { 'content-type': 'application/json' } : {}) } }, res => {
      let text = ''; res.setEncoding('utf8'); res.on('data', c => (text += c));
      res.on('end', () => ok({ status: res.statusCode ?? 0, body: text ? JSON.parse(text) : null, cookie: ([] as string[]).concat(res.headers['set-cookie'] ?? []).map(x => x.split(';')[0]!).join('; ') }));
    });
    r.on('error', bad); if (data) r.write(data); r.end();
  });
}
/** RFC 6238 code for the demo console account (same as apps/api/scripts/console-code.mjs). */
function totp(secret: string): string {
  const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  let bits = ''; for (const ch of secret) bits += B32.indexOf(ch).toString(2).padStart(5, '0');
  const key = Buffer.from(bits.match(/.{8}/g)!.map(b => parseInt(b, 2)));
  const msg = Buffer.alloc(8); msg.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30_000)));
  const h = createHmac('sha1', key).update(msg).digest(), o = h[h.length - 1]! & 0xf;
  return String((h.readUInt32BE(o) & 0x7fffffff) % 1_000_000).padStart(6, '0');
}
const signIn = async () => {
  const ok = await fetch(`${local!.url}/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-pahuna': '1' }, body: JSON.stringify({ id: 'ritu.bhatt@gmail.com', password: PW }) });
  return ok.headers.get('set-cookie')!.split(';')[0]!;
};
const localGet = async (path: string, cookie: string) => (await fetch(`${local!.url}${path}`, { headers: { cookie } })).json() as Promise<any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const write = async (cookie: string) => {
  const r = await fetch(`${local!.url}/staff`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-pahuna': '1', cookie },
    body: JSON.stringify({ name: 'Test Person', mobile: `90000${Math.floor(10000 + Math.random() * 89999)}`, role: 'housekeeper' }) });
  return { status: r.status, body: await r.json() as { reason?: string } };
};

beforeAll(async () => {
  cloudDb = await startTestDatabase();
  const seeded = await seedDemo(cloudDb.ownerUrl);
  gangaview = seeded.properties.gangaview!;
  cloudPort = await freePort();
  const c = await createApp(loadConfig({ DATABASE_URL: cloudDb.appUrl, BASE_DOMAINS: 'cynatech.in', COOKIE_SECURE: 'false',
    LICENCE_PRIVATE_KEY: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString() }));
  await c.app.listen({ port: cloudPort, host: '127.0.0.1' });
  closeCloud = c.close;
  const cloudUrl = `http://127.0.0.1:${cloudPort}`;
  home = mkdtempSync(join(tmpdir(), 'pahuna-console-'));
  await activate({ key: seeded.activationKeys.gangaview!, cloudUrl, home, publicKeyPem: PUB, fingerprint: PC, deviceName: 'RECEPTION-PC', dbPort: await freePort() });
  local = await startLocalServer({ home, publicKeyPem: PUB, fingerprint: PC, appPort: await freePort(), host: '127.0.0.1', renewOnStart: false, syncInBackground: false });
  consoleCookie = (await cloud('POST', '/platform/login', { email: DEMO_PLATFORM.email, password: PW, code: totp(DEMO_PLATFORM.totpSecret) }, '')).cookie;
}, 240_000);
afterAll(async () => { await local?.stop(); await closeCloud?.(); await cloudDb?.stop(); });

describe('console changes reach the offline PC', () => {
  it('the console shows the PC: device, version, last sync', async () => {
    await local!.syncNow();
    const d = (await cloud('GET', `/platform/clients/${gangaview}`)).body;
    expect(d.client).toMatchObject({ mode: 'local', device: 'RECEPTION-PC', appVersion: 'dev' });
    expect(d.keys[0]).toMatchObject({ device: 'RECEPTION-PC', revokedAt: null });
  });

  it('a plan change and a payment: the next sync tells the PC to renew, and the signed licence carries them', async () => {
    expect(local!.licence).toMatchObject({ plan: 'rooms', status: 'trial' });
    expect((await cloud('POST', `/platform/clients/${gangaview}/plan`, { plan: 'both' })).status).toBe(200);
    expect((await cloud('POST', `/platform/clients/${gangaview}/payments`, { amountPaise: 1_699_00, mode: 'upi', from: '2026-11-11', to: '2027-02-10' })).status).toBe(201);
    expect(local!.licence.plan).toBe('rooms'); // nothing changes on the PC until it hears from the cloud
    const r = await local!.syncNow();
    expect(Date.parse(r!.licenceChangedAt!)).toBeGreaterThan(Date.parse('2026-01-01'));
    expect(local!.licence).toMatchObject({ plan: 'both', status: 'active', validUntil: '2027-02-10T18:30:00.000Z' });
    const ritu = await signIn();
    expect((await localGet('/auth/me', ritu)).areas).toContain('pos'); // the restaurant opened on the PC
  });

  it('a suspension makes the PC view-only at its next sync; resuming gives editing back', async () => {
    const ritu = await signIn();
    expect((await write(ritu)).status).toBe(201);
    expect((await cloud('POST', `/platform/clients/${gangaview}/suspend`, { reason: 'Payment reversed by the bank' })).status).toBe(200);
    await local!.syncNow();
    expect(local!.licence.status).toBe('suspended');
    expect(await write(ritu)).toMatchObject({ status: 402, body: { reason: 'suspended' } });
    expect((await cloud('POST', `/platform/clients/${gangaview}/resume`, {})).status).toBe(200);
    await local!.syncNow();
    expect(local!.licence.status).toBe('active');
    expect((await write(ritu)).status).toBe(201);
  });

  it('an identity edit reaches the PC’s own database (signed, with the renewal)', async () => {
    expect((await cloud('POST', `/platform/clients/${gangaview}/identity`, { fields: { legalName: 'Ritu Bhatt Homestays', address: 'Tapovan, Rishikesh 249192' } })).status).toBe(200);
    await local!.syncNow();
    const ritu = await signIn();
    expect((await localGet('/admin/identity', ritu)).identity).toMatchObject({ legalName: 'Ritu Bhatt Homestays', address: 'Tapovan, Rishikesh 249192' });
    expect(local!.licence.identity).toMatchObject({ legalName: 'Ritu Bhatt Homestays' });
  });

  it('online orders turned on in the console reach the PC at its next sync; the plan comes from the signed licence', async () => {
    expect((await cloud('POST', `/platform/clients/${gangaview}/online-orders`, { on: true })).status).toBe(200);
    await local!.syncNow();
    const ritu = await signIn();
    expect(local!.licence.identity).toMatchObject({ onlineOrders: true });
    // The restaurant module came with the plan change above (licence), not from the PC's own database.
    expect((await localGet('/online-orders/settings', ritu)).on).toBe(true);
  });

  it('1.4.2: the PC reports how its sync goes; Sync now on the PC; "Send everything again" from the console', async () => {
    const ritu = await signIn();
    await local!.syncNow();
    let d = (await cloud('GET', `/platform/clients/${gangaview}`)).body;
    expect(d.syncHealth).toMatchObject({ lastError: null, waiting: 0, appVersion: 'dev', resendAskedAt: null });
    expect(Date.now() - Date.parse(d.syncHealth.reportedAt)).toBeLessThan(60_000);
    // Admin → Business details → Cloud copy → Sync now.
    const r = await fetch(`${local!.url}/admin/sync`, { method: 'POST', headers: { 'x-pahuna': '1', cookie: ritu } });
    expect(r.status).toBe(200);
    expect(((await r.json()) as { sync: unknown }).sync).toMatchObject({ problem: null, waiting: 0, running: false, lastSynced: expect.any(String) });
    // Console: send everything again. The PC hears it in the reply to its note, queues every row and says when.
    expect((await cloud('POST', `/platform/clients/${gangaview}/resend`, {})).status).toBe(200);
    d = (await cloud('GET', `/platform/clients/${gangaview}`)).body;
    expect(d.syncHealth.resendAskedAt).toEqual(expect.any(String));
    await local!.syncNow(); // hears the request, queues every row (this test PC has no hotel data yet) and says so
    expect((await local!.syncNow())!.upToDate).toBe(true); // sends them
    d = (await cloud('GET', `/platform/clients/${gangaview}`)).body;
    expect(Date.parse(d.syncHealth.resentAt)).toBeGreaterThanOrEqual(Date.parse(d.syncHealth.resendAskedAt));
    expect((await cloud('GET', `/platform/audit?propertyId=${gangaview}`)).body.entries.map((e: { action: string }) => e.action)).toContain('resend_all');
  });

  it('an announcement for all hotels arrives with the sync reply and shows on the PC', async () => {
    expect((await cloud('POST', '/platform/announcements', { en: 'Cynatech office closed on 15 Nov. Call +91 94111 34142 for urgent help.', tone: 'warn', properties: null, until: '2099-01-01' })).status).toBe(201);
    const ritu = await signIn();
    expect(await localGet('/auth/notices', ritu)).toEqual([]);
    await local!.syncNow(); // nothing changed locally: an empty sync still brings the reply
    expect(await localGet('/auth/notices', ritu)).toEqual([expect.objectContaining({ tone: 'warn', en: expect.stringContaining('office closed') })]);
  });

  it('move to a new PC: the old key stops, the old PC turns view-only at its next sync', async () => {
    const r = await cloud('POST', `/platform/clients/${gangaview}/move-pc`, { reason: 'New reception computer' });
    expect(r.body.activationKey).toMatch(/^PHN-/);
    await local!.syncNow();
    expect(local!.licence.status).toBe('suspended');
    const audit = (await cloud('GET', `/platform/audit?propertyId=${gangaview}`)).body.entries.map((e: { action: string }) => e.action);
    expect(audit).toEqual(expect.arrayContaining(['set_plan', 'record_payment', 'suspend', 'resume', 'edit_identity', 'move_pc']));
  });
});
