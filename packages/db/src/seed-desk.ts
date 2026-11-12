/**
 * Demo front desk, matching the design prototype: rooms, rates and guests in house today, so the rack looks like a
 * real Saturday morning. Dates are relative to today. Runs once per property (skipped when it already has rooms),
 * so an existing development database picks it up on the next `pnpm dev` without losing anything.
 */
import { addDays, istDate, nightsOf, PLAN_CHARGE, roomLineText, type MealPlan } from '@pahuna/domain';
import type pg from 'pg';

type Type = { key: string; en: string; hi: string; max: number; ep: number; cp: number; map: number };
type Guest = { room: string; name: string; phone: string; city: string; from: number; to: number; plan: MealPlan; adults: number; adv?: [string, number]; extras?: [string, string, number, number][] };
interface DemoDesk { address: string; phone: string; upi: string; checkout: string; types: Type[]; rooms: [string, string, string][]; guests: Guest[]; dirty: string[]; ooo?: [string, string] }

const FEMALE = new Set(['Anjali', 'Priya', 'Neha', 'Sunita', 'Meera', 'Ritu', 'Shalini', 'Pooja', 'Kavita', 'Asha']);

const DESKS: Record<string, DemoDesk> = {
  pineridge: {
    address: 'Camel’s Back Road, Mussoorie, Uttarakhand 248179', phone: '+91 135 263 0000', upi: 'pineridge@okaxis', checkout: '11:00',
    types: [
      { key: 'STD', en: 'Standard', hi: 'स्टैंडर्ड', max: 2, ep: 2800, cp: 3200, map: 3900 },
      { key: 'DLX', en: 'Deluxe', hi: 'डीलक्स', max: 3, ep: 3900, cp: 4300, map: 5000 },
      { key: 'PRM', en: 'Premium valley view', hi: 'प्रीमियम वैली व्यू', max: 3, ep: 5200, cp: 5600, map: 6300 },
      { key: 'STE', en: 'Suite', hi: 'सुइट', max: 4, ep: 7800, cp: 8400, map: 9200 },
    ],
    rooms: [
      ...['101', '102', '103', '104'].map(n => [n, '1', 'STD'] as [string, string, string]), ...['105', '106', '107', '108'].map(n => [n, '1', 'DLX'] as [string, string, string]),
      ...['201', '202', '203', '204'].map(n => [n, '2', 'DLX'] as [string, string, string]), ...['205', '206', '207', '208'].map(n => [n, '2', 'PRM'] as [string, string, string]),
      ...['301', '302', '303'].map(n => [n, '3', 'PRM'] as [string, string, string]), ...['304', '305', '306'].map(n => [n, '3', 'STE'] as [string, string, string]),
    ],
    guests: [
      { room: '102', name: 'Anjali Rawat', phone: '9837012345', city: 'Delhi', from: -2, to: 0, plan: 'CP', adults: 2, adv: ['upi', 3000] },
      { room: '105', name: 'Vikram Joshi', phone: '9810022331', city: 'Gurugram', from: -1, to: 2, plan: 'EP', adults: 2, adv: ['cash', 4000] },
      { room: '107', name: 'Priya Iyer', phone: '9845011220', city: 'Bengaluru', from: -3, to: 0, plan: 'MAP', adults: 2, adv: ['card', 10000], extras: [['LAUNDRY', 'Laundry', 2, 150]] },
      { room: '201', name: 'Arjun Kapoor', phone: '9871033442', city: 'Noida', from: -1, to: 1, plan: 'CP', adults: 1 },
      { room: '205', name: 'Neha Agarwal', phone: '9412044553', city: 'Dehradun', from: -2, to: 3, plan: 'CP', adults: 3, adv: ['upi', 10000], extras: [['FNB_ROOMSVC', 'Food to the room', 1, 650]] },
      { room: '207', name: 'Rahul Bhatt', phone: '9450055664', city: 'Lucknow', from: 0, to: 2, plan: 'EP', adults: 2, adv: ['upi', 5000] },
      { room: '302', name: 'Karan Mehta', phone: '9815066775', city: 'Chandigarh', from: -4, to: 1, plan: 'MAP', adults: 2, adv: ['cash', 15000] },
      { room: '304', name: 'Sunita Malhotra', phone: '9820077886', city: 'Mumbai', from: -1, to: 0, plan: 'CP', adults: 2, adv: ['card', 9000] },
    ],
    dirty: ['103', '202', '301'],
    ooo: ['306', 'Geyser leaking. Plumber coming at 2 pm.'],
  },
  gangaview: {
    address: 'Tapovan, Rishikesh, Uttarakhand 249192', phone: '+91 94120 55550', upi: 'gangaview@okhdfc', checkout: '10:00',
    types: [
      { key: 'GDN', en: 'Garden room', hi: 'गार्डन रूम', max: 3, ep: 2200, cp: 2500, map: 3000 },
      { key: 'GNG', en: 'Ganga view room', hi: 'गंगा व्यू रूम', max: 3, ep: 3200, cp: 3500, map: 4000 },
    ],
    rooms: [['1', 'Ground', 'GDN'], ['2', 'Ground', 'GDN'], ['3', 'Ground', 'GDN'], ['4', 'First', 'GNG'], ['5', 'First', 'GNG'], ['6', 'First', 'GNG']],
    guests: [{ room: '4', name: 'Meera Thakur', phone: '9760088997', city: 'Meerut', from: -1, to: 1, plan: 'CP', adults: 2, adv: ['upi', 3500] }],
    dirty: ['2'],
  },
  himalayannest: {
    address: 'Chopta–Tungnath Road, Rudraprayag, Uttarakhand 246419', phone: '+91 70170 22220', upi: 'hnest@okaxis', checkout: '10:00',
    types: [{ key: 'CTG', en: 'Cottage', hi: 'कॉटेज', max: 3, ep: 3500, cp: 4000, map: 4800 }],
    rooms: ['C1', 'C2', 'C3', 'C4', 'C5', 'C6', 'C7', 'C8'].map(n => [n, '', 'CTG'] as [string, string, string]),
    guests: [{ room: 'C2', name: 'Gaurav Saxena', phone: '9928099008', city: 'Jaipur', from: -2, to: 0, plan: 'MAP', adults: 2, adv: ['cash', 5000] }],
    dirty: [],
  },
};

/** Booking numbers, the same counter the API uses (property_counter). */
export const nextRef = async (c: pg.Client, propertyId: string) => (await c.query<{ n: number }>(`INSERT INTO property_counter (property_id, name, next_value)
  VALUES ($1, 'booking', 1002) ON CONFLICT (property_id, name) DO UPDATE SET next_value = property_counter.next_value + 1 RETURNING next_value - 1 AS n`, [propertyId])).rows[0]!.n;

export async function seedFrontDesk(c: pg.Client, now = new Date()): Promise<void> {
  const today = istDate(now);
  for (const [slug, d] of Object.entries(DESKS)) {
    const p = (await c.query<{ id: string; owner: string; desk: string | null }>(`SELECT p.id,
        (SELECT id FROM app_user WHERE property_id = p.id AND role = 'owner' AND status = 'active' LIMIT 1) AS owner,
        (SELECT id FROM app_user WHERE property_id = p.id AND role = 'frontdesk' AND status = 'active' LIMIT 1) AS desk
      FROM property p WHERE slug = $1`, [slug])).rows[0];
    if (!p || (await c.query('SELECT 1 FROM room_type WHERE property_id = $1 LIMIT 1', [p.id])).rowCount) continue;
    const staff = p.desk ?? p.owner;
    await c.query('BEGIN');
    try {
      await c.query(`UPDATE property SET address = $2, phone = $3 WHERE id = $1 AND address = ''`, [p.id, d.address, d.phone]);
      await c.query(`INSERT INTO property_setting (property_id, upi_vpa, checkout_time) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING`, [p.id, d.upi, d.checkout]);
      const typeId: Record<string, string> = {}, typeOf: Record<string, Type> = {}, roomId: Record<string, string> = {};
      for (const [i, t] of d.types.entries()) {
        typeId[t.key] = (await c.query<{ id: string }>(`INSERT INTO room_type (property_id, name_en, name_hi, max_guests, rate_ep, rate_cp, rate_map, sort)
          VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id`, [p.id, t.en, t.hi, t.max, t.ep * 100, t.cp * 100, t.map * 100, i])).rows[0]!.id;
        typeOf[t.key] = t;
      }
      for (const [no, floor, type] of d.rooms) {
        const hk = d.dirty.includes(no) ? 'dirty' : 'clean', ooo = d.ooo?.[0] === no ? d.ooo[1] : null;
        roomId[no] = (await c.query<{ id: string }>(`INSERT INTO room (property_id, room_type_id, number, floor, hk_status, ooo_reason) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id`,
          [p.id, typeId[type], no, floor, hk, ooo])).rows[0]!.id;
      }
      for (const g of d.guests) {
        const type = d.rooms.find(r => r[0] === g.room)![2], t = typeOf[type]!;
        const rate = (g.plan === 'EP' ? t.ep : g.plan === 'CP' ? t.cp : t.map) * 100;
        const arrival = addDays(today, g.from), departure = addDays(today, g.to);
        const guest = (await c.query<{ id: string }>(`INSERT INTO guest (property_id, name, phone, city) VALUES ($1,$2,$3,$4) RETURNING id`, [p.id, g.name, g.phone, g.city])).rows[0]!.id;
        await c.query(`INSERT INTO id_document (property_id, guest_id, doc_type, masked_number, verified, created_by) VALUES ($1,$2,'aadhaar',$3,true,$4)`,
          [p.id, guest, `XXXX XXXX ${g.phone.slice(-4)}`, staff]);
        await c.query(`INSERT INTO consent (property_id, guest_id, purpose, granted, text_version, method, recorded_by) VALUES ($1,$2,'registration',true,'2026-11-v1','staff_attested',$3)`, [p.id, guest, staff]);
        const booking = (await c.query<{ id: string }>(`INSERT INTO booking (property_id, guest_id, source, status, created_by, ref) VALUES ($1,$2,'walk_in','in_house',$3,$4) RETURNING id`, [p.id, guest, staff, await nextRef(c, p.id)])).rows[0]!.id;
        const checkedIn = new Date(Date.parse(`${arrival}T13:30:00+05:30`));
        const stay = (await c.query<{ id: string }>(`INSERT INTO stay (property_id, booking_id, room_id, room_type_id, arrival, departure, status, plan, rate_paise, adults, checked_in_at, checked_in_by)
          VALUES ($1,$2,$3,$4,$5,$6,'in_house',$7,$8,$9,$10,$11) RETURNING id`, [p.id, booking, roomId[g.room], typeId[type], arrival, departure, g.plan, rate, g.adults, checkedIn, staff])).rows[0]!.id;
        // What the guest and police registers ask for (S3).
        const k = d.guests.indexOf(g);
        // Gender and "S/O, D/O, W/O" must agree with the name: the demo is shown to buyers.
        const female = FEMALE.has(g.name.split(' ')[0]!);
        await c.query(`UPDATE id_document SET stay_id = $1 WHERE guest_id = $2`, [stay, guest]);
        await c.query(`UPDATE guest SET gender = $2, birth_year = $3, care_of = $4, address = $5 WHERE id = $1`,
          [guest, female ? 'F' : 'M', 1975 + k * 4, female ? (k % 2 ? 'W/O Ramesh Chandra' : 'D/O Harish Kumar') : (k % 2 ? 'S/O Ramesh Chandra' : 'S/O Harish Kumar'), `${12 + k * 7}, Sector ${k + 3}, ${g.city}`]);
        await c.query(`UPDATE stay SET coming_from = $2, going_to = $3, purpose = $4 WHERE id = $1`,
          [stay, g.city, ['Badrinath', 'Mussoorie', 'Rishikesh', 'Delhi'][k % 4], ['tourism', 'pilgrimage', 'business', 'family'][k % 4]]);
        const folio = (await c.query<{ id: string }>(`INSERT INTO folio (property_id, booking_id, stay_id) VALUES ($1,$2,$3) RETURNING id`, [p.id, booking, stay])).rows[0]!.id;
        const line = (kind: string, code: string | null, text: string, date: string, qty: number, unit: number, mode: string | null, source: string) =>
          c.query(`INSERT INTO folio_line (property_id, folio_id, stay_id, kind, charge_code, description, business_date, quantity, unit_paise, amount_paise, pay_mode, source, created_by)
            VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)`, [p.id, folio, stay, kind, code, text, date, qty, unit, qty * unit, mode, source, staff]);
        if (g.adv) await line('payment', null, 'Advance at check-in', arrival, 1, g.adv[1] * 100, g.adv[0], 'check_in');
        // Nights already past were posted by the night audit.
        for (const night of nightsOf(arrival, today))
          await line('charge', PLAN_CHARGE[g.plan], roomLineText({ roomNumber: g.room, roomTypeName: t.en, plan: g.plan }), night, 1, rate, null, 'night_audit');
        for (const [code, text, qty, unit] of g.extras ?? []) await line('charge', code, text, addDays(today, -1), qty, unit * 100, null, 'desk');
      }
      await c.query('COMMIT');
    } catch (e) { await c.query('ROLLBACK'); throw e; }
  }
}
