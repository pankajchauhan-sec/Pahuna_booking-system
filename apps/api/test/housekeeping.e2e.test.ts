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
