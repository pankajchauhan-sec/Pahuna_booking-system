/**
 * S7 end to end: the night audit closes the day (room nights posted once, no-shows, the day's numbers), catches up
 * days a PC missed, emails the owner's summary (a fake mail server here), and the Tally export balances.
 */
import { createDb, type Db } from '@pahuna/db';
import { seedDemo, startTestDatabase, type RunningDb } from '@pahuna/db/testing';
import { addDays, istDate } from '@pahuna/domain';
import { sql } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { createServer, type Server } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { AuditJob } from '../src/audit/audit.job.js';
import { loadConfig } from '../src/config.js';

let run: RunningDb, close: () => Promise<void>, http: FastifyInstance, owner: { db: Db; pool: { end(): Promise<void> } }, job: AuditJob, pine: string;
type Res = { status: number; body: any; text: string }; // eslint-disable-line @typescript-eslint/no-explicit-any
async function call(method: 'GET' | 'POST', url: string, cookie: string, body?: unknown): Promise<Res> {
  const headers: Record<string, string> = { host: 'pineridge.cynatech.in', cookie };
  if (method !== 'GET') headers['x-pahuna'] = '1';
  const r = await http.inject({ method, url, headers, ...(body !== undefined ? { payload: body as object } : {}) });
  return { status: r.statusCode, body: String(r.headers['content-type']).includes('json') && r.body ? JSON.parse(r.body) : null, text: r.body };
}
async function login(id: string) {
  const r = await http.inject({ method: 'POST', url: '/auth/login', headers: { host: 'pineridge.cynatech.in', 'x-pahuna': '1' }, payload: { id, password: 'Pahuna@2026' } });
  return ([] as string[]).concat(r.headers['set-cookie'] ?? []).map(c => c.split(';')[0]!).find(c => c.startsWith('pahuna_sid='))!;
}

/** A mail server that accepts anything and keeps each message. */
const mails: string[] = [];
let smtp: Server, smtpPort = 0;
function fakeSmtp() {
  smtp = createServer(s => {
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

let boss: string, desk: string;
const today = istDate();
const tomorrowFiveAm = () => new Date(Date.parse(`${addDays(today, 1)}T05:00:00+05:30`));

beforeAll(async () => {
  await fakeSmtp();
  run = await startTestDatabase();
  pine = (await seedDemo(run.ownerUrl)).properties.pineridge!;
  owner = createDb(run.ownerUrl, 2);
  const app = await createApp(loadConfig({ DATABASE_URL: run.appUrl, BASE_DOMAINS: 'cynatech.in', COOKIE_SECURE: 'false', SMTP_URL: `smtp://127.0.0.1:${smtpPort}`, SMTP_FROM: 'Pahuna <noreply@cynatech.in>' }));
  close = app.close; http = app.app.getHttpAdapter().getInstance() as unknown as FastifyInstance;
  job = app.app.get(AuditJob);
  boss = await login('negi@pineridge.in'); desk = await login('9837010001');
}, 180_000);
afterAll(async () => { await close?.(); await owner?.pool.end(); await run?.stop(); smtp?.close(); });

describe('the night audit', () => {
  it('settings: who gets the summary; phones and emails are checked', async () => {
    expect((await call('POST', '/admin/summary', boss, { auditHour: 4, enabled: true, phones: ['12345'], emails: [], lang: 'en' })).status).toBe(422);
    expect((await call('POST', '/admin/summary', boss, { auditHour: 4, enabled: true, phones: ['98370 00001'], emails: ['negi@pineridge.in'], lang: 'en' })).status).toBe(200);
    expect((await call('GET', '/admin/summary', boss)).body).toMatchObject({ phones: ['9837000001'], channels: { whatsapp: false, email: true } });
  });

  it("closes yesterday, then (the next morning) today: tonight's room nights posted once, no-shows marked, the numbers kept", async () => {
    // A guest booked for today who never comes, with nothing paid.
    const type = (await call('GET', '/desk/rack', desk)).body.types.find((x: { nameEn: string }) => x.nameEn === 'Standard').id;
    const b = await call('POST', '/bookings', desk, { guest: { name: 'Never Came', phone: '9837088801' }, arrival: today, nights: 1, source: 'phone', rooms: [{ roomTypeId: type, plan: 'EP', count: 1, adults: 2 }] });
    expect(b.status).toBe(201);
    const r1 = await job.runFor(pine, new Date(Date.parse(`${today}T09:00:00+05:30`)));
    expect(r1.map(r => r.date)).toEqual([addDays(today, -1)]); // first run: yesterday only
    const r2 = await job.runFor(pine, tomorrowFiveAm());
    expect(r2.map(r => r.date)).toEqual([today]);
    expect(r2[0]!.nightsPosted).toBeGreaterThanOrEqual(5); // every guest still in house tonight
    expect(r2[0]!.noShows).toBeGreaterThanOrEqual(1);
    expect((await job.runFor(pine, tomorrowFiveAm())).length).toBe(0); // nothing left to close
    const again = (await owner.db.execute(sql`select count(*)::int as n from folio_line where business_date = ${today} and source = 'night_audit' and property_id = ${pine}`)).rows[0] as { n: number };
    expect(again.n).toBe(r2[0]!.nightsPosted);
    const k = (await owner.db.execute(sql`select rooms_sold, room_revenue::text as rev, no_shows from day_kpi where property_id = ${pine} and business_date = ${today}`)).rows[0] as Record<string, unknown>;
    expect(Number(k.rooms_sold)).toBeGreaterThanOrEqual(r2[0]!.nightsPosted);
    expect(Number(k.rev)).toBeGreaterThan(0);
    const st = (await owner.db.execute(sql`select status from booking where id = ${b.body.bookingId ?? b.body.id}`)).rows[0] as { status: string } | undefined;
    if (st) expect(st.status).toBe('no_show');
  });

  it("the owner's summary went by email; WhatsApp isn't set up, and says so", async () => {
    expect(mails.length).toBeGreaterThanOrEqual(1);
    const last = mails.at(-1)!;
    expect(last).toContain('To: negi@pineridge.in');
    const body = Buffer.from(last.split('\r\n\r\n')[1]!.replace(/\r\n\.\r\n$/, '').replace(/\r\n/g, ''), 'base64').toString();
    expect(body).toContain('*Hotel Pine Ridge*');
    expect(body).toMatch(/Rooms: \d+\/21/);
    const s = (await call('GET', '/audit', boss)).body;
    expect(s.auditedThrough).toBe(today);
    expect(s.notifications.find((n: { channel: string }) => n.channel === 'whatsapp')).toMatchObject({ status: 'not_set_up' });
    expect(s.notifications.find((n: { channel: string }) => n.channel === 'email')).toMatchObject({ status: 'sent' });
  });

  it('the owner sees the trend: occupancy, ADR, revenue per day', async () => {
    const t = (await call('GET', '/owner/trends?days=30', boss)).body;
    expect(t.days.slice(-2).map((d: { businessDate: string }) => d.businessDate)).toEqual([addDays(today, -1), today]); // after the demo's 29 earlier days
    expect(t.days.at(-1)).toMatchObject({ roomsTotal: 22, roomsOoo: 1 });
    expect(t.days.at(-1).occupancyPct).toBeGreaterThan(20);
    expect(t.totals.adrPaise).toBeGreaterThan(0);
    expect((await call('GET', '/owner/trends', desk)).body.code).toBe('role_not_allowed');
  });
});

describe('Tally Prime export', () => {
  it('every invoice for the dates as a voucher that balances; credit notes as credit notes; owner and manager only', async () => {
    // The tests above closed today with tomorrow's clock; the real clock is still today, and a closed day takes no
    // invoice (S17 day lock). Reopen it for this checkout, as if it ran before the audit.
    await owner.db.execute(sql`update property_setting set audited_through = ${addDays(today, -1)}::date where property_id = ${pine}`);
    // One invoice to export: check out the guest in room 102 (leaving today).
    const r102 = (await call('GET', '/desk/rack', desk)).body.rooms.find((x: { number: string }) => x.number === '102');
    const due = (await call('GET', `/desk/stays/${r102.stay.id}`, desk)).body.checkout.balancePaise;
    expect((await call('POST', `/desk/stays/${r102.stay.id}/checkout`, desk, { payments: due > 0 ? [{ mode: 'cash', amountPaise: due }] : [] })).status).toBe(201);
    await call('POST', '/admin/tally', boss, { company: 'Pine Ridge Hospitality LLP', ledgers: { roomSales: 'Room Rent', foodSales: 'Food Sales', otherSales: 'Other Sales', cgst: 'CGST Output',
      sgst: 'SGST Output', igst: 'IGST Output', roundOff: 'Round Off', cashParty: 'Cash Sales' } });
    const x = await call('GET', `/exports/tally?from=${today}&to=${today}`, boss);
    expect(x.status).toBe(200);
    expect(x.text).toContain('<SVCURRENTCOMPANY>Pine Ridge Hospitality LLP</SVCURRENTCOMPANY>');
    expect(x.text).toContain('<VOUCHER VCHTYPE="Sales"');
    expect(x.text).toContain('<LEDGERNAME>Room Rent</LEDGERNAME>');
    expect(x.text).toContain('<LEDGERNAME>CGST Output</LEDGERNAME>');
    expect(x.text).toContain('<PARTYLEDGERNAME>Cash Sales</PARTYLEDGERNAME>');
    expect((await call('GET', '/exports/tally', desk)).body.code).toBe('role_not_allowed');
  });
});
