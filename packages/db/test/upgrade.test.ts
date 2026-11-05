/**
 * Upgrading a real S1 database: migrations 0001–0006 with a guest in house, then the rest. Existing bookings get
 * numbers, existing folios get their stay, and nothing is lost. (Hotels upgrade; they never start over.)
 */
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import pg from 'pg';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { migrate, MIGRATIONS_DIR } from '../src/index.js';
import { startTestDatabase, type RunningDb } from '../src/testing.js';

let run: RunningDb, url: string;
beforeAll(async () => {
  run = await startTestDatabase();
  const admin = new pg.Client({ connectionString: run.ownerUrl });
  await admin.connect(); await admin.query('CREATE DATABASE upgrade_test'); await admin.end();
  url = run.ownerUrl.replace(/\/[^/]+$/, '/upgrade_test');
}, 120_000);
afterAll(async () => { await run?.stop(); });

it('0007 numbers old bookings and links each folio to its stay', async () => {
  const c = new pg.Client({ connectionString: url });
  await c.connect();
  try {
    await c.query('CREATE TABLE schema_migration (name text PRIMARY KEY, sha256 text NOT NULL, applied_at timestamptz NOT NULL DEFAULT now())');
    for (const f of readdirSync(MIGRATIONS_DIR).filter(n => /^000[1-6]_.+\.sql$/.test(n)).sort()) {
      const body = readFileSync(MIGRATIONS_DIR + f, 'utf8');
      await c.query(body);
      await c.query('INSERT INTO schema_migration (name, sha256) VALUES ($1, $2)', [f, createHash('sha256').update(body).digest('hex')]);
    }
    // An S1 hotel: one walk-in in house, with a folio and an advance.
    const p = (await c.query(`INSERT INTO property (slug, name, legal_name, regime, invoice_prefix, plan, status) VALUES ('oldhotel','Old Hotel','Old Hotel','unregistered','OH','rooms','active') RETURNING id`)).rows[0].id;
    const u = (await c.query(`INSERT INTO app_user (property_id, name, mobile, role) VALUES ($1,'Owner','9000000009','owner') RETURNING id`, [p])).rows[0].id;
    const t = (await c.query(`INSERT INTO room_type (property_id, name_en, max_guests, rate_ep) VALUES ($1,'Room',2,200000) RETURNING id`, [p])).rows[0].id;
    const r = (await c.query(`INSERT INTO room (property_id, room_type_id, number) VALUES ($1,$2,'1') RETURNING id`, [p, t])).rows[0].id;
    const g = (await c.query(`INSERT INTO guest (property_id, name) VALUES ($1,'Old Guest') RETURNING id`, [p])).rows[0].id;
    const b = (await c.query(`INSERT INTO booking (property_id, guest_id, source, status, created_by) VALUES ($1,$2,'walk_in','in_house',$3) RETURNING id`, [p, g, u])).rows[0].id;
    const s = (await c.query(`INSERT INTO stay (property_id, booking_id, room_id, room_type_id, arrival, departure, status, plan, rate_paise, adults, checked_in_at)
      VALUES ($1,$2,$3,$4,'2026-11-04','2026-11-06','in_house','EP',200000,2,now()) RETURNING id`, [p, b, r, t])).rows[0].id;
    const f = (await c.query(`INSERT INTO folio (property_id, booking_id) VALUES ($1,$2) RETURNING id`, [p, b])).rows[0].id;
    await c.query(`INSERT INTO folio_line (property_id, folio_id, stay_id, kind, description, business_date, unit_paise, amount_paise, pay_mode, source, created_by)
      VALUES ($1,$2,$3,'payment','Advance','2026-11-04',100000,100000,'cash','check_in',$4)`, [p, f, s, u]);
  } finally { await c.end(); }

  expect(await migrate(url)).toContain('0007_bookings.sql');
  const c2 = new pg.Client({ connectionString: url });
  await c2.connect();
  try {
    expect((await c2.query('SELECT ref FROM booking')).rows).toEqual([{ ref: 1001 }]);
    expect((await c2.query(`SELECT next_value FROM property_counter WHERE name = 'booking'`)).rows).toEqual([{ next_value: 1002 }]);
    expect((await c2.query('SELECT count(*)::int AS n FROM folio WHERE stay_id IS NOT NULL')).rows[0].n).toBe(1);
    expect((await c2.query('SELECT count(*)::int AS n FROM folio_line')).rows[0].n).toBe(1);
  } finally { await c2.end(); }
});
