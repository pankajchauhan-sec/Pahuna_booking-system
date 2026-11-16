/**
 * Restaurant (S5): menu, orders, KOTs and bills. Pure rules and input schemas shared by the API and the screens.
 * Money is paise. A restaurant bill uses the same GST engine as rooms (SAC 996331, 5% without ITC; 18% in "specified
 * premises", D-45), from its own invoice series per outlet.
 */
import { z } from 'zod';
import { MONEY_LINE_MAX_PAISE, zLabel, zOptionalGstin, zOptionalMobile, zOptionalPrinterAddress, zPaise, zText } from './validation.js';
import type { LocalDate, TaxRule } from './gst.js';
import { CHARS, EscPos, type PaperWidth } from './escpos.js';
import { applyRate, divRound } from './money.js';
import { billFor, PAY_MODES, type Bill, type FolioLine, type InvoiceSnapshot, type PayMode, type Recipient, type Supplier } from './stay.js';

export const ORDER_KINDS = ['dine_in', 'takeaway', 'room_service'] as const;
export type OrderKind = (typeof ORDER_KINDS)[number];
export type OrderStatus = 'open' | 'billed' | 'settled' | 'posted_to_room' | 'cancelled' | 'merged';
export type KotStatus = 'new' | 'preparing' | 'ready' | 'served';
export type TableState = 'free' | 'running' | 'billed';

/** A quick note the captain taps instead of typing ("no onion"). Price 0 unless it adds something (extra cheese). */
export const QuickNote = z.object({ en: z.string().trim().min(1).max(30), hi: z.string().trim().max(30).default(''), pricePaise: z.number().int().min(0).max(1_000_000).default(0) });
export type QuickNote = z.infer<typeof QuickNote>;

const Name = z.string().trim().min(2, 'Enter a name').max(60);
const HiName = z.string().trim().max(60).default('');
const Price = z.number().int('Price in whole paise').min(0).max(10_000_000, 'Price looks too large');

export const StationInput = z.object({ nameEn: Name, nameHi: HiName, printerId: z.string().uuid().nullable().default(null), kotLanguage: z.enum(['en', 'hi']).default('en') });
export const CategoryInput = z.object({ nameEn: Name, nameHi: HiName, sort: z.number().int().min(0).max(999).default(0) });
export const MenuItemInput = z.object({
  categoryId: z.string().uuid('Pick a category'),
  stationId: z.string().uuid('Pick the kitchen station that makes it'),
  nameEn: Name, nameHi: HiName,
  shortCode: z.string().trim().toUpperCase().regex(/^[A-Z0-9]{0,6}$/, 'Up to 6 letters or digits').default(''),
  pricePaise: Price.min(100, 'At least ₹1'),
  veg: z.boolean(),
  notes: z.array(QuickNote).max(12).default([]),
  sort: z.number().int().min(0).max(999).default(0),
});
export type MenuItemInput = z.infer<typeof MenuItemInput>;
export const TableInput = z.object({ name: zLabel(12), area: zText(30).default(''), seats: z.number().int().min(1).max(30).default(4) });
export const PrinterInput = z.object({
  name: Name, kind: z.enum(['network', 'hub', 'browser']),
  /** Network printers: the IP address on the hotel's network (port 9100). */
  address: zOptionalPrinterAddress.default(''),
  width: z.union([z.literal(58), z.literal(80)]).default(80),
}).refine(p => p.kind !== 'network' || p.address !== '', { path: ['address'], message: 'Type the printer’s address, like 192.168.1.50' });
export const OutletSettingsInput = z.object({
  nameEn: Name, nameHi: HiName,
  /** Restaurant bills have their own series (D-31: prefix + FY + number ≤ 16 characters). */
  prefix: z.string().trim().toUpperCase().regex(/^[A-Z]{1,5}$/, '1 to 5 letters'),
  billPrinterId: z.string().uuid().nullable().default(null),
  /** Optional service charge in basis points (0 = off, the default; at most 10%, D-13). */
  serviceChargeBp: z.number().int().min(0).max(1000, 'At most 10%').default(0),
});

export const OrderLineInput = z.object({
  itemId: z.string().uuid(),
  qty: z.number().int().min(1).max(99),
  notes: z.array(z.string().trim().min(1).max(30)).max(8).default([]),
  /** Free text for the kitchen ("for the child, no chilli"). */
  text: z.string().trim().max(80).default(''),
});
export const NewOrderInput = z.object({
  outletId: z.string().uuid(),
  kind: z.enum(ORDER_KINDS),
  tableId: z.string().uuid().nullable().default(null),
  stayId: z.string().uuid().nullable().default(null),
  covers: z.number().int().min(1).max(60).default(2),
  guestName: zText(60).default(''),
  /** S14: blank, or a 10-digit mobile (a pasted +91 is fine). */
  phone: zOptionalMobile.default(''),
}).refine(o => o.kind !== 'dine_in' || !!o.tableId, { message: 'Pick a table', path: ['tableId'] })
  .refine(o => o.kind !== 'room_service' || !!o.stayId, { message: 'Pick the room', path: ['stayId'] });
export const AddLinesInput = z.object({ lines: z.array(OrderLineInput).min(1, 'Add at least one item').max(60), sendKot: z.boolean().default(true) });
/** A line already sent to the kitchen can only be cancelled with a reason (it shows on the leak report, S6). */
export const CancelLineInput = z.object({ reason: z.string().trim().min(3, 'Say why').max(80) });
/** The guests at the table, changed any time before the bill (a table opens with 2, so opening it is one tap). */
export const CoversInput = z.object({ covers: z.number().int().min(1).max(60) });
export const MoveTableInput = z.object({ tableId: z.string().uuid() });
export const MergeInput = z.object({ fromOrderId: z.string().uuid() });
export const SplitInput = z.object({ lineIds: z.array(z.string().uuid()).min(1, 'Pick the items to split off') });
export const SettleInput = z.object({
  payments: z.array(z.object({ mode: z.enum(PAY_MODES as [PayMode, ...PayMode[]]), amountPaise: zPaise(1, MONEY_LINE_MAX_PAISE) })).min(1).max(4),
  customer: z.object({ name: zText(60).default(''), gstin: zOptionalGstin.default('') }).default({}),
});
export const PostToRoomInput = z.object({ stayId: z.string().uuid('Pick the room') });
export const AvailabilityInput = z.object({ available: z.boolean() });
/** The guest asks to remove the service charge (one tap, no manager: it is their right under the CCPA guidelines). */
export const ServiceChargeInput = z.object({ on: z.boolean(), reason: z.string().trim().max(80).default('') });

// ---- service charge and the restaurant bill (D-13) ----------------------------------------------------
export const SERVICE_CHARGE_MAX_BP = 1000;
/** Service charge on the food after any discount, to the paisa. Off (0) unless the outlet turned it on. */
export const serviceChargePaise = (foodNetPaise: number, bp: number) => (bp > 0 && foodNetPaise > 0 ? applyRate(foodNetPaise, bp) : 0);
const pctText = (bp: number) => `${bp / 100}%`;
/** The bill line's words: always says "optional", so it is never presented as compulsory. */
export const serviceChargeLabel = (bp: number, lang: 'en' | 'hi' = 'en') => (lang === 'hi' ? `सर्विस चार्ज (वैकल्पिक) ${pctText(bp)}` : `Service charge (optional) @ ${pctText(bp)}`);

export interface RestaurantItem { description: string; qty: number; unitPaise: number }
export interface RestaurantBillOptions {
  /** Discount on the food (its own line, with a reason; taxed value goes down). */
  discountPaise?: number;
  /** 0 when the outlet has none or the guest asked to remove it. */
  serviceChargeBp?: number;
  /** Food to a room goes to the folio as FNB_ROOMSVC. */
  chargeCode?: 'FNB' | 'FNB_ROOMSVC';
}

/**
 * The lines a restaurant bill is made of: each item as a food charge, the discount as its own line, and the service
 * charge (on the food after discount) as its own line, never inside the prices. Same shape as folio lines, so the same
 * engine (billFor → computeTax) taxes them: the service charge at the food's rate and SAC.
 */
export function restaurantLines(items: RestaurantItem[], date: LocalDate, o: RestaurantBillOptions = {}): Omit<FolioLine, 'id'>[] {
  const code = o.chargeCode ?? 'FNB';
  const food = items.reduce((a, i) => a + i.qty * i.unitPaise, 0);
  const discount = Math.min(food, Math.max(0, o.discountPaise ?? 0));
  const sc = serviceChargePaise(food - discount, o.serviceChargeBp ?? 0);
  const base = { businessDate: date, payMode: null, reversesId: null } as const;
  return [
    ...items.map(i => ({ ...base, kind: 'charge' as const, chargeCode: code, description: i.description, quantity: i.qty, unitPaise: i.unitPaise, amountPaise: i.qty * i.unitPaise })),
    ...(discount > 0 ? [{ ...base, kind: 'discount' as const, chargeCode: code, description: 'Discount', quantity: 1, unitPaise: -discount, amountPaise: -discount }] : []),
    ...(sc > 0 ? [{ ...base, kind: 'charge' as const, chargeCode: 'SERVICE_CHARGE' as const, description: serviceChargeLabel(o.serviceChargeBp!), quantity: 1, unitPaise: sc, amountPaise: sc }] : []),
  ];
}

export function restaurantBill(items: RestaurantItem[], date: LocalDate, supplier: Supplier, o: RestaurantBillOptions & { recipient?: Recipient; rules?: TaxRule[] } = {}): Bill & { foodPaise: number; serviceChargePaise: number } {
  const lines = restaurantLines(items, date, o);
  const bill = billFor(lines, supplier, o.recipient, o.rules);
  return { ...bill, foodPaise: items.reduce((a, i) => a + i.qty * i.unitPaise, 0), serviceChargePaise: lines.find(l => l.chargeCode === 'SERVICE_CHARGE')?.amountPaise ?? 0 };
}

/**
 * The tax rule a restaurant invoice was issued under, read back from the invoice itself: a credit note against it uses the
 * same rate and SAC (an issued invoice keeps its frozen copy), even if the rules or "specified premises" changed since.
 */
export function frozenRestaurantRules(s: InvoiceSnapshot): TaxRule[] {
  const l = s.lines.find(x => x.chargeCode === 'FNB' || x.chargeCode === 'FNB_ROOMSVC' || x.chargeCode === 'SERVICE_CHARGE') ?? s.lines[0];
  if (!l) throw new RangeError('The invoice has no lines');
  return [{ category: 'restaurant', rateBp: l.outsideGst ? null : l.rateBp, sac: l.sac, effectiveFrom: '2000-01-01', legalRef: `As on invoice ${s.number}` }];
}

/**
 * A refund of some items of a settled restaurant bill (D-66): what the credit note carries. The items' share of the
 * order's discount comes off (in proportion), the service charge on them is given back at the rate the bill charged,
 * and tax is at the invoice's own rate. Positive amounts; the credit note negates them.
 */
export function refundBill(orig: InvoiceSnapshot, items: RestaurantItem[], o: { foodGrossPaise: number; discountPaise: number }): Bill & { foodPaise: number; serviceChargePaise: number } {
  const value = items.reduce((a, i) => a + i.qty * i.unitPaise, 0);
  const share = o.foodGrossPaise > 0 && o.discountPaise > 0 ? Math.min(value, divRound(o.discountPaise * value, o.foodGrossPaise)) : 0;
  return restaurantBill(items, orig.date, { stateCode: orig.supplier.stateCode, regime: orig.supplier.regime, specifiedPremises: false }, {
    discountPaise: share, serviceChargeBp: orig.pos?.serviceChargeBp ?? 0, rules: frozenRestaurantRules(orig),
    recipient: orig.recipient.gstin ? { name: orig.recipient.name, gstin: orig.recipient.gstin, stateCode: orig.recipient.stateCode ?? undefined } : undefined,
  });
}

// ---- rules -----------------------------------------------------------------------------------------
export interface PosLine { qty: number; unitPaise: number; notes: QuickNote[]; cancelled: boolean }
/** One line's value: the item price plus any priced quick notes, times the quantity. */
export const lineAmount = (l: Pick<PosLine, 'qty' | 'unitPaise' | 'notes'>) => l.qty * (l.unitPaise + l.notes.reduce((a, n) => a + n.pricePaise, 0));

/** KDS colours: a ticket older than 15 minutes is late, older than 25 is very late. */
export function kotAge(createdAtIso: string, now = Date.now()): { mins: number; level: 'ok' | 'late' | 'very_late' } {
  const mins = Math.max(0, Math.floor((now - Date.parse(createdAtIso)) / 60_000));
  return { mins, level: mins >= 25 ? 'very_late' : mins >= 15 ? 'late' : 'ok' };
}

/** Which station gets which lines: one KOT per station, in menu order. */
export function routeKots<L extends { stationId: string }>(lines: L[]): Map<string, L[]> {
  const out = new Map<string, L[]>();
  for (const l of lines) out.set(l.stationId, [...(out.get(l.stationId) ?? []), l]);
  return out;
}

/** The text slip for a KOT: big table/room, then quantity × item with notes, then who and when (IST). */
export interface KotSlip { outlet: string; station: string; number: number; where: string; captain: string; at: string; lines: { qty: number; name: string; notes: string[] }[]; reprint?: number }

export const tableLabel = (kind: OrderKind, table: string | null, room: string | null, ref: number) =>
  kind === 'dine_in' ? `T-${table}` : kind === 'room_service' ? `Room ${room}` : `Takeaway #${ref}`;

/** A restaurant's business day turns at 4 am, so a 1 am order is still "last night" (D-49). */
export function posDay(now = new Date()): LocalDate {
  return new Date(now.getTime() + 330 * 60_000 - 4 * 3_600_000).toISOString().slice(0, 10);
}

// ---- slips (plain-text ESC/POS; Hindi slips are drawn by the screen and sent as a picture) -------------------------
const money = (p: number) => (p / 100).toFixed(2);
/** IST time as HH:MM. */
const hhmm = (iso: string) => new Date(Date.parse(iso) + 330 * 60_000).toISOString().slice(11, 16);

export function kotEscPos(k: KotSlip, width: PaperWidth = 80): Uint8Array {
  const p = new EscPos(width).align('center').bold().size(2).line(k.where).size(1)
    .line(`KOT ${k.number} - ${k.station}${k.reprint ? ` (REPRINT ${k.reprint})` : ''}`).bold(false)
    .line(`${k.outlet}  ${hhmm(k.at)}  ${k.captain}`).align('left').rule();
  for (const l of k.lines) {
    p.bold().size(2).line(`${l.qty} x ${l.name}`.slice(0, Math.floor(CHARS[width] / 2))).size(1).bold(false);
    for (const n of l.notes) p.line(`   >> ${n}`);
  }
  return p.rule().feed(3).cut().bytes();
}

export function billEscPos(d: InvoiceSnapshot, width: PaperWidth = 80, opts: { drawer?: boolean } = {}): Uint8Array {
  const p = new EscPos(width).align('center').bold().line(d.supplier.name).bold(false);
  if (d.supplier.address) p.line(d.supplier.address.slice(0, CHARS[width] * 2));
  if (d.supplier.gstin) p.line(`GSTIN ${d.supplier.gstin}`);
  p.bold().line(d.docType === 'tax_invoice' ? 'TAX INVOICE' : 'BILL OF SUPPLY').bold(false).align('left')
    .pair(`Bill ${d.number}`, d.date.split('-').reverse().join('/'));
  if (d.pos) p.pair(d.pos.where, `Covers ${d.pos.covers}`);
  if (d.recipient.gstin) p.line(`To: ${d.recipient.name} (${d.recipient.gstin})`);
  p.rule();
  for (const l of d.lines) p.pair(`${l.quantity} x ${l.description}`, money(l.taxablePaise));
  p.rule().pair('Taxable value', money(d.totals.taxablePaise));
  if (d.totals.cgstPaise) p.pair(`CGST ${(d.lines[0]?.rateBp ?? 0) / 200}%`, money(d.totals.cgstPaise)).pair(`SGST ${(d.lines[0]?.rateBp ?? 0) / 200}%`, money(d.totals.sgstPaise));
  if (d.totals.igstPaise) p.pair('IGST', money(d.totals.igstPaise));
  if (d.totals.roundOffPaise) p.pair('Round off', money(d.totals.roundOffPaise));
  p.bold().size(2).pair('TOTAL', money(d.totals.grandTotalPaise), Math.floor(CHARS[width] / 2)).size(1).bold(false);
  for (const pay of d.payments) p.pair(`Paid by ${pay.mode.toUpperCase()}`, money(pay.amountPaise));
  for (const n of d.notes) p.line(n.slice(0, CHARS[width] * 3));
  p.align('center').line(`SAC ${d.lines[0]?.sac ?? '996331'} - Restaurant service`).line(`Thank you - ${d.issuedBy}`).feed(3).cut();
  if (opts.drawer) p.drawer();
  return p.bytes();
}
