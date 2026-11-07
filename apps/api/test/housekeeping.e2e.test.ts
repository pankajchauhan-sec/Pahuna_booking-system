/** S2 housekeeping end to end: the supervisor's board, the housekeeper's phone, and the front desk seeing the result. */
import { createDb, type Db } from '@pahuna/db';
import { seedDemo, startTestDatabase, type RunningDb } from '@pahuna/db/testing';
import { sql } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { loadConfig } from '../src/config.js';

let run: RunningDb, close: () => Promise<void>, http: FastifyInstance, owner: { db: Db; pool: { end(): Promise<void> } };
type Res = { status: number; body: any }; // eslint-disable-line @typescript-eslint/no-explicit-any
async function call(cookie: string, method: 'GET' | 'POST', url: string, body?: unknown, site = 'pineridge'): Promise<Res> {
  const headers: Record<string, string> = { host: `${site}.cynatech.in`, cookie };
  if (method !== 'GET') headers['x-pahuna'] = '1';
  const r = await http.inject({ method, url, headers, ...(body !== undefined ? { payload: body as object } : {}) });
  return { status: r.statusCode, body: r.body ? JSON.parse(r.body) : null };
}
async function login(id: string, site = 'pineridge') {
  const r = await http.inject({ method: 'POST', url: '/auth/login', headers: { host: `${site}.cynatech.in`, 'x-pahuna': '1' }, payload: { id, password: 'Pahuna@2026' } });
  if (r.statusCode !== 200) throw new Error(`login ${id}: ${r.body}`);
  return ([] as string[]).concat(r.headers['set-cookie'] ?? []).map(c => c.split(';')[0]!).find(c => c.startsWith('pahuna_sid='))!;
}
let meena: string, kamla: string, raju: string, sita: string, desk: string, R: Record<string, string>, U: Record<string, string>;
const board = async () => (await call(meena, 'GET', '/hk/board')).body;
const rackRoom = async (no: string) => (await call(desk, 'GET', '/desk/rack')).body.rooms.find((r: { number: string }) => r.number === no);

beforeAll(async () => {
  run = await startTestDatabase();
  await seedDemo(run.ownerUrl);
  owner = createDb(run.ownerUrl, 2);
  const app = await createApp(loadConfig({ DATABASE_URL: run.appUrl, BASE_DOMAINS: 'cynatech.in', COOKIE_SECURE: 'false' }));
  close = app.close; http = app.app.getHttpAdapter().getInstance() as unknown as FastifyInstance;
  [meena, kamla, raju, sita, desk] = await Promise.all(['9837010004', '9837010015', '9837010017', '9837010016', '9837010001'].map(id => login(id))) as [string, string, string, string, string];
  R = Object.fromEntries((await board()).rooms.map((r: { number: string; id: string }) => [r.number, r.id]));
  U = Object.fromEntries((await board()).staff.map((s: { name: string; id: string }) => [s.name.split(' ')[0], s.id]));
}, 180_000);
afterAll(async () => { await close?.(); await owner?.pool.end(); await run?.stop(); });

describe('the board', () => {
  it('lists rooms most urgent first, with who has them, and the team', async () => {
    const b = await board();
    const need = (no: string) => b.rooms.find((r: { number: string }) => r.number === no);
    expect(need('103')).toMatchObject({ need: 'departure', assignee: { name: 'Kamla Devi' }, startedAt: expect.any(String) });
    expect(need('102')).toMatchObject({ need: 'after_checkout', assignee: { name: 'Kamla Devi' } });
    expect(need('105')).toMatchObject({ need: 'stayover' }); // arrived yesterday: daily service
    expect(need('101')).toMatchObject({ need: 'none' });
    const order = b.rooms.map((r: { priority: number }) => r.priority);
    expect(order).toEqual([...order].sort((x: number, y: number) => x - y));
    expect(b.staff.map((s: { name: string }) => s.name)).toEqual(['Kamla Devi', 'Raju Thapa', 'Sita Rawat', 'Meena Rawat']); // Mohan hasn't accepted his invite
    expect(b.staff[0]).toMatchObject({ open: 2, cleaning: '103' });
  });
  it('only housekeeping staff can be given rooms; only the right roles open the board', async () => {
    expect((await call(meena, 'POST', `/hk/rooms/${R['301']}/assign`, { userId: (await call(desk, 'GET', '/auth/me')).body.user.id })).body.code).toBe('not_housekeeping');
    expect((await call(meena, 'POST', `/hk/rooms/${R['301']}/assign`, { userId: U.Raju! })).status).toBe(200);
    expect((await call(kamla, 'GET', '/hk/board')).body.code).toBe('role_not_allowed');
    expect((await call(await login('9837010002'), 'GET', '/hk/board')).body.code).toBe('role_not_allowed'); // captain
    expect((await call(await login('aman@doondhaba.com', 'doondhaba'), 'GET', '/hk/board', undefined, 'doondhaba')).body.code).toBe('module_not_in_plan');
  });
});

describe('the housekeeper’s phone', () => {
  it('shows only my rooms, most urgent first', async () => {
    const mine = (await call(kamla, 'GET', '/my-work')).body;
    expect(mine.rooms.map((r: { number: string }) => r.number)).toEqual(['103', '102']);
    expect((await call(kamla, 'POST', `/my-work/rooms/${R['202']}/start`)).body.code).toBe('not_yours'); // Raju's room
    expect((await call(meena, 'GET', '/my-work')).body.code).toBe('role_not_allowed');
  });
  it('done: the room turns Ready on the front desk, with the minutes it took', async () => {
    const r = await call(kamla, 'POST', `/my-work/rooms/${R['103']}/done`);
    expect(r.body).toMatchObject({ ok: true, minutes: 18 });
    expect((await rackRoom('103')).state).toBe('vac');
    expect((await call(kamla, 'GET', '/my-work')).body).toMatchObject({ doneToday: 1, rooms: [{ number: '102' }] });
  });
  it('a room is cleaned only after the guest checks out', async () => {
    expect((await call(kamla, 'POST', `/my-work/rooms/${R['102']}/start`)).body.code).toBe('guest_still_in');
  });
  it('a problem reported from the room shows on the front desk until cleared', async () => {
    expect((await call(raju, 'POST', `/my-work/rooms/${R['202']}/issue`, { note: 'Bathroom tap leaking' })).status).toBe(200);
    expect((await rackRoom('202')).issue).toBe('Bathroom tap leaking');
    expect((await call(desk, 'POST', `/hk/rooms/${R['202']}/issue`, { note: null })).status).toBe(200);
    expect((await rackRoom('202')).issue).toBeNull();
  });
  it('daily service for a staying guest: once a day', async () => {
    await call(meena, 'POST', `/hk/rooms/${R['105']}/assign`, { userId: U.Sita! });
    expect((await call(sita, 'POST', `/my-work/rooms/${R['105']}/start`)).status).toBe(200);
    expect((await call(sita, 'POST', `/my-work/rooms/${R['105']}/done`)).status).toBe(200);
    expect((await board()).rooms.find((r: { number: string }) => r.number === '105')).toMatchObject({ need: 'none', assignee: null });
    expect((await rackRoom('105')).state).toBe('occ'); // the guest is still in: serviced, not "Ready"
  });
  it('checkout: the room goes to the person already given it', async () => {
    const stay = (await rackRoom('107')).stay;
    const due = (await call(desk, 'GET', `/desk/stays/${stay.id}`)).body.checkout.balancePaise;
    expect((await call(desk, 'POST', `/desk/stays/${stay.id}/checkout`, { payments: [{ mode: 'cash', amountPaise: due }] })).status).toBe(201);
    expect((await call(sita, 'GET', '/my-work')).body.rooms.map((r: { number: string; need: string }) => [r.number, r.need])).toEqual([['107', 'departure']]);
  });
  it('every step is logged, and the log can’t be changed', async () => {
    const log = (await owner.db.execute(sql`select action from room_status_event order by id`)).rows.map(r => r.action);
    expect(log).toEqual(expect.arrayContaining(['assign', 'clean', 'issue', 'issue_cleared', 'start', 'service', 'dirty']));
    await expect(owner.db.execute(sql`update room_status_event set minutes = 1`)).rejects.toThrow();
  });
});

describe('room inspection (an option per hotel, D-55)', () => {
  it('with inspection on, Done waits for the supervisor; not passed goes back with what to fix', async () => {
    const boss = await login('negi@pineridge.in');
    expect((await call(boss, 'POST', '/setup/desk', { upiVpa: 'pineridge@okaxis', checkoutTime: '11:00', hkInspect: true })).status).toBe(200);
    expect((await call(raju, 'POST', `/my-work/rooms/${R['202']}/start`)).status).toBe(200);
    expect((await call(raju, 'POST', `/my-work/rooms/${R['202']}/done`)).status).toBe(200);
    const need = async () => (await board()).rooms.find((r: { number: string }) => r.number === '202');
    expect(await need()).toMatchObject({ need: 'inspect', assignee: { name: 'Raju Thapa' } });
    expect((await rackRoom('202')).state).toBe('dirty'); // not sold as Ready yet
    expect((await call(raju, 'GET', '/my-work')).body.rooms.map((r: { number: string }) => r.number)).not.toContain('202');
    expect((await call(raju, 'POST', `/my-work/rooms/${R['202']}/done`)).body.code).toBe('waiting_inspection'); // nobody passes their own work
    expect((await call(meena, 'POST', `/hk/rooms/${R['202']}/inspect`, { pass: false })).status).toBe(422); // say what to fix
    expect((await call(meena, 'POST', `/hk/rooms/${R['202']}/inspect`, { pass: false, note: 'Mirror not cleaned' })).status).toBe(200);
    expect(await need()).toMatchObject({ need: 'departure', assignee: { name: 'Raju Thapa' }, issue: 'Mirror not cleaned' });
    await call(raju, 'POST', `/my-work/rooms/${R['202']}/done`);
    expect((await call(meena, 'POST', `/hk/rooms/${R['202']}/inspect`, { pass: true })).status).toBe(200);
    expect((await rackRoom('202')).state).toBe('vac');
    await call(boss, 'POST', '/setup/desk', { upiVpa: 'pineridge@okaxis', checkoutTime: '11:00', hkInspect: false });
  });
});

describe('pairing a phone with the owner\u2019s QR code (D-54)', () => {
  let boss: string, mohan: string;
  const pairCode = async (userId: string, cookie = boss) => call(cookie, 'POST', `/staff/${userId}/pair`);
  const usePair = async (token: string) => {
    const r = await http.inject({ method: 'POST', url: '/auth/pair', headers: { host: 'pineridge.cynatech.in', 'x-pahuna': '1', 'user-agent': 'Kamla phone (Android 13)' }, payload: { token } });
    return { status: r.statusCode, body: JSON.parse(r.body), cookie: ([] as string[]).concat(r.headers['set-cookie'] ?? []).map(c => c.split(';')[0]!).find(c => c.startsWith('pahuna_sid=')) };
  };
  beforeAll(async () => {
    boss = await login('negi@pineridge.in');
    mohan = (await call(boss, 'GET', '/staff')).body.find((u: { name: string }) => u.name === 'Mohan Lal').id; // housekeeper, invited, no password
  });
  it('only the owner makes a code; it signs the phone in once, and a new housekeeper needs no password', async () => {
    expect((await pairCode(mohan, meena)).body.code).toBe('role_not_allowed');
    const code = (await pairCode(mohan)).body;
    expect(code.expiresAt).toEqual(expect.any(String));
    const phone = await usePair(code.token);
    expect(phone.status).toBe(200);
    expect(phone.body.user).toMatchObject({ name: 'Mohan Lal', role: 'housekeeper' });
    expect((await call(phone.cookie!, 'GET', '/my-work')).status).toBe(200);
    expect((await usePair(code.token)).status).toBe(410); // used once
    const row = (await call(boss, 'GET', '/staff')).body.find((u: { id: string }) => u.id === mohan);
    expect(row).toMatchObject({ status: 'active', phones: 1 });
    // On record: who paired whom, on what device.
    const log = (await owner.db.execute(sql`select actor_label, data from audit_event where action = 'device.paired'`)).rows;
    expect(log).toEqual([{ actor_label: 'Mr. Negi', data: { name: 'Mohan Lal', device: 'Kamla phone (Android 13)' } }]);
    // Lost phone: the owner signs it out.
    expect((await call(boss, 'POST', `/staff/${mohan}/unpair`)).body).toEqual({ phones: 1 });
    expect((await call(phone.cookie!, 'GET', '/auth/me')).status).toBe(401);
  });
  it('an old code no longer works; other roles must set a password first', async () => {
    const code = (await pairCode(mohan)).body;
    await owner.db.execute(sql`update device_pairing set expires_at = now() - interval '1 minute' where used_at is null`);
    expect((await usePair(code.token)).body.code).toBe('pairing_invalid');
    const cap = (await call(boss, 'POST', '/staff', { name: 'New Captain', mobile: '9000011111', role: 'captain' })).body.user.id;
    expect((await pairCode(cap)).body.code).toBe('invite_pending');
  });
});
