/**
 * S3 end to end: Aadhaar Secure QR (UIDAI signature checked), a foreign guest with passport MRZ and Form C, encrypted
 * passport numbers and ID photos with an access log, the police register, and the retention purge.
 */
import { createDb, type Db } from '@pahuna/db';
import { seedDemo, startTestDatabase, type RunningDb } from '@pahuna/db/testing';
import { addDays, istDate } from '@pahuna/domain';
import { sql } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { createSign, generateKeyPairSync, randomBytes } from 'node:crypto';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { loadConfig } from '../src/config.js';

let run: RunningDb, close: () => Promise<void>, http: FastifyInstance, owner: { db: Db; pool: { end(): Promise<void> } };
type Res = { status: number; body: any; raw: Buffer; headers: Record<string, unknown> }; // eslint-disable-line @typescript-eslint/no-explicit-any
async function call(site: string, method: 'GET' | 'POST' | 'PUT', url: string, cookie: string, body?: unknown): Promise<Res> {
  const headers: Record<string, string> = { host: `${site}.cynatech.in`, cookie };
  if (method !== 'GET') headers['x-pahuna'] = '1';
  const r = await http.inject({ method, url, headers, ...(body !== undefined ? { payload: body as object } : {}) });
  const isJson = String(r.headers['content-type'] ?? '').includes('json');
  return { status: r.statusCode, body: isJson && r.body ? JSON.parse(r.body) : r.body, raw: r.rawPayload, headers: r.headers };
}
async function login(site: string, id: string) {
  const r = await http.inject({ method: 'POST', url: '/auth/login', headers: { host: `${site}.cynatech.in`, 'x-pahuna': '1' }, payload: { id, password: 'Pahuna@2026' } });
  return ([] as string[]).concat(r.headers['set-cookie'] ?? []).map(c => c.split(';')[0]!).find(c => c.startsWith('pahuna_sid='))!;
}

/** A Secure QR signed with our stand-in "UIDAI" key. */
const uidai = generateKeyPairSync('rsa', { modulusLength: 2048 });
function secureQr(name: string, last4: string, signWith = uidai.privateKey) {
  const fields = ['3', `${last4}20261108093000123`, name, '12-04-1988', 'F', 'W/O Mohan Rawat', 'Chamoli', '', 'House 12', 'Gopeshwar', '246401', 'Gopeshwar', 'Uttarakhand', '', '', 'Gopeshwar'];
  const parts: number[] = [];
  for (const f of fields) parts.push(...Buffer.from(f), 255);
  const body = Buffer.from([...parts, 0xff, 0x4f, 1, 2]);
  const sig = createSign('sha256').update(body).sign(signWith);
  return BigInt(`0x${gzipSync(Buffer.concat([body, sig])).toString('hex')}`).toString(10);
}
const today = istDate();
let desk: string, boss: string, rack: { rooms: { id: string; number: string; state: string }[] };
const freeRoom = (n: string) => rack.rooms.find(r => r.number === n)!.id;
const base = (roomId: string, extra: Record<string, unknown>) => ({
  roomId, guest: { name: 'Sunita Rawat', phone: '9837066601', city: 'Gopeshwar' }, nights: 1, adults: 2, children: 0, plan: 'EP', advance: null,
  consent: { registration: true, marketing: true }, ...extra,
});
const MRZ = 'P<GBRSMITH<<JANE<ELIZABETH<<<<<<<<<<<<<<<<<<\n' + '1234567897GBR8501019F3001019<<<<<<<<<<<<<<<8';

beforeAll(async () => {
  run = await startTestDatabase();
  await seedDemo(run.ownerUrl);
  owner = createDb(run.ownerUrl, 2);
  const dir = mkdtempSync(join(tmpdir(), 'pahuna-uidai-'));
  writeFileSync(join(dir, 'uidai.pem'), uidai.publicKey.export({ type: 'spki', format: 'pem' }));
  const app = await createApp(loadConfig({ DATABASE_URL: run.appUrl, BASE_DOMAINS: 'cynatech.in', COOKIE_SECURE: 'false',
    ID_KEY: randomBytes(32).toString('base64'), AADHAAR_QR_CERT_FILE: join(dir, 'uidai.pem') }));
  close = app.close; http = app.app.getHttpAdapter().getInstance() as unknown as FastifyInstance;
  desk = await login('pineridge', '9837010001');
  boss = await login('pineridge', 'negi@pineridge.in');
  rack = (await call('pineridge', 'GET', '/desk/rack', desk)).body;
}, 180_000);
afterAll(async () => { await close?.(); await owner?.pool.end(); await run?.stop(); });

describe('Aadhaar Secure QR', () => {
  let token: string;
  it('a genuine QR fills the form; nothing of it is stored', async () => {
    const r = await call('pineridge', 'POST', '/guests/aadhaar-qr', desk, { data: secureQr('Sunita Rawat', '4821') });
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ masked: 'XXXX XXXX 4821', name: 'Sunita Rawat', gender: 'F', birthYear: 1988, careOf: 'W/O Mohan Rawat', city: 'Chamoli', signature: 'valid' });
    token = r.body.token;
  });
  it('a QR not signed by UIDAI, and anything that is not a Secure QR, are refused', async () => {
    const fake = generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey;
    expect((await call('pineridge', 'POST', '/guests/aadhaar-qr', desk, { data: secureQr('Fake Person', '1111', fake) })).body.code).toBe('qr_not_genuine');
    expect((await call('pineridge', 'POST', '/guests/aadhaar-qr', desk, { data: '12345678901234567890' })).body.code).toBe('not_secure_qr');
  });
  it('the old XML QR (cards before 2019) fills the form but is never "verified"', async () => {
    const xml = '<?xml version="1.0" encoding="UTF-8"?><PrintLetterBarcodeData uid="234567890124" name="Ramesh Negi" gender="M" yob="1979" co="S/O: Bhagwan Singh" vtc="Nainital" dist="Nainital" state="Uttarakhand" pc="263001"/>';
    const r = await call('pineridge', 'POST', '/guests/aadhaar-qr', desk, { data: xml });
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ kind: 'old', masked: 'XXXX XXXX 0124', name: 'Ramesh Negi', gender: 'M', birthYear: 1979, city: 'Nainital', signature: 'not_checked' });
    expect(JSON.stringify(r.body)).not.toContain('23456789');
  });
  it('check-in with the scan is "verified by QR"; a made-up receipt is refused', async () => {
    const bad = await call('pineridge', 'POST', '/desk/walk-in', desk, base(freeRoom('106'), { idProof: { type: 'aadhaar', masked: 'XXXX XXXX 4821', qrToken: 'forged.token' } }));
    expect(bad.body.code).toBe('qr_expired');
    const wrongCard = await call('pineridge', 'POST', '/desk/walk-in', desk, base(freeRoom('106'), { idProof: { type: 'aadhaar', masked: 'XXXX XXXX 9999', qrToken: token } }));
    expect(wrongCard.body.code).toBe('qr_expired');
    const ok = await call('pineridge', 'POST', '/desk/walk-in', desk, base(freeRoom('106'), {
      idProof: { type: 'aadhaar', masked: 'XXXX XXXX 4821', qrToken: token },
      registration: { gender: 'F', birthYear: 1988, careOf: 'W/O Mohan Rawat', address: 'House 12, Gopeshwar, Chamoli', comingFrom: 'Gopeshwar', goingTo: 'Badrinath', purpose: 'pilgrimage' } }));
    expect(ok.status).toBe(201);
    const d = (await owner.db.execute(sql`select verified, verifier, masked_number, stay_id from id_document where stay_id = ${ok.body.stayId}`)).rows[0];
    expect(d).toMatchObject({ verified: true, verifier: 'qr', masked_number: 'XXXX XXXX 4821' });
  });
});

describe('a foreign guest', () => {
  let stayId: string, formCId: string, guestId: string, docId: string;
  const formC = { birthDate: '1985-01-01', passportIssuedAt: 'London', passportIssuedOn: '2020-01-02', visaNumber: 'vx123456', visaType: 'e_tourist', visaIssuedAt: 'Online',
    visaIssuedOn: '2026-10-01', visaExpires: addDays(today, 60), arrivedIndiaOn: addDays(today, -2), portOfArrival: 'Delhi airport', arrivedFrom: 'London, UK',
    nextDestination: 'Rishikesh', addressAbroad: '12 High Street, Leeds, UK', contactIndia: '9837066602' };
  const passport = { type: 'passport', masked: 'XXXXX6789', passport: { number: '123456789', country: 'GBR', expires: '2030-01-01', mrz: MRZ } };

  it('needs a passport, Form C and a visa', async () => {
    const r = await call('pineridge', 'POST', '/desk/walk-in', desk, base(freeRoom('108'), { guest: { name: 'Jane Smith', phone: '9837066602' }, idProof: passport, registration: { nationality: 'GBR' } }));
    expect(r.status).toBe(422);
    expect(r.body.message).toMatch(/Form C/);
  });
  it('checks in with the MRZ: the passport number is stored encrypted, Form C waits to be filed', async () => {
    const r = await call('pineridge', 'POST', '/desk/walk-in', desk, base(freeRoom('108'), { guest: { name: 'Jane Smith', phone: '9837066602' }, idProof: passport,
      registration: { nationality: 'GBR', gender: 'F', purpose: 'tourism', comingFrom: 'Delhi', formC } }));
    expect(r.status).toBe(201);
    stayId = r.body.stayId;
    const d = (await owner.db.execute(sql`select id, guest_id, verified, verifier, number_enc, number_bidx, country from id_document where stay_id = ${stayId}`)).rows[0] as Record<string, unknown>;
    expect(d).toMatchObject({ verified: true, verifier: 'mrz', country: 'GBR' });
    expect((d.number_enc as Buffer).includes(Buffer.from('123456789'))).toBe(false);
    docId = d.id as string; guestId = d.guest_id as string;
    const all = JSON.stringify((await owner.db.execute(sql`select * from form_c`)).rows);
    expect(all).not.toMatch(/123456789|VX123456/); // nothing readable in the table
    const list = await call('pineridge', 'GET', '/registers/form-c', desk);
    const f = list.body.forms.find((x: { name: string }) => x.name === 'Jane Smith');
    expect(f).toMatchObject({ status: 'pending', nationality: 'GBR', visaType: 'e_tourist' });
    expect(Date.parse(f.dueAt) - Date.parse(f.arrivedAt)).toBe(24 * 3_600_000);
    formCId = f.id;
  });
  it('Form C shows every field in portal order; opening it is logged', async () => {
    const r = await call('pineridge', 'GET', `/registers/form-c/${formCId}`, desk);
    const v = Object.fromEntries(r.body.fields.map((x: { key: string; value: string }) => [x.key, x.value]));
    expect(v).toMatchObject({ surname: 'SMITH', givenName: 'JANE ELIZABETH', gender: 'Female', passportNumber: '123456789', visaNumber: 'VX123456', visaType: 'e-tourist',
      nationality: 'United Kingdom', portOfArrival: 'Delhi airport', purpose: 'Tourism', roomNumber: '108', passportExpires: '01/01/2030' });
    expect(r.body.fields[0].key).toBe('surname');
    expect((await call('pineridge', 'POST', `/registers/form-c/${formCId}/submitted`, desk, { frroRef: 'FRRO-77' })).status).toBe(200);
    expect((await call('pineridge', 'POST', `/registers/form-c/${formCId}/submitted`, desk, {})).body.code).toBe('not_pending');
    const log = (await call('pineridge', 'GET', '/admin/privacy', boss)).body.accessLog;
    expect(log.find((a: { what: string; guest: string }) => a.what === 'form_c' && a.guest === 'Jane Smith')).toMatchObject({ who: 'Ramesh Thapa' });
  });
  it('the full passport number is shown on request, and logged', async () => {
    expect((await call('pineridge', 'GET', `/guests/${guestId}/ids/${docId}/number`, desk)).body.number).toBe('123456789');
    const profile = (await call('pineridge', 'GET', `/guests/${guestId}`, desk)).body;
    expect(profile.ids[0]).toMatchObject({ type: 'passport', masked: 'XXXXX6789', hasFullNumber: true, verifier: 'mrz' });
    expect(JSON.stringify(profile)).not.toMatch(/123456789/);
    const n = (await owner.db.execute(sql`select count(*)::int as n from id_access where id_document_id = ${docId} and what = 'passport_number'`)).rows[0] as { n: number };
    expect(n.n).toBe(1);
  });
  it('another hotel sees none of it', async () => {
    const ritu = await login('gangaview', 'ritu.bhatt@gmail.com');
    expect((await call('gangaview', 'GET', `/registers/form-c/${formCId}`, ritu)).status).toBe(404);
    expect((await call('gangaview', 'GET', `/guests/${guestId}`, ritu)).status).toBe(404);
  });
});

describe('ID photos', () => {
  let imageId: string, stayId: string;
  const jpeg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), randomBytes(4000)]);
  it('are encrypted, each with its own key, and every view is logged', async () => {
    const r = await call('pineridge', 'POST', '/desk/walk-in', desk, base(freeRoom('204'), {
      guest: { name: 'Mohan Lal', phone: '9837066603' }, idProof: { type: 'driving_licence', masked: 'XXXXXXXXXX5678' } }));
    expect(r.status).toBe(201);
    stayId = r.body.stayId;
    const up = await call('pineridge', 'POST', `/guests/stays/${stayId}/id-image`, desk, { side: 'front', jpegBase64: jpeg.toString('base64') });
    expect(up.status).toBe(201);
    imageId = up.body.id;
    const row = (await owner.db.execute(sql`select data, wrapped_key from id_image where id = ${imageId}`)).rows[0] as { data: Buffer; wrapped_key: Buffer };
    expect(row.data.includes(jpeg.subarray(100, 200))).toBe(false);
    const view = await call('pineridge', 'GET', `/guests/images/${imageId}`, desk);
    expect(view.headers['content-type']).toBe('image/jpeg');
    expect(view.raw.equals(jpeg)).toBe(true);
    expect((await call('pineridge', 'POST', `/guests/stays/${stayId}/id-image`, desk, { side: 'front', jpegBase64: Buffer.from('hello').toString('base64') })).body.code).toBe('not_a_photo');
  });
  it('only the owner or a manager can erase one early; after that it is gone for good', async () => {
    expect((await call('pineridge', 'POST', `/guests/images/${imageId}/erase`, desk)).status).toBe(403);
    expect((await call('pineridge', 'POST', `/guests/images/${imageId}/erase`, boss)).status).toBe(200);
    expect((await call('pineridge', 'GET', `/guests/images/${imageId}`, desk)).body.code).toBe('purged');
    const row = (await owner.db.execute(sql`select data, wrapped_key, purge_reason from id_image where id = ${imageId}`)).rows[0];
    expect(row).toMatchObject({ data: null, wrapped_key: null, purge_reason: 'guest_request' });
  });
  it('retention erases photos N days after checkout, and register details after M years', async () => {
    const up = await call('pineridge', 'POST', `/guests/stays/${stayId}/id-image`, desk, { side: 'back', jpegBase64: jpeg.toString('base64') });
    // Pretend the guest left 40 days ago, and an old guest's last stay was 4 years ago.
    await owner.db.execute(sql`update stay set status = 'checked_out', checked_out_at = now() - interval '40 days' where id = ${stayId}`);
    await owner.db.execute(sql`update id_image set created_at = now() - interval '41 days' where id = ${up.body.id}`);
    await owner.db.execute(sql`update id_document set created_at = now() - interval '41 days' where stay_id = ${stayId}`);
    const old = (await owner.db.execute(sql`select g.id from guest g join booking b on b.guest_id = g.id where g.name = 'Anjali Rawat'`)).rows[0] as { id: string };
    await owner.db.execute(sql`update guest set created_at = now() - interval '5 years' where id = ${old.id}`);
    await owner.db.execute(sql`update stay set status = 'checked_out', checked_out_at = now() - interval '4 years', arrival = arrival - 1500, departure = departure - 1500
      where booking_id in (select id from booking where guest_id = ${old.id})`);
    const r = await call('pineridge', 'POST', '/admin/privacy/run', boss);
    expect(r.body.images).toBeGreaterThanOrEqual(1);
    expect(r.body.guests).toBeGreaterThanOrEqual(1);
    expect((await call('pineridge', 'GET', `/guests/images/${up.body.id}`, desk)).body.code).toBe('purged');
    const g = (await owner.db.execute(sql`select name, phone, address, purged_at from guest where id = ${old.id}`)).rows[0] as Record<string, unknown>;
    expect(g).toMatchObject({ name: 'Anjali Rawat', phone: null, address: '' });
    expect(g.purged_at).not.toBeNull();
    expect((await call('pineridge', 'POST', '/admin/privacy', boss, { idImageDays: 0, registerYears: 3 })).status).toBe(422);
    expect((await call('pineridge', 'POST', '/admin/privacy', desk, { idImageDays: 30, registerYears: 3 })).status).toBe(403);
  });
});

describe('registers', () => {
  it('the police register: everyone in house today, masked IDs only, in Hindi; the CSV is logged', async () => {
    const r = await call('pineridge', 'GET', `/registers/police?from=${today}&to=${today}&lang=hi`, desk);
    expect(r.status).toBe(200);
    expect(r.body.header[3]).toBe('मुख्य अतिथि / साथ में'); // D-60: every person has a line, the main guest marked
    expect(r.body.header[4]).toBe('पिता / पति का नाम');
    const sunita = r.body.rows.find((x: string[]) => x[2] === 'Sunita Rawat');
    expect(sunita).toEqual(expect.arrayContaining(['W/O Mohan Rawat', 'आधार', 'XXXX XXXX 4821', 'तीर्थ यात्रा', 'Badrinath', '106']));
    expect(r.body.rows.some((x: string[]) => x[2] === 'Jane Smith' && x.includes('XXXXX6789') && x.includes('यूनाइटेड किंगडम'))).toBe(true);
    const csv = await call('pineridge', 'GET', `/registers/guest?from=${today}&to=${today}&format=csv`, desk);
    expect(csv.headers['content-type']).toMatch(/text\/csv/);
    expect(csv.body.startsWith('﻿S. no.,Arrival date')).toBe(true);
    expect(csv.body).not.toMatch(/123456789/);
    const n = (await owner.db.execute(sql`select count(*)::int as n from id_access where what = 'register_export'`)).rows[0] as { n: number };
    expect(n.n).toBe(1);
    expect((await call('pineridge', 'GET', `/registers/guest?from=${today}&to=${addDays(today, -1)}`, desk)).status).toBe(422);
  });
});
