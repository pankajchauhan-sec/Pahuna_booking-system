/**
 * S16 end to end: moving an in-house guest to another room (same type; another type with or without a manager's PIN,
 * keeping or changing the price; a room booked later or not clean is refused), splitting a checkout into two invoices
 * (each with its own GST, the advance on one of them, a company's bill on its account), and a group's master folio
 * (room nights routed there by the night audit, extras staying on the room). Real HTTP, real PostgreSQL, the demo hotel.
 */
import { createDb, seedDemo, withTenant, type Db } from '@pahuna/db';
import { startTestDatabase, type RunningDb } from '@pahuna/db/testing';
import { financialYear, istDate } from '@pahuna/domain';
import { sql } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { closeDay } from '../src/audit/night-audit.js';
import { loadConfig } from '../src/config.js';

let run: RunningDb, close: () => Promise<void>, http: FastifyInstance, owner: { db: Db; pool: { end(): Promise<void> } }, app: { db: Db; pool: { end(): Promise<void> } };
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
const today = istDate(), fy = financialYear(today);
let desk: string, boss: string, pooja: string, pine: string;
const rack = async () => (await call('GET', '/desk/rack', desk)).body;
const room = async (no: string) => (await rack()).rooms.find((r: { number: string }) => r.number === no);
const ID = { type: 'aadhaar', masked: 'XXXX XXXX 0124' }, CONSENT = { registration: true, marketing: false };
const walkIn = async (roomNo: string, name: string, phone: string, extra: Record<string, unknown> = {}) => {
  const r = await call('POST', '/desk/walk-in', desk, { roomId: (await room(roomNo)).id, guest: { name, phone }, idProof: ID, nights: 1, adults: 2, children: 0, plan: 'EP', advance: null, consent: CONSENT, ...extra });
  if (r.status !== 201) throw new Error(`walk-in ${roomNo}: ${JSON.stringify(r.body)}`);
  return r.body.stayId as string;
};
const folio = async (stayId: string) => (await call('GET', `/desk/stays/${stayId}`, desk)).body;

beforeAll(async () => {
  run = await startTestDatabase();
  pine = (await seedDemo(run.ownerUrl)).properties.pineridge!;
  owner = createDb(run.ownerUrl, 2); app = createDb(run.appUrl, 2);
  const a = await createApp(loadConfig({ DATABASE_URL: run.appUrl, BASE_DOMAINS: 'cynatech.in', COOKIE_SECURE: 'false' }));
  close = a.close; http = a.app.getHttpAdapter().getInstance() as unknown as FastifyInstance;
  desk = await login('9837010001'); boss = await login('negi@pineridge.in');
  pooja = (await call('GET', '/approvers', desk)).body.approvers.find((x: { name: string }) => x.name === 'Pooja Negi').id;
}, 180_000);
afterAll(async () => { await close?.(); await owner?.pool.end(); await app?.pool.end(); await run?.stop(); });

describe('room move after check-in', () => {
  let vikram: string;
  it('within the same type: no approval; nights already posted stay on the old room; the old room goes to housekeeping', async () => {
    vikram = (await room('105')).stay.id; // Deluxe ₹3,900, arrived yesterday (that night is posted), leaves in 2 days
    const opts = (await call('GET', `/desk/stays/${vikram}/move-options`, desk)).body;
    const numbers = opts.rooms.map((r: { number: string }) => r.number);
    expect(numbers).toContain('108');
    expect(numbers).not.toContain('202'); // dirty
    expect(numbers).not.toContain('305'); // booked from tomorrow
    expect(numbers).not.toContain('306'); // out of order
    expect(opts.rooms.find((r: { number: string }) => r.number === '108')).toMatchObject({ sameType: true, needsApproval: false });

    const r = await call('POST', `/desk/stays/${vikram}/move`, desk, { toRoomId: (await room('108')).id });
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ room: '108', ratePaise: 390_000, choice: 'same_type' });
    const rk = await rack(), r105 = rk.rooms.find((x: { number: string }) => x.number === '105'), r108 = rk.rooms.find((x: { number: string }) => x.number === '108');
    expect([r105.hk, r105.state, r105.stay]).toEqual(['dirty', 'dirty', null]);
    expect([r108.state, r108.stay.guest.name]).toEqual(['occ', 'Vikram Joshi']);
    const f = await folio(vikram);
    expect(f.lines.filter((l: { kind: string }) => l.kind === 'charge').map((l: { description: string }) => l.description)).toEqual(['Room 105, Deluxe']);
    expect(f.pending.map((l: { description: string }) => l.description)).toEqual(['Room 108, Deluxe', 'Room 108, Deluxe']);
    expect(f.stay.totalPaise).toBe(3 * 409_500);
  });

  it('to another type: a manager approves (PIN on the desk’s screen); keeping the old price is recorded as an upgrade', async () => {
    const to = (await room('206')).id; // Premium valley view, list ₹5,200
    expect((await call('POST', `/desk/stays/${vikram}/move`, desk, { toRoomId: to, keepRate: true, reason: 'Geyser noisy' })).body).toMatchObject({ code: 'approval_needed', action: 'stay.room_move' });
    expect((await call('POST', `/desk/stays/${vikram}/move`, desk, { toRoomId: to, keepRate: true, approval: { approverId: pooja, pin: '1234' } })).body.code).toBe('invalid_input'); // why?
    expect((await call('POST', `/desk/stays/${vikram}/move`, desk, { toRoomId: to, keepRate: true, reason: 'Geyser noisy', approval: { approverId: pooja, pin: '9999' } })).body.code).toBe('approval_refused');
    const r = await call('POST', `/desk/stays/${vikram}/move`, desk, { toRoomId: to, keepRate: true, reason: 'Geyser noisy', approval: { approverId: pooja, pin: '1234' } });
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ room: '206', ratePaise: 390_000, choice: 'keep_rate' });
    const f = await folio(vikram);
    expect(f.stay).toMatchObject({ roomNumber: '206', ratePaise: 390_000, roomType: { en: 'Premium valley view' } });
    expect(f.pending.map((l: { description: string; amountPaise: number }) => [l.description, l.amountPaise])).toEqual([['Room 206, Premium valley view', 390_000], ['Room 206, Premium valley view', 390_000]]);
    expect((await room('108')).hk).toBe('dirty');
    const m = (await owner.db.execute(sql`select m.rate_choice, m.old_rate_paise::int as o, m.new_rate_paise::int as n, m.reason, u.name as approver from room_move m join app_user u on u.id = m.approved_by where m.stay_id = ${vikram}`)).rows;
    expect(m).toEqual([{ rate_choice: 'keep_rate', o: 390_000, n: 390_000, reason: 'Geyser noisy', approver: 'Pooja Negi' }]);
  });

  it('refuses a room booked for one of the remaining nights, and a room not yet clean', async () => {
    const r = await call('POST', `/desk/stays/${vikram}/move`, boss, { toRoomId: (await room('305')).id, keepRate: true, reason: 'Wants a suite' });
    expect([r.status, r.body.code]).toEqual([409, 'room_booked']); // Deepika's suite from tomorrow
    expect((await call('POST', `/desk/stays/${vikram}/move`, boss, { toRoomId: (await room('202')).id, reason: 'x' })).body.code).toBe('room_not_clean');
    expect((await room('206')).stay.id).toBe(vikram); // nothing changed
  });

  it('to another type at its own price from tonight (a manager doing it approves it); the leak report and the registers show the moves', async () => {
    const s = await walkIn('106', 'Upgrade Guest', '9837077801');
    const r = await call('POST', `/desk/stays/${s}/move`, boss, { toRoomId: (await room('303')).id, keepRate: false, reason: 'Asked for the valley view' });
    expect(r.body).toMatchObject({ room: '303', ratePaise: 520_000, choice: 'new_rate' });
    const f = await folio(s);
    expect(f.lines.filter((l: { kind: string }) => l.kind === 'charge')).toEqual([]); // arrived today: nothing was posted in 106
    expect(f.pending.map((l: { amountPaise: number }) => l.amountPaise)).toEqual([520_000]);
    expect((await room('106')).hk).toBe('dirty');
    const leaks = (await call('GET', '/reports/leaks', boss)).body.sections.roomMoves;
    expect(leaks.map((l: { what: string }) => l.what)).toEqual([
      'Room 106 → 303 · Deluxe → Premium valley view · price ₹3,900 → ₹5,200',
      'Room 108 → 206 · Deluxe → Premium valley view · old price ₹3,900 kept (list ₹5,200)',
      'Room 105 → 108 · Deluxe',
    ]);
    expect(leaks[1]).toMatchObject({ approvedBy: 'Pooja Negi', reason: 'Geyser noisy', by: 'Ramesh Thapa' });
    const reg = (await call('GET', `/registers/guest?from=${today}&to=${today}`, boss)).body;
    expect(JSON.stringify(reg.rows)).toContain('105 → 108 → 206');
  });
});

describe('split bill at checkout', () => {
  it('the company pays the room and its tax, the guest the extras: two invoices in the normal series, each with its GST; the advance on the company’s bill', async () => {
    const s = await walkIn('204', 'Split Guest', '9837077802', { nights: 2, advance: { mode: 'upi', amountPaise: 409_500 } });
    await call('POST', `/desk/stays/${s}/charges`, desk, { chargeCode: 'FNB_ROOMSVC', quantity: 1, unitPaise: 65_000 });
    await call('POST', `/desk/stays/${s}/charges`, desk, { chargeCode: 'LAUNDRY', description: '2 shirts', quantity: 2, unitPaise: 15_000 });
    const advance = (await folio(s)).lines.find((l: { kind: string }) => l.kind === 'payment').id;
    const company = { billTo: { name: 'Acme Travels Pvt Ltd', gstin: '07AAACR5055K1Z9', address: 'Connaught Place, New Delhi' } };
    const plan = { bills: [company, {}], categories: { food: 1, laundry: 1 }, lines: { [advance]: 0 } };

    const pv = (await call('POST', `/desk/stays/${s}/checkout/split/preview`, desk, plan)).body;
    // A: 1 night ₹3,900 + 5% = ₹4,095, paid by the advance. B: food ₹650 + 5%, laundry ₹300 + 18% = ₹1,036.50 → ₹1,037.
    expect(pv.bills.map((b: { totals: { grandTotalPaise: number }; balancePaise: number }) => [b.totals.grandTotalPaise, b.balancePaise])).toEqual([[409_500, 0], [103_700, 103_700]]);
    expect(pv.bills[0].recipient.gstin).toBe('07AAACR5055K1Z9');
    expect((await call('POST', `/desk/stays/${s}/checkout/split/preview`, desk, { ...plan, categories: {} })).body).toMatchObject({ code: 'empty_bill', bill: 1 });

    expect((await call('POST', `/desk/stays/${s}/checkout/split`, desk, plan)).body).toMatchObject({ code: 'balance_due', bill: 1, balancePaise: 103_700 });
    const out = await call('POST', `/desk/stays/${s}/checkout/split`, desk, { ...plan, payments: [{ mode: 'cash', amountPaise: 103_700, bill: 1 }] });
    expect(out.status).toBe(201);
    expect(out.body.documents).toHaveLength(2);
    const [a, b] = out.body.documents as { number: string; documentId: string }[];
    const seq = (n: string) => Number(n.split('/').pop());
    expect(a!.number).toMatch(new RegExp(`^PR/${fy}/\\d{4}$`));
    expect(seq(b!.number)).toBe(seq(a!.number) + 1); // gap-free: one after the other

    const docs = (await owner.db.execute(sql`select bill_part, recipient_name, recipient_gstin, taxable_paise::int as t, cgst_paise::int as c, sgst_paise::int as s, igst_paise::int as i, total_paise::int as tot
      from document where stay_id = ${s} order by bill_part`)).rows;
    expect(docs).toEqual([
      { bill_part: 1, recipient_name: 'Acme Travels Pvt Ltd', recipient_gstin: '07AAACR5055K1Z9', t: 390_000, c: 9_750, s: 9_750, i: 0, tot: 409_500 },
      { bill_part: 2, recipient_name: 'Split Guest', recipient_gstin: null, t: 95_000, c: 4_325, s: 4_325, i: 0, tot: 103_700 },
    ]);
    const lines = (await owner.db.execute(sql`select d.bill_part, dl.sac, dl.rate_bp from document_line dl join document d on d.id = dl.document_id where d.stay_id = ${s} order by d.bill_part, dl.line_no`)).rows;
    expect(lines).toEqual([{ bill_part: 1, sac: '996311', rate_bp: 500 }, { bill_part: 2, sac: '996331', rate_bp: 500 }, { bill_part: 2, sac: '999712', rate_bp: 1800 }]);
    const snap = (await call('GET', `/documents/${b!.documentId}`, boss)).body;
    expect(JSON.stringify(snap)).toContain('Bill 2 of 2 for room 204');
    expect(Number((await owner.db.execute(sql`select count(*)::int as n from folio_line_bill flb join document d on d.id = flb.document_id where d.stay_id = ${s}`)).rows[0]!.n)).toBe(5);
    const r204 = await room('204');
    expect([r204.hk, r204.stay]).toEqual(['dirty', null]);
    expect((await folio(s)).stay.documentIds).toHaveLength(2);
  });

  it('a company’s bill can go to its account (city ledger); an advance put on the guest’s bill is given back from it', async () => {
    const co = await call('POST', '/companies', boss, { name: 'Himalaya Tours Pvt Ltd', gstin: '07AAACR5055K1Z9', contactName: 'Ravi Kumar', contactPhone: '9837012345' });
    expect(co.status).toBe(201);
    const s = await walkIn('208', 'Tour Leader', '9837077803', { advance: { mode: 'cash', amountPaise: 100_000 } });
    await call('POST', `/desk/stays/${s}/charges`, desk, { chargeCode: 'FNB_ROOMSVC', quantity: 1, unitPaise: 50_000 });
    const advance = (await folio(s)).lines.find((l: { kind: string }) => l.kind === 'payment').id;
    const plan = { bills: [{ companyId: co.body.id }, { refundMode: 'cash' }], categories: { food: 1 }, lines: { [advance]: 1 } };
    const out = await call('POST', `/desk/stays/${s}/checkout/split`, desk, plan);
    expect(out.status).toBe(201);
    // A: Premium ₹5,200 + 5% = ₹5,460 to the company's account. B: food ₹500 + 5% = ₹525, ₹1,000 paid → ₹475 back.
    expect(out.body.documents.map((d: { totalPaise: number }) => d.totalPaise)).toEqual([546_000, 52_500]);
    const ledger = (await owner.db.execute(sql`select e.kind, e.amount_paise::int as a from ledger_entry e where e.company_id = ${co.body.id}`)).rows;
    expect(ledger).toEqual([{ kind: 'invoice', a: 546_000 }]);
    const refund = (await owner.db.execute(sql`select l.amount_paise::int as a, l.pay_mode from folio_line l where l.stay_id = ${s} and l.kind = 'refund'`)).rows;
    expect(refund).toEqual([{ a: 47_500, pay_mode: 'cash' }]);
  });
});

describe('group booking with a master folio', () => {
  let bookingId: string, a: string, b: string, T: Record<string, string>, R: Record<string, string>;
  it('a booking of two rooms becomes a group with a payer; each room says what goes to the master', async () => {
    const tape = (await call('GET', '/bookings/tape', desk)).body;
    T = Object.fromEntries(tape.types.map((t: { nameEn: string; id: string }) => [t.nameEn, t.id]));
    R = Object.fromEntries(tape.rooms.map((x: { number: string; id: string }) => [x.number, x.id]));
    const r = await call('POST', '/bookings', desk, { guest: { name: 'Rakesh Sharma', phone: '9837077804', city: 'Meerut' }, arrival: today, nights: 2, source: 'phone',
      rooms: [{ roomTypeId: T.Deluxe, plan: 'CP', count: 1, adults: 2, roomId: R['106'] }, { roomTypeId: T.Deluxe, plan: 'CP', count: 1, adults: 2, roomId: R['105'] }] });
    expect(r.status).toBe(201);
    bookingId = r.body.bookingId;
    const bk = (await call('GET', `/bookings/${bookingId}`, desk)).body;
    expect(bk.group).toBeNull();
    [a, b] = [bk.stays.find((s: { roomNumber: string }) => s.roomNumber === '106').id, bk.stays.find((s: { roomNumber: string }) => s.roomNumber === '105').id];
    expect((await call('POST', `/bookings/${bookingId}/group`, desk, { name: 'Sharma wedding', payer: {} })).status).toBe(422);
    const g = await call('POST', `/bookings/${bookingId}/group`, desk, { name: 'Sharma wedding', payer: { billTo: { name: 'Rakesh Sharma' } }, routes: [{ stayId: a, route: 'room' }, { stayId: b, route: 'all' }] });
    expect(g.status).toBe(200);
    for (const [id, no] of [[a, '106'], [b, '105']] as const)
      expect((await call('POST', `/desk/stays/${id}/check-in`, desk, { roomId: R[no], guest: { name: 'Rakesh Sharma', city: 'Meerut' }, idProof: ID, adults: 2, children: 0, consent: CONSENT })).status).toBe(200);
    expect((await call('POST', `/bookings/${bookingId}/group/payments`, desk, { mode: 'upi', amountPaise: 200_000 })).status).toBe(201);
    const after = (await call('GET', `/bookings/${bookingId}`, desk)).body;
    expect(after.group).toMatchObject({ name: 'Sharma wedding', status: 'open', payer: { name: 'Rakesh Sharma' }, paidPaise: 200_000, pendingNights: 4 });
    // 4 nights CP ₹4,300 + 5% = ₹18,060 planned on the master; the rooms carry no nights of their own.
    expect(after.group.totals.grandTotalPaise).toBe(1_806_000);
    expect(after.stays.map((s: { totalPaise: number }) => s.totalPaise)).toEqual([0, 0]);
  });

  it('the night audit posts the routed room nights to the master; the room keeps its own extras, unless it sends everything', async () => {
    await call('POST', `/desk/stays/${a}/charges`, desk, { chargeCode: 'LAUNDRY', quantity: 1, unitPaise: 20_000 });
    await call('POST', `/desk/stays/${b}/charges`, desk, { chargeCode: 'LAUNDRY', quantity: 1, unitPaise: 10_000 });
    const result = await withTenant(app.db, pine, tx => closeDay(tx, today));
    expect(result.nightsPosted).toBeGreaterThanOrEqual(2);
    const g = (await call('GET', `/bookings/${bookingId}`, desk)).body.group;
    const charges = g.lines.filter((l: { kind: string }) => l.kind === 'charge').map((l: { chargeCode: string; room: string; amountPaise: number }) => [l.chargeCode, l.room, l.amountPaise]);
    expect(charges).toEqual(expect.arrayContaining([['ROOM_CP', '106', 430_000], ['ROOM_CP', '105', 430_000], ['LAUNDRY', '105', 10_000]]));
    expect(charges).toHaveLength(3);
    const fa = await folio(a);
    expect(fa.lines.map((l: { chargeCode: string }) => l.chargeCode)).toEqual(['LAUNDRY']);
    expect(fa.pending).toEqual([]);
    expect((await folio(b)).lines).toEqual([]);
    // A second audit of the same day posts nothing twice.
    expect((await withTenant(app.db, pine, tx => closeDay(tx, today))).nightsPosted).toBe(0);
  });

  it('each room settles its own extras; the master is settled at the end with its own invoice to the payer', async () => {
    // The test above closed today; the real clock is still today, and a closed day takes no invoice (S17 day lock).
    // Reopen it, as if these checkouts happened before the night audit.
    await owner.db.execute(sql`update property_setting set audited_through = ${today}::date - 1 where property_id = ${pine}`);
    expect((await call('POST', `/bookings/${bookingId}/group/checkout`, desk, {})).body.code).toBe('rooms_open');
    const outA = await call('POST', `/desk/stays/${a}/checkout`, desk, { payments: [{ mode: 'cash', amountPaise: 23_600 }] });
    expect(outA.status).toBe(201);
    const docA = (await owner.db.execute(sql`select total_paise::int as t, (select count(*)::int from document_line l where l.document_id = d.id) as n from document d where d.id = ${outA.body.documentId}`)).rows[0];
    expect(docA).toEqual({ t: 23_600, n: 1 }); // laundry ₹200 + 18%; the room night is on the master
    const outB = await call('POST', `/desk/stays/${b}/checkout`, desk, {});
    expect(outB.body).toEqual({ documentId: null, number: null }); // everything went to the master
    // Master: 2 nights CP ₹8,600 + 5% = ₹9,030, laundry ₹100 + 18% = ₹118 → ₹9,148; ₹2,000 paid.
    expect((await call('POST', `/bookings/${bookingId}/group/checkout`, desk, {})).body).toMatchObject({ code: 'balance_due', balancePaise: 714_800 });
    const m = await call('POST', `/bookings/${bookingId}/group/checkout`, desk, { payments: [{ mode: 'card', amountPaise: 714_800 }] });
    expect(m.status).toBe(201);
    const d = (await owner.db.execute(sql`select d.total_paise::int as t, d.recipient_name, d.stay_id, f.kind, d.snapshot->'group'->>'name' as g from document d join folio f on f.id = d.folio_id where d.id = ${m.body.documentId}`)).rows[0];
    expect(d).toEqual({ t: 914_800, recipient_name: 'Rakesh Sharma', stay_id: null, kind: 'master', g: 'Sharma wedding' });
    expect((await call('GET', `/bookings/${bookingId}`, desk)).body.group).toMatchObject({ status: 'closed', balancePaise: 0, document: { number: m.body.number } });
  });
});
