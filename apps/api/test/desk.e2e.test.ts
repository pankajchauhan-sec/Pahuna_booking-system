/**
 * S1 end to end: the rack, a walk-in with a masked Aadhaar, a laundry charge, checkout with a Delhi company's GSTIN
 * → a numbered tax invoice with CGST + SGST and the reason. Real HTTP, real PostgreSQL, the demo hotels.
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
const PW = 'Pahuna@2026';
type Res = { status: number; body: any }; // eslint-disable-line @typescript-eslint/no-explicit-any
async function call(site: string, method: 'GET' | 'POST', url: string, cookie: string, body?: unknown): Promise<Res> {
  const headers: Record<string, string> = { host: `${site}.cynatech.in`, cookie };
  if (method !== 'GET') headers['x-pahuna'] = '1';
  const r = await http.inject({ method, url, headers, ...(body !== undefined ? { payload: body as object } : {}) });
  return { status: r.statusCode, body: r.body ? JSON.parse(r.body) : null };
}
async function login(site: string, id: string) {
  const r = await http.inject({ method: 'POST', url: '/auth/login', headers: { host: `${site}.cynatech.in`, 'x-pahuna': '1' }, payload: { id, password: PW } });
  if (r.statusCode !== 200) throw new Error(`login ${id}: ${r.statusCode} ${r.body}`);
  return ([] as string[]).concat(r.headers['set-cookie'] ?? []).map(c => c.split(';')[0]!).find(c => c.startsWith('pahuna_sid='))!;
}
const today = istDate(), fy = financialYear(today);
let desk: string, boss: string;
const rack = async (site = 'pineridge', c = desk) => (await call(site, 'GET', '/desk/rack', c)).body;
const room = async (no: string, site = 'pineridge', c = desk) => (await rack(site, c)).rooms.find((r: { number: string }) => r.number === no);
const walkIn = (roomId: string, extra: Record<string, unknown> = {}) => ({
  roomId, guest: { name: 'Rohit Bisht', phone: '98370 55501', city: 'Dehradun' }, idProof: { type: 'aadhaar', masked: 'XXXX XXXX 0124' },
  nights: 2, adults: 2, children: 0, plan: 'EP', advance: { mode: 'upi', amountPaise: 409_500 }, consent: { registration: true, marketing: false }, ...extra,
});

beforeAll(async () => {
  run = await startTestDatabase();
  await seedDemo(run.ownerUrl);
  owner = createDb(run.ownerUrl, 2);
  const app = await createApp(loadConfig({ DATABASE_URL: run.appUrl, BASE_DOMAINS: 'cynatech.in', COOKIE_SECURE: 'false' }));
  close = app.close; http = app.app.getHttpAdapter().getInstance() as unknown as FastifyInstance;
  desk = await login('pineridge', '9837010001'); // Ramesh, front desk
  boss = await login('pineridge', 'negi@pineridge.in');
}, 180_000);
afterAll(async () => { await close?.(); await owner?.pool.end(); await run?.stop(); });

describe('the rack', () => {
  it('shows every room in its state tonight, with the guest and the balance', async () => {
    const r = await rack();
    expect(r.today).toBe(today);
    expect(r.rooms).toHaveLength(22);
    const count = (s: string) => r.rooms.filter((x: { state: string }) => x.state === s).length;
    expect([count('occ'), count('dueout'), count('dirty'), count('ooo'), count('arr'), count('vac')]).toEqual([5, 3, 3, 1, 1, 9]); // 203: Kavya's booking arrives today
    const r102 = r.rooms.find((x: { number: string }) => x.number === '102');
    // Anjali: 2 nights with breakfast at ₹3,200 + 5% = ₹6,720; ₹3,000 paid.
    expect(r102.stay).toMatchObject({ guest: { name: 'Anjali Rawat', idMasked: 'XXXX XXXX 2345' }, plan: 'CP', totalPaise: 672_000, paidPaise: 300_000, balancePaise: 372_000 });
    expect(r.types.map((t: { nameEn: string }) => t.nameEn)).toEqual(['Standard', 'Deluxe', 'Premium valley view', 'Suite']);
    expect(r.upiVpa).toBe('pineridge@okaxis');
  });
  it('follows the plan and the role', async () => {
    expect((await call('doondhaba', 'GET', '/desk/rack', await login('doondhaba', 'aman@doondhaba.com'))).body.code).toBe('module_not_in_plan');
    expect((await call('pineridge', 'GET', '/desk/rack', await login('pineridge', '9837010002'))).body.code).toBe('role_not_allowed'); // captain
  });
});

describe('walk-in check-in', () => {
  it('refuses a full Aadhaar number, a missing consent, a busy room and an out-of-order room', async () => {
    const r106 = await room('106');
    expect((await call('pineridge', 'POST', '/desk/walk-in', desk, walkIn(r106.id, { idProof: { type: 'aadhaar', masked: '234567890124' } }))).status).toBe(422);
    expect((await call('pineridge', 'POST', '/desk/walk-in', desk, walkIn(r106.id, { consent: { registration: false } }))).status).toBe(422);
    expect((await call('pineridge', 'POST', '/desk/walk-in', desk, walkIn((await room('102')).id))).body.code).toBe('room_taken');
    expect((await call('pineridge', 'POST', '/desk/walk-in', desk, walkIn((await room('306')).id))).body.code).toBe('room_out_of_order');
  });

  it('the price is always the owner’s list price; a price sent by the desk is ignored', async () => {
    const r = await call('pineridge', 'POST', '/desk/walk-in', desk, walkIn((await room('108')).id, { ratePaise: 100, plan: 'CP', advance: null, guest: { name: 'Price Test', phone: '9837055502' }, idProof: { type: 'driving_licence', masked: 'XXXX4567' } }));
    expect(r.status).toBe(201);
    expect((await room('108')).stay).toMatchObject({ plan: 'CP', ratePaise: 430_000 }); // Deluxe with breakfast
  });

  let stayId: string;
  it('checks a guest into room 106 for 2 nights at ₹3,900 with half paid on UPI', async () => {
    const r = await call('pineridge', 'POST', '/desk/walk-in', desk, walkIn((await room('106')).id));
    expect(r.status).toBe(201);
    stayId = r.body.stayId;
    const r106 = await room('106');
    expect(r106.state).toBe('occ');
    expect(r106.stay).toMatchObject({ departure: expect.any(String), totalPaise: 819_000, paidPaise: 409_500, balancePaise: 409_500 });
    // Stored: masked number only, and consent with its text version.
    const ids = (await owner.db.execute(sql`select masked_number, verified from id_document where masked_number like '%0124'`)).rows;
    expect(ids).toEqual([{ masked_number: 'XXXX XXXX 0124', verified: true }]);
    const all = JSON.stringify((await owner.db.execute(sql`select * from audit_event`)).rows) + JSON.stringify((await owner.db.execute(sql`select * from id_document`)).rows);
    // Record ids (UUIDs) can contain 12 digits in a row by chance; take them out, then no 12-digit number may remain.
    expect(all.replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, '')).not.toMatch(/\d{12}/);
  });

  it('adds laundry; undoing it needs a manager (or their PIN)', async () => {
    const add = await call('pineridge', 'POST', `/desk/stays/${stayId}/charges`, desk, { chargeCode: 'LAUNDRY', description: '2 shirts', quantity: 2, unitPaise: 15_000 });
    expect(add.status).toBe(201);
    const wrong = await call('pineridge', 'POST', `/desk/stays/${stayId}/charges`, desk, { chargeCode: 'LAUNDRY', quantity: 1, unitPaise: 1_500_000 });
    expect((await call('pineridge', 'POST', `/desk/lines/${wrong.body.lineId}/reverse`, desk, { reason: 'Typed ₹15,000 instead of ₹150' })).body.code).toBe('approval_needed');
    expect((await call('pineridge', 'POST', `/desk/lines/${wrong.body.lineId}/reverse`, boss, { reason: 'Typed ₹15,000 instead of ₹150' })).status).toBe(201);
    expect((await call('pineridge', 'POST', `/desk/lines/${wrong.body.lineId}/reverse`, boss, { reason: 'again' })).body.code).toBe('already_reversed');
    const f = (await call('pineridge', 'GET', `/desk/stays/${stayId}`, desk)).body;
    expect(f.lines.map((l: { kind: string; reversed: boolean }) => [l.kind, l.reversed])).toEqual([['payment', false], ['charge', false], ['charge', true], ['reversal', false]]);
    // As planned: 2 nights ₹7,800 + 5% + laundry ₹300 + 18% = ₹8,544.
    expect(f.bill.totals).toMatchObject({ taxablePaise: 810_000, cgstPaise: 22_200, sgstPaise: 22_200, grandTotalPaise: 854_400 });
    expect(f.pending).toHaveLength(2);
    // Leaving today instead: one night.
    expect(f.checkout).toMatchObject({ nights: 1, balancePaise: 444_900 - 409_500 });
  });

  it('checks out with a Delhi company GSTIN: a tax invoice from the FY series, CGST + SGST, and why', async () => {
    expect((await call('pineridge', 'POST', `/desk/stays/${stayId}/checkout`, desk, {})).body).toMatchObject({ code: 'balance_due', balancePaise: 35_400 });
    expect((await call('pineridge', 'POST', `/desk/stays/${stayId}/checkout`, desk, { payments: [{ mode: 'cash', amountPaise: 35_400 }], billTo: { name: 'Acme Travels', gstin: '07AAACR5055K1Z8' } })).status).toBe(422);
    const out = await call('pineridge', 'POST', `/desk/stays/${stayId}/checkout`, desk,
      { payments: [{ mode: 'cash', amountPaise: 35_400 }], billTo: { name: 'Acme Travels Pvt Ltd', gstin: '07aaacr5055k1z9', address: 'Connaught Place, New Delhi' } });
    expect(out.status).toBe(201);
    expect(out.body.number).toBe(`PR/${fy}/0001`);
    const inv = (await call('pineridge', 'GET', `/documents/${out.body.documentId}`, desk)).body;
    expect(inv).toMatchObject({ docType: 'tax_invoice', number: `PR/${fy}/0001`, date: today,
      recipient: { name: 'Acme Travels Pvt Ltd', gstin: '07AAACR5055K1Z9', stateCode: '07', stateName: 'Delhi' }, placeOfSupply: { code: '05', name: 'Uttarakhand' },
      totals: { taxablePaise: 420_000, cgstPaise: 12_450, sgstPaise: 12_450, igstPaise: 0, grandTotalPaise: 444_900 },
      stay: { room: '106', nights: 1, guest: 'Rohit Bisht' } });
    expect(inv.notes[0]).toMatch(/Place of supply is the property/);
    expect(inv.lines.map((l: { sac: string; rateBp: number }) => [l.sac, l.rateBp])).toEqual([['996311', 500], ['999712', 1800]]);
    expect(inv.amountInWords).toBe('Rupees Four Thousand Four Hundred Forty Nine only');
    expect(inv.payments.map((p: { mode: string; amountPaise: number }) => [p.mode, p.amountPaise])).toEqual([['upi', 409_500], ['cash', 35_400]]);
    // The room goes to housekeeping; the folio is closed for good.
    expect((await room('106')).state).toBe('dirty');
    expect((await call('pineridge', 'POST', `/desk/stays/${stayId}/charges`, desk, { chargeCode: 'LAUNDRY', quantity: 1, unitPaise: 100 })).body.code).toBe('not_in_house');
    expect((await call('pineridge', 'POST', `/desk/stays/${stayId}/checkout`, desk, {})).body.code).toBe('not_in_house');
  });
});

describe('checkouts of guests already in house', () => {
  const stayOf = async (no: string) => (await room(no)).stay.id as string;
  it('nights already posted by the night audit are not charged twice', async () => {
    const id = await stayOf('102'); // Anjali: 2 nights posted, ₹3,720 due
    const out = await call('pineridge', 'POST', `/desk/stays/${id}/checkout`, desk, { payments: [{ mode: 'upi', amountPaise: 372_000 }] });
    expect(out.body.number).toBe(`PR/${fy}/0002`);
    const inv = (await call('pineridge', 'GET', `/documents/${out.body.documentId}`, desk)).body;
    expect(inv.lines).toHaveLength(1);
    expect(inv.lines[0]).toMatchObject({ quantity: 2, unitPaise: 320_000, description: 'Room 102, Standard, with breakfast' });
    expect(inv.recipient).toMatchObject({ name: 'Anjali Rawat', gstin: null });
  });
  it('a room above ₹7,500 is taxed at 18%', async () => {
    const f = (await call('pineridge', 'GET', `/desk/stays/${await stayOf('304')}`, desk)).body; // Suite with breakfast ₹8,400
    expect(f.checkout.lines[0]).toMatchObject({ rateBp: 1800, taxablePaise: 840_000 });
    expect(f.checkout.balancePaise).toBe(840_000 + 151_200 - 900_000);
  });
  it('leaving early with a big advance: the difference is refunded and recorded', async () => {
    const id = await stayOf('207'); // Rahul: arrived today for 2 nights, paid ₹5,000; leaves today: 1 night ₹5,460
    expect((await call('pineridge', 'POST', `/desk/stays/${id}/checkout`, desk, { payments: [{ mode: 'upi', amountPaise: 46_000 }] })).status).toBe(201);
    const r105 = await stayOf('105'); // Vikram: 1 night posted ₹4,095, paid ₹4,000 → pays ₹95
    const over = await call('pineridge', 'POST', `/desk/stays/${r105}/checkout`, desk, { payments: [{ mode: 'cash', amountPaise: 100_000 }] });
    expect(over.body).toMatchObject({ code: 'refund_due', refundPaise: 100_000 - 9_500 });
    const ok = await call('pineridge', 'POST', `/desk/stays/${r105}/checkout`, desk, { payments: [{ mode: 'cash', amountPaise: 100_000 }], refundMode: 'cash' });
    expect(ok.status).toBe(201);
    const inv = (await call('pineridge', 'GET', `/documents/${ok.body.documentId}`, desk)).body;
    expect(inv.payments.at(-1)).toMatchObject({ kind: 'refund', mode: 'cash', amountPaise: 90_500 });
  });
  it('extend a stay by a night', async () => {
    const id = await stayOf('201');
    const r = await call('pineridge', 'POST', `/desk/stays/${id}/extend`, desk, { nights: 1 });
    expect(r.status).toBe(200);
    expect((await room('201')).stay.departure).toBe(r.body.departure);
  });
});

describe('rooms out of order and cleaning', () => {
  it('out of order needs an empty room; back in service goes to housekeeping first', async () => {
    expect((await call('pineridge', 'POST', `/desk/rooms/${(await room('205')).id}/out-of-order`, desk, { reason: 'AC not cooling' })).body.code).toBe('room_occupied');
    const r103 = (await room('103')).id;
    expect((await call('pineridge', 'POST', `/desk/rooms/${r103}/out-of-order`, desk, { reason: 'Window glass broken' })).status).toBe(200);
    expect((await room('103')).state).toBe('ooo');
    await call('pineridge', 'POST', `/desk/rooms/${r103}/out-of-order`, desk, { reason: null });
    expect((await room('103')).state).toBe('dirty');
    await call('pineridge', 'POST', `/desk/rooms/${r103}/clean`, desk);
    expect((await room('103')).state).toBe('vac');
  });
});

describe('other hotels', () => {
  it('a homestay without GST gets a bill of supply from its own series', async () => {
    const ritu = await login('gangaview', 'ritu.bhatt@gmail.com');
    const r4 = await room('4', 'gangaview', ritu); // Meera: arrived yesterday, Ganga view with breakfast ₹3,500, paid ₹3,500
    const f = (await call('gangaview', 'GET', `/desk/stays/${r4.stay.id}`, ritu)).body;
    expect(f.checkout).toMatchObject({ nights: 1, balancePaise: 0 });
    const out = await call('gangaview', 'POST', `/desk/stays/${r4.stay.id}/checkout`, ritu, {});
    expect(out.body.number).toBe(`GV/${fy}/0001`);
    const inv = (await call('gangaview', 'GET', `/documents/${out.body.documentId}`, ritu)).body;
    expect(inv).toMatchObject({ docType: 'bill_of_supply', totals: { cgstPaise: 0, grandTotalPaise: 350_000 } });
  });
  it('after the trial everything is view-only: the rack opens, checkout is refused', async () => {
    const deepak = await login('himalayannest', 'deepak@himalayannest.in');
    const c2 = await room('C2', 'himalayannest', deepak);
    expect(c2.state).toBe('dueout');
    expect((await call('himalayannest', 'POST', `/desk/stays/${c2.stay.id}/checkout`, deepak, { payments: [] })).status).toBe(402);
  });
  it('one hotel can’t open another hotel’s stay or invoice', async () => {
    const ritu = await login('gangaview', 'ritu.bhatt@gmail.com');
    const pineStay = (await room('205')).stay.id;
    expect((await call('gangaview', 'GET', `/desk/stays/${pineStay}`, ritu)).status).toBe(404);
    const pineDoc = (await call('pineridge', 'GET', '/documents', desk)).body.documents[0].id;
    expect((await call('gangaview', 'GET', `/documents/${pineDoc}`, ritu)).status).toBe(404);
  });
});

describe('billing', () => {
  it('lists the invoices and logs every print', async () => {
    const list = (await call('pineridge', 'GET', '/documents', desk)).body;
    expect(list.documents.map((d: { number: string }) => d.number)).toEqual([4, 3, 2, 1].map(n => `PR/${fy}/000${n}`));
    expect((await call('pineridge', 'POST', `/documents/${list.documents[0].id}/printed`, desk, { format: 'a4' })).status).toBe(204);
    const log = (await owner.db.execute(sql`select data from audit_event where action = 'document.print'`)).rows;
    expect(log).toEqual([{ data: { number: `PR/${fy}/0004`, format: 'a4' } }]);
  });
});

describe('admin: rooms & rates', () => {
  it('the owner adds a room type and rooms "401-403"; numbers can’t repeat', async () => {
    const t = await call('pineridge', 'POST', '/setup/room-types', boss, { nameEn: 'Family suite', nameHi: 'फ़ैमिली सुइट', maxGuests: 5, rates: { EP: 950_000, CP: 1_000_000, MAP: null } });
    expect(t.status).toBe(201);
    expect((await call('pineridge', 'POST', '/setup/rooms', boss, { numbers: '401-403', floor: '4', roomTypeId: t.body.id })).body.added).toEqual(['401', '402', '403']);
    expect((await call('pineridge', 'POST', '/setup/rooms', boss, { numbers: '403-404', floor: '4', roomTypeId: t.body.id })).body).toMatchObject({ code: 'rooms_exist', numbers: ['403'] });
    expect((await call('pineridge', 'POST', `/setup/room-types/${t.body.id}/remove`, boss)).body.code).toBe('type_in_use');
    expect((await rack()).rooms).toHaveLength(25);
    expect((await call('pineridge', 'GET', '/setup/rooms', desk)).status).toBe(403); // front desk can't change setup
  });
  it('the UPI ID and checkout time', async () => {
    expect((await call('pineridge', 'POST', '/setup/desk', boss, { upiVpa: 'not a upi', checkoutTime: '11:00' })).status).toBe(422);
    expect((await call('pineridge', 'POST', '/setup/desk', boss, { upiVpa: 'pineridge@okhdfcbank', checkoutTime: '10:30' })).status).toBe(200);
    expect((await rack()).checkoutTime).toBe('10:30');
  });
});
