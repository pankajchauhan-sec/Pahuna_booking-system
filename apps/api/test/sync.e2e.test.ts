/**
 * S4 on the cloud: the offline PC's signed sync (replayed batches change nothing, older rows never win), the owner's
 * "as of" view of an offline hotel, the rule that an activated offline hotel works on its PC, and Cynatech's console
 * (password + one-time code) with the fleet screen.
 */
import { createDb, type Db } from '@pahuna/db';
import { DEMO_PLATFORM, seedDemo, startTestDatabase, type RunningDb } from '@pahuna/db/testing';
import { addDays, canonicalJson, istDate, type SyncBatch } from '@pahuna/domain';
import { sql } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { generateKeyPairSync, sign } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { loadConfig } from '../src/config.js';
import { totpAt } from '../src/platform/platform.controller.js';

let run: RunningDb, close: () => Promise<void>, http: FastifyInstance, owner: { db: Db; pool: { end(): Promise<void> } };
type Res = { status: number; body: any; cookie: string }; // eslint-disable-line @typescript-eslint/no-explicit-any
async function call(host: string, method: 'GET' | 'POST', url: string, cookie = '', body?: unknown): Promise<Res> {
  const headers: Record<string, string> = { host, cookie };
  if (method !== 'GET') headers['x-pahuna'] = '1';
  const r = await http.inject({ method, url, headers, ...(body !== undefined ? { payload: body as object } : {}) });
  const c = ([] as string[]).concat(r.headers['set-cookie'] ?? []).map(x => x.split(';')[0]!).join('; ');
  return { status: r.statusCode, body: r.body ? JSON.parse(r.body) : null, cookie: c };
}
const login = async (site: string, id: string) => (await call(`${site}.cynatech.in`, 'POST', '/auth/login', '', { id, password: 'Pahuna@2026' })).cookie;

const pc = generateKeyPairSync('ed25519'), FP = 'pc-fingerprint-0001';
let gangaview: string;
const batch = (from: number, to: number, rows: SyncBatch['rows']): { batch: SyncBatch; signature: string } => {
  const b: SyncBatch = { v: 1, propertyId: gangaview, fingerprint: FP, from, to, rows, meta: { appVersion: '1.0.0', backupAt: new Date().toISOString(), backupCopyAt: null }, sentAt: new Date().toISOString() };
  return { batch: b, signature: sign(null, Buffer.from(canonicalJson(b)), pc.privateKey).toString('base64') };
};
const today = istDate();

beforeAll(async () => {
  run = await startTestDatabase();
  const seeded = await seedDemo(run.ownerUrl);
  gangaview = seeded.properties.gangaview!;
  owner = createDb(run.ownerUrl, 2);
  const app = await createApp(loadConfig({ DATABASE_URL: run.appUrl, BASE_DOMAINS: 'cynatech.in', COOKIE_SECURE: 'false' }));
  close = app.close; http = app.app.getHttpAdapter().getInstance() as unknown as FastifyInstance;
}, 180_000);
afterAll(async () => { await close?.(); await owner?.pool.end(); await run?.stop(); });

describe('sync from the offline PC', () => {
  it('only the activated PC of that hotel can send', async () => {
    const r = await call('api.cynatech.in', 'POST', '/sync/push', '', batch(0, 1, []));
    expect(r.body.code).toBe('not_this_pc'); // not activated yet
    await owner.db.execute(sql`update licence_key set device_fingerprint = ${FP}, device_public_key = ${pc.publicKey.export({ type: 'spki', format: 'pem' })},
      activated_at = now(), device = 'RECEPTION-PC' where property_id = ${gangaview} and revoked_at is null`);
    const forged = batch(0, 1, []); forged.batch.to = 99;
    expect((await call('api.cynatech.in', 'POST', '/sync/push', '', forged)).body.code).toBe('not_this_pc');
    expect((await call('api.cynatech.in', 'POST', '/sync/push', '', batch(0, 1, [{ t: 'app_user', k: 'x', c: 1, d: {} }]))).status).toBe(422);
  });

  const rows: SyncBatch['rows'] = [
    { t: 'room', k: 'r1', c: 1, d: { id: 'r1', number: '1', active: true } },
    { t: 'room', k: 'r2', c: 2, d: { id: 'r2', number: '2', active: true } },
    { t: 'guest', k: 'g1', c: 3, d: { id: 'g1', name: 'Meera Thakur' } },
    { t: 'booking', k: 'b1', c: 4, d: { id: 'b1', guest_id: 'g1' } },
    { t: 'stay', k: 's1', c: 5, d: { id: 's1', booking_id: 'b1', room_id: 'r1', status: 'in_house', arrival: today, departure: addDays(today, 1) } },
    { t: 'folio_line', k: 'l1', c: 6, d: { id: 'l1', kind: 'payment', pay_mode: 'upi', amount_paise: 350_000, business_date: today } },
  ];
  it('stores the rows; the same batch three times changes nothing', async () => {
    for (let i = 0; i < 3; i++) {
      const r = await call('api.cynatech.in', 'POST', '/sync/push', '', batch(0, 6, rows));
      expect(r.body).toMatchObject({ ackedTo: 6, notices: [] });
    }
    const n = (await owner.db.execute(sql`select count(*)::int as n from replica_row where property_id = ${gangaview}`)).rows[0] as { n: number };
    expect(n.n).toBe(6);
    const st = (await owner.db.execute(sql`select batches, pushed_to, app_version from replica_status where property_id = ${gangaview}`)).rows[0];
    expect(st).toMatchObject({ batches: '3', pushed_to: '6', app_version: '1.0.0' });
  });
  it('an older copy of a row never replaces a newer one', async () => {
    await call('api.cynatech.in', 'POST', '/sync/push', '', batch(6, 8, [{ t: 'room', k: 'r2', c: 8, d: { id: 'r2', number: '2', active: true, ooo_reason: 'Leak' } }]));
    await call('api.cynatech.in', 'POST', '/sync/push', '', batch(0, 2, [{ t: 'room', k: 'r2', c: 2, d: { id: 'r2', number: '2', active: true } }])); // late, old
    const r = (await owner.db.execute(sql`select data->>'ooo_reason' as ooo from replica_row where property_id = ${gangaview} and tbl = 'room' and pk = 'r2'`)).rows[0];
    expect(r).toEqual({ ooo: 'Leak' });
  });
});

describe("the owner's view", () => {
  it('an activated offline hotel works on its PC: on the cloud only the owner summary opens, from the synced copy', async () => {
    const ritu = await login('gangaview', 'ritu.bhatt@gmail.com');
    const me = (await call('gangaview.cynatech.in', 'GET', '/auth/me', ritu)).body;
    expect(me).toMatchObject({ areas: ['owner'], cloudCopy: true });
    // Its sign-in page says this is the owner's online summary (not "on this computer").
    expect((await call('gangaview.cynatech.in', 'GET', '/auth/site', '')).body).toMatchObject({ mode: 'local', cloudCopy: true });
    expect((await call('gangaview.cynatech.in', 'GET', '/desk/rack', ritu)).body.code).toBe('runs_on_pc');
    const d = (await call('gangaview.cynatech.in', 'GET', '/owner/today', ritu)).body;
    expect(d).toMatchObject({ source: 'synced_copy', stale: false, appVersion: '1.0.0', rooms: { total: 2, outOfOrder: 1, occupied: 1 }, collected: { totalPaise: 350_000 } });
    expect(d.inHouse).toEqual([expect.objectContaining({ room: '1', guest: 'Meera Thakur' })]);
    expect(Date.now() - Date.parse(d.asOf)).toBeLessThan(60_000);
  });
  it('a cloud hotel sees its live day; staff below manager do not', async () => {
    const boss = await login('pineridge', 'negi@pineridge.in');
    const d = (await call('pineridge.cynatech.in', 'GET', '/owner/today', boss)).body;
    expect(d).toMatchObject({ source: 'live', rooms: { total: 22 } });
    expect(d.inHouse.length).toBeGreaterThan(5);
    expect((await call('pineridge.cynatech.in', 'GET', '/owner/today', await login('pineridge', '9837010001'))).body.code).toBe('role_not_allowed');
  });
});

describe("Cynatech's console", () => {
  const ADMIN = 'admin.cynatech.in';
  const code = (offset = 0) => totpAt(DEMO_PLATFORM.totpSecret, Math.floor(Date.now() / 30_000) + offset);
  let c = '';
  it('needs the password and a fresh code; a code works once', async () => {
    expect((await call(ADMIN, 'POST', '/platform/login', '', { email: DEMO_PLATFORM.email, password: 'Pahuna@2026', code: '000000' })).status).toBe(401);
    const ok = await call(ADMIN, 'POST', '/platform/login', '', { email: DEMO_PLATFORM.email, password: 'Pahuna@2026', code: code() });
    expect(ok.status).toBe(200);
    c = ok.cookie;
    expect((await call(ADMIN, 'POST', '/platform/login', '', { email: DEMO_PLATFORM.email, password: 'Pahuna@2026', code: code() })).status).toBe(401); // replayed
  });
  it('the fleet: every hotel, with licence, sync and backup; open alerts', async () => {
    const f = (await call(ADMIN, 'GET', '/platform/fleet', c)).body;
    expect(f.hotels.map((h: { slug: string }) => h.slug).sort()).toEqual(['doondhaba', 'gangaview', 'himalayannest', 'pineridge']);
    const g = f.hotels.find((h: { slug: string }) => h.slug === 'gangaview');
    expect(g).toMatchObject({ mode: 'local', device: 'RECEPTION-PC', appVersion: '1.0.0' });
    expect(g.syncedAt).not.toBeNull();
    expect(g.warnings).toContain('no_second_copy');
    const h = f.hotels.find((x: { slug: string }) => x.slug === 'himalayannest');
    expect(h.warnings).toContain('not_activated');
    expect((await call(ADMIN, 'GET', '/platform/alerts', c)).status).toBe(200);
  });
  it('only at admin.cynatech.in, and only when signed in', async () => {
    expect((await call('pineridge.cynatech.in', 'GET', '/platform/fleet', c)).status).toBe(404);
    expect((await call(ADMIN, 'GET', '/platform/fleet')).status).toBe(401);
    expect((await call(ADMIN, 'POST', '/platform/logout', c)).status).toBe(204);
    expect((await call(ADMIN, 'GET', '/platform/fleet', c)).status).toBe(401);
  });
});
