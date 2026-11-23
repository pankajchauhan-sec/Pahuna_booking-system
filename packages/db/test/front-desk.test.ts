/**
 * Front-desk money rules held by the database itself (migration 0006), tested as the restricted app role:
 * no double-booked room, one charge per night, masked IDs only, folio lines and invoices that can't be changed,
 * gap-free invoice numbers, and no reference into another hotel's rows.
 */
import { sql } from 'drizzle-orm';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createDb, nextDocSeq, withTenant, type Db } from '../src/index.js';
import { seedDemo, startTestDatabase, type RunningDb } from '../src/testing.js';

let run: RunningDb, db: Db, pool: pg.Pool, P: Record<'pineridge' | 'gangaview' | 'doondhaba' | 'himalayannest', string>;
const rows = async (q: ReturnType<typeof sql>, tenant: string) => {
  try { return (await withTenant(db, tenant, tx => tx.execute(q))).rows as Record<string, unknown>[]; }
  catch (e) { throw (e as { cause?: Error }).cause ?? e; }
};
const one = async (q: ReturnType<typeof sql>, tenant = P.pineridge) => (await rows(q, tenant))[0]!;

beforeAll(async () => {
  run = await startTestDatabase();
  P = (await seedDemo(run.ownerUrl)).properties as typeof P;
  ({ db, pool } = createDb(run.appUrl, 4));
}, 120_000);
afterAll(async () => { await pool?.end(); await run?.stop(); });

describe('demo front desk', () => {
  it('each hotel sees only its own rooms', async () => {
    expect((await one(sql`select count(*)::int as n from room`)).n).toBe(22);
    expect((await one(sql`select count(*)::int as n from room`, P.gangaview)).n).toBe(6);
    expect((await one(sql`select count(*)::int as n from room`, P.doondhaba)).n).toBe(0);
    expect((await one(sql`select count(*)::int as n from stay where status = 'in_house'`)).n).toBe(8);
  });
  it('seeding again changes nothing', async () => {
    await seedDemo(run.ownerUrl);
    expect((await one(sql`select count(*)::int as n from room`)).n).toBe(22);
  });
});

describe('rooms and stays', () => {
  const room = (no: string) => sql`(select id from room where number = ${no})`;
  const stayIn = (no: string, from: string, to: string, status = 'in_house') => sql`insert into stay
    (property_id, booking_id, room_id, room_type_id, arrival, departure, status, plan, rate_paise, adults, checked_in_at)
    select current_property_id(), (select id from booking limit 1), r.id, r.room_type_id, ${from}::date, ${to}::date, ${status}, 'EP', 280000, 1,
      case when ${status} = 'confirmed' then null else now() end from room r where r.number = ${no}`;

  it('a room can never be sold twice for the same night', async () => {
    await rows(stayIn('104', '2030-01-10', '2030-01-12', 'confirmed'), P.pineridge);
    await expect(rows(stayIn('104', '2030-01-11', '2030-01-13', 'confirmed'), P.pineridge)).rejects.toThrow(/stay_no_double_booking/);
    await rows(stayIn('104', '2030-01-12', '2030-01-14', 'confirmed'), P.pineridge); // checking out on the 12th frees the 12th
  });
  it('a guest past their date still holds the room until checkout', async () => {
    // Room 102's guest is due out today; a walk-in into 102 is refused until they leave.
    await expect(rows(stayIn('102', '2030-02-01', '2030-02-02'), P.pineridge)).rejects.toThrow(/stay_one_in_house_per_room/);
  });
  it('a full Aadhaar number can’t be stored, even by a buggy app', async () => {
    const g = sql`(select id from guest limit 1)`, u = sql`(select id from app_user where role = 'owner')`;
    for (const masked of ['234567890124', '2345 6789 0124', 'XXXX XXXX XXXX'])
      await expect(rows(sql`insert into id_document (property_id, guest_id, doc_type, masked_number, created_by) values (current_property_id(), ${g}, 'aadhaar', ${masked}, ${u})`, P.pineridge))
        .rejects.toThrow(/check constraint/);
    await rows(sql`insert into id_document (property_id, guest_id, doc_type, masked_number, created_by) values (current_property_id(), ${g}, 'aadhaar', 'XXXX XXXX 0124', ${u})`, P.pineridge);
  });
  it('a hotel can’t point at another hotel’s rows (keys carry the property)', async () => {
    const other = (await one(sql`select id from room_type limit 1`, P.gangaview)).id as string;
    await expect(rows(sql`insert into room (property_id, room_type_id, number) values (current_property_id(), ${other}, '999')`, P.pineridge)).rejects.toThrow(/foreign key/);
    expect(await rows(sql`select * from room where id = ${room('1')}`, P.pineridge)).toHaveLength(0);
  });
});

describe('folio lines', () => {
  const folioOf = (no: string) => sql`(select f.id from folio f join stay s on s.booking_id = f.booking_id join room r on r.id = s.room_id where r.number = ${no} and s.status = 'in_house')`;
  const stayOf = (no: string) => sql`(select s.id from stay s join room r on r.id = s.room_id where r.number = ${no} and s.status = 'in_house')`;
  const owner = sql`(select id from app_user where role = 'owner')`;
  const charge = (no: string, code: string, date: string, amount: number) => sql`insert into folio_line
    (property_id, folio_id, stay_id, kind, charge_code, description, business_date, quantity, unit_paise, amount_paise, source, created_by)
    values (current_property_id(), ${folioOf(no)}, ${stayOf(no)}, 'charge', ${code}, 'test', ${date}::date, 1, ${amount}, ${amount}, 'desk', ${owner}) returning id`;

  it('each night is charged once, by whoever posts first', async () => {
    await rows(charge('201', 'ROOM_CP', '2030-03-01', 430_000), P.pineridge);
    await expect(rows(charge('201', 'ROOM', '2030-03-01', 390_000), P.pineridge)).rejects.toThrow(/folio_line_one_room_night/);
    await rows(charge('201', 'LAUNDRY', '2030-03-01', 30_000), P.pineridge); // extras are not limited
  });
  it('lines can’t be edited or deleted; a reversal must mirror the original exactly', async () => {
    const id = (await one(charge('201', 'LAUNDRY', '2030-03-02', 50_000))).id as string;
    await expect(rows(sql`update folio_line set amount_paise = 1 where id = ${id}`, P.pineridge)).rejects.toThrow(/permission denied/);
    await expect(rows(sql`delete from folio_line where id = ${id}`, P.pineridge)).rejects.toThrow(/permission denied/);
    const rev = (amount: number) => sql`insert into folio_line (property_id, folio_id, stay_id, kind, charge_code, description, business_date, quantity, unit_paise, amount_paise, reverses_id, reason, source, created_by)
      values (current_property_id(), ${folioOf('201')}, ${stayOf('201')}, 'reversal', 'LAUNDRY', 'Reversed', '2030-03-02', 1, ${-amount}, ${-amount}, ${id}, 'Typed the wrong amount', 'desk', ${owner})`;
    await expect(rows(rev(40_000), P.pineridge)).rejects.toThrow(/mirror/);
    await rows(rev(50_000), P.pineridge);
    await expect(rows(rev(50_000), P.pineridge)).rejects.toThrow(/reverses_id/); // only once
  });
  it('nothing can be added to a closed folio', async () => {
    const owner = new pg.Client({ connectionString: run.ownerUrl });
    await owner.connect();
    await owner.query(`UPDATE folio SET status = 'closed', closed_at = now() WHERE id = (SELECT f.id FROM folio f JOIN stay s ON s.booking_id = f.booking_id JOIN room r ON r.id = s.room_id WHERE r.number = '105' AND r.property_id = $1)`, [P.pineridge]);
    await owner.end();
    await expect(rows(charge('105', 'LAUNDRY', '2030-03-02', 10_000), P.pineridge)).rejects.toThrow(/closed/);
  });
});

describe('invoice numbers', () => {
  it('concurrent checkouts get consecutive numbers; a failed one leaves no gap', async () => {
    const fy = '30-31';
    const results = await Promise.all([1, 2, 3].map(() => withTenant(db, P.pineridge, tx => nextDocSeq(tx, 'tax_invoice', fy))));
    expect(results.sort()).toEqual([1, 2, 3]);
    await expect(withTenant(db, P.pineridge, async tx => { await nextDocSeq(tx, 'tax_invoice', fy); throw new Error('printer jam'); })).rejects.toThrow('printer jam');
    expect(await withTenant(db, P.pineridge, tx => nextDocSeq(tx, 'tax_invoice', fy))).toBe(4);
    expect(await withTenant(db, P.gangaview, tx => nextDocSeq(tx, 'tax_invoice', fy))).toBe(1); // each hotel has its own series
  });
  it('issued invoices can’t be changed, even by the database owner', async () => {
    const owner = new pg.Client({ connectionString: run.ownerUrl });
    await owner.connect();
    try {
      const f = (await owner.query(`SELECT f.id, s.id AS stay, u.id AS u FROM folio f JOIN stay s ON s.booking_id = f.booking_id JOIN app_user u ON u.property_id = f.property_id AND u.role = 'owner' WHERE f.property_id = $1 LIMIT 1`, [P.pineridge])).rows[0];
      const d = (await owner.query(`INSERT INTO document (property_id, doc_type, fy, seq, number, doc_date, folio_id, stay_id, recipient_name, place_of_supply,
        taxable_paise, cgst_paise, sgst_paise, igst_paise, non_gst_paise, round_off_paise, total_paise, snapshot, created_by)
        VALUES ($1, 'tax_invoice', '99-00', 1, 'PR/99-00/0001', '2099-04-01', $2, $3, 'Test', '05', 100000, 2500, 2500, 0, 0, 0, 105000, '{}', $4) RETURNING id`, [P.pineridge, f.id, f.stay, f.u])).rows[0];
      await expect(owner.query(`UPDATE document SET total_paise = 1 WHERE id = $1`, [d.id])).rejects.toThrow(/append-only/);
      await expect(owner.query(`DELETE FROM document WHERE id = $1`, [d.id])).rejects.toThrow(/append-only/);
      await expect(owner.query(`INSERT INTO document (property_id, doc_type, fy, seq, number, doc_date, folio_id, recipient_name, place_of_supply,
        taxable_paise, cgst_paise, sgst_paise, igst_paise, non_gst_paise, round_off_paise, total_paise, snapshot, created_by)
        VALUES ($1, 'tax_invoice', '99-00', 2, 'PR/99-00/0002', '2099-04-01', $2, 'Test', '05', 100000, 0, 0, 0, 0, 0, 105000, '{}', $3)`, [P.pineridge, f.id, f.u])).rejects.toThrow(/check constraint|document_one_per_folio/);
    } finally { await owner.end(); }
  });
});

describe('a database restart', () => {
  it('an idle pooled connection closed by PostgreSQL is a warning, not a crash; the next query works', async () => {
    const own = createDb(run.ownerUrl, 2);
    try {
      await own.db.execute(sql`select 1`);                       // one idle connection now sits in the pool
      const killer = new pg.Client({ connectionString: run.ownerUrl }); await killer.connect();
      await killer.query(`select pg_terminate_backend(pid) from pg_stat_activity where usename = 'postgres' and pid <> pg_backend_pid() and datname = current_database()`);
      await killer.end();
      await new Promise(r => setTimeout(r, 200));               // the pool hears about it; without a listener this throws
      expect(((await own.db.execute(sql`select 2 as n`)).rows[0] as { n: number }).n).toBe(2);
    } finally { await own.pool.end(); }
  });
});
