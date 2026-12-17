/**
 * S11 end to end, features buyers ask for:
 *  - D-60: every adult and child in the room, with their own ID (same rules), Form C each, all in the registers;
 *  - D-13: the optional service charge: off by default, its own line, GST at the food rate, removed with one tap
 *    (recorded), into reports, Tally and room posting;
 *  - D-66: refund of a settled bill (some items), manager's PIN, credit note, money out in collection / shift / leaks;
 *  - D-48: the invoice by email through the outbox (queued while the mail server is away, then sent).
 */
import { createDb, withTenant, type Db } from '@pahuna/db';
import { seedDemo, startTestDatabase, type RunningDb } from '@pahuna/db/testing';
import { istDate, posDay } from '@pahuna/domain';
import { sql } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { randomBytes } from 'node:crypto';
import { createServer, type Server } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { sendQueued } from '../src/audit/notify.js';
import { createApp } from '../src/app.js';
import { loadConfig, type Config } from '../src/config.js';

let run: RunningDb, close: () => Promise<void>, http: FastifyInstance, owner: { db: Db; pool: { end(): Promise<void> } }, appDb: { db: Db; pool: { end(): Promise<void> } };
let cfg: Config, ids: Record<string, string>;
type Res = { status: number; body: any; text: string }; // eslint-disable-line @typescript-eslint/no-explicit-any
async function call(method: 'GET' | 'POST', url: string, cookie: string, body?: unknown, site = 'pineridge'): Promise<Res> {
  const headers: Record<string, string> = { host: `${site}.cynatech.in`, cookie };
  if (method !== 'GET') headers['x-pahuna'] = '1';
  const r = await http.inject({ method, url, headers, ...(body !== undefined ? { payload: body as object } : {}) });
  let parsed: unknown = null;
  try { parsed = r.body ? JSON.parse(r.body) : null; } catch { parsed = null; }
  return { status: r.statusCode, body: parsed, text: r.body };
}
async function login(id: string, site = 'pineridge') {
  const r = await http.inject({ method: 'POST', url: '/auth/login', headers: { host: `${site}.cynatech.in`, 'x-pahuna': '1' }, payload: { id, password: 'Pahuna@2026' } });
  return ([] as string[]).concat(r.headers['set-cookie'] ?? []).map(c => c.split(';')[0]!).find(c => c.startsWith('pahuna_sid='))!;
}

/** A mail server that keeps each message; while `away`, it answers "try later" (like no internet). */
const mails: string[] = [];
let smtp: Server, smtpPort = 0, away = false;
function fakeSmtp() {
  smtp = createServer(s => {
    if (away) { s.end('421 try again later\r\n'); return; }
    let data = false, buf = '';
    s.write('220 fake ESMTP\r\n');
    s.on('data', d => {
      buf += d.toString();
      if (data) { if (buf.includes('\r\n.\r\n')) { mails.push(buf); buf = ''; data = false; s.write('250 queued\r\n'); } return; }
      let i;
      while ((i = buf.indexOf('\r\n')) >= 0) {
        const line = buf.slice(0, i); buf = buf.slice(i + 2);
        if (/^EHLO/i.test(line)) s.write('250-fake\r\n250 OK\r\n');
        else if (/^DATA/i.test(line)) { data = true; s.write('354 go\r\n'); return; }
        else if (/^QUIT/i.test(line)) { s.end('221 bye\r\n'); return; }
        else s.write('250 OK\r\n');
      }
    });
  });
  return new Promise<void>(ok => smtp.listen(0, '127.0.0.1', () => { smtpPort = (smtp.address() as { port: number }).port; ok(); }));
}
const decoded = (mail: string) => [...mail.matchAll(/base64\r\n\r\n([A-Za-z0-9+/=\r\n]+?)\r\n(?:--|\.\r\n)/g)].map(m => Buffer.from(m[1]!.replace(/\r\n/g, ''), 'base64').toString('utf8')).join('\n');
const until = async (ok: () => boolean | Promise<boolean>, ms = 4000) => { const t0 = Date.now(); while (!(await ok()) && Date.now() - t0 < ms) await new Promise(r => setTimeout(r, 30)); return ok(); };

let desk: string, boss: string, manager: string, captain: string, ritu: string, pooja: string;
let rack: { rooms: { id: string; number: string; state: string }[] }, familyStay = '';
const today = istDate();

beforeAll(async () => {
  await fakeSmtp();
  run = await startTestDatabase();
  ids = (await seedDemo(run.ownerUrl)).properties;
  owner = createDb(run.ownerUrl, 2);
  appDb = createDb(run.appUrl, 2);
  cfg = loadConfig({ DATABASE_URL: run.appUrl, BASE_DOMAINS: 'cynatech.in', COOKIE_SECURE: 'false', ID_KEY: randomBytes(32).toString('base64'),
    SMTP_URL: `smtp://127.0.0.1:${smtpPort}`, SMTP_FROM: 'Pahuna <noreply@cynatech.in>' });
  const app = await createApp(cfg);
  close = app.close; http = app.app.getHttpAdapter().getInstance() as unknown as FastifyInstance;
  desk = await login('9837010001'); boss = await login('negi@pineridge.in'); manager = await login('9837010000'); captain = await login('9837010002');
  ritu = await login('ritu.bhatt@gmail.com', 'gangaview');
  pooja = (await call('GET', '/approvers', captain)).body.approvers.find((a: { role: string }) => a.role === 'manager').id;
  rack = (await call('GET', '/desk/rack', desk)).body;
}, 180_000);
afterAll(async () => { await close?.(); await owner?.pool.end(); await appDb?.pool.end(); await run?.stop(); smtp?.close(); });

const freeRooms = () => rack.rooms.filter(r => r.state === 'vac');
const passport = (no: string) => ({ type: 'passport', masked: `${'X'.repeat(no.length - 4)}${no.slice(-4)}`, passport: { number: no, country: 'GBR', expires: '2031-01-01' } });
const formC = { birthDate: '1987-03-02', passportIssuedAt: 'London', passportIssuedOn: '2021-01-01', visaNumber: 'V1234567', visaType: 'e_tourist', visaExpires: '2027-03-01',
  arrivedIndiaOn: today, portOfArrival: 'Delhi airport', addressAbroad: '12 High Street, Leeds', arrivedFrom: 'London, UK' };

// ======================================================================================================== D-60
describe('everyone in the room (D-60)', () => {
  let stayId: string;
  it('a family checks in together: the spouse with Aadhaar, a child without ID, a foreign friend with passport and Form C', async () => {
    const room = freeRooms()[0]!;
    const r = await call('POST', '/desk/walk-in', desk, {
      roomId: room.id, guest: { name: 'Sunita Rawat', phone: '9837066611', city: 'Gopeshwar' }, idProof: { type: 'aadhaar', masked: 'XXXX XXXX 4821' },
      nights: 2, adults: 2, children: 0, plan: 'EP', advance: null, consent: { registration: true, marketing: false },
      companions: [
        { name: 'Mohan Rawat', ageGroup: 'adult', relation: 'spouse', idProof: { type: 'aadhaar', masked: 'XXXX XXXX 1199' } },
        { name: 'Aarav Rawat', ageGroup: 'child', age: 9, relation: 'child' },
        { name: 'Jane Smith', ageGroup: 'adult', relation: 'friend', nationality: 'GBR', gender: 'F', idProof: passport('Z7654321'), formC },
      ],
    });
    expect(r.status).toBe(201);
    stayId = r.body.stayId; familyStay = stayId;
    const f = (await call('GET', `/desk/stays/${stayId}`, desk)).body;
    expect(f.companions.map((c: { name: string }) => c.name)).toEqual(['Mohan Rawat', 'Aarav Rawat', 'Jane Smith']);
    expect(f.companions[0].idProof).toEqual({ type: 'aadhaar', masked: 'XXXX XXXX 1199', verified: true });
    expect(f.companions[1].idProof).toBeNull();
    expect(f.companions[2].formC).toBe('pending');
    expect(f.stay).toMatchObject({ adults: 3, children: 1 }); // the head count grew to fit everyone listed
    // registration consent recorded for each of them; marketing never assumed
    const c = (await owner.db.execute(sql`select g.name, c.purpose, c.granted from consent c join guest g on g.id = c.guest_id join stay_guest sg on sg.guest_id = g.id where sg.stay_id = ${stayId} order by g.name, c.purpose`)).rows;
    expect(c.filter(x => x.purpose === 'registration').every(x => x.granted)).toBe(true);
    expect(c.filter(x => x.purpose === 'marketing').every(x => !x.granted)).toBe(true);
  });
  it('the same rules as the main guest: an adult without ID, or an unmasked Aadhaar, is refused', async () => {
    expect((await call('POST', `/desk/stays/${stayId}/companions`, desk, { companions: [{ name: 'Ravi Negi', ageGroup: 'adult', relation: 'relative' }] })).body.code).toBe('invalid_input');
    expect((await call('POST', `/desk/stays/${stayId}/companions`, desk, { companions: [{ name: 'Ravi Negi', ageGroup: 'adult', relation: 'relative', idProof: { type: 'aadhaar', masked: '234567891234' } }] })).status).toBe(422);
    expect((await call('POST', `/desk/stays/${stayId}/companions`, desk, { companions: [{ name: 'Tom Smith', ageGroup: 'child', age: 8, relation: 'child', nationality: 'GBR', idProof: passport('Z1112223') }] })).status).toBe(422); // Form C
  });
  it('someone added later from the stay: their own Form C, due within 24 hours of arrival; the change is audited', async () => {
    const r = await call('POST', `/desk/stays/${stayId}/companions`, desk, { companions: [{ name: 'Tom Smith', ageGroup: 'child', age: 8, relation: 'child', nationality: 'GBR', gender: 'M',
      idProof: passport('Z1112223'), formC: { ...formC, birthDate: '2018-05-05' } }] });
    expect(r.status).toBe(201);
    const forms = (await call('GET', '/registers/form-c', desk)).body.forms.filter((x: { room: string; name: string }) => x.name === 'Jane Smith' || x.name === 'Tom Smith');
    expect(forms.map((x: { name: string }) => x.name).sort()).toEqual(['Jane Smith', 'Tom Smith']);
    expect(forms.every((x: { status: string; dueAt: string }) => x.status === 'pending' && !!x.dueAt)).toBe(true);
    const tom = forms.find((x: { name: string }) => x.name === 'Tom Smith');
    const detail = (await call('GET', `/registers/form-c/${tom.id}`, desk)).body;
    expect(detail.fields.find((x: { key: string }) => x.key === 'passportNumber').value).toBe('Z1112223');
    expect(detail.fields.find((x: { key: string }) => x.key === 'givenName').value).toBe('Tom');
    const a = (await owner.db.execute(sql`select data from audit_event where action = 'stay.companions_added' and entity_id = ${stayId}`)).rows[0] as { data: { people: unknown[] } };
    expect(a.data.people).toHaveLength(1);
  });
  it('the police register lists every person, the main guest marked; persons are counted once', async () => {
    const reg = (await call('GET', `/registers/police?from=${today}&to=${today}`, desk)).body;
    const col = (k: string) => reg.header.indexOf(k);
    const mine = reg.rows.filter((r: string[]) => ['Sunita Rawat', 'Mohan Rawat', 'Aarav Rawat', 'Jane Smith', 'Tom Smith'].includes(r[col('Name')]!));
    expect(mine.map((r: string[]) => r[col('Name')])).toEqual(['Sunita Rawat', 'Mohan Rawat', 'Aarav Rawat', 'Jane Smith', 'Tom Smith']);
    expect(mine[0][col('Main guest / with')]).toBe('Main guest');
    expect(mine[1][col('Main guest / with')]).toBe('Spouse, with Sunita Rawat');
    expect(mine[2][col('Age')]).toBe('9');
    expect(mine[3][col('ID number')]).toBe('XXXX4321');
    expect(mine[0][col('Persons with them')]).toBe('4');
    expect(mine[1][col('Persons with them')]).toBe('');
    const hi = (await call('GET', `/registers/guest?from=${today}&to=${today}&lang=hi`, desk)).body;
    expect(hi.rows.some((r: string[]) => r.includes('मुख्य अतिथि'))).toBe(true);
  });
  it('a companion\'s guest profile shows the stay, with whom; the restaurant captain can\'t add people', async () => {
    const g = (await call('GET', '/guests?q=Mohan Rawat', desk)).body.guests[0];
    const p = (await call('GET', `/guests/${g.id}`, desk)).body;
    expect(p.stays[0]).toMatchObject({ withGuest: 'Sunita Rawat' });
    expect((await call('POST', `/desk/stays/${stayId}/companions`, captain, { companions: [{ name: 'Ravi Negi', ageGroup: 'child', relation: 'relative' }] })).body.code).toBe('role_not_allowed');
  });
  it('RLS: another hotel sees none of it', async () => {
    const theirs = await withTenant(appDb.db, ids.gangaview!, async tx => (await tx.execute(sql`select count(*)::int as n from stay_guest`)).rows[0] as { n: number });
    const ours = await withTenant(appDb.db, ids.pineridge!, async tx => (await tx.execute(sql`select count(*)::int as n from stay_guest`)).rows[0] as { n: number });
    expect(theirs.n).toBe(0);
    expect(ours.n).toBeGreaterThanOrEqual(4);
    expect((await call('GET', `/desk/stays/${stayId}`, ritu, undefined, 'gangaview')).status).toBe(404);
  });
});

// ======================================================================================================== D-13
type Setup = { outlets: { id: string; prefix: string; nameEn: string; serviceChargeBp: number }[]; items: { id: string; nameEn: string }[]; tables: { id: string; name: string }[]; inHouse: { id: string; room: string }[] };
let s: Setup;
const item = (en: string) => s.items.find(i => i.nameEn === en)!.id;
/** A table with no running order (the demo restaurant has some busy ones). */
async function freeTable() {
  const busy = new Set(((await call('GET', `/pos/floor?outletId=${s.outlets[0]!.id}`, captain)).body.orders as { tableId: string | null }[]).map(o => o.tableId));
  return s.tables.find(t => !busy.has(t.id))!.id;
}
async function order(_tbl: string, lines: { item: string; qty: number }[], who = captain) {
  const o = await call('POST', '/pos/orders', who, { outletId: s.outlets[0]!.id, kind: 'dine_in', tableId: await freeTable(), covers: 2 });
  expect(o.status).toBe(201);
  expect((await call('POST', `/pos/orders/${o.body.id}/lines`, who, { lines: lines.map(l => ({ itemId: item(l.item), qty: l.qty })) })).status).toBe(200);
  return o.body.id as string;
}

describe('the optional service charge (D-13)', () => {
  let removedOn: string, billedOrder: string;
  it('is off by default; only the owner turns it on (0–10%), in Admin → Restaurant', async () => {
    s = (await call('GET', '/pos/setup', captain)).body;
    expect(s.outlets[0]!.serviceChargeBp).toBe(0);
    const o = await order('3', [{ item: 'Dal makhani', qty: 1 }]);
    expect((await call('GET', `/pos/orders/${o}`, captain)).body.serviceCharge).toMatchObject({ bp: 0, paise: 0 });
    const out = s.outlets[0]!;
    expect((await call('POST', `/pos/admin/outlets/${out.id}`, captain, { nameEn: out.nameEn, prefix: out.prefix, serviceChargeBp: 500 })).body.code).toBe('role_not_allowed');
    expect((await call('POST', `/pos/admin/outlets/${out.id}`, boss, { nameEn: out.nameEn, prefix: out.prefix, serviceChargeBp: 1500 })).status).toBe(422);
    expect((await call('POST', `/pos/admin/outlets/${out.id}`, boss, { nameEn: out.nameEn, prefix: out.prefix, serviceChargeBp: 500 })).status).toBe(200);
    s = (await call('GET', '/pos/setup', captain)).body;
    expect(s.outlets[0]!.serviceChargeBp).toBe(500);
    // the running order now shows it, as its own line, before the bill
    const v = (await call('GET', `/pos/orders/${o}`, captain)).body;
    expect(v.serviceCharge).toMatchObject({ outletBp: 500, bp: 500, removed: false });
    expect(v.serviceCharge.paise).toBe(Math.round(v.lines[0].amountPaise * 0.05));
    removedOn = o;
  });
  it('the guest asks: one tap removes it, no manager needed, and it is recorded', async () => {
    const r = await call('POST', `/pos/orders/${removedOn}/service-charge`, captain, { on: false });
    expect(r.status).toBe(200);
    const v = (await call('GET', `/pos/orders/${removedOn}`, captain)).body;
    expect(v.serviceCharge).toMatchObject({ bp: 0, paise: 0, removed: true, reason: 'Guest asked to remove it' });
    const a = (await owner.db.execute(sql`select actor_label, data from audit_event where action = 'pos.service_charge_removed' and entity_id = ${removedOn}`)).rows[0] as { data: { bp: number } };
    expect(a.data.bp).toBe(500);
    const b = await call('POST', `/pos/orders/${removedOn}/bill`, captain, {});
    const doc = (await call('GET', `/documents/${b.body.documentId}`, boss)).body;
    expect(doc.lines.some((l: { chargeCode: string }) => l.chargeCode === 'SERVICE_CHARGE')).toBe(false);
    expect(doc.pos.serviceChargeBp).toBe(0);
  });
  it('on the bill: its own line, "optional", GST at the food rate and SAC; the totals add up', async () => {
    billedOrder = await order('4', [{ item: 'Dal makhani', qty: 2 }, { item: 'Butter naan', qty: 4 }]);
    const b = await call('POST', `/pos/orders/${billedOrder}/bill`, captain, {});
    expect(b.status).toBe(200);
    const doc = (await call('GET', `/documents/${b.body.documentId}`, boss)).body;
    const sc = doc.lines.find((l: { chargeCode: string }) => l.chargeCode === 'SERVICE_CHARGE');
    const food = doc.lines.filter((l: { chargeCode: string }) => l.chargeCode === 'FNB');
    expect(sc.description).toBe('Service charge (optional) @ 5%');
    expect(sc.taxablePaise).toBe(Math.round(food.reduce((a: number, l: { taxablePaise: number }) => a + l.taxablePaise, 0) * 0.05));
    expect([sc.sac, sc.rateBp]).toEqual([food[0].sac, food[0].rateBp]);
    expect(sc.cgstPaise).toBe(sc.sgstPaise);
    expect(doc.totals.taxablePaise).toBe(food.reduce((a: number, l: { taxablePaise: number }) => a + l.taxablePaise, 0) + sc.taxablePaise);
    expect(doc.pos.serviceChargeBp).toBe(500);
  });
  it('removed after the bill is printed (not yet paid): a credit note cancels it and a new bill comes without it, in one step', async () => {
    const before = (await call('GET', `/pos/orders/${billedOrder}`, captain)).body;
    const r = await call('POST', `/pos/orders/${billedOrder}/service-charge`, captain, { on: false, reason: 'Guest asked' });
    expect(r.status).toBe(200);
    expect(r.body.creditNote.number).toMatch(/^CPRR\//);
    expect(r.body.documentId).not.toBe(before.documentId);
    const after = (await call('GET', `/pos/orders/${billedOrder}`, captain)).body;
    expect(after.status).toBe('billed');
    expect(after.totals.grandTotalPaise).toBeLessThan(before.totals.grandTotalPaise);
    const cn = (await call('GET', `/documents/${r.body.creditNote.documentId}`, boss)).body;
    expect(cn.totals.grandTotalPaise).toBe(-before.totals.grandTotalPaise);
    expect(cn.against.reason).toContain("Service charge removed at the guest's request");
    expect((await call('POST', `/pos/orders/${billedOrder}/settle`, captain, { payments: [{ mode: 'cash', amountPaise: after.totals.grandTotalPaise }] })).status).toBe(200);
  });
  it('room service posted to a room: the service charge is its own folio line, taxed with the food at checkout', async () => {
    const stay = s.inHouse[0] ?? (await call('GET', '/pos/setup', captain)).body.inHouse[0];
    const o = await call('POST', '/pos/orders', captain, { outletId: s.outlets[0]!.id, kind: 'room_service', stayId: stay.id });
    await call('POST', `/pos/orders/${o.body.id}/lines`, captain, { lines: [{ itemId: item('Dal makhani'), qty: 1 }] });
    const r = await call('POST', `/pos/orders/${o.body.id}/post-to-room`, captain, { stayId: stay.id });
    expect(r.status).toBe(200);
    expect(r.body.serviceChargePaise).toBe(Math.round(r.body.amountPaise * 0.05));
    const f = (await call('GET', `/desk/stays/${stay.id}`, desk)).body;
    const line = f.lines.find((l: { chargeCode: string; description: string }) => l.chargeCode === 'SERVICE_CHARGE');
    expect(line.amountPaise).toBe(r.body.serviceChargePaise);
    const billed = f.bill.lines.find((l: { chargeCode: string }) => l.chargeCode === 'SERVICE_CHARGE');
    const food = f.bill.lines.find((l: { chargeCode: string }) => l.chargeCode === 'FNB_ROOMSVC');
    expect([billed.sac, billed.rateBp]).toEqual([food.sac, food.rateBp]);
  });
  it('flows into the reports (item-wise by outlet, GST register) and the Tally export', async () => {
    const items = (await call('GET', `/reports/items?from=${posDay()}&to=${today}`, boss)).body;
    const out = (items.tables ?? []).find((t: { id: string }) => t.id === 'by_outlet');
    expect(out.rows[0].serviceCharge).toBeGreaterThan(0);
    const reg = (await call('GET', `/reports/gst_register?from=${posDay()}&to=${today}`, boss)).body;
    const summary = reg.tables.find((t: { id: string }) => t.id === 'tax_summary');
    const docs = (await owner.db.execute(sql`select sum((l->>'taxablePaise')::bigint)::int as t from document d cross join lateral jsonb_array_elements(d.snapshot->'lines') l where d.doc_date between ${posDay()} and ${today}`)).rows[0] as { t: number };
    expect(summary.totals.taxable + summary.totals.nonGst).toBe(docs.t);
    const x = await call('GET', `/exports/tally?from=${posDay()}&to=${today}`, boss);
    expect(x.status).toBe(200);
    expect(x.text).toContain('<LEDGERNAME>Service Charge</LEDGERNAME>');
  });
});

// ======================================================================================================== D-66
describe('refund of a settled restaurant bill (D-66)', () => {
  let o: string, lines: { id: string; name: { en: string }; qty: number; amountPaise: number }[], first: { documentId: string; amountPaise: number };
  it('a captain can\'t refund alone: a manager approves with their PIN; a wrong PIN is refused', async () => {
    expect((await call('POST', '/shifts/open', captain, { openingPaise: 100_000 })).status).toBe(201);
    o = await order('5', [{ item: 'Dal makhani', qty: 1 }, { item: 'Butter naan', qty: 3 }]);
    const b = await call('POST', `/pos/orders/${o}/bill`, captain, {});
    const total = (await call('GET', `/pos/orders/${o}`, captain)).body.totals.grandTotalPaise;
    expect((await call('POST', `/pos/orders/${o}/refund`, captain, { items: [], mode: 'cash', reason: 'x' })).status).toBe(422);
    // not paid yet: no refund
    lines = (await call('GET', `/pos/orders/${o}`, captain)).body.lines;
    const naan = lines.find(l => l.name.en === 'Butter naan')!;
    expect((await call('POST', `/pos/orders/${o}/refund`, captain, { items: [{ lineId: naan.id, qty: 1 }], mode: 'cash', reason: 'Burnt naan' })).body.code).toBe('not_settled');
    expect((await call('POST', `/pos/orders/${o}/settle`, captain, { payments: [{ mode: 'cash', amountPaise: total }] })).status).toBe(200);
    expect(b.status).toBe(200);
    expect((await call('POST', `/pos/orders/${o}/refund`, captain, { items: [{ lineId: naan.id, qty: 1 }], mode: 'cash', reason: 'Burnt naan' })).body).toMatchObject({ code: 'approval_needed', action: 'pos.refund' });
    expect((await call('POST', `/pos/orders/${o}/refund`, captain, { items: [{ lineId: naan.id, qty: 1 }], mode: 'cash', reason: 'Burnt naan', approval: { approverId: pooja, pin: '9999' } })).body.code).toBe('approval_refused');
  });
  it('one naan of three: a partial credit note from the credit-note series, its share of the service charge, money back in cash', async () => {
    const naan = lines.find(l => l.name.en === 'Butter naan')!;
    const r = await call('POST', `/pos/orders/${o}/refund`, captain, { items: [{ lineId: naan.id, qty: 1 }], mode: 'cash', reason: 'Burnt naan', approval: { approverId: pooja, pin: '1234' } });
    expect(r.status).toBe(201);
    expect(r.body.full).toBe(false);
    expect(r.body.number).toMatch(/^CPRR\//);
    first = r.body;
    const cn = (await call('GET', `/documents/${r.body.documentId}`, boss)).body;
    expect(cn.docType).toBe('credit_note');
    const unit = naan.amountPaise / naan.qty;
    expect(cn.lines.map((l: { chargeCode: string; taxablePaise: number }) => [l.chargeCode, l.taxablePaise])).toEqual([['FNB', -unit], ['SERVICE_CHARGE', -Math.round(unit * 0.05)]]);
    expect(cn.totals.grandTotalPaise).toBe(-r.body.amountPaise);
    const ap = (await owner.db.execute(sql`select a.action, u.name from approval a join app_user u on u.id = a.approved_by where a.entity_id = ${o} and a.action = 'pos.refund'`)).rows[0] as { name: string };
    expect(ap.name).toBeTruthy();
    // can't refund more than is left
    expect((await call('POST', `/pos/orders/${o}/refund`, manager, { items: [{ lineId: naan.id, qty: 3 }], mode: 'cash', reason: 'Too many' })).body.code).toBe('too_many');
    // a plain credit note on a paid bill points to Refund
    expect((await call('POST', `/documents/${(await call('GET', `/pos/orders/${o}`, captain)).body.documentId}/credit-note`, manager, { reason: 'Wrong' })).body.code).toBe('already_paid');
  });
  it('shows as money out: daily collection, the cashier\'s shift, the leak report, restaurant settlement', async () => {
    const col = (await call('GET', `/reports/collection?from=${posDay()}&to=${today}`, boss)).body;
    const pay = col.tables.find((t: { id: string }) => t.id === 'payments');
    expect(pay.rows.some((p: { kind: string; amount: number; area: string }) => p.kind === 'refund' && p.area === 'restaurant' && p.amount === -first.amountPaise)).toBe(true);
    const shift = (await call('GET', '/shifts', captain)).body.open;
    const paid = (await owner.db.execute(sql`select coalesce(sum(amount_paise), 0)::int as p from pos_payment p join app_user u on u.id = p.created_by where u.mobile = '9837010002' and p.mode = 'cash' and p.created_at >= ${shift.openedAt}`)).rows[0] as { p: number };
    expect(shift.expectedPaise).toBe(100_000 + paid.p - first.amountPaise);
    const leaks = (await call('GET', `/reports/leaks?from=${posDay()}&to=${today}`, boss)).body.sections;
    expect(leaks.restaurantRefunds[0]).toMatchObject({ amountPaise: first.amountPaise, reason: 'Burnt naan', by: expect.any(String), approvedBy: expect.any(String) });
    const items = (await call('GET', `/reports/items?from=${posDay()}&to=${posDay()}`, boss)).body;
    expect(items.tables.find((t: { id: string }) => t.id === 'settlement').rows.find((x: { mode: string }) => x.mode === 'refund_cash').amount).toBe(-first.amountPaise);
  });
  it('the rest of the bill: the last refund gives back exactly what is left, never more', async () => {
    const rest = lines.map(l => ({ lineId: l.id, qty: l.name.en === 'Butter naan' ? l.qty - 1 : l.qty }));
    const r = await call('POST', `/pos/orders/${o}/refund`, manager, { items: rest, mode: 'upi', reason: 'Guest unhappy' });
    expect(r.status).toBe(201);
    const bill = (await call('GET', `/pos/orders/${o}`, captain)).body;
    expect(first.amountPaise + r.body.amountPaise).toBe(bill.totals.grandTotalPaise);
    expect((await call('POST', `/pos/orders/${o}/refund`, manager, { items: [{ lineId: lines[0]!.id, qty: 1 }], mode: 'cash', reason: 'Again' })).body.code).toBe('too_many');
    expect(bill.refunds).toHaveLength(2);
  });
  it('RLS: another hotel\'s refunds stay invisible', async () => {
    const n = await withTenant(appDb.db, ids.gangaview!, async tx => (await tx.execute(sql`select count(*)::int as n from pos_refund`)).rows[0] as { n: number });
    expect(n.n).toBe(0);
  });
});

// ======================================================================================================== D-48
describe('the invoice by email (D-48)', () => {
  let docId: string;
  it('queues in the outbox while the mail server is away, and goes when it is back; the status shows next to the invoice', async () => {
    docId = (await call('GET', `/pos/orders/${(await call('GET', `/pos/bills?date=${posDay()}`, captain)).body.bills[0].orderId}`, captain)).body.documentId;
    away = true;
    expect((await call('POST', `/documents/${docId}/email`, boss, {})).body.code).toBe('no_email'); // a restaurant bill has no guest email
    const r = await call('POST', `/documents/${docId}/email`, boss, { to: 'Guest@Example.com', lang: 'hi' });
    expect(r.status).toBe(202);
    expect(r.body.to).toBe('guest@example.com');
    await until(async () => (await call('GET', `/documents/${docId}/emails`, boss)).body.emails[0]?.status === 'queued' && mails.length === 0, 1500);
    expect((await call('GET', `/documents/${docId}/emails`, boss)).body.emails[0]).toMatchObject({ to: 'guest@example.com', status: 'queued' });
    away = false;
    await sendQueued(appDb.db, ids.pineridge!, cfg);
    expect((await call('GET', `/documents/${docId}/emails`, boss)).body.emails[0]).toMatchObject({ status: 'sent' });
    const mail = mails.at(-1)!;
    expect(mail).toContain('multipart/alternative');
    const body = decoded(mail);
    expect(body).toContain('कर बीजक / Tax invoice');
    expect(body).toContain('GSTIN 05AAHFP2210L1ZH');
    expect(body).toContain('CGST');
    const a = (await owner.db.execute(sql`select data from audit_event where action = 'document.email' and entity_id = ${docId} order by at desc limit 1`)).rows[0] as { data: { to: string } };
    expect(a.data.to).toBe('guest@example.com');
  });
  it('a room invoice goes to the guest\'s email on file; captains email restaurant bills from the POS', async () => {
    const due = (await call('GET', `/desk/stays/${familyStay}`, desk)).body.checkout.balancePaise;
    const co = await call('POST', `/desk/stays/${familyStay}/checkout`, desk, { payments: due > 0 ? [{ mode: 'upi', amountPaise: due }] : [] });
    expect(co.status).toBe(201);
    const inv = co.body.documentId as string;
    expect((await call('POST', `/documents/${inv}/email`, desk, { to: 'sunita@example.com' })).status).toBe(202);
    expect((await call('GET', `/documents/${inv}/emails`, desk)).body.guestEmail).toBe('sunita@example.com');
    expect((await call('POST', `/documents/${inv}/email`, desk, {})).body.to).toBe('sunita@example.com');
    const bills = (await call('GET', `/pos/bills?date=${posDay()}`, captain)).body.bills;
    expect(bills.length).toBeGreaterThan(0);
    const r = await call('POST', `/pos/orders/${bills[0].orderId}/email`, captain, { to: 'diner@example.com' });
    expect(r.status).toBe(202);
    expect((await call('POST', `/documents/${docId}/email`, captain, { to: 'x@example.com' })).body.code).toBe('role_not_allowed');
    await until(async () => (await call('GET', `/pos/orders/${bills[0].orderId}/emails`, captain)).body.emails[0]?.status === 'sent');
    expect((await call('GET', `/pos/orders/${bills[0].orderId}/emails`, captain)).body.emails[0].status).toBe('sent');
  });
});
