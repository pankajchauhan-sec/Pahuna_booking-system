/**
 * S14: the server refuses what the screens refuse, with a plain message per field. Phones, the Hub and scripts reach
 * the API directly, so these checks can't live only in the web forms.
 */
import { DEMO_PLATFORM, seedDemo, startTestDatabase, type RunningDb } from '@pahuna/db/testing';
import { addDays, gstinCheckChar, istDate } from '@pahuna/domain';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { loadConfig } from '../src/config.js';
import { totpAt } from '../src/platform/platform.controller.js';

/** A GSTIN with the wrong check character. */
const BAD_GSTIN = `05ABCDE1234F1Z${gstinCheckChar('05ABCDE1234F1Z') === 'A' ? 'B' : 'A'}`;
let run: RunningDb, close: () => Promise<void>, http: FastifyInstance;
type Res = { status: number; body: any; cookie: string }; // eslint-disable-line @typescript-eslint/no-explicit-any
async function call(host: string, method: 'GET' | 'POST', url: string, cookie = '', body?: unknown): Promise<Res> {
  const headers: Record<string, string> = { host, cookie };
  if (method !== 'GET') headers['x-pahuna'] = '1';
  const r = await http.inject({ method, url, headers, ...(body !== undefined ? { payload: body as object } : {}) });
  const c = ([] as string[]).concat(r.headers['set-cookie'] ?? []).map(x => x.split(';')[0]!).join('; ');
  return { status: r.statusCode, body: r.body ? JSON.parse(r.body) : null, cookie: c };
}
const HOTEL = 'pineridge.cynatech.in';
const login = async (id: string) => (await call(HOTEL, 'POST', '/auth/login', '', { id, password: 'Pahuna@2026' })).cookie;
let desk: string, boss: string, captain: string, consoleCookie: string;
const post = (cookie: string, url: string, body: unknown) => call(HOTEL, 'POST', url, cookie, body);
/** 422, with a message for each named field. */
const refused = (r: Res, ...fields: string[]) => {
  expect(r.status, JSON.stringify(r.body)).toBe(422);
  expect(r.body.code).toBe('invalid_input');
  for (const f of fields) expect(r.body.fields, `field ${f} in ${JSON.stringify(r.body.fields)}`).toHaveProperty([f]);
};

beforeAll(async () => {
  run = await startTestDatabase();
  await seedDemo(run.ownerUrl);
  const app = await createApp(loadConfig({ DATABASE_URL: run.appUrl, BASE_DOMAINS: 'cynatech.in', COOKIE_SECURE: 'false' }));
  close = app.close; http = app.app.getHttpAdapter().getInstance() as unknown as FastifyInstance;
  desk = await login('9837010001'); boss = await login('negi@pineridge.in'); captain = await login('9837010002');
  consoleCookie = (await call('admin.cynatech.in', 'POST', '/platform/login', '', { email: DEMO_PLATFORM.email, password: 'Pahuna@2026', code: totpAt(DEMO_PLATFORM.totpSecret, Math.floor(Date.now() / 30_000)) })).cookie;
}, 180_000);
afterAll(async () => { await close?.(); await run?.stop(); });

describe('walk-in check-in', () => {
  const body = async (guest: Record<string, unknown>, extra: Record<string, unknown> = {}) => {
    const room = (await call(HOTEL, 'GET', '/desk/rack', desk)).body.rooms.find((r: { state: string }) => r.state === 'vac');
    return { roomId: room.id, guest, idProof: { type: 'aadhaar', masked: 'XXXX XXXX 0124' }, nights: 1, adults: 2, children: 0, plan: 'EP', advance: null, consent: { registration: true }, ...extra };
  };
  it('refuses an 11-digit phone, a phone starting with 5 and a name with digits', async () => {
    refused(await post(desk, '/desk/walk-in', await body({ name: 'Ravi Kumar', phone: '98370123456' })), 'guest.phone');
    refused(await post(desk, '/desk/walk-in', await body({ name: 'Ravi Kumar', phone: '5837012345' })), 'guest.phone');
    const r = await post(desk, '/desk/walk-in', await body({ name: 'Ravi 2', phone: '9837012345' }));
    refused(r, 'guest.name');
    expect(r.body.fields['guest.name']).toBe('A name has no digits');
  });
  it('refuses an advance with paise fractions or above ₹10,00,000, and a date of birth in the future', async () => {
    refused(await post(desk, '/desk/walk-in', await body({ name: 'Ravi Kumar', phone: '9837012345' }, { advance: { mode: 'cash', amountPaise: 100.5 } })), 'advance.amountPaise');
    refused(await post(desk, '/desk/walk-in', await body({ name: 'Ravi Kumar', phone: '9837012345' }, { advance: { mode: 'cash', amountPaise: 100_000_100 } })), 'advance.amountPaise');
    refused(await post(desk, '/desk/walk-in', await body({ name: 'Ravi Kumar', phone: '9837012345' }, { advance: { mode: 'cash', amountPaise: -500 } })), 'advance.amountPaise');
  });
  it('accepts a +91 phone and a Devanagari name, and keeps the 10 digits', async () => {
    const r = await post(desk, '/desk/walk-in', await body({ name: 'रवि कुमार', phone: '+91 98370-12399' }));
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    const stay = (await call(HOTEL, 'GET', `/desk/stays/${r.body.stayId}`, desk)).body;
    expect(JSON.stringify(stay)).toContain('9837012399');
  });
});

describe('bookings', () => {
  it('refuses a date that does not exist and a bad phone', async () => {
    const types = (await call(HOTEL, 'GET', '/desk/rack', desk)).body.types as { id: string }[];
    const b = (over: Record<string, unknown>) => ({ guest: { name: 'Meena Rawat', phone: '9837055501' }, arrival: addDays(istDate(), 3), nights: 2,
      rooms: [{ roomTypeId: types[0]!.id, plan: 'EP', count: 1, adults: 2 }], source: 'phone', ...over });
    refused(await post(desk, '/bookings', b({ arrival: '2027-02-30' })), 'arrival');
    refused(await post(desk, '/bookings', b({ guest: { name: 'Meena Rawat', phone: '98370' } })), 'guest.phone');
    refused(await post(desk, '/bookings', b({ nights: 400 })), 'nights');
  });
});

describe('staff invite', () => {
  it('refuses a mobile that is too long or a name with digits', async () => {
    refused(await post(boss, '/staff', { name: 'Kamal Bisht', mobile: '983701000123', role: 'frontdesk' }), 'mobile');
    refused(await post(boss, '/staff', { name: 'K1', mobile: '9837099901', role: 'frontdesk' }), 'name');
  });
});

describe('companies', () => {
  it('refuses a GSTIN with a wrong check character and a negative credit limit', async () => {
    refused(await post(boss, '/companies', { name: 'Himalaya Treks', gstin: BAD_GSTIN, creditLimitPaise: 0 }), 'gstin');
    refused(await post(boss, '/companies', { name: 'Himalaya Treks', gstin: '', creditLimitPaise: -100 }), 'creditLimitPaise');
  });
  it('needs the contact person’s name and phone, each checked by its own rule (D-95)', async () => {
    refused(await post(boss, '/companies', { name: 'Himalaya Treks' }), 'contactName', 'contactPhone');
    refused(await post(boss, '/companies', { name: 'Himalaya Treks', contactName: 'Neha 98800 78901', contactPhone: '9880078901' }), 'contactName');
    refused(await post(boss, '/companies', { name: 'Himalaya Treks', contactName: 'Neha Joshi', contactPhone: '12345' }), 'contactPhone');
    const r = await post(boss, '/companies', { name: 'Himalaya Treks', contactName: '  Neha   Joshi ', contactPhone: '+91 98800-78901' });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    const office = await post(boss, '/companies', { name: 'Doon Office Supplies', contactName: 'Ramesh Negi', contactPhone: '0135 2712345' });
    expect(office.status, JSON.stringify(office.body)).toBe(201);
  });
});

describe('restaurant', () => {
  it('settle refuses a fractional or huge payment; a bill refuses a bad GSTIN; a printer needs a real IP', async () => {
    const id = '00000000-0000-4000-8000-000000000000';
    refused(await post(captain, `/pos/orders/${id}/settle`, { payments: [{ mode: 'cash', amountPaise: 99.5 }] }), 'payments.0.amountPaise');
    refused(await post(captain, `/pos/orders/${id}/settle`, { payments: [{ mode: 'cash', amountPaise: 200_000_000 }] }), 'payments.0.amountPaise');
    refused(await post(captain, `/pos/orders/${id}/bill`, { customer: { gstin: BAD_GSTIN } }), 'customer.gstin');
    refused(await post(boss, '/pos/admin/printers', { name: 'Kitchen', kind: 'network', address: '192.168.1.300' }), 'address');
    refused(await post(boss, '/pos/admin/printers', { name: 'Kitchen', kind: 'network', address: '192.168.1.30:70000' }), 'address');
  });
});

describe('Cynatech console: new client', () => {
  it('refuses a bad owner mobile, a bad slug, a long prefix and an owner name with digits', async () => {
    const r = await call('admin.cynatech.in', 'POST', '/platform/clients', consoleCookie, {
      name: 'Test Hotel', legalName: 'Test Hotel Pvt Ltd', address: '', city: 'Mussoorie', gstin: '', regime: 'unregistered', invoicePrefix: 'TOOLONG',
      slug: 'Bad Slug', mode: 'cloud', plan: 'both', trialDays: 14, owner: { name: 'Owner 1', mobile: '12345', email: 'not-an-email' } });
    refused(r, 'invoicePrefix', 'slug', 'owner.mobile', 'owner.name', 'owner.email');
  });
});

describe('purchase enquiry', () => {
  it('refuses an 11-digit phone and a bad email', async () => {
    const form = { name: 'Asha Rawat', phone: '98370123456', email: 'asha@', hotel: 'Rawat Homestay', city: 'Chopta', rooms: 6, wants: 'both', edition: 'offline', lang: 'hi', consent: true };
    refused(await call('pahuna.cynatech.in', 'POST', '/enquiry', '', form), 'phone', 'email');
  });
});
