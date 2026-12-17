/**
 * S17 end to end: the leak report's new lines (KOTs never billed, orders closed at ₹0 after the KOT, early checkouts
 * with no refund, bills printed twice with who and how much), the owner's alerts and audit log, and the day lock: once
 * the night audit closes a day nothing money-related dated on or before it can be written, today's work goes on, late
 * restaurant orders move to the next open day, and the night audit still runs day after day.
 */
import { createDb, withTenant, type Db } from '@pahuna/db';
import { seedDemo, startTestDatabase, type RunningDb } from '@pahuna/db/testing';
import { addDays, istDate, posDay } from '@pahuna/domain';
import { sql } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { AuditJob } from '../src/audit/audit.job.js';
import { loadConfig } from '../src/config.js';
import { ownerAlerts } from '../src/controls/owner.controller.js';

let run: RunningDb, close: () => Promise<void>, http: FastifyInstance, job: AuditJob, pine: string;
let owner: { db: Db; pool: { end(): Promise<void> } }, app: { db: Db; pool: { end(): Promise<void> } };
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
/** The database's own refusal, seen from the app's role (no API in between). */
async function dbError(q: ReturnType<typeof sql>): Promise<{ code?: string; message?: string } | null> {
  try { await withTenant(app.db, pine, tx => tx.execute(q)); return null; } catch (e) {
    const c = (e as { cause?: { code?: string; message?: string } }).cause ?? (e as { code?: string; message?: string });
    return { code: c.code, message: c.message };
  }
}

const today = istDate(), yesterday = addDays(today, -1), tomorrow = addDays(today, 1);
const at = (day: string, hhmm: string) => new Date(Date.parse(`${day}T${hhmm}:00+05:30`));
const CLOSED = 'That day is closed by the night audit. Post the correction today.';
let desk: string, boss: string, manager: string, captain: string, pooja: string;
let setup: { outlets: { id: string }[]; tables: { id: string; name: string }[]; items: { id: string; nameEn: string; pricePaise: number }[] };
const table = (n: string) => setup.tables.find(t => t.name === n)!.id;
const item = (n: string) => setup.items.find(i => i.nameEn === n)!;
const rack = async () => (await call('GET', '/desk/rack', desk)).body;
const freeRoom = async (skip: string[] = []) => (await rack()).rooms.find((r: { state: string; number: string }) => r.state === 'vac' && !skip.includes(r.number));
const walkIn = async (name: string, phone: string, extra: Record<string, unknown> = {}) => {
  const r = await freeRoom();
  const res = await call('POST', '/desk/walk-in', desk, { roomId: r.id, guest: { name, phone }, idProof: { type: 'aadhaar', masked: 'XXXX XXXX 0124' }, nights: 1, adults: 2, children: 0,
    plan: 'EP', advance: null, consent: { registration: true }, ...extra });
  if (res.status !== 201) throw new Error(`walk-in failed: ${JSON.stringify(res.body)}`);
  return { stayId: res.body.stayId as string, room: r.number as string };
};
const order = async (tableName: string, lines: { itemId: string; qty: number }[]) => {
  const o = (await call('POST', '/pos/orders', captain, { outletId: setup.outlets[0]!.id, kind: 'dine_in', tableId: table(tableName) })).body.id as string;
  expect((await call('POST', `/pos/orders/${o}/lines`, captain, { lines })).status).toBe(200);
  return o;
};
const approval = () => ({ approverId: pooja, pin: '1234' });

beforeAll(async () => {
  run = await startTestDatabase();
  pine = (await seedDemo(run.ownerUrl)).properties.pineridge!;
  owner = createDb(run.ownerUrl, 2); app = createDb(run.appUrl, 2);
  const a = await createApp(loadConfig({ DATABASE_URL: run.appUrl, BASE_DOMAINS: 'cynatech.in', COOKIE_SECURE: 'false' }));
  close = a.close; http = a.app.getHttpAdapter().getInstance() as unknown as FastifyInstance; job = a.app.get(AuditJob);
  desk = await login('9837010001'); boss = await login('negi@pineridge.in'); manager = await login('9837010000'); captain = await login('9837010002');
  pooja = (await call('GET', '/approvers', desk)).body.approvers.find((x: { name: string }) => x.name === 'Pooja Negi').id;
  setup = (await call('GET', '/pos/setup', captain)).body;
}, 180_000);
afterAll(async () => { await close?.(); await owner?.pool.end(); await app?.pool.end(); await run?.stop(); });

const leaks = async (from = yesterday, to = today) => (await call('GET', `/reports/leaks?from=${from}&to=${to}`, boss)).body.sections;
let unbilled: string, earlyStay: string;

describe('the leak report: the gaps closed in S17', () => {
  it('food the kitchen had that was on no bill when its day ended: who sent it, when, how much, a link to the order', async () => {
    const dal = item('Dal makhani');
    unbilled = await order('3', [{ itemId: dal.id, qty: 2 }]);
    // The KOT went to the kitchen last night and the order is still open this morning.
    await owner.db.execute(sql`update kot set business_date = ${addDays(posDay(), -1)}::date, created_at = now() - interval '26 hours' where order_id = ${unbilled}`);
    const row = (await leaks(addDays(posDay(), -1))).unbilledKots.find((r: { link: { id: string } }) => r.link?.id === unbilled);
    expect(row).toMatchObject({ amountPaise: 2 * dal.pricePaise, reason: 'Still open, no bill', link: { kind: 'order', id: unbilled }, what: expect.stringMatching(/^Order #\d+ · table 3$/) });
    expect(row.by).toBeTruthy();
    expect(row.at).toBeTruthy();
    // Today's own KOTs are not a leak yet: the day hasn't ended (the demo's table 4 is eating now).
    expect((await leaks(today, today)).unbilledKots.some((r: { what: string }) => r.what.endsWith('table 4'))).toBe(false);
  });

  it('an order closed at ₹0 after the kitchen had its food', async () => {
    const naan = item('Butter naan');
    const o = await order('5', [{ itemId: naan.id, qty: 3 }]);
    const line = (await call('GET', `/pos/orders/${o}`, captain)).body.lines[0].id;
    expect((await call('POST', `/pos/lines/${line}/cancel`, captain, { reason: 'Guest walked out', approval: approval() })).status).toBe(200);
    expect((await call('POST', `/pos/orders/${o}/cancel`, captain)).status).toBe(200);
    const row = (await leaks()).zeroClosed.find((r: { id: string }) => r.id === o);
    expect(row).toMatchObject({ amountPaise: 3 * naan.pricePaise, reason: 'Cancelled after the KOT', link: { kind: 'order', id: o } });
    expect(row.by).toBeTruthy();
  });

  it('an early checkout: the advance was more than the bill and no refund was recorded', async () => {
    const g = await walkIn('Left Early', '9837077901', { nights: 3, advance: { mode: 'cash', amountPaise: 3_000_000 } });
    earlyStay = g.stayId;
    const f = (await call('GET', `/desk/stays/${g.stayId}`, desk)).body;
    const adv = f.lines.find((l: { kind: string }) => l.kind === 'payment').id;
    // The advance is "undone" instead of refunded: on the books the guest never paid it.
    expect((await call('POST', `/desk/lines/${adv}/reverse`, desk, { reason: 'Guest left early', approval: approval() })).status).toBe(201);
    const due = (await call('GET', `/desk/stays/${g.stayId}`, desk)).body.checkout.balancePaise;
    const out = await call('POST', `/desk/stays/${g.stayId}/checkout`, desk, { payments: [{ mode: 'cash', amountPaise: due }] });
    expect(out.status).toBe(201);
    const total = (await call('GET', `/documents/${out.body.documentId}`, desk)).body.totals.grandTotalPaise;
    const row = (await leaks()).earlyCheckouts.find((r: { id: string }) => r.id === g.stayId);
    expect(row).toMatchObject({ amountPaise: 3_000_000 - total, link: { kind: 'stay', id: g.stayId }, what: expect.stringContaining(`Room ${g.room} · Left Early · left 2 nights early`) });
    expect(row.reason).toMatch(/no refund recorded/);
    expect(row.by).toBeTruthy();
    const kept = (await owner.db.execute(sql`select booked_departure::text as b, departure::text as d from stay where id = ${g.stayId}`)).rows[0];
    expect(kept).toEqual({ b: addDays(today, 3), d: tomorrow });
  });

  it('a bill printed twice: who printed it last, its amount, and the order', async () => {
    const o = await order('6', [{ itemId: item('Butter naan').id, qty: 1 }]);
    const b = (await call('POST', `/pos/orders/${o}/bill`, captain, {})).body;
    for (let i = 0; i < 2; i++) expect((await call('POST', `/pos/documents/${b.documentId}/printed`, captain, { format: 'r80' })).status).toBe(204);
    const row = (await leaks()).reprints.find((r: { id: string }) => r.id === b.documentId);
    expect(row).toMatchObject({ times: 1, amountPaise: b.totalPaise, link: { kind: 'order', id: o } });
    expect(row.by).toBeTruthy();
    expect((await call('POST', `/pos/orders/${o}/settle`, captain, { payments: [{ mode: 'cash', amountPaise: b.totalPaise }] })).status).toBe(200);
  });

  it('owner and manager only', async () => {
    expect((await call('GET', '/reports/leaks', manager)).status).toBe(200);
    expect((await call('GET', '/reports/leaks', desk)).body.code).toBe('role_not_allowed');
  });
});

describe("the owner's alerts", () => {
  it('the limit for discounts and refunds is set in Admin → Controls', async () => {
    const c = (await call('GET', '/admin/controls', boss)).body;
    expect(c.alertAmountPaise).toBe(200_000);
    expect((await call('POST', '/admin/controls', boss, { discountPctDesk: 10, cashTolerancePaise: 10_000, kotCancelApproval: true, alertAmountPaise: 150_000 })).status).toBe(200);
    expect((await call('GET', '/admin/controls', boss)).body.alertAmountPaise).toBe(150_000);
    // An older screen without the field still saves, and keeps the limit.
    expect((await call('POST', '/admin/controls', boss, { discountPctDesk: 10, cashTolerancePaise: 10_000, kotCancelApproval: true })).status).toBe(200);
    expect((await call('GET', '/admin/controls', boss)).body.alertAmountPaise).toBe(150_000);
  });

  it('today: a big discount, cash short, food unbilled for 2 hours, the leak report, a missed night audit, dirty rooms after check-in time', async () => {
    const g = await walkIn('Big Discount', '9837077902');
    expect((await call('POST', `/desk/stays/${g.stayId}/discounts`, desk, { chargeCode: 'ROOM', amountPaise: 160_000, reason: 'Friend of the owner', approval: approval() })).status).toBe(201);
    expect((await call('POST', '/shifts/open', desk, { openingPaise: 100_000 })).status).toBe(201);
    expect((await call('POST', '/shifts/close', desk, { counts: { 100: 5 }, note: 'Short at close', approval: approval() })).status).toBe(200);

    const r = await call('GET', '/owner/alerts', boss);
    expect(r.status).toBe(200);
    const by = (k: string) => r.body.alerts.find((a: { key: string }) => a.key === k);
    expect(r.body.limitPaise).toBe(150_000);
    expect(by('bigMoney').items.find((i: { link: { id: string } }) => i.link?.id === g.stayId)).toMatchObject({ amountPaise: 160_000, what: expect.stringMatching(/^Discount/) });
    expect(by('cashShort')).toMatchObject({ tone: 'danger', count: 1, amountPaise: 50_000 });
    expect(by('unbilledKots').items.find((i: { id: string }) => i.id === unbilled)).toMatchObject({ link: { kind: 'order', id: unbilled } });
    expect(by('leaks').items.map((i: { id: string }) => i.id)).toEqual(expect.arrayContaining(['zeroClosed', 'earlyCheckouts', 'reprints']));

    // At 1 pm: the demo's night audit is behind (it closed only up to the day before yesterday), and the room the
    // early guest left is still dirty and empty.
    const a = await withTenant(app.db, pine, tx => ownerAlerts(tx, at(today, '13:00')));
    expect(a.alerts.find(x => x.key === 'nightAudit')).toMatchObject({ tone: 'danger', items: [{ id: yesterday }] });
    const earlyRoom = (await owner.db.execute(sql`select r.number from stay s join room r on r.id = s.room_id where s.id = ${earlyStay}`)).rows[0] as { number: string };
    expect(a.alerts.find(x => x.key === 'dirtyRooms')!.items.map(i => i.what.split(' · ')[0])).toContain(`Room ${earlyRoom.number}`);
    // At 9 am it is too early to worry about dirty rooms.
    expect((await withTenant(app.db, pine, tx => ownerAlerts(tx, at(today, '09:00')))).alerts.some(x => x.key === 'dirtyRooms')).toBe(false);
  });

  it('owner and manager only', async () => {
    expect((await call('GET', '/owner/alerts', manager)).status).toBe(200);
    expect((await call('GET', '/owner/alerts', desk)).status).toBe(403);
    expect((await call('GET', '/owner/alerts', captain)).status).toBe(403);
  });
});

describe('the audit log for the owner', () => {
  it('who, what, when, and before → after; filters by staff, kind of action and words; read-only; owner and manager only', async () => {
    const free = setup.tables.find(t => t.name === '7')!.id;
    expect((await call('POST', `/pos/orders/${unbilled}/move`, captain, { tableId: free })).status).toBe(200);
    const all = (await call('GET', `/owner/audit-log?from=${today}`, boss)).body;
    expect(all.total).toBeGreaterThan(5);
    const moved = all.entries.find((e: { action: string }) => e.action === 'pos.table_moved');
    expect(moved).toMatchObject({ changes: [{ field: '', before: '3', after: '7' }], who: expect.any(String), at: expect.any(String) });
    const folio = (await call('GET', `/owner/audit-log?from=${today}&action=folio`, boss)).body;
    expect(folio.entries.length).toBeGreaterThan(0);
    expect(folio.entries.every((e: { action: string }) => e.action.startsWith('folio.'))).toBe(true);
    const deskId = all.staff.find((s: { role: string }) => s.role === 'frontdesk').id;
    const mine = (await call('GET', `/owner/audit-log?from=${today}&staff=${deskId}`, boss)).body;
    expect(mine.entries.length).toBeGreaterThan(0);
    expect((await call('GET', `/owner/audit-log?from=${today}&q=Friend%20of%20the%20owner`, boss)).body.entries[0]).toMatchObject({ action: 'folio.discount' });
    expect((await call('GET', '/owner/audit-log', manager)).status).toBe(200);
    expect((await call('GET', '/owner/audit-log', desk)).status).toBe(403);
    expect((await call('GET', '/owner/audit-log?action=DROP%20TABLE', boss)).status).toBe(422);
  });
});

describe('the day lock', () => {
  let inHouse: string, billedUnpaid: { order: string; doc: string; total: number }, running: string, creditLater: { doc: string };
  it('the night audit closes yesterday; anything dated yesterday is refused by the database itself', async () => {
    expect((await job.runFor(pine, at(today, '09:00'))).map(r => r.date)).toEqual([yesterday]);
    expect((await call('GET', '/audit', boss)).body.auditedThrough).toBe(yesterday);
    inHouse = (await walkIn('Day Lock Guest', '9837077903')).stayId;
    const folio = (await owner.db.execute(sql`select f.id, s.created_by from folio f join (select id, checked_in_by as created_by from stay) s on s.id = f.stay_id where f.stay_id = ${inHouse}`)).rows[0] as { id: string; created_by: string };
    // A payment, a charge and a void dated yesterday.
    const pay = await dbError(sql`insert into folio_line (property_id, folio_id, stay_id, kind, description, business_date, unit_paise, amount_paise, pay_mode, source, created_by)
      values (${pine}, ${folio.id}, ${inHouse}, 'payment', 'Back-dated', ${yesterday}::date, 1000, 1000, 'cash', 'desk', ${folio.created_by})`);
    expect(pay).toEqual({ code: 'PHDAY', message: CLOSED });
    expect((await dbError(sql`insert into folio_line (property_id, folio_id, stay_id, kind, charge_code, description, business_date, unit_paise, amount_paise, source, created_by)
      values (${pine}, ${folio.id}, ${inHouse}, 'charge', 'LAUNDRY', 'Back-dated', ${yesterday}::date, 1000, 1000, 'desk', ${folio.created_by})`))?.code).toBe('PHDAY');
    const charge = (await call('POST', `/desk/stays/${inHouse}/charges`, desk, { chargeCode: 'LAUNDRY', quantity: 1, unitPaise: 20_000 })).body.lineId;
    expect((await dbError(sql`insert into folio_line (property_id, folio_id, stay_id, kind, charge_code, description, business_date, quantity, unit_paise, amount_paise, reverses_id, reason, source, created_by)
      values (${pine}, ${folio.id}, ${inHouse}, 'reversal', 'LAUNDRY', 'Back-dated void', ${yesterday}::date, 1, -20000, -20000, ${charge}, 'back-dated', 'desk', ${folio.created_by})`))?.code).toBe('PHDAY');
  });

  it("today's work goes on: a payment, a void with a manager, a checkout", async () => {
    expect((await call('POST', `/desk/stays/${inHouse}/payments`, desk, { mode: 'upi', amountPaise: 50_000 })).status).toBe(201);
    const line = (await call('POST', `/desk/stays/${inHouse}/charges`, desk, { chargeCode: 'LAUNDRY', quantity: 1, unitPaise: 10_000 })).body.lineId;
    expect((await call('POST', `/desk/lines/${line}/reverse`, desk, { reason: 'Wrong room', approval: approval() })).status).toBe(201);
    const g = await walkIn('Checks Out Today', '9837077904');
    const due = (await call('GET', `/desk/stays/${g.stayId}`, desk)).body.checkout.balancePaise;
    expect((await call('POST', `/desk/stays/${g.stayId}/checkout`, desk, { payments: [{ mode: 'card', amountPaise: due }] })).status).toBe(201);
    // Restaurant: a bill left unpaid, one to be credited later, and a table still eating when the day closes.
    const o1 = await order('1', [{ itemId: item('Butter naan').id, qty: 2 }]);
    const b1 = (await call('POST', `/pos/orders/${o1}/bill`, captain, {})).body;
    billedUnpaid = { order: o1, doc: b1.documentId, total: b1.totalPaise };
    const o2 = await order('2', [{ itemId: item('Butter naan').id, qty: 1 }]);
    creditLater = { doc: (await call('POST', `/pos/orders/${o2}/bill`, captain, {})).body.documentId };
    running = await order('8', [{ itemId: item('Dal makhani').id, qty: 1 }]);
  });

  it('once today is closed: postings, voids and credit notes dated today are refused with a clear message; corrections go to the open day', async () => {
    expect((await job.runFor(pine, at(tomorrow, '05:00'))).map(r => r.date)).toEqual([today]);
    const pay = await call('POST', `/desk/stays/${inHouse}/payments`, desk, { mode: 'cash', amountPaise: 10_000 });
    expect(pay).toEqual({ status: 409, body: { code: 'day_closed', message: CLOSED } });
    const line = (await call('GET', `/desk/stays/${inHouse}`, desk)).body.lines.find((l: { kind: string; chargeCode: string; reversed: boolean }) => l.kind === 'charge' && l.chargeCode === 'LAUNDRY' && !l.reversed).id;
    expect((await call('POST', `/desk/lines/${line}/reverse`, desk, { reason: 'Back-dated void', approval: approval() })).body.code).toBe('day_closed');
    expect((await call('POST', `/documents/${creditLater.doc}/credit-note`, manager, { reason: 'Wrong table' })).body.code).toBe('day_closed');
    // A closed day's bill can't be changed underneath (discount, items) …
    expect((await dbError(sql`update pos_order set discount_paise = 100 where id = ${billedUnpaid.order}`))?.code).toBe('PHDAY');
    expect((await dbError(sql`update pos_line set cancelled_at = now(), cancelled_by = created_by, cancel_reason = 'gone' where order_id = ${billedUnpaid.order}`))?.code).toBe('PHDAY');
    // … but it can still be paid.
    expect((await call('POST', `/pos/orders/${billedUnpaid.order}/settle`, captain, { payments: [{ mode: 'cash', amountPaise: billedUnpaid.total }] })).status).toBe(200);
  });

  it('late-night restaurant: the table still eating moved to the next day, and so does a new order; both bill normally', async () => {
    const r = (await owner.db.execute(sql`select business_date::text as d from pos_order where id = ${running}`)).rows[0] as { d: string };
    expect(r.d).toBe(tomorrow);
    const b = await call('POST', `/pos/orders/${running}/bill`, captain, {});
    expect(b.status).toBe(200);
    expect((await call('GET', `/pos/documents/${b.body.documentId}`, captain)).body.date).toBe(tomorrow);
    expect((await call('POST', `/pos/orders/${running}/settle`, captain, { payments: [{ mode: 'upi', amountPaise: b.body.totalPaise }] })).status).toBe(200);
    const late = await order('1', [{ itemId: item('Butter naan').id, qty: 1 }]);
    expect(((await owner.db.execute(sql`select business_date::text as d from pos_order where id = ${late}`)).rows[0] as { d: string }).d).toBe(tomorrow);
  });

  it('the night audit runs on the next day too, and its numbers include the late bill', async () => {
    const r = await job.runFor(pine, at(addDays(today, 2), '05:00'));
    expect(r.map(x => x.date)).toEqual([tomorrow]);
    expect(r[0]!.nightsPosted).toBeGreaterThanOrEqual(1);
    const k = (await owner.db.execute(sql`select fnb_revenue::text as f from day_kpi where property_id = ${pine} and business_date = ${tomorrow}`)).rows[0] as { f: string };
    expect(Number(k.f)).toBeGreaterThan(0);
    expect((await call('GET', '/audit', boss)).body.auditedThrough).toBe(tomorrow);
    expect((await job.runFor(pine, at(addDays(today, 2), '05:00'))).length).toBe(0);
  });
});
