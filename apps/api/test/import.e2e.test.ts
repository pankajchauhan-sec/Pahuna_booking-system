/**
 * Moving to Pahuna from other software (D-100): a menu as a restaurant POS exports it, stock with what is on the shelf, and a
 * guest list as hotel software exports it. Preview first; with any problem nothing is imported; lines left out on
 * purpose (a guest already in Pahuna) don't stop the rest.
 */
import { createDb, type Db } from '@pahuna/db';
import { seedDemo, startTestDatabase, type RunningDb } from '@pahuna/db/testing';
import { addDays, istDate } from '@pahuna/domain';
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

  it('a POS menu export: preview, then import; long codes left out, Egg is non-veg', async () => {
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

describe('moving in: bookings still to come and old bills; taking lists out', () => {
  const dmy = (d: string) => d.split('-').reverse().join('/');
  const H = ['Guest Name', 'Mobile No', 'Check In', 'Check Out', 'Room Type', 'Room No', 'Advance', 'Reservation No'];
  let type: string, room: string, a: string, b: string, today: string;
  beforeAll(async () => {
    today = istDate();
    const t = (await owner.db.execute(sql`select t.name_en, (select r.number from room r where r.room_type_id = t.id and r.active order by r.number limit 1) as room
      from room_type t join property p on p.id = t.property_id where p.slug = 'pineridge' and t.active order by t.sort limit 1`)).rows[0] as { name_en: string; room: string };
    type = t.name_en; room = t.room; a = addDays(today, 200); b = addDays(today, 202);
  });

  it('a reservation list: confirmed bookings, the advance on the bill as paid before Pahuna, and not as today’s money', async () => {
    const file = [H, ['Kavita Joshi', '98370 55555', dmy(a), dmy(b), type, room, '1,500', 'OLD-77'], ['Mohan Lal', '', dmy(a), dmy(addDays(a, 1)), type, '', '', 'OLD-78']];
    const p = await send('pineridge', negi, 'bookings', file);
    expect(p.body).toMatchObject({ rows: 2, errors: [], summary: { bookings: 2, nights: 3, advancePaise: 150000 } });
    expect((await send('pineridge', negi, 'bookings', file, true)).body.imported).toBe(2);
    const bk = (await owner.db.execute(sql`select b.import_ref, b.status, s.arrival::text as arrival, s.departure::text as departure, r.number as room,
        (select json_agg(json_build_object('mode', l.pay_mode, 'source', l.source, 'paise', l.amount_paise::int)) from folio_line l join folio f on f.id = l.folio_id where f.stay_id = s.id) as lines
      from booking b join stay s on s.booking_id = b.id left join room r on r.id = s.room_id where b.import_ref in ('OLD-77', 'OLD-78') order by b.import_ref`)).rows;
    expect(bk).toEqual([
      { import_ref: 'OLD-77', status: 'confirmed', arrival: a, departure: b, room, lines: [{ mode: 'earlier', source: 'import', paise: 150000 }] },
      { import_ref: 'OLD-78', status: 'confirmed', arrival: a, departure: addDays(a, 1), room: null, lines: null },
    ]);
    const col = (await call('pineridge', 'GET', `/reports/collection?from=${today}&to=${today}`, negi, undefined)).body;
    expect(JSON.stringify(col)).not.toContain('earlier');
    const adv = (await call('pineridge', 'GET', `/reports/advances?from=${today}&to=${today}`, negi, undefined)).body;
    expect(JSON.stringify(adv)).toContain('Kavita Joshi');
    // The same file again: both bookings were brought in already, so nothing doubles.
    const again = await send('pineridge', negi, 'bookings', file);
    expect(again.body).toMatchObject({ rows: 0, errors: [] });
    expect(again.body.skipped).toHaveLength(2);
  });

  it('a room must be free on every night, counting the file’s own lines', async () => {
    const d = addDays(today, 230);
    const n = ((await owner.db.execute(sql`select count(*)::int as n from room r join room_type t on t.id = r.room_type_id join property p on p.id = t.property_id
      where p.slug = 'pineridge' and t.name_en = ${type} and r.active and r.ooo_reason is null`)).rows[0] as { n: number }).n;
    const lines = Array.from({ length: n + 1 }, (_, i) => [`Guest ${String.fromCharCode(65 + i)} Test`, '', dmy(d), dmy(addDays(d, 1)), type, '', '', `FULL-${i}`]);
    lines.push(['Twice Booked', '', dmy(addDays(d, 5)), dmy(addDays(d, 7)), type, room, '', 'R-A'], ['Twice Again', '', dmy(addDays(d, 6)), dmy(addDays(d, 8)), type, room, '', 'R-B']);
    const p = await send('pineridge', negi, 'bookings', [H, ...lines]);
    expect(p.body.errors.map((e: { line: number; column: string }) => [e.line, e.column])).toEqual([[n + 2, 'Room type'], [n + 4, 'Room number']]);
    expect((await send('pineridge', negi, 'bookings', [H, ...lines], true)).body.code).toBe('import_errors');
  });

  it('old bills: a record to search and export, owner only for the export', async () => {
    const file = [['Invoice No', 'Invoice Date', 'Outlet', 'Customer Name', 'Phone', 'Total Tax', 'Grand Total', 'Payment Type'],
      ['OB-1', '02/11/2026', 'Rooms', 'Kavita Joshi', '9837055555', '250', '5250', 'UPI'], ['OB-2', '03/11/2026', 'Restaurant', '', '', '', '-120', 'Cash']];
    expect((await send('pineridge', negi, 'bills', file, true)).body).toMatchObject({ imported: 2, summary: { bills: 2, totalPaise: 513000 } });
    const list = (await call('pineridge', 'GET', '/old-bills?from=2026-01-01&q=kavita', negi, undefined)).body;
    expect(list).toMatchObject({ count: 1, totalPaise: 525000, rows: [{ number: 'OB-1', date: '2026-11-02', phone: '9837055555' }] });
    expect((await send('pineridge', negi, 'bills', file)).body.skipped).toHaveLength(2);
    // No changing a record.
    await expect(owner.db.execute(sql`update old_bill set total_paise = 1 where bill_no = 'OB-1'`)).rejects.toThrow();
    const xl = await http.inject({ method: 'GET', url: '/setup/export/bills', headers: { host: 'pineridge.cynatech.in', cookie: negi } });
    expect(xl.statusCode).toBe(200);
    expect(xl.headers['content-type']).toContain('spreadsheetml');
    const pooja = await login('pineridge', '9837010000');
    expect((await call('pineridge', 'GET', '/setup/export/bills', pooja, undefined)).status).toBe(403);
    expect((await http.inject({ method: 'GET', url: '/setup/export/rooms', headers: { host: 'pineridge.cynatech.in', cookie: pooja } })).statusCode).toBe(200);
  });
});
