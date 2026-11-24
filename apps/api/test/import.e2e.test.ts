/**
 * Moving to Pahuna from other software (D-100): a menu as Petpooja exports it, stock with what is on the shelf, and a
 * guest list as hotel software exports it. Preview first; with any problem nothing is imported; lines left out on
 * purpose (a guest already in Pahuna) don't stop the rest.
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
const csv = (rows: string[][]) => Buffer.from(rows.map(r => r.map(c => (/[",\n]/.test(c) ? `"${c.replace(/"/g, '""')}"` : c)).join(',')).join('\r\n'), 'utf8').toString('base64');
const send = (site: string, who: string, kind: string, rows: string[][], commit = false) =>
  call(site, 'POST', `/setup/import/${kind}`, who, { fileName: `export.csv`, data: csv(rows), commit });

let negi: string, aman: string, captain: string;
beforeAll(async () => {
  run = await startTestDatabase();
  await seedDemo(run.ownerUrl);
  owner = createDb(run.ownerUrl, 2);
  const app = await createApp(loadConfig({ DATABASE_URL: run.appUrl, BASE_DOMAINS: 'cynatech.in', COOKIE_SECURE: 'false' }));
  close = app.close; http = app.app.getHttpAdapter().getInstance() as unknown as FastifyInstance;
  negi = await login('pineridge', 'negi@pineridge.in'); aman = await login('doondhaba', 'aman@doondhaba.com'); captain = await login('pineridge', '9837010002');
}, 120_000);
afterAll(async () => { await close?.(); await owner?.pool.end(); await run?.stop(); });

describe('moving from other software', () => {
  const menu = [['Pine Ridge — Menu export', '', '', '', ''], ['Category Name', 'Item Name', 'Item Type', 'Price', 'Item Short Code'],
    ['Soups', 'Tomato Shorba', 'Veg', '160.00', 'TS'], ['Soups', 'Chicken Clear Soup', 'Non Veg', '₹ 190', 'CHK-SOUP-001'], ['Eggs', 'Masala Omelette', 'Egg', '140', '']];

  it('a Petpooja menu export: preview, then import; long codes left out, Egg is non-veg', async () => {
    const p = await send('pineridge', negi, 'menu', menu);
    expect(p.status).toBe(200);
    expect(p.body).toMatchObject({ rows: 3, errors: [] });
    expect(p.body.skipped).toHaveLength(1);
    const before = (await owner.db.execute(sql`select count(*)::int as n from menu_item`)).rows[0] as { n: number };
    const r = await send('pineridge', negi, 'menu', menu, true);
    expect(r.body.imported).toBe(3);
    const items = (await owner.db.execute(sql`select name_en, veg, price_paise::int as p, short_code from menu_item i join property pr on pr.id = i.property_id
      where pr.slug = 'pineridge' and name_en in ('Tomato Shorba', 'Chicken Clear Soup', 'Masala Omelette') order by name_en`)).rows;
    expect(items).toEqual([{ name_en: 'Chicken Clear Soup', veg: false, p: 19000, short_code: '' }, { name_en: 'Masala Omelette', veg: false, p: 14000, short_code: '' },
      { name_en: 'Tomato Shorba', veg: true, p: 16000, short_code: 'TS' }]);
    expect(((await owner.db.execute(sql`select count(*)::int as n from menu_item`)).rows[0] as { n: number }).n).toBe(before.n + 3);
    // The same file again: every dish is already there, nothing is added.
    expect((await send('pineridge', negi, 'menu', menu, true)).body.code).toBe('import_errors');
  });

  it('stock with what is on the shelf: the items, and the opening stock at its price', async () => {
    const rows = [['Raw Material', 'UOM', 'Closing Stock', 'Reorder Level', 'Unit Price'], ['Paneer', 'Kgs', '4.5', '2', '320'], ['Gas cylinder', 'Nos', '2', '1', '900'], ['Saffron', 'g', '', '', '']];
    expect((await send('pineridge', captain, 'stock', rows)).status).toBe(403);
    expect((await send('pineridge', negi, 'stock', rows, true)).body.imported).toBe(3);
    const items = (await call('pineridge', 'GET', '/stock', negi)).body.items as { nameEn: string; unit: string; onHandMilli: number; lowAtMilli: number; unitCostPaise: number | null }[];
    expect(items.map(i => [i.nameEn, i.unit, i.onHandMilli, i.lowAtMilli, i.unitCostPaise])).toEqual([
      ['Gas cylinder', 'pcs', 2000, 1000, 90000], ['Paneer', 'kg', 4500, 2000, 32000], ['Saffron', 'g', 0, 0, null]]);
  });

  it('a guest list: profiles only; guests already in Pahuna are left out, the rest come in', async () => {
    const known = ((await owner.db.execute(sql`select g.phone from guest g join property p on p.id = g.property_id where p.slug = 'pineridge' and g.phone is not null limit 1`)).rows[0] as { phone: string }).phone;
    const rows = [['Guest Name', 'Mobile No', 'Email ID', 'City'], ['Anil Sharma', '+91 98370 55501', 'anil@example.com', 'Delhi'], ['Old Friend', known, '', ''], ['Priya Negi', '09412055502', 'nope', 'Dehradun']];
    const p = await send('pineridge', negi, 'guests', rows);
    expect(p.body).toMatchObject({ rows: 2, errors: [] });
    expect(p.body.skipped.map((x: { line: number }) => x.line)).toEqual([3, 4]); // already a guest; an email that isn't one
    expect((await send('pineridge', negi, 'guests', rows, true)).body.imported).toBe(2);
    const g = (await call('pineridge', 'GET', '/guests?q=Anil%20Sharma', negi)).body.guests;
    expect(g[0]).toMatchObject({ name: 'Anil Sharma', phone: '9837055501', city: 'Delhi' });
    // No consent is invented for them.
    expect(((await owner.db.execute(sql`select count(*)::int as n from consent c join guest g on g.id = c.guest_id where g.phone in ('9837055501', '9412055502')`)).rows[0] as { n: number }).n).toBe(0);
  });

  it('each import needs its part of the plan: a restaurant-only hotel can’t import guests or rooms', async () => {
    expect((await send('doondhaba', aman, 'guests', [['Guest Name'], ['A B']])).body.code).toBe('module_not_in_plan');
    expect((await send('doondhaba', aman, 'stock', [['Item name', 'Unit'], ['Rice', 'kg']])).status).toBe(200);
    expect((await call('doondhaba', 'POST', '/setup/import/anything', aman, { fileName: 'x.csv', data: '' })).status).toBe(404);
  });

  it('templates for the new kinds download as Excel with a help sheet', async () => {
    const r = await http.inject({ method: 'GET', url: '/setup/import/stock/template', headers: { host: 'pineridge.cynatech.in', cookie: negi } });
    expect(r.statusCode).toBe(200);
    expect(r.headers['content-type']).toContain('spreadsheetml');
  });
});
