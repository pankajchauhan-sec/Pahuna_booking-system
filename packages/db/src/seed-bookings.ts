/**
 * Demo advance bookings for Hotel Pine Ridge (S2): today's arrivals (one with a room already chosen, two by type),
 * the next ten days of phone, website, OTA and company bookings, one hold that expires and a 4-room group.
 * Dates are relative to today. Runs once (skipped when the hotel already has a booking that isn't a walk-in).
 */
import { addDays, istDate, type MealPlan } from '@pahuna/domain';
import type pg from 'pg';
import { nextRef } from './seed-desk.js';

type Demo = { name: string; phone: string; city: string; source: 'phone' | 'website' | 'ota' | 'corporate'; ota?: string; note?: string;
  from: number; nights: number; type: string; plan: MealPlan; count?: number; room?: string; hold?: boolean; adv?: [string, number] };
const DEMO: Demo[] = [
  { name: 'Kavya Reddy', phone: '9845012345', city: 'Hyderabad', source: 'phone', from: 0, nights: 2, type: 'Deluxe', plan: 'CP', room: '203', adv: ['upi', 4300] },
  { name: 'Amit Saxena', phone: '9818023456', city: 'Delhi', source: 'ota', ota: 'BDC-88412', from: 0, nights: 1, type: 'Premium valley view', plan: 'EP', adv: ['upi', 5460] },
  { name: 'Sanjay Sharma', phone: '9412034567', city: 'Meerut', source: 'corporate', note: 'Family of six, arriving by road around 4 pm', from: 0, nights: 3, type: 'Standard', plan: 'CP', count: 2 },
  { name: 'Deepika Nair', phone: '9846045678', city: 'Kochi', source: 'phone', from: 1, nights: 2, type: 'Suite', plan: 'MAP', room: '305', adv: ['card', 10000] },
  { name: 'Rohit Verma', phone: '9810056789', city: 'Noida', source: 'website', from: 2, nights: 3, type: 'Deluxe', plan: 'EP' },
  { name: 'Gaurav Thakur', phone: '9816067890', city: 'Shimla', source: 'phone', from: 3, nights: 2, type: 'Premium valley view', plan: 'CP', hold: true },
  { name: 'Infosys offsite (Neha Joshi)', phone: '9880078901', city: 'Bengaluru', source: 'corporate', note: 'Team offsite: 8 people, bill to the company', from: 4, nights: 2, type: 'Deluxe', plan: 'CP', count: 4, adv: ['card', 20000] },
  { name: 'Isha Malhotra', phone: '9820089012', city: 'Mumbai', source: 'ota', ota: 'MMT-55120', from: 6, nights: 1, type: 'Standard', plan: 'EP' },
  { name: 'Varun Gupta', phone: '9415090123', city: 'Lucknow', source: 'phone', from: 9, nights: 3, type: 'Suite', plan: 'CP' },
];

export async function seedBookings(c: pg.Client, now = new Date()): Promise<void> {
  const p = (await c.query<{ id: string; staff: string }>(`SELECT p.id, (SELECT id FROM app_user WHERE property_id = p.id AND role = 'frontdesk' AND status = 'active' LIMIT 1) AS staff
    FROM property p WHERE slug = 'pineridge'`)).rows[0];
  if (!p?.staff || (await c.query(`SELECT 1 FROM booking WHERE property_id = $1 AND source <> 'walk_in' LIMIT 1`, [p.id])).rowCount) return;
  if (!(await c.query(`SELECT 1 FROM room_type WHERE property_id = $1 LIMIT 1`, [p.id])).rowCount) return;
  const today = istDate(now);
  await c.query('BEGIN');
  try {
    for (const b of DEMO) {
      const t = (await c.query<{ id: string; rate: string }>(`SELECT id, CASE $3 WHEN 'EP' THEN rate_ep WHEN 'CP' THEN rate_cp ELSE rate_map END AS rate
        FROM room_type WHERE property_id = $1 AND name_en = $2 AND active`, [p.id, b.type, b.plan])).rows[0]!;
      const room = b.room ? (await c.query<{ id: string }>(`SELECT id FROM room WHERE property_id = $1 AND number = $2 AND active`, [p.id, b.room])).rows[0]!.id : null;
      const guest = (await c.query<{ id: string }>(`INSERT INTO guest (property_id, name, phone, city) VALUES ($1,$2,$3,$4) RETURNING id`, [p.id, b.name, b.phone, b.city])).rows[0]!.id;
      const status = b.hold ? 'hold' : 'confirmed';
      const booking = (await c.query<{ id: string }>(`INSERT INTO booking (property_id, guest_id, source, status, created_by, ref, ota_ref, note)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id`, [p.id, guest, b.source, status, p.staff, await nextRef(c, p.id), b.ota ?? null, b.note ?? ''])).rows[0]!.id;
      for (let i = 0; i < (b.count ?? 1); i++) {
        const stay = (await c.query<{ id: string }>(`INSERT INTO stay (property_id, booking_id, room_id, room_type_id, arrival, departure, status, plan, rate_paise, adults, hold_expires_at)
          VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,2,$10) RETURNING id`, [p.id, booking, room, t.id, addDays(today, b.from), addDays(today, b.from + b.nights), status, b.plan, t.rate,
          b.hold ? new Date(now.getTime() + 6 * 3_600_000) : null])).rows[0]!.id;
        const folio = (await c.query<{ id: string }>(`INSERT INTO folio (property_id, booking_id, stay_id) VALUES ($1,$2,$3) RETURNING id`, [p.id, booking, stay])).rows[0]!.id;
        if (i === 0 && b.adv) await c.query(`INSERT INTO folio_line (property_id, folio_id, stay_id, kind, description, business_date, quantity, unit_paise, amount_paise, pay_mode, source, created_by)
          VALUES ($1,$2,$3,'payment','Advance with the booking',$4,1,$5,$5,$6,'desk',$7)`, [p.id, folio, stay, addDays(today, -3), b.adv[1] * 100, b.adv[0], p.staff]);
      }
    }
    await c.query('COMMIT');
  } catch (e) { await c.query('ROLLBACK'); throw e; }
}

/** Demo housekeeping (as the prototype): Kamla cleaning 103 now, Raju next on 202, Sita and Kamla after today's checkouts. */
export async function seedHousekeeping(c: pg.Client, now = new Date()): Promise<void> {
  const p = (await c.query<{ id: string }>(`SELECT id FROM property WHERE slug = 'pineridge'`)).rows[0];
  if (!p || (await c.query(`SELECT 1 FROM room WHERE property_id = $1 AND hk_assignee IS NOT NULL LIMIT 1`, [p.id])).rowCount
    || (await c.query(`SELECT 1 FROM room_status_event WHERE property_id = $1 LIMIT 1`, [p.id])).rowCount) return;
  const who = async (name: string) => (await c.query<{ id: string }>(`SELECT id FROM app_user WHERE property_id = $1 AND name = $2 AND status = 'active'`, [p.id, name])).rows[0]?.id;
  const plan: [string, string, boolean][] = [['103', 'Kamla Devi', true], ['202', 'Raju Thapa', false], ['107', 'Sita Rawat', false], ['102', 'Kamla Devi', false]];
  for (const [room, name, cleaning] of plan) {
    const u = await who(name);
    if (!u) continue;
    await c.query(`UPDATE room SET hk_assignee = $3, hk_started_at = $4 WHERE property_id = $1 AND number = $2 AND active`,
      [p.id, room, u, cleaning ? new Date(now.getTime() - 18 * 60_000) : null]);
  }
}
