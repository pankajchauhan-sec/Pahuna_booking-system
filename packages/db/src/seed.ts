/** Demo data matching the design prototype: four client properties with owners and staff. Run as the database owner. */
import { hash } from '@node-rs/argon2';
import { formatKey, generateKey, keyBody, trialEnd } from '@pahuna/domain';
import { createHash, randomBytes } from 'node:crypto';
import pg from 'pg';
import { seedBookings, seedHousekeeping } from './seed-bookings.js';
import { DEMO_PLATFORM } from './demo.js';
import { seedFrontDesk } from './seed-desk.js';
import { seedRestaurant } from './seed-restaurant.js';

export const DEMO_PASSWORD = 'Pahuna@2026';
export { DEMO_PLATFORM };
export const ARGON2 = { memoryCost: 19_456, timeCost: 2, parallelism: 1 } as const; // OWASP argon2id baseline


/**
 * Demo only: 30 closed days for the owner's trends (Pine Ridge and Ganga View), so the charts aren't empty on day one.
 * Weekends fuller, rates as in Rooms & rates. Marked 'demo data' as who closed them.
 */
async function seedKpis(c: pg.Client, now: Date): Promise<void> {
  for (const [slug, rooms, rate, food] of [['pineridge', 22, 380_000, 1_100_000], ['gangaview', 6, 300_000, 0]] as const) {
    const p = (await c.query<{ id: string }>('SELECT id FROM property WHERE slug = $1', [slug])).rows[0];
    if (!p || (await c.query('SELECT 1 FROM day_kpi WHERE property_id = $1 LIMIT 1', [p.id])).rowCount) continue;
    const today = new Date(now.getTime() + 330 * 60_000).toISOString().slice(0, 10);
    for (let i = 30; i >= 2; i--) {
      const d = new Date(Date.parse(today) - i * 86_400_000), date = d.toISOString().slice(0, 10), dow = d.getUTCDay();
      const wave = (Math.sin(i * 1.7) + 1) / 2, fill = Math.min(0.97, (dow === 5 || dow === 6 ? 0.72 : 0.48) + wave * 0.22);
      const sold = Math.round((rooms - 1) * fill), roomRev = sold * Math.round(rate * (0.92 + wave * 0.12) / 100) * 100;
      const fnb = food ? Math.round(food * (0.6 + fill) / 100) * 100 : 0;
      await c.query(`INSERT INTO day_kpi (property_id, business_date, rooms_total, rooms_ooo, rooms_sold, room_revenue, fnb_revenue, other_revenue, collections, arrivals, departures, no_shows, closed_by)
        VALUES ($1, $2, $3, 1, $4, $5, $6, $7, $8, $9, $10, $11, 'demo data')`, [p.id, date, rooms, sold, roomRev, fnb, Math.round(sold * 4000),
        JSON.stringify({ cash: Math.round((roomRev + fnb) * 0.3), upi: Math.round((roomRev + fnb) * 0.55), card: Math.round((roomRev + fnb) * 0.15) }), Math.round(sold / 2), Math.round(sold / 2), i % 9 === 0 ? 1 : 0]);
    }
    await c.query(`INSERT INTO property_setting (property_id, audited_through) VALUES ($1, $2::date - 2) ON CONFLICT (property_id) DO UPDATE SET audited_through = coalesce(property_setting.audited_through, excluded.audited_through)`, [p.id, today]);
  }
}

async function seedPlatform(c: pg.Client): Promise<void> {
  await c.query(`INSERT INTO platform_user (email, name, password_hash, totp_secret) VALUES ($1, $2, $3, $4) ON CONFLICT (email) DO NOTHING`,
    [DEMO_PLATFORM.email, DEMO_PLATFORM.name, await hash(DEMO_PASSWORD, ARGON2), DEMO_PLATFORM.totpSecret]);
  // The owner's prices (D-10, 2026-11-12): per property per month, before GST. A price someone already edited stays.
  await c.query(`INSERT INTO plan_price (plan, basis, monthly_paise, yearly_months, updated_by)
    VALUES ('rooms', 'flat', 69900, 10, 'D-10 prices'), ('rest', 'flat', 79900, 10, 'D-10 prices'), ('both', 'flat', 109900, 10, 'D-10 prices')
    ON CONFLICT (plan) DO NOTHING`);
}

export interface SeedResult { properties: Record<string, string>; activationKeys: Record<string, string> }

export async function seedDemo(ownerUrl: string, now = new Date()): Promise<SeedResult> {
  const c = new pg.Client({ connectionString: ownerUrl });
  await c.connect();
  try {
    const already = await c.query(`SELECT slug, id FROM property WHERE slug IN ('pineridge', 'gangaview', 'doondhaba', 'himalayannest')`);
    if (already.rowCount) { // already seeded: only add what newer releases brought (each step skips itself when done)
      await seedFrontDesk(c, now);
      await seedBookings(c, now);
      await seedHousekeeping(c, now);
      await seedRestaurant(c);
      await seedKpis(c, now);
      await seedPlatform(c);
      return { properties: Object.fromEntries(already.rows.map(r => [r.slug, r.id])), activationKeys: {} };
    }
    await c.query('BEGIN');
    const pw = await hash(DEMO_PASSWORD, ARGON2), pin = await hash('1234', ARGON2);
    const props: Array<[string, string, string, string, string | null, string, string, string, string, Date | null, string]> = [
      // slug, name, legal, city, gstin, regime, prefix, plan, status, trial end, mode
      ['pineridge', 'Hotel Pine Ridge', 'Pine Ridge Hospitality LLP', 'Mussoorie', '05AAHFP2210L1ZH', 'regular', 'PR', 'both', 'active', null, 'cloud'],
      ['gangaview', 'Ganga View Homestay', 'Ritu Bhatt (Proprietor)', 'Rishikesh', null, 'unregistered', 'GV', 'rooms', 'trial', trialEnd(new Date(now.getTime() - 3 * 86_400_000)), 'local'],
      ['doondhaba', 'Doon Dhaba & Café', 'Doon Foods Pvt Ltd', 'Dehradun', '05AAECD4471K1ZL', 'regular', 'DD', 'rest', 'active', null, 'cloud'],
      ['himalayannest', 'Himalayan Nest B&B', 'Himalayan Nest Stays', 'Chopta', null, 'unregistered', 'HN', 'both', 'trial', trialEnd(new Date(now.getTime() - 12 * 86_400_000)), 'local'],
    ];
    const owners: Record<string, [string, string, string]> = {
      pineridge: ['Mr. Negi', '9837000001', 'negi@pineridge.in'], gangaview: ['Ritu Bhatt', '9412055550', 'ritu.bhatt@gmail.com'],
      doondhaba: ['Aman Chauhan', '9897041100', 'aman@doondhaba.com'], himalayannest: ['Deepak Rana', '7017022220', 'deepak@himalayannest.in'],
    };
    const ids: Record<string, string> = {}, keys: Record<string, string> = {};
    for (const [slug, name, legal, city, gstin, regime, prefix, plan, status, trialEndsAt, mode] of props) {
      const { rows } = await c.query<{ id: string }>(
        `INSERT INTO property (slug, name, legal_name, city, gstin, regime, invoice_prefix, plan, status, trial_ends_at, valid_until, mode)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) RETURNING id`,
        [slug, name, legal, city, gstin, regime, prefix, plan, status, trialEndsAt, status === 'active' ? new Date(now.getTime() + 365 * 86_400_000) : null, mode]);
      const id = rows[0]!.id; ids[slug] = id;
      const [oName, oMobile, oEmail] = owners[slug]!;
      await c.query(`INSERT INTO app_user (property_id, name, mobile, email, role, status, password_hash, pin_hash) VALUES ($1,$2,$3,$4,'owner','active',$5,$6)`, [id, oName, oMobile, oEmail, pw, pin]);
      if (mode === 'local') {
        const key = generateKey(n => randomBytes(n)); keys[slug] = key;
        await c.query('INSERT INTO licence_key (property_id, key_hash) VALUES ($1, $2)', [id, createHash('sha256').update(formatKey(keyBody(key))).digest()]);
      }
    }
    // Staff of Hotel Pine Ridge (same people as the prototype). Housekeepers use the phone app.
    const staff: Array<[string, string, string, string, boolean]> = [
      ['Pooja Negi', '9837010000', 'manager', 'active', true], ['Ramesh Thapa', '9837010001', 'frontdesk', 'active', true],
      ['Sunil Rana', '9837010002', 'captain', 'active', true], ['Bhupen Bisht', '9837010003', 'kitchen', 'active', false],
      ['Meena Rawat', '9837010004', 'hksup', 'active', false], ['Kamla Devi', '9837010015', 'housekeeper', 'active', false],
      ['Sita Rawat', '9837010016', 'housekeeper', 'active', false], ['Raju Thapa', '9837010017', 'housekeeper', 'active', false],
      ['Mohan Lal', '9837010018', 'housekeeper', 'invited', false],
    ];
    for (const [name, mobile, role, status, hasPin] of staff)
      await c.query(`INSERT INTO app_user (property_id, name, mobile, role, status, password_hash, pin_hash) VALUES ($1,$2,$3,$4,$5,$6,$7)`,
        [ids.pineridge, name, mobile, role, status, status === 'active' ? pw : null, hasPin ? pin : null]);
    await c.query(`INSERT INTO app_user (property_id, name, mobile, role, status, removed_at, removed_reason) VALUES ($1,'Gopal Singh','9837010099','captain','removed', now() - interval '18 days', 'left')`, [ids.pineridge]);
    await c.query('COMMIT');
    await seedFrontDesk(c, now);
    await seedBookings(c, now);
    await seedHousekeeping(c, now);
    await seedRestaurant(c);
    await seedKpis(c, now);
    await seedPlatform(c);
    return { properties: ids, activationKeys: keys };
  } catch (e) { await c.query('ROLLBACK'); throw e; } finally { await c.end(); }
}
