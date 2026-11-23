/**
 * Night audit, the owner's numbers, the day-end summary and the Tally export (S7). Pure.
 */
import type { LocalDate } from './gst.js';
import { addDays } from './stay.js';

/**
 * Business days still to close at this moment. A business day D closes once it is past the audit hour on D + 1 in
 * India (4 am by default, so a 1 am checkout still belongs to D). A PC switched off for days closes them all, in order.
 * The first audit only closes yesterday: it never rewrites history from before Pahuna was installed.
 */
export function auditDatesDue(auditedThrough: LocalDate | null, now: Date, auditHour = 4): LocalDate[] {
  const ist = new Date(now.getTime() + 330 * 60_000 - auditHour * 3_600_000);
  const lastClosable = addDays(ist.toISOString().slice(0, 10), -1);
  const from = auditedThrough ? addDays(auditedThrough, 1) : lastClosable;
  const out: LocalDate[] = [];
  for (let d = from; d <= lastClosable && out.length < 400; d = addDays(d, 1)) out.push(d);
  return out;
}

export interface DayKpi {
  businessDate: LocalDate; roomsTotal: number; roomsOoo: number; roomsSold: number;
  roomRevenue: number; fnbRevenue: number; otherRevenue: number; collections: Record<string, number>;
  arrivals: number; departures: number; noShows: number;
}
/** Occupancy (of rooms that could be sold), ADR (room revenue per room sold) and RevPAR (per room available). */
export function kpiRates(k: Pick<DayKpi, 'roomsTotal' | 'roomsOoo' | 'roomsSold' | 'roomRevenue'>) {
  const sellable = Math.max(0, k.roomsTotal - k.roomsOoo);
  return {
    occupancyPct: sellable ? Math.round((k.roomsSold / sellable) * 1000) / 10 : 0,
    adrPaise: k.roomsSold ? Math.round(k.roomRevenue / k.roomsSold) : 0,
    revparPaise: sellable ? Math.round(k.roomRevenue / sellable) : 0,
  };
}

const rs = (p: number) => `₹${Math.round(p / 100).toLocaleString('en-IN')}`;
const MODE: Record<string, { en: string; hi: string }> = { cash: { en: 'Cash', hi: 'नकद' }, upi: { en: 'UPI', hi: 'UPI' }, card: { en: 'Card', hi: 'कार्ड' } };

/** The owner's day-end message (WhatsApp / email), short enough to read on a lock screen. */
export function daySummaryText(hotel: string, k: DayKpi, lang: 'en' | 'hi' = 'en'): string {
  const r = kpiRates(k), d = k.businessDate.split('-').reverse().join('/');
  const coll = Object.entries(k.collections).filter(([m, v]) => v && MODE[m]).map(([m, v]) => `${MODE[m]![lang]} ${rs(v)}`).join(', ') || '—';
  const total = k.roomRevenue + k.fnbRevenue + k.otherRevenue;
  return lang === 'hi'
    ? [`*${hotel}* · ${d}`, `कमरे: ${k.roomsSold}/${k.roomsTotal - k.roomsOoo} (${r.occupancyPct}%) · ADR ${rs(r.adrPaise)}`, `बिक्री: ${rs(total)} (कमरे ${rs(k.roomRevenue)}, खाना ${rs(k.fnbRevenue)})`,
      `मिला: ${coll}`, ...(k.collections.credit ? [`उधार पर: ${rs(k.collections.credit)}`] : []), `आए ${k.arrivals} · गए ${k.departures}${k.noShows ? ` · नहीं आए ${k.noShows}` : ''}`, '— Pahuna'].join('\n')
    : [`*${hotel}* · ${d}`, `Rooms: ${k.roomsSold}/${k.roomsTotal - k.roomsOoo} (${r.occupancyPct}%) · ADR ${rs(r.adrPaise)} · RevPAR ${rs(r.revparPaise)}`,
      `Sales: ${rs(total)} (rooms ${rs(k.roomRevenue)}, food ${rs(k.fnbRevenue)}${k.otherRevenue ? `, other ${rs(k.otherRevenue)}` : ''})`,
      `Collected: ${coll}`, ...(k.collections.credit ? [`On credit: ${rs(k.collections.credit)}`] : []), `Arrivals ${k.arrivals} · departures ${k.departures}${k.noShows ? ` · no-shows ${k.noShows}` : ''}`, '— Pahuna'].join('\n');
}

// ---- Tally Prime --------------------------------------------------------------------------------------
/** Ledger names in the client's Tally company. Cynatech sets them up once with the client's accountant. */
export interface TallyLedgers {
  roomSales: string; foodSales: string; otherSales: string;
  /** The optional restaurant service charge (D-13): its own income ledger, so the accountant sees it apart from food. */
  serviceCharge: string;
  cgst: string; sgst: string; igst: string; roundOff: string;
  /** Walk-in guests who paid: one cash-sales party. Companies on credit get their own party ledger (their name). */
  cashParty: string;
}
export const DEFAULT_TALLY_LEDGERS: TallyLedgers = {
  roomSales: 'Room Sales', foodSales: 'Food Sales', otherSales: 'Other Sales', serviceCharge: 'Service Charge', cgst: 'Output CGST', sgst: 'Output SGST', igst: 'Output IGST',
  roundOff: 'Round Off', cashParty: 'Cash Sales',
};
export interface TallyVoucher {
  kind: 'sales' | 'credit_note'; number: string; date: LocalDate; party: string; partyGstin: string | null;
  room: number; food: number; other: number; cgst: number;
  /** Service charge before GST (D-13). Optional so older callers still balance. */
  service?: number; sgst: number; igst: number; roundOff: number; total: number; narration: string;
}
const xml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;');
const amt = (paise: number) => (paise / 100).toFixed(2);

/**
 * Tally Prime "Import Data" XML: one voucher per invoice (Sales) or credit note (Credit Note). Tally's sign
 * convention: the party is debited (ISDEEMEDPOSITIVE Yes, negative amount), sales and GST credited (positive).
 */
export function tallyXml(company: string, vouchers: TallyVoucher[], l: TallyLedgers = DEFAULT_TALLY_LEDGERS): string {
  const entry = (ledger: string, credit: number) => credit === 0 ? '' :
    `<ALLLEDGERENTRIES.LIST><LEDGERNAME>${xml(ledger)}</LEDGERNAME><ISDEEMEDPOSITIVE>${credit < 0 ? 'Yes' : 'No'}</ISDEEMEDPOSITIVE><AMOUNT>${amt(credit)}</AMOUNT></ALLLEDGERENTRIES.LIST>`;
  const body = vouchers.map(v => {
    const s = v.kind === 'credit_note' ? -1 : 1; // a credit note reverses every side
    const type = v.kind === 'credit_note' ? 'Credit Note' : 'Sales';
    return `<TALLYMESSAGE xmlns:UDF="TallyUDF"><VOUCHER VCHTYPE="${type}" ACTION="Create" OBJVIEW="Accounting Voucher View">`
      + `<DATE>${v.date.replace(/-/g, '')}</DATE><VOUCHERTYPENAME>${type}</VOUCHERTYPENAME><VOUCHERNUMBER>${xml(v.number)}</VOUCHERNUMBER>`
      + `<PARTYLEDGERNAME>${xml(v.party)}</PARTYLEDGERNAME>${v.partyGstin ? `<PARTYGSTIN>${xml(v.partyGstin)}</PARTYGSTIN>` : ''}<NARRATION>${xml(v.narration)}</NARRATION>`
      + `<PERSISTEDVIEW>Accounting Voucher View</PERSISTEDVIEW>`
      + entry(v.party, -s * Math.abs(v.total)) + entry(l.roomSales, s * Math.abs(v.room)) + entry(l.foodSales, s * Math.abs(v.food)) + entry(l.otherSales, s * Math.abs(v.other))
      + entry(l.serviceCharge, s * Math.abs(v.service ?? 0))
      + entry(l.cgst, s * Math.abs(v.cgst)) + entry(l.sgst, s * Math.abs(v.sgst)) + entry(l.igst, s * Math.abs(v.igst)) + entry(l.roundOff, s * Math.sign(v.total) * v.roundOff)
      + `</VOUCHER></TALLYMESSAGE>`;
  }).join('');
  return `<?xml version="1.0" encoding="UTF-8"?>\n<ENVELOPE><HEADER><TALLYREQUEST>Import Data</TALLYREQUEST></HEADER><BODY><IMPORTDATA><REQUESTDESC><REPORTNAME>Vouchers</REPORTNAME>`
    + `<STATICVARIABLES><SVCURRENTCOMPANY>${xml(company)}</SVCURRENTCOMPANY></STATICVARIABLES></REQUESTDESC><REQUESTDATA>${body}</REQUESTDATA></IMPORTDATA></BODY></ENVELOPE>\n`;
}
/** The voucher balances: debits equal credits, to the paisa (Tally refuses one that doesn't). */
export const tallyBalanced = (v: TallyVoucher) => Math.abs(v.room) + Math.abs(v.food) + Math.abs(v.other) + Math.abs(v.service ?? 0) + Math.abs(v.cgst) + Math.abs(v.sgst) + Math.abs(v.igst) + Math.sign(v.total || 1) * v.roundOff === Math.abs(v.total);
