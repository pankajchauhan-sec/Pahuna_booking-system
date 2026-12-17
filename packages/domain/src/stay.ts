/**
 * Stays, folios and the checkout invoice. Pure: the API loads the rows, these functions do the arithmetic,
 * so the rack, the folio screen and the invoice can never disagree about a balance.
 *
 * Dates are LocalDate strings in the property's time zone (IST). A stay's nights are [arrival, departure):
 * a guest arriving on the 3rd and leaving on the 5th has the nights of the 3rd and the 4th.
 */
import { computeTax, findRule, DEFAULT_RULES, CHARGE_CODES, type ChargeCode, type LocalDate, type Regime, type TaxResult, type TaxRule } from './gst.js';
import { assertPaise, type Paise } from './money.js';

// ---- dates -----------------------------------------------------------------------------------------
const DAY = 86_400_000;
const toUtc = (d: LocalDate) => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) throw new RangeError(`Not a date: ${d}`);
  return Date.parse(`${d}T00:00:00Z`);
};
export const addDays = (d: LocalDate, n: number): LocalDate => new Date(toUtc(d) + n * DAY).toISOString().slice(0, 10);
export const daysBetween = (from: LocalDate, to: LocalDate) => Math.round((toUtc(to) - toUtc(from)) / DAY);

/** Today's date in India. The business date for every bill. */
export function istDate(now = new Date()): LocalDate {
  return new Date(now.getTime() + 330 * 60_000).toISOString().slice(0, 10);
}

/** Each night of [from, to). */
export function nightsOf(from: LocalDate, to: LocalDate): LocalDate[] {
  const n = daysBetween(from, to);
  return Array.from({ length: Math.max(0, n) }, (_, i) => addDays(from, i));
}

/**
 * The nights a guest pays for when they check out on `today`: arrival up to the night before today.
 * Leaving the same day they arrived still counts one night (day use is not offered).
 * Leaving early bills fewer nights; staying past the planned date bills the extra nights.
 */
export function nightsToBill(arrival: LocalDate, today: LocalDate): LocalDate[] {
  return nightsOf(arrival, today > arrival ? today : addDays(arrival, 1));
}

// ---- meal plans ------------------------------------------------------------------------------------
export const MEAL_PLANS = ['EP', 'CP', 'MAP'] as const;
export type MealPlan = (typeof MEAL_PLANS)[number];
/** A room with breakfast (or two meals) is one composite supply of accommodation, taxed on the package price. */
export const PLAN_CHARGE: Record<MealPlan, ChargeCode> = { EP: 'ROOM', CP: 'ROOM_CP', MAP: 'ROOM_MAP' };
export const PLAN_NAMES: Record<MealPlan, { en: string; hi: string }> = {
  EP: { en: 'Room only', hi: 'सिर्फ़ कमरा' },
  CP: { en: 'With breakfast', hi: 'नाश्ते के साथ' },
  MAP: { en: 'Breakfast + dinner', hi: 'नाश्ता + डिनर' },
};

/** What staff can add to a folio from the desk. Rooms are posted by the system, never by hand. */
export const EXTRA_CHARGES = ['FNB_ROOMSVC', 'LAUNDRY', 'EXTRA_BED'] as const satisfies readonly ChargeCode[];
export type ExtraCharge = (typeof EXTRA_CHARGES)[number];
export const CHARGE_NAMES: Record<ChargeCode, { en: string; hi: string }> = {
  ROOM: { en: 'Room', hi: 'कमरा' },
  ROOM_CP: { en: 'Room with breakfast', hi: 'कमरा, नाश्ते के साथ' },
  ROOM_MAP: { en: 'Room with breakfast and dinner', hi: 'कमरा, नाश्ता + डिनर' },
  EXTRA_BED: { en: 'Extra bed', hi: 'अतिरिक्त बिस्तर' },
  FNB: { en: 'Food and beverages', hi: 'खाना-पीना' },
  FNB_ROOMSVC: { en: 'Food to the room', hi: 'कमरे में खाना' },
  SERVICE_CHARGE: { en: 'Service charge (optional)', hi: 'सर्विस चार्ज (वैकल्पिक)' },
  FNB_DELIVERY: { en: 'Delivery charge', hi: 'डिलीवरी चार्ज' },
  LAUNDRY: { en: 'Laundry', hi: 'लॉन्ड्री' },
  LIQUOR: { en: 'Liquor', hi: 'शराब' },
};
export const isRoomCharge = (c: ChargeCode) => c === 'ROOM' || c === 'ROOM_CP' || c === 'ROOM_MAP';

// ---- folio -----------------------------------------------------------------------------------------
/** 'company': the balance moved to a company's account (city ledger, S6); it is not money received. */
/** 'earlier': an advance paid in the program the hotel used before Pahuna (imported); on the bill, not in today's money. */
export type PayMode = 'cash' | 'upi' | 'card' | 'company' | 'earlier' | 'points';
export const PAY_MODES: PayMode[] = ['cash', 'upi', 'card'];

/**
 * A folio line as stored: append-only. A mistake is undone by a `reversal` line pointing at the original. A `discount`
 * is its own line (negative amount, against a charge code, with a reason): prices are never changed.
 */
export interface FolioLine {
  id: string;
  kind: 'charge' | 'payment' | 'refund' | 'reversal' | 'discount';
  chargeCode: ChargeCode | null;
  description: string;
  businessDate: LocalDate;
  quantity: number;
  unitPaise: Paise;
  /** charge: quantity × unit. payment/refund: money in/out (positive). reversal: minus the line it reverses. */
  amountPaise: Paise;
  payMode: PayMode | null;
  reversesId: string | null;
}

/** Charges and payments still standing: each reversal cancels its original, and both drop out. */
export function liveLines(lines: FolioLine[]): FolioLine[] {
  const reversed = new Set(lines.filter(l => l.kind === 'reversal' && l.reversesId).map(l => l.reversesId!));
  return lines.filter(l => l.kind !== 'reversal' && !reversed.has(l.id));
}

export interface StayForBilling {
  roomNumber: string;
  roomTypeName: string;
  plan: MealPlan;
  ratePaise: Paise;
  arrival: LocalDate;
}

/**
 * Room nights not yet on the folio, as the lines they will become (night audit or checkout posts them).
 * A night that was posted and then reversed stays off: reversing a room night waives it (with a reason on record).
 * The database holds the same rule: one room charge per stay per night, ever.
 */
export function pendingRoomNights(stay: StayForBilling, posted: FolioLine[], through: LocalDate[]): Omit<FolioLine, 'id'>[] {
  const code = PLAN_CHARGE[stay.plan];
  const done = new Set(posted.filter(l => l.kind === 'charge' && isRoomCharge(l.chargeCode!)).map(l => l.businessDate));
  return through.filter(d => !done.has(d)).map(d => ({
    kind: 'charge', chargeCode: code, description: roomLineText(stay), businessDate: d, quantity: 1,
    unitPaise: stay.ratePaise, amountPaise: stay.ratePaise, payMode: null, reversesId: null,
  }));
}
export const roomLineText = (s: Pick<StayForBilling, 'roomNumber' | 'roomTypeName' | 'plan'>) =>
  `Room ${s.roomNumber}, ${s.roomTypeName}${s.plan === 'EP' ? '' : `, ${PLAN_NAMES[s.plan].en.toLowerCase()}`}`;

export interface Supplier { stateCode: string; regime: Regime; specifiedPremises: boolean }
export interface Recipient { name: string; gstin?: string; stateCode?: string; address?: string; isSez?: boolean }

/** One printed invoice line: nights at the same price (and the same tax rule) are grouped, as on a hand-written bill. */
export interface InvoiceLine {
  chargeCode: ChargeCode;
  description: string;
  /** "2 nights × ₹3,900" style detail, numbers only, so each language can print it. */
  quantity: number;
  unitPaise: Paise;
  from: LocalDate;
  to: LocalDate;
  taxablePaise: Paise;
  sac: string;
  rateBp: number;
  cgstPaise: Paise;
  sgstPaise: Paise;
  igstPaise: Paise;
  outsideGst: boolean;
  /** Discount taken off this line (already out of taxablePaise). */
  discountPaise?: Paise;
}

export interface Bill {
  lines: InvoiceLine[];
  tax: TaxResult;
  paidPaise: Paise;
  refundedPaise: Paise;
  /** grand total − paid + refunded. Positive: the guest owes. Negative: the hotel owes the guest. */
  balancePaise: Paise;
}

/**
 * The bill for a set of folio lines. Charges are grouped into invoice lines, taxed by the engine, and set
 * against payments. Used for the running balance (with pending nights) and for the final invoice.
 */
export function billFor(lines: Array<Omit<FolioLine, 'id'> & { id?: string }>, supplier: Supplier, recipient?: Recipient, rules: TaxRule[] = DEFAULT_RULES): Bill {
  const live = liveLines(lines.map((l, i) => ({ ...l, id: l.id ?? `pending-${i}` })));
  // Room nights first (so consecutive nights group even when extras fall between them), then extras, each by date.
  const charges = live.filter(l => l.kind === 'charge')
    .sort((a, b) => Number(!isRoomCharge(a.chargeCode!)) - Number(!isRoomCharge(b.chargeCode!)) || a.businessDate.localeCompare(b.businessDate));
  const groups: InvoiceLine[] = [];
  const ruleOf = (l: FolioLine) => {
    const unit = CHARGE_CODES[l.chargeCode!] === 'accommodation' ? l.unitPaise : l.amountPaise;
    return findRule(rules, CHARGE_CODES[l.chargeCode!], l.businessDate, unit, supplier.specifiedPremises);
  };
  for (const l of charges) {
    assertPaise(l.amountPaise, 'amountPaise');
    const last = groups[groups.length - 1];
    // Only room nights are grouped: consecutive nights, same price, same description, same tax rule.
    if (last && isRoomCharge(l.chargeCode!) && last.chargeCode === l.chargeCode && last.unitPaise === l.unitPaise && last.description === l.description
      && last.to === l.businessDate && ruleOf(l) === findRule(rules, CHARGE_CODES[last.chargeCode], last.from, last.unitPaise, supplier.specifiedPremises)) {
      last.quantity += 1; last.to = addDays(l.businessDate, 1); last.taxablePaise += l.amountPaise;
      continue;
    }
    groups.push({ chargeCode: l.chargeCode!, description: l.description, quantity: l.quantity, unitPaise: l.unitPaise, from: l.businessDate,
      to: addDays(l.businessDate, 1), taxablePaise: l.amountPaise, sac: '', rateBp: 0, cgstPaise: 0, sgstPaise: 0, igstPaise: 0, outsideGst: false });
  }
  applyDiscounts(groups, live.filter(l => l.kind === 'discount'));
  const tax = computeTax({
    supplier: { stateCode: supplier.stateCode, regime: supplier.regime },
    recipient: recipient && { gstin: recipient.gstin, stateCode: recipient.stateCode, isSez: recipient.isSez },
    property: { specifiedPremises: supplier.specifiedPremises },
    rules,
    // A discounted room is taxed on what the guest pays per night (the slab can drop to 5%).
    lines: groups.map(g => ({ chargeCode: g.chargeCode, taxableValuePaise: g.taxablePaise,
      unitDayValuePaise: isRoomCharge(g.chargeCode) || g.chargeCode === 'EXTRA_BED' ? Math.round(g.taxablePaise / g.quantity) : undefined, date: g.from })),
  });
  groups.forEach((g, i) => {
    const t = tax.lines[i]!;
    Object.assign(g, { sac: t.sac, rateBp: t.rateBp, cgstPaise: t.cgstPaise, sgstPaise: t.sgstPaise, igstPaise: t.igstPaise, outsideGst: t.outsideGst });
  });
  const paid = live.filter(l => l.kind === 'payment').reduce((a, l) => a + l.amountPaise, 0);
  const refunded = live.filter(l => l.kind === 'refund').reduce((a, l) => a + l.amountPaise, 0);
  return { lines: groups, tax, paidPaise: paid, refundedPaise: refunded, balancePaise: tax.totals.grandTotalPaise - paid + refunded };
}

/**
 * Discount lines come off the invoice lines they belong to: a room discount spreads over the room nights (any room
 * plan), any other over the lines with that charge code, in proportion to their value. A discount larger than what it
 * applies to is capped (the API refuses one anyway).
 */
function applyDiscounts(groups: InvoiceLine[], discounts: FolioLine[]): void {
  const family = (c: ChargeCode) => (isRoomCharge(c) ? 'ROOM' : c);
  const byFamily = new Map<string, number>();
  for (const d of discounts) byFamily.set(family(d.chargeCode!), (byFamily.get(family(d.chargeCode!)) ?? 0) - d.amountPaise);
  for (const [fam, amount] of byFamily) {
    const targets = groups.filter(g => family(g.chargeCode) === fam && g.taxablePaise > 0);
    const base = targets.reduce((a, g) => a + g.taxablePaise, 0);
    let left = Math.min(amount, base);
    targets.forEach((g, i) => {
      const share = i === targets.length - 1 ? left : Math.min(left, Math.round((amount * g.taxablePaise) / base));
      g.taxablePaise -= share; g.discountPaise = (g.discountPaise ?? 0) + share; left -= share;
    });
  }
}

// ---- ID proof --------------------------------------------------------------------------------------
export const ID_TYPES = ['aadhaar', 'passport', 'driving_licence', 'voter_id'] as const;
export type IdType = (typeof ID_TYPES)[number];

/**
 * What leaves the check-in screen: the masked number only. Aadhaar is checked (Verhoeff) in the browser and only
 * "XXXX XXXX 1234" is sent; other IDs keep their last 4 characters. A passport's full number travels separately and
 * is stored encrypted (Form C needs it).
 */
export function maskIdNumber(type: IdType, input: string): string {
  const s = input.replace(/[\s-]/g, '').toUpperCase();
  if (type === 'aadhaar') {
    if (!/^\d{12}$/.test(s)) throw new RangeError('Aadhaar must have 12 digits');
    return `XXXX XXXX ${s.slice(8)}`;
  }
  if (!/^[A-Z0-9]{5,20}$/.test(s)) throw new RangeError('ID number must have 5 to 20 letters or digits');
  return `${'X'.repeat(s.length - 4)}${s.slice(-4)}`;
}
export const MASKED_ID_RE: Record<IdType, RegExp> = {
  aadhaar: /^XXXX XXXX \d{4}$/,
  passport: /^X{1,16}[A-Z0-9]{4}$/,
  driving_licence: /^X{1,16}[A-Z0-9]{4}$/,
  voter_id: /^X{1,16}[A-Z0-9]{4}$/,
};

// ---- UPI -------------------------------------------------------------------------------------------
export const UPI_VPA_RE = /^[a-zA-Z0-9.\-_]{2,256}@[a-zA-Z]{2,64}$/;

/** A UPI payment link (NPCI deep link). Shown as a QR: any UPI app opens it with the amount filled in. */
export function upiLink(vpa: string, payee: string, amountPaise: Paise, note: string): string {
  if (!UPI_VPA_RE.test(vpa)) throw new RangeError('Not a UPI ID');
  assertPaise(amountPaise);
  if (amountPaise <= 0) throw new RangeError('UPI amount must be positive');
  const q: [string, string][] = [['pa', vpa], ['pn', payee.slice(0, 50)], ['am', (amountPaise / 100).toFixed(2)], ['cu', 'INR'], ['tn', note.slice(0, 50)]];
  return `upi://pay?${q.map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join('&')}`;
}

// ---- amount in words -------------------------------------------------------------------------------
const ONES = ['', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten', 'Eleven', 'Twelve', 'Thirteen', 'Fourteen',
  'Fifteen', 'Sixteen', 'Seventeen', 'Eighteen', 'Nineteen'];
const TENS = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];
const two = (n: number) => (n < 20 ? ONES[n]! : `${TENS[Math.floor(n / 10)]}${n % 10 ? ` ${ONES[n % 10]}` : ''}`);
const three = (n: number) => [n >= 100 ? `${ONES[Math.floor(n / 100)]} Hundred` : '', n % 100 ? two(n % 100) : ''].filter(Boolean).join(' ');

/** "Rupees Eight Thousand One Hundred Ninety only", in the Indian system (lakh, crore), as invoices print it. */
export function rupeesInWords(paise: Paise): string {
  assertPaise(paise);
  const neg = paise < 0, p = Math.abs(paise), r = Math.floor(p / 100), ps = p % 100;
  const parts: string[] = [];
  const crore = Math.floor(r / 10_000_000), lakh = Math.floor(r / 100_000) % 100, thousand = Math.floor(r / 1000) % 100, rest = r % 1000;
  if (crore) parts.push(`${crore >= 100 ? three(crore) : two(crore)} Crore`);
  if (lakh) parts.push(`${two(lakh)} Lakh`);
  if (thousand) parts.push(`${two(thousand)} Thousand`);
  if (rest) parts.push(three(rest));
  const words = `Rupees ${parts.join(' ') || 'Zero'}${ps ? ` and ${two(ps)} Paise` : ''} only`;
  return neg ? `Minus ${words}` : words;
}

// ---- the issued invoice ----------------------------------------------------------------------------
/**
 * Everything an invoice prints, frozen at checkout and stored with it. Reprints, PDFs and reports read only this,
 * so a later change of address, rate or tax rule can never alter an issued invoice.
 */
export interface InvoiceSnapshot {
  v: 1;
  docType: 'tax_invoice' | 'bill_of_supply' | 'credit_note';
  number: string;
  date: LocalDate;
  supplier: { name: string; legalName: string; address: string; gstin: string | null; phone: string; stateCode: string; stateName: string; logoUrl: string | null; regime: Regime;
    /** White label (add-on): the guest's e-mail leaves out the "Pahuna · Cynatech" line. */
    whiteLabel?: boolean };
  recipient: { name: string; gstin: string | null; address: string; stateCode: string | null; stateName: string | null };
  placeOfSupply: { code: string; name: string };
  stay: { room: string; roomType: string; guest: string; phone: string; arrival: LocalDate; departure: LocalDate; nights: number; adults: number; children: number; plan: MealPlan } | null;
  /** Restaurant bills (S5): the outlet, table and order. */
  pos?: { outlet: string; where: string; orderRef: number; covers: number; serviceChargeBp?: number;
    /** S15 delivery orders: where it goes (printed on the bill for the rider). */
    delivery?: { name: string; phone: string; address: string; landmark: string; pay: 'cash' | 'upi' | 'prepaid' } };
  /** Credit notes (S6): the invoice this one cancels. */
  against?: { number: string; date: LocalDate; reason: string };
  /** Split bill (S16): this invoice is part `part` of `of` for one stay. */
  bill?: { part: number; of: number };
  /** Group master folio (S16): the group's name and its rooms. */
  group?: { name: string; rooms: string[] };
  lines: InvoiceLine[];
  totals: TaxResult['totals'];
  notes: string[];
  payments: { kind: 'payment' | 'refund'; mode: PayMode; amountPaise: Paise; date: LocalDate }[];
  amountInWords: string;
  issuedBy: string;
}
