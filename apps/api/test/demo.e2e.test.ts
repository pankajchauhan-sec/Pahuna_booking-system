/** Demo mode (S12): the public sales demo shows its logins, refuses account and outside-world actions, and is pinned to one hotel. */
import { seedDemo, startTestDatabase, type RunningDb } from '@pahuna/db/testing';
import type { FastifyInstance } from 'fastify';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { loadConfig } from '../src/config.js';
import { demoConfigProblems, demoLogins, demoRefuses } from '../src/demo.js';

describe('demo mode: rules without a server', () => {
  it('is off unless DEMO_MODE=true', () => {
    expect(loadConfig({ DATABASE_URL: 'postgres://a:b@h/d' }).DEMO_MODE).toBe(false);
    expect(loadConfig({ DATABASE_URL: 'postgres://a:b@h/d', DEMO_MODE: 'false' }).DEMO_MODE).toBe(false);
    expect(loadConfig({ DATABASE_URL: 'postgres://a:b@h/d', DEMO_MODE: 'true', FIXED_SITE: 'pineridge' }).DEMO_MODE).toBe(true);
    expect(() => loadConfig({ DATABASE_URL: 'postgres://a:b@h/d', DEMO_MODE: 'yes' })).toThrow(/DEMO_MODE/);
  });
  it('refuses to start without one fixed hotel, or with the licence signing key', () => {
    expect(() => loadConfig({ DATABASE_URL: 'postgres://a:b@h/d', DEMO_MODE: 'true' })).toThrow(/FIXED_SITE/);
    expect(() => loadConfig({ DATABASE_URL: 'postgres://a:b@h/d', DEMO_MODE: 'true', FIXED_SITE: 'pineridge', LICENCE_PRIVATE_KEY: 'pem' })).toThrow(/LICENCE_PRIVATE_KEY/);
    expect(demoConfigProblems({ DEMO_MODE: false, LICENCE_PRIVATE_KEY: 'pem' })).toEqual([]);
  });
  it('refuses the console, licences, sync, the Hub and enquiries for every method', () => {
    for (const p of ['/platform/login', '/platform', '/licence/activate', '/sync/push', '/hub/jobs', '/enquiry']) {
      expect(demoRefuses('GET', p)).toBe(true);
      expect(demoRefuses('POST', p)).toBe(true);
    }
  });
  it('refuses changes to staff, passwords, pairing, support links, identity requests and the day-end summary', () => {
    for (const p of ['/staff', '/staff/abc/remove', '/staff/abc/pair', '/auth/reset-password', '/auth/accept-invite', '/auth/pair', '/auth/support',
      '/admin/identity/requests', '/admin/summary', '/staff/?x=1']) expect(demoRefuses('POST', p), p).toBe(true);
    expect(demoRefuses('GET', '/staff')).toBe(false); // the owner can still look at Staff & access
    expect(demoRefuses('GET', '/admin/summary')).toBe(false);
  });
  it('lets the hotel work: sign-in, the desk, bookings, the restaurant, bills', () => {
    for (const [m, p] of [['POST', '/auth/login'], ['POST', '/auth/logout'], ['POST', '/auth/switch'], ['GET', '/auth/site'], ['POST', '/desk/checkin'],
      ['POST', '/bookings'], ['POST', '/pos/orders'], ['GET', '/reports/collection'], ['POST', '/staffing'], ['GET', '/health']] as const)
      expect(demoRefuses(m, p), `${m} ${p}`).toBe(false);
  });
  it('lists logins owner first, by email for the owner and by mobile for staff', () => {
    const l = demoLogins([
      { name: 'Kamla', role: 'housekeeper', email: null, mobile: '9837010015' },
      { name: 'Mr. Negi', role: 'owner', email: 'negi@pineridge.in', mobile: '9837000001' },
      { name: 'Ramesh', role: 'frontdesk', email: null, mobile: '9837010001' },
      { name: 'Nobody', role: 'captain', email: null, mobile: null },
    ]);
    expect(l.map(x => x.id)).toEqual(['negi@pineridge.in', '9837010001', '9837010015']);
    expect(l[0]!.roleName).toEqual({ en: 'Owner', hi: 'मालिक' });
  });
});

let run: RunningDb, close: () => Promise<void>, http: FastifyInstance;

beforeAll(async () => {
  run = await startTestDatabase();
  await seedDemo(run.ownerUrl);
  const web = mkdtempSync(join(tmpdir(), 'pahuna-demo-web-'));
  writeFileSync(join(web, 'index.html'), '<!doctype html><title>Pahuna</title>');
  const app = await createApp(loadConfig({ DATABASE_URL: run.appUrl, BASE_DOMAINS: 'cynatech.in', COOKIE_SECURE: 'false', DEMO_MODE: 'true', FIXED_SITE: 'pineridge' }), { webRoot: web });
  close = app.close; http = app.app.getHttpAdapter().getInstance() as unknown as FastifyInstance;
}, 180_000);
afterAll(async () => { await close?.(); await run?.stop(); });

const host = 'demo.cynatech.in';
const req = (method: 'GET' | 'POST', url: string, cookie?: string, payload?: object) =>
  http.inject({ method, url, payload, headers: { host, 'x-pahuna': '1', ...(payload ? { 'content-type': 'application/json' } : {}), ...(cookie ? { cookie } : {}) } });
const login = async (id: string) => {
  const r = await req('POST', '/api/auth/login', undefined, { id, password: 'Pahuna@2026' });
  expect(r.statusCode).toBe(200);
  return String(r.headers['set-cookie']).split(';')[0]!;
};

describe('demo mode on a running server', () => {
  it('the sign-in page gets Pine Ridge’s demo logins and the password', async () => {
    const r = await req('GET', '/api/auth/site');
    expect(r.statusCode).toBe(200);
    const s = r.json() as { name: string; demo: { password: string; logins: { role: string; id: string }[] } };
    expect(s.name).toBe('Hotel Pine Ridge');
    expect(s.demo.password).toBe('Pahuna@2026');
    expect(s.demo.logins[0]).toMatchObject({ role: 'owner', id: 'negi@pineridge.in' });
    expect(s.demo.logins.map(l => l.role)).toEqual(expect.arrayContaining(['manager', 'frontdesk', 'captain', 'kitchen', 'hksup', 'housekeeper']));
    expect(JSON.stringify(s)).not.toMatch(/password_hash|pin_hash|Gopal/); // removed staff and secrets never show
  });
  it('every signed-in screen knows it is the demo', async () => {
    const me = await req('GET', '/api/auth/me', await login('negi@pineridge.in'));
    expect(me.json()).toMatchObject({ demo: true, property: { name: 'Hotel Pine Ridge' } });
  });
  it('the hotel works as usual', async () => {
    const owner = await login('negi@pineridge.in');
    expect((await req('GET', '/api/desk/rack', owner)).statusCode).toBe(200);
    expect((await req('GET', '/api/staff', owner)).statusCode).toBe(200);
  });
  it('the owner can’t add, remove or pair staff, so the next visitor isn’t locked out', async () => {
    const owner = await login('negi@pineridge.in');
    const add = await req('POST', '/api/staff', owner, { name: 'Visitor', mobile: '9876543210', role: 'frontdesk' });
    expect(add.statusCode).toBe(403);
    expect(add.json()).toMatchObject({ code: 'demo' });
    const staff = (await req('GET', '/api/staff', owner)).json() as { id: string; role: string }[];
    const mgr = staff.find(s => s.role === 'manager')!;
    expect((await req('POST', `/api/staff/${mgr.id}/remove`, owner, { reason: 'left' })).statusCode).toBe(403);
    expect((await login('9837010000')).length).toBeGreaterThan(0); // the manager can still sign in
  });
  it('no console, no licences, no sync, no enquiries from the demo address', async () => {
    for (const [m, u] of [['GET', '/api/platform/me'], ['POST', '/api/licence/activate'], ['POST', '/api/sync/push'], ['POST', '/api/enquiry']] as const)
      expect((await req(m, u, undefined, m === 'POST' ? {} : undefined)).statusCode, u).toBe(403);
  });
  it('another hotel’s address still opens Pine Ridge only (FIXED_SITE)', async () => {
    const r = await http.inject({ method: 'GET', url: '/api/auth/site', headers: { host: 'doondhaba.cynatech.in' } });
    expect(r.json()).toMatchObject({ name: 'Hotel Pine Ridge' });
  });
});
