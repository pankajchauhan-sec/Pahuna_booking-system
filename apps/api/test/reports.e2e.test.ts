/**
 * S8 end to end: a day of real work at Hotel Pine Ridge (check-ins, payments, a refund, an undone payment, checkouts
 * with GST invoices, a company on credit and its credit note, restaurant bills settled and posted to a room, a cancelled
 * KOT item), then every report is read back and its numbers checked against the database: collection = the payment
 * lines, the GST register = the invoices, the tax summary = the register, GSTR-1 = the register. Another hotel never
 * sees any of it, and only owners and managers open reports.
 */
import { createDb, type Db } from '@pahuna/db';
import { seedDemo, startTestDatabase, type RunningDb } from '@pahuna/db/testing';
import { addDays, istDate, reportCsv, type ReportResult, type ReportTable } from '@pahuna/domain';
import { sql } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { loadConfig } from '../src/config.js';

let run: RunningDb, close: () => Promise<void>, http: FastifyInstance, owner: { db: Db; pool: { end(): Promise<void> } }, pine: string;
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
let desk: string, boss: string, manager: string, captain: string, dhaba: string, pooja: string;
const today = istDate(), yesterday = addDays(today, -1);
/** Restaurant payments after midnight belong to the day before (D-49), so the money checks cover yesterday and today. */
const RANGE = `from=${yesterday}&to=${today}`;
const report = async (key: string, qs = RANGE, who = boss, site = 'pineridge') => {
  const r = await call('GET', `/reports/${key}?${qs}`, who, undefined, site);
  expect(r.status, JSON.stringify(r.body)).toBe(200);
  return r.body as ReportResult;
};
const tbl = (r: ReportResult, id: string) => r.tables.find(t => t.id === id)!;
const sumOf = (t: ReportTable, k: string) => t.rows.reduce((a, x) => a + Number(x[k] ?? 0), 0);
const room = async (no: string) => (await call('GET', '/desk/rack', desk)).body.rooms.find((r: { number: string }) => r.number === no);
const walkIn = async (roomNo: string, name: string, phone: string, extra: Record<string, unknown> = {}) => {
  const r = await call('POST', '/desk/walk-in', desk, { roomId: (await room(roomNo)).id, guest: { name, phone }, idProof: { type: 'aadhaar', masked: 'XXXX XXXX 0124' }, nights: 1, adults: 2,
    children: 0, plan: 'EP', advance: null, consent: { registration: true }, ...extra });
  if (!r.body?.stayId) throw new Error(`walk-in to ${roomNo} failed: ${JSON.stringify(r.body)}`);
  return r.body.stayId as string;
};
const q1 = async <T = Record<string, unknown>>(s: ReturnType<typeof sql>) => (await owner.db.execute(s)).rows[0] as T;

beforeAll(async () => {
  run = await startTestDatabase();
  pine = (await seedDemo(run.ownerUrl)).properties.pineridge!;
  owner = createDb(run.ownerUrl, 2);
  const app = await createApp(loadConfig({ DATABASE_URL: run.appUrl, BASE_DOMAINS: 'cynatech.in', COOKIE_SECURE: 'false' }));
  close = app.close; http = app.app.getHttpAdapter().getInstance() as unknown as FastifyInstance;
  desk = await login('9837010001'); boss = await login('negi@pineridge.in'); manager = await login('9837010000'); captain = await login('9837010002');
  dhaba = await login('aman@doondhaba.com', 'doondhaba');
  pooja = (await call('GET', '/approvers', desk)).body.approvers.find((a: { name: string }) => a.name === 'Pooja Negi').id;

  // ---- the day's work --------------------------------------------------------------------------------
  // 1. A walk-in with a cash advance, pays the rest by UPI, checks out: a GST invoice.
  const a = await walkIn('101', 'Report Guest One', '9837066601', { advance: { mode: 'cash', amountPaise: 200_000 } });
  const billA = (await call('GET', `/desk/stays/${a}`, desk)).body.bill.totals.grandTotalPaise as number;
  expect((await call('POST', `/desk/stays/${a}/checkout`, desk, { payments: [{ mode: 'upi', amountPaise: billA - 200_000 }] })).status).toBe(201);
  // 2. A guest who paid too much: the change goes back as a refund at checkout.
  const b = await walkIn('104', 'Report Guest Two', '9837066602', { advance: { mode: 'card', amountPaise: 500_000 } });
  expect((await call('POST', `/desk/stays/${b}/checkout`, desk, { refundMode: 'cash' })).status).toBe(201);
  // 3. A payment typed wrong and undone (manager's PIN); a laundry discount (manager approves).
  const c = await walkIn('106', 'Report Guest Three', '9837066603');
  const wrong = (await call('POST', `/desk/stays/${c}/payments`, desk, { mode: 'cash', amountPaise: 999_900 })).body.lineId;
  expect((await call('POST', `/desk/lines/${wrong}/reverse`, desk, { reason: 'Typed an extra 9', approval: { approverId: pooja, pin: '1234' } })).status).toBe(201);
  await call('POST', `/desk/stays/${c}/charges`, desk, { chargeCode: 'LAUNDRY', quantity: 1, unitPaise: 50_000 });
  expect((await call('POST', `/desk/stays/${c}/discounts`, desk, { chargeCode: 'LAUNDRY', amountPaise: 20_000, reason: 'Stain not removed', approval: { approverId: pooja, pin: '1234' } })).status).toBe(201);
  // 4. A company on credit: checkout on account, the company pays by bank, then a credit note.
  const co = (await call('POST', '/companies', boss, { name: 'Garhwal Tours Pvt Ltd', gstin: '07AAACR5055K1Z9', contactName: 'Mohan Rawat', contactPhone: '9837055501', creditLimitPaise: 5_000_000, tdsBp: 0 })).body.id;
  const d = await walkIn('108', 'Tour Leader', '9837066604');
  const inv = await call('POST', `/desk/stays/${d}/checkout`, desk, { companyId: co });
  expect(inv.status).toBe(201);
  const owed = (await call('GET', `/companies/${co}`, desk)).body.owedPaise as number;
  expect((await call('POST', `/companies/${co}/payments`, desk, { amountPaise: 100_000, mode: 'bank', reference: 'NEFT 1' })).status).toBe(201);
  expect(owed).toBeGreaterThan(100_000);
  // 5. Restaurant: one bill paid by card, one posted to a room, an item cancelled from the kitchen with a reason.
  const setup = (await call('GET', '/pos/setup', captain)).body;
  const item = (en: string) => setup.items.find((x: { nameEn: string }) => x.nameEn === en).id;
  const table = (n: string) => setup.tables.find((x: { name: string }) => x.name === n).id;
  const o1 = (await call('POST', '/pos/orders', captain, { outletId: setup.outlets[0].id, kind: 'dine_in', tableId: table('5'), covers: 2 })).body.id;
  const sent = (await call('POST', `/pos/orders/${o1}/lines`, captain, { lines: [{ itemId: item('Dal makhani'), qty: 2 }, { itemId: item('Butter naan'), qty: 4 }, { itemId: item('Masala chai'), qty: 2 }] })).body;
  expect(sent.kots.length).toBeGreaterThan(0);
  const chai = (await call('GET', `/pos/orders/${o1}`, captain)).body.lines.find((l: { name: { en: string } }) => l.name.en === 'Masala chai');
  expect((await call('POST', `/pos/lines/${chai.id}/cancel`, captain, { reason: 'Guest changed mind', approval: { approverId: pooja, pin: '1234' } })).status).toBe(200);
  const bill1 = (await call('POST', `/pos/orders/${o1}/bill`, captain, {})).body;
  expect((await call('POST', `/pos/orders/${o1}/settle`, captain, { payments: [{ mode: 'card', amountPaise: bill1.totalPaise }] })).status).toBe(200);
  const inHouse = setup.inHouse.find((x: { room: string }) => x.room === '105').id;
  const o2 = (await call('POST', '/pos/orders', captain, { outletId: setup.outlets[0].id, kind: 'dine_in', tableId: table('6'), covers: 1 })).body.id;
  await call('POST', `/pos/orders/${o2}/lines`, captain, { lines: [{ itemId: item('Dal makhani'), qty: 1 }] });
  expect((await call('POST', `/pos/orders/${o2}/post-to-room`, captain, { stayId: inHouse })).status).toBe(200);
  // The credit note last (it needs no money to move).
  expect((await call('POST', `/documents/${inv.body.documentId}/credit-note`, manager, { reason: 'Wrong company billed' })).status).toBe(201);
}, 240_000);
afterAll(async () => { await close?.(); await owner?.pool.end(); await run?.stop(); });

describe('who opens reports', () => {
  it('owners and managers only; each report needs its module', async () => {
    expect((await call('GET', `/reports/collection?${RANGE}`, desk)).body.code).toBe('role_not_allowed');
    expect((await call('GET', `/reports/collection?${RANGE}`, captain)).body.code).toBe('role_not_allowed');
    expect((await call('GET', `/reports/collection?${RANGE}`, manager)).status).toBe(200);
    expect((await call('GET', `/reports/occupancy?${RANGE}`, dhaba, undefined, 'doondhaba')).body.code).toBe('module_not_in_plan'); // a restaurant-only client
    expect((await call('GET', `/reports/items?${RANGE}`, dhaba, undefined, 'doondhaba')).status).toBe(200);
    expect((await call('GET', '/reports/nothing', boss)).status).toBe(404);
    expect((await call('GET', `/reports/collection?from=${today}&to=${yesterday}`, boss)).status).toBe(422);
    expect((await call('GET', `/reports/collection?from=${addDays(today, -400)}&to=${today}`, boss)).status).toBe(422);
  });
});

describe('daily collection', () => {
  it('by mode and by person both add up to the payment lines, and the payment lines are the money in the database', async () => {
    const r = await report('collection');
    const byMode = tbl(r, 'by_mode'), byStaff = tbl(r, 'by_staff'), lines = tbl(r, 'payments');
    expect(byMode.totals!.total).toBe(sumOf(lines, 'amount'));
    expect(byStaff.totals!.total).toBe(byMode.totals!.total);
    expect(byMode.totals!.cash).toBeUndefined();
    const expected = await q1<{ t: string }>(sql`select (
        coalesce((select sum(case l.kind when 'payment' then l.amount_paise when 'refund' then -l.amount_paise else case o.kind when 'refund' then -l.amount_paise else l.amount_paise end end)
          from folio_line l left join folio_line o on o.id = l.reverses_id where l.property_id = ${pine} and l.business_date between ${yesterday}::date and ${today}::date
            and l.pay_mode <> 'company' and (l.kind in ('payment', 'refund') or (l.kind = 'reversal' and o.kind in ('payment', 'refund')))), 0)
      + coalesce((select sum(amount_paise) from pos_payment where property_id = ${pine} and ((created_at at time zone 'Asia/Kolkata') - interval '4 hours')::date between ${yesterday}::date and ${today}::date), 0)
      + coalesce((select -sum(amount_paise) from ledger_entry where property_id = ${pine} and kind = 'payment' and ((created_at at time zone 'Asia/Kolkata') - interval '4 hours')::date between ${yesterday}::date and ${today}::date), 0)
      )::text as t`);
    expect(byMode.totals!.total).toBe(Number(expected.t));
    // The refund and the undone payment show as money going out; the bank receipt from the company is there.
    expect(lines.rows.some(l => l.kind === 'refund' && Number(l.amount) < 0 && l.mode === 'cash')).toBe(true);
    expect(lines.rows.some(l => l.kind === 'reversal' && l.amount === -999_900)).toBe(true);
    expect(byMode.rows.find(m => m.mode === 'bank')!.company).toBe(100_000);
    expect(byMode.rows.find(m => m.mode === 'card')!.restaurant).toBeGreaterThan(0);
    // The company's checkout moved the balance to its account: not money, listed apart.
    expect(tbl(r, 'on_account').rows.length).toBe(1);
  });
  it('the CSV opens in Excel: BOM, plain numbers (refunds negative, not a formula guard), totals last', () => {
    const t: ReportTable = { id: 'x', columns: [{ key: 'mode', type: 'enum' }, { key: 'amount', type: 'money' }], rows: [{ mode: 'cash', amount: 123_456 }, { mode: 'cash', amount: -5_000 }], totals: { mode: 'total', amount: 118_456 } };
    const csv = reportCsv(t, k => k.toUpperCase(), c => (c === 'cash' ? 'Cash' : 'Total'), ['Hotel Pine Ridge', 'Collection']);
    expect(csv.startsWith('﻿Hotel Pine Ridge\r\nCollection\r\n\r\nMODE,AMOUNT\r\nCash,1234.56\r\nCash,-50.00\r\nTotal,1184.56\r\n')).toBe(true);
  });
});

describe('GST', () => {
  it('the register is every invoice and credit note; the tax summary by rate equals the register', async () => {
    const r = await report('gst_register');
    const reg = tbl(r, 'register'), sum = tbl(r, 'tax_summary');
    const db = await q1<Record<string, string>>(sql`select count(*)::int as n, sum(taxable_paise)::text t, sum(cgst_paise)::text c, sum(sgst_paise)::text s, sum(igst_paise)::text i, sum(total_paise)::text tot
      from document where property_id = ${pine} and doc_date between ${yesterday}::date and ${today}::date`);
    expect(reg.rows.length).toBe(Number(db.n));
    expect(reg.rows.length).toBeGreaterThanOrEqual(5); // three checkouts, a restaurant bill, a credit note
    expect([reg.totals!.taxable, reg.totals!.cgst, reg.totals!.sgst, reg.totals!.igst, reg.totals!.total]).toEqual([Number(db.t), Number(db.c), Number(db.s), Number(db.i), Number(db.tot)]);
    for (const x of reg.rows) expect(Number(x.taxable) + Number(x.cgst) + Number(x.sgst) + Number(x.igst) + Number(x.nonGst) + Number(x.roundOff)).toBe(x.total);
    for (const k of ['taxable', 'cgst', 'sgst', 'igst', 'nonGst']) expect(sum.totals![k]).toBe(reg.totals![k]);
    expect(sum.rows.map(x => x.rate)).toContain('5%');
    expect(reg.rows.find(x => x.type === 'credit_note')!.total).toBeLessThan(0);
  });
  it('GSTR-1: B2B, B2CS, credit notes and the HSN summary add up to the register; documents issued are counted by series', async () => {
    const reg = tbl(await report('gst_register'), 'register');
    const r = await report('gstr1');
    expect(r.notes).toContain('gstr1_check_with_ca');
    const b2b = tbl(r, 'b2b'), b2cs = tbl(r, 'b2cs'), cdnr = tbl(r, 'cdnr'), hsn = tbl(r, 'hsn'), docs = tbl(r, 'docs');
    expect(b2b.rows.map(x => x.gstin)).toContain('07AAACR5055K1Z9');
    expect(cdnr.rows[0]).toMatchObject({ gstin: '07AAACR5055K1Z9', noteType: 'C' });
    expect(Number(cdnr.rows[0]!.taxable)).toBeGreaterThan(0); // shown as positive, as the return asks
    expect(Number(b2b.totals!.taxable) + Number(b2cs.totals!.taxable) - Number(cdnr.totals!.taxable)).toBe(reg.totals!.taxable);
    expect(hsn.totals!.taxable).toBe(reg.totals!.taxable);
    expect(Number(hsn.totals!.cgst) + Number(hsn.totals!.sgst) + Number(hsn.totals!.igst)).toBe(Number(reg.totals!.cgst) + Number(reg.totals!.sgst) + Number(reg.totals!.igst));
    expect(hsn.rows.map(x => x.sac)).toEqual(expect.arrayContaining(['996311', '996331']));
    expect(docs.totals!.total).toBe(reg.rows.length);
    expect(docs.rows.find(x => x.nature === 'Credit Note')!.total).toBe(1);
    expect(docs.totals!.cancelled).toBe(1); // the company invoice, cancelled by the credit note
  });
  it('a hotel not registered for GST gets no GSTR-1', async () => {
    const ganga = await login('ritu.bhatt@gmail.com', 'gangaview');
    const r = await call('GET', `/reports/gstr1?${RANGE}`, ganga, undefined, 'gangaview');
    if (r.status === 200) expect(r.body.notes).toEqual(['gstr1_not_registered']);
    else expect(r.body.code).toBe('runs_on_pc'); // an offline-edition hotel opens reports on its own PC
  });
});

describe('rooms', () => {
  it('occupancy: closed days from the night audit, today worked out live; totals are rates of the totals', async () => {
    const r = await report('occupancy', `from=${addDays(today, -5)}&to=${today}`);
    const days = tbl(r, 'by_day');
    expect(days.rows.length).toBe(6);
    const t = days.rows.at(-1)!;
    expect(t).toMatchObject({ date: today, state: 'open' });
    const inHouse = await q1<{ n: number }>(sql`select count(*)::int as n from stay where property_id = ${pine} and status in ('in_house', 'checked_out') and room_id is not null and arrival <= ${today}::date
      and (status = 'in_house' or coalesce((checked_out_at at time zone 'Asia/Kolkata')::date, departure) > ${today}::date)`);
    expect(t.sold).toBe(inHouse.n);
    expect(days.rows[0]).toMatchObject({ state: 'closed' }); // seeded closed days
    const sold = sumOf(days, 'sold'), avail = sumOf(days, 'available'), rev = sumOf(days, 'revenue');
    expect(days.totals).toMatchObject({ sold, available: avail, revenue: rev, occupancy: Math.round((sold / avail) * 1000) / 10, adr: Math.round(rev / sold / 100) * 100, revpar: Math.round(rev / avail / 100) * 100 }); // averages to the whole rupee
    const types = tbl(r, 'by_type');
    expect(types.rows.map(x => x.type)).toEqual(['Standard', 'Deluxe', 'Premium valley view', 'Suite']);
    expect(types.totals!.rooms).toBe(22);
  });
  it('arrivals, departures and in house for a day', async () => {
    const r = await report('frontdesk', `date=${today}`);
    const arr = tbl(r, 'arrivals'), dep = tbl(r, 'departures'), ih = tbl(r, 'in_house');
    expect(arr.rows.map(x => x.guest)).toEqual(expect.arrayContaining(['Kavya Reddy', 'Amit Saxena', 'Rahul Bhatt', 'Report Guest One']));
    expect(dep.rows.map(x => x.guest)).toEqual(expect.arrayContaining(['Report Guest One', 'Report Guest Two', 'Anjali Rawat']));
    expect(ih.rows.map(x => x.guest)).toContain('Vikram Joshi');
    expect(ih.rows.map(x => x.guest)).not.toContain('Report Guest One'); // checked out today
  });
  it('outstanding: guests in house with their balance; companies aged', async () => {
    const r = await report('outstanding', '');
    const ih = tbl(r, 'in_house');
    const n = await q1<{ n: number }>(sql`select count(*)::int as n from stay where property_id = ${pine} and status = 'in_house'`);
    expect(ih.rows.length).toBe(n.n);
    for (const x of ih.rows) expect(Number(x.billed) - Number(x.paid)).toBe(x.balance);
    const cl = tbl(r, 'city_ledger');
    const g = cl.rows.find(x => x.company === 'Garhwal Tours Pvt Ltd')!;
    expect(g.owed).toBe(Number(g.d0_30) + Number(g.d31_60) + Number(g.d61_90) + Number(g.d90_plus) + Number(g.credit));
    expect(Number(g.owed)).toBeLessThan(0); // the credit note left the company in credit after its payment
  });
  it('advances on future bookings and in-house folios', async () => {
    const r = await report('advances', '');
    expect(tbl(r, 'future').rows.map(x => x.guest)).toEqual(expect.arrayContaining(['Deepika Nair', 'Infosys offsite (Neha Joshi)']));
    expect(tbl(r, 'in_house').rows.map(x => x.guest)).toContain('Karan Mehta');
  });
  it('bookings by source, and what cancellations and no-shows cost', async () => {
    const t = await call('GET', '/desk/rack', desk);
    const type = t.body.types.find((x: { nameEn: string }) => x.nameEn === 'Deluxe').id;
    const bk = await call('POST', '/bookings', desk, { guest: { name: 'Changed Plans', phone: '9837066609' }, arrival: addDays(today, 5), nights: 2, source: 'phone', rooms: [{ roomTypeId: type, plan: 'EP', count: 1, adults: 2 }] });
    expect(bk.status).toBe(201);
    expect((await call('POST', `/bookings/${bk.body.bookingId}/cancel`, desk, { reason: 'Trip postponed' })).status).toBe(200);
    const r = await report('bookings');
    const src = tbl(r, 'by_source');
    const n = await q1<{ n: number }>(sql`select count(*)::int as n from booking where property_id = ${pine} and ((created_at at time zone 'Asia/Kolkata') - interval '4 hours')::date between ${yesterday}::date and ${today}::date`);
    expect(src.totals!.bookings).toBe(n.n);
    const lost = tbl(r, 'lost').rows.find(x => x.guest === 'Changed Plans')!;
    expect(lost).toMatchObject({ status: 'cancelled', nights: 2, source: 'phone', reason: 'Trip postponed' });
    expect(lost.lost).toBe(2 * 390_000);
  });
  it('guests: Indian and foreign, repeat guests', async () => {
    const r = await report('guests');
    const mix = tbl(r, 'mix');
    expect(mix.totals!.guests).toBeGreaterThanOrEqual(4);
    expect(sumOf(tbl(r, 'nationality'), 'guests')).toBe(mix.totals!.guests);
  });
  it('housekeeping: who cleaned what, and rooms out of order', async () => {
    const r = await report('housekeeping', `from=${addDays(today, -30)}&to=${today}`);
    expect(tbl(r, 'out_of_order').rows.map(x => x.room)).toContain('306');
  });
});

describe('controls', () => {
  it('discounts, undone payments, credit notes and cancelled food: who, who approved, why (the leak report’s own data)', async () => {
    const r = await report('exceptions', `from=${today}&to=${today}`);
    expect(tbl(r, 'discounts').rows.find(x => x.reason === 'Stain not removed')).toMatchObject({ by: 'Ramesh Thapa', approvedBy: 'Pooja Negi', amount: 20_000 });
    expect(tbl(r, 'reversals').rows.find(x => x.reason === 'Typed an extra 9')).toMatchObject({ approvedBy: 'Pooja Negi' });
    expect(tbl(r, 'credit_notes').rows[0]).toMatchObject({ reason: 'Wrong company billed', by: 'Pooja Negi' });
    expect(tbl(r, 'cancelled_food').rows[0]).toMatchObject({ reason: 'Guest changed mind', approvedBy: 'Pooja Negi' });
    const leaks = (await call('GET', `/reports/leaks?from=${today}&to=${today}`, boss)).body.sections;
    expect(tbl(r, 'discounts').rows.length).toBe(leaks.discounts.length);
  });
});

describe('restaurant', () => {
  it('item-wise, by category and outlet agree; hourly sales add up to the outlets; settlement by mode', async () => {
    const r = await report('items');
    const it_ = tbl(r, 'by_item'), cat = tbl(r, 'by_category'), out = tbl(r, 'by_outlet'), hr = tbl(r, 'hourly'), st = tbl(r, 'settlement');
    expect(it_.rows.find(x => x.item === 'Dal makhani')!.qty).toBe(3);
    expect(it_.rows.find(x => x.item === 'Masala chai')).toBeUndefined(); // cancelled
    expect(cat.totals!.amount).toBe(it_.totals!.amount);
    expect(out.totals!.gross).toBe(it_.totals!.amount);
    expect(hr.totals!.net).toBe(out.totals!.net);
    expect(st.rows.find(x => x.mode === 'card')!.amount).toBeGreaterThan(0);
    expect(st.rows.find(x => x.mode === 'room')!.bills).toBe(1);
    expect((await report('items', `${RANGE}&lang=hi`)).tables[0]!.rows.map(x => x.item)).toContain('दाल मखनी');
  });
  it('KOT cancellations with reason and approver; prep times from the kitchen display', async () => {
    const r = await report('kot');
    expect(tbl(r, 'cancelled').rows[0]).toMatchObject({ item: 'Masala chai', qty: 2, reason: 'Guest changed mind', approvedBy: 'Pooja Negi', by: 'Sunil Rana' });
    expect(tbl(r, 'prep_station')).toBeTruthy();
  });
  it('captain sales and table turnover', async () => {
    const r = await report('captains');
    expect(tbl(r, 'by_captain').rows[0]).toMatchObject({ person: 'Sunil Rana', orders: 2 });
    const t5 = tbl(r, 'tables').rows.find(x => x.table === '5')!;
    expect(t5).toMatchObject({ orders: 1, covers: 2 });
  });
});

describe('staff activity', () => {
  it('the audit log by person and action; no secrets, masked IDs only', async () => {
    const all = await report('activity');
    const log = tbl(all, 'log');
    expect(log.rows.length).toBeGreaterThan(5);
    expect(JSON.stringify(log.rows)).not.toMatch(/\d{12}|password|pin_hash/i);
    const opts = (await call('GET', '/reports/options', boss)).body;
    const ramesh = opts.staff.find((s: { name: string }) => s.name === 'Ramesh Thapa').id;
    const mine = tbl(await report('activity', `${RANGE}&staff=${ramesh}&action=folio`), 'log');
    expect(mine.rows.length).toBeGreaterThan(0);
    expect(mine.rows.every(x => x.person === 'Ramesh Thapa' && String(x.action).startsWith('folio.'))).toBe(true);
    expect(opts.actions).toEqual(expect.arrayContaining(['folio', 'stay']));
  });
});

describe('one hotel never sees another', () => {
  it("Doon Dhaba's reports show only Doon Dhaba (row-level security), even for the same dates", async () => {
    const col = await report('collection', RANGE, dhaba, 'doondhaba');
    expect(tbl(col, 'payments').rows).toEqual([]);
    expect(tbl(col, 'by_mode').totals!.total).toBe(0);
    expect(tbl(await report('gst_register', RANGE, dhaba, 'doondhaba'), 'register').rows).toEqual([]);
    expect(tbl(await report('items', RANGE, dhaba, 'doondhaba'), 'by_item').rows).toEqual([]);
    expect(tbl(await report('exceptions', RANGE, dhaba, 'doondhaba'), 'discounts').rows).toEqual([]);
    expect(tbl(await report('activity', RANGE, dhaba, 'doondhaba'), 'log').rows.every(x => x.person === 'Aman Chauhan' || x.person === 'night audit')).toBe(true);
    expect(tbl(await report('outstanding', '', dhaba, 'doondhaba'), 'city_ledger').rows).toEqual([]);
    expect((await call('GET', '/reports/options', dhaba, undefined, 'doondhaba')).body.staff.map((s: { name: string }) => s.name)).toEqual(['Aman Chauhan']);
  });
});
