/**
 * Reading stays and folios for the front desk, inside a tenant transaction. Dates leave PostgreSQL as text
 * (YYYY-MM-DD) and money as text, then become numbers here: a `date` turned into a JS Date at local midnight
 * is the classic off-by-one-day bug, and bigint can't be trusted to arrive as a number.
 */
import type { Tx } from '@pahuna/db';
import type { ChargeCode, FolioLine, LocalDate, MealPlan, PayMode, Regime, Supplier } from '@pahuna/domain';
import { sql } from 'drizzle-orm';

export const pgCode = (e: unknown): string | undefined => ((e as { cause?: { code?: string } }).cause ?? (e as { code?: string })).code;
export const pgConstraint = (e: unknown): string | undefined => ((e as { cause?: { constraint?: string } }).cause ?? (e as { constraint?: string })).constraint;

export interface Property {
  name: string; legalName: string; address: string; gstin: string | null; phone: string; stateCode: string; logoUrl: string | null;
  prefix: string; regime: Regime; specifiedPremises: boolean; upiVpa: string | null; checkoutTime: string;
}
export async function propertyOf(tx: Tx): Promise<Property> {
  const r = (await tx.execute(sql`select p.name, p.legal_name, p.address, p.gstin, p.phone, p.state_code, p.logo_url, p.invoice_prefix, p.regime, p.specified_premises,
      s.upi_vpa, coalesce(to_char(s.checkout_time, 'HH24:MI'), '11:00') as checkout_time
    from property p left join property_setting s on s.property_id = p.id`)).rows[0] as Record<string, unknown>;
  return { name: r.name as string, legalName: r.legal_name as string, address: r.address as string, gstin: r.gstin as string | null, phone: r.phone as string,
    stateCode: r.state_code as string, logoUrl: r.logo_url as string | null, prefix: r.invoice_prefix as string, regime: r.regime as Regime,
    specifiedPremises: r.specified_premises as boolean, upiVpa: r.upi_vpa as string | null, checkoutTime: r.checkout_time as string };
}
export const supplierOf = (p: Property): Supplier => ({ stateCode: p.stateCode, regime: p.regime, specifiedPremises: p.specifiedPremises });

export interface StayRow {
  id: string; bookingId: string; folioId: string; folioStatus: 'open' | 'closed'; status: 'hold' | 'confirmed' | 'in_house' | 'checked_out' | 'cancelled' | 'no_show';
  /** Null until a room is chosen for an advance booking. Always set once the guest is in house. */
  roomId: string | null; roomNumber: string | null; typeId: string; ref: number; source: string; otaRef: string | null; note: string; holdExpiresAt: string | null; roomTypeEn: string; roomTypeHi: string; arrival: LocalDate; departure: LocalDate; plan: MealPlan; ratePaise: number;
  adults: number; children: number; guestId: string; guestName: string; phone: string | null; city: string; idType: string | null; idMasked: string | null;
  documentId: string | null; checkedInAt: string | null; checkedOutAt: string | null;
}
const STAY_COLS = sql`s.id, s.booking_id, f.id as folio_id, f.status as folio_status, s.status, s.room_id, r.number as room_number, rt.name_en, rt.name_hi,
  s.room_type_id, b.ref, b.source, b.ota_ref, b.note, s.hold_expires_at,
  s.arrival::text as arrival, s.departure::text as departure, s.plan, s.rate_paise::text as rate, s.adults, s.children, g.id as guest_id, g.name as guest_name, g.phone, g.city,
  (select d.doc_type from id_document d where d.guest_id = g.id order by d.created_at desc limit 1) as id_type,
  (select d.masked_number from id_document d where d.guest_id = g.id order by d.created_at desc limit 1) as id_masked,
  (select doc.id from document doc where doc.folio_id = f.id) as document_id, s.checked_in_at, s.checked_out_at`;
const STAY_FROM = sql`stay s left join room r on r.id = s.room_id join room_type rt on rt.id = s.room_type_id join booking b on b.id = s.booking_id
  join guest g on g.id = b.guest_id join folio f on f.stay_id = s.id`;
const iso = (v: unknown) => (v ? new Date(v as string).toISOString() : null);
const toStay = (r: Record<string, unknown>): StayRow => ({
  id: r.id as string, bookingId: r.booking_id as string, folioId: r.folio_id as string, folioStatus: r.folio_status as StayRow['folioStatus'], status: r.status as StayRow['status'],
  roomId: r.room_id as string | null, roomNumber: r.room_number as string | null, typeId: r.room_type_id as string, ref: Number(r.ref), source: r.source as string,
  otaRef: r.ota_ref as string | null, note: r.note as string, holdExpiresAt: iso(r.hold_expires_at), roomTypeEn: r.name_en as string, roomTypeHi: r.name_hi as string,
  arrival: r.arrival as string, departure: r.departure as string, plan: r.plan as MealPlan, ratePaise: Number(r.rate), adults: r.adults as number, children: r.children as number,
  guestId: r.guest_id as string, guestName: r.guest_name as string, phone: r.phone as string | null, city: r.city as string, idType: r.id_type as string | null,
  idMasked: r.id_masked as string | null, documentId: r.document_id as string | null, checkedInAt: iso(r.checked_in_at), checkedOutAt: iso(r.checked_out_at),
});

/** One stay; `lock` holds it (and its folio) until the transaction ends, so two checkouts of one room queue up. */
export async function stayById(tx: Tx, id: string, lock = false): Promise<StayRow | null> {
  const r = (await tx.execute(sql`select ${STAY_COLS} from ${STAY_FROM} where s.id = ${id} ${lock ? sql`for update of s, f` : sql``}`)).rows[0];
  return r ? toStay(r as Record<string, unknown>) : null;
}
export async function inHouseStays(tx: Tx): Promise<StayRow[]> {
  return ((await tx.execute(sql`select ${STAY_COLS} from ${STAY_FROM} where s.status = 'in_house'`)).rows as Record<string, unknown>[]).map(toStay);
}
/** Booked guests due today (confirmed, arriving today), with or without a room chosen. */
export async function arrivingStays(tx: Tx, today: string): Promise<StayRow[]> {
  return ((await tx.execute(sql`select ${STAY_COLS} from ${STAY_FROM} where s.status = 'confirmed' and s.arrival = ${today} order by b.ref, s.id`)).rows as Record<string, unknown>[]).map(toStay);
}
/** Stays of one booking. */
export async function staysOfBooking(tx: Tx, bookingId: string): Promise<StayRow[]> {
  return ((await tx.execute(sql`select ${STAY_COLS} from ${STAY_FROM} where s.booking_id = ${bookingId} order by s.arrival, r.number nulls last, s.id`)).rows as Record<string, unknown>[]).map(toStay);
}

export type LineRow = FolioLine & { reason: string | null; source: string; createdAt: string; by: string };
export async function linesOf(tx: Tx, folioIds: string[]): Promise<Map<string, LineRow[]>> {
  const out = new Map<string, LineRow[]>(folioIds.map(id => [id, []]));
  if (!folioIds.length) return out;
  const rows = (await tx.execute(sql`select l.id, l.folio_id, l.kind, l.charge_code, l.description, l.business_date::text as business_date, l.quantity,
      l.unit_paise::text as unit, l.amount_paise::text as amount, l.pay_mode, l.reverses_id, l.reason, l.source, l.created_at, u.name as by
    from folio_line l join app_user u on u.id = l.created_by
    where l.folio_id in (${sql.join(folioIds.map(id => sql`${id}`), sql`, `)}) order by l.created_at, l.id`)).rows as Record<string, unknown>[];
  for (const r of rows) out.get(r.folio_id as string)!.push({
    id: r.id as string, kind: r.kind as FolioLine['kind'], chargeCode: r.charge_code as ChargeCode | null, description: r.description as string,
    businessDate: r.business_date as string, quantity: r.quantity as number, unitPaise: Number(r.unit), amountPaise: Number(r.amount),
    payMode: r.pay_mode as PayMode | null, reversesId: r.reverses_id as string | null, reason: r.reason as string | null, source: r.source as string,
    createdAt: iso(r.created_at)!, by: r.by as string,
  });
  return out;
}

/** Appends one folio line. The database checks the arithmetic, the open folio and reversal mirroring. `ifNew`: skip a night already charged. */
export async function addLine(tx: Tx, l: Omit<FolioLine, 'id'> & { folioId: string; stayId: string | null; source: string; reason?: string | null; userId: string }, ifNew = false) {
  const r = await tx.execute(sql`insert into folio_line (property_id, folio_id, stay_id, kind, charge_code, description, business_date, quantity, unit_paise, amount_paise, pay_mode, reverses_id, reason, source, created_by)
    values (current_property_id(), ${l.folioId}, ${l.stayId}, ${l.kind}, ${l.chargeCode}, ${l.description}, ${l.businessDate}, ${l.quantity}, ${l.unitPaise}, ${l.amountPaise},
      ${l.payMode}, ${l.reversesId}, ${l.reason ?? null}, ${l.source}, ${l.userId}) ${ifNew ? sql`on conflict do nothing` : sql``} returning id`);
  return (r.rows[0] as { id: string } | undefined)?.id ?? null;
}
