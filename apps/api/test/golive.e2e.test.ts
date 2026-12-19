/**
 * S10 go-live essentials on real PostgreSQL: My profile (password, own PIN, language) and PIN resets (D-41); the setup
 * wizard and its Excel / CSV import, all or nothing; "Download all my data"; Releases in the console (D-38).
 * The offline parts (owner password at activation, PC reset codes, licence reuse) are in apps/offline/test/golive.e2e.test.ts.
 */
import { hash } from '@node-rs/argon2';
import { createDb, type Db } from '@pahuna/db';
import { DEMO_PLATFORM, seedDemo, startTestDatabase, type RunningDb } from '@pahuna/db/testing';
import { IMPORT_COLUMNS } from '@pahuna/domain';
import { sql } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { strFromU8, unzipSync } from 'fflate';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { loadConfig } from '../src/config.js';
import { totpAt } from '../src/platform/platform.controller.js';
import { readXlsx, writeCsv, writeXlsx } from '../src/setup/sheets.js';

let run: RunningDb, close: () => Promise<void>, http: FastifyInstance, owner: { db: Db; pool: { end(): Promise<void> } };
const PW = 'Pahuna@2026';

type Opts = { body?: unknown; cookie?: string; host?: string };
async function call(site: string, method: 'GET' | 'POST', url: string, o: Opts = {}) {
  const headers: Record<string, string> = { host: o.host ?? `${site}.cynatech.in` };
  if (method !== 'GET') headers['x-pahuna'] = '1';
  if (o.cookie) headers.cookie = o.cookie;
  const r = await http.inject({ method, url, headers, ...(o.body !== undefined ? { payload: o.body as object } : {}) });
  const setCookie = ([] as string[]).concat(r.headers['set-cookie'] ?? []);
  const json = (r.headers['content-type'] ?? '').toString().includes('json');
  return { status: r.statusCode, body: json && r.body ? JSON.parse(r.body) : null, raw: r,
    cookie: setCookie.map(c => c.split(';')[0] ?? '').find(c => (c.startsWith('pahuna_sid=') || c.startsWith('pahuna_admin=')) && !c.endsWith('=')) };
}
async function login(site: string, id: string, password = PW) {
  const r = await call(site, 'POST', '/auth/login', { body: { id, password } });
  if (r.status !== 200) throw new Error(`login ${id} → ${r.status} ${JSON.stringify(r.body)}`);
  return r.cookie!;
}
const one = async <T>(q: ReturnType<typeof sql>) => (await owner.db.execute(q)).rows[0] as T;
const idOf = async (mobile: string) => (await one<{ id: string }>(sql`select id from app_user where mobile = ${mobile} and status <> 'removed'`)).id;

beforeAll(async () => {
  run = await startTestDatabase();
  await seedDemo(run.ownerUrl);
  owner = createDb(run.ownerUrl, 2);
  // A brand-new cloud hotel with both modules and nothing set up: owner and a manager.
  const pw = await hash(PW);
  const p = await one<{ id: string }>(sql`insert into property (slug, name, legal_name, city, regime, invoice_prefix, plan, status, valid_until, mode)
    values ('newhill', 'New Hill Resort', 'New Hill Resort', 'Auli', 'unregistered', 'NH', 'both', 'active', now() + interval '1 year', 'cloud') returning id`);
  await owner.db.execute(sql`insert into app_user (property_id, name, mobile, role, status, password_hash) values
    (${p.id}, 'Kiran Joshi', '9000000001', 'owner', 'active', ${pw}), (${p.id}, 'Lata Negi', '9000000002', 'manager', 'active', ${pw}),
    (${p.id}, 'Ravi Desk', '9000000003', 'frontdesk', 'active', ${pw})`);
  const app = await createApp(loadConfig({ DATABASE_URL: run.appUrl, BASE_DOMAINS: 'cynatech.in', COOKIE_SECURE: 'false' }));
  close = app.close; http = app.app.getHttpAdapter().getInstance() as unknown as FastifyInstance;
}, 180_000);
afterAll(async () => { await close?.(); await owner?.pool.end(); await run?.stop(); });

describe('My profile (D-41)', () => {
  it('everyone sees their own profile; the language they choose is remembered', async () => {
    const c = await login('pineridge', '98370 10001');
    expect((await call('pineridge', 'GET', '/profile', { cookie: c })).body).toMatchObject({ name: 'Ramesh Thapa', role: 'frontdesk', hasPin: true, counter: true, lang: null });
    expect((await call('pineridge', 'POST', '/profile/lang', { cookie: c, body: { lang: 'hi' } })).status).toBe(200);
    expect((await call('pineridge', 'GET', '/auth/me', { cookie: c })).body.profile).toEqual({ hasPin: true, lang: 'hi', counter: true });
    expect((await call('pineridge', 'POST', '/profile/lang', { cookie: c, body: { lang: 'fr' } })).status).toBe(422);
  });

  it('change password: the current one first; other sessions end; the new one works', async () => {
    const c = await login('pineridge', '98370 10002'), other = await login('pineridge', '98370 10002');
    expect((await call('pineridge', 'POST', '/profile/password', { cookie: c, body: { current: 'wrong-one-1', password: 'Himalaya#2027' } })).body.code).toBe('wrong_password');
    expect((await call('pineridge', 'POST', '/profile/password', { cookie: c, body: { current: PW, password: '12345678' } })).status).toBe(422); // numbers only
    expect((await call('pineridge', 'POST', '/profile/password', { cookie: c, body: { current: PW, password: 'Himalaya#2027' } })).status).toBe(200);
    expect((await call('pineridge', 'GET', '/auth/me', { cookie: other })).status).toBe(401);
    expect((await call('pineridge', 'GET', '/auth/me', { cookie: c })).status).toBe(200);
    expect((await call('pineridge', 'POST', '/auth/login', { body: { id: '98370 10002', password: PW } })).status).toBe(401);
    await login('pineridge', '98370 10002', 'Himalaya#2027');
    expect(await one<{ n: number }>(sql`select count(*)::int as n from audit_event where action = 'profile.password_changed'`)).toEqual({ n: 1 });
    const audited = await one<{ d: string }>(sql`select string_agg(data::text, ' ') as d from audit_event where action like 'profile.%'`);
    expect(audited.d ?? '').not.toMatch(/Himalaya/);
  });

  it('own PIN: 4 digits, not trivial; changing it needs the current PIN or password; the switch takes it', async () => {
    const c = await login('pineridge', '98370 10001');
    expect((await call('pineridge', 'POST', '/profile/pin', { cookie: c, body: { pin: '4071' } })).body.code).toBe('wrong_current');
    for (const pin of ['1111', '1234', '121212', '987654', '12'])
      expect((await call('pineridge', 'POST', '/profile/pin', { cookie: c, body: { pin, current: '1234' } })).status, pin).toBe(422);
    expect((await call('pineridge', 'POST', '/profile/pin', { cookie: c, body: { pin: '4071', current: '1234' } })).status).toBe(200);
    const boss = await login('pineridge', 'negi@pineridge.in');
    const ramesh = await idOf('9837010001');
    expect((await call('pineridge', 'POST', '/auth/switch', { cookie: boss, body: { userId: ramesh, pin: '1234' } })).status).toBe(401);
    expect((await call('pineridge', 'POST', '/auth/switch', { cookie: await login('pineridge', 'negi@pineridge.in'), body: { userId: ramesh, pin: '4071' } })).status).toBe(200);
    // Kitchen staff don't use counter PINs.
    expect((await call('pineridge', 'POST', '/profile/pin', { cookie: await login('pineridge', '98370 10003'), body: { pin: '4071' } })).status).toBe(403);
  });

  it('first sign-in on a counter without a PIN: the profile says so; setting the first one needs nothing else', async () => {
    const c = await login('newhill', '90000 00003');
    expect((await call('newhill', 'GET', '/auth/me', { cookie: c })).body.profile).toEqual({ hasPin: false, lang: null, counter: true });
    expect((await call('newhill', 'POST', '/profile/pin', { cookie: c, body: { pin: '5830' } })).status).toBe(200);
    expect((await call('newhill', 'GET', '/auth/me', { cookie: c })).body.profile.hasPin).toBe(true);
  });
});

describe('PIN resets (D-41)', () => {
  it('a manager resets a front-desk PIN; never the owner’s, never another manager’s, never their own', async () => {
    const m = await login('pineridge', '98370 10000');
    const list = (await call('pineridge', 'GET', '/pins', { cookie: m })).body as { id: string; role: string; canReset: boolean }[];
    expect(list.find(u => u.role === 'owner')!.canReset).toBe(false);
    const negi = await idOf('9837000001'), pooja = await idOf('9837010000'), sunil = await idOf('9837010002');
    expect((await call('pineridge', 'POST', `/pins/${negi}/reset`, { cookie: m })).body.code).toBe('owner_pin');
    expect((await call('pineridge', 'POST', `/pins/${pooja}/reset`, { cookie: m })).body.code).toBe('own_pin');
    expect((await call('pineridge', 'POST', `/pins/${sunil}/reset`, { cookie: m })).status).toBe(200);
    expect(await one<{ p: boolean }>(sql`select pin_hash is null as p from app_user where id = ${sunil}`)).toEqual({ p: true });
    expect(await one<{ n: number }>(sql`select count(*)::int as n from audit_event where action = 'staff.pin_reset' and entity_id = ${sunil}`)).toEqual({ n: 1 });
  });
  it('staff can’t reset PINs; the owner can reset a manager’s', async () => {
    const fd = await login('pineridge', '98370 10001'), pooja = await idOf('9837010000');
    expect((await call('pineridge', 'GET', '/pins', { cookie: fd })).status).toBe(403);
    expect((await call('pineridge', 'POST', `/pins/${pooja}/reset`, { cookie: fd })).status).toBe(403);
    expect((await call('pineridge', 'POST', `/pins/${pooja}/reset`, { cookie: await login('pineridge', 'negi@pineridge.in') })).status).toBe(200);
  });
  it('another hotel’s person is invisible (RLS)', async () => {
    const aman = await idOf('9897041100');
    expect((await call('pineridge', 'POST', `/pins/${aman}/reset`, { cookie: await login('pineridge', 'negi@pineridge.in') })).status).toBe(404);
  });
});

describe('setup wizard and import', () => {
  const ownerC = () => login('newhill', '90000 00001'), managerC = () => login('newhill', '90000 00002');
  const b64 = (s: string | Uint8Array) => Buffer.from(s).toString('base64');
  const roomCount = async () => (await one<{ n: number }>(sql`select count(*)::int as n from room r join property p on p.id = r.property_id where p.slug = 'newhill'`)).n;

  it('a new hotel needs setting up: every step, for the owner and a manager; not for the front desk', async () => {
    const w = (await call('newhill', 'GET', '/setup/wizard', { cookie: await managerC() })).body;
    expect(w).toMatchObject({ needed: true, closed: false, canInvite: false });
    expect(w.steps.map((s: { step: string }) => s.step)).toEqual(['types', 'rooms', 'restaurant', 'menu', 'printers', 'staff']);
    expect((await call('newhill', 'GET', '/setup/wizard', { cookie: await login('newhill', '90000 00003') })).status).toBe(403);
    expect((await call('pineridge', 'GET', '/setup/wizard', { cookie: await login('pineridge', 'negi@pineridge.in') })).body.needed).toBe(false);
  });

  it('templates: .xlsx (read back here) and .csv, English or Hindi headings', async () => {
    const x = await call('newhill', 'GET', '/setup/import/rooms/template?format=xlsx', { cookie: await ownerC() });
    expect(x.status).toBe(200);
    expect(x.raw.headers['content-disposition']).toMatch(/pahuna-rooms-template\.xlsx/);
    const rows = readXlsx(new Uint8Array(x.raw.rawPayload));
    expect(rows[0]).toEqual(IMPORT_COLUMNS.rooms.map(c => c.en));
    expect(rows[1]![0]).toBe('101');
    const c = await call('newhill', 'GET', '/setup/import/menu/template?format=csv&lang=hi', { cookie: await ownerC() });
    expect(c.raw.body).toMatch(/^﻿श्रेणी,/);
  });

  it('a file with one bad row: the preview names it, and importing brings in nothing', async () => {
    const csv = writeCsv([IMPORT_COLUMNS.rooms.map(c => c.en), ['101', '1', 'Deluxe', '', '2', '2500', '', ''], ['102', '1', 'Deluxe', '', '2', '', '', ''], ['10 2', '1', 'Deluxe', '', '', '', '', ''], ['103', '1', 'Suite', '', '', 'lots', '', '']]);
    const c = await managerC();
    const p = (await call('newhill', 'POST', '/setup/import/rooms', { cookie: c, body: { fileName: 'rooms.csv', data: b64(csv) } })).body;
    expect(p.rows).toBe(4);
    expect(p.errors.map((e: { line: number }) => e.line)).toEqual([4, 5]);
    expect(p.errors[0].message).toMatch(/Room 102 is also on line 3/);
    const r = await call('newhill', 'POST', '/setup/import/rooms', { cookie: c, body: { fileName: 'rooms.csv', data: b64(csv), commit: true } });
    expect(r.status).toBe(422); expect(r.body.code).toBe('import_errors'); expect(r.body.errors).toHaveLength(2);
    expect(await roomCount()).toBe(0);
  });

  it('not a spreadsheet, or the old .xls: a plain answer', async () => {
    const c = await managerC();
    expect((await call('newhill', 'POST', '/setup/import/rooms', { cookie: c, body: { fileName: 'rooms.xls', data: b64('xx') } })).body.message).toMatch(/old Excel format/);
    expect((await call('newhill', 'POST', '/setup/import/rooms', { cookie: c, body: { fileName: 'rooms.xlsx', data: b64('PK not really') } })).body.code).toBe('unreadable');
  });

  it('a good .xlsx imports rooms and new room types in one go (manager, while setting up)', async () => {
    const file = writeXlsx([{ name: 'Rooms', rows: [IMPORT_COLUMNS.rooms.map(c => c.en),
      ['101', '1', 'Deluxe', 'डीलक्स', '2', '2500', '2900', '3600'], ['102', '1', 'Deluxe', '', '', '', '', ''], ['201', '2', 'Suite', '', '4', '4500', '', '']] }]);
    const r = await call('newhill', 'POST', '/setup/import/rooms', { cookie: await managerC(), body: { fileName: 'My rooms.xlsx', data: b64(file), commit: true } });
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ imported: 3, summary: { rooms: 3, newTypes: ['Deluxe', 'Suite'] } });
    expect(await roomCount()).toBe(3);
    const t = await one<{ ep: string; hi: string }>(sql`select rate_ep::text as ep, name_hi as hi from room_type where name_en = 'Deluxe' and property_id = (select id from property where slug = 'newhill')`);
    expect(t).toEqual({ ep: '250000', hi: 'डीलक्स' });
    expect(await one<{ n: number }>(sql`select count(*)::int as n from audit_event where action = 'setup.import_rooms'`)).toEqual({ n: 1 });
    // The same file again: every room is now taken.
    const again = await call('newhill', 'POST', '/setup/import/rooms', { cookie: await managerC(), body: { fileName: 'My rooms.xlsx', data: b64(file) } });
    expect(again.body.errors).toHaveLength(3);
  });

  it('the menu needs the restaurant first; then categories and stations are made as needed', async () => {
    const c = await managerC();
    const menu = writeCsv([IMPORT_COLUMNS.menu.map(c2 => c2.en), ['Starters', 'Paneer Tikka', 'पनीर टिक्का', '280', 'yes', 'Tandoor', 'PT'], ['Mains', 'Butter Chicken', '', '380', 'no', '', '']]);
    const before = (await call('newhill', 'POST', '/setup/import/menu', { cookie: c, body: { fileName: 'menu.csv', data: b64(menu) } })).body;
    expect(before.errors[0].message).toMatch(/Set up the restaurant first/);
    expect((await call('newhill', 'POST', '/pos/admin/outlets', { cookie: c, body: { nameEn: 'Hill Café', prefix: 'HC' } })).status).toBe(200);
    const r = await call('newhill', 'POST', '/setup/import/menu', { cookie: c, body: { fileName: 'menu.csv', data: b64(menu), commit: true } });
    expect(r.body).toMatchObject({ imported: 2, summary: { categories: ['Starters', 'Mains'], stations: ['Tandoor'] } });
    const items = (await owner.db.execute(sql`select i.name_en, s.name_en as station, i.price_paise::int as p from menu_item i join station s on s.id = i.station_id
      where i.property_id = (select id from property where slug = 'newhill') order by i.sort`)).rows;
    expect(items).toEqual([{ name_en: 'Paneer Tikka', station: 'Tandoor', p: 28_000 }, { name_en: 'Butter Chicken', station: 'Tandoor', p: 38_000 }]);
  });

  it('steps can be skipped and resumed; once the owner closes the wizard, setup is the owner’s again', async () => {
    const m = await managerC(), o = await ownerC();
    expect((await call('newhill', 'POST', '/setup/wizard', { cookie: m, body: { step: 'printers', state: 'skipped' } })).status).toBe(200);
    let w = (await call('newhill', 'GET', '/setup/wizard', { cookie: o })).body;
    expect(w.steps.find((s: { step: string }) => s.step === 'printers').state).toBe('skipped');
    expect(w.steps.find((s: { step: string }) => s.step === 'rooms').state).toBe('done');
    expect(w.needed).toBe(false); // rooms and a menu now
    expect((await call('newhill', 'POST', '/setup/wizard', { cookie: m, body: { step: 'printers', state: 'open' } })).status).toBe(200);
    w = (await call('newhill', 'GET', '/setup/wizard', { cookie: o })).body;
    expect(w.steps.find((s: { step: string }) => s.step === 'printers').state).toBe('open');
    // Nothing is missing any more, so the manager's setup access has ended; the owner keeps it.
    expect((await call('newhill', 'GET', '/setup/rooms', { cookie: m })).body.code).toBe('owner_only');
    expect((await call('newhill', 'POST', '/setup/wizard', { cookie: o, body: { close: true } })).status).toBe(200);
    expect((await call('newhill', 'GET', '/setup/wizard', { cookie: o })).body.closed).toBe(true);
    expect((await call('newhill', 'GET', '/setup/rooms', { cookie: o })).status).toBe(200);
    expect((await call('pineridge', 'GET', '/setup/rooms', { cookie: await login('pineridge', '98370 10000') })).status).toBe(403);
  });

  it('a Rooms-only hotel can’t import a menu', async () => {
    const c = await login('doondhaba', 'aman@doondhaba.com');
    expect((await call('doondhaba', 'GET', '/setup/import/rooms/template', { cookie: c })).body.code).toBe('module_not_in_plan');
  });
});

describe('Download all my data (DPDP)', () => {
  it('owner only; a ZIP of CSVs with masked IDs and no secrets; once an hour; audited', async () => {
    expect((await call('pineridge', 'GET', '/exports/all', { cookie: await login('pineridge', '98370 10000') })).status).toBe(403);
    const c = await login('pineridge', 'negi@pineridge.in');
    const r = await call('pineridge', 'GET', '/exports/all', { cookie: c });
    expect(r.status).toBe(200);
    expect(r.raw.headers['content-type']).toBe('application/zip');
    const files = unzipSync(new Uint8Array(r.raw.rawPayload));
    for (const f of ['guests.csv', 'guest_ids_masked.csv', 'bookings.csv', 'stays.csv', 'folios.csv', 'invoices.csv', 'payments_rooms.csv', 'restaurant_orders.csv', 'staff.csv', 'audit_log.csv', 'README.txt'])
      expect(Object.keys(files), f).toContain(f);
    const ids = strFromU8(files['guest_ids_masked.csv']!), staff = strFromU8(files['staff.csv']!);
    expect(ids.split('\r\n')[0]).toMatch(/masked_number/);
    expect(ids).not.toMatch(/number_enc|number_bidx/);
    expect(staff).not.toMatch(/password_hash|pin_hash|\$argon2/);
    expect(Object.keys(files).some(f => /image|form_c/.test(f))).toBe(false);
    expect(strFromU8(files['guests.csv']!).split('\r\n').length).toBeGreaterThan(3);
    const again = await call('pineridge', 'GET', '/exports/all', { cookie: c });
    expect(again.status).toBe(429); expect(again.body.code).toBe('too_soon');
    expect(await one<{ n: number }>(sql`select count(*)::int as n from audit_event where action = 'data.export_all'`)).toEqual({ n: 1 });
  });
});

describe('Releases in the console (D-38)', () => {
  it('admin adds a build (audited); others only read; a bad hash is refused', async () => {
    const r = await call('', 'POST', '/platform/login', { host: 'admin.cynatech.in', body: { email: DEMO_PLATFORM.email, password: PW, code: totpAt(DEMO_PLATFORM.totpSecret, Math.floor(Date.now() / 30_000)) } });
    expect(r.status).toBe(200);
    const admin = r.cookie!, hashHex = 'ab'.repeat(32);
    const post = (body: unknown, cookie = admin) => call('', 'POST', '/platform/releases', { host: 'admin.cynatech.in', cookie, body });
    expect((await post({ version: '1.0.0', hash: 'xyz', releasedOn: '2026-11-12' })).status).toBe(422);
    // A PC that installed the build before it was registered raised an "Unknown build" alert; adding the build closes it.
    await owner.db.execute(sql`insert into licence_alert (kind, detail) values ('unknown_build', ${JSON.stringify({ version: '1.0.0', hash: hashHex })}::jsonb)`);
    expect((await post({ version: '1.0.0', hash: hashHex, releasedOn: '2026-11-12', notes: 'First release' })).status).toBe(201);
    expect(await one<{ n: number }>(sql`select count(*)::int as n from licence_alert where kind = 'unknown_build' and seen_at is null and detail->>'hash' = ${hashHex}`)).toEqual({ n: 0 });
    expect((await post({ version: '1.0.1', hash: hashHex, releasedOn: '2026-11-12' })).status).toBe(409);
    const list = (await call('', 'GET', '/platform/releases', { host: 'admin.cynatech.in', cookie: admin })).body.releases;
    expect(list).toMatchObject([{ version: '1.0.0', hash: hashHex, notes: 'First release', addedBy: expect.any(String), pcs: 0 }]);
    expect(await one<{ n: number }>(sql`select count(*)::int as n from console_audit where action = 'add_release'`)).toEqual({ n: 1 });
    // The hotel app's own database role can't touch the list.
    const app = new pg.Client({ connectionString: run.appUrl }); await app.connect();
    try { await expect(app.query(`INSERT INTO known_build (version, manifest_hash, released_on, added_by) VALUES ('9.9.9', '${'cd'.repeat(32)}', '2026-11-12', 'x')`)).rejects.toThrow(/permission denied/); }
    finally { await app.end(); }
  });
});

describe('owner review, 2026-11-23', () => {
  it('a counter person whose PIN was reset sets a new one at Switch user with their password', async () => {
    const boss = await login('pineridge', 'negi@pineridge.in');
    const sunil = await idOf('9837010002'), sunilPw = 'Himalaya#2027'; // changed in My profile above
    expect((await call('pineridge', 'POST', `/pins/${sunil}/reset`, { cookie: boss })).status).toBe(200);
    const list = (await call('pineridge', 'GET', '/auth/counter', { cookie: boss })).body as { id: string; hasPin: boolean }[];
    expect(list.find(p => p.id === sunil)).toMatchObject({ hasPin: false });
    expect((await call('pineridge', 'POST', '/auth/switch', { cookie: boss, body: { userId: sunil, pin: '4071' } })).body.code).toBe('no_pin');
    expect((await call('pineridge', 'POST', '/auth/counter-pin', { cookie: boss, body: { userId: sunil, password: 'wrong-one', pin: '4071' } })).body.code).toBe('wrong_password');
    expect((await call('pineridge', 'POST', '/auth/counter-pin', { cookie: boss, body: { userId: sunil, password: sunilPw, pin: '40719' } })).status).toBe(422); // 4 digits only
    const r = await call('pineridge', 'POST', '/auth/counter-pin', { cookie: boss, body: { userId: sunil, password: sunilPw, pin: '4071' } });
    expect(r.status).toBe(200);
    expect(r.body.user.name).toBe('Sunil Rana');
    expect((await call('pineridge', 'POST', '/auth/counter-pin', { cookie: r.cookie, body: { userId: sunil, password: sunilPw, pin: '5830' } })).body.code).toBe('has_pin');
    expect((await call('pineridge', 'POST', '/auth/switch', { cookie: await login('pineridge', 'negi@pineridge.in'), body: { userId: sunil, pin: '4071' } })).status).toBe(200);
  });

  it('"Owner: forgot your password?" reaches Cynatech once per half hour, and stays out of the hotel’s own requests', async () => {
    expect((await call('pineridge', 'POST', '/auth/owner-reset-request')).status).toBe(200);
    expect((await call('pineridge', 'POST', '/auth/owner-reset-request')).status).toBe(200);
    const rows = (await owner.db.execute(sql`select r.changes, r.note from identity_request r join property p on p.id = r.property_id where p.slug = 'pineridge' and r.changes ? 'ownerReset'`)).rows as { changes: { ownerReset: string } }[];
    expect(rows).toHaveLength(1);
    expect(rows[0]!.changes.ownerReset).toContain('Mr. Negi');
    const mine = (await call('pineridge', 'GET', '/admin/identity', { cookie: await login('pineridge', 'negi@pineridge.in') })).body;
    expect(JSON.stringify(mine)).not.toContain('ownerReset');
  });
});
