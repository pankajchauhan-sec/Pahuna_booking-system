/**
 * Online orders (add-on, D-124): customers near the restaurant (offices, an IT park, the local area) order from a link
 * or a QR code. The order reaches the restaurant's screen, staff accept it (it becomes a delivery order with a KOT),
 * then out for delivery and delivered. The customer follows it on a status page, and staff send each update from the
 * restaurant's own WhatsApp in one tap (free; no automatic sending, D-121).
 */
import { z } from 'zod';
import { zMobile, zOptionalMobile, zPersonName, zText } from './validation.js';

export const ONLINE_STATUSES = ['new', 'accepted', 'rejected', 'out', 'delivered', 'cancelled'] as const;
export type OnlineStatus = (typeof ONLINE_STATUSES)[number];
export const ONLINE_PAY = ['cash', 'upi'] as const;
export type OnlinePay = (typeof ONLINE_PAY)[number];
/** Minutes staff can promise when accepting. */
export const ONLINE_ETAS = [15, 20, 30, 45, 60, 90] as const;
/** An offline PC that hasn't fetched orders for this long is treated as closed: no order is taken that nobody sees. */
export const ONLINE_PC_SILENT_MS = 3 * 60_000;
/** How often the offline PC fetches new orders while online orders are on. */
export const ONLINE_POLL_MS = 15_000;
export const ONLINE_MAX_BUILDINGS = 60;
/** A new order nobody answers is shown to the customer as "call the restaurant" after this long. */
export const ONLINE_ANSWER_MINUTES = 10;

const hhmm = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Use a time like 10:30');

/** What the owner sets (Admin → Online orders). Money in paise. */
export const OnlineSettingsInput = z.object({
  open: z.boolean(),
  outletId: z.string().uuid().nullable(),
  minPaise: z.number().int().min(0).max(1_000_000),
  deliveryPaise: z.number().int().min(0).max(100_000),
  buildings: z.array(z.string().trim().min(2, 'A building name needs 2 letters or more').max(60)).max(ONLINE_MAX_BUILDINGS),
  from: hhmm, to: hhmm,
  whatsapp: zOptionalMobile,
  note: zText(200).default(''),
}).strict();
export type OnlineSettingsInput = z.infer<typeof OnlineSettingsInput>;

/** What the customer sends from the order page. Prices are always the menu's, worked out by the server. */
export const PlaceOnlineOrderInput = z.object({
  name: zPersonName(60),
  phone: zMobile,
  company: zText(80, 2),
  building: zText(60, 2),
  floor: zText(30).default(''),
  /** 'asap', or a time today like 13:00. */
  wanted: z.union([z.literal('asap'), hhmm]),
  note: zText(160).default(''),
  pay: z.enum(ONLINE_PAY),
  items: z.array(z.object({ itemId: z.string().uuid(), qty: z.number().int().min(1).max(20) }).strict()).min(1, 'Add at least one dish').max(30),
  /** Hidden from people; bots fill it in. */
  website: z.string().max(200).optional(),
}).strict();
export type PlaceOnlineOrderInput = z.infer<typeof PlaceOnlineOrderInput>;

export const AcceptOnlineInput = z.object({ etaMin: z.number().int().refine(n => (ONLINE_ETAS as readonly number[]).includes(n), 'Pick a time') }).strict();
export const RejectOnlineInput = z.object({ reason: z.string().trim().min(3, 'Say why, for the customer').max(120) }).strict();

/** Open now? `from`/`to` are the restaurant's hours in India; a `to` before `from` runs past midnight. */
export function onlineHoursOpen(from: string, to: string, now = new Date()): boolean {
  const ist = new Date(now.getTime() + 330 * 60_000), m = ist.getUTCHours() * 60 + ist.getUTCMinutes();
  const f = toMin(from), t = toMin(to);
  if (f === t) return true; // the same time both ways: open all day
  return f < t ? m >= f && m < t : m >= f || m < t;
}
const toMin = (s: string) => Number(s.slice(0, 2)) * 60 + Number(s.slice(3, 5));

export interface OnlineItemLine { itemId: string; name: string; nameHi: string; qty: number; unitPaise: number; veg: boolean }
export interface OnlineOrderView {
  id: string; ref: number; status: OnlineStatus; name: string; phone: string; company: string; building: string; floor: string;
  wanted: string; note: string; pay: OnlinePay; items: OnlineItemLine[]; subtotalPaise: number; deliveryPaise: number; totalPaise: number;
  etaMin: number | null; reason: string | null; createdAt: string; decidedAt: string | null; outAt: string | null; deliveredAt: string | null;
  posOrderId: string | null; token: string;
}

const rupees = (p: number) => `₹${(p / 100).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;
const itemsText = (o: Pick<OnlineOrderView, 'items'>, lang: 'en' | 'hi') => o.items.map(i => `${i.qty} × ${lang === 'hi' && i.nameHi ? i.nameHi : i.name}`).join(', ');
const whereText = (o: Pick<OnlineOrderView, 'company' | 'building' | 'floor'>) => [o.company, o.building, o.floor].filter(Boolean).join(', ');

/**
 * The customer's own WhatsApp message to the restaurant, sent from the status page. It puts the order in the
 * restaurant's WhatsApp Business chat list, and the customer wrote first, so the restaurant's replies cost nothing.
 */
export function onlineOrderMessage(o: Pick<OnlineOrderView, 'ref' | 'items' | 'totalPaise' | 'company' | 'building' | 'floor' | 'wanted' | 'name' | 'pay'>, link: string): string {
  return [`Order #${o.ref}: ${itemsText(o, 'en')}`, `Total ${rupees(o.totalPaise)} (${o.pay === 'upi' ? 'UPI' : 'cash'} on delivery)`,
    `Deliver to: ${whereText(o)}`, `Time: ${o.wanted === 'asap' ? 'as soon as possible' : o.wanted}`, `Name: ${o.name}`, `Status: ${link}`].join('\n');
}

export type OnlineUpdate = 'accepted' | 'rejected' | 'out' | 'delivered';
/** One-tap updates from the restaurant's WhatsApp to the customer (the restaurant presses Send). */
export function onlineUpdateMessage(kind: OnlineUpdate, o: Pick<OnlineOrderView, 'ref' | 'etaMin' | 'reason' | 'totalPaise' | 'pay'>, shop: string, link: string | null, lang: 'en' | 'hi' = 'en'): string {
  const tail = link ? (lang === 'hi' ? `\nऑर्डर देखें: ${link}` : `\nTrack your order: ${link}`) : '';
  const pay = o.pay === 'upi' ? 'UPI' : (lang === 'hi' ? 'कैश' : 'cash');
  if (lang === 'hi') {
    if (kind === 'accepted') return `नमस्ते! ${shop}: आपका ऑर्डर #${o.ref} कन्फ़र्म हो गया। लगभग ${o.etaMin ?? 30} मिनट में पहुँचेगा। कुल ${rupees(o.totalPaise)} (${pay})।${tail}`;
    if (kind === 'rejected') return `माफ़ कीजिए, ${shop} अभी आपका ऑर्डर #${o.ref} नहीं ले सकता: ${o.reason ?? ''}।`;
    if (kind === 'out') return `${shop}: आपका ऑर्डर #${o.ref} तैयार है और डिलीवरी के लिए निकल चुका है। कृपया ${rupees(o.totalPaise)} (${pay}) तैयार रखें।${tail}`;
    return `${shop}: ऑर्डर #${o.ref} डिलीवर हो गया। धन्यवाद! फिर से ऑर्डर करें।${tail}`;
  }
  if (kind === 'accepted') return `Hello! ${shop}: your order #${o.ref} is confirmed. It will reach you in about ${o.etaMin ?? 30} minutes. Total ${rupees(o.totalPaise)} (${pay}).${tail}`;
  if (kind === 'rejected') return `Sorry, ${shop} can't take your order #${o.ref} right now: ${o.reason ?? ''}.`;
  if (kind === 'out') return `${shop}: your order #${o.ref} is ready and out for delivery. Please keep ${rupees(o.totalPaise)} (${pay}) ready.${tail}`;
  return `${shop}: order #${o.ref} delivered. Thank you, and order again any time!${tail}`;
}

/** What the offline PC sends to the cloud with each fetch: orders it now has, and what changed on them. */
export interface OnlineRelayUpdate { id: string; status: OnlineStatus; etaMin: number | null; reason: string | null; at: string }
export interface OnlineRelayRequest { v: 1; propertyId: string; fingerprint: string; nonce: string; at: string; ack: string[]; updates: OnlineRelayUpdate[] }
