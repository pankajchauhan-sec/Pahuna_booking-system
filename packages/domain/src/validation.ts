/**
 * S14: one set of input rules for the whole product. The same functions run in the web forms (as people type), in
 * the API's zod schemas (so phones, the Hub and scripts get the same answer), in the Excel import, the Android shell's
 * address check and the offline CLI. Every rule returns a code; `ruleMessage` turns it into plain English or Hindi.
 * docs/validation.md lists every field and the rule it uses.
 */
import { z } from 'zod';
import { isValidSlug } from './access.js';
import { formatMobile, isEmail, normaliseEmail, normaliseMobile } from './contact.js';
import { isValidAadhaar, isValidGstin, normaliseGstin } from './ids.js';
import { ROOM_NO_RE } from './rooms.js';
import { addDays } from './stay.js';

// ---- limits ----------------------------------------------------------------------------------------
/** ₹10,00,000: one charge, payment, refund or line. A typo guard, not a business limit. */
export const MONEY_LINE_MAX_PAISE = 100_000_000;
/** ₹5,00,000 a night: the most a room can be priced at (D-95). */
export const ROOM_RATE_MAX_PAISE = 50_000_000;
/** ₹1,00,000: one dish on the menu. */
export const MENU_PRICE_MAX_PAISE = 10_000_000;
/** ₹1,00,00,000: a company's credit limit or a payment received from it. */
export const BIG_MONEY_MAX_PAISE = 1_000_000_000;
export const QTY_MAX = 99;
export const NAME_MIN = 2, NAME_MAX = 80;
export const EMAIL_MAX = 120;
export const NOTE_MAX = 300;
export const STAY_MAX_NIGHTS = 365;
/** How far ahead a room can be booked: the arrival at most 365 days after the property's today (D-95). */
export const BOOKING_HORIZON_DAYS = 365;
export const AGE_MAX = 120;
/** Service charge: at most 10% (D-13). Discount: 0 to 100%. */
export const SERVICE_CHARGE_MAX_PCT = 10;
/** GST rates a line can carry, in basis points: the slabs in force since 22 Sep 2025 plus the older 12% and 28%. */
export const GST_SLABS_BP = [0, 500, 1200, 1800, 2800, 4000] as const;

// ---- messages --------------------------------------------------------------------------------------
/** Every message a rule can give, in both languages. `{n}` style placeholders are filled from the params. */
export const RULE_MESSAGES = {
  required: { en: 'This is needed', hi: 'यह भरना ज़रूरी है' },
  mobile: { en: 'Enter a 10-digit mobile number starting with 6, 7, 8 or 9', hi: '10 अंकों का मोबाइल नंबर लिखें, जो 6, 7, 8 या 9 से शुरू हो' },
  phone_in: { en: 'Enter a 10-digit mobile, or a landline with its STD code (like 0135 2712345)', hi: '10 अंकों का मोबाइल, या STD कोड के साथ लैंडलाइन लिखें (जैसे 0135 2712345)' },
  name_short: { en: 'Write at least 2 letters', hi: 'कम से कम 2 अक्षर लिखें' },
  name_long: { en: 'At most {max} characters', hi: 'ज़्यादा से ज़्यादा {max} अक्षर' },
  name_digits: { en: 'A name has no digits', hi: 'नाम में अंक नहीं होते' },
  name_chars: { en: 'Use letters, spaces and . \' - only', hi: 'सिर्फ़ अक्षर, स्पेस और . \' - लिखें' },
  email: { en: 'Enter a complete email, like name@example.com', hi: 'पूरा ईमेल लिखें, जैसे name@example.com' },
  gstin: { en: 'This GSTIN is not valid. Check the 15 characters.', hi: 'यह GSTIN सही नहीं है। 15 अक्षर फिर से जाँचें।' },
  pan: { en: 'A PAN looks like ABCDE1234F', hi: 'PAN ऐसा होता है: ABCDE1234F' },
  pincode: { en: 'A PIN code has 6 digits and does not start with 0', hi: 'पिन कोड 6 अंकों का होता है और 0 से शुरू नहीं होता' },
  aadhaar: { en: 'This Aadhaar number is not valid. Check the 12 digits.', hi: 'यह आधार नंबर सही नहीं है। 12 अंक फिर से जाँचें।' },
  passport: { en: 'A passport number has 6 to 12 letters and digits', hi: 'पासपोर्ट नंबर में 6 से 12 अक्षर और अंक होते हैं' },
  money: { en: 'Write rupees, like 2500 or 2500.50', hi: 'रुपये लिखें, जैसे 2500 या 2500.50' },
  money_decimals: { en: 'At most 2 digits after the point', hi: 'दशमलव के बाद ज़्यादा से ज़्यादा 2 अंक' },
  money_min: { en: 'At least ₹{min}', hi: 'कम से कम ₹{min}' },
  money_max: { en: 'At most ₹{max}', hi: 'ज़्यादा से ज़्यादा ₹{max}' },
  int: { en: 'Write a whole number', hi: 'पूरी संख्या लिखें' },
  int_range: { en: 'A number from {min} to {max}', hi: '{min} से {max} तक की संख्या' },
  pct_range: { en: 'A percentage from {min} to {max}', hi: '{min} से {max} तक प्रतिशत' },
  gst_slab: { en: 'GST is 0, 5, 12, 18, 28 or 40%', hi: 'GST 0, 5, 12, 18, 28 या 40% होता है' },
  room_no: { en: 'A room number like 101, G1 or A12', hi: 'कमरा नंबर जैसे 101, G1 या A12' },
  short_label: { en: '1 to {max} characters', hi: '1 से {max} अक्षर' },
  text_short: { en: 'Write at least {min} characters', hi: 'कम से कम {min} अक्षर लिखें' },
  text_long: { en: 'At most {max} characters', hi: 'ज़्यादा से ज़्यादा {max} अक्षर' },
  date: { en: 'Pick a date', hi: 'तारीख़ चुनें' },
  date_order: { en: 'The departure must be after the arrival', hi: 'जाने की तारीख़ आने के बाद की हो' },
  stay_long: { en: 'A stay is at most {max} nights', hi: 'एक ठहराव ज़्यादा से ज़्यादा {max} रात' },
  date_future: { en: 'This date can’t be in the future', hi: 'यह तारीख़ आगे की नहीं हो सकती' },
  date_past: { en: 'This date has already passed', hi: 'यह तारीख़ बीत चुकी है' },
  date_too_far: { en: 'A room can be booked at most {max} days ahead', hi: 'कमरा ज़्यादा से ज़्यादा {max} दिन आगे तक बुक हो सकता है' },
  age_range: { en: 'Age must be from {min} to {max} years', hi: 'उम्र {min} से {max} साल के बीच हो' },
  prefix: { en: 'One to five capital letters, like PR', hi: 'एक से पाँच अंग्रेज़ी बड़े अक्षर, जैसे PR' },
  slug: { en: 'Lower-case letters, digits and dashes (3–30), not a reserved name', hi: 'छोटे अंग्रेज़ी अक्षर, अंक और डैश (3–30), कोई आरक्षित नाम नहीं' },
  pin: { en: 'A PIN has 4 digits', hi: 'PIN में 4 अंक होते हैं' },
  pin_trivial: { en: 'Too easy to guess. Avoid 1111, 1234, 1212 and the like.', hi: 'बहुत आसान है। 1111, 1234, 1212 जैसे PIN न रखें।' },
  password_short: { en: 'At least 8 characters', hi: 'कम से कम 8 अक्षर' },
  password_digits: { en: 'Use letters too, not only numbers', hi: 'सिर्फ़ अंक नहीं, अक्षर भी डालें' },
  password_long: { en: 'At most 128 characters', hi: 'ज़्यादा से ज़्यादा 128 अक्षर' },
  host: { en: 'An address like 192.168.1.20:3000 or hotel.cynatech.in', hi: 'पता ऐसे लिखें: 192.168.1.20:3000 या hotel.cynatech.in' },
  ipv4: { en: 'An address like 192.168.1.50 (each part 0 to 255)', hi: 'पता ऐसे लिखें: 192.168.1.50 (हर हिस्सा 0 से 255)' },
  port: { en: 'The port is a number from 1 to 65535', hi: 'पोर्ट 1 से 65535 तक की संख्या है' },
  upi: { en: 'A UPI ID looks like hotelname@okaxis', hi: 'UPI ID ऐसा होता है: hotelname@okaxis' },
  time: { en: 'Use a time like 11:00', hi: 'समय ऐसे लिखें: 11:00' },
  url: { en: 'A web address starting with https://', hi: 'https:// से शुरू होने वाला वेब पता' },
  logo: { en: 'Upload a PNG, JPG or WebP picture, or paste an https:// link to the picture itself', hi: 'PNG, JPG या WebP तस्वीर अपलोड करें, या सीधे तस्वीर का https:// लिंक डालें' },
  logo_big: { en: 'The logo can be at most {max} × {max} pixels and 100 KB. Use Upload: it resizes the picture for you.', hi: 'लोगो ज़्यादा से ज़्यादा {max} × {max} पिक्सेल और 100 KB हो। अपलोड से डालें: तस्वीर अपने आप छोटी हो जाएगी।' },
  list_max: { en: 'At most {max}', hi: 'ज़्यादा से ज़्यादा {max}' },
  date_range: { en: 'The end date must be on or after the start date', hi: 'आख़िरी तारीख़ शुरू की तारीख़ के बाद की हो' },
  amount_needed: { en: 'Enter an amount', hi: 'रक़म लिखें' },
  qty: { en: 'Write a quantity, like 1.5 or 12 (at most 3 digits after the point)', hi: 'मात्रा लिखें, जैसे 1.5 या 12 (दशमलव के बाद ज़्यादा से ज़्यादा 3 अंक)' },
  qty_zero: { en: 'More than 0', hi: '0 से ज़्यादा' },
} as const satisfies Record<string, { en: string; hi: string }>;
export type RuleCode = keyof typeof RULE_MESSAGES;
export type RuleParams = Record<string, string | number>;
export type Check<T = string> = { ok: true; value: T } | { ok: false; code: RuleCode; params?: RuleParams };

const rupeeText = (paise: number) => (paise / 100).toLocaleString('en-IN', { maximumFractionDigits: 2 });
export function ruleMessage(code: RuleCode, lang: 'en' | 'hi' = 'en', params: RuleParams = {}): string {
  return RULE_MESSAGES[code][lang].replace(/\{(\w+)\}/g, (_, k: string) => String(params[k] ?? ''));
}
export const checkMessage = (c: Check<unknown>, lang: 'en' | 'hi' = 'en') => (c.ok ? null : ruleMessage(c.code, lang, c.params));

const ok = <T>(value: T): Check<T> => ({ ok: true, value });
const bad = (code: RuleCode, params?: RuleParams): Check<never> => ({ ok: false, code, ...(params ? { params } : {}) });
/** An optional field: blank is fine (value ''), anything typed must pass the rule. */
export const optional = <T>(rule: (s: string) => Check<T>) => (s: string): Check<T | ''> => (s.trim() === '' ? ok('' as const) : rule(s));

// ---- people and contact ----------------------------------------------------------------------------
/** Indian mobile: exactly 10 digits starting 6–9, after dropping spaces, dashes, +91, 91 or a leading 0. */
export function checkMobile(input: string): Check {
  if (!input.trim()) return bad('required');
  const m = normaliseMobile(input);
  return m ? ok(m) : bad('mobile');
}
/** What a phone field keeps while someone types or pastes: digits only, at most 10 (a pasted +91 or 0 is dropped). */
export function typeMobile(raw: string): string {
  const d = raw.replace(/\D/g, '');
  if (d.length > 10) { const m = normaliseMobile(raw); if (m) return m; }
  return d.replace(/^0+/, '').slice(0, 10);
}
/**
 * An Indian phone: a mobile (as checkMobile) or a landline with its STD code. A landline is 10 digits after the
 * leading 0 (STD code + number) and starts with 1–5; it is kept as 0 + 10 digits ("01352712345"). Form C's
 * "contact in India" uses this: a foreign guest often gives the hotel's or a host's landline.
 */
export function checkIndianPhone(input: string): Check {
  if (!input.trim()) return bad('required');
  const m = normaliseMobile(input);
  if (m) return ok(m);
  let d = input.replace(/[\s().-]/g, '');
  if (!/^\+?\d+$/.test(d)) return bad('phone_in');
  d = d.replace(/^\+/, '');
  if (d.length === 12 && d.startsWith('91')) d = d.slice(2);
  if (d.length === 11 && d.startsWith('0')) d = d.slice(1);
  return d.length === 10 && /^[1-5]/.test(d) ? ok(`0${d}`) : bad('phone_in');
}
/** What an Indian phone field keeps while typing: digits only, 11 with a leading 0 (landline), else 10. */
export function typeIndianPhone(raw: string): string {
  const d = raw.replace(/\D/g, '');
  if (d.length > 11) { const c = checkIndianPhone(raw); if (c.ok) return c.value; }
  return d.slice(0, d.startsWith('0') ? 11 : 10);
}
/** A mobile shows as 98370 10001; a landline as 0135 2712345 (the STD code split off by its usual length). */
export const showIndianPhone = (digits: string) => {
  if (!digits.startsWith('0')) return showMobile(digits);
  const std = /^0(11|20|22|33|40|44|79|80)/.test(digits) ? 3 : 4; // metros have 2-digit STD codes
  return digits.length > std ? `${digits.slice(0, std)} ${digits.slice(std)}` : digits;
};
/** 98370 10001, also part-typed: 9837 → 9837, 983701 → 98370 1. */
export const showMobile = (digits: string) => (digits.length > 5 ? `${digits.slice(0, 5)} ${digits.slice(5)}` : digits);
export { formatMobile };

/** Letters of any script (Devanagari's vowel signs are marks), with spaces, dots, apostrophes and dashes between. */
const NAME_RE = /^[\p{L}\p{M}](?:[\p{L}\p{M}‌‍ .'’-]*[\p{L}\p{M}.])?$/u;
/** A person's name: 2–80 characters, letters in any script, spaces, . ' -, no digits. Spaces are tidied. */
export function checkPersonName(input: string, max = NAME_MAX): Check {
  const s = input.trim().replace(/\s+/g, ' ');
  if (!s) return bad('required');
  if (/\p{N}/u.test(s)) return bad('name_digits');
  if (!NAME_RE.test(s)) return bad('name_chars');
  if ([...s.matchAll(/\p{L}/gu)].length < 2) return bad('name_short');
  if (s.length > max) return bad('name_long', { max });
  return ok(s);
}
export function checkEmail(input: string): Check {
  const s = normaliseEmail(input);
  if (!s) return bad('required');
  return s.length <= EMAIL_MAX && isEmail(s) ? ok(s) : bad('email');
}
/** What an email field keeps while typing: no spaces. */
export const typeEmail = (raw: string) => raw.replace(/\s/g, '').slice(0, EMAIL_MAX);

// ---- identity numbers ------------------------------------------------------------------------------
export function checkGstin(input: string): Check {
  const g = normaliseGstin(input);
  if (!g) return bad('required');
  return isValidGstin(g) ? ok(g) : bad('gstin');
}
/** GSTIN and PAN fields: capitals and digits only, cut at the length. */
export const typeCode = (raw: string, max: number) => raw.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, max);
/** PAN: five letters, four digits, a letter; the fourth letter says who holds it (P person, C company, H HUF, F firm…). */
export const PAN_RE = /^[A-Z]{3}[PCHFATBLJG][A-Z]\d{4}[A-Z]$/;
export function checkPan(input: string): Check {
  const p = input.trim().toUpperCase();
  if (!p) return bad('required');
  return PAN_RE.test(p) ? ok(p) : bad('pan');
}
export function checkPinCode(input: string): Check {
  const p = input.replace(/\s/g, '');
  if (!p) return bad('required');
  return /^[1-9]\d{5}$/.test(p) ? ok(p) : bad('pincode');
}
/** A full Aadhaar typed at the desk: 12 digits, Verhoeff. Only its masked form is ever kept (maskAadhaar). */
export function checkAadhaar(input: string): Check {
  const d = input.replace(/[\s-]/g, '');
  if (!d) return bad('required');
  return isValidAadhaar(d) ? ok(d) : bad('aadhaar');
}
export function checkPassportNo(input: string): Check {
  const p = input.trim().toUpperCase().replace(/\s/g, '');
  if (!p) return bad('required');
  return /^[A-Z0-9]{6,12}$/.test(p) ? ok(p) : bad('passport');
}

// ---- money, counts and percentages -------------------------------------------------------------------
export interface MoneyRule { min?: number; max?: number; allowZero?: boolean }
/**
 * Rupees as people type them ("2,500", "₹2500.5", "2500.50") → paise. At most 2 decimals, never negative, between
 * `min` and `max` paise (default ₹1 to ₹10,00,000). `allowZero` lets 0 through even when min is higher.
 */
export function checkRupees(input: string, rule: MoneyRule = {}): Check<number> {
  const min = rule.min ?? 100, max = rule.max ?? MONEY_LINE_MAX_PAISE;
  const s = input.replace(/[₹,\s]/g, '');
  if (!s) return bad('required');
  if (s.startsWith('-')) return bad('money_min', { min: rupeeText(Math.max(min, 0)) });
  if (/^\d*\.\d{3,}$/.test(s)) return bad('money_decimals');
  if (!/^(\d+(\.\d{0,2})?|\.\d{1,2})$/.test(s)) return bad('money');
  const paise = Math.round(Number(s) * 100);
  if (paise === 0 && rule.allowZero) return ok(0);
  if (paise < min) return bad('money_min', { min: rupeeText(min) });
  if (paise > max) return bad('money_max', { max: rupeeText(max) });
  return ok(paise);
}
/** What a money field keeps while typing: digits and one point, at most 2 decimals and 9 digits before it. */
export function typeRupees(raw: string): string {
  const s = raw.replace(/[^\d.]/g, '');
  const i = s.indexOf('.');
  const whole = (i < 0 ? s : s.slice(0, i)).replace(/^0+(?=\d)/, '').slice(0, 9);
  return i < 0 ? whole : `${whole}.${s.slice(i + 1).replace(/\./g, '').slice(0, 2)}`;
}
/** A whole number from min to max ("12", not "12.5" or "1e3"). */
export function checkInt(input: string, min: number, max: number): Check<number> {
  const s = input.trim();
  if (!s) return bad('required');
  if (!/^\d+$/.test(s)) return bad('int');
  const n = Number(s);
  return n >= min && n <= max ? ok(n) : bad('int_range', { min, max });
}
/** Digits only, cut at `maxDigits`. */
export const typeDigits = (raw: string, maxDigits: number) => raw.replace(/\D/g, '').slice(0, maxDigits);
/** A percentage with at most 2 decimals → basis points. */
export function checkPercent(input: string, min = 0, max = 100): Check<number> {
  const s = input.replace(/[%\s]/g, '');
  if (!s) return bad('required');
  if (!/^\d+(\.\d{1,2})?$/.test(s)) return bad('pct_range', { min, max });
  const bp = Math.round(Number(s) * 100);
  return bp >= min * 100 && bp <= max * 100 ? ok(bp) : bad('pct_range', { min, max });
}
export const isGstSlab = (bp: number) => (GST_SLABS_BP as readonly number[]).includes(bp);

// ---- labels, notes, codes --------------------------------------------------------------------------
export function checkRoomNo(input: string): Check {
  const s = input.trim().toUpperCase();
  if (!s) return bad('required');
  return ROOM_NO_RE.test(s) ? ok(s) : bad('room_no');
}
/** Table names and other short labels: trimmed, inner spaces tidied, 1 to `max` characters. */
export function checkLabel(input: string, max = 12): Check {
  const s = input.trim().replace(/\s+/g, ' ');
  if (!s) return bad('required');
  return s.length <= max ? ok(s) : bad('short_label', { max });
}
/** Free text: trimmed, `min` to `max` characters (min 0 = optional). */
export function checkText(input: string, max = NOTE_MAX, min = 0): Check {
  const s = input.trim();
  if (min > 0 && !s) return bad('required');
  if (s.length < min) return bad('text_short', { min });
  return s.length <= max ? ok(s) : bad('text_long', { max });
}
export function checkInvoicePrefix(input: string): Check {
  const s = input.trim().toUpperCase();
  if (!s) return bad('required');
  return /^[A-Z]{1,5}$/.test(s) ? ok(s) : bad('prefix');
}
export function checkSlug(input: string): Check {
  const s = input.trim().toLowerCase();
  if (!s) return bad('required');
  return isValidSlug(s) ? ok(s) : bad('slug');
}

/** A web address (a logo): http or https only, at most 300 characters. */
/** Logos: an uploaded picture is stored as a small data URL (resized in the browser), so it also reaches offline PCs. */
export const LOGO = { maxSide: 512, maxBytes: 100_000, side: 320 } as const;

/** Type, width, height and size of an uploaded logo (PNG or WebP data URL), read from its header; null if it isn't one. */
export function logoInfo(dataUrl: string): { type: 'png' | 'webp'; width: number; height: number; bytes: number } | null {
  const m = /^data:image\/(png|webp);base64,([A-Za-z0-9+/]+={0,2})$/.exec(dataUrl);
  if (!m) return null;
  const b64 = m[2]!, bytes = Math.floor(b64.length * 3 / 4) - (b64.endsWith('==') ? 2 : b64.endsWith('=') ? 1 : 0);
  let h: number[];
  try { h = [...(globalThis as unknown as { atob(s: string): string }).atob(b64.slice(0, 64))].map(c => c.charCodeAt(0)); } catch { return null; }
  const at = (i: number) => h[i] ?? 0, tag = (i: number) => String.fromCharCode(at(i), at(i + 1), at(i + 2), at(i + 3));
  if (m[1] === 'png') {
    if (at(0) !== 0x89 || tag(1).slice(0, 3) !== 'PNG' || tag(12) !== 'IHDR') return null;
    return { type: 'png', width: (at(16) << 24 | at(17) << 16 | at(18) << 8 | at(19)) >>> 0, height: (at(20) << 24 | at(21) << 16 | at(22) << 8 | at(23)) >>> 0, bytes };
  }
  if (tag(0) !== 'RIFF' || tag(8) !== 'WEBP') return null;
  const c = tag(12);
  if (c === 'VP8 ') return { type: 'webp', width: (at(26) | at(27) << 8) & 0x3fff, height: (at(28) | at(29) << 8) & 0x3fff, bytes };
  if (c === 'VP8L') return { type: 'webp', width: 1 + ((at(22) & 0x3f) << 8 | at(21)), height: 1 + ((at(24) & 0xf) << 10 | at(23) << 2 | (at(22) & 0xc0) >> 6), bytes };
  if (c === 'VP8X') return { type: 'webp', width: 1 + (at(24) | at(25) << 8 | at(26) << 16), height: 1 + (at(27) | at(28) << 8 | at(29) << 16), bytes };
  return null;
}

/** A logo: an https link to the picture, or a picture uploaded here (PNG/WebP, at most 512 × 512 and 100 KB). */
export function checkLogo(input: string): Check {
  const s = input.trim();
  if (!s) return bad('required');
  if (!s.startsWith('data:')) { const u = checkUrl(s); return u.ok && /^https:\/\//i.test(s) ? u : bad('logo'); }
  const i = logoInfo(s);
  if (!i) return bad('logo');
  return i.width > LOGO.maxSide || i.height > LOGO.maxSide || i.bytes > LOGO.maxBytes || i.width < 1 || i.height < 1 ? bad('logo_big', { max: LOGO.maxSide }) : ok(s);
}

export function checkUrl(input: string): Check {
  const s = input.trim();
  if (!s) return bad('required');
  return s.length <= 300 && /^https?:\/\/[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?(?::\d{1,5})?(?:[/?#][^\s]*)?$/i.test(s) ? ok(s) : bad('url');
}
/** A UPI ID: name@bank, at most 120 characters. */
export const UPI_ID_RE = /^[a-zA-Z0-9.\-_]{2,100}@[a-zA-Z]{2,30}$/;
export function checkUpi(input: string): Check {
  const s = input.trim();
  if (!s) return bad('required');
  return UPI_ID_RE.test(s) ? ok(s) : bad('upi');
}
/** A time of day, 24-hour: 11:00, 09:30. */
export function checkTime(input: string): Check {
  const s = input.trim();
  if (!s) return bad('required');
  return /^([01]\d|2[0-3]):[0-5]\d$/.test(s) ? ok(s) : bad('time');
}

// ---- dates -----------------------------------------------------------------------------------------
/** YYYY-MM-DD that exists on the calendar (no 31 June, no 29 Feb in 2027). */
export function isRealDate(s: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const d = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s && s >= '1900-01-01' && s <= '2199-12-31';
}
export function checkDate(input: string): Check {
  return isRealDate(input) ? ok(input) : bad(input ? 'date' : 'required');
}
const nightsBetween = (a: string, b: string) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000);
/** Departure after arrival, at most 365 nights. */
export function checkStayDates(arrival: string, departure: string, maxNights = STAY_MAX_NIGHTS): Check<number> {
  if (!isRealDate(arrival) || !isRealDate(departure)) return bad('date');
  const n = nightsBetween(arrival, departure);
  if (n < 1) return bad('date_order');
  return n <= maxNights ? ok(n) : bad('stay_long', { max: maxNights });
}
/** The last day a booking can arrive on: today + BOOKING_HORIZON_DAYS. */
export const latestArrival = (today: string, horizon = BOOKING_HORIZON_DAYS) => addDays(today, horizon);
/** A booking's arrival: a real date, not before today, at most `horizon` days after it (D-95). Walk-ins arrive today. */
export function checkArrival(input: string, today: string, horizon = BOOKING_HORIZON_DAYS): Check {
  if (!isRealDate(input)) return bad(input ? 'date' : 'required');
  if (input < today) return bad('date_past');
  return input <= latestArrival(today, horizon) ? ok(input) : bad('date_too_far', { max: horizon });
}
/** A date of birth: a real date, not after today, and an age from `minAge` to `maxAge`. */
export function checkBirthDate(input: string, today: string, minAge = 0, maxAge = AGE_MAX): Check {
  if (!isRealDate(input)) return bad(input ? 'date' : 'required');
  if (input > today) return bad('date_future');
  const [ty, tm, td] = today.split('-').map(Number) as [number, number, number], [by, bm, bd] = input.split('-').map(Number) as [number, number, number];
  const age = ty - by - (tm < bm || (tm === bm && td < bd) ? 1 : 0);
  return age >= minAge && age <= maxAge ? ok(input) : bad('age_range', { min: minAge, max: maxAge });
}
/** A from–to range: both real dates, `to` not before `from`. */
export function checkDateRange(from: string, to: string): Check<{ from: string; to: string }> {
  if (!isRealDate(from) || !isRealDate(to)) return bad('date');
  return to >= from ? ok({ from, to }) : bad('date_range');
}
/** A date that must not be after today (issue dates, arrival in India). */
export const checkPastDate = (input: string, today: string): Check => (!isRealDate(input) ? bad(input ? 'date' : 'required') : input > today ? bad('date_future') : ok(input));

// ---- PINs and passwords ----------------------------------------------------------------------------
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
/** A new counter PIN: exactly 4 digits, not a trivial one. */
export function checkNewPin(input: string): Check {
  if (!/^\d{4}$/.test(input)) return bad(input ? 'pin' : 'required');
  return isTrivialPin(input) ? bad('pin_trivial') : ok(input);
}
/** The password policy (also the offline owner's at activation): 8 to 128 characters, not only digits. */
export function checkPassword(input: string): Check {
  if (!input) return bad('required');
  if (input.length < 8) return bad('password_short');
  if (input.length > 128) return bad('password_long');
  return /^\d+$/.test(input) ? bad('password_digits') : ok(input);
}

// ---- network addresses -----------------------------------------------------------------------------
const OCTET = '(25[0-5]|2[0-4]\\d|1\\d\\d|[1-9]?\\d)';
export const IPV4_RE = new RegExp(`^${OCTET}(\\.${OCTET}){3}$`);
const HOST_LABEL = /^(?!-)[a-z0-9-]{1,63}(?<!-)$/;
export const isPort = (p: string) => /^\d{1,5}$/.test(p) && Number(p) >= 1 && Number(p) <= 65_535;
/** A printer on the hotel's network: an IPv4 address, optionally with a port (9100 if left out). */
export function checkPrinterAddress(input: string): Check {
  const s = input.trim();
  if (!s) return bad('required');
  const [ip = '', port, ...rest] = s.split(':');
  if (rest.length || !IPV4_RE.test(ip)) return bad('ipv4');
  if (port !== undefined && !isPort(port)) return bad('port');
  return ok(s);
}
/**
 * Where the app finds its server (Android shell, pairing): an IPv4 address or a host name like name.cynatech.in,
 * optionally with a port; http(s):// and a trailing slash are dropped. apps/mobile/www/index.html repeats this check.
 */
export function checkServerAddress(input: string): Check {
  let s = input.trim().toLowerCase().replace(/^https?:\/\//, '').replace(/\/+$/, '');
  if (!s) return bad('required');
  if (/[/?#@\s]/.test(s)) return bad('host');
  const m = /^(.*?)(?::(\d*))?$/.exec(s)!;
  const host = m[1]!, port = m[2];
  if (port !== undefined && !isPort(port)) return bad('port');
  if (/^[\d.]+$/.test(host)) return IPV4_RE.test(host) ? ok(s) : bad('ipv4');
  const labels = host.split('.');
  if (host.length > 253 || !labels.every(l => HOST_LABEL.test(l)) || (labels.length < 2 && host !== 'localhost')) return bad('host');
  s = port !== undefined ? `${host}:${port}` : host;
  return ok(s);
}

// ---- zod: the same rules on the server -----------------------------------------------------------------
/** A zod string that runs a rule and keeps its cleaned value; the issue message is the rule's English text. */
/** A zod string checked by one of the rules above. `max` only stops absurd input early; the rule itself sets the real limit. */
export const zRule = <T>(rule: (s: string) => Check<T>, max = 2000) => z.string({ error: iss => ((iss as { code?: string }).code === 'too_big' ? ruleMessage('text_long', 'en', { max }) : RULE_MESSAGES.required.en) })
  .max(max).transform((v, ctx): T => {
    const r = rule(v);
    if (!r.ok) { ctx.addIssue({ code: 'custom', message: ruleMessage(r.code, 'en', r.params) }); return z.NEVER; }
    return r.value;
  });
export const zMobile = zRule(checkMobile);
/** An Indian phone (mobile or landline with STD code): a company's contact person. */
export const zIndianPhone = zRule(checkIndianPhone);
/** Optional Indian phone (mobile or landline): '' stays ''. */
export const zOptionalIndianPhone = zRule(optional(checkIndianPhone));
/** Optional mobile: '' stays ''. */
export const zOptionalMobile = zRule(optional(checkMobile));
export const zPersonName = (max = NAME_MAX) => zRule(s => checkPersonName(s, max));
export const zEmail = zRule(checkEmail);
export const zOptionalEmail = zRule(optional(checkEmail));
export const zGstin = zRule(checkGstin);
export const zOptionalGstin = zRule(optional(checkGstin));
export const zPinCode = zRule(checkPinCode);
export const zRoomNo = zRule(checkRoomNo);
export const zLabel = (max = 12) => zRule(s => checkLabel(s, max));
export const zText = (max = NOTE_MAX, min = 0) => zRule(s => checkText(s, max, min));
export const zInvoicePrefix = zRule(checkInvoicePrefix);
export const zSlug = zRule(checkSlug);
export const zPrinterAddress = zRule(checkPrinterAddress);
export const zOptionalPrinterAddress = zRule(optional(checkPrinterAddress));
export const zOptionalUrl = zRule(optional(checkUrl));
/** An uploaded logo is a data URL of up to LOGO.maxBytes, which base64 makes a third longer. */
export const zOptionalLogo = zRule(optional(checkLogo), Math.ceil(LOGO.maxBytes * 4 / 3) + 100);
export const zPassword = zRule(checkPassword);
export const zNewPin = zRule(checkNewPin);
/** A real calendar date, YYYY-MM-DD. */
export const zDay = z.string({ error: RULE_MESSAGES.date.en }).refine(isRealDate, RULE_MESSAGES.date.en);
/** Paise as a whole number from min to max; `max` defaults to ₹10,00,000. */
export const zPaise = (min = 100, max = MONEY_LINE_MAX_PAISE) => z.number({ error: iss => (iss.input === undefined ? RULE_MESSAGES.required.en : RULE_MESSAGES.money.en) })
  .int(RULE_MESSAGES.money_decimals.en)
  .min(min, ruleMessage('money_min', 'en', { min: rupeeText(min) }))
  .max(max, ruleMessage('money_max', 'en', { max: rupeeText(max) }));
export const zQty = (min = 1, max = QTY_MAX) => z.number({ error: RULE_MESSAGES.int.en }).int(RULE_MESSAGES.int.en)
  .min(min, ruleMessage('int_range', 'en', { min, max })).max(max, ruleMessage('int_range', 'en', { min, max }));
export const zGstRateBp = z.number().int().refine(isGstSlab, RULE_MESSAGES.gst_slab.en);
