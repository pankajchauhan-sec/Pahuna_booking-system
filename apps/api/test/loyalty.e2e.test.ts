/**
 * D-121 end to end: loyalty points earned on a paid bill, used to pay part of the next one (never counted as money),
 * taken back by a refund in proportion; points paid at the desk, never more than the bill; offers only to people who
 * said yes, with their own message and WhatsApp link, and "stop" respected.
 */
import { createDb, type Db } from '@pahuna/db';
import { seedDemo, startTestDatabase, type RunningDb } from '@pahuna/db/testing';
import { istDate, posDay } from '@pahuna/domain';
import { sql } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { loadConfig } from '../src/config.js';

let run: RunningDb, close: () => Promise<void>, http: FastifyInstance, owner: { db: Db; pool: { end(): Promise<void> } };
type Res = { status: number; body: any }; // eslint-disable-line @typescript-eslint/no-explicit-any
async function call(method: 'GET' | 'POST', url: string, cookie: string, body?: unknown): Promise<Res> {
  const headers: Record<string, string> = { host: 'pineridge.cynatech.in', cookie };
  if (method !== 'GET') headers['x-pahuna'] = '1';
  const r = await http.inject({ method, url, headers, ...(body !== undefined ? { payload: body as object } : {}) });
  return { status: r.statusCode, body: r.body ? JSON.parse(r.body) : null };
}
async function login(id: string) {
  const r = await http.inject({ method: 'POST', url: '/auth/login', headers: { host: 'pineridge.cynatech.in', 'x-pahuna': '1' }, payload: { id, password: 'Pahuna@2026' } });
  return ([] as string[]).concat(r.headers['set-cookie'] ?? []).map(c => c.split(';')[0]!).find(c => c.startsWith('pahuna_sid='))!;
}

let boss: string, captain: string, desk: string, s: { outlets: { id: string }[]; items: { id: string; nameEn: string }[] };
const dal = () => s.items.find(i => i.nameEn === 'Dal makhani')!.id;
const MEMBER = '9876500001';
async function billed(qty: number, phone: string | null) {
  const o = await call('POST', '/pos/orders', captain, { outletId: s.outlets[0]!.id, kind: 'takeaway', covers: 1 });
  expect((await call('POST', `/pos/orders/${o.body.id}/lines`, captain, { lines: [{ itemId: dal(), qty }] })).status).toBe(200);
  if (phone) expect((await call('POST', `/pos/orders/${o.body.id}/customer`, captain, { phone, name: 'Meera Bisht' })).status).toBe(200);
  const b = await call('POST', `/pos/orders/${o.body.id}/bill`, captain, {});
  expect(b.status).toBe(200);
  return { id: o.body.id as string, documentId: b.body.documentId as string, totalPaise: b.body.totalPaise as number };
}
const balance = async (phone = MEMBER) => (await call('GET', `/loyalty/member?phone=${phone}`, captain)).body.balance as number;

beforeAll(async () => {
  run = await startTestDatabase();
  await seedDemo(run.ownerUrl);
  owner = createDb(run.ownerUrl, 2);
  const app = await createApp(loadConfig({ DATABASE_URL: run.appUrl, BASE_DOMAINS: 'cynatech.in', COOKIE_SECURE: 'false' }));
  close = app.close; http = app.app.getHttpAdapter().getInstance() as unknown as FastifyInstance;
  boss = await login('negi@pineridge.in'); captain = await login('9837010002'); desk = await login('9837010001');
  s = (await call('GET', '/pos/setup', captain)).body;
}, 180_000);
afterAll(async () => { await close?.(); await owner?.pool.end(); await run?.stop(); });

describe('loyalty points', () => {
  it('only the owner sets the rules; off by default, nothing is earned', async () => {
    expect((await call('GET', '/loyalty/settings', captain)).body).toMatchObject({ on: false });
    const b = await billed(1, MEMBER);
    expect((await call('POST', `/pos/orders/${b.id}/settle`, captain, { payments: [{ mode: 'cash', amountPaise: b.totalPaise }] })).body.pointsEarned).toBe(0);
    const rules = { on: true, per100: 2, pointPaise: 100, minRedeem: 10 };
    expect((await call('POST', '/loyalty/settings', captain, rules)).status).toBe(403);
    expect((await call('POST', '/loyalty/settings', boss, rules)).status).toBe(200);
  });

  it('a paid bill earns; points pay part of the next bill and are not money; too many are refused', async () => {
    const a = await billed(4, MEMBER); // 4 × ₹240 + 5% = ₹1,008
    expect(a.totalPaise).toBe(100_800);
    expect((await call('POST', `/pos/orders/${a.id}/settle`, captain, { payments: [{ mode: 'upi', amountPaise: a.totalPaise }] })).body.pointsEarned).toBe(20);
    expect(await balance()).toBe(20);

    const b = await billed(1, MEMBER); // ₹252
    const r = await call('POST', `/pos/orders/${b.id}/settle`, captain, { payments: [{ mode: 'points', amountPaise: 1_500 }, { mode: 'cash', amountPaise: b.totalPaise - 1_500 }] });
    expect(r.status).toBe(200);
    expect(r.body.pointsEarned).toBe(4); // on the ₹237 paid in money
    expect(await balance()).toBe(20 - 15 + 4);

    const c = await billed(1, MEMBER);
    const tooMany = await call('POST', `/pos/orders/${c.id}/settle`, captain, { payments: [{ mode: 'points', amountPaise: 2_000 }, { mode: 'cash', amountPaise: c.totalPaise - 2_000 }] });
    expect(tooMany.body).toMatchObject({ code: 'points_refused' });
    const anon = await billed(1, null);
    expect((await call('POST', `/pos/orders/${anon.id}/settle`, captain, { payments: [{ mode: 'points', amountPaise: 100 }, { mode: 'cash', amountPaise: anon.totalPaise - 100 }] })).body.code).toBe('no_member');

    const today = istDate(), day = posDay();   // the restaurant's day ends at 4 am
    const col = (await call('GET', `/reports/collection?from=${day}&to=${today}`, boss)).body;
    expect(JSON.stringify(col)).not.toContain('"points"');
    const items = (await call('GET', `/reports/items?from=${day}&to=${today}`, boss)).body;
    expect(items.tables.find((t: { id: string }) => t.id === 'settlement').rows.find((x: { mode: string }) => x.mode === 'points').amount).toBe(1_500);
  });

  it('a refund takes back what the bill earned, in proportion', async () => {
    const a = await billed(4, '9876500002');
    await call('POST', `/pos/orders/${a.id}/settle`, captain, { payments: [{ mode: 'cash', amountPaise: a.totalPaise }] });
    expect(await balance('9876500002')).toBe(20);
    const line = (await call('GET', `/pos/orders/${a.id}`, captain)).body.lines[0];
    const r = await call('POST', `/pos/orders/${a.id}/refund`, boss, { items: [{ lineId: line.id, qty: 1 }], mode: 'cash', reason: 'One was cold' });
    expect(r.status).toBe(201);
    expect(await balance('9876500002')).toBe(15);
  });

  it('points at the desk: on the room bill, never more than is still to pay', async () => {
    const st = (await owner.db.execute(sql`select s.id, g.phone from stay s join booking b on b.id = s.booking_id join guest g on g.id = b.guest_id join property p on p.id = s.property_id
      where p.slug = 'pineridge' and s.status = 'in_house' and g.phone is not null limit 1`)).rows[0] as { id: string; phone: string };
    expect((await call('POST', '/loyalty/adjust', desk, { phone: st.phone, points: 100, note: 'Welcome gift' })).status).toBe(403);
    expect((await call('POST', '/loyalty/adjust', boss, { phone: st.phone, points: 100, note: 'Welcome gift' })).body.balance).toBe(100);
    const r = await call('POST', `/loyalty/stays/${st.id}/redeem`, desk, { points: 60 });
    expect(r.body).toMatchObject({ points: 60, amountPaise: 6_000 });
    const line = (await owner.db.execute(sql`select pay_mode, source, amount_paise::int as a from folio_line where id = ${r.body.lineId}`)).rows[0];
    expect(line).toEqual({ pay_mode: 'points', source: 'desk', a: 6_000 });
    expect(await balance(st.phone)).toBe(40);
    await call('POST', '/loyalty/adjust', boss, { phone: st.phone, points: 10_000_00, note: 'Test a huge balance' });
    expect((await call('POST', `/loyalty/stays/${st.id}/redeem`, desk, { points: 1_000_000 })).body.code).toBe('points_refused');
  });
});

describe('offers on WhatsApp', () => {
  it('only people who said yes; their own message and link; stop is respected', async () => {
    expect((await call('POST', '/offers/consent', captain, { phone: MEMBER, name: 'Meera Bisht', granted: true, source: 'pos' })).status).toBe(201);
    await call('POST', '/offers/consent', captain, { phone: '9876500002', granted: false, source: 'pos' });
    expect((await call('GET', '/offers/audience?who=restaurant', captain)).status).toBe(403);
    const n = (await call('GET', '/offers/audience?who=restaurant&kind=within&days=7', boss)).body;
    expect(n.count).toBe(1);
    const c = await call('POST', '/offers/campaigns', boss, { title: 'Weekend dinner', message: 'Namaste {name}! {hotel} has 15% off dinner. You have {points} points.',
      audience: { who: 'restaurant', visited: { kind: 'within', days: 7 }, minPoints: 0 } });
    expect(c.body.recipients).toBe(1);
    const one = (await call('GET', `/offers/campaigns/${c.body.id}`, boss)).body;
    expect(one.rows[0]).toMatchObject({ phone: MEMBER, stopped: false, sentAt: null });
    expect(one.rows[0].text).toMatch(/^Namaste Meera! .+ has 15% off dinner\. You have 9 points\.\n\nReply STOP/);
    expect(one.rows[0].link).toMatch(/^https:\/\/wa\.me\/919876500001\?text=Namaste%20Meera/);
    expect((await call('POST', `/offers/campaigns/${c.body.id}/sent`, boss, { phone: MEMBER })).body.ok).toBe(true);
    await call('POST', '/offers/consent', boss, { phone: MEMBER, granted: false, source: 'stop' });
    expect((await call('GET', `/offers/campaigns/${c.body.id}`, boss)).body.rows[0].stopped).toBe(true);
    expect((await call('POST', `/offers/campaigns/${c.body.id}/sent`, boss, { phone: MEMBER })).body.code).toBe('stopped');
    expect((await call('POST', '/offers/campaigns', boss, { title: 'Again', message: 'Another offer for everyone', audience: { who: 'restaurant' } })).body.code).toBe('nobody');
  });
});
