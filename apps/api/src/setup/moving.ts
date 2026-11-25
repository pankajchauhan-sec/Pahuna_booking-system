/**
 * Moving to Pahuna from another program (D-100), the parts the import needs from the database: the old program's
 * reservations (rooms free on every night, then real bookings) and its bill register (a record, outside Pahuna's
 * GST); and the other way, every list as the same Excel sheet the import reads, so the hotel's data can always leave.
 */
import { emit, nextCounter, type Tx } from '@pahuna/db';
import { IMPORT_COLUMNS, nightsOf, type BillImportRow, type BookingImportRow, type ImportKind, type MealPlan, type RowError } from '@pahuna/domain';
import { sql } from 'drizzle-orm';
import { addLine } from '../desk/data.js';
import { findOrAddGuest } from '../desk/desk.controller.js';
import { freeNights, lockTypes } from '../bookings/inventory.js';

const showDate = (d: string) => `${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(0, 4)}`;
const rupees = (p: number | string | null | undefined) => (p == null || p === '' ? '' : String(Number(p) / 100));

interface TypeRow { id: string; name: string; ep: string | null; cp: string | null; map: string | null }
async function roomTypes(tx: Tx): Promise<TypeRow[]> {
  return (await tx.execute(sql`select id, name_en as name, rate_ep::text as ep, rate_cp::text as cp, rate_map::text as map from room_type where active order by sort, name_en`)).rows as unknown as TypeRow[];
}

/** What checkBookingSheet needs to know about the hotel. */
export async function bookingFacts(tx: Tx, today: string) {
  const types = await roomTypes(tx);
  const rooms = (await tx.execute(sql`select r.number, t.name_en as type from room r join room_type t on t.id = r.room_type_id where r.active`)).rows as { number: string; type: string }[];
  const refs = ((await tx.execute(sql`select import_ref from booking where import_ref is not null`)).rows as { import_ref: string }[]).map(r => r.import_ref);
  return { today, refs, rooms, types: types.map(t => ({ name: t.name, plans: ([['EP', t.ep], ['CP', t.cp], ['MAP', t.map]] as const).filter(([, r]) => r != null).map(([p]) => p as MealPlan) })) };
}

/**
 * Rooms free on every night, as a new booking checks them, counting the file's own lines as they go (line 3 takes
 * the last Deluxe on the 24th, so line 9 can't). The types are locked first, so nothing is sold meanwhile.
 */
export async function bookingClashes(tx: Tx, rows: BookingImportRow[], today: string): Promise<RowError[]> {
  const ok = rows.filter(r => r.arrival && r.departure && r.nights > 0);
  if (!ok.length) return [];
  const types = new Map((await roomTypes(tx)).map(t => [t.name.toLowerCase(), t.id]));
  const ids = [...new Set(ok.map(r => types.get(r.type.toLowerCase())).filter((x): x is string => !!x))];
  if (!ids.length) return [];
  await lockTypes(tx, ids);
  const from = ok.reduce((a, r) => (r.arrival < a ? r.arrival : a), ok[0]!.arrival), to = ok.reduce((a, r) => (r.departure > a ? r.departure : a), ok[0]!.departure);
  const free = await freeNights(tx, from, to, today), errors: RowError[] = [];
  const held = new Map<string, { arrival: string; departure: string; line: number }[]>();
  for (const r of ok) {
    const typeId = types.get(r.type.toLowerCase());
    if (!typeId) continue;
    const nights = nightsOf(r.arrival, r.departure), f = free[typeId] ?? {};
    const full = nights.find(n => (f[n] ?? 0) < 1);
    if (full) { errors.push({ line: r.line, column: 'Room type', message: `No ${r.type} room is free on ${showDate(full)} in Pahuna. Change the dates or the room type, or free a room first.` }); continue; }
    for (const n of nights) f[n] = (f[n] ?? 0) - 1;
    if (!r.room) continue;
    const mine = held.get(r.room) ?? [], other = mine.find(h => h.arrival < r.departure && h.departure > r.arrival);
    if (other) { errors.push({ line: r.line, column: 'Room number', message: `Room ${r.room} is also booked on line ${other.line} for some of these nights. Leave the room empty to choose it later.` }); continue; }
    const taken = (await tx.execute(sql`select 1 from stay s join room rm on rm.id = s.room_id where upper(rm.number) = ${r.room}
      and s.status in ('hold', 'confirmed', 'in_house') and s.arrival < ${r.departure} and s.departure > ${r.arrival} limit 1`)).rows.length > 0;
    if (taken) errors.push({ line: r.line, column: 'Room number', message: `Room ${r.room} is already booked in Pahuna for some of these nights. Leave the room empty to choose it later.` });
    else held.set(r.room, [...mine, { arrival: r.arrival, departure: r.departure, line: r.line }]);
  }
  return errors;
}

/** One confirmed booking per line. An advance paid in the old program is on the bill as "paid before Pahuna". */
export async function saveBookings(tx: Tx, userId: string, today: string, rows: BookingImportRow[]): Promise<void> {
  const types = new Map((await roomTypes(tx)).map(t => [t.name.toLowerCase(), t]));
  const rooms = new Map(((await tx.execute(sql`select id, upper(number) as n from room where active`)).rows as { id: string; n: string }[]).map(r => [r.n, r.id]));
  for (const r of rows) {
    const t = types.get(r.type.toLowerCase())!;
    const rate = r.ratePaise ?? Number({ EP: t.ep, CP: t.cp, MAP: t.map }[r.plan]);
    const guestId = await findOrAddGuest(tx, { name: r.guest, phone: r.mobile as string, city: '' });
    const note = ['From the old program' + (r.ref ? ` (${r.ref})` : ''), r.sourceText, r.note].filter(Boolean).join(' · ').slice(0, 300);
    const bookingId = ((await tx.execute(sql`insert into booking (property_id, guest_id, source, status, created_by, ref, ota_ref, note, import_ref)
      values (current_property_id(), ${guestId}, ${r.source}, 'confirmed', ${userId}, ${await nextCounter(tx, 'booking')}, ${r.source === 'ota' && r.ref ? r.ref : null}, ${note}, ${r.ref || null})
      returning id`)).rows[0] as { id: string }).id;
    const stayId = ((await tx.execute(sql`insert into stay (property_id, booking_id, room_id, room_type_id, arrival, departure, status, plan, rate_paise, adults)
      values (current_property_id(), ${bookingId}, ${r.room ? rooms.get(r.room) ?? null : null}, ${t.id}, ${r.arrival}, ${r.departure}, 'confirmed', ${r.plan}, ${rate}, ${r.adults})
      returning id`)).rows[0] as { id: string }).id;
    const folioId = ((await tx.execute(sql`insert into folio (property_id, booking_id, stay_id) values (current_property_id(), ${bookingId}, ${stayId}) returning id`)).rows[0] as { id: string }).id;
    if (r.advancePaise > 0) await addLine(tx, { folioId, stayId, kind: 'payment', chargeCode: null, description: 'Advance paid before Pahuna', businessDate: today, quantity: 1,
      unitPaise: r.advancePaise, amountPaise: r.advancePaise, payMode: 'earlier', reversesId: null, source: 'import', userId });
    await emit(tx, 'booking.changed', { bookingId });
  }
}

export async function billKeys(tx: Tx): Promise<string[]> {
  return ((await tx.execute(sql`select bill_no || '|' || bill_date::text as k from old_bill`)).rows as { k: string }[]).map(r => r.k);
}
export async function saveBills(tx: Tx, userId: string, fileName: string, rows: BillImportRow[]): Promise<void> {
  for (let i = 0; i < rows.length; i += 400) {
    const part = rows.slice(i, i + 400);
    await tx.execute(sql`insert into old_bill (property_id, bill_no, bill_date, area, customer, phone, gstin, taxable_paise, tax_paise, total_paise, paid_by, note, file_name, created_by)
      values ${sql.join(part.map(b => sql`(current_property_id(), ${b.number}, ${b.date}, ${b.area}, ${b.customer}, ${b.mobile}, ${b.gstin}, ${b.taxablePaise}, ${b.taxPaise},
        ${b.totalPaise}, ${b.paidBy}, ${b.note}, ${fileName.slice(0, 120)}, ${userId})`), sql`, `)}`);
  }
}

/**
 * Every list as the sheet the import reads, headings in English or Hindi: rooms, the menu, stock (what is on the
 * shelf now), guests, bookings still to come, and bills (Pahuna's invoices and the old program's, in one register).
 */
export async function exportRows(tx: Tx, kind: ImportKind): Promise<string[][]> {
  const q = async <T>(s: ReturnType<typeof sql>) => (await tx.execute(s)).rows as T[];
  const keys = IMPORT_COLUMNS[kind].map(c => c.key);
  const out = (rows: Record<string, unknown>[]) => rows.map(r => keys.map(k => (r[k] == null ? '' : String(r[k]))));
  if (kind === 'rooms') return out((await q<Record<string, string | null>>(sql`select r.number, r.floor, t.name_en as type, t.name_hi as "typeHi", t.max_guests as "maxGuests",
      t.rate_ep as ep, t.rate_cp as cp, t.rate_map as map from room r join room_type t on t.id = r.room_type_id where r.active order by t.sort, length(r.number), r.number`))
    .map(r => ({ ...r, ep: rupees(r.ep), cp: rupees(r.cp), map: rupees(r.map) })));
  if (kind === 'menu') return out((await q<Record<string, string | boolean>>(sql`select c.name_en as category, i.name_en as name, i.name_hi as "nameHi", i.price_paise as price,
      i.veg, s.name_en as station, i.short_code as "shortCode" from menu_item i join menu_category c on c.id = i.category_id left join station s on s.id = i.station_id
      where i.active order by c.sort, i.sort, i.name_en`)).map(r => ({ ...r, price: rupees(r.price as string), veg: r.veg ? 'yes' : 'no' })));
  if (kind === 'stock') return out((await q<Record<string, string | number | null>>(sql`select s.name_en as name, s.name_hi as "nameHi", s.unit,
      coalesce((select sum(m.qty_milli) from stock_move m where m.stock_item_id = s.id), 0)::float8 as qty, s.low_at_milli::float8 as low,
      (select round(m.cost_paise * 1000.0 / m.qty_milli)::float8 from stock_move m where m.stock_item_id = s.id and m.kind = 'purchase' and m.cost_paise > 0 order by m.created_at desc limit 1) as cost
      from stock_item s where s.active order by lower(s.name_en)`))
    .map(r => ({ ...r, qty: Number(r.qty) / 1000, low: Number(r.low) ? Number(r.low) / 1000 : '', cost: rupees(r.cost as number | null) })));
  if (kind === 'guests') return out(await q(sql`select name, phone as mobile, email, city from guest order by created_at`));
  if (kind === 'bookings') return out((await q<Record<string, string | number | null>>(sql`select g.name as guest, g.phone as mobile, s.arrival::text as arrival, s.departure::text as departure,
      (s.departure - s.arrival) as nights, t.name_en as type, r.number as room, s.plan, s.adults, s.rate_paise as rate, b.source, coalesce(b.import_ref, 'P-' || b.ref) as ref, b.note,
      (select coalesce(sum(case l.kind when 'payment' then l.amount_paise when 'refund' then -l.amount_paise
          else case o.kind when 'refund' then -l.amount_paise else l.amount_paise end end), 0)
        from folio_line l left join folio_line o on o.id = l.reverses_id
        where l.folio_id = f.id and l.pay_mode <> 'company' and (l.kind in ('payment', 'refund') or (l.kind = 'reversal' and o.kind in ('payment', 'refund')))) as advance
      from stay s join booking b on b.id = s.booking_id join guest g on g.id = b.guest_id join room_type t on t.id = s.room_type_id
        left join room r on r.id = s.room_id left join folio f on f.stay_id = s.id
      where s.status in ('hold', 'confirmed') order by s.arrival, b.ref`))
    .map(r => ({ ...r, arrival: showDate(r.arrival as string), departure: showDate(r.departure as string), rate: rupees(r.rate), advance: rupees(r.advance),
      source: ({ phone: 'Phone', website: 'Website', ota: 'OTA', corporate: 'Company' } as Record<string, string>)[r.source as string] ?? r.source })));
  return out((await q<Record<string, string | number | null>>(sql`select * from (
      select d.number, d.doc_date::text as date, case when d.pos_order_id is null then 'Rooms' else 'Restaurant' end as area, d.recipient_name as customer, null as mobile,
        coalesce(d.recipient_gstin, '') as gstin, d.taxable_paise as taxable, (d.cgst_paise + d.sgst_paise + d.igst_paise) as tax, d.total_paise as total, '' as "paidBy",
        case d.doc_type when 'credit_note' then 'Pahuna credit note' else 'Pahuna' end as note
      from document d
      union all
      select bill_no, bill_date::text, area, customer, phone, gstin, taxable_paise, tax_paise, total_paise, paid_by, case when note = '' then 'Old program' else 'Old program · ' || note end
      from old_bill) x order by date, number`))
    .map(r => ({ ...r, date: showDate(r.date as string), taxable: rupees(r.taxable), tax: rupees(r.tax), total: rupees(r.total) })));
}
