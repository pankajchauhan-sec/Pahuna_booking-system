/**
 * Stock (point 7): items, recipes, purchases, wastage and counts; dishes take their recipe off the shelf when their KOT
 * goes to the kitchen; the owner's alerts say what is running low. Who may do what: the owner and managers set up items
 * and recipes; the kitchen records purchases, wastage and counts; a captain or the front desk can't open stock.
 */
import { createDb, type Db } from '@pahuna/db';
import { seedDemo, startTestDatabase, type RunningDb } from '@pahuna/db/testing';
import { sql } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { loadConfig } from '../src/config.js';

let run: RunningDb, close: () => Promise<void>, http: FastifyInstance, owner: { db: Db; pool: { end(): Promise<void> } };
type Res = { status: number; body: any }; // eslint-disable-line @typescript-eslint/no-explicit-any
async function call(site: string, method: 'GET' | 'POST', url: string, cookie: string, body?: unknown): Promise<Res> {
  const headers: Record<string, string> = { host: `${site}.cynatech.in`, cookie };
  if (method !== 'GET') headers['x-pahuna'] = '1';
  const r = await http.inject({ method, url, headers, ...(body !== undefined ? { payload: body as object } : {}) });
  return { status: r.statusCode, body: r.body ? JSON.parse(r.body) : null };
}
async function login(site: string, id: string) {
  const r = await http.inject({ method: 'POST', url: '/auth/login', headers: { host: `${site}.cynatech.in`, 'x-pahuna': '1' }, payload: { id, password: 'Pahuna@2026' } });
  return ([] as string[]).concat(r.headers['set-cookie'] ?? []).map(c => c.split(';')[0]!).find(c => c.startsWith('pahuna_sid='))!;
}

let boss: string, captain: string, cook: string, desk: string;
type Setup = { outlets: { id: string }[]; items: { id: string; nameEn: string }[]; tables: { id: string; name: string }[] };
let s: Setup;
const dish = (en: string) => s.items.find(i => i.nameEn === en)!.id;
const table = (n: string) => s.tables.find(t => t.name === n)!.id;
const shelf = async (id: string) => ((await call('pineridge', 'GET', '/stock', boss)).body.items as { id: string; onHandMilli: number }[]).find(i => i.id === id)!.onHandMilli;

beforeAll(async () => {
  run = await startTestDatabase();
  await seedDemo(run.ownerUrl);
  owner = createDb(run.ownerUrl, 2);
  const app = await createApp(loadConfig({ DATABASE_URL: run.appUrl, BASE_DOMAINS: 'cynatech.in', COOKIE_SECURE: 'false' }));
  close = app.close; http = app.app.getHttpAdapter().getInstance() as unknown as FastifyInstance;
  boss = await login('pineridge', 'negi@pineridge.in'); captain = await login('pineridge', '9837010002'); cook = await login('pineridge', '9837010003'); desk = await login('pineridge', '9837010001');
  s = (await call('pineridge', 'GET', '/pos/setup', boss)).body;
}, 120_000);
afterAll(async () => { await close?.(); await owner?.pool.end(); await run?.stop(); });

describe('stock', () => {
  let dal: string, butter: string, flour: string;
  it('the owner adds items; a captain and the front desk can’t open stock; the kitchen can see it but not change items', async () => {
    const r = await call('pineridge', 'POST', '/stock/items', boss, { nameEn: 'Urad dal', nameHi: 'उड़द दाल', unit: 'kg', lowAtMilli: 2000 });
    expect(r.status).toBe(200);
    dal = r.body.id;
    butter = (await call('pineridge', 'POST', '/stock/items', boss, { nameEn: 'Butter', unit: 'kg', lowAtMilli: 500 })).body.id;
    flour = (await call('pineridge', 'POST', '/stock/items', boss, { nameEn: 'Maida', unit: 'kg' })).body.id;
    expect((await call('pineridge', 'POST', '/stock/items', boss, { nameEn: 'urad DAL', unit: 'kg' })).body.code).toBe('name_taken');
    expect((await call('pineridge', 'GET', '/stock', captain)).status).toBe(403);
    expect((await call('pineridge', 'GET', '/stock', desk)).status).toBe(403);
    expect((await call('pineridge', 'GET', '/stock', cook)).status).toBe(200);
    expect((await call('pineridge', 'POST', '/stock/items', cook, { nameEn: 'Ghee', unit: 'kg' })).body.code).toBe('role_not_allowed');
  });

  it('the kitchen records purchases (with the price), and the shelf adds up', async () => {
    expect((await call('pineridge', 'POST', '/stock/moves', cook, { kind: 'purchase', stockItemId: dal, qtyMilli: 5000, costPaise: 60000, note: 'Ram Traders' })).status).toBe(200);
    await call('pineridge', 'POST', '/stock/moves', cook, { kind: 'purchase', stockItemId: butter, qtyMilli: 1000, costPaise: 52000 });
    await call('pineridge', 'POST', '/stock/moves', cook, { kind: 'purchase', stockItemId: flour, qtyMilli: 10_000, costPaise: 45000 });
    const items = (await call('pineridge', 'GET', '/stock', cook)).body.items as { id: string; onHandMilli: number; unitCostPaise: number }[];
    expect(items.find(i => i.id === dal)).toMatchObject({ onHandMilli: 5000, unitCostPaise: 12000 }); // ₹120 a kg
  });

  it('the owner gives dishes a recipe; the kitchen can’t', async () => {
    expect((await call('pineridge', 'POST', `/stock/recipes/${dish('Dal makhani')}`, boss, { lines: [{ stockItemId: dal, qtyMilli: 150 }, { stockItemId: butter, qtyMilli: 20 }] })).status).toBe(200);
    expect((await call('pineridge', 'POST', `/stock/recipes/${dish('Butter naan')}`, boss, { lines: [{ stockItemId: flour, qtyMilli: 100 }, { stockItemId: butter, qtyMilli: 10 }] })).status).toBe(200);
    expect((await call('pineridge', 'POST', `/stock/recipes/${dish('Butter naan')}`, cook, { lines: [] })).body.code).toBe('role_not_allowed');
    expect((await call('pineridge', 'POST', `/stock/recipes/${dish('Butter naan')}`, boss, { lines: [{ stockItemId: flour, qtyMilli: 1 }, { stockItemId: flour, qtyMilli: 2 }] })).status).toBe(422);
  });

  it('a KOT takes the recipe off the shelf, once; a line not yet sent takes nothing', async () => {
    const o = (await call('pineridge', 'POST', '/pos/orders', captain, { outletId: s.outlets[0]!.id, kind: 'dine_in', tableId: table('6'), covers: 2 })).body.id;
    const r = await call('pineridge', 'POST', `/pos/orders/${o}/lines`, captain, { lines: [{ itemId: dish('Dal makhani'), qty: 2 }, { itemId: dish('Butter naan'), qty: 3 }] });
    expect(r.status).toBe(200);
    expect(await shelf(dal)).toBe(5000 - 2 * 150);
    expect(await shelf(butter)).toBe(1000 - 2 * 20 - 3 * 10);
    expect(await shelf(flour)).toBe(10_000 - 3 * 100);
    const uses = (await owner.db.execute(sql`select count(*)::int as n from stock_move where kind = 'use' and stock_item_id = ${butter}`)).rows[0] as { n: number };
    expect(uses.n).toBe(2); // one per dish line, never twice
    // Moves show which dish used it.
    const moves = (await call('pineridge', 'GET', `/stock/moves?item=${dal}`, cook)).body.moves as { kind: string; dish: string; dishQty: number; qtyMilli: number }[];
    expect(moves[0]).toMatchObject({ kind: 'use', dish: 'Dal makhani', dishQty: 2, qtyMilli: -300 });
  });

  it('wastage needs a reason; a count records only the difference', async () => {
    expect((await call('pineridge', 'POST', '/stock/moves', cook, { kind: 'waste', stockItemId: butter, qtyMilli: 100, note: '' })).status).toBe(422);
    expect((await call('pineridge', 'POST', '/stock/moves', cook, { kind: 'waste', stockItemId: butter, qtyMilli: 100, note: 'Fridge off overnight' })).status).toBe(200);
    expect(await shelf(butter)).toBe(830);
    const c = await call('pineridge', 'POST', '/stock/moves', cook, { kind: 'count', stockItemId: flour, countedMilli: 9500 });
    expect(c.body.differenceMilli).toBe(-200);
    expect(await shelf(flour)).toBe(9500);
    expect((await call('pineridge', 'POST', '/stock/moves', cook, { kind: 'count', stockItemId: flour, countedMilli: 9500 })).body.differenceMilli).toBe(0);
    // History can't be rewritten.
    await expect(owner.db.execute(sql`update stock_move set qty_milli = 1 where stock_item_id = ${flour}`)).rejects.toThrow();
  });

  it('running low shows on the owner’s alerts, with what is left', async () => {
    let alerts = (await call('pineridge', 'GET', '/owner/alerts', boss)).body.alerts as { key: string; items: { what: string }[] }[];
    expect(alerts.find(a => a.key === 'lowStock')).toBeUndefined(); // 830 g left, the limit is 500 g
    await call('pineridge', 'POST', '/stock/moves', cook, { kind: 'waste', stockItemId: butter, qtyMilli: 400, note: 'Spilt' });
    alerts = (await call('pineridge', 'GET', '/owner/alerts', boss)).body.alerts;
    expect(alerts.find(a => a.key === 'lowStock')?.items.map(i => i.what)).toEqual(['Butter · 0.43 kg']);
    await call('pineridge', 'POST', '/stock/moves', cook, { kind: 'purchase', stockItemId: butter, qtyMilli: 2000, costPaise: 104000 });
    alerts = (await call('pineridge', 'GET', '/owner/alerts', boss)).body.alerts;
    expect(alerts.find(a => a.key === 'lowStock')).toBeUndefined();
  });

  it('the summary per item: bought, spent, used, wasted, counted', async () => {
    const rows = (await call('pineridge', 'GET', '/stock/summary', boss)).body.rows as { id: string; boughtMilli: number; boughtPaise: number; usedMilli: number; wastedMilli: number; countedMilli: number }[];
    expect(rows.find(r => r.id === butter)).toMatchObject({ boughtMilli: 3000, boughtPaise: 156000, usedMilli: 70, wastedMilli: 500, countedMilli: 0 });
    expect(rows.find(r => r.id === flour)).toMatchObject({ usedMilli: 300, countedMilli: -200 });
  });

  it('stopping tracking an item takes it out of recipes; another hotel sees none of this', async () => {
    expect((await call('pineridge', 'POST', `/stock/items/${flour}/remove`, boss)).status).toBe(200);
    const d = (await call('pineridge', 'GET', '/stock', boss)).body;
    expect(d.items.some((i: { id: string }) => i.id === flour)).toBe(false);
    expect(d.recipes.some((r: { stockItemId: string }) => r.stockItemId === flour)).toBe(false);
    const aman = await login('doondhaba', 'aman@doondhaba.com');
    const theirs = (await call('doondhaba', 'GET', '/stock', aman)).body.items as { id: string }[];
    expect(theirs.some(i => [dal, butter, flour].includes(i.id))).toBe(false);
    expect((await call('doondhaba', 'POST', '/stock/moves', aman, { kind: 'purchase', stockItemId: dal, qtyMilli: 1000, costPaise: 0 })).status).toBe(404);
  });
});
