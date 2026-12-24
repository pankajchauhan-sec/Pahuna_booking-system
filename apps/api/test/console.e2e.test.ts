/**
 * S9, Cynatech's console on real PostgreSQL: roles (admin / support / sales) checked by the API and again by the
 * database, the console audit log, a new client end to end (invite link, activation key), subscription controls,
 * identity only Cynatech can change (the client asks), owner account help, and "Open as client" support sessions that
 * are read-only and expire.
 */
import { createDb, type Db } from '@pahuna/db';
import { DEMO_PLATFORM, seedDemo, startTestDatabase, type RunningDb } from '@pahuna/db/testing';
import { CONSOLE_ACTIONS, CONSOLE_ROLES, consoleCan, isValidKey, type ConsoleAction } from '@pahuna/domain';
import { hash } from '@node-rs/argon2';
import { sql } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { loadConfig } from '../src/config.js';
import { totpAt } from '../src/platform/platform.controller.js';

let run: RunningDb, close: () => Promise<void>, http: FastifyInstance, owner: { db: Db; pool: { end(): Promise<void> } };
type Res = { status: number; body: any; cookie: string; headers: Record<string, unknown> }; // eslint-disable-line @typescript-eslint/no-explicit-any
async function call(host: string, method: 'GET' | 'POST', url: string, cookie = '', body?: unknown): Promise<Res> {
  const headers: Record<string, string> = { host, cookie };
  if (method !== 'GET') headers['x-pahuna'] = '1';
  const r = await http.inject({ method, url, headers, ...(body !== undefined ? { payload: body as object } : {}) });
  const c = ([] as string[]).concat(r.headers['set-cookie'] ?? []).map(x => x.split(';')[0]!).join('; ');
  return { status: r.statusCode, body: r.body ? JSON.parse(r.body) : null, cookie: c, headers: r.headers };
}
const ADMIN = 'admin.cynatech.in';
const C = (cookie: string) => ({ get: (url: string) => call(ADMIN, 'GET', url, cookie), post: (url: string, body: unknown = {}) => call(ADMIN, 'POST', url, cookie, body) });
const hotelLogin = async (site: string, id: string, password = 'Pahuna@2026') => (await call(`${site}.cynatech.in`, 'POST', '/auth/login', '', { id, password })).cookie;
const SECRETS = { support: 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ', sales: 'MFRGGZDFMZTWQ2LKNNWG23TPOBYXE43U' };
const consoleLogin = async (email: string, secret: string) => {
  const r = await call(ADMIN, 'POST', '/platform/login', '', { email, password: 'Pahuna@2026', code: totpAt(secret, Math.floor(Date.now() / 30_000)) });
  expect(r.status).toBe(200);
  return r.cookie;
};
const one = async <T>(q: ReturnType<typeof sql>) => (await owner.db.execute(q)).rows[0] as T;

let admin: ReturnType<typeof C>, support: ReturnType<typeof C>, sales: ReturnType<typeof C>, ids: Record<string, string>;

beforeAll(async () => {
  run = await startTestDatabase();
  ids = (await seedDemo(run.ownerUrl)).properties;
  owner = createDb(run.ownerUrl, 2);
  const pw = await hash('Pahuna@2026');
  await owner.db.execute(sql`insert into platform_user (email, name, role, password_hash, totp_secret) values
    ('help@cynatech.in', 'Sonia Support', 'support', ${pw}, ${SECRETS.support}), ('sales@cynatech.in', 'Vikas Sales', 'sales', ${pw}, ${SECRETS.sales})`);
  const app = await createApp(loadConfig({ DATABASE_URL: run.appUrl, BASE_DOMAINS: 'cynatech.in', COOKIE_SECURE: 'false' }));
  close = app.close; http = app.app.getHttpAdapter().getInstance() as unknown as FastifyInstance;
  admin = C(await consoleLogin(DEMO_PLATFORM.email, DEMO_PLATFORM.totpSecret));
  support = C(await consoleLogin('help@cynatech.in', SECRETS.support));
  sales = C(await consoleLogin('sales@cynatech.in', SECRETS.sales));
}, 180_000);
afterAll(async () => { await close?.(); await owner?.pool.end(); await run?.stop(); });

describe('roles', () => {
  it('the database has the same permission table as the code, for every action and role', async () => {
    for (const a of Object.keys(CONSOLE_ACTIONS) as ConsoleAction[]) {
      const r = await one<{ r: string[] }>(sql`select pc_roles(${a}) as r`);
      expect([...r.r].sort(), a).toEqual(CONSOLE_ROLES.filter(role => consoleCan(role, a)).sort());
    }
  });
  it('support: no money or plan changes; sales: enquiries and new clients only; both see clients', async () => {
    const gv = ids.gangaview!;
    expect((await support.post(`/platform/clients/${gv}/plan`, { plan: 'both' })).body.code).toBe('role_not_allowed');
    expect((await support.post(`/platform/clients/${gv}/payments`, { amountPaise: 100000, mode: 'upi', from: '2026-11-01', to: '2026-11-30' })).status).toBe(403);
    expect((await sales.get('/platform/requests')).status).toBe(403);
    expect((await sales.post(`/platform/clients/${gv}/support`, { reason: 'Checking the bill' })).status).toBe(403);
    expect((await support.get('/platform/enquiries')).status).toBe(403);
    expect((await support.get('/platform/users')).status).toBe(403);
    expect((await sales.get('/platform/clients')).status).toBe(200);
    expect((await sales.get('/platform/me')).body).toMatchObject({ user: { role: 'sales' }, can: expect.arrayContaining(['create_client', 'enquiries']) });
  });
  it('the database refuses a role even if the API check were skipped, and a made-up session', async () => {
    const app = new pg.Client({ connectionString: run.appUrl }); await app.connect();
    try {
      await expect(app.query(`SELECT platform_call($1, 'set_plan', '{}')`, [Buffer.alloc(32)])).rejects.toThrow(/session not valid/);
      await expect(app.query(`SELECT pc_set_plan(null, '{}')`)).rejects.toThrow(/permission denied/);
      await expect(app.query('SELECT * FROM console_audit')).rejects.toThrow(/permission denied/);
      await expect(app.query(`SELECT platform_call($1, 'drop_everything', '{}')`, [Buffer.alloc(32)])).rejects.toThrow(/unknown console action/);
    } finally { await app.end(); }
  });
});

describe('a new client', () => {
  let cloudId = '', inviteUrl = '';
  it('sales adds a cloud hotel from an enquiry: GSTIN checked, state from the GSTIN, owner invite link', async () => {
    await owner.db.execute(sql`insert into enquiry (name, phone, hotel, city, wants, edition, lang, consent_at) values ('Kiran Joshi', '9411000001', 'Hotel Snow Peak', 'Auli', 'both', 'online', 'en', now())`);
    const enq = (await sales.get('/platform/enquiries?status=new')).body.enquiries[0];
    expect(enq).toMatchObject({ hotel: 'Hotel Snow Peak', status: 'new' });
    const base = { slug: 'snowpeak', name: 'Hotel Snow Peak', legalName: 'Snow Peak Stays LLP', address: 'Auli Road', city: 'Auli', regime: 'regular', invoicePrefix: 'SP',
      mode: 'cloud', plan: 'both', trialDays: 7, owner: { name: 'Kiran Joshi', mobile: '+91 94110 00001', email: '' }, enquiryId: enq.id };
    const bad = await sales.post('/platform/clients', { ...base, gstin: '05AAHFP2210L1ZX' });
    expect(bad.status).toBe(422);
    expect(bad.body.fields.gstin).toMatch(/not valid/);
    const r = await sales.post('/platform/clients', { ...base, gstin: '05AAHFP2210L1ZH' });
    expect(r.status).toBe(201);
    expect(r.body).toMatchObject({ slug: 'snowpeak', activationKey: null, owner: { mobile: '9411000001' } });
    cloudId = r.body.id; inviteUrl = r.body.inviteUrl;
    expect(inviteUrl).toMatch(/^https:\/\/snowpeak\.cynatech\.in\/invite#.{20,}/);
    const p = await one<{ state_code: string; status: string }>(sql`select state_code, status from property where id = ${cloudId}`);
    expect(p).toEqual({ state_code: '05', status: 'trial' });
    expect((await sales.get('/platform/enquiries?status=won')).body.enquiries[0]).toMatchObject({ id: enq.id, propertyId: cloudId });
    expect((await sales.post('/platform/clients', { ...base, gstin: '05AAHFP2210L1ZH', enquiryId: undefined })).body.code).toBe('slug_taken');
  });
  it('the owner sets a password from the invite and is in', async () => {
    const token = inviteUrl.split('#')[1]!;
    const r = await call('snowpeak.cynatech.in', 'POST', '/auth/accept-invite', '', { token, password: 'Snowpeak#2026' });
    expect(r.status).toBe(200);
    expect(r.body.user.role).toBe('owner');
  });
  it('an offline client gets its activation key once; only the hash is stored', async () => {
    const r = await admin.post('/platform/clients', { slug: 'chopta-camp', name: 'Chopta Camp', legalName: 'Rakesh Negi', address: '', city: 'Chopta', gstin: '', regime: 'unregistered',
      invoicePrefix: 'CC', mode: 'local', plan: 'rooms', trialDays: 0, validUntil: '2027-03-31', owner: { name: 'Rakesh Negi', mobile: '7017000002', email: '' } });
    expect(r.status).toBe(201);
    expect(isValidKey(r.body.activationKey)).toBe(true);
    const k = await one<{ n: number }>(sql`select count(*)::int as n from licence_key where property_id = ${r.body.id} and revoked_at is null`);
    expect(k.n).toBe(1);
    const p = await one<{ status: string; valid_until: Date }>(sql`select status, valid_until from property where id = ${r.body.id}`);
    expect(p.status).toBe('active');
    expect(new Date(p.valid_until).toISOString()).toBe('2027-03-31T18:30:00.000Z'); // the end of 31 March in India
    const log = JSON.stringify((await admin.get('/platform/audit')).body.entries.filter((e: { action: string }) => e.action === 'create_client'));
    expect(log).not.toContain(r.body.activationKey);
  });
});

describe('subscription controls and the audit log', () => {
  it('a payment sets the paid-until date and ends the trial; it is in the audit log with before and after', async () => {
    const id = ids.himalayannest!; // trial over: view-only
    const deepak = await hotelLogin('himalayannest', 'deepak@himalayannest.in');
    expect((await call('himalayannest.cynatech.in', 'POST', '/staff', deepak, { name: 'Test One', mobile: '9000000101', role: 'housekeeper' })).status).toBe(402);
    const r = await admin.post(`/platform/clients/${id}/payments`, { amountPaise: 1_699_00 * 12, mode: 'upi', reference: 'UPI-4411', from: '2026-11-11', to: '2027-11-10' });
    expect(r.status).toBe(201);
    expect(r.body.status).toBe('active');
    expect((await call('himalayannest.cynatech.in', 'POST', '/staff', deepak, { name: 'Test One', mobile: '9000000101', role: 'housekeeper' })).status).toBe(201);
    const e = (await admin.get(`/platform/audit?propertyId=${id}`)).body.entries[0];
    expect(e).toMatchObject({ who: DEMO_PLATFORM.name, action: 'record_payment', data: { amountPaise: 2038800, mode: 'upi', before: { status: 'trial' }, after: { status: 'active' } } });
    const d = (await admin.get(`/platform/clients/${id}`)).body;
    expect(d.payments[0]).toMatchObject({ amountPaise: 2038800, reference: 'UPI-4411', to: '2027-11-10' });
    expect(d.timeline[0].action).toBe('record_payment');
  });
  it('suspend with a reason: the hotel becomes view-only; resume restores it; plan change; trial extension', async () => {
    const id = ids.pineridge!;
    expect((await admin.post(`/platform/clients/${id}/suspend`, { reason: 'x' })).status).toBe(422); // a reason is needed
    expect((await admin.post(`/platform/clients/${id}/suspend`, { reason: 'Cheque bounced' })).status).toBe(200);
    const negi = await hotelLogin('pineridge', 'negi@pineridge.in');
    expect((await call('pineridge.cynatech.in', 'POST', '/staff', negi, { name: 'Test Two', mobile: '9000000102', role: 'housekeeper' })).body.reason).toBe('suspended');
    expect((await admin.post(`/platform/clients/${id}/resume`, {})).status).toBe(200);
    expect((await call('pineridge.cynatech.in', 'POST', '/staff', negi, { name: 'Test Two', mobile: '9000000102', role: 'housekeeper' })).status).toBe(201);
    expect((await admin.post(`/platform/clients/${ids.doondhaba}/plan`, { plan: 'both' })).status).toBe(200);
    expect((await admin.post(`/platform/clients/${ids.doondhaba}/trial`, { days: 7 })).body.code).toBe('not_on_trial');
    const actions = (await admin.get('/platform/audit')).body.entries.map((e: { action: string }) => e.action);
    expect(actions).toEqual(expect.arrayContaining(['suspend', 'resume', 'set_plan']));
    // The hotel's own audit log shows what Cynatech did.
    const h = await one<{ n: number }>(sql`select count(*)::int as n from audit_event where property_id = ${id} and action = 'subscription.suspended' and actor_label like 'Cynatech:%'`);
    expect(h.n).toBe(1);
  });
  it('the console audit log can be read but never changed', async () => {
    await expect(owner.db.execute(sql`update console_audit set action = 'x'`)).rejects.toHaveProperty('cause.message', 'console_audit is append-only');
    await expect(owner.db.execute(sql`delete from console_audit`)).rejects.toHaveProperty('cause.message', 'console_audit is append-only');
  });
  it('renewals due lists the ones ending soon and the lapsed ones', async () => {
    await owner.db.execute(sql`update property set valid_until = now() + interval '5 days' where id = ${ids.doondhaba}`);
    const r = (await admin.get('/platform/renewals')).body.clients.map((c: { slug: string; renewal: string }) => [c.slug, c.renewal]);
    expect(r).toEqual(expect.arrayContaining([['doondhaba', 'due'], ['snowpeak', 'trial_ending']]));
    const o = (await admin.get('/platform/overview')).body;
    expect(o).toMatchObject({ clients: 6, offline: 3 });
    expect(o.renewalsDue).toBeGreaterThanOrEqual(1);
    expect((await sales.get('/platform/overview')).body.openRequests).toBeNull();
  });
});

describe('identity: only Cynatech changes it, the client asks', () => {
  it('the hotel app role cannot write the property row at all', async () => {
    const app = new pg.Client({ connectionString: run.appUrl }); await app.connect();
    try {
      await app.query('BEGIN');
      await app.query(`SELECT set_config('app.property_id', $1, true)`, [ids.pineridge]);
      await expect(app.query(`UPDATE property SET gstin = '05AAECD4471K1ZL'`)).rejects.toThrow(/permission denied/);
    } finally { await app.query('ROLLBACK').catch(() => {}); await app.end(); }
  });
  it('the owner asks; the request shows in the console; support applies it with before and after', async () => {
    const negi = await hotelLogin('pineridge', 'negi@pineridge.in');
    const id0 = (await call('pineridge.cynatech.in', 'GET', '/admin/identity', negi)).body;
    expect(id0.identity).toMatchObject({ legalName: 'Pine Ridge Hospitality LLP', invoicePrefix: 'PR' });
    const r = await call('pineridge.cynatech.in', 'POST', '/admin/identity/requests', negi, { changes: { address: 'Camel’s Back Road, Mussoorie 248179' }, note: 'We moved' });
    expect(r.status).toBe(201);
    const inbox = (await support.get('/platform/requests')).body.requests;
    expect(inbox[0]).toMatchObject({ slug: 'pineridge', changes: { address: 'Camel’s Back Road, Mussoorie 248179' }, status: 'open' });
    const bad = await support.post(`/platform/clients/${ids.pineridge}/identity`, { fields: { regime: 'unregistered' } });
    expect(bad.status).toBe(422); // a GSTIN with "unregistered" doesn't make sense
    const ok = await support.post(`/platform/clients/${ids.pineridge}/identity`, { fields: { address: 'Camel’s Back Road, Mussoorie 248179', invoicePrefix: 'PRH' }, requestId: inbox[0].id, reply: 'Done' });
    expect(ok.status).toBe(200);
    const e = (await admin.get(`/platform/audit?propertyId=${ids.pineridge}`)).body.entries[0];
    expect(e).toMatchObject({ action: 'edit_identity', who: 'Sonia Support', data: { before: { invoice_prefix: 'PR' }, after: { address: 'Camel’s Back Road, Mussoorie 248179', invoice_prefix: 'PRH' } } });
    const after = (await call('pineridge.cynatech.in', 'GET', '/admin/identity', negi)).body;
    expect(after.identity.invoicePrefix).toBe('PRH');
    expect(after.requests[0]).toMatchObject({ status: 'done', reply: 'Done' });
    expect((await admin.post(`/platform/clients/${ids.pineridge}/identity`, { fields: { invoicePrefix: 'TOOLONG' } })).status).toBe(422); // D-31
    // An uploaded logo: a small PNG is kept and reaches the licence; a big one or another kind of file is refused.
    // Padded to 40 KB, the size of a real upload (a 300 × 300 WebP is about 30 KB), not just the header.
    const png = (w: number, h: number) => { const b = Buffer.alloc(40_000); Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(b); b.writeUInt32BE(13, 8); b.write('IHDR', 12, 'latin1'); b.writeUInt32BE(w, 16); b.writeUInt32BE(h, 20); return `data:image/png;base64,${b.toString('base64')}`; };
    expect((await admin.post(`/platform/clients/${ids.pineridge}/identity`, { fields: { logoUrl: png(2000, 2000) } })).status).toBe(422);
    expect((await admin.post(`/platform/clients/${ids.pineridge}/identity`, { fields: { logoUrl: 'data:text/html;base64,PGgxPg==' } })).status).toBe(422);
    expect((await admin.post(`/platform/clients/${ids.pineridge}/identity`, { fields: { logoUrl: png(320, 200) } })).status).toBe(200);
    expect((await one<{ i: { logoUrl: string } }>(sql`select licence_identity(${ids.pineridge}::uuid) as i`)).i.logoUrl).toBe(png(320, 200));
    expect((await admin.post(`/platform/clients/${ids.pineridge}/identity`, { fields: { logoUrl: '' } })).status).toBe(200);
  });
});

describe('owner account help', () => {
  it('a reset link: one use, signs the owner in, ends every other session; locked sign-ins can be unlocked', async () => {
    const id = ids.doondhaba!;
    const old = await hotelLogin('doondhaba', 'aman@doondhaba.com');
    const r = await support.post(`/platform/clients/${id}/owner-reset`);
    expect(r.body).toMatchObject({ kind: 'reset', owner: { name: 'Aman Chauhan', mobile: '9897041100' } });
    const token = r.body.url.split('#')[1];
    expect(r.body.url).toMatch(/^https:\/\/doondhaba\.cynatech\.in\/reset#/);
    const done = await call('doondhaba.cynatech.in', 'POST', '/auth/reset-password', '', { token, password: 'NewPass#2026' });
    expect(done.status).toBe(200);
    expect((await call('doondhaba.cynatech.in', 'GET', '/auth/me', old)).status).toBe(401);
    expect((await call('doondhaba.cynatech.in', 'POST', '/auth/reset-password', '', { token, password: 'Another#2026' })).status).toBe(410);
    for (let i = 0; i < 5; i++) await call('doondhaba.cynatech.in', 'POST', '/auth/login', '', { id: 'aman@doondhaba.com', password: 'wrong-one' });
    expect((await call('doondhaba.cynatech.in', 'POST', '/auth/login', '', { id: 'aman@doondhaba.com', password: 'NewPass#2026' })).body.code).toBe('locked');
    const users = (await support.get(`/platform/clients/${id}`)).body.users;
    const aman = users.find((u: { name: string }) => u.name === 'Aman Chauhan');
    expect(aman.locked).toBe(true);
    expect((await support.post(`/platform/clients/${id}/unlock`, { userId: aman.id })).status).toBe(200);
    const s = await call('doondhaba.cynatech.in', 'POST', '/auth/login', '', { id: 'aman@doondhaba.com', password: 'NewPass#2026' });
    expect(s.status).toBe(200);
    expect((await support.post(`/platform/clients/${id}/sign-out`, {})).body.ended).toBeGreaterThanOrEqual(1);
    expect((await call('doondhaba.cynatech.in', 'GET', '/auth/me', s.cookie)).status).toBe(401);
  });
});

describe('"Open as client" support sessions', () => {
  let link = '', sid = '';
  it('needs a reason; the hotel’s audit log records it', async () => {
    expect((await support.post(`/platform/clients/${ids.pineridge}/support`, { reason: '' })).status).toBe(422);
    expect((await support.post(`/platform/clients/${ids.pineridge}/support`, { reason: 'Owner asked about a bill', readOnly: false })).body.code).toBe('role_not_allowed');
    const r = await support.post(`/platform/clients/${ids.pineridge}/support`, { reason: 'Owner asked about a bill', minutes: 30 });
    expect(r.status).toBe(201);
    link = r.body.url; sid = r.body.id;
    expect(link).toMatch(/^https:\/\/pineridge\.cynatech\.in\/support#/);
    expect(Date.parse(r.body.expiresAt) - Date.now()).toBeGreaterThan(29 * 60_000);
    const a = await one<{ actor_label: string; data: { reason: string } }>(sql`select actor_label, data from audit_event where property_id = ${ids.pineridge} and action = 'support.opened'`);
    expect(a).toMatchObject({ actor_label: 'Cynatech: Sonia Support', data: { reason: 'Owner asked about a bill' } });
  });
  it('the link signs in once, read-only: reads work, writes are refused; staff see a banner', async () => {
    const token = link.split('#')[1]!;
    const s = await call('pineridge.cynatech.in', 'POST', '/auth/support', '', { token });
    expect(s.status).toBe(200);
    expect(s.body).toMatchObject({ user: { name: 'Cynatech support: Sonia Support', role: 'owner' }, support: { readOnly: true } });
    expect((await call('pineridge.cynatech.in', 'POST', '/auth/support', '', { token })).status).toBe(410); // one use
    expect((await call('pineridge.cynatech.in', 'GET', '/desk/rack', s.cookie)).status).toBe(200);
    const w = await call('pineridge.cynatech.in', 'POST', '/staff', s.cookie, { name: 'Should Not', mobile: '9000000109', role: 'housekeeper' });
    expect(w.body.code).toBe('support_read_only');
    const negi = await hotelLogin('pineridge', 'negi@pineridge.in');
    expect((await call('pineridge.cynatech.in', 'GET', '/auth/me', negi)).body.supportActive).toMatchObject({ agent: 'Sonia Support', reason: 'Owner asked about a bill' });
    expect((await call('pineridge.cynatech.in', 'GET', '/auth/me', s.cookie)).body.support).toMatchObject({ readOnly: true });
    const started = await one<{ actor_label: string }>(sql`select actor_label from audit_event where property_id = ${ids.pineridge} and action = 'support.started'`);
    expect(started.actor_label).toBe('Cynatech support: Sonia Support');
  });
  it('expires by itself, and can be ended early', async () => {
    const token = link.split('#')[1]!; void token;
    const r2 = await support.post(`/platform/clients/${ids.pineridge}/support`, { reason: 'Second look at the tape chart' });
    const s2 = await call('pineridge.cynatech.in', 'POST', '/auth/support', '', { token: r2.body.url.split('#')[1] });
    expect((await call('pineridge.cynatech.in', 'GET', '/auth/me', s2.cookie)).status).toBe(200);
    await owner.db.execute(sql`update support_session set expires_at = now() - interval '1 second' where id = ${r2.body.id}`);
    expect((await call('pineridge.cynatech.in', 'GET', '/auth/me', s2.cookie)).status).toBe(401);
    expect((await support.post(`/platform/support/${sid}/end`)).status).toBe(200);
    const negi = await hotelLogin('pineridge', 'negi@pineridge.in');
    expect((await call('pineridge.cynatech.in', 'GET', '/auth/me', negi)).body.supportActive).toBeUndefined();
  });
});

describe('announcements, enquiries, console users, prices', () => {
  it('an announcement reaches the chosen cloud hotels; ending it removes it', async () => {
    const r = await support.post('/platform/announcements', { en: 'Pahuna will be updated tonight 11 pm to 11:15 pm.', hi: 'आज रात 11 बजे अपडेट होगा।', tone: 'info', properties: [ids.pineridge], until: '2099-01-01' });
    expect(r.status).toBe(201);
    const negi = await hotelLogin('pineridge', 'negi@pineridge.in');
    expect((await call('pineridge.cynatech.in', 'GET', '/auth/notices', negi)).body).toEqual([expect.objectContaining({ en: expect.stringMatching(/updated tonight/), tone: 'info' })]);
    expect((await call('doondhaba.cynatech.in', 'GET', '/auth/notices', await hotelLogin('doondhaba', 'aman@doondhaba.com', 'NewPass#2026'))).body).toEqual([]);
    expect((await support.post(`/platform/announcements/${r.body.id}/end`)).status).toBe(200);
    expect((await call('pineridge.cynatech.in', 'GET', '/auth/notices', negi)).body).toEqual([]);
  });
  it('enquiry status and notes', async () => {
    await owner.db.execute(sql`insert into enquiry (name, phone, hotel, city, wants, edition, lang, consent_at) values ('Meera Rawat', '9411000002', 'River Camp', 'Shivpuri', 'rooms', 'offline', 'hi', now())`);
    const e = (await sales.get('/platform/enquiries?status=new')).body.enquiries[0];
    expect((await sales.post(`/platform/enquiries/${e.id}`, { status: 'demo', note: 'Demo on Friday 4 pm' })).status).toBe(200);
    expect((await sales.get('/platform/enquiries?status=demo')).body.enquiries[0]).toMatchObject({ note: 'Demo on Friday 4 pm', handledBy: 'Vikas Sales' });
  });
  it('an admin adds a console user (password and authenticator secret shown once) and deactivates one', async () => {
    const r = await admin.post('/platform/users', { email: 'Neha@Cynatech.in', name: 'Neha Bisht', role: 'support' });
    expect(r.status).toBe(201);
    expect(r.body.otpauth).toContain(`secret=${r.body.totpSecret}`);
    const stored = await one<{ password_hash: string; role: string }>(sql`select password_hash, role from platform_user where email = 'neha@cynatech.in'`);
    expect(stored.password_hash).not.toContain(r.body.password);
    expect(stored.role).toBe('support');
    const neha = C(await (async () => { const x = await call(ADMIN, 'POST', '/platform/login', '', { email: 'neha@cynatech.in', password: r.body.password, code: totpAt(r.body.totpSecret, Math.floor(Date.now() / 30_000)) }); return x.cookie; })());
    expect((await neha.get('/platform/clients')).status).toBe(200);
    expect((await admin.post(`/platform/users/${r.body.id}/deactivate`)).status).toBe(200);
    expect((await neha.get('/platform/clients')).status).toBe(401);
    const me = (await admin.get('/platform/me')).body.user.id;
    expect((await admin.post(`/platform/users/${me}/deactivate`)).body.code).toBe('not_yourself');
    const log = JSON.stringify((await admin.get('/platform/audit')).body.entries);
    expect(log).not.toContain(r.body.password);
    expect(log).not.toContain(r.body.totpSecret);
  });
  it('demo prices are editable by an admin only', async () => {
    expect((await sales.get('/platform/prices')).body.prices.map((p: { plan: string }) => p.plan)).toEqual(['rooms', 'rest', 'both']);
    expect((await sales.post('/platform/prices/rooms', { basis: 'per_room', monthlyPaise: 15000, yearlyMonths: 10 })).status).toBe(403);
    expect((await admin.post('/platform/prices/rooms', { basis: 'per_room', monthlyPaise: 15000, yearlyMonths: 10 })).status).toBe(200);
    expect((await admin.get('/platform/prices')).body.prices[0]).toMatchObject({ basis: 'per_room', monthlyPaise: 15000 });
  });
  it('the website reads the console prices and only the clients Cynatech chose to show', async () => {
    const site = (url: string) => call('pahuna.cynatech.in', 'GET', url, '');
    const p = await site('/site/prices');
    expect(p.status).toBe(200);
    expect(p.headers['cache-control']).toBe('public, max-age=300');
    expect(p.body.prices[0]).toMatchObject({ plan: 'rooms', basis: 'per_room', monthlyPaise: 15000, yearlyMonths: 10 });   // edited above
    expect(p.body.prices[2]).toMatchObject({ plan: 'both', monthlyPaise: expect.any(Number) });

    const before = (await site('/site/clients')).body.clients as { name: string }[];
    expect((await support.post(`/platform/clients/${ids.pineridge}/on-site`, { show: true })).status).toBe(403);
    expect((await sales.post(`/platform/clients/${ids.pineridge}/on-site`, { show: true })).status).toBe(200);
    expect((await sales.post(`/platform/clients/${ids.pineridge}/on-site`, { show: true })).body.code).toBe('no_change');
    expect((await admin.get(`/platform/clients/${ids.pineridge}`)).body.onSite).toBe(true);
    const after = (await site('/site/clients')).body.clients as Record<string, unknown>[];
    expect(after.length).toBe(before.length + 1);
    const shown = after.find(c => !before.some(b => b.name === c.name))!;
    expect(Object.keys(shown).sort()).toEqual(['city', 'logo', 'name']);   // nothing else leaves the database
    // 1.4.2: an uploaded logo (a small PNG kept as a data address) shows on the website too, not only an https link.
    const b = Buffer.alloc(2_000); Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(b); b.writeUInt32BE(13, 8); b.write('IHDR', 12, 'latin1'); b.writeUInt32BE(200, 16); b.writeUInt32BE(200, 20);
    const logo = `data:image/png;base64,${b.toString('base64')}`;
    expect((await admin.post(`/platform/clients/${ids.pineridge}/identity`, { fields: { logoUrl: logo } })).status).toBe(200);
    expect(((await site('/site/clients')).body.clients as Record<string, unknown>[]).find(c => c.name === shown.name)!.logo).toBe(logo);
    expect((await admin.post(`/platform/clients/${ids.pineridge}/identity`, { fields: { logoUrl: '' } })).status).toBe(200);
    expect((await admin.post(`/platform/clients/${ids.pineridge}/on-site`, { show: false })).status).toBe(200);
    expect((await site('/site/clients')).body.clients.length).toBe(before.length);
  });
  it('white label: only an admin turns it on; the sign-in page and the licence carry it; a pale colour is refused', async () => {
    const signIn = async () => (await call('pineridge.cynatech.in', 'GET', '/auth/site', '')).body;
    expect((await signIn()).brand).toBeNull();
    const body = { on: true, name: 'Ridge Stays', color: '#0b6e4f' };
    expect((await support.post(`/platform/clients/${ids.pineridge}/brand`, body)).status).toBe(403);
    const pale = await admin.post(`/platform/clients/${ids.pineridge}/brand`, { ...body, color: '#F5C518' });
    expect(pale.status).toBe(422);
    expect(pale.body.fields.color).toMatch(/Too light/);
    expect((await admin.post(`/platform/clients/${ids.pineridge}/brand`, body)).status).toBe(200);
    expect((await admin.post(`/platform/clients/${ids.pineridge}/brand`, body)).body.code).toBe('no_change');
    expect((await admin.get(`/platform/clients/${ids.pineridge}`)).body.whiteLabel).toEqual({ on: true, name: 'Ridge Stays', color: '#0B6E4F' });
    expect((await signIn()).brand).toEqual({ name: 'Ridge Stays', color: '#0B6E4F' });
    const lic = await one<{ i: { brand: unknown; logoUrl: unknown } }>(sql`select licence_identity(${ids.pineridge}::uuid) as i`);
    expect(lic.i.brand).toEqual({ name: 'Ridge Stays', color: '#0B6E4F' });
    expect(lic.i).toHaveProperty('logoUrl');
    expect((await admin.post(`/platform/clients/${ids.pineridge}/brand`, { ...body, on: false })).status).toBe(200);
    expect((await signIn()).brand).toBeNull();
  });
});
