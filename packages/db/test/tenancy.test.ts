/**
 * The "two locks on the door", tested against real PostgreSQL 16 as the restricted app role:
 * one hotel can never read or write another hotel's rows, and the audit log can't be edited.
 */
import { sql } from 'drizzle-orm';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { audit, createDb, emit, resolveProperty, withTenant, type Db } from '../src/index.js';
import { seedDemo, startTestDatabase, type RunningDb } from '../src/testing.js';

let run: RunningDb, db: Db, pool: pg.Pool, P: Record<'pineridge' | 'gangaview' | 'doondhaba' | 'himalayannest', string>;
// Drizzle wraps Postgres errors ("Failed query: …"); surface the real database message.
const rows = async (q: ReturnType<typeof sql>, tenant?: string) => {
  try { return (tenant ? await withTenant(db, tenant, tx => tx.execute(q)) : await db.execute(q)).rows; }
  catch (e) { throw (e as { cause?: Error }).cause ?? e; }
};

beforeAll(async () => {
  run = await startTestDatabase();
  P = (await seedDemo(run.ownerUrl)).properties as typeof P;
  ({ db, pool } = createDb(run.appUrl, 4));
}, 120_000);
afterAll(async () => { await pool?.end(); await run?.stop(); });

describe('row-level security', () => {
  it('the app role sees nothing without a tenant', async () => {
    expect(await rows(sql`select * from app_user`)).toHaveLength(0);
    expect(await rows(sql`select * from property`)).toHaveLength(0);
  });

  it('each hotel sees only its own people', async () => {
    const pine = await rows(sql`select name, property_id from app_user`, P.pineridge);
    const doon = await rows(sql`select name, property_id from app_user`, P.doondhaba);
    expect(pine.length).toBe(11); // owner + 9 staff + 1 removed
    expect(doon.length).toBe(1);
    expect(pine.every(r => r.property_id === P.pineridge)).toBe(true);
    expect(doon.map(r => r.name)).toEqual(['Aman Chauhan']);
  });

  it("can't write a row into another hotel, or move a row to another hotel", async () => {
    await expect(rows(sql`insert into app_user (property_id, name, mobile, role) values (${P.doondhaba}, 'Intruder', '9000000001', 'manager')`, P.pineridge))
      .rejects.toThrow(/row-level security/);
    await rows(sql`update app_user set property_id = ${P.doondhaba} where role = 'owner'`, P.pineridge).catch(e => expect(String(e)).toMatch(/row-level security/));
    expect(await rows(sql`select 1 from app_user where name = 'Mr. Negi' and property_id = ${P.pineridge}`, P.pineridge)).toHaveLength(1);
  });

  it("guessing another hotel's id by filter still returns nothing", async () => {
    expect(await rows(sql`select * from app_user where property_id = ${P.doondhaba}`, P.pineridge)).toHaveLength(0);
  });

  it('the app role cannot delete, cannot change property identity, and cannot switch RLS off', async () => {
    await expect(rows(sql`delete from app_user`, P.pineridge)).rejects.toThrow(/permission denied/);
    await expect(rows(sql`update property set name = 'Hacked'`, P.pineridge)).rejects.toThrow(/permission denied/);
    await expect(rows(sql`alter table app_user disable row level security`, P.pineridge)).rejects.toThrow(/must be owner/);
  });

  it('web address → property works before login, with public fields only', async () => {
    const r = await resolveProperty(db, 'PineRidge');
    expect(r?.id).toBe(P.pineridge);
    expect(Object.keys(r!)).not.toContain('gstin');
    expect(await resolveProperty(db, 'nosuchhotel')).toBeNull();
  });
});

describe('people rules in the database', () => {
  it('one owner per property, and a mobile is unique among current staff only', async () => {
    await expect(rows(sql`insert into app_user (property_id, name, mobile, role) values (${P.pineridge}, 'Second Owner', '9000000002', 'owner')`, P.pineridge)).rejects.toThrow(/app_user_one_owner/);
    await expect(rows(sql`insert into app_user (property_id, name, mobile, role) values (${P.pineridge}, 'Dup', '9837010004', 'captain')`, P.pineridge)).rejects.toThrow(/app_user_mobile_uq/);
    // Gopal (removed) had 9837010099: the number can be given to a new person.
    await rows(sql`insert into app_user (property_id, name, mobile, role) values (${P.pineridge}, 'New Captain', '9837010099', 'captain')`, P.pineridge);
  });
  it('the same mobile can work at two different hotels', async () => {
    await rows(sql`insert into app_user (property_id, name, mobile, role) values (${P.doondhaba}, 'Ramesh Thapa', '9837010001', 'captain')`, P.doondhaba);
  });
  it('rejects malformed mobiles and active accounts without a password', async () => {
    await expect(rows(sql`insert into app_user (property_id, name, mobile, role) values (${P.pineridge}, 'Bad', '5837010001', 'captain')`, P.pineridge)).rejects.toThrow(/check constraint/);
    await expect(rows(sql`insert into app_user (property_id, name, mobile, role, status) values (${P.pineridge}, 'NoPw', '9000000003', 'captain', 'active')`, P.pineridge)).rejects.toThrow(/check constraint/);
  });
});

describe('audit log', () => {
  it('chains every event and refuses edits and deletes', async () => {
    await withTenant(db, P.pineridge, async tx => {
      await audit(tx, { actorLabel: 'Mr. Negi', action: 'staff.add', entity: 'app_user', entityId: 'x', data: { name: 'Pushpa' } });
      await audit(tx, { actorLabel: 'Mr. Negi', action: 'staff.remove', entity: 'app_user', entityId: 'y', data: { reason: 'left' } });
      await emit(tx, 'staff.removed', { id: 'y' });
    });
    await withTenant(db, P.doondhaba, tx => audit(tx, { actorLabel: 'Aman', action: 'login' }));
    const chain = await rows(sql`select id, prev_hash, hash from audit_event order by id`, P.pineridge);
    expect(chain).toHaveLength(2);
    expect(chain[0]!.prev_hash).toBeNull();
    expect(Buffer.compare(chain[1]!.prev_hash as Buffer, chain[0]!.hash as Buffer)).toBe(0);
    expect((await rows(sql`select verify_audit_chain(${P.pineridge}) as bad`, P.pineridge))[0]!.bad).toBeNull();
    await expect(rows(sql`update audit_event set action = 'nothing'`, P.pineridge)).rejects.toThrow(/permission denied|append-only/);
    expect(await rows(sql`select * from outbox_event`, P.pineridge)).toHaveLength(1);
  });

  it('verification finds tampering even by a database superuser', async () => {
    const owner = new pg.Client({ connectionString: run.ownerUrl });
    await owner.connect();
    await owner.query('ALTER TABLE audit_event DISABLE TRIGGER audit_no_change');
    await owner.query(`UPDATE audit_event SET data = '{"reason":"other"}' WHERE action = 'staff.remove'`);
    await owner.query('ALTER TABLE audit_event ENABLE TRIGGER audit_no_change');
    const bad = (await owner.query('SELECT verify_audit_chain($1) AS bad', [P.pineridge])).rows[0].bad;
    const tampered = (await owner.query(`SELECT id FROM audit_event WHERE action = 'staff.remove'`)).rows[0].id;
    await owner.end();
    expect(String(bad)).toBe(String(tampered));
  });
});
