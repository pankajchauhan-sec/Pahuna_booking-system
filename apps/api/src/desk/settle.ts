/**
 * Settling a bill into an invoice: shared by the one-bill checkout, each part of a split bill (S16) and a group's master
 * folio (S16). One bill at a time, inside the caller's transaction: what is still due goes to a company's account (city
 * ledger) or must be paid, an excess is given back, then the invoice takes the next number of its series. The tax is
 * billFor()'s (packages/domain), never worked out here. A failure anywhere rolls back the whole checkout, so the series
 * keeps no gap.
 */
import { nextDocSeq, type Tx } from '@pahuna/db';
import {
  billFor, financialYear, formatInvoiceNo, gstinStateCode, isRoomCharge, liveLines, rupeesInWords, STATE_NAMES,
  type Bill, type BillTo, type FolioLine, type InvoiceSnapshot, type LocalDate, type MealPlan, type PayMode, type Recipient,
} from '@pahuna/domain';
import { earnPoints } from '../loyalty/loyalty.js';
import { sql } from 'drizzle-orm';
import { fail } from '../common.js';
import { addLine, supplierOf, type LineRow, type Property } from './data.js';

export interface Company { id: string; name: string; gstin: string | null; address: string; lim: string; owed: string }
export async function companyById(tx: Tx, id: string): Promise<Company> {
  const c = (await tx.execute(sql`select id, name, gstin, address, credit_limit_paise::text as lim,
      (select coalesce(sum(amount_paise), 0) from ledger_entry e where e.company_id = c.id)::text as owed from company c where id = ${id} and active`)).rows[0] as Company | undefined;
  return c ?? fail(404, 'not_found', 'No such company.');
}

/** Who the invoice is made out to: the name (and GSTIN) typed, else the company's, else the guest's. */
export function recipientOf(billTo: BillTo | null, company: Company | null, guestName: string): Recipient {
  const to = billTo ?? (company ? { name: company.name, gstin: company.gstin ?? undefined, address: company.address } : null);
  return to?.gstin ? { name: to.name, gstin: to.gstin, stateCode: gstinStateCode(to.gstin), address: to.address } : { name: to?.name ?? guestName, address: to?.address ?? '' };
}

export type SnapshotStay = Omit<NonNullable<InvoiceSnapshot['stay']>, 'nights'>;

export function snapshotOf(p: Property, stay: SnapshotStay, bill: Bill, lines: FolioLine[], r: Recipient,
  d: { docType: InvoiceSnapshot['docType']; number: string; date: string; issuedBy: string; part?: { part: number; of: number }; group?: InvoiceSnapshot['group']; notes?: string[] }): InvoiceSnapshot {
  const rState = r.stateCode ?? null;
  return {
    v: 1, docType: d.docType, number: d.number, date: d.date,
    supplier: { name: p.name, legalName: p.legalName, address: p.address, gstin: p.gstin, phone: p.phone, stateCode: p.stateCode, stateName: STATE_NAMES[p.stateCode] ?? '', logoUrl: p.logoUrl, regime: p.regime, whiteLabel: p.whiteLabel },
    recipient: { name: r.name, gstin: r.gstin ?? null, address: r.address ?? '', stateCode: rState, stateName: rState ? STATE_NAMES[rState] ?? null : null },
    placeOfSupply: { code: bill.tax.placeOfSupply, name: STATE_NAMES[bill.tax.placeOfSupply] ?? '' },
    stay: { ...stay, nights: bill.lines.filter(l => isRoomCharge(l.chargeCode)).reduce((a, l) => a + l.quantity, 0) },
    lines: bill.lines, totals: bill.tax.totals, notes: [...(d.notes ?? []), ...bill.tax.notes],
    payments: liveLines(lines).filter(l => l.kind === 'payment' || l.kind === 'refund').map(l => ({ kind: l.kind as 'payment' | 'refund', mode: l.payMode!, amountPaise: l.amountPaise, date: l.businessDate })),
    amountInWords: rupeesInWords(bill.tax.totals.grandTotalPaise), issuedBy: d.issuedBy,
    ...(d.part ? { bill: d.part } : {}), ...(d.group ? { group: d.group } : {}),
  };
}

export interface BillToIssue {
  prop: Property; today: LocalDate; userId: string; userName: string;
  folioId: string;
  /** The stay the invoice belongs to (null for a group's master folio); new lines (credit, refund) carry it too. */
  stayId: string | null;
  /** This bill's lines (all of them: reversals too). */
  lines: LineRow[];
  recipient: Recipient; company: Company | null; refundMode: PayMode | null;
  /** Split bill: part n of `of` (n from 1). Null: the folio's one invoice. */
  part: { part: number; of: number } | null;
  stay: SnapshotStay; group?: InvoiceSnapshot['group']; notes?: string[];
  /** Messages name the bill ("Bill B: …") when there are several. */
  label?: string;
}

export async function issueBill(tx: Tx, b: BillToIssue): Promise<{ documentId: string; number: string; totalPaise: number; creditPaise: number; lineIds: string[] }> {
  const sup = supplierOf(b.prop), say = (m: string) => (b.label ? `${b.label}: ${m}` : m);
  let lines = [...b.lines];
  const add = async (l: Omit<FolioLine, 'id'> & { source: string }) => {
    const id = (await addLine(tx, { ...l, folioId: b.folioId, stayId: b.stayId, userId: b.userId }))!;
    lines = [...lines, { ...l, id, reason: null, createdAt: new Date().toISOString(), by: b.userName, stayId: b.stayId }];
  };
  let bill = billFor(lines, sup, b.recipient);
  let credit = 0;
  if (b.company && bill.balancePaise > 0) {
    credit = bill.balancePaise;
    const owed = Number((await companyById(tx, b.company.id)).owed); // fresh: an earlier bill of this checkout may have added to it
    if (Number(b.company.lim) > 0 && owed + credit > Number(b.company.lim))
      return fail(422, 'over_credit_limit', say(`${b.company.name} would owe ₹${((owed + credit) / 100).toFixed(2)}, over its limit of ₹${(Number(b.company.lim) / 100).toFixed(2)}.`));
    await add({ kind: 'payment', chargeCode: null, description: `To ${b.company.name}'s account`.slice(0, 120), businessDate: b.today, quantity: 1,
      unitPaise: credit, amountPaise: credit, payMode: 'company', reversesId: null, source: 'checkout' });
    bill = billFor(lines, sup, b.recipient);
  }
  if (bill.balancePaise > 0) return fail(422, 'balance_due', say(`₹${(bill.balancePaise / 100).toFixed(2)} is still to be paid.`), { balancePaise: bill.balancePaise, ...(b.part ? { bill: b.part.part - 1 } : {}) });
  if (bill.balancePaise < 0) {
    if (!b.refundMode) return fail(422, 'refund_due', say(`The guest paid ₹${(-bill.balancePaise / 100).toFixed(2)} more than the bill. Choose how to give it back.`),
      { refundPaise: -bill.balancePaise, ...(b.part ? { bill: b.part.part - 1 } : {}) });
    await add({ kind: 'refund', chargeCode: null, description: 'Refund at checkout', businessDate: b.today, quantity: 1,
      unitPaise: -bill.balancePaise, amountPaise: -bill.balancePaise, payMode: b.refundMode, reversesId: null, source: 'checkout' });
    bill = billFor(lines, sup, b.recipient);
  }

  const docType = bill.tax.document, fy = financialYear(b.today), seq = await nextDocSeq(tx, docType, fy);
  const number = formatInvoiceNo(b.prop.prefix, b.today, seq);
  const notes = [...(b.notes ?? [])];
  const snapshot = snapshotOf(b.prop, b.stay, bill, lines, b.recipient, { docType, number, date: b.today, issuedBy: b.userName, ...(b.part ? { part: b.part } : {}), ...(b.group ? { group: b.group } : {}), notes });
  const t = bill.tax.totals, r = b.recipient;
  const doc = (await tx.execute(sql`insert into document (property_id, doc_type, fy, seq, number, doc_date, folio_id, stay_id, bill_part, recipient_name, recipient_gstin, place_of_supply,
      taxable_paise, cgst_paise, sgst_paise, igst_paise, non_gst_paise, round_off_paise, total_paise, snapshot, created_by)
    values (current_property_id(), ${docType}, ${fy}, ${seq}, ${number}, ${b.today}, ${b.folioId}, ${b.stayId}, ${b.part?.part ?? null}, ${r.name}, ${r.gstin ?? null}, ${bill.tax.placeOfSupply},
      ${t.taxablePaise}, ${t.cgstPaise}, ${t.sgstPaise}, ${t.igstPaise}, ${t.nonGstPaise}, ${t.roundOffPaise}, ${t.grandTotalPaise}, ${JSON.stringify(snapshot)}::jsonb, ${b.userId})
    returning id`)).rows[0] as { id: string };
  for (const [i, l] of bill.lines.entries())
    await tx.execute(sql`insert into document_line (property_id, document_id, line_no, description, sac, quantity, unit_paise, taxable_paise, rate_bp, cgst_paise, sgst_paise, igst_paise, outside_gst)
      values (current_property_id(), ${doc.id}, ${i + 1}, ${l.description}, ${l.sac}, ${l.quantity}, ${l.unitPaise}, ${l.taxablePaise}, ${l.rateBp}, ${l.cgstPaise}, ${l.sgstPaise}, ${l.igstPaise}, ${l.outsideGst})`);
  if (b.company && credit > 0)
    await tx.execute(sql`insert into ledger_entry (property_id, company_id, kind, document_id, amount_paise, created_by) values (current_property_id(), ${b.company.id}, 'invoice', ${doc.id}, ${credit}, ${b.userId})`);
  // D-121: a room's invoice earns points for the guest's mobile, on what wasn't paid with points.
  if (b.stayId && b.stay.phone) {
    const withPoints = lines.filter(l => l.payMode === 'points' && (l.kind === 'payment' || l.kind === 'reversal')).reduce((a, l) => a + l.amountPaise, 0);
    await earnPoints(tx, { phone: b.stay.phone, documentId: doc.id, paise: t.grandTotalPaise - withPoints, userId: b.userId, note: `Room ${b.stay.room} · ${number}` });
  }
  return { documentId: doc.id, number, totalPaise: t.grandTotalPaise, creditPaise: credit, lineIds: lines.map(l => l.id) };
}

export const stayForSnapshot = (s: { roomNumber: string | null; roomTypeEn: string; guestName: string; phone: string | null; arrival: LocalDate; adults: number; children: number; plan: MealPlan }, departure: LocalDate): SnapshotStay =>
  ({ room: s.roomNumber!, roomType: s.roomTypeEn, guest: s.guestName, phone: s.phone ?? '', arrival: s.arrival, departure, adults: s.adults, children: s.children, plan: s.plan });
