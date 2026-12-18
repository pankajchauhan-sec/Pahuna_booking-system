/** End-to-end: real HTTP requests through Nest/Fastify into a real PostgreSQL 16 with the demo data. */
import { createDb, type Db } from '@pahuna/db';
import { seedDemo, startTestDatabase, type RunningDb } from '@pahuna/db/testing';
import { sql } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { loadConfig } from '../src/config.js';

let run: RunningDb, close: () => Promise<void>, http: FastifyInstance, owner: { db: Db; pool: { end(): Promise<void> } };
const PW = 'Pahuna@2026';

type Opts = { body?: unknown; cookie?: string; csrf?: boolean; host?: string; from?: string };
async function call(site: string, method: 'GET' | 'POST', url: string, o: Opts = {}) {
  const headers: Record<string, string> = { host: o.host ?? `${site}.cynatech.in` };
  if (method !== 'GET' && o.csrf !== false) headers['x-pahuna'] = '1';
  if (o.cookie) headers.cookie = o.cookie;
  if (o.from) headers['x-forwarded-for'] = o.from; // the visitor's address, as Caddy passes it on
  const r = await http.inject({ method, url, headers, ...(o.body !== undefined ? { payload: o.body as object } : {}) });
  const setCookie = ([] as string[]).concat(r.headers['set-cookie'] ?? []);
  return { status: r.statusCode, body: r.body ? JSON.parse(r.body) : null, cookie: setCookie.map(c => c.split(';')[0] ?? '').find(c => c.startsWith('pahuna_sid=') && c !== 'pahuna_sid='), raw: r };
}
async function login(site: string, id: string, password = PW) {
  const r = await call(site, 'POST', '/auth/login', { body: { id, password } });
  if (r.status !== 200) throw new Error(`login ${id} → ${r.status} ${JSON.stringify(r.body)}`);
  return r.cookie!;
}
const idOf = async (mobile: string) =>
  ((await owner.db.execute(sql`select id from app_user where mobile = ${mobile} and status <> 'removed' order by created_at desc limit 1`)).rows[0] as { id: string }).id;

beforeAll(async () => {
  run = await startTestDatabase();
  await seedDemo(run.ownerUrl);
  owner = createDb(run.ownerUrl, 2);
  const app = await createApp(loadConfig({ DATABASE_URL: run.appUrl, BASE_DOMAINS: 'cynatech.in', COOKIE_SECURE: 'false' }));
  close = app.close; http = app.app.getHttpAdapter().getInstance() as unknown as FastifyInstance;
}, 180_000);
afterAll(async () => { await close?.(); await owner?.pool.end(); await run?.stop(); });

describe('web address → property', () => {
  it('health needs no property', async () => expect((await call('', 'GET', '/health', { host: 'api.internal' })).status).toBe(200));
  it('on-demand HTTPS: Caddy may get a certificate only for Cynatech names and hotels that exist', async () => {
    const ask = async (d: string) => (await call('', 'GET', `/health/tls?domain=${encodeURIComponent(d)}`, { host: 'api1:3000' })).status;
    expect(await ask('pineridge.cynatech.in')).toBe(200);
    expect(await ask('admin.cynatech.in')).toBe(200);
    expect(await ask('api.cynatech.in')).toBe(200);
    expect(await ask('nosuchhotel.cynatech.in')).toBe(404);
    expect(await ask('a.pineridge.cynatech.in')).toBe(404);
    expect(await ask('example.com')).toBe(404);
    expect(await ask('')).toBe(404);
  });
  it('unknown, bare and nested addresses are refused', async () => {
    for (const host of ['nosuch.cynatech.in', 'cynatech.in', 'a.pineridge.cynatech.in', 'pineridge.evil.com'])
      expect((await call('', 'GET', '/auth/site', { host })).body.code).toBe('no_property');
  });
  it('sign-in page facts, no private fields', async () => {
    const r = await call('pineridge', 'GET', '/auth/site');
    expect(r.body).toEqual({ name: 'Hotel Pine Ridge', city: 'Mussoorie', logoUrl: null, brand: null, mode: 'cloud', signIn: ['mobile', 'email'] });
    expect(r.raw.headers['x-frame-options']).toBe('DENY');
  });
});

describe('sign-in', () => {
  it('validates input before touching the database', async () => {
    const r = await call('pineridge', 'POST', '/auth/login', { body: { id: '12345', password: 'x' } });
    expect(r.status).toBe(422); expect(r.body.message).toMatch(/10-digit mobile/);
  });
  it('wrong password and another property’s owner get the same answer', async () => {
    const a = await call('pineridge', 'POST', '/auth/login', { body: { id: 'negi@pineridge.in', password: 'nope' } });
    const b = await call('pineridge', 'POST', '/auth/login', { body: { id: 'aman@doondhaba.com', password: PW } });
    expect([a.status, b.status]).toEqual([401, 401]); expect(a.body).toEqual(b.body);
  });
  it('mobile in any format, email in any case; secure cookie flags', async () => {
    const r = await call('pineridge', 'POST', '/auth/login', { body: { id: '+91 98370-00001', password: PW } });
    expect(r.status).toBe(200); expect(r.body.user.role).toBe('owner');
    expect(String(r.raw.headers['set-cookie'])).toMatch(/HttpOnly/); expect(String(r.raw.headers['set-cookie'])).toMatch(/SameSite=Lax/);
    expect((await call('pineridge', 'POST', '/auth/login', { body: { id: 'NEGI@PineRidge.in', password: PW } })).status).toBe(200);
  });
  it('writes without the app header are blocked (CSRF)', async () => {
    expect((await call('pineridge', 'POST', '/auth/login', { body: { id: 'negi@pineridge.in', password: PW }, csrf: false })).body.code).toBe('csrf');
  });
  it('a session from one hotel is useless at another', async () => {
    const c = await login('pineridge', 'negi@pineridge.in');
    expect((await call('pineridge', 'GET', '/auth/me', { cookie: c })).status).toBe(200);
    expect((await call('doondhaba', 'GET', '/auth/me', { cookie: c })).status).toBe(401);
  });
  it('5 wrong passwords lock the account for 15 minutes, even for the right password', async () => {
    for (let i = 0; i < 5; i++) expect((await call('pineridge', 'POST', '/auth/login', { body: { id: '9837010002', password: 'bad' } })).status).toBe(401);
    const r = await call('pineridge', 'POST', '/auth/login', { body: { id: '9837010002', password: PW } });
    expect(r.status).toBe(429); expect(r.body.code).toBe('locked');
  });
  it('offline edition: mobile or email (D-54)', async () => {
    expect((await call('gangaview', 'POST', '/auth/login', { body: { id: '94120 55550', password: PW } })).status).toBe(200);
    expect((await call('gangaview', 'POST', '/auth/login', { body: { id: 'ritu.bhatt@gmail.com', password: PW } })).status).toBe(200);
  });
});

describe('roles and plans', () => {
  it('the owner sees everything; the housekeeping supervisor only Housekeeping', async () => {
    const me = async (id: string) => (await call('pineridge', 'GET', '/auth/me', { cookie: await login('pineridge', id) })).body;
    expect((await me('negi@pineridge.in')).areas).toEqual(['desk', 'bookings', 'hk', 'guests', 'registers', 'pos', 'kds', 'stock', 'billing', 'owner', 'reports', 'admin', 'setup']);
    expect((await me('9837010004')).areas).toEqual(['hk']);
    expect((await me('9837010015')).areas).toEqual(['staffapp']);
  });
  it('a restaurant-only client never gets room areas', async () => {
    const c = await login('doondhaba', 'aman@doondhaba.com');
    expect((await call('doondhaba', 'GET', '/auth/me', { cookie: c })).body.areas).toEqual(['pos', 'kds', 'stock', 'billing', 'owner', 'reports', 'admin', 'setup']);
  });
  it('only the owner can open staff management', async () => {
    expect((await call('pineridge', 'GET', '/staff', { cookie: await login('pineridge', '9837010004') })).body.code).toBe('role_not_allowed');
    expect((await call('pineridge', 'GET', '/staff', { cookie: await login('pineridge', '9837010000') })).body.code).toBe('role_not_allowed');
  });
});

describe('Staff & access', () => {
  let ownerCookie: string;
  beforeAll(async () => { ownerCookie = await login('pineridge', 'negi@pineridge.in'); });
  const staff = (method: 'GET' | 'POST', url: string, body?: unknown) => call('pineridge', method, url, { cookie: ownerCookie, body });

  it('lists current and former staff without secrets', async () => {
    const r = await staff('GET', '/staff');
    expect(r.body[0].role).toBe('owner');
    expect(r.body.some((u: { name: string; status: string }) => u.name === 'Gopal Singh' && u.status === 'removed')).toBe(true);
    expect(JSON.stringify(r.body)).not.toMatch(/password|pin_hash|invite_token/);
  });

  it('adds a person with an invite they use to set a password and sign in', async () => {
    expect((await staff('POST', '/staff', { name: 'P', mobile: '9837055555', role: 'housekeeper' })).status).toBe(422);
    expect((await staff('POST', '/staff', { name: 'Pushpa Negi', mobile: '58370 55555', role: 'housekeeper' })).status).toBe(422);
    expect((await staff('POST', '/staff', { name: 'Pushpa Negi', mobile: '9837055555', role: 'owner' })).status).toBe(422);
    expect((await staff('POST', '/staff', { name: 'Pushpa Negi', mobile: '98370 10004', role: 'housekeeper' })).body.code).toBe('mobile_in_use');
    const r = await staff('POST', '/staff', { name: 'Pushpa Negi', mobile: '+91 98370-55555', role: 'housekeeper' });
    expect(r.status).toBe(201); expect(r.body.user.status).toBe('invited');
    expect(r.body.inviteUrl).toMatch(/^https:\/\/pineridge\.cynatech\.in\/invite#/);
    expect((await call('pineridge', 'POST', '/auth/login', { body: { id: '9837055555', password: PW } })).status).toBe(401); // no password yet
    const token = r.body.inviteUrl.split('#')[1];
    expect((await call('pineridge', 'POST', '/auth/accept-invite', { body: { token, password: '12345678' } })).body.message).toMatch(/letters/);
    const ok = await call('pineridge', 'POST', '/auth/accept-invite', { body: { token, password: 'Pushpa#2026' } });
    expect(ok.status).toBe(200); expect(ok.body.areas).toEqual(['staffapp']); expect(ok.cookie).toBeTruthy();
    expect((await call('pineridge', 'POST', '/auth/accept-invite', { body: { token, password: 'Pushpa#2026' } })).status).toBe(410);
    expect((await call('pineridge', 'POST', '/auth/login', { body: { id: '9837055555', password: 'Pushpa#2026' } })).status).toBe(200);
  });

  it('removing access signs the person out everywhere and blocks sign-in; the change is audited', async () => {
    const kamlaCookie = await login('pineridge', '9837010015');
    const kamla = await idOf('9837010015'), raju = await idOf('9837010017');
    expect((await call('pineridge', 'GET', '/auth/me', { cookie: kamlaCookie })).status).toBe(200);
    const r = await staff('POST', `/staff/${kamla}/remove`, { reason: 'left', reassignTo: raju });
    expect(r.status).toBe(200); expect(r.body.status).toBe('removed');
    expect((await call('pineridge', 'GET', '/auth/me', { cookie: kamlaCookie })).status).toBe(401);
    expect((await call('pineridge', 'POST', '/auth/login', { body: { id: '9837010015', password: PW } })).body.code).toBe('access_removed');
    const out = await owner.db.execute(sql`select topic, payload from outbox_event where topic = 'staff.removed'`);
    expect(out.rows[0]).toMatchObject({ payload: { userId: kamla, reassignTo: raju } });
    const pid = ((await owner.db.execute(sql`select id from property where slug = 'pineridge'`)).rows[0] as { id: string }).id;
    expect((await owner.db.execute(sql`select verify_audit_chain(${pid}) as bad`)).rows[0]).toEqual({ bad: null });
    expect((await owner.db.execute(sql`select count(*)::int as n from audit_event where action = 'staff.remove'`)).rows[0]).toEqual({ n: 1 });
  });

  it('cannot remove yourself or the owner; reassigning needs an active colleague', async () => {
    const me = await idOf('9837000001');
    expect((await staff('POST', `/staff/${me}/remove`, { reason: 'other' })).body.code).toBe('cannot_remove_self');
    const sita = await idOf('9837010016');
    expect((await staff('POST', `/staff/${sita}/remove`, { reason: 'left', reassignTo: sita })).body.code).toBe('invalid_reassign');
  });

  it('restores a former employee (new invite if they never set a password)', async () => {
    const gopal = ((await owner.db.execute(sql`select id from app_user where name = 'Gopal Singh'`)).rows[0] as { id: string }).id;
    const r = await staff('POST', `/staff/${gopal}/restore`);
    expect(r.status).toBe(200); expect(r.body.user.status).toBe('invited'); expect(r.body.inviteUrl).toMatch(/invite#/);
  });
});

describe('shared counter: switch user with PIN', () => {
  it('switches to a colleague with the right PIN; the old session ends', async () => {
    const c = await login('pineridge', 'negi@pineridge.in');
    const ramesh = await idOf('9837010001');
    const bad = await call('pineridge', 'POST', '/auth/switch', { cookie: c, body: { userId: ramesh, pin: '9999' } });
    expect(bad.status).toBe(401); expect(bad.body.message).toMatch(/4 tries left/);
    const ok = await call('pineridge', 'POST', '/auth/switch', { cookie: c, body: { userId: ramesh, pin: '1234' } });
    expect(ok.status).toBe(200); expect(ok.body.user.name).toBe('Ramesh Thapa'); expect(ok.body.areas).not.toContain('admin');
    expect((await call('pineridge', 'GET', '/auth/me', { cookie: c })).status).toBe(401);
    expect((await call('pineridge', 'GET', '/auth/me', { cookie: ok.cookie })).body.user.name).toBe('Ramesh Thapa');
  });
  it('people without a counter PIN cannot be switched to', async () => {
    const c = await login('pineridge', 'negi@pineridge.in');
    expect((await call('pineridge', 'POST', '/auth/switch', { cookie: c, body: { userId: await idOf('9837010004'), pin: '1234' } })).body.code).toBe('no_pin');
  });
});

describe('7-day trial over: view-only', () => {
  it('can sign in, view and sign out, but every change is refused with 402; nothing is deleted', async () => {
    const c = await login('himalayannest', 'deepak@himalayannest.in');
    const me = await call('himalayannest', 'GET', '/auth/me', { cookie: c });
    expect(me.body.access).toEqual({ mode: 'read_only', reason: 'trial_ended' });
    expect((await call('himalayannest', 'GET', '/staff', { cookie: c })).status).toBe(200);
    const w = await call('himalayannest', 'POST', '/staff', { cookie: c, body: { name: 'New Person', mobile: '9000011111', role: 'captain' } });
    expect(w.status).toBe(402); expect(w.body.code).toBe('subscription_inactive');
    expect((await call('himalayannest', 'POST', '/auth/logout', { cookie: c })).status).toBe(204);
  });
  it('paying (Cynatech activates) restores writes immediately', async () => {
    // Safety first: even view-only, the owner can still lock out someone who left.
    const leaver = ((await owner.db.execute(sql`insert into app_user (property_id, name, mobile, role, status)
      values ((select id from property where slug = 'himalayannest'), 'Leaving Person', '9000033333', 'captain', 'invited') returning id`)).rows[0] as { id: string }).id;
    const ro = await login('himalayannest', 'deepak@himalayannest.in');
    expect((await call('himalayannest', 'POST', `/staff/${leaver}/remove`, { cookie: ro, body: { reason: 'left' } })).status).toBe(200);
    expect((await call('himalayannest', 'POST', '/staff', { cookie: ro, body: { name: 'Another Person', mobile: '9000022222', role: 'captain' } })).status).toBe(402);
    await owner.db.execute(sql`update property set status = 'active', valid_until = now() + interval '30 days' where slug = 'himalayannest'`);
    const c = await login('himalayannest', 'deepak@himalayannest.in');
    expect((await call('himalayannest', 'POST', '/staff', { cookie: c, body: { name: 'New Person', mobile: '9000011111', role: 'captain' } })).status).toBe(201);
  });
});

describe('purchase enquiries from pahuna.cynatech.in', () => {
  const form = { name: 'Asha Rawat', phone: '+91 98370 12345', email: '', hotel: 'Rawat Homestay', city: 'Chopta', rooms: 6, wants: 'both', edition: 'offline', message: 'Weak internet here.', lang: 'hi', consent: true };
  const post = (body: unknown, o: Omit<Opts, 'body'> = {}) => call('', 'POST', '/enquiry', { host: 'pahuna.cynatech.in', body, ...o });

  it('stores the enquiry for Cynatech; the phone number is normalised', async () => {
    expect((await post(form)).status).toBe(201);
    const row = (await owner.db.execute(sql`select phone, hotel, wants, edition, lang, status, consent_at from enquiry order by id desc limit 1`)).rows[0];
    expect(row).toMatchObject({ phone: '9837012345', hotel: 'Rawat Homestay', wants: 'both', edition: 'offline', lang: 'hi', status: 'new' });
  });
  it('the short form before the live demo: four details, kept as a demo lead', async () => {
    const lead = { name: 'Ravi Rawat', phone: '9837099881', hotel: 'Hotel Snow Peak', city: 'Auli', wants: 'rooms', lang: 'en', consent: true, source: 'demo', message: 'Opened the live demo' };
    expect((await post(lead, { from: '203.0.113.7' })).status).toBe(201);
    const row = (await owner.db.execute(sql`select hotel, wants, edition, source, rooms, email from enquiry order by id desc limit 1`)).rows[0];
    expect(row).toEqual({ hotel: 'Hotel Snow Peak', wants: 'rooms', edition: 'unsure', source: 'demo', rooms: null, email: null });
    expect((await post({ ...lead, source: 'other' }, { from: '203.0.113.7' })).status).toBe(422);
  });
  it('needs consent, a valid mobile number and the site’s own header', async () => {
    expect((await post({ ...form, consent: false })).status).toBe(422);
    expect((await post({ ...form, phone: '12345' })).status).toBe(422);
    expect((await post(form, { csrf: false })).status).toBe(403);
  });
  it('the hotel-facing database role can add enquiries but never read them', async () => {
    const r = (await owner.db.execute(sql`select has_table_privilege('pahuna_app', 'enquiry', 'INSERT') as add, has_table_privilege('pahuna_app', 'enquiry', 'SELECT') as read`)).rows[0];
    expect(r).toEqual({ add: true, read: false });
  });
  it('bots that fill the hidden field are ignored; floods are stopped', async () => {
    const before = (await owner.db.execute(sql`select count(*)::int as n from enquiry`)).rows[0] as { n: number };
    expect((await post({ ...form, website: 'http://spam' })).status).toBe(201);
    expect(((await owner.db.execute(sql`select count(*)::int as n from enquiry`)).rows[0] as { n: number }).n).toBe(before.n);
    let last = 0;
    for (let i = 0; i < 6; i++) last = (await post(form)).status;
    expect(last).toBe(429);
  });
});

describe('sign-in: failed tries are limited per connection (VAPT 2026-12)', () => {
  it('20 wrong passwords across many accounts from one address, then 429 even for a right one; other addresses unaffected', async () => {
    const from = '203.0.113.77';
    for (let i = 0; i < 20; i++) {
      const r = await call('pineridge', 'POST', '/auth/login', { body: { id: `nobody${i}@example.com`, password: 'wrongpass1' }, from });
      expect(r.status).toBe(401);
    }
    expect((await call('pineridge', 'POST', '/auth/login', { body: { id: 'negi@pineridge.in', password: PW }, from })).status).toBe(429);
    expect((await call('pineridge', 'POST', '/auth/login', { body: { id: 'negi@pineridge.in', password: PW }, from: '203.0.113.78' })).status).toBe(200);
  });
});
