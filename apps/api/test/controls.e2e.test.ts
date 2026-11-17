/**
 * S6 end to end: a manager's PIN approves on the desk's screen; discounts (a room discount drops the GST slab);
 * moving a charge to another room; a company billed on credit and paying with TDS; a credit note reopens a restaurant
 * bill; cash shifts with a counted drawer; the leak report shows all of it.
 */
import { createDb, type Db } from '@pahuna/db';
import { seedDemo, startTestDatabase, type RunningDb } from '@pahuna/db/testing';
import { financialYear, istDate } from '@pahuna/domain';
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
let desk: string, boss: string, manager: string, captain: string, pooja: string;
const room = async (no: string) => (await call('GET', '/desk/rack', desk)).body.rooms.find((r: { number: string }) => r.number === no);
const walkIn = async (roomNo: string, name: string, phone: string, extra: Record<string, unknown> = {}) => (await call('POST', '/desk/walk-in', desk, {
  roomId: (await room(roomNo)).id, guest: { name, phone }, idProof: { type: 'aadhaar', masked: 'XXXX XXXX 0124' }, nights: 1, adults: 2, children: 0, plan: 'EP', advance: null,
  consent: { registration: true }, ...extra })).body.stayId as string;
const walkInOk = async (...a: Parameters<typeof walkIn>) => { const id = await walkIn(...a); if (!id) throw new Error(`walk-in to ${a[0]} failed`); return id; };

beforeAll(async () => {
  run = await startTestDatabase();
  await seedDemo(run.ownerUrl);
  owner = createDb(run.ownerUrl, 2);
  const app = await createApp(loadConfig({ DATABASE_URL: run.appUrl, BASE_DOMAINS: 'cynatech.in', COOKIE_SECURE: 'false' }));
  close = app.close; http = app.app.getHttpAdapter().getInstance() as unknown as FastifyInstance;
  desk = await login('9837010001'); boss = await login('negi@pineridge.in'); manager = await login('9837010000'); captain = await login('9837010002');
  pooja = (await call('GET', '/approvers', desk)).body.approvers.find((a: { name: string }) => a.name === 'Pooja Negi').id;
}, 180_000);
afterAll(async () => { await close?.(); await owner?.pool.end(); await run?.stop(); });

describe("a manager's PIN", () => {
  it('approves on the desk’s own screen; a wrong PIN or a non-manager is refused; every approval is kept', async () => {
    const s = await walkInOk('101', 'Approval Test', '9837077701');
    const wrong = (await call('POST', `/desk/stays/${s}/charges`, desk, { chargeCode: 'LAUNDRY', quantity: 1, unitPaise: 900_000 })).body.lineId;
    expect((await call('POST', `/desk/lines/${wrong}/reverse`, desk, { reason: 'Typed 9000 not 90' })).body).toMatchObject({ code: 'approval_needed', action: 'folio.reverse' });
    expect((await call('POST', `/desk/lines/${wrong}/reverse`, desk, { reason: 'Typed 9000 not 90', approval: { approverId: pooja, pin: '9999' } })).body.code).toBe('approval_refused');
    const desker = (await owner.db.execute(sql`select id from app_user where mobile = '9837010001'`)).rows[0] as { id: string };
    expect((await call('POST', `/desk/lines/${wrong}/reverse`, desk, { reason: 'Typed 9000 not 90', approval: { approverId: desker.id, pin: '1234' } })).body.code).toBe('approval_refused'); // not a manager
    expect((await call('POST', `/desk/lines/${wrong}/reverse`, desk, { reason: 'Typed 9000 not 90', approval: { approverId: pooja, pin: '1234' } })).status).toBe(201);
    const a = (await owner.db.execute(sql`select a.action, a.reason, u.name as approver from approval a join app_user u on u.id = a.approved_by where a.entity_id = ${wrong}`)).rows[0];
    expect(a).toEqual({ action: 'folio.reverse', reason: 'Typed 9000 not 90', approver: 'Pooja Negi' });
    expect((await call('POST', '/admin/controls', desk, {})).status).toBe(403);
  });
});

describe('discounts', () => {
  it('within the desk’s limit needs nobody; above it, a manager. A room discount is taxed on what the guest pays (the slab drops to 5%)', async () => {
    const s = await walkInOk('305', 'Suite Guest', '9837077702'); // a ₹7,800 suite: 18% GST
    const before = (await call('GET', `/desk/stays/${s}`, desk)).body;
    expect(before.bill.lines[0].rateBp).toBe(1800);
    expect((await call('POST', `/desk/stays/${s}/discounts`, desk, { chargeCode: 'ROOM', amountPaise: 100_000, reason: 'Repeat guest' })).body.code).toBe('approval_needed'); // 12.8%
    expect((await call('POST', `/desk/stays/${s}/discounts`, desk, { chargeCode: 'ROOM', amountPaise: 40_000, reason: 'Repeat guest' })).status).toBe(201); // 5.1%
    const after = (await call('GET', `/desk/stays/${s}`, desk)).body;
    expect(after.bill.lines[0]).toMatchObject({ rateBp: 500, taxablePaise: 740_000, discountPaise: 40_000 });
    expect(after.bill.totals.grandTotalPaise).toBe(777_000); // ₹7,400 + 5%
    expect((await call('POST', `/desk/stays/${s}/discounts`, desk, { chargeCode: 'LAUNDRY', amountPaise: 100, reason: 'nothing to discount' })).body.code).toBe('discount_too_big');
  });
  it('the restaurant: a discount on the food before the bill', async () => {
    const setup = (await call('GET', '/pos/setup', captain)).body;
    const t = setup.tables.find((x: { name: string }) => x.name === '8').id, dal = setup.items.find((x: { nameEn: string }) => x.nameEn === 'Dal makhani').id;
    const o = (await call('POST', '/pos/orders', captain, { outletId: setup.outlets[0].id, kind: 'dine_in', tableId: t })).body.id;
    await call('POST', `/pos/orders/${o}/lines`, captain, { lines: [{ itemId: dal, qty: 2 }] });
    expect((await call('POST', `/pos/orders/${o}/discount`, captain, { amountPaise: 24_000, reason: 'Birthday' })).body.code).toBe('approval_needed'); // 50%
    expect((await call('POST', `/pos/orders/${o}/discount`, captain, { amountPaise: 24_000, reason: 'Birthday', approval: { approverId: pooja, pin: '1234' } })).status).toBe(200);
    const b = await call('POST', `/pos/orders/${o}/bill`, captain, {});
    expect(b.body.totalPaise).toBe(25_200); // ₹240 + 5%
    expect((await call('POST', `/pos/orders/${o}/settle`, captain, { payments: [{ mode: 'cash', amountPaise: 25_200 }] })).status).toBe(200);
  });
});

describe('moving a charge to another room', () => {
  it('is a correction on one folio and the charge on the other, with a reason and approval', async () => {
    const a = await walkInOk('206', 'Friend A', '9837077703'), b = await walkInOk('208', 'Friend B', '9837077704');
    const line = (await call('POST', `/desk/stays/${a}/charges`, desk, { chargeCode: 'LAUNDRY', quantity: 1, unitPaise: 30_000 })).body.lineId;
    expect((await call('POST', `/desk/lines/${line}/transfer`, manager, { toStayId: b, reason: 'B is paying for laundry' })).status).toBe(201);
    const fa = (await call('GET', `/desk/stays/${a}`, desk)).body, fb = (await call('GET', `/desk/stays/${b}`, desk)).body;
    expect(fa.lines.find((l: { kind: string }) => l.kind === 'reversal').description).toMatch(/Moved to room 208/);
    expect(fb.lines.find((l: { kind: string; chargeCode: string }) => l.kind === 'charge' && l.chargeCode === 'LAUNDRY')).toMatchObject({ amountPaise: 30_000, description: expect.stringMatching(/from room 206/) });
  });
});

describe('a company on credit (city ledger)', () => {
  let company: string, docId: string;
  it('checkout to the company: its GSTIN on the invoice, the balance on its account; the credit limit holds', async () => {
    company = (await call('POST', '/companies', boss, { name: 'Himalaya Traders Pvt Ltd', gstin: '07AAACR5055K1Z9', address: 'Connaught Place, Delhi', contactName: 'Neha Joshi', contactPhone: '98800 78901', creditLimitPaise: 1_000_000, tdsBp: 200 })).body.id;
    const s = await walkInOk('108', 'Sales Exec', '9837077705');
    const tooSmall = (await call('POST', '/companies', boss, { name: 'Tiny Credit Co', contactName: 'Ravi Kumar', contactPhone: '9837012345', creditLimitPaise: 100 })).body.id;
    expect((await call('POST', `/desk/stays/${s}/checkout`, desk, { companyId: tooSmall })).body.code).toBe('over_credit_limit');
    const out = await call('POST', `/desk/stays/${s}/checkout`, desk, { companyId: company });
    expect(out.status).toBe(201);
    docId = out.body.documentId;
    const inv = (await call('GET', `/documents/${docId}`, desk)).body;
    expect(inv.recipient).toMatchObject({ name: 'Himalaya Traders Pvt Ltd', gstin: '07AAACR5055K1Z9' });
    expect(inv.lines[0].cgstPaise).toBeGreaterThan(0); // a hotel room is supplied where the hotel is: CGST + SGST even for a Delhi company
    const st = (await call('GET', `/companies/${company}`, desk)).body;
    expect(st.owedPaise).toBe(inv.totals.grandTotalPaise);
    expect(st).toMatchObject({ contactName: 'Neha Joshi', contactPhone: '9880078901' });
    expect((await call('GET', '/companies', desk)).body.companies.find((c: { id: string }) => c.id === company)).toMatchObject({ contactName: 'Neha Joshi', contactPhone: '9880078901' });
  });
  it('the company pays less 2% TDS; the account is clear', async () => {
    const st = (await call('GET', `/companies/${company}`, desk)).body;
    const tds = Math.round(st.entries[0].taxablePaise * 0.02 / 100) * 100;
    expect((await call('POST', `/companies/${company}/payments`, desk, { amountPaise: st.owedPaise - tds, tdsPaise: tds + 100_000, mode: 'bank' })).body.code).toBe('more_than_owed');
    expect((await call('POST', `/companies/${company}/payments`, desk, { amountPaise: st.owedPaise - tds, tdsPaise: tds, mode: 'bank', reference: 'NEFT 4471' })).status).toBe(201);
    const after = (await call('GET', `/companies/${company}`, desk)).body;
    expect(after.owedPaise).toBe(0);
    expect(after.entries.map((e: { kind: string }) => e.kind)).toEqual(['invoice', 'payment', 'tds']);
  });
  it('a credit note against that invoice credits the company', async () => {
    const cn = await call('POST', `/documents/${docId}/credit-note`, manager, { reason: 'Billed to the wrong company' });
    expect(cn.status).toBe(201);
    expect(cn.body.number).toBe(`CPR/${financialYear(istDate())}/0001`);
    const d = (await call('GET', `/documents/${cn.body.documentId}`, manager)).body;
    expect(d.docType).toBe('credit_note');
    expect(d.totals.grandTotalPaise).toBeLessThan(0);
    expect((await call('GET', `/companies/${company}`, desk)).body.owedPaise).toBeLessThan(0); // the company is now owed back
    expect((await call('POST', `/documents/${docId}/credit-note`, manager, { reason: 'again' })).body.code).toBe('already_credited');
  });
});

describe('credit note on a restaurant bill', () => {
  it('an unpaid bill goes back to its order, to be corrected and billed again; a paid one can’t', async () => {
    const setup = (await call('GET', '/pos/setup', captain)).body;
    const t = setup.tables.find((x: { name: string }) => x.name === '7').id, naan = setup.items.find((x: { nameEn: string }) => x.nameEn === 'Butter naan').id;
    const o = (await call('POST', '/pos/orders', captain, { outletId: setup.outlets[0].id, kind: 'dine_in', tableId: t })).body.id;
    await call('POST', `/pos/orders/${o}/lines`, captain, { lines: [{ itemId: naan, qty: 4 }] });
    const b = (await call('POST', `/pos/orders/${o}/bill`, captain, {})).body;
    expect((await call('POST', `/documents/${b.documentId}/credit-note`, desk, { reason: 'Wrong table' })).body.code).toBe('approval_needed');
    const cn = await call('POST', `/documents/${b.documentId}/credit-note`, desk, { reason: 'Wrong table', approval: { approverId: pooja, pin: '1234' } });
    expect(cn.body.number).toMatch(/^CPRR\//);
    expect((await call('GET', `/pos/orders/${o}`, captain)).body).toMatchObject({ status: 'open', documentId: null });
    const again = (await call('POST', `/pos/orders/${o}/bill`, captain, {})).body;
    await call('POST', `/pos/orders/${o}/settle`, captain, { payments: [{ mode: 'upi', amountPaise: again.totalPaise }] });
    expect((await call('POST', `/documents/${again.documentId}/credit-note`, manager, { reason: 'late' })).body.code).toBe('already_paid');
  });
});

describe('cash shifts', () => {
  it('open with a float, take cash, count the drawer: small differences pass, a big shortage needs a manager', async () => {
    expect((await call('POST', '/shifts/open', desk, { openingPaise: 200_000 })).status).toBe(201);
    expect((await call('POST', '/shifts/open', desk, { openingPaise: 1 })).body.code).toBe('shift_open');
    const s = await walkInOk('303', 'Cash Payer', '9837077706');
    await call('POST', `/desk/stays/${s}/payments`, desk, { mode: 'cash', amountPaise: 100_000 });
    await call('POST', `/desk/stays/${s}/payments`, desk, { mode: 'upi', amountPaise: 50_000 }); // not in the drawer
    const mine = (await call('GET', '/shifts', desk)).body;
    expect(mine.open.expectedPaise).toBe(300_000);
    const counts = { 500: 5, 100: 4, 50: 1 }; // ₹2,950: ₹50 short, within ₹100 tolerance
    const r = await call('POST', '/shifts/close', desk, { counts, note: '' });
    expect(r.body).toEqual({ expectedPaise: 300_000, countedPaise: 295_000, variancePaise: -5_000 });
    await call('POST', '/shifts/open', desk, { openingPaise: 100_000 });
    expect((await call('POST', '/shifts/close', desk, { counts: { 100: 5 } })).body.code).toBe('approval_needed'); // ₹500 short
    expect((await call('POST', '/shifts/close', desk, { counts: { 100: 5 }, note: 'Gave change from the drawer for the taxi', approval: { approverId: pooja, pin: '1234' } })).status).toBe(200);
  });
});

describe('the leak report', () => {
  it('shows cancelled food, undone charges, discounts, credit notes and cash shortages, with who approved', async () => {
    const r = (await call('GET', '/reports/leaks', boss)).body.sections;
    expect(r.reversals.some((x: { reason: string; approvedBy: string }) => x.reason === 'Typed 9000 not 90' && x.approvedBy === 'Pooja Negi')).toBe(true);
    expect(r.discounts.map((x: { reason: string }) => x.reason)).toEqual(expect.arrayContaining(['Repeat guest', 'Birthday']));
    expect(r.creditNotes).toHaveLength(2);
    expect(r.cashShortages.map((x: { amountPaise: number }) => x.amountPaise).sort((a: number, b: number) => a - b)).toEqual([-50_000, -5_000]);
    expect((await call('GET', '/reports/leaks', desk)).body.code).toBe('role_not_allowed');
  });
});
