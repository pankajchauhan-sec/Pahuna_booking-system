/**
 * D-124 online orders end to end: off unless Cynatech turned the add-on on; the owner's settings; the customer's order
 * at the menu's own prices (sold out refused, wrong building refused, below the minimum refused); the status page
 * without the phone number; accept → a delivery order with a KOT → out → delivered, followed on the status page;
 * reject with a reason; pause. Then an offline hotel: the menu from its PC's synced copy, "closed" while the PC is
 * silent, and the signed fetch that hands orders to the PC and brings their status back.
 */
import { createDb, type Db } from '@pahuna/db';
import { seedDemo, startTestDatabase, type RunningDb } from '@pahuna/db/testing';
import { canonicalJson, type OnlineRelayRequest, type SyncBatch } from '@pahuna/domain';
import { sql } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { generateKeyPairSync, randomBytes, sign } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { loadConfig } from '../src/config.js';

let run: RunningDb, close: () => Promise<void>, http: FastifyInstance, owner: { db: Db; pool: { end(): Promise<void> } };
type Res = { status: number; body: any }; // eslint-disable-line @typescript-eslint/no-explicit-any
async function call(method: 'GET' | 'POST', url: string, cookie = '', body?: unknown, host = 'pineridge.cynatech.in'): Promise<Res> {
  const headers: Record<string, string> = { host, cookie };
  if (method !== 'GET') headers['x-pahuna'] = '1';
  const r = await http.inject({ method, url, headers, ...(body !== undefined ? { payload: body as object } : {}) });
  return { status: r.statusCode, body: r.body ? JSON.parse(r.body) : null };
}
async function login(id: string) {
  const r = await http.inject({ method: 'POST', url: '/auth/login', headers: { host: 'pineridge.cynatech.in', 'x-pahuna': '1' }, payload: { id, password: 'Pahuna@2026' } });
  return ([] as string[]).concat(r.headers['set-cookie'] ?? []).map(c => c.split(';')[0]!).find(c => c.startsWith('pahuna_sid='))!;
}

let boss: string, captain: string, pineridge: string, gangaview: string;
let menu: { items: { id: string; nameEn: string; pricePaise: number; available: boolean }[] };
const dish = (name: string) => menu.items.find(i => i.nameEn === name)!;
const SETTINGS = { open: true, outletId: null, minPaise: 20_000, deliveryPaise: 3_000, buildings: ['Tower A', 'Tower B'], from: '00:00', to: '00:00', whatsapp: '9837011111', note: 'Free chai on Fridays' };
const customer = (items: { itemId: string; qty: number }[], extra: Record<string, unknown> = {}) =>
  ({ name: 'Arjun Rawat', phone: '9876543210', company: 'Infosys', building: 'Tower A', floor: '4th floor', wanted: 'asap', note: 'Less spicy', pay: 'upi', items, ...extra });

beforeAll(async () => {
  run = await startTestDatabase();
  const seeded = await seedDemo(run.ownerUrl);
  pineridge = seeded.properties.pineridge!; gangaview = seeded.properties.gangaview!;
  owner = createDb(run.ownerUrl, 2);
  const app = await createApp(loadConfig({ DATABASE_URL: run.appUrl, BASE_DOMAINS: 'cynatech.in', COOKIE_SECURE: 'false' }));
  close = app.close; http = app.app.getHttpAdapter().getInstance() as unknown as FastifyInstance;
  boss = await login('negi@pineridge.in'); captain = await login('9837010002');
}, 180_000);
afterAll(async () => { await close?.(); await owner?.pool.end(); await run?.stop(); });

describe('online orders on a cloud restaurant', () => {
  it('is off until Cynatech turns the add-on on', async () => {
    expect((await call('GET', '/order/menu')).status).toBe(404);
    expect((await call('GET', '/online-orders', captain)).body).toMatchObject({ on: false, orders: [] });
    await owner.db.execute(sql`update property set online_orders = true where id = ${pineridge}`);
    // On, but the owner hasn't opened it yet: the page shows the menu and says paused.
    const m = await call('GET', '/order/menu');
    expect(m.status).toBe(200);
    expect(m.body).toMatchObject({ open: false, closed: 'paused' });
  });

  it('only the owner or a manager sets it up; the page then takes orders', async () => {
    expect((await call('POST', '/online-orders/settings', captain, SETTINGS)).status).toBe(403);
    expect((await call('POST', '/online-orders/settings', boss, { ...SETTINGS, buildings: ['x'] })).status).toBe(422);
    expect((await call('POST', '/online-orders/settings', boss, SETTINGS)).status).toBe(200);
    const s = await call('GET', '/online-orders/settings', boss);
    expect(s.body).toMatchObject({ on: true, orderUrl: 'https://pineridge.cynatech.in/order', settings: { buildings: ['Tower A', 'Tower B'], deliveryPaise: 3_000 } });
    const m = await call('GET', '/order/menu');
    expect(m.body).toMatchObject({ open: true, buildings: ['Tower A', 'Tower B'], deliveryPaise: 3_000, minPaise: 20_000, note: 'Free chai on Fridays', restaurant: { whatsapp: '9837011111' } });
    menu = m.body;
    expect(dish('Dal makhani').pricePaise).toBe(24_000);
  });

  it('a dish taken off the online menu disappears from the page only', async () => {
    const id = dish('Dal makhani').id;
    expect((await call('POST', `/online-orders/items/${id}`, boss, { online: false })).status).toBe(200);
    expect((await call('GET', '/order/menu')).body.items.some((i: { id: string }) => i.id === id)).toBe(false);
    expect((await call('GET', '/pos/setup', captain)).body.items.some((i: { id: string }) => i.id === id)).toBe(true);
    await call('POST', `/online-orders/items/${id}`, boss, { online: true });
  });

  let token = '', orderId = '';
  it('refuses a wrong building, a sold-out dish, a total below the minimum and any price from the page', async () => {
    const dal = dish('Dal makhani').id;
    expect((await call('POST', '/order', '', customer([{ itemId: dal, qty: 2 }], { building: 'Tower Z' }))).body.fields).toHaveProperty('building');
    expect((await call('POST', '/order', '', customer([{ itemId: dal, qty: 2 }], { pricePaise: 1 }))).status).toBe(422); // strict: no price field
    const other = menu.items.find(i => i.id !== dal)!;
    expect((await call('POST', `/kds/items/${other.id}/availability`, captain, { available: false })).status).toBe(200);
    const soldOut = await call('POST', '/order', '', customer([{ itemId: other.id, qty: 5 }]));
    expect(soldOut.body, JSON.stringify(soldOut.body)).toMatchObject({ code: 'out_of_stock' });
    expect((await call('GET', '/order/menu')).body.items.find((i: { id: string }) => i.id === other.id).available).toBe(false);
    await call('POST', `/kds/items/${other.id}/availability`, captain, { available: true });
    const cheap = menu.items.filter(i => i.pricePaise < 20_000).sort((a, b) => a.pricePaise - b.pricePaise)[0]!;
    expect((await call('POST', '/order', '', customer([{ itemId: cheap.id, qty: 1 }]))).body.code).toBe('below_minimum');
  });

  it('takes the order at the menu’s prices; the status page never shows the phone number', async () => {
    const dal = dish('Dal makhani').id;
    const r = await call('POST', '/order', '', customer([{ itemId: dal, qty: 1 }, { itemId: dal, qty: 1 }]));
    expect(r.status).toBe(201);
    token = r.body.token;
    const st = await call('GET', `/order/status/${token}`);
    expect(st.body).toMatchObject({ status: 'new', subtotalPaise: 48_000, deliveryPaise: 3_000, totalPaise: 51_000, building: 'Tower A', items: [{ name: 'Dal makhani', qty: 2, unitPaise: 24_000 }] });
    expect(st.body.phone).toBeUndefined();
    expect(st.body.token).toBeUndefined();
    expect((await call('GET', '/order/status/not-a-real-token-at-all-xyz')).status).toBe(404);
    const list = await call('GET', '/online-orders', captain);
    expect(list.body.orders[0]).toMatchObject({ status: 'new', phone: '9876543210', company: 'Infosys' });
    orderId = list.body.orders[0].id;
  });

  it('accept: a delivery order with the KOT, then out and delivered, followed on the status page', async () => {
    const a = await call('POST', `/online-orders/${orderId}/accept`, captain, { etaMin: 20 });
    expect(a.status).toBe(200);
    expect((await call('POST', `/online-orders/${orderId}/accept`, captain, { etaMin: 20 })).body.code).toBe('already_decided');
    const pos = a.body.posOrderId as string;
    expect((await call('POST', `/pos/orders/${pos}/kot`, captain)).status).toBe(200);
    const o = (await call('GET', `/pos/orders/${pos}`, captain)).body;
    expect(o).toMatchObject({ kind: 'delivery', guestName: 'Arjun Rawat', phone: '9876543210', delivery: { address: 'Infosys, Tower A, Floor 4th floor', chargePaise: 3_000, pay: 'upi', status: 'preparing' } });
    expect(o.lines).toHaveLength(1);
    expect(o.lines[0]).toMatchObject({ qty: 2, unitPaise: 24_000 });
    expect((await call('GET', `/order/status/${token}`)).body).toMatchObject({ status: 'accepted', etaMin: 20 });

    expect((await call('POST', `/pos/orders/${pos}/bill`, captain, {})).status).toBe(200);
    expect((await call('POST', `/pos/orders/${pos}/delivery`, captain, { status: 'out', rider: 'Sonu' })).status).toBe(200);
    expect((await call('GET', `/order/status/${token}`)).body.status).toBe('out');
    expect((await call('POST', `/pos/orders/${pos}/delivery`, captain, { status: 'delivered' })).status).toBe(200);
    const done = (await call('GET', `/order/status/${token}`)).body;
    expect(done.status).toBe('delivered');
    expect(done.deliveredAt).toBeTruthy();
  });

  it('reject with a reason the customer sees; a paused restaurant takes no orders', async () => {
    const dal = dish('Dal makhani').id;
    const r = await call('POST', '/order', '', customer([{ itemId: dal, qty: 1 }], { phone: '9876543211' }));
    const id = (await call('GET', '/online-orders', captain)).body.orders.find((o: { phone: string }) => o.phone === '9876543211').id;
    expect((await call('POST', `/online-orders/${id}/reject`, captain, { reason: 'Kitchen closing' })).status).toBe(200);
    expect((await call('GET', `/order/status/${r.body.token}`)).body).toMatchObject({ status: 'rejected', reason: 'Kitchen closing' });

    expect((await call('POST', '/online-orders/open', captain, { open: false })).status).toBe(200);
    expect((await call('POST', '/order', '', customer([{ itemId: dal, qty: 1 }]))).body.code).toBe('closed');
    await call('POST', '/online-orders/open', captain, { open: true });
    const audit = (await owner.db.execute(sql`select action from audit_event where property_id = ${pineridge} and action like 'online.%' order by id`)).rows.map(r => (r as { action: string }).action);
    expect(audit).toEqual(expect.arrayContaining(['online.settings', 'online.accepted', 'online.rejected', 'online.paused', 'online.opened']));
  });
});

describe('online orders for a hotel on its own PC', () => {
  const pc = generateKeyPairSync('ed25519'), FP = 'pc-fingerprint-online';
  const outlet = '11111111-1111-4111-8111-111111111111', cat = '22222222-2222-4222-8222-222222222222', item = '33333333-3333-4333-8333-333333333333';
  const signed = <T extends object>(b: T) => sign(null, Buffer.from(canonicalJson(b)), pc.privateKey).toString('base64');
  const relay = (extra: Partial<OnlineRelayRequest> = {}) => {
    const request: OnlineRelayRequest = { v: 1, propertyId: gangaview, fingerprint: FP, nonce: randomBytes(18).toString('base64url'), at: new Date().toISOString(), ack: [], updates: [], ...extra };
    return call('POST', '/sync/orders', '', { request, signature: signed(request) }, 'api.cynatech.in');
  };
  const G = 'gangaview.cynatech.in';

  it('the menu comes from the PC’s synced copy; closed while the PC is silent', async () => {
    await owner.db.execute(sql`update licence_key set device_fingerprint = ${FP}, device_public_key = ${pc.publicKey.export({ type: 'spki', format: 'pem' })},
      activated_at = now(), device = 'COUNTER-PC' where property_id = ${gangaview} and revoked_at is null`);
    await owner.db.execute(sql`update property set online_orders = true where id = ${gangaview}`);
    const rows: SyncBatch['rows'] = [
      { t: 'property_setting', k: gangaview, c: 1, d: { property_id: gangaview, online_open: true, online_from: '00:00', online_to: '00:00', online_min_paise: 0, online_delivery_paise: 0, online_buildings: [], online_whatsapp: '9412055550', online_note: '' } },
      { t: 'outlet', k: outlet, c: 2, d: { id: outlet, active: true, name_en: 'Cafe', created_at: '2026-12-01T00:00:00Z' } },
      { t: 'menu_category', k: cat, c: 3, d: { id: cat, outlet_id: outlet, active: true, name_en: 'Snacks', name_hi: '', sort: 0 } },
      { t: 'menu_item', k: item, c: 4, d: { id: item, category_id: cat, active: true, available: true, online: true, name_en: 'Maggi', name_hi: 'मैगी', price_paise: 6000, veg: true, sort: 0 } },
    ];
    const batch: SyncBatch = { v: 1, propertyId: gangaview, fingerprint: FP, from: 0, to: 4, rows, meta: { appVersion: '1.4.0', backupAt: null, backupCopyAt: null }, sentAt: new Date().toISOString() };
    expect((await call('POST', '/sync/push', '', { batch, signature: signed(batch) }, 'api.cynatech.in')).status).toBe(200);
    const m = await call('GET', '/order/menu', '', undefined, G);
    expect(m.body).toMatchObject({ open: false, closed: 'pc_offline', items: [{ id: item, nameEn: 'Maggi', pricePaise: 6000 }] });
    expect((await call('POST', '/order', '', customer([{ itemId: item, qty: 2 }], { building: 'Laxman Jhula' }), G)).body.code).toBe('closed');
  });

  it('only that PC can fetch; once it does, orders flow to it and its answers reach the customer', async () => {
    const forged = { request: { v: 1, propertyId: gangaview, fingerprint: FP, nonce: randomBytes(18).toString('base64url'), at: new Date().toISOString(), ack: [], updates: [] }, signature: 'AAAA' };
    expect((await call('POST', '/sync/orders', '', forged, 'api.cynatech.in')).body.code).toBe('not_this_pc');
    expect((await relay({ at: new Date(Date.now() - 3_600_000).toISOString() })).body.code).toBe('clock');
    const first = await relay();
    expect(first.body).toMatchObject({ on: true, orderUrl: 'https://gangaview.cynatech.in/order', orders: [] });

    const placed = await call('POST', '/order', '', customer([{ itemId: item, qty: 2 }], { building: 'Laxman Jhula' }), G);
    expect(placed.status).toBe(201);
    const got = await relay();
    expect(got.body.orders).toHaveLength(1);
    const o = got.body.orders[0];
    expect(o).toMatchObject({ name: 'Arjun Rawat', phone: '9876543210', total_paise: '12000', token: placed.body.token });
    expect((await relay()).body.orders).toHaveLength(1); // not acknowledged yet: sent again, safe to repeat
    const at = new Date().toISOString();
    const acked = await relay({ ack: [o.id], updates: [{ id: o.id, status: 'accepted', etaMin: 25, reason: null, at }] });
    expect(acked.body.orders).toHaveLength(0);
    expect((await call('GET', `/order/status/${placed.body.token}`, '', undefined, G)).body).toMatchObject({ status: 'accepted', etaMin: 25 });
    // Status only moves forward: a late, older update can't take it back.
    await relay({ updates: [{ id: o.id, status: 'delivered', etaMin: null, reason: null, at }] });
    await relay({ updates: [{ id: o.id, status: 'accepted', etaMin: 25, reason: null, at }] });
    expect((await call('GET', `/order/status/${placed.body.token}`, '', undefined, G)).body.status).toBe('delivered');
    // The hotel's staff screens stay on the PC.
    expect((await call('GET', '/online-orders', '', undefined, G)).status).toBe(401);
  });
});
