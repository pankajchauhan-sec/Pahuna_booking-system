/**
 * S10, go-live essentials: counter PINs people choose themselves (D-41), the offline owner's reset code (D-77), the
 * network a PC renews from (D-36), and the rooms / menu sheets a new hotel imports in the setup wizard.
 * Pure rules shared by the API, the PC and the screens.
 */
import { z } from 'zod';
import { KEY_ALPHABET } from './licence.js';
import { MAX_ROOMS_AT_ONCE, ROOM_NO_RE } from './rooms.js';
import { isTrivialPin, MENU_PRICE_MAX_PAISE, ROOM_RATE_MAX_PAISE } from './validation.js';
import { normaliseMobile } from './contact.js';
import { parseQty, type StockUnit } from './inventory.js';
import { addDays, daysBetween, type MealPlan } from './stay.js';
import type { BookingSource } from './bookings.js';

// ---- counter PINs (D-41) ----------------------------------------------------------------------------
export const PIN_MIN = 4, PIN_MAX = 4;
/** What a PIN switch or a manager's approval accepts: exactly 4 digits (owner's review, 2026-11-23). */
export const PinInput = z.string().regex(/^\d{4}$/, 'A PIN has 4 digits');

// isTrivialPin lives in validation.ts with the other input rules (S14).
export const NewPin = z.string().regex(/^\d{4}$/, 'Use 4 digits').refine(p => !isTrivialPin(p), 'Too easy to guess. Avoid 1111, 1234, 1212 and the like.');

/** Who may reset whose PIN (D-41): the owner anyone else's; a manager the front desk's and captains'. Never your own, never the owner's. */
export function canResetPin(actor: 'owner' | 'manager' | string, target: { id: string; role: string }, actorId: string): boolean {
  if (target.id === actorId || target.role === 'owner') return false;
  if (actor === 'owner') return true;
  return actor === 'manager' && ['frontdesk', 'captain'].includes(target.role);
}

// ---- the offline owner's reset code (D-77, D-80) ------------------------------------------------------
/**
 * Ten characters from the activation-key alphabet (no 0/O, 1/I), read out on the phone in two groups: KX7Q2-M9TRD.
 * The cloud makes it; the PC checks it against the commitments in its signed licence (apps/api/src/pc-reset.ts).
 */
export const RESET_CODE_LENGTH = 10;
export const resetCodeBody = (input: string) => [...input.toUpperCase()].filter(c => KEY_ALPHABET.includes(c)).join('');
export const formatResetCode = (body: string) => `${body.slice(0, 5)}-${body.slice(5, 10)}`;
export const isResetCodeShape = (input: string) => resetCodeBody(input).length === RESET_CODE_LENGTH;
/** One-time slots per day. A third reset the same day waits for tomorrow (or Cynatech moves the PC). */
export const RESET_SLOTS_PER_DAY = 2;


// ---- networks (D-36) --------------------------------------------------------------------------------
/**
 * The public network a request came from: /24 for IPv4, /48 for IPv6. A hotel's broadband keeps one; a phone hotspot
 * adds a second. Two PCs sharing one licence show up as two networks used in turns.
 */
export function networkOf(ip: string | undefined | null): string | null {
  if (!ip) return null;
  let a = ip.trim().toLowerCase();
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(a);
  if (mapped) a = mapped[1]!;
  const v4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(a);
  if (v4) return v4.slice(1, 5).every(x => Number(x) <= 255) ? `${v4[1]}.${v4[2]}.${v4[3]}.0/24` : null;
  if (!a.includes(':')) return null;
  a = a.split('%')[0]!;
  const [head = '', tail] = a.split('::');
  const h = head ? head.split(':') : [], tl = tail !== undefined && tail ? tail.split(':') : [];
  const groups = tail === undefined ? h : [...h, ...Array(Math.max(0, 8 - h.length - tl.length)).fill('0'), ...tl];
  if (groups.length !== 8 || groups.some(g => !/^[0-9a-f]{1,4}$/.test(g))) return null;
  return `${groups.slice(0, 3).map(g => g.replace(/^0+(?=.)/, '')).join(':')}::/48`;
}

/**
 * D-36: the rule the database applies to one licence's day (renewals and syncs, oldest first). Alert when two
 * networks were used in turns at least twice each (A B A B: three switches). One switch (the broadband went down and
 * the hotspot took over), or a switch and back (A B A), is a hotel's normal day.
 */
export const REUSE_MIN_SWITCHES = 3;
export function networkSwitches(nets: readonly string[]): number {
  let n = 0;
  for (let i = 1; i < nets.length; i++) if (nets[i] !== nets[i - 1]) n++;
  return n;
}
export const looksReused = (nets: readonly string[]) => new Set(nets).size >= 2 && networkSwitches(nets) >= REUSE_MIN_SWITCHES;

// ---- setup wizard: steps and sheets ---------------------------------------------------------------------
export const SETUP_STEPS = ['types', 'rooms', 'restaurant', 'menu', 'printers', 'staff'] as const;
export type SetupStep = (typeof SETUP_STEPS)[number];
export const SETUP_STEP_MODULE: Record<SetupStep, 'rooms' | 'rest' | null> = { types: 'rooms', rooms: 'rooms', restaurant: 'rest', menu: 'rest', printers: 'rest', staff: null };
export const SetupProgressInput = z.object({ step: z.enum(SETUP_STEPS), state: z.enum(['done', 'skipped', 'open']) }).strict();

export type ImportKind = 'rooms' | 'menu' | 'stock' | 'guests' | 'bookings' | 'bills';
export interface ImportColumn { key: string; en: string; hi: string; required: boolean; example: string[]; aliases?: string[] }
/**
 * The template's columns, in order. Hindi headings are accepted too (the Hindi template uses them), and so are the
 * headings other software writes in its exports (`aliases`), so a hotel moving to Pahuna can bring its file as it is:
 * a restaurant POS's menu export, a hotel program's room list, guest list, reservations and bill register (D-100).
 */
const MOBILE_ALIASES = ['mobile no', 'mobile number', 'phone', 'phone no', 'phone number', 'contact', 'contact no', 'cell'];
export const IMPORT_COLUMNS: Record<ImportKind, ImportColumn[]> = {
  rooms: [
    { key: 'number', en: 'Room number', hi: 'कमरा नंबर', required: true, example: ['101', '102', '201'], aliases: ['room no', 'room', 'room name', 'room code', 'unit', 'room #'] },
    { key: 'floor', en: 'Floor', hi: 'मंज़िल', required: false, example: ['1', '1', '2'], aliases: ['floor no', 'floor name', 'block', 'wing'] },
    { key: 'type', en: 'Room type', hi: 'कमरे का प्रकार', required: true, example: ['Deluxe', 'Deluxe', 'Suite'], aliases: ['roomtype', 'room type name', 'category', 'room category', 'type'] },
    { key: 'typeHi', en: 'Room type in Hindi', hi: 'प्रकार (हिंदी)', required: false, example: ['डीलक्स', 'डीलक्स', 'सुइट'] },
    { key: 'maxGuests', en: 'Max guests', hi: 'अधिकतम मेहमान', required: false, example: ['2', '2', '4'], aliases: ['max adult', 'max adults', 'max occupancy', 'occupancy', 'max pax', 'capacity'] },
    { key: 'ep', en: 'Room only rate (EP)', hi: 'सिर्फ़ कमरा (EP)', required: false, example: ['2500', '', '4500'], aliases: ['ep', 'ep rate', 'rack rate', 'base rate', 'room rate', 'rate', 'tariff', 'room only'] },
    { key: 'cp', en: 'With breakfast rate (CP)', hi: 'नाश्ते के साथ (CP)', required: false, example: ['2900', '', '5200'], aliases: ['cp', 'cp rate', 'with breakfast', 'bed and breakfast'] },
    { key: 'map', en: 'Breakfast and dinner rate (MAP)', hi: 'नाश्ता व रात का खाना (MAP)', required: false, example: ['3600', '', ''], aliases: ['map', 'map rate', 'half board'] },
  ],
  menu: [
    { key: 'category', en: 'Category', hi: 'श्रेणी', required: true, example: ['Starters', 'Starters', 'Main course'], aliases: ['category name', 'item category', 'menu category', 'group', 'group name', 'menu group', 'sub category', 'section'] },
    { key: 'name', en: 'Item name', hi: 'आइटम का नाम', required: true, example: ['Paneer Tikka', 'Chicken Tikka', 'Dal Makhani'], aliases: ['item', 'name', 'dish', 'dish name', 'menu item', 'product', 'product name', 'item description'] },
    { key: 'nameHi', en: 'Item name in Hindi', hi: 'नाम (हिंदी)', required: false, example: ['पनीर टिक्का', 'चिकन टिक्का', 'दाल मखनी'] },
    { key: 'price', en: 'Price', hi: 'दाम', required: true, example: ['280', '340', '240'], aliases: ['item price', 'rate', 'base price', 'selling price', 'sale price', 'dine in price', 'dinein price', 'mrp', 'amount'] },
    { key: 'veg', en: 'Veg (yes/no)', hi: 'शाकाहारी (हाँ/नहीं)', required: true, example: ['yes', 'no', 'yes'], aliases: ['veg', 'item type', 'food type', 'dietary', 'veg non veg', 'veg/non veg', 'veg/nonveg', 'is veg', 'diet', 'item attribute', 'attribute'] },
    { key: 'station', en: 'Kitchen station', hi: 'किचन स्टेशन', required: false, example: ['Tandoor', 'Tandoor', 'Main kitchen'], aliases: ['kitchen', 'kot station', 'kitchen department', 'department', 'kot printer', 'station'] },
    { key: 'shortCode', en: 'Short code', hi: 'छोटा कोड', required: false, example: ['PT', 'CT', 'DM'], aliases: ['item short code', 'shortcode', 'short name'] },
  ],
  stock: [
    { key: 'name', en: 'Item name', hi: 'सामान का नाम', required: true, example: ['Paneer', 'Butter', 'Gas cylinder'], aliases: ['item', 'name', 'raw material', 'material', 'ingredient', 'product', 'stock item'] },
    { key: 'nameHi', en: 'Item name in Hindi', hi: 'नाम (हिंदी)', required: false, example: ['पनीर', 'मक्खन', 'गैस सिलेंडर'] },
    { key: 'unit', en: 'Unit', hi: 'यूनिट', required: true, example: ['kg', 'kg', 'pcs'], aliases: ['uom', 'unit of measure', 'measure', 'units'] },
    { key: 'qty', en: 'In stock now', hi: 'अभी कितना है', required: false, example: ['4', '1.5', '2'], aliases: ['quantity', 'qty', 'stock', 'closing stock', 'current stock', 'opening stock', 'balance', 'available'] },
    { key: 'low', en: 'Running low at', hi: 'कम कब माना जाए', required: false, example: ['2', '1', '1'], aliases: ['reorder level', 'min stock', 'minimum stock', 'reorder qty', 'par level', 'low stock'] },
    { key: 'cost', en: 'Price per unit', hi: 'प्रति यूनिट दाम', required: false, example: ['320', '520', '900'], aliases: ['rate', 'unit price', 'cost', 'unit cost', 'purchase price', 'avg cost', 'average cost'] },
  ],
  guests: [
    { key: 'name', en: 'Guest name', hi: 'मेहमान का नाम', required: true, example: ['Anil Sharma', 'Priya Negi', 'Rahul Verma'], aliases: ['name', 'guest', 'full name', 'customer', 'customer name', 'first name'] },
    { key: 'mobile', en: 'Mobile', hi: 'मोबाइल', required: false, example: ['9837012345', '9412098765', ''], aliases: MOBILE_ALIASES },
    { key: 'email', en: 'Email', hi: 'ईमेल', required: false, example: ['anil@example.com', '', 'rahul@example.com'], aliases: ['email id', 'email address', 'e-mail', 'mail'] },
    { key: 'city', en: 'City', hi: 'शहर', required: false, example: ['Delhi', 'Dehradun', 'Lucknow'], aliases: ['town', 'city name', 'place', 'location', 'address city'] },
  ],
  bookings: [
    { key: 'guest', en: 'Guest name', hi: 'मेहमान का नाम', required: true, example: ['Anil Sharma', 'Priya Negi', 'Rahul Verma'], aliases: ['name', 'guest', 'customer', 'customer name', 'booker name', 'booked by', 'full name'] },
    { key: 'mobile', en: 'Mobile', hi: 'मोबाइल', required: false, example: ['9837012345', '9412098765', ''], aliases: MOBILE_ALIASES },
    { key: 'arrival', en: 'Arrival date', hi: 'आने की तारीख़', required: true, example: ['15/12/2026', '24/12/2026', '31/12/2026'], aliases: ['arrival', 'check in', 'checkin', 'check in date', 'checkin date', 'from', 'from date', 'date of arrival'] },
    { key: 'departure', en: 'Departure date', hi: 'जाने की तारीख़', required: false, example: ['17/12/2026', '', '02/01/2027'], aliases: ['departure', 'check out', 'checkout', 'check out date', 'checkout date', 'to', 'to date', 'date of departure'] },
    { key: 'nights', en: 'Nights', hi: 'रातें', required: false, example: ['', '3', ''], aliases: ['no of nights', 'night', 'room nights', 'los', 'length of stay'] },
    { key: 'type', en: 'Room type', hi: 'कमरे का प्रकार', required: true, example: ['Deluxe', 'Deluxe', 'Suite'], aliases: ['roomtype', 'room type name', 'category', 'room category', 'type'] },
    { key: 'room', en: 'Room number', hi: 'कमरा नंबर', required: false, example: ['101', '', ''], aliases: ['room no', 'room', 'room #', 'unit'] },
    { key: 'plan', en: 'Meal plan (EP/CP/MAP)', hi: 'भोजन प्लान (EP/CP/MAP)', required: false, example: ['EP', 'CP', 'MAP'], aliases: ['plan', 'meal plan', 'rate plan', 'board', 'meal'] },
    { key: 'adults', en: 'Adults', hi: 'बड़े', required: false, example: ['2', '2', '3'], aliases: ['adult', 'pax', 'no of adults', 'no of guests', 'guests'] },
    { key: 'rate', en: 'Rate per night', hi: 'प्रति रात किराया', required: false, example: ['2500', '', '5000'], aliases: ['room rate', 'rate', 'tariff', 'per night', 'avg rate', 'average rate', 'night rate'] },
    { key: 'advance', en: 'Advance paid', hi: 'एडवांस मिला', required: false, example: ['1000', '0', '5000'], aliases: ['advance', 'deposit', 'paid', 'amount paid', 'advance amount', 'advance received'] },
    { key: 'source', en: 'Source', hi: 'कहाँ से', required: false, example: ['Phone', 'Website', 'OTA'], aliases: ['booking source', 'business source', 'channel', 'booked through', 'segment'] },
    { key: 'ref', en: 'Old booking number', hi: 'पुराना बुकिंग नंबर', required: false, example: ['R-1043', 'R-1044', 'R-1045'], aliases: ['booking no', 'booking id', 'booking number', 'reservation no', 'reservation number', 'reservation id', 'res no', 'confirmation no', 'voucher no', 'folio no'] },
    { key: 'note', en: 'Note', hi: 'नोट', required: false, example: ['Late arrival', '', 'Anniversary'], aliases: ['remarks', 'remark', 'special request', 'comments', 'comment', 'notes'] },
  ],
  bills: [
    { key: 'number', en: 'Bill number', hi: 'बिल नंबर', required: true, example: ['INV-2041', 'INV-2042', 'R-881'], aliases: ['bill no', 'bill #', 'invoice no', 'invoice number', 'invoice #', 'invoice id', 'bill id', 'receipt no', 'voucher no', 'order no', 'order id'] },
    { key: 'date', en: 'Bill date', hi: 'बिल की तारीख़', required: true, example: ['02/11/2026', '02/11/2026', '03/11/2026'], aliases: ['date', 'invoice date', 'created on', 'order date', 'created date'] },
    { key: 'area', en: 'Area', hi: 'विभाग', required: false, example: ['Rooms', 'Restaurant', 'Restaurant'], aliases: ['outlet', 'outlet name', 'department', 'revenue centre', 'revenue center', 'section'] },
    { key: 'customer', en: 'Customer', hi: 'ग्राहक', required: false, example: ['Anil Sharma', '', 'Priya Negi'], aliases: ['customer name', 'guest name', 'guest', 'name', 'party', 'party name', 'bill to'] },
    { key: 'mobile', en: 'Mobile', hi: 'मोबाइल', required: false, example: ['9837012345', '', ''], aliases: MOBILE_ALIASES },
    { key: 'gstin', en: 'GSTIN', hi: 'GSTIN', required: false, example: ['', '', '05ABCDE1234F1Z5'], aliases: ['gst no', 'gst number', 'customer gstin', 'gstin no', 'party gstin'] },
    { key: 'taxable', en: 'Amount before tax', hi: 'टैक्स से पहले', required: false, example: ['5000', '840', '2380'], aliases: ['sub total', 'subtotal', 'taxable', 'taxable amount', 'taxable value', 'net amount'] },
    { key: 'tax', en: 'Tax', hi: 'टैक्स', required: false, example: ['250', '42', '119'], aliases: ['total tax', 'gst', 'gst amount', 'tax amount', 'taxes'] },
    { key: 'total', en: 'Bill total', hi: 'बिल की कुल रकम', required: true, example: ['5250', '882', '2499'], aliases: ['total', 'grand total', 'bill amount', 'invoice amount', 'invoice value', 'net payable', 'final total', 'total amount', 'amount', 'bill value'] },
    { key: 'paidBy', en: 'Paid by', hi: 'भुगतान', required: false, example: ['UPI', 'Cash', 'Card'], aliases: ['payment type', 'payment mode', 'mode', 'payment', 'settlement', 'pay mode', 'mode of payment'] },
    { key: 'note', en: 'Note', hi: 'नोट', required: false, example: ['2 nights, room 101', 'Table 4', ''], aliases: ['remarks', 'remark', 'items', 'narration', 'comment', 'comments'] },
  ],
};
export const IMPORT_MAX_ROWS = 1000;
/** Old bills come by the year: up to 5,000 lines in one file (the most a sheet is read to). */
export const IMPORT_MAX_BILLS = 5000;

export interface RowError { line: number; column?: string; message: string }
export interface RoomImportRow { line: number; number: string; floor: string; type: string; typeHi: string; maxGuests: number | null; rates: { EP: number | null; CP: number | null; MAP: number | null } }
export interface MenuImportRow { line: number; category: string; name: string; nameHi: string; pricePaise: number; veg: boolean; station: string; shortCode: string }
export interface StockImportRow { line: number; name: string; nameHi: string; unit: StockUnit; qtyMilli: number; lowAtMilli: number; costPaise: number | null }
export interface GuestImportRow { line: number; name: string; mobile: string | null; email: string | null; city: string }
export interface BookingImportRow {
  line: number; guest: string; mobile: string | null; arrival: string; departure: string; nights: number; type: string; room: string; plan: MealPlan; adults: number;
  ratePaise: number | null; advancePaise: number; source: Exclude<BookingSource, 'walk_in'>; sourceText: string; ref: string; note: string;
}
export interface BillImportRow {
  line: number; number: string; date: string; area: string; customer: string; mobile: string | null; gstin: string;
  taxablePaise: number | null; taxPaise: number | null; totalPaise: number; paidBy: string; note: string;
}
/** `skipped`: lines that are left out on purpose (a guest already in Pahuna), not errors. */
export interface ImportResult<R> { rows: R[]; errors: RowError[]; skipped?: RowError[] }

const norm = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');
/** Which column each heading is: its English or Hindi name, or a heading other software uses (ignoring case, spaces and punctuation). */
function mapHeader(kind: ImportKind, header: string[]): { map: Record<string, number>; errors: RowError[] } {
  const cols = IMPORT_COLUMNS[kind], map: Record<string, number> = {};
  // Our own names first, then other software's: "Item name" wins over a second column called "Name".
  for (const pass of ['own', 'alias'] as const) header.forEach((h, i) => {
    const n = norm(h ?? '');
    if (!n || Object.values(map).includes(i)) return;
    const c = cols.find(c => map[c.key] === undefined && (pass === 'own' ? norm(c.en) === n || norm(c.hi) === n || norm(c.key) === n : (c.aliases ?? []).some(a => norm(a) === n)));
    if (c) map[c.key] = i;
  });
  const errors = cols.filter(c => c.required && map[c.key] === undefined)
    .map(c => ({ line: 1, column: c.en, message: `The column "${c.en}" is missing. Start from the template, or rename that column in your file to "${c.en}".` }));
  return { map, errors };
}

/** "₹2,500", "2500", "2500.50" → paise. Blank → null. Anything else → NaN. */
export function rupeesToPaise(v: string): number | null {
  const s = v.replace(/[₹,\s]|rs\.?|inr/gi, '');
  if (!s) return null;
  if (!/^\d+(\.\d{1,2})?$/.test(s)) return NaN;
  return Math.round(Number(s) * 100);
}
const YES = ['yes', 'y', 'veg', 'true', '1', 'हाँ', 'हां', 'शाकाहारी', 'vegetarian', 'vegan', 'jain', 'pureveg', 'green'],
  NO = ['no', 'n', 'nonveg', 'non-veg', 'false', '0', 'नहीं', 'मांसाहारी', 'nonvegetarian', 'egg', 'containsegg', 'eggetarian', 'red', 'brown'];

function body(kind: ImportKind, table: string[][]): { header: { map: Record<string, number>; errors: RowError[] }; lines: { line: number; get: (k: string) => string }[] } | { errors: RowError[] } {
  const rows = table.map(r => r.map(c => String(c ?? '').trim()));
  while (rows.length && rows.at(-1)!.every(c => !c)) rows.pop();
  if (!rows.length) return { errors: [{ line: 1, message: 'The file is empty. Fill in the template and try again.' }] };
  // Other software's exports often start with a title or the hotel's name: the headings are the first row (of the first
  // ten) that has every required column.
  let at = 0, header = mapHeader(kind, rows[0]!);
  for (let i = 1; header.errors.length && i < Math.min(10, rows.length); i++) { const h = mapHeader(kind, rows[i]!); if (!h.errors.length) { header = h; at = i; } }
  if (header.errors.length) return { errors: header.errors };
  const lines = rows.slice(at + 1).map((r, i) => ({ line: at + i + 2, r })).filter(x => x.r.some(c => c))
    .map(x => ({ line: x.line, get: (k: string) => (header.map[k] === undefined ? '' : x.r[header.map[k]!] ?? '') }));
  if (!lines.length) return { errors: [{ line: at + 2, message: 'There are no rows under the headings. Add one line per ' + ({ rooms: 'room.', menu: 'dish.', stock: 'item.', guests: 'guest.', bookings: 'booking.', bills: 'bill.' } as const)[kind] }] };
  const max = kind === 'bills' ? IMPORT_MAX_BILLS : IMPORT_MAX_ROWS;
  if (lines.length > max) return { errors: [{ line: max + 2, message: `At most ${max} rows in one file. Split it in two.` }] };
  return { header, lines };
}

/**
 * The rooms sheet: one line per room. A room type's prices go on (at least) its first line; later lines of the same
 * type may leave them blank but can't contradict them. `existing` is what the hotel already has.
 */
export function checkRoomSheet(table: string[][], existing: { types: { nameEn: string }[]; rooms: string[] }): ImportResult<RoomImportRow> {
  const b = body('rooms', table);
  if ('errors' in b) return { rows: [], errors: b.errors };
  const errors: RowError[] = [], rows: RoomImportRow[] = [], seen = new Map<string, number>();
  const typeRates = new Map<string, { line: number; rates: RoomImportRow['rates'] }>();
  const known = new Set(existing.types.map(t => t.nameEn.toLowerCase())), taken = new Set(existing.rooms.map(r => r.toUpperCase()));
  for (const { line, get } of b.lines) {
    const err = (column: string, message: string) => errors.push({ line, column, message });
    const number = get('number').toUpperCase().replace(/\s+/g, ''), type = get('type').replace(/\s+/g, ' ');
    if (!number) err('Room number', 'The room number is empty.');
    else if (!ROOM_NO_RE.test(number)) err('Room number', `"${get('number')}" is not a room number. Use numbers like 101 or G1.`);
    else if (seen.has(number)) err('Room number', `Room ${number} is also on line ${seen.get(number)}.`);
    else if (taken.has(number)) err('Room number', `Room ${number} is already set up in Pahuna.`);
    if (number) seen.set(number, seen.get(number) ?? line);
    if (type.length < 2) err('Room type', 'Write the room type, like Deluxe.');
    else if (type.length > 40) err('Room type', 'The room type name is too long (40 letters at most).');
    const floor = get('floor');
    if (floor.length > 12) err('Floor', 'The floor is too long (12 characters at most).');
    const mg = get('maxGuests'), maxGuests = mg ? Number(mg) : null;
    if (mg && (!Number.isInteger(maxGuests) || maxGuests! < 1 || maxGuests! > 12)) err('Max guests', `"${mg}" guests: use a whole number from 1 to 12.`);
    const rates = { EP: rupeesToPaise(get('ep')), CP: rupeesToPaise(get('cp')), MAP: rupeesToPaise(get('map')) };
    for (const [p, label] of [['EP', 'Room only rate (EP)'], ['CP', 'With breakfast rate (CP)'], ['MAP', 'Breakfast and dinner rate (MAP)']] as const) {
      const v = rates[p];
      if (v !== null && (Number.isNaN(v) || v < 100 || v > ROOM_RATE_MAX_PAISE)) err(label, `"${get(p.toLowerCase())}" is not a price. Write rupees only, like 2500.`);
    }
    const key = type.toLowerCase(), any = rates.EP !== null || rates.CP !== null || rates.MAP !== null;
    if (type.length >= 2) {
      const first = typeRates.get(key);
      if (any) {
        if (rates.EP === null) err('Room only rate (EP)', `Give the room-only (EP) price for ${type}; the other two are optional.`);
        else if (first && (first.rates.EP !== rates.EP || first.rates.CP !== rates.CP || first.rates.MAP !== rates.MAP))
          err('Room type', `${type} has different prices on line ${first.line}. One room type has one set of prices.`);
        else if (!first) typeRates.set(key, { line, rates });
      } else if (!first && !known.has(key) && ![...b.lines].some(l => l.line > line && l.get('type').replace(/\s+/g, ' ').toLowerCase() === key && l.get('ep')))
        err('Room only rate (EP)', `${type} is a new room type: give its room-only (EP) price on this line.`);
    }
    rows.push({ line, number, floor, type, typeHi: get('typeHi').slice(0, 40), maxGuests, rates });
  }
  if (rows.length > MAX_ROOMS_AT_ONCE * 5) errors.push({ line: rows.at(-1)!.line, message: `At most ${MAX_ROOMS_AT_ONCE * 5} rooms in one file.` });
  return { rows, errors };
}

/** The menu sheet: one line per dish. Categories and kitchen stations that don't exist yet are created. */
export function checkMenuSheet(table: string[][], existing: { items: { category: string; name: string }[] }): ImportResult<MenuImportRow> {
  const b = body('menu', table);
  if ('errors' in b) return { rows: [], errors: b.errors };
  const errors: RowError[] = [], rows: MenuImportRow[] = [], seen = new Map<string, number>(), skipped: RowError[] = [];
  const taken = new Set(existing.items.map(i => `${i.category}|${i.name}`.toLowerCase()));
  for (const { line, get } of b.lines) {
    const err = (column: string, message: string) => errors.push({ line, column, message });
    const category = get('category').replace(/\s+/g, ' '), name = get('name').replace(/\s+/g, ' ');
    if (category.length < 2) err('Category', 'Write the category, like Starters.');
    else if (category.length > 60) err('Category', 'The category name is too long (60 letters at most).');
    if (name.length < 2) err('Item name', 'Write the name of the dish.');
    else if (name.length > 60) err('Item name', 'The dish name is too long (60 letters at most).');
    const key = `${category}|${name}`.toLowerCase();
    if (name.length >= 2 && seen.has(key)) err('Item name', `${name} is also on line ${seen.get(key)} in ${category}.`);
    else if (name.length >= 2 && taken.has(key)) err('Item name', `${name} is already on the menu in ${category}.`);
    seen.set(key, seen.get(key) ?? line);
    const price = rupeesToPaise(get('price'));
    if (price === null) err('Price', 'The price is empty.');
    else if (Number.isNaN(price) || price < 100 || price > MENU_PRICE_MAX_PAISE) err('Price', `"${get('price')}" is not a price. Write rupees only, like 280.`);
    const v = get('veg').toLowerCase().replace(/[\s_]+/g, '');
    const veg = YES.includes(v) ? true : NO.includes(v) ? false : null;
    if (veg === null) err('Veg (yes/no)', v ? `"${get('veg')}": write yes for veg or no for non-veg.` : 'Say yes for veg or no for non-veg.');
    let shortCode = get('shortCode').toUpperCase();
    if (!/^[A-Z0-9]{0,6}$/.test(shortCode)) {
      // Another program's codes (often longer, with dashes): left out, so they don't stop the import.
      skipped.push({ line, column: 'Short code', message: `"${get('shortCode')}" left out: a short code is up to 6 letters or digits.` });
      shortCode = '';
    }
    const station = get('station').replace(/\s+/g, ' ');
    if (station.length > 60) err('Kitchen station', 'The station name is too long.');
    rows.push({ line, category, name, nameHi: get('nameHi').slice(0, 60), pricePaise: price && !Number.isNaN(price) ? price : 0, veg: veg ?? true, station, shortCode });
  }
  return { rows, errors, skipped };
}

const UNIT_WORDS: Record<string, StockUnit> = {
  kg: 'kg', kgs: 'kg', kilo: 'kg', kilos: 'kg', kilogram: 'kg', kilograms: 'kg', किलो: 'kg',
  g: 'g', gm: 'g', gms: 'g', gram: 'g', grams: 'g', gr: 'g', ग्राम: 'g',
  l: 'l', lt: 'l', ltr: 'l', ltrs: 'l', litre: 'l', litres: 'l', liter: 'l', liters: 'l', लीटर: 'l',
  ml: 'ml', mls: 'ml', millilitre: 'ml', milliliter: 'ml',
  pcs: 'pcs', pc: 'pcs', piece: 'pcs', pieces: 'pcs', nos: 'pcs', no: 'pcs', number: 'pcs', unit: 'pcs', units: 'pcs', each: 'pcs', नग: 'pcs',
  pkt: 'pkt', pkts: 'pkt', packet: 'pkt', packets: 'pkt', pack: 'pkt', box: 'pkt', पैकेट: 'pkt',
  dozen: 'dozen', doz: 'dozen', dz: 'dozen', दर्जन: 'dozen',
};
/** The stock sheet: one line per item, with what is on the shelf now (the opening stock) and its price. */
export function checkStockSheet(table: string[][], existing: { names: string[] }): ImportResult<StockImportRow> {
  const b = body('stock', table);
  if ('errors' in b) return { rows: [], errors: b.errors };
  const errors: RowError[] = [], rows: StockImportRow[] = [], seen = new Map<string, number>();
  const taken = new Set(existing.names.map(n => n.toLowerCase()));
  for (const { line, get } of b.lines) {
    const err = (column: string, message: string) => errors.push({ line, column, message });
    const name = get('name').replace(/\s+/g, ' '), k = name.toLowerCase();
    if (name.length < 2) err('Item name', 'Write the name of the item.');
    else if (name.length > 60) err('Item name', 'The name is too long (60 letters at most).');
    else if (seen.has(k)) err('Item name', `${name} is also on line ${seen.get(k)}.`);
    else if (taken.has(k)) err('Item name', `${name} is already in Pahuna's stock.`);
    seen.set(k, seen.get(k) ?? line);
    const unit = UNIT_WORDS[get('unit').toLowerCase().replace(/[\s.]+/g, '')];
    if (!unit) err('Unit', get('unit') ? `"${get('unit')}": use kg, g, litre, ml, pcs, packet or dozen.` : 'Write the unit, like kg or pcs.');
    const qtyText = get('qty').replace(/,/g, ''), lowText = get('low').replace(/,/g, '');
    const qty = qtyText ? parseQty(qtyText) : 0, low = lowText ? parseQty(lowText) : 0;
    if (qty === null) err('In stock now', `"${get('qty')}" is not a quantity. Write a number like 4 or 1.5.`);
    if (low === null) err('Running low at', `"${get('low')}" is not a quantity. Write a number like 2.`);
    const cost = rupeesToPaise(get('cost'));
    if (cost !== null && (Number.isNaN(cost) || cost > 100_000_000)) err('Price per unit', `"${get('cost')}" is not a price. Write rupees only, like 320.`);
    rows.push({ line, name, nameHi: get('nameHi').slice(0, 60), unit: unit ?? 'kg', qtyMilli: qty ?? 0, lowAtMilli: low ?? 0, costPaise: cost !== null && !Number.isNaN(cost) ? cost : null });
  }
  return { rows, errors };
}

/**
 * The guest list (hotel software's guest export): name, and mobile, email and town if known. Only these: no ID
 * numbers, no addresses, no marketing consent (none was given to Pahuna). A guest whose mobile is already in Pahuna,
 * or appears twice in the file, is left out rather than stopping the import.
 */
export function checkGuestSheet(table: string[][], existing: { mobiles: string[] }): ImportResult<GuestImportRow> {
  const b = body('guests', table);
  if ('errors' in b) return { rows: [], errors: b.errors };
  const errors: RowError[] = [], rows: GuestImportRow[] = [], skipped: RowError[] = [], seen = new Map<string, number>();
  const taken = new Set(existing.mobiles);
  for (const { line, get } of b.lines) {
    const err = (column: string, message: string) => errors.push({ line, column, message });
    const name = get('name').replace(/\s+/g, ' ');
    if (name.length < 2) { err('Guest name', 'Write the guest’s name.'); continue; }
    if (name.length > 80) { err('Guest name', 'The name is too long (80 letters at most).'); continue; }
    const rawMobile = get('mobile'), mobile = rawMobile ? normaliseMobile(rawMobile) : null;
    const rawEmail = get('email').toLowerCase(), email = rawEmail && /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(rawEmail) && rawEmail.length <= 120 ? rawEmail : null;
    if (mobile && taken.has(mobile)) { skipped.push({ line, column: 'Mobile', message: `${name}: ${mobile} is already a guest in Pahuna.` }); continue; }
    if (mobile && seen.has(mobile)) { skipped.push({ line, column: 'Mobile', message: `${name}: the same mobile as line ${seen.get(mobile)}.` }); continue; }
    if (rawMobile && !mobile) skipped.push({ line, column: 'Mobile', message: `"${rawMobile}" left out: not an Indian mobile number. The guest is imported without it.` });
    if (rawEmail && !email) skipped.push({ line, column: 'Email', message: `"${get('email')}" left out: not an email address.` });
    if (mobile) seen.set(mobile, line);
    rows.push({ line, name, mobile, email, city: get('city').replace(/\s+/g, ' ').slice(0, 60) });
  }
  if (rows.length > IMPORT_MAX_ROWS) errors.push({ line: rows.at(-1)!.line, message: `At most ${IMPORT_MAX_ROWS} guests in one file. Split it.` });
  return { rows, errors, skipped };
}

// ---- moving from another program: reservations and old bills (D-100) ---------------------------------------
const MONTHS: Record<string, number> = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, sept: 9, oct: 10, nov: 11, dec: 12 };
const ymd = (y: number, m: number, d: number): string | null => {
  if (y < 100) y += 2000;
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (y < 2000 || y > 2100 || dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) return null;
  return dt.toISOString().slice(0, 10);
};
/**
 * A date as other programs write it: Excel's own date (a day number), 2026-12-15, 15/12/2026, 15-12-26, 15.12.2026,
 * 15-Dec-2026, 15 Dec 2026, Dec 15, 2026, with or without a time after it. Day before month, as Indian software
 * writes it. '' when blank, null when it isn't a date.
 */
export function sheetDate(v: string): string | null | '' {
  const s = v.trim();
  if (!s) return '';
  if (/^\d{5}(\.\d+)?$/.test(s)) { // Excel counts days from 30 Dec 1899
    const n = Math.floor(Number(s));
    return n > 36500 && n < 73000 ? new Date(Date.UTC(1899, 11, 30) + n * 86_400_000).toISOString().slice(0, 10) : null;
  }
  const d = s.replace(/[T\s]+\d{1,2}:\d{2}(:\d{2})?(\.\d+)?\s*(am|pm)?(Z|[+-]\d{2}:?\d{2})?$/i, '').trim();
  let m = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/.exec(d);
  if (m) return ymd(+m[1]!, +m[2]!, +m[3]!);
  m = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2}|\d{4})$/.exec(d);
  if (m) return ymd(+m[3]!, +m[2]!, +m[1]!);
  m = /^(\d{1,2})[-\s/]*([a-z]{3,9})[-\s/,]*(\d{2}|\d{4})$/i.exec(d);
  if (m) { const mo = MONTHS[m[2]!.toLowerCase().slice(0, m[2]!.toLowerCase().startsWith('sept') ? 4 : 3)]; return mo ? ymd(+m[3]!, mo, +m[1]!) : null; }
  m = /^([a-z]{3,9})[-\s/]*(\d{1,2})(st|nd|rd|th)?[,\s]+(\d{4})$/i.exec(d);
  if (m) { const mo = MONTHS[m[1]!.toLowerCase().slice(0, 3)]; return mo ? ymd(+m[4]!, mo, +m[2]!) : null; }
  return null;
}
const showDate = (d: string) => `${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(0, 4)}`;

/** Rupees that may be negative (a refund or credit note in a bill register): "-250", "(250)", "₹-1,250.50". */
export function signedRupeesToPaise(v: string): number | null {
  const t = v.trim(), neg = /^\(.*\)$/.test(t) || /^-|^₹\s*-|-$/.test(t.replace(/\s/g, ''));
  const p = rupeesToPaise(t.replace(/[()-]/g, ''));
  return p === null || Number.isNaN(p) ? p : neg ? -p : p;
}

const PLAN_WORDS: Record<string, MealPlan> = {
  ep: 'EP', roomonly: 'EP', ro: 'EP', europeanplan: 'EP', 'सिर्फ़कमरा': 'EP',
  cp: 'CP', bb: 'CP', bedandbreakfast: 'CP', withbreakfast: 'CP', breakfast: 'CP', continentalplan: 'CP', 'नाश्ता': 'CP',
  map: 'MAP', hb: 'MAP', halfboard: 'MAP', modifiedamericanplan: 'MAP', breakfastanddinner: 'MAP',
};
const SOURCE_WORDS: Record<string, Exclude<BookingSource, 'walk_in' | 'ota'>> = {
  phone: 'phone', call: 'phone', telephone: 'phone', direct: 'phone', walkin: 'phone', walk: 'phone', frontdesk: 'phone', desk: 'phone', reference: 'phone', fit: 'phone', email: 'phone', whatsapp: 'phone',
  website: 'website', web: 'website', online: 'website', bookingengine: 'website', ownwebsite: 'website', internet: 'website',
  corporate: 'corporate', company: 'corporate', corp: 'corporate', business: 'corporate',
};
/** What the old program called the source: ours when it says so; anything else (a travel site, an agent) is an OTA booking. */
const sourceOf = (v: string): Exclude<BookingSource, 'walk_in'> => { const k = v.toLowerCase().replace(/[^a-z]/g, ''); return k ? SOURCE_WORDS[k] ?? 'ota' : 'phone'; };
export const IMPORT_MAX_NIGHTS = 90;

/**
 * Reservations from the old program (D-100): bookings still to come. One line per room booked. A stay that is over
 * is left out (it belongs in the old bills); a guest already in the hotel is left out too, to be checked in at the
 * desk, where their ID is taken. A booking brought in before (same old number) is left out, so a file can be imported
 * again safely. Rooms free on every night is checked by the API against the hotel's bookings.
 */
export function checkBookingSheet(table: string[][], existing: {
  today: string; types: { name: string; plans: MealPlan[] }[]; rooms: { number: string; type: string }[]; refs: string[];
}): ImportResult<BookingImportRow> {
  const b = body('bookings', table);
  if ('errors' in b) return { rows: [], errors: b.errors };
  const errors: RowError[] = [], rows: BookingImportRow[] = [], skipped: RowError[] = [], seen = new Map<string, number>();
  const types = new Map(existing.types.map(t => [t.name.toLowerCase(), t])), rooms = new Map(existing.rooms.map(r => [r.number.toUpperCase(), r.type.toLowerCase()]));
  const refs = new Set(existing.refs.map(r => r.toLowerCase())), horizon = addDays(existing.today, 365);
  for (const { line, get } of b.lines) {
    const before = errors.length, err = (column: string, message: string) => errors.push({ line, column, message });
    const guest = get('guest').replace(/\s+/g, ' '), ref = get('ref').replace(/\s+/g, ' ').slice(0, 40);
    if (ref && refs.has(ref.toLowerCase())) { skipped.push({ line, column: 'Old booking number', message: `${ref}: already brought into Pahuna.` }); continue; }
    if (guest.length < 2) err('Guest name', 'Write the guest’s name.');
    else if (guest.length > 80) err('Guest name', 'The name is too long (80 letters at most).');
    const arrival = sheetDate(get('arrival')), depText = get('departure'), departureIn = sheetDate(depText), nightsText = get('nights');
    if (!arrival) err('Arrival date', arrival === '' ? 'The arrival date is empty.' : `"${get('arrival')}" is not a date. Write it like 15/12/2026.`);
    if (departureIn === null) err('Departure date', `"${depText}" is not a date. Write it like 17/12/2026.`);
    const nightsN = nightsText ? Number(nightsText) : null;
    if (nightsText && (!Number.isInteger(nightsN) || nightsN! < 1)) err('Nights', `"${nightsText}" nights: write a whole number like 2.`);
    let departure = '', nights = 0;
    if (arrival) {
      if (departureIn) departure = departureIn; else if (nightsN && Number.isInteger(nightsN) && nightsN > 0) departure = addDays(arrival, nightsN);
      if (!departure && departureIn !== null && !nightsText) err('Departure date', 'Give the departure date, or the number of nights.');
      if (departure) {
        nights = daysBetween(arrival, departure);
        if (nights < 1) err('Departure date', `Departure ${showDate(departure)} is not after arrival ${showDate(arrival)}.`);
        else if (nights > IMPORT_MAX_NIGHTS) err('Departure date', `${nights} nights: at most ${IMPORT_MAX_NIGHTS} nights in one booking.`);
        else if (departureIn && nightsN && Number.isInteger(nightsN) && nightsN !== nights) err('Nights', `${nightsN} nights doesn’t match ${showDate(arrival)} to ${showDate(departure)} (${nights} nights).`);
      }
    }
    if (arrival && departure && nights >= 1 && errors.length === before) {
      if (departure <= existing.today) { skipped.push({ line, column: 'Departure date', message: `${guest}: this stay is over. Old stays belong in Billing → Old bills.` }); continue; }
      if (arrival < existing.today) { skipped.push({ line, column: 'Arrival date', message: `${guest} arrived on ${showDate(arrival)}: check them in at the desk, with their ID.` }); continue; }
      if (arrival > horizon) err('Arrival date', `${showDate(arrival)} is more than a year away.`);
    }
    const typeName = get('type').replace(/\s+/g, ' '), type = types.get(typeName.toLowerCase());
    if (!typeName) err('Room type', 'Write the room type, like Deluxe.');
    else if (!type) err('Room type', `"${typeName}" is not a room type in Pahuna. Use one of: ${existing.types.map(t => t.name).join(', ') || 'set up your rooms first'}.`);
    const room = get('room').toUpperCase().replace(/\s+/g, '');
    if (room && !rooms.has(room)) err('Room number', `Room ${room} is not set up in Pahuna. Leave it empty to choose the room later.`);
    else if (room && type && rooms.get(room) !== typeName.toLowerCase()) err('Room number', `Room ${room} is not a ${typeName} room.`);
    const planText = get('plan'), plan = planText ? PLAN_WORDS[planText.toLowerCase().replace(/[^\p{L}]/gu, '')] : 'EP';
    if (!plan) err('Meal plan (EP/CP/MAP)', `"${planText}": write EP (room only), CP (with breakfast) or MAP (breakfast and dinner).`);
    const adultsText = get('adults'), adults = adultsText ? Number(adultsText) : 2;
    if (!Number.isInteger(adults) || adults < 1 || adults > 12) err('Adults', `"${adultsText}" adults: write a whole number from 1 to 12.`);
    const rate = rupeesToPaise(get('rate'));
    if (rate !== null && (Number.isNaN(rate) || rate < 100 || rate > ROOM_RATE_MAX_PAISE)) err('Rate per night', `"${get('rate')}" is not a price. Write rupees only, like 2500.`);
    if (rate === null && type && plan && !type.plans.includes(plan)) err('Meal plan (EP/CP/MAP)', `${type.name} has no ${plan} price in Pahuna. Give the rate per night on this line.`);
    const advance = rupeesToPaise(get('advance'));
    if (advance !== null && (Number.isNaN(advance) || advance > 100_000_000)) err('Advance paid', `"${get('advance')}" is not an amount. Write rupees only, like 1000.`);
    const rawMobile = get('mobile'), mobile = rawMobile ? normaliseMobile(rawMobile) : null;
    if (rawMobile && !mobile) skipped.push({ line, column: 'Mobile', message: `"${rawMobile}" left out: not an Indian mobile number. The booking is imported without it.` });
    if (ref) {
      if (seen.has(ref.toLowerCase())) err('Old booking number', `${ref} is also on line ${seen.get(ref.toLowerCase())}. One line per room: give each room its own number, like ${ref}-1 and ${ref}-2.`);
      seen.set(ref.toLowerCase(), seen.get(ref.toLowerCase()) ?? line);
    }
    const sourceText = get('source').replace(/\s+/g, ' ').slice(0, 40);
    rows.push({ line, guest, mobile, arrival: arrival || '', departure, nights, type: type?.name ?? typeName, room, plan: plan ?? 'EP', adults: Number.isInteger(adults) ? adults : 2,
      ratePaise: rate !== null && !Number.isNaN(rate) ? rate : null, advancePaise: advance !== null && !Number.isNaN(advance) ? advance : 0,
      source: sourceOf(sourceText), sourceText, ref, note: get('note').replace(/\s+/g, ' ').slice(0, 200) });
  }
  return { rows, errors, skipped };
}

/**
 * Old bills (D-100): the bill register of the program the hotel used before, kept in Pahuna to look up and to export.
 * They are a record, not Pahuna's invoices: they keep their own numbers, stay out of Pahuna's GST reports (they were
 * filed from the old program) and can't be changed. A bill already brought in (same number and date) is left out.
 */
export function checkBillSheet(table: string[][], existing: { today: string; keys: string[] }): ImportResult<BillImportRow> {
  const b = body('bills', table);
  if ('errors' in b) return { rows: [], errors: b.errors };
  const errors: RowError[] = [], rows: BillImportRow[] = [], skipped: RowError[] = [], seen = new Map<string, number>();
  const taken = new Set(existing.keys.map(k => k.toLowerCase()));
  for (const { line, get } of b.lines) {
    const err = (column: string, message: string) => errors.push({ line, column, message });
    const number = get('number').replace(/\s+/g, ' ');
    if (!number) err('Bill number', 'The bill number is empty.');
    else if (number.length > 40) err('Bill number', 'The bill number is too long (40 characters at most).');
    const date = sheetDate(get('date'));
    if (!date) err('Bill date', date === '' ? 'The bill date is empty.' : `"${get('date')}" is not a date. Write it like 02/11/2026.`);
    else if (date > existing.today) err('Bill date', `${showDate(date)} is in the future.`);
    const key = `${number}|${date || ''}`.toLowerCase();
    if (number && date && taken.has(key)) { skipped.push({ line, column: 'Bill number', message: `${number} of ${showDate(date)}: already brought into Pahuna.` }); continue; }
    if (number && date && seen.has(key)) err('Bill number', `${number} of ${showDate(date)} is also on line ${seen.get(key)}. Export the bill-wise report (one line per bill), not the item-wise one.`);
    seen.set(key, seen.get(key) ?? line);
    const money = (k: string, column: string, required: boolean) => {
      const p = signedRupeesToPaise(get(k));
      if (p === null) { if (required) err(column, 'The amount is empty.'); return null; }
      if (Number.isNaN(p) || Math.abs(p) > 1_000_000_000) { err(column, `"${get(k)}" is not an amount. Write rupees only, like 2499.`); return null; }
      return p;
    };
    const total = money('total', 'Bill total', true), taxable = money('taxable', 'Amount before tax', false), tax = money('tax', 'Tax', false);
    const rawMobile = get('mobile'), mobile = rawMobile ? normaliseMobile(rawMobile) : null;
    const gstin = get('gstin').toUpperCase().replace(/\s+/g, '');
    if (gstin && !/^[0-9A-Z]{15}$/.test(gstin)) skipped.push({ line, column: 'GSTIN', message: `"${get('gstin')}" left out: a GSTIN has 15 letters and digits.` });
    rows.push({ line, number, date: date || '', area: get('area').replace(/\s+/g, ' ').slice(0, 40), customer: get('customer').replace(/\s+/g, ' ').slice(0, 100), mobile,
      gstin: /^[0-9A-Z]{15}$/.test(gstin) ? gstin : '', taxablePaise: taxable, taxPaise: tax, totalPaise: total ?? 0,
      paidBy: get('paidBy').replace(/\s+/g, ' ').slice(0, 30), note: get('note').replace(/\s+/g, ' ').slice(0, 200) });
  }
  return { rows, errors, skipped };
}
