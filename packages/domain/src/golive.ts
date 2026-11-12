/**
 * S10, go-live essentials: counter PINs people choose themselves (D-41), the offline owner's reset code (D-77), the
 * network a PC renews from (D-36), and the rooms / menu sheets a new hotel imports in the setup wizard.
 * Pure rules shared by the API, the PC and the screens.
 */
import { z } from 'zod';
import { KEY_ALPHABET } from './licence.js';
import { MAX_ROOMS_AT_ONCE, ROOM_NO_RE } from './rooms.js';

// ---- counter PINs (D-41) ----------------------------------------------------------------------------
export const PIN_MIN = 4, PIN_MAX = 6;
/** What a PIN switch or a manager's approval accepts: 4 to 6 digits (older PINs have 4). */
export const PinInput = z.string().regex(/^\d{4,6}$/, 'PIN has 4 to 6 digits');

/**
 * PINs anyone could guess at a busy counter: one digit repeated (1111), a run up or down (1234, 9876, 0123),
 * a pair repeated (1212, 121212), a triple repeated (123123), or a mirror (1221, 123321).
 */
export function isTrivialPin(pin: string): boolean {
  if (!/^\d+$/.test(pin)) return true;
  const d = [...pin].map(Number);
  const steps = d.slice(1).map((x, i) => x - d[i]!);
  if (steps.every(s => s === 0) || steps.every(s => s === 1) || steps.every(s => s === -1)) return true;
  for (const n of [2, 3]) if (pin.length % n === 0 && pin.length > n && pin === pin.slice(0, n).repeat(pin.length / n)) return true;
  if (pin === [...pin].reverse().join('')) return true;
  return ['2580', '0852', '1004', '2000', '6969', '1122', '112233', '0007', '7777', '4321', '159753', '147258', '852456', '1590'].includes(pin);
}
export const NewPin = z.string().regex(/^\d{4,6}$/, 'Use 4 to 6 digits').refine(p => !isTrivialPin(p), 'Too easy to guess. Avoid 1111, 1234, 1212 and the like.');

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

export type ImportKind = 'rooms' | 'menu';
/** The template's columns, in order. Hindi headings are accepted too (the Hindi template uses them). */
export const IMPORT_COLUMNS: Record<ImportKind, { key: string; en: string; hi: string; required: boolean; example: string[] }[]> = {
  rooms: [
    { key: 'number', en: 'Room number', hi: 'कमरा नंबर', required: true, example: ['101', '102', '201'] },
    { key: 'floor', en: 'Floor', hi: 'मंज़िल', required: false, example: ['1', '1', '2'] },
    { key: 'type', en: 'Room type', hi: 'कमरे का प्रकार', required: true, example: ['Deluxe', 'Deluxe', 'Suite'] },
    { key: 'typeHi', en: 'Room type in Hindi', hi: 'प्रकार (हिंदी)', required: false, example: ['डीलक्स', 'डीलक्स', 'सुइट'] },
    { key: 'maxGuests', en: 'Max guests', hi: 'अधिकतम मेहमान', required: false, example: ['2', '2', '4'] },
    { key: 'ep', en: 'Room only rate (EP)', hi: 'सिर्फ़ कमरा (EP)', required: false, example: ['2500', '', '4500'] },
    { key: 'cp', en: 'With breakfast rate (CP)', hi: 'नाश्ते के साथ (CP)', required: false, example: ['2900', '', '5200'] },
    { key: 'map', en: 'Breakfast and dinner rate (MAP)', hi: 'नाश्ता व रात का खाना (MAP)', required: false, example: ['3600', '', ''] },
  ],
  menu: [
    { key: 'category', en: 'Category', hi: 'श्रेणी', required: true, example: ['Starters', 'Starters', 'Main course'] },
    { key: 'name', en: 'Item name', hi: 'आइटम का नाम', required: true, example: ['Paneer Tikka', 'Chicken Tikka', 'Dal Makhani'] },
    { key: 'nameHi', en: 'Item name in Hindi', hi: 'नाम (हिंदी)', required: false, example: ['पनीर टिक्का', 'चिकन टिक्का', 'दाल मखनी'] },
    { key: 'price', en: 'Price', hi: 'दाम', required: true, example: ['280', '340', '240'] },
    { key: 'veg', en: 'Veg (yes/no)', hi: 'शाकाहारी (हाँ/नहीं)', required: true, example: ['yes', 'no', 'yes'] },
    { key: 'station', en: 'Kitchen station', hi: 'किचन स्टेशन', required: false, example: ['Tandoor', 'Tandoor', 'Main kitchen'] },
    { key: 'shortCode', en: 'Short code', hi: 'छोटा कोड', required: false, example: ['PT', 'CT', 'DM'] },
  ],
};
export const IMPORT_MAX_ROWS = 1000;

export interface RowError { line: number; column?: string; message: string }
export interface RoomImportRow { line: number; number: string; floor: string; type: string; typeHi: string; maxGuests: number | null; rates: { EP: number | null; CP: number | null; MAP: number | null } }
export interface MenuImportRow { line: number; category: string; name: string; nameHi: string; pricePaise: number; veg: boolean; station: string; shortCode: string }
export interface ImportResult<R> { rows: R[]; errors: RowError[] }

const norm = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');
/** Which column each heading is, by its English or Hindi name (ignoring case, spaces and punctuation). */
function mapHeader(kind: ImportKind, header: string[]): { map: Record<string, number>; errors: RowError[] } {
  const cols = IMPORT_COLUMNS[kind], map: Record<string, number> = {};
  header.forEach((h, i) => {
    const n = norm(h ?? '');
    if (!n) return;
    const c = cols.find(c => norm(c.en) === n || norm(c.hi) === n || norm(c.key) === n);
    if (c && map[c.key] === undefined) map[c.key] = i;
  });
  const errors = cols.filter(c => c.required && map[c.key] === undefined)
    .map(c => ({ line: 1, column: c.en, message: `The column "${c.en}" is missing. Start from the template, and keep its first row as it is.` }));
  return { map, errors };
}

/** "₹2,500", "2500", "2500.50" → paise. Blank → null. Anything else → NaN. */
export function rupeesToPaise(v: string): number | null {
  const s = v.replace(/[₹,\s]|rs\.?|inr/gi, '');
  if (!s) return null;
  if (!/^\d+(\.\d{1,2})?$/.test(s)) return NaN;
  return Math.round(Number(s) * 100);
}
const YES = ['yes', 'y', 'veg', 'true', '1', 'हाँ', 'हां', 'शाकाहारी'], NO = ['no', 'n', 'nonveg', 'non-veg', 'false', '0', 'नहीं', 'मांसाहारी'];

function body(kind: ImportKind, table: string[][]): { header: { map: Record<string, number>; errors: RowError[] }; lines: { line: number; get: (k: string) => string }[] } | { errors: RowError[] } {
  const rows = table.map(r => r.map(c => String(c ?? '').trim()));
  while (rows.length && rows.at(-1)!.every(c => !c)) rows.pop();
  if (!rows.length) return { errors: [{ line: 1, message: 'The file is empty. Fill in the template and try again.' }] };
  const header = mapHeader(kind, rows[0]!);
  if (header.errors.length) return { errors: header.errors };
  const lines = rows.slice(1).map((r, i) => ({ line: i + 2, r })).filter(x => x.r.some(c => c))
    .map(x => ({ line: x.line, get: (k: string) => (header.map[k] === undefined ? '' : x.r[header.map[k]!] ?? '') }));
  if (!lines.length) return { errors: [{ line: 2, message: 'There are no rows under the headings. Add one line per ' + (kind === 'rooms' ? 'room.' : 'dish.') }] };
  if (lines.length > IMPORT_MAX_ROWS) return { errors: [{ line: IMPORT_MAX_ROWS + 2, message: `At most ${IMPORT_MAX_ROWS} rows in one file. Split it in two.` }] };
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
      if (v !== null && (Number.isNaN(v) || v < 100 || v > 100_000_000)) err(label, `"${get(p.toLowerCase())}" is not a price. Write rupees only, like 2500.`);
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
  const errors: RowError[] = [], rows: MenuImportRow[] = [], seen = new Map<string, number>();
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
    else if (Number.isNaN(price) || price < 100 || price > 10_000_000) err('Price', `"${get('price')}" is not a price. Write rupees only, like 280.`);
    const v = get('veg').toLowerCase().replace(/\s+/g, '');
    const veg = YES.includes(v) ? true : NO.includes(v) ? false : null;
    if (veg === null) err('Veg (yes/no)', v ? `"${get('veg')}": write yes for veg or no for non-veg.` : 'Say yes for veg or no for non-veg.');
    const shortCode = get('shortCode').toUpperCase();
    if (!/^[A-Z0-9]{0,6}$/.test(shortCode)) err('Short code', `"${get('shortCode')}": up to 6 letters or digits.`);
    const station = get('station').replace(/\s+/g, ' ');
    if (station.length > 60) err('Kitchen station', 'The station name is too long.');
    rows.push({ line, category, name, nameHi: get('nameHi').slice(0, 60), pricePaise: price && !Number.isNaN(price) ? price : 0, veg: veg ?? true, station, shortCode });
  }
  return { rows, errors };
}
