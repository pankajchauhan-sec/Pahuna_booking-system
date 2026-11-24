/**
 * S5 end to end: a captain orders "no onion" for a table and the kitchen and tandoor slips print in under 2 seconds;
 * out of stock; cancelling a sent item needs a reason; move / merge / split; the bill from the outlet's own GST series;
 * settle; room service posted to a guest's folio; the kitchen display; the Hub for cloud hotels.
 */
import { createDb, type Db } from '@pahuna/db';
import { seedDemo, startTestDatabase, type RunningDb } from '@pahuna/db/testing';
import { financialYear, posDay } from '@pahuna/domain';
import { sql } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { createServer, type Server } from 'node:net';
import { WindowsPrinters } from '@pahuna/hub/windows-print';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createApp } from '../src/app.js';
import { loadConfig } from '../src/config.js';
import { windowsPrinters } from '../src/pos/printing.js';

let run: RunningDb, close: () => Promise<void>, http: FastifyInstance, owner: { db: Db; pool: { end(): Promise<void> } };
type Res = { status: number; body: any }; // eslint-disable-line @typescript-eslint/no-explicit-any
async function call(site: string, method: 'GET' | 'POST', url: string, cookie: string, body?: unknown, extra: Record<string, string> = {}): Promise<Res> {
  const headers: Record<string, string> = { host: `${site}.cynatech.in`, cookie, ...extra };
  if (method !== 'GET') headers['x-pahuna'] = '1';
  const r = await http.inject({ method, url, headers, ...(body !== undefined ? { payload: body as object } : {}) });
  return { status: r.statusCode, body: r.body ? JSON.parse(r.body) : null };
}
async function login(site: string, id: string) {
  const r = await http.inject({ method: 'POST', url: '/auth/login', headers: { host: `${site}.cynatech.in`, 'x-pahuna': '1' }, payload: { id, password: 'Pahuna@2026' } });
  return ([] as string[]).concat(r.headers['set-cookie'] ?? []).map(c => c.split(';')[0]!).find(c => c.startsWith('pahuna_sid='))!;
}

/** A kitchen printer on the "hotel network": collects every slip it receives, with the time. */
const received: { at: number; text: string }[] = [];
let printer: Server, printerPort = 0;

let boss: string, captain: string, cook: string, desk: string;
type Setup = { outlets: { id: string; prefix: string }[]; stations: { id: string; nameEn: string }[]; items: { id: string; nameEn: string; nameHi: string; available: boolean }[]; tables: { id: string; name: string }[]; inHouse: { id: string; room: string }[] };
let s: Setup;
const item = (en: string) => s.items.find(i => i.nameEn === en)!.id;
const table = (n: string) => s.tables.find(t => t.name === n)!.id;

beforeAll(async () => {
  printer = createServer(sock => { const chunks: Buffer[] = []; sock.on('data', d => chunks.push(d)); sock.on('end', () => received.push({ at: Date.now(), text: Buffer.concat(chunks).toString('latin1') })); });
  await new Promise<void>(ok => printer.listen(0, '127.0.0.1', ok));
  printerPort = (printer.address() as { port: number }).port;
  run = await startTestDatabase();
  await seedDemo(run.ownerUrl);
  owner = createDb(run.ownerUrl, 2);
  const app = await createApp(loadConfig({ DATABASE_URL: run.appUrl, BASE_DOMAINS: 'cynatech.in', COOKIE_SECURE: 'false' }));
  close = app.close; http = app.app.getHttpAdapter().getInstance() as unknown as FastifyInstance;
  boss = await login('pineridge', 'negi@pineridge.in'); captain = await login('pineridge', '9837010002'); cook = await login('pineridge', '9837010003'); desk = await login('pineridge', '9837010001');
  s = (await call('pineridge', 'GET', '/pos/setup', captain)).body;
}, 180_000);
afterAll(async () => { await close?.(); await owner?.pool.end(); await run?.stop(); printer?.close(); });

describe('menu and set-up', () => {
  it('a bilingual menu with stations and tables; only staff of the restaurant can open the POS', async () => {
    expect(s.items.find(i => i.nameEn === 'Kafuli')?.nameHi).toBe('काफुली');
    expect(s.tables.length).toBe(8);
    expect(s.outlets[0]!.prefix).toBe('PRR');
    expect((await call('pineridge', 'GET', '/pos/setup', desk)).body.code).toBe('role_not_allowed');
  });
  it('the owner adds the kitchen printer by its network address, and a test slip prints', async () => {
    const p = await call('pineridge', 'POST', '/pos/admin/printers', boss, { name: 'Kitchen printer', kind: 'network', address: `127.0.0.1:${printerPort}`, width: 80 });
    expect(p.status).toBe(200);
    for (const st of s.stations) await call('pineridge', 'POST', `/pos/admin/stations/${st.id}`, boss, { nameEn: st.nameEn, printerId: p.body.id });
    const before = received.length;
    expect((await call('pineridge', 'POST', `/pos/admin/printers/${p.body.id}/test`, boss)).body).toEqual({ queued: true });
    await until(() => received.length > before);
    expect(received.at(-1)!.text).toContain('Pahuna test print');
  });
});

describe('a printer plugged into the offline PC (USB or Bluetooth: installed in Windows)', () => {
  // Windows itself is stood in for here (the real spooler path is tested in apps/hub/test on a Windows PC).
  const sent: { name: string; text: string }[] = [];
  beforeAll(() => {
    vi.spyOn(WindowsPrinters, 'supported', 'get').mockReturnValue(true);
    vi.spyOn(windowsPrinters, 'list').mockResolvedValue(['TVS RP 3160 Gold', 'Microsoft Print to PDF']);
    vi.spyOn(windowsPrinters, 'print').mockImplementation(async (name, bytes) => {
      if (name === 'Unplugged') throw new Error('The printer is offline');
      sent.push({ name, text: Buffer.from(bytes).toString('latin1') });
    });
  });
  afterAll(() => vi.restoreAllMocks());
  it('Admin lists the printers Windows has; the owner picks one; a test slip goes to it with no print window', async () => {
    expect((await call('pineridge', 'GET', '/pos/admin/windows-printers', boss)).body).toEqual({ supported: true, printers: ['TVS RP 3160 Gold', 'Microsoft Print to PDF'] });
    expect((await call('pineridge', 'POST', '/pos/admin/printers', boss, { name: 'Counter USB', kind: 'windows', width: 80 })).status).toBe(422); // no printer chosen
    const p = await call('pineridge', 'POST', '/pos/admin/printers', boss, { name: 'Counter USB', kind: 'windows', device: 'TVS RP 3160 Gold', address: '10.0.0.9', width: 80 });
    expect(p.status).toBe(200);
    expect((await owner.db.execute(sql`select kind, address, device from printer where id = ${p.body.id}`)).rows[0]).toEqual({ kind: 'windows', address: '', device: 'TVS RP 3160 Gold' });
    expect((await call('pineridge', 'POST', `/pos/admin/printers/${p.body.id}/test`, boss)).body).toEqual({ queued: true });
    await until(() => sent.length > 0);
    expect(sent[0]).toMatchObject({ name: 'TVS RP 3160 Gold' });
    expect(sent[0]!.text).toContain('Pahuna test print');
    await until(() => false, 200);
    expect((await owner.db.execute(sql`select status from print_job where printer_id = ${p.body.id}`)).rows).toEqual([{ status: 'printed' }]);
  });
  it('a printer that is off keeps the slip waiting, with the reason', async () => {
    const p = (await call('pineridge', 'POST', '/pos/admin/printers', boss, { name: 'Bar USB', kind: 'windows', device: 'Unplugged', width: 58 })).body.id;
    await call('pineridge', 'POST', `/pos/admin/printers/${p}/test`, boss);
    await until(() => false, 300);
    const job = (await owner.db.execute(sql`select status, error from print_job where printer_id = ${p}`)).rows[0];
    expect(job).toEqual({ status: 'queued', error: 'The printer is offline' });
    await call('pineridge', 'POST', `/pos/admin/printers/${p}`, boss, { name: 'Bar USB', kind: 'browser', width: 58 }); // tidy: off the queue
  });
  it('on the cloud server (Linux) a Windows printer is refused, with what to do instead', async () => {
    vi.spyOn(WindowsPrinters, 'supported', 'get').mockReturnValue(false);
    const r = await call('pineridge', 'POST', '/pos/admin/printers', boss, { name: 'Counter USB', kind: 'windows', device: 'TVS RP 3160 Gold', width: 80 });
    expect(r.body.code).toBe('windows_only');
    expect((await call('pineridge', 'GET', '/pos/admin/windows-printers', boss)).body).toEqual({ supported: false, printers: [] });
    vi.spyOn(WindowsPrinters, 'supported', 'get').mockReturnValue(true);
  });
});

const until = async (ok: () => boolean, ms = 3000) => { const t0 = Date.now(); while (!ok() && Date.now() - t0 < ms) await new Promise(r => setTimeout(r, 20)); return ok(); };

describe('a table orders', () => {
  let order: string, splitOff: string;
  it('"no onion" for table 2: the kitchen and tandoor slips print in under 2 seconds', async () => {
    const o = await call('pineridge', 'POST', '/pos/orders', captain, { outletId: s.outlets[0]!.id, kind: 'dine_in', tableId: table('2'), covers: 2 });
    expect(o.status).toBe(201);
    order = o.body.id;
    expect((await call('pineridge', 'POST', '/pos/orders', captain, { outletId: s.outlets[0]!.id, kind: 'dine_in', tableId: table('2') })).body.code).toBe('table_busy');
    const before = received.length, t0 = Date.now();
    const r = await call('pineridge', 'POST', `/pos/orders/${order}/lines`, captain, { lines: [
      { itemId: item('Dal makhani'), qty: 1, notes: ['No onion'] }, { itemId: item('Butter naan'), qty: 2 }, { itemId: item('Masala chai'), qty: 2, text: 'one without sugar' }] });
    expect(r.status).toBe(200);
    expect(r.body.kots.map((k: { station: string }) => k.station).sort()).toEqual(['Beverages', 'Kitchen', 'Tandoor']);
    expect(await until(() => received.length >= before + 3)).toBe(true);
    expect(received.at(-1)!.at - t0).toBeLessThan(2000);
    const slips = received.slice(before).map(x => x.text).join('\n');
    expect(slips).toContain('T-2');
    expect(slips).toContain('1 x Dal makhani');
    expect(slips).toContain('>> No onion');
    expect(slips).toContain('>> one without sugar');
    expect(slips).toMatch(/KOT \d+ - Tandoor/);
  });
  it('the guest count is corrected on the order (a table opens in one tap, with 2)', async () => {
    expect((await call('pineridge', 'POST', `/pos/orders/${order}/covers`, captain, { covers: 4 })).status).toBe(200);
    expect((await call('pineridge', 'GET', `/pos/orders/${order}`, captain)).body.covers).toBe(4);
    expect((await call('pineridge', 'POST', `/pos/orders/${order}/covers`, captain, { covers: 0 })).status).toBe(422);
    expect((await call('pineridge', 'POST', `/pos/orders/${order}/covers`, captain, { covers: 2 })).status).toBe(200); // back to 2: the merge below counts on it
  });
  it('out of stock: greyed out for everyone, and refused', async () => {
    expect((await call('pineridge', 'POST', `/kds/items/${item('Kafuli')}/availability`, cook, { available: false })).status).toBe(200);
    expect((await call('pineridge', 'POST', `/pos/orders/${order}/lines`, captain, { lines: [{ itemId: item('Kafuli'), qty: 1 }] })).body.code).toBe('out_of_stock');
    expect((await call('pineridge', 'GET', '/pos/setup', captain)).body.items.find((i: { nameEn: string }) => i.nameEn === 'Kafuli').available).toBe(false);
    await call('pineridge', 'POST', `/kds/items/${item('Kafuli')}/availability`, cook, { available: true });
  });
  it('the kitchen display shows the tickets; the cook marks one ready', async () => {
    const board = (await call('pineridge', 'GET', '/kds', cook)).body;
    const mine = board.kots.filter((k: { where: string }) => k.where === 'T-2');
    expect(mine).toHaveLength(3);
    const dal = mine.find((k: { station: string }) => k.station === 'Kitchen');
    expect(dal.lines[0]).toMatchObject({ qty: 1, name: { en: 'Dal makhani', hi: 'दाल मखनी' }, notes: [{ en: 'No onion' }] });
    expect((await call('pineridge', 'POST', `/kds/kots/${dal.id}/status`, cook, { status: 'ready' })).status).toBe(200);
    expect((await call('pineridge', 'GET', '/pos/floor', captain)).body.orders.find((o: { id: string }) => o.id === order).readyKots).toBe(1);
  });
  it('an item already in the kitchen can only be cancelled with a reason and a manager’s PIN', async () => {
    const o = (await call('pineridge', 'GET', `/pos/orders/${order}`, captain)).body;
    const chai = o.lines.find((l: { name: { en: string } }) => l.name.en === 'Masala chai');
    expect((await call('pineridge', 'POST', `/pos/lines/${chai.id}/cancel`, captain, {})).status).toBe(422);
    expect((await call('pineridge', 'POST', `/pos/lines/${chai.id}/cancel`, captain, { reason: 'Guest changed mind' })).body.code).toBe('approval_needed');
    const pooja = (await call('pineridge', 'GET', '/approvers', captain)).body.approvers.find((x: { name: string }) => x.name === 'Pooja Negi');
    expect((await call('pineridge', 'POST', `/pos/lines/${chai.id}/cancel`, captain, { reason: 'Guest changed mind', approval: { approverId: pooja.id, pin: '1234' } })).status).toBe(200);
    const a = (await owner.db.execute(sql`select data from audit_event where action = 'pos.line_cancelled'`)).rows[0] as { data: { reason: string; approvedBy: string } };
    expect(a.data).toMatchObject({ reason: 'Guest changed mind', approvedBy: 'Pooja Negi' });
  });
  it('move to table 3, merge table 5 into it, split two naans onto their own bill', async () => {
    expect((await call('pineridge', 'POST', `/pos/orders/${order}/move`, captain, { tableId: table('3') })).status).toBe(200);
    const t5 = (await call('pineridge', 'POST', '/pos/orders', captain, { outletId: s.outlets[0]!.id, kind: 'dine_in', tableId: table('5'), covers: 2 })).body.id;
    await call('pineridge', 'POST', `/pos/orders/${t5}/lines`, captain, { lines: [{ itemId: item('Paneer tikka'), qty: 1 }] });
    expect((await call('pineridge', 'POST', `/pos/orders/${order}/merge`, captain, { fromOrderId: t5 })).status).toBe(200);
    const merged = (await call('pineridge', 'GET', `/pos/orders/${order}`, captain)).body;
    expect(merged).toMatchObject({ where: 'T-3', covers: 4 });
    expect(merged.lines.filter((l: { cancelled: boolean }) => !l.cancelled).map((l: { name: { en: string } }) => l.name.en).sort()).toEqual(['Butter naan', 'Dal makhani', 'Paneer tikka']);
    const naan = merged.lines.find((l: { name: { en: string } }) => l.name.en === 'Butter naan');
    const sp = await call('pineridge', 'POST', `/pos/orders/${order}/split`, captain, { lineIds: [naan.id] });
    expect(sp.status).toBe(201);
    expect(sp.body).toMatchObject({ totalPaise: 11_600 }); // 2 × ₹55 + 5% GST = ₹115.50 → ₹116
    splitOff = sp.body.orderId;
  });
  it('the bill: the outlet’s own series, 5% GST; settled only for the exact amount', async () => {
    const b = await call('pineridge', 'POST', `/pos/orders/${order}/bill`, captain, {});
    expect(b.status).toBe(200);
    expect(b.body.number).toBe(`PRR/${financialYear(posDay())}/0002`); // 0001 was the split bill
    expect(b.body.totalPaise).toBe(54_600); // (240 + 280) × 1.05 = 546
    const doc = (await call('pineridge', 'GET', `/documents/${b.body.documentId}`, boss)).body;
    expect(doc.lines[0]).toMatchObject({ sac: '996331', rateBp: 500 });
    expect(doc.pos).toMatchObject({ where: 'T-3', covers: 4 });
    expect((await call('pineridge', 'POST', `/pos/orders/${order}/lines`, captain, { lines: [{ itemId: item('Gulab jamun'), qty: 1 }] })).body.code).toBe('order_closed');
    expect((await call('pineridge', 'POST', `/pos/orders/${order}/settle`, captain, { payments: [{ mode: 'cash', amountPaise: 50_000 }] })).body.code).toBe('amount_mismatch');
    expect((await call('pineridge', 'POST', `/pos/orders/${order}/settle`, captain, { payments: [{ mode: 'cash', amountPaise: 20_000 }, { mode: 'upi', amountPaise: 34_600 }] })).status).toBe(200);
    expect((await call('pineridge', 'GET', `/pos/orders/${order}`, captain)).body).toMatchObject({ status: 'settled', payments: [{ mode: 'cash' }, { mode: 'upi' }] });
    expect((await call('pineridge', 'POST', `/pos/orders/${splitOff}/settle`, captain, { payments: [{ mode: 'card', amountPaise: 11_600 }] })).status).toBe(200);
    // Both bills paid: the table is free again.
    expect((await call('pineridge', 'GET', '/pos/floor', captain)).body.orders.some((o: { tableId: string }) => o.tableId === table('3'))).toBe(false);
  });
});

describe('a counter that only prints bills (owner review, 2026-11-23)', () => {
  it('bills an order that never went to the kitchen, with no KOT; once part of an order did, the rest must follow first', async () => {
    const o = (await call('pineridge', 'POST', '/pos/orders', captain, { outletId: s.outlets[0]!.id, kind: 'dine_in', tableId: table('8'), covers: 2 })).body.id;
    expect((await call('pineridge', 'POST', `/pos/orders/${o}/lines`, captain, { lines: [{ itemId: item('Masala chai'), qty: 2 }], sendKot: false })).body.kots).toEqual([]);
    expect((await call('pineridge', 'POST', `/pos/orders/${o}/bill`, captain, {})).status).toBe(200);
    expect((await owner.db.execute(sql`select count(*)::int as n from kot where order_id = ${o}`)).rows[0]).toEqual({ n: 0 });

    const o2 = (await call('pineridge', 'POST', '/pos/orders', captain, { outletId: s.outlets[0]!.id, kind: 'dine_in', tableId: table('7'), covers: 2 })).body.id;
    await call('pineridge', 'POST', `/pos/orders/${o2}/lines`, captain, { lines: [{ itemId: item('Dal makhani'), qty: 1 }], sendKot: true });
    await call('pineridge', 'POST', `/pos/orders/${o2}/lines`, captain, { lines: [{ itemId: item('Gulab jamun'), qty: 1 }], sendKot: false });
    expect((await call('pineridge', 'POST', `/pos/orders/${o2}/bill`, captain, {})).body.code).toBe('kot_pending');
    expect((await call('pineridge', 'POST', `/pos/orders/${o2}/kot`, captain)).status).toBe(200);
    expect((await call('pineridge', 'POST', `/pos/orders/${o2}/bill`, captain, {})).status).toBe(200);
  });
});

describe('Hindi KOTs', () => {
  it('the screen sends the slip as a picture and it prints; without the picture, the English slip prints after 4 seconds', async () => {
    const tandoor = s.stations.find(x => x.nameEn === 'Tandoor')!;
    const printerId = ((await call('pineridge', 'GET', '/pos/admin', boss)).body.printers as { id: string; name: string }[]).find(x => x.name === 'Kitchen printer')!.id;
    await call('pineridge', 'POST', `/pos/admin/stations/${tandoor.id}`, boss, { nameEn: 'Tandoor', nameHi: 'तंदूर', printerId, kotLanguage: 'hi' });
    const o = (await call('pineridge', 'POST', '/pos/orders', captain, { outletId: s.outlets[0]!.id, kind: 'dine_in', tableId: table('6') })).body.id;
    const before = received.length;
    const k = (await call('pineridge', 'POST', `/pos/orders/${o}/lines`, captain, { lines: [{ itemId: item('Garlic naan'), qty: 2 }] })).body.kots[0];
    expect(k).toMatchObject({ station: 'Tandoor', hindi: true });
    await new Promise(r => setTimeout(r, 500));
    expect(received.length).toBe(before); // waiting for the picture
    const width = 576, height = 40, bits = Buffer.alloc((width / 8) * height, 0xaa).toString('base64');
    expect((await call('pineridge', 'POST', `/pos/kots/${k.id}/raster`, captain, { width, height, bits })).body).toEqual({ printed: true });
    expect(await until(() => received.length > before)).toBe(true);
    expect(Buffer.from(received.at(-1)!.text, 'latin1').includes(Buffer.from([0x1d, 0x76, 0x30, 0, 72, 0, 40, 0]))).toBe(true); // GS v 0, 72 bytes × 40 rows

    const k2 = (await call('pineridge', 'POST', `/pos/orders/${o}/lines`, captain, { lines: [{ itemId: item('Tandoori roti'), qty: 3 }] })).body.kots[0];
    const n = received.length;
    expect(await until(() => received.length > n, 6000)).toBe(true); // nobody sent a picture: English after 4 s
    expect(received.at(-1)!.text).toContain('3 x Tandoori roti');
    expect((await call('pineridge', 'POST', `/pos/kots/${k2.id}/raster`, captain, { width, height, bits })).body).toEqual({ printed: false }); // too late: not printed twice
    await call('pineridge', 'POST', `/pos/admin/stations/${tandoor.id}`, boss, { nameEn: 'Tandoor', nameHi: 'तंदूर', printerId, kotLanguage: 'en' });
  }, 15_000);
});

describe('room service', () => {
  it("goes on the guest's folio before tax, and the checkout invoice charges the GST: nothing billed twice", async () => {
    const stay = s.inHouse.find(x => x.room === '105')!;
    const o = (await call('pineridge', 'POST', '/pos/orders', captain, { outletId: s.outlets[0]!.id, kind: 'room_service', stayId: stay.id })).body.id;
    await call('pineridge', 'POST', `/pos/orders/${o}/lines`, captain, { lines: [{ itemId: item('Veg biryani'), qty: 1 }, { itemId: item('Sweet lassi'), qty: 1 }] });
    const r = await call('pineridge', 'POST', `/pos/orders/${o}/post-to-room`, captain, { stayId: stay.id });
    expect(r.body).toMatchObject({ room: '105', amountPaise: 34_000 });
    const folio = (await call('pineridge', 'GET', `/desk/stays/${stay.id}`, desk)).body;
    expect(JSON.stringify(folio)).toContain('Pine Ridge Restaurant #');
    expect((await owner.db.execute(sql`select count(*)::int as n from document where pos_order_id = ${o}`)).rows[0]).toEqual({ n: 0 });
  });
});

describe('the Hub (cloud hotels print through a small program on their network)', () => {
  it('pairs once, picks up the bill slip, and reports it printed; a wrong token gets nothing', async () => {
    const aman = await login('doondhaba', 'aman@doondhaba.com');
    const setup = (await call('doondhaba', 'GET', '/pos/setup', aman)).body as Setup & { outlets: { id: string; prefix: string; nameEn: string }[] };
    const p = (await call('doondhaba', 'POST', '/pos/admin/printers', aman, { name: 'Counter thermal', kind: 'hub', address: '192.168.1.60', width: 80 })).body.id;
    await call('doondhaba', 'POST', `/pos/admin/outlets/${setup.outlets[0]!.id}`, aman, { nameEn: setup.outlets[0]!.nameEn, prefix: 'DDR', billPrinterId: p });
    const hub = (await call('doondhaba', 'POST', '/pos/admin/hubs', aman, { name: 'Counter PC' })).body;
    expect(hub.token).toBeTruthy();
    const running = (await call('doondhaba', 'GET', '/pos/floor', aman)).body.orders[0]; // seeded: table 4
    expect((await call('doondhaba', 'POST', `/pos/orders/${running.id}/bill`, aman, {})).status).toBe(200);
    expect((await call('doondhaba', 'GET', '/hub/jobs', '', undefined, { authorization: 'Bearer wrong' })).status).toBe(401);
    const jobs = (await call('doondhaba', 'GET', '/hub/jobs', '', undefined, { authorization: `Bearer ${hub.token}` })).body.jobs;
    expect(jobs).toHaveLength(1);
    expect(jobs[0]).toMatchObject({ kind: 'bill', address: '192.168.1.60' });
    expect(Buffer.from(jobs[0].bytes, 'base64').toString('latin1')).toContain('DDR/');
    expect((await call('doondhaba', 'POST', `/hub/jobs/${jobs[0].id}/done`, '', { ok: true }, { authorization: `Bearer ${hub.token}` })).status).toBe(200);
    expect((await call('doondhaba', 'GET', '/hub/jobs', '', undefined, { authorization: `Bearer ${hub.token}` })).body.jobs).toHaveLength(0);
    // The Hub reports the printers installed on its PC; Admin offers them; a slip for one comes with its name.
    expect((await call('doondhaba', 'POST', '/hub/printers', '', { printers: ['EPSON TM-T82 Receipt'] }, { authorization: `Bearer ${hub.token}` })).status).toBe(200);
    expect((await call('doondhaba', 'GET', '/pos/admin', aman)).body.hubs[0].printers).toEqual(['EPSON TM-T82 Receipt']);
    const usb = (await call('doondhaba', 'POST', '/pos/admin/printers', aman, { name: 'Counter USB', kind: 'hub', device: 'EPSON TM-T82 Receipt', width: 80 })).body.id;
    expect((await call('doondhaba', 'POST', '/pos/admin/printers', aman, { name: 'Both', kind: 'hub', address: '192.168.1.61', device: 'EPSON TM-T82 Receipt', width: 80 })).status).toBe(422); // one or the other
    await call('doondhaba', 'POST', `/pos/admin/printers/${usb}/test`, aman);
    expect((await call('doondhaba', 'GET', '/hub/jobs', '', undefined, { authorization: `Bearer ${hub.token}` })).body.jobs[0]).toMatchObject({ kind: 'test', address: '', device: 'EPSON TM-T82 Receipt' });
    // Another hotel's Hub token is useless here, and Pine Ridge's orders are invisible to Doon Dhaba.
    expect((await call('pineridge', 'GET', '/hub/jobs', '', undefined, { authorization: `Bearer ${hub.token}` })).status).toBe(401);
    const pineOrder = (await owner.db.execute(sql`select o.id from pos_order o join property p on p.id = o.property_id where p.slug = 'pineridge' limit 1`)).rows[0] as { id: string };
    expect((await call('doondhaba', 'GET', `/pos/orders/${pineOrder.id}`, aman)).status).toBe(404);
  });
});
