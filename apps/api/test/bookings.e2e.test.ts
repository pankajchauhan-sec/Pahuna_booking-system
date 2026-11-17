/**
 * S2 bookings end to end: advance bookings by room type, the race for the last room, choosing rooms, new dates,
 * holds, cancellations with the advance given back, and booked guests checking in.
 */
import { createDb, type Db } from '@pahuna/db';
import { seedDemo, startTestDatabase, type RunningDb } from '@pahuna/db/testing';
import { addDays, istDate } from '@pahuna/domain';
import { sql } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { loadConfig } from '../src/config.js';

let run: RunningDb, close: () => Promise<void>, http: FastifyInstance, owner: { db: Db; pool: { end(): Promise<void> } }, desk: string;
type Res = { status: number; body: any }; // eslint-disable-line @typescript-eslint/no-explicit-any
async function call(method: 'GET' | 'POST', url: string, body?: unknown, cookie = desk): Promise<Res> {
  const headers: Record<string, string> = { host: 'pineridge.cynatech.in', cookie };
  if (method !== 'GET') headers['x-pahuna'] = '1';
  const r = await http.inject({ method, url, headers, ...(body !== undefined ? { payload: body as object } : {}) });
  return { status: r.statusCode, body: r.body ? JSON.parse(r.body) : null };
}
const today = istDate(), day = (n: number) => addDays(today, n);
let T: Record<string, string>, R: Record<string, string>;
const booking = (extra: Record<string, unknown> = {}, room: Record<string, unknown> = {}) => ({
  guest: { name: 'Kiran Mehra', phone: '9876500001', city: 'Delhi' }, arrival: day(20), nights: 2, source: 'phone',
  rooms: [{ roomTypeId: T.Deluxe, plan: 'CP', count: 1, adults: 2, ...room }], ...extra,
});
const ID = { type: 'aadhaar', masked: 'XXXX XXXX 0124' }, CONSENT = { registration: true, marketing: false };

beforeAll(async () => {
  run = await startTestDatabase();
  await seedDemo(run.ownerUrl);
  owner = createDb(run.ownerUrl, 2);
  const app = await createApp(loadConfig({ DATABASE_URL: run.appUrl, BASE_DOMAINS: 'cynatech.in', COOKIE_SECURE: 'false' }));
  close = app.close; http = app.app.getHttpAdapter().getInstance() as unknown as FastifyInstance;
  const r = await http.inject({ method: 'POST', url: '/auth/login', headers: { host: 'pineridge.cynatech.in', 'x-pahuna': '1' }, payload: { id: '9837010001', password: 'Pahuna@2026' } });
  desk = ([] as string[]).concat(r.headers['set-cookie'] ?? []).map(c => c.split(';')[0]!).find(c => c.startsWith('pahuna_sid='))!;
  const tape = (await call('GET', '/bookings/tape')).body;
  T = Object.fromEntries(tape.types.map((t: { nameEn: string; id: string }) => [t.nameEn, t.id]));
  R = Object.fromEntries(tape.rooms.map((x: { number: string; id: string }) => [x.number, x.id]));
}, 180_000);
afterAll(async () => { await close?.(); await owner?.pool.end(); await run?.stop(); });

describe('the tape chart', () => {
  it('shows rooms, stays with and without rooms, and rooms free per night', async () => {
    const t = (await call('GET', `/bookings/tape?from=${today}&days=14`)).body;
    expect(t.rooms).toHaveLength(22);
    const unassigned = t.stays.filter((s: { roomId: string | null }) => !s.roomId);
    expect(unassigned.map((s: { guest: string }) => s.guest)).toEqual(expect.arrayContaining(['Amit Saxena', 'Sanjay Sharma', 'Gaurav Thakur']));
    // Standard: 4 rooms; tonight Anjali (leaving today, still here tonight) + the Sharma family's 2 rooms → 1 free.
    expect(t.free[T.Standard!][today]).toBe(1);
    expect(t.stays.find((s: { guest: string }) => s.guest === 'Gaurav Thakur').status).toBe('hold');
  });
  it('front desk can open it; a captain can’t', async () => {
    const cap = await http.inject({ method: 'POST', url: '/auth/login', headers: { host: 'pineridge.cynatech.in', 'x-pahuna': '1' }, payload: { id: '9837010002', password: 'Pahuna@2026' } });
    const c = ([] as string[]).concat(cap.headers['set-cookie'] ?? []).map(x => x.split(';')[0]!).find(x => x.startsWith('pahuna_sid='))!;
    expect((await call('GET', '/bookings/tape', undefined, c)).body.code).toBe('role_not_allowed');
  });
});

describe('new bookings', () => {
  it('books two Deluxe rooms by type with an advance; the booking has a number', async () => {
    const r = await call('POST', '/bookings', booking({ advance: { mode: 'upi', amountPaise: 500_000 } }, { count: 2 }));
    expect(r.status).toBe(201);
    expect(r.body.ref).toBeGreaterThan(1000);
    const b = (await call('GET', `/bookings/${r.body.bookingId}`)).body;
    expect(b.stays).toHaveLength(2);
    // 2 nights with breakfast at ₹4,300 + 5% = ₹9,030 per room; the advance sits on the first room.
    expect(b.stays.map((s: { totalPaise: number; paidPaise: number; roomId: string | null }) => [s.totalPaise, s.paidPaise, s.roomId]).sort((x: number[], y: number[]) => y[1]! - x[1]!))
      .toEqual([[903_000, 500_000, null], [903_000, 0, null]]);
  });
  it('refuses a date in the past, and more rooms than are free', async () => {
    expect((await call('POST', '/bookings', booking({ arrival: day(-1) }))).status).toBe(422);
    const r = await call('POST', '/bookings', booking({ arrival: day(25) }, { roomTypeId: T.Suite, count: 4 }));
    expect(r.body).toMatchObject({ code: 'sold_out', free: 3 });
  });
  it('books at most a year ahead (D-95): day 365 is fine, day 366 is refused on the arrival field', async () => {
    expect((await call('POST', '/bookings', booking({ arrival: day(365), nights: 1, guest: { name: 'Far Ahead', phone: '9876500091' } }))).status).toBe(201);
    const r = await call('POST', '/bookings', booking({ arrival: day(366), nights: 1, guest: { name: 'Too Far', phone: '9876500092' } }));
    expect(r.status).toBe(422);
    expect(r.body).toMatchObject({ code: 'invalid_input', fields: { arrival: 'A room can be booked at most 365 days ahead' } });
  });
  it('two desks race for the last Suite: exactly one wins', async () => {
    const a = day(40);
    expect((await call('POST', '/bookings', booking({ arrival: a }, { roomTypeId: T.Suite, count: 2 }))).status).toBe(201);
    const [x, y] = await Promise.all([1, 2].map(i => call('POST', '/bookings', booking({ arrival: a, guest: { name: `Racer ${i === 1 ? 'One' : 'Two'}`, phone: `98765000${10 + i}` } }, { roomTypeId: T.Suite }))));
    expect([x!.status, y!.status].sort()).toEqual([201, 409]);
    expect([x!.body.code, y!.body.code]).toContain('sold_out');
    expect((await call('GET', `/bookings/availability?arrival=${a}&nights=2`)).body.free[T.Suite!]).toBe(0);
  });
  it('an OTA booking needs its number', async () => {
    expect((await call('POST', '/bookings', booking({ source: 'ota' }))).status).toBe(422);
    expect((await call('POST', '/bookings', booking({ source: 'ota', otaRef: 'BDC-1', arrival: day(21), guest: { name: 'Ota Guest', phone: '9876500021' } }))).status).toBe(201);
  });
});

describe('rooms and dates', () => {
  let stay: string;
  it('a booked stay gets a room of its type; the same room can’t go to two bookings', async () => {
    const b = (await call('POST', '/bookings', booking({ arrival: day(30), guest: { name: 'Room Test', phone: '9876500031' } }))).body;
    stay = (await call('GET', `/bookings/${b.bookingId}`)).body.stays[0].id;
    expect((await call('POST', `/bookings/stays/${stay}/room`, { roomId: R['301'] })).body.code).toBe('wrong_type'); // 301 is Premium
    expect((await call('POST', `/bookings/stays/${stay}/room`, { roomId: R['204'] })).status).toBe(200);
    const other = (await call('POST', '/bookings', booking({ arrival: day(31), guest: { name: 'Room Test Two', phone: '9876500032' } }, { roomId: R['204'] }))).body;
    expect(other.code).toBe('room_booked');
  });
  it('new dates are checked against what is free', async () => {
    expect((await call('POST', `/bookings/stays/${stay}/dates`, { arrival: day(33), nights: 3 })).body).toMatchObject({ arrival: day(33), departure: day(36) });
    // Fill every Deluxe on day(50), then try to move there.
    expect((await call('POST', '/bookings', booking({ arrival: day(50), nights: 1, guest: { name: 'Big Group', phone: '9876500033' } }, { count: 8 }))).status).toBe(201);
    expect((await call('POST', `/bookings/stays/${stay}/dates`, { arrival: day(50), nights: 1 })).body.code).toBe('sold_out');
  });
  it('new dates can’t move a booking more than a year ahead', async () => {
    const r = await call('POST', `/bookings/stays/${stay}/dates`, { arrival: day(366), nights: 1 });
    expect(r.status).toBe(422);
    expect(r.body.fields.arrival).toBe('A room can be booked at most 365 days ahead');
    expect((await call('POST', `/bookings/stays/${stay}/dates`, { arrival: day(365), nights: 1 })).body).toMatchObject({ arrival: day(365), departure: day(366) });
  });
});

describe('holds, cancellations, no-shows', () => {
  it('a hold is confirmed with an advance', async () => {
    const h = (await call('POST', '/bookings', booking({ holdHours: 6, arrival: day(22), guest: { name: 'Hold Guest', phone: '9876500041' } }))).body;
    expect((await call('GET', `/bookings/${h.bookingId}`)).body.status).toBe('hold');
    expect((await call('POST', `/bookings/${h.bookingId}/confirm`, { advance: { mode: 'cash', amountPaise: 200_000 } })).status).toBe(200);
    expect((await call('GET', `/bookings/${h.bookingId}`)).body).toMatchObject({ status: 'confirmed', stays: [{ status: 'confirmed', paidPaise: 200_000 }] });
  });
  it('an expired hold no longer counts as sold', async () => {
    await owner.db.execute(sql`update stay set hold_expires_at = now() - interval '1 minute' where status = 'hold'`);
    const t = (await call('GET', `/bookings/tape?from=${day(3)}&days=7`)).body; // Gaurav's Premium hold was on day(3)
    expect(t.free[T['Premium valley view']!][day(3)]).toBe(7);
  });
  it('cancelling gives the advance back, and the room is free again', async () => {
    const b = (await call('POST', '/bookings', booking({ arrival: day(23), advance: { mode: 'upi', amountPaise: 300_000 }, guest: { name: 'Cancel Guest', phone: '9876500051' } }))).body;
    const before = (await call('GET', `/bookings/availability?arrival=${day(23)}&nights=2`)).body.free[T.Deluxe!];
    expect((await call('POST', `/bookings/${b.bookingId}/cancel`, { reason: 'Plans changed' })).body).toMatchObject({ code: 'refund_due', refundPaise: 300_000 });
    expect((await call('POST', `/bookings/${b.bookingId}/cancel`, { reason: 'Plans changed', refundMode: 'upi' })).status).toBe(200);
    expect((await call('GET', `/bookings/availability?arrival=${day(23)}&nights=2`)).body.free[T.Deluxe!]).toBe(before + 1);
    expect((await call('GET', `/bookings/${b.bookingId}`)).body).toMatchObject({ status: 'cancelled', stays: [{ status: 'cancelled', paidPaise: 0 }] });
  });
  it('a no-show can’t be marked before the arrival day', async () => {
    const b = (await call('POST', '/bookings', booking({ arrival: day(24), guest: { name: 'Later Guest', phone: '9876500061' } }))).body;
    expect((await call('POST', `/bookings/${b.bookingId}/cancel`, { reason: 'Did not come', noShow: true })).body.code).toBe('not_due');
  });
});

describe('booked guests arrive', () => {
  const rackRoom = async (no: string) => (await call('GET', '/desk/rack')).body.rooms.find((r: { number: string }) => r.number === no);
  it('the rack shows today’s arrivals; checking in uses the chosen room', async () => {
    const rack = (await call('GET', '/desk/rack')).body;
    expect(rack.arrivals.map((a: { guest: { name: string } }) => a.guest.name)).toEqual(expect.arrayContaining(['Kavya Reddy', 'Amit Saxena', 'Sanjay Sharma']));
    const kavya = (await rackRoom('203')).arriving;
    expect((await rackRoom('203')).state).toBe('arr');
    const r = await call('POST', `/desk/stays/${kavya.id}/check-in`, { roomId: R['203'], guest: { name: 'Kavya Reddy', city: 'Hyderabad' }, idProof: ID, adults: 2, children: 0, consent: CONSENT });
    expect(r.status).toBe(200);
    expect((await rackRoom('203')).state).toBe('occ');
    expect((await rackRoom('203')).stay).toMatchObject({ guest: { name: 'Kavya Reddy' }, paidPaise: 430_000 });
  });
  it('a booking by type gets its room at check-in, of the right type only', async () => {
    const amit = (await call('GET', '/desk/rack')).body.arrivals.find((a: { guest: { name: string } }) => a.guest.name === 'Amit Saxena');
    const body = { roomId: R['104'], guest: { name: 'Amit Saxena', city: 'Delhi' }, idProof: ID, adults: 2, children: 0, consent: CONSENT };
    expect((await call('POST', `/desk/stays/${amit.id}/check-in`, body)).body.code).toBe('wrong_type');
    expect((await call('POST', `/desk/stays/${amit.id}/check-in`, { ...body, roomId: R['206'] })).status).toBe(200);
  });
  it('a walk-in can’t take a room that booked guests still need', async () => {
    // Standard tonight: 1 free (the Sharmas' 2 rooms are booked but not yet given a room).
    const w = (no: string, phone: string) => call('POST', '/desk/walk-in', { roomId: R[no], guest: { name: 'Walk Guest', phone }, idProof: ID, nights: 1, adults: 1, children: 0, plan: 'EP', advance: null, consent: CONSENT });
    expect((await w('101', '9876500071')).status).toBe(201);
    expect((await w('104', '9876500072')).body.code).toBe('sold_out');
  });
});
