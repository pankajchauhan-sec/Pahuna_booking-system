/**
 * S15 end to end: cash received and the change; a bill on a company's account or a customer's due (manager's PIN),
 * the company's statement, collecting a due in parts, and the reports (on credit, never counted twice); a delivery
 * order from the kitchen to the door, with the delivery charge taxed on the bill and the address on it; the
 * customer's visit history by mobile.
 */
import { createDb, type Db } from '@pahuna/db';
import { seedDemo, startTestDatabase, type RunningDb } from '@pahuna/db/testing';
import { posDay } from '@pahuna/domain';
import { sql } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { loadConfig } from '../src/config.js';

let run: RunningDb, close: () => Promise<void>, http: FastifyInstance, owner: { db: Db; pool: { end(): Promise<void> } };
type Res = { status: number; body: any }; // eslint-disable-line @typescript-eslint/no-explicit-any
async function call(method: 'GET' | 'POST', url: string, cookie: string, body?: unknown, site = 'pineridge'): Promise<Res> {
  const headers: Record<string, string> = { host: `${site}.cynatech.in`, cookie };
  if (method !== 'GET') headers['x-pahuna'] = '1';
  const r = await http.inject({ method, url, headers, ...(body !== undefined ? { payload: body as object } : {}) });
  return { status: r.statusCode, body: r.body ? JSON.parse(r.body) : null };
}
async function login(id: string, site = 'pineridge') {
  const r = await http.inject({ method: 'POST', url: '/auth/login', headers: { host: `${site}.cynatech.in`, 'x-pahuna': '1' }, payload: { id, password: 'Pahuna@2026' } });
  return ([] as string[]).concat(r.headers['set-cookie'] ?? []).map(c => c.split(';')[0]!).find(c => c.startsWith('pahuna_sid='))!;
}

let boss: string, captain: string, cook: string, pooja: { approverId: string; pin: string };
type Setup = { outlets: { id: string }[]; items: { id: string; nameEn: string }[]; tables: { id: string; name: string }[]; upi: { vpa: string | null; payee: string } };
let s: Setup;
const item = (en: string) => s.items.find(i => i.nameEn === en)!.id;
const table = (n: string) => s.tables.find(t => t.name === n)!.id;
const day = posDay();

/** A takeaway (or other) order with these items, sent to the kitchen and billed. */
async function billed(lines: { itemId: string; qty: number }[], extra: Record<string, unknown> = { kind: 'takeaway', covers: 1 }) {
  const o = await call('POST', '/pos/orders', captain, { outletId: s.outlets[0]!.id, ...extra });
  expect(o.status).toBe(201);
  expect((await call('POST', `/pos/orders/${o.body.id}/lines`, captain, { lines })).status).toBe(200);
  const b = await call('POST', `/pos/orders/${o.body.id}/bill`, captain, {});
  expect(b.status).toBe(200);
  return { id: o.body.id as string, ref: o.body.ref as number, ...(b.body as { documentId: string; number: string; totalPaise: number }) };
}

beforeAll(async () => {
  run = await startTestDatabase();
  await seedDemo(run.ownerUrl);
  owner = createDb(run.ownerUrl, 2);
  const app = await createApp(loadConfig({ DATABASE_URL: run.appUrl, BASE_DOMAINS: 'cynatech.in', COOKIE_SECURE: 'false' }));
  close = app.close; http = app.app.getHttpAdapter().getInstance() as unknown as FastifyInstance;
  boss = await login('negi@pineridge.in'); captain = await login('9837010002'); cook = await login('9837010003');
  s = (await call('GET', '/pos/setup', captain)).body;
  const p = (await call('GET', '/approvers', captain)).body.approvers.find((x: { name: string }) => x.name === 'Pooja Negi');
  pooja = { approverId: p.id, pin: '1234' };
}, 180_000);
afterAll(async () => { await close?.(); await owner?.pool.end(); await run?.stop(); });

describe('cash received and the change', () => {
  it('the customer hands over ₹500: the change is worked out, the bill is paid in cash in full, and ₹500 is kept for the shift', async () => {
    const b = await billed([{ itemId: item('Dal makhani'), qty: 1 }], { kind: 'dine_in', tableId: table('7'), covers: 2 });
    expect(b.totalPaise).toBe(25_200); // ₹240 + 5%
    expect((await call('POST', `/pos/orders/${b.id}/settle`, captain, { payments: [{ mode: 'cash', amountPaise: 25_200, tenderedPaise: 20_000 }] })).status).toBe(422);
    const r = await call('POST', `/pos/orders/${b.id}/settle`, captain, { payments: [{ mode: 'cash', amountPaise: 25_200, tenderedPaise: 50_000 }] });
    expect(r.status).toBe(200);
    expect(r.body.changePaise).toBe(24_800);
    expect((await call('GET', `/pos/orders/${b.id}`, captain)).body.payments).toEqual([{ mode: 'cash', amountPaise: 25_200, tenderedPaise: 50_000, company: null }]);
  });
  it('the POS knows the hotel’s UPI ID for the QR; the owner can set it from Admin → Restaurant too', async () => {
    expect(s.upi).toMatchObject({ payee: expect.any(String) });
    expect((await call('POST', '/pos/admin/upi', boss, { upiVpa: 'not a upi' })).status).toBe(422);
    expect((await call('POST', '/pos/admin/upi', captain, { upiVpa: 'pineridge@okaxis' })).status).toBe(403);
    expect((await call('POST', '/pos/admin/upi', boss, { upiVpa: 'pineridge@okaxis' })).status).toBe(200);
    expect((await call('GET', '/pos/setup', captain)).body.upi.vpa).toBe('pineridge@okaxis');
  });
});

describe('on credit', () => {
  let company: string, onAccount: Awaited<ReturnType<typeof billed>>, due: Awaited<ReturnType<typeof billed>>, dueId: string;
  it('a bill on a company’s account needs a manager’s PIN, and shows on the company’s statement', async () => {
    company = (await call('POST', '/companies', boss, { name: 'Garhwal Tours Pvt Ltd', contactName: 'Meena Bisht', contactPhone: '9411012345', creditLimitPaise: 0 })).body.id;
    expect((await call('GET', '/pos/companies', captain)).body.companies.some((c: { id: string }) => c.id === company)).toBe(true);
    onAccount = await billed([{ itemId: item('Butter naan'), qty: 2 }, { itemId: item('Dal makhani'), qty: 1 }]);
    const body = { payments: [{ mode: 'company', amountPaise: onAccount.totalPaise }], companyId: company };
    expect((await call('POST', `/pos/orders/${onAccount.id}/settle`, captain, { payments: body.payments })).status).toBe(422); // no company picked
    expect((await call('POST', `/pos/orders/${onAccount.id}/settle`, captain, body)).body.code).toBe('approval_needed');
    expect((await call('POST', `/pos/orders/${onAccount.id}/settle`, captain, { ...body, approval: { ...pooja, pin: '0000' } })).body.code).toBe('approval_refused');
    expect((await call('POST', `/pos/orders/${onAccount.id}/settle`, captain, { ...body, approval: pooja })).status).toBe(200);
    const st = (await call('GET', `/companies/${company}`, boss)).body;
    expect(st.owedPaise).toBe(onAccount.totalPaise);
    expect(st.entries[0]).toMatchObject({ kind: 'invoice', number: onAccount.number, amountPaise: onAccount.totalPaise });
    expect((await owner.db.execute(sql`select data from approval where action = 'pos.credit' order by id desc limit 1`)).rows[0]).toMatchObject({ data: { number: onAccount.number, to: 'Garhwal Tours Pvt Ltd' } });
    // A credit bill can't be refunded in cash.
    expect((await call('POST', `/pos/orders/${onAccount.id}/refund`, boss, { items: [{ lineId: (await call('GET', `/pos/orders/${onAccount.id}`, captain)).body.lines[0].id, qty: 1 }], mode: 'cash', reason: 'Cold food' })).body.code).toBe('on_credit');
  });
  it('a customer’s due: part cash now, the rest on their name and mobile; collected later in parts', async () => {
    due = await billed([{ itemId: item('Masala chai'), qty: 5 }]); // ₹200 + 5% = ₹210
    expect(due.totalPaise).toBe(21_000);
    const pay = { payments: [{ mode: 'cash', amountPaise: 5_000 }, { mode: 'due', amountPaise: 16_000 }], due: { name: 'Ravi Rawat', phone: '+91 98370 12345' } };
    expect((await call('POST', `/pos/orders/${due.id}/settle`, captain, { ...pay, due: { name: 'Ravi Rawat', phone: '12345' } })).status).toBe(422);
    expect((await call('POST', `/pos/orders/${due.id}/settle`, captain, pay)).body.code).toBe('approval_needed');
    expect((await call('POST', `/pos/orders/${due.id}/settle`, boss, pay)).status).toBe(200); // the owner approves by doing it
    const order = (await call('GET', `/pos/orders/${due.id}`, captain)).body;
    expect(order).toMatchObject({ status: 'settled', phone: '9837012345', guestName: 'Ravi Rawat', due: { name: 'Ravi Rawat', phone: '98370 12345', amountPaise: 16_000, paidPaise: 0 } });
    const list = (await call('GET', '/pos/dues', captain)).body.dues;
    expect(list).toHaveLength(1);
    dueId = list[0].id;
    expect(list[0]).toMatchObject({ name: 'Ravi Rawat', number: due.number, leftPaise: 16_000 });
    expect((await call('POST', `/pos/dues/${dueId}/payments`, captain, { mode: 'cash', amountPaise: 10_000 })).body).toEqual({ ok: true, leftPaise: 6_000 });
    expect((await call('POST', `/pos/dues/${dueId}/payments`, captain, { mode: 'upi', amountPaise: 7_000 })).body.code).toBe('more_than_owed');
  });
  it('reports: on credit apart, dues counted when collected, nothing twice, nothing unpaid', async () => {
    const items = (await call('GET', `/reports/items?from=${day}&to=${day}`, boss)).body;
    const set = items.tables.find((t: { id: string }) => t.id === 'settlement').rows as { mode: string; amount: number }[];
    const m = (k: string) => set.find(r => r.mode === k)?.amount ?? 0;
    expect(m('on_credit')).toBe(onAccount.totalPaise + 16_000);
    expect(m('due_cash')).toBe(10_000);
    expect(m('cash')).toBe(25_200 + 5_000);
    expect(m('unpaid')).toBe(0);
    const coll = (await call('GET', `/reports/collection?from=${day}&to=${day}`, boss)).body;
    const pays = coll.tables.find((t: { id: string }) => t.id === 'payments').rows as { mode: string; amount: number; ref: string }[];
    expect(pays.filter(p => p.mode === 'company' || p.mode === 'due')).toEqual([]);
    expect(pays.some(p => p.ref.includes('Ravi Rawat (due)') && p.amount === 10_000)).toBe(true);
    const acct = coll.tables.find((t: { id: string }) => t.id === 'on_account').rows as { amount: number }[];
    expect(acct.reduce((a, r) => a + r.amount, 0)).toBe(onAccount.totalPaise + 16_000);
    const cashRow = coll.tables.find((t: { id: string }) => t.id === 'by_mode').rows.find((r: { mode: string }) => r.mode === 'cash');
    expect(cashRow.restaurant).toBe(25_200 + 5_000 + 10_000);
    const out = (await call('GET', '/reports/outstanding', boss)).body;
    expect(out.tables.find((t: { id: string }) => t.id === 'customer_dues').rows).toEqual([expect.objectContaining({ customer: 'Ravi Rawat', bill: due.number, owed: 6_000 })]);
    expect(out.tables.find((t: { id: string }) => t.id === 'city_ledger').rows.find((r: { company: string }) => r.company === 'Garhwal Tours Pvt Ltd').owed).toBe(onAccount.totalPaise);
    // Shift cash: the due collected in cash is in the captain's drawer.
    expect((await owner.db.execute(sql`select coalesce(sum(amount_paise), 0)::int as n from pos_due_payment where mode = 'cash'`)).rows[0]).toEqual({ n: 10_000 });
    // The rest comes in; the due leaves the list.
    expect((await call('POST', `/pos/dues/${dueId}/payments`, captain, { mode: 'upi', amountPaise: 6_000 })).body.leftPaise).toBe(0);
    expect((await call('GET', '/pos/dues', captain)).body.dues).toEqual([]);
    expect((await call('GET', '/pos/dues?all=1', captain)).body.dues).toHaveLength(1);
  });
});

describe('a delivery order', () => {
  let id: string, ref: number, food = 0;
  it('needs the name, a valid mobile and the address; shows on the floor with its own KOTs', async () => {
    const base = { outletId: s.outlets[0]!.id, kind: 'delivery', guestName: 'Ravi Rawat' };
    const addr = { address: 'Flat 4, Green Park, Rajpur Road, Dehradun', landmark: 'Opposite the clock tower', chargePaise: 3_000, rider: 'Sonu', pay: 'cash' };
    expect((await call('POST', '/pos/orders', captain, { ...base, delivery: addr })).status).toBe(422);
    expect((await call('POST', '/pos/orders', captain, { ...base, phone: '1234567890', delivery: addr })).status).toBe(422);
    expect((await call('POST', '/pos/orders', captain, { ...base, phone: '9837012345' })).status).toBe(422);
    const o = await call('POST', '/pos/orders', captain, { ...base, phone: '98370 12345', delivery: addr });
    expect(o.status).toBe(201);
    ({ id, ref } = o.body);
    const k = await call('POST', `/pos/orders/${id}/lines`, captain, { lines: [{ itemId: item('Dal makhani'), qty: 2 }, { itemId: item('Butter naan'), qty: 4 }] });
    expect(k.body.kots.length).toBe(2);
    const board = (await call('GET', '/kds', cook)).body.kots.filter((x: { where: string }) => x.where === `Delivery #${ref}`);
    expect(board).toHaveLength(2);
    const fl = (await call('GET', '/pos/floor', captain)).body.orders.find((x: { id: string }) => x.id === id);
    expect(fl).toMatchObject({ kind: 'delivery', where: `Delivery #${ref}`, guestName: 'Ravi Rawat', delivery: { status: 'preparing', rider: 'Sonu', pay: 'cash', chargePaise: 3_000 } });
    food = 2 * 24_000 + 4 * 5_500;
    expect(fl.amountPaise).toBe(food + 3_000);
    expect((await call('POST', `/pos/orders/${id}/customer`, captain, { name: 'Ravi', phone: '' })).body.code).toBe('invalid_input');
    expect((await call('POST', `/pos/orders/${id}/post-to-room`, captain, { stayId: id })).body.code).toBe('not_for_delivery');
  });
  it('the bill: the delivery charge is a line taxed as the food (5%), and the address is on it', async () => {
    expect((await call('POST', `/pos/orders/${id}/delivery`, captain, { status: 'out' })).body.code).toBe('not_billed');
    const b = await call('POST', `/pos/orders/${id}/bill`, captain, {});
    expect(b.status).toBe(200);
    expect(b.body.totalPaise).toBe(Math.round(((food + 3_000) * 1.05) / 100) * 100);
    const doc = (await call('GET', `/pos/documents/${b.body.documentId}`, captain)).body;
    expect(doc.lines.find((l: { description: string }) => l.description === 'Delivery charge')).toMatchObject({ taxablePaise: 3_000, rateBp: 500, sac: '996331' });
    expect(doc.totals.taxablePaise).toBe(food + 3_000);
    expect(doc.recipient).toMatchObject({ name: 'Ravi Rawat', address: 'Flat 4, Green Park, Rajpur Road, Dehradun, Near Opposite the clock tower' });
    expect(doc.pos.delivery).toEqual({ name: 'Ravi Rawat', phone: '98370 12345', address: 'Flat 4, Green Park, Rajpur Road, Dehradun', landmark: 'Opposite the clock tower', pay: 'cash' });
  });
  it('out for delivery → delivered, one step at a time; paid in cash at the door; then it leaves the floor', async () => {
    expect((await call('POST', `/pos/orders/${id}/delivery`, captain, { status: 'delivered' })).body.code).toBe('wrong_step');
    expect((await call('POST', `/pos/orders/${id}/delivery`, captain, { status: 'out', rider: 'Monu' })).body).toEqual({ ok: true, status: 'out' });
    const total = (await call('GET', `/pos/orders/${id}`, captain)).body.totals.grandTotalPaise;
    expect((await call('POST', `/pos/orders/${id}/settle`, captain, { payments: [{ mode: 'cash', amountPaise: total, tenderedPaise: 100_000 }] })).status).toBe(200);
    // Paid but still on the road: it stays on the floor until delivered.
    expect((await call('GET', '/pos/floor', captain)).body.orders.find((x: { id: string }) => x.id === id)).toMatchObject({ delivery: { status: 'out', rider: 'Monu' } });
    expect((await call('POST', `/pos/orders/${id}/delivery`, captain, { status: 'delivered' })).status).toBe(200);
    const o = (await call('GET', `/pos/orders/${id}`, captain)).body;
    expect(o.delivery).toMatchObject({ status: 'delivered', rider: 'Monu', deliveredAt: expect.any(String) });
    expect((await call('GET', '/pos/floor', captain)).body.orders.some((x: { id: string }) => x.id === id)).toBe(false);
  });
  it('the restaurant reports count it, by order type, with the delivery charge apart', async () => {
    const items = (await call('GET', `/reports/items?from=${day}&to=${day}`, boss)).body;
    const kinds = items.tables.find((t: { id: string }) => t.id === 'by_kind').rows as { kind: string; orders: number; gross: number; delivery: number; net: number }[];
    expect(kinds.find(k => k.kind === 'delivery')).toMatchObject({ orders: 1, gross: food, delivery: 3_000, net: food + 3_000 });
    expect(kinds.find(k => k.kind === 'takeaway')?.orders).toBe(2);
  });
});

describe('the customer’s visit history', () => {
  it('by mobile: name, visits, last visit, total spent, their usual top 3; this property only; POS roles only', async () => {
    const o = (await call('POST', '/pos/orders', captain, { outletId: s.outlets[0]!.id, kind: 'takeaway', covers: 1 })).body.id;
    expect((await call('POST', `/pos/orders/${o}/customer`, captain, { name: '', phone: '98370 12345' })).status).toBe(200);
    const h = await call('GET', `/pos/customers?phone=${encodeURIComponent('+91 98370 12345')}&exclude=${o}`, captain);
    expect(h.status).toBe(200);
    const docs = (await owner.db.execute(sql`select coalesce(sum(d.total_paise), 0)::int as t from pos_order o join document d on d.id = o.document_id where o.phone = '9837012345'`)).rows[0] as { t: number };
    expect(h.body).toMatchObject({ phone: '98370 12345', name: 'Ravi Rawat', visits: 2, lastVisit: day, spentPaise: docs.t, duePaise: 0 });
    expect(h.body.top.map((x: { name: { en: string } }) => x.name.en)).toEqual(['Masala chai', 'Butter naan', 'Dal makhani']);
    expect((await call('GET', '/pos/customers?phone=12345', captain)).status).toBe(422);
    expect((await call('GET', '/pos/customers?phone=9837012345', cook)).status).toBe(403);
    const aman = await login('aman@doondhaba.com', 'doondhaba');
    expect((await call('GET', '/pos/customers?phone=9837012345', aman, undefined, 'doondhaba')).body).toMatchObject({ visits: 0, spentPaise: 0, top: [] });
  });
});
