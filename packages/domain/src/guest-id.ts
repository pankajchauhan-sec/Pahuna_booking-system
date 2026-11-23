import { isValidAadhaar } from './ids.js';

/**
 * Guest identity for registration (S3): the Aadhaar Secure QR decoder, the passport MRZ check, the Form C fields for
 * foreign guests, and the guest / police registers as column templates. Pure: decompression is passed in, and the
 * signature is checked by the API against UIDAI's certificate.
 */

// ---- Aadhaar Secure QR --------------------------------------------------------------------------------
/**
 * What the scanner reads off an Aadhaar card, e-Aadhaar or mAadhaar: one long decimal number. That number is a
 * big-endian byte string, GZIP-compressed; inside, text fields end with byte 255, then the photo, then (last 256 bytes)
 * UIDAI's RSA-SHA256 signature over everything before it. Only the last 4 digits of the Aadhaar number are in the QR.
 */
export interface SecureQr {
  /** 'V1' (no version mark), or the mark the QR starts with: 'V2', and later versions UIDAI adds. */
  version: string;
  last4: string;
  name: string;
  dob: string; // DD-MM-YYYY, or YYYY when only the year is known
  birthYear: number | null;
  gender: 'M' | 'F' | 'T' | null;
  careOf: string;
  address: string;
  district: string;
  state: string;
  pincode: string;
  /** The signed bytes and the signature, for the API to check. Never stored. */
  signed: Uint8Array;
  signature: Uint8Array;
}

const QR_FIELDS = ['indicator', 'ref', 'name', 'dob', 'gender', 'careOf', 'district', 'landmark', 'house', 'location', 'pincode', 'postOffice', 'state', 'street', 'subDistrict', 'vtc'] as const;
const SIGNATURE_BYTES = 256;

export function decimalToBytes(decimal: string): Uint8Array {
  const d = decimal.replace(/\s/g, '');
  if (!/^\d{100,12000}$/.test(d)) throw new RangeError('not_secure_qr');
  let hex = BigInt(d).toString(16);
  if (hex.length % 2) hex = `0${hex}`;
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  return out;
}

/**
 * Throws RangeError('not_secure_qr') for anything that is not an Aadhaar Secure QR (old XML QRs included: see
 * `readAadhaarQr`). `inflate` undoes the compression (UIDAI uses gzip; zlib is accepted too, see the API).
 */
export function decodeSecureQr(decimal: string, inflate: (b: Uint8Array) => Uint8Array): SecureQr {
  let data: Uint8Array;
  try { data = inflate(decimalToBytes(decimal)); } catch { throw new RangeError('not_secure_qr'); }
  if (data.length < SIGNATURE_BYTES + 40) throw new RangeError('not_secure_qr');
  // A version mark first ("V2", "V3"...): newer QRs, which add the last 4 digits of the mobile after the fields.
  let version = 'V1', start = 0;
  if (data[0] === 0x56 && data[1]! >= 0x30 && data[1]! <= 0x39) {
    const end = data.indexOf(255);
    if (end > 1 && end <= 4) { version = latin1(data.subarray(0, end)); start = end + 1; }
  }
  const text: string[] = [];
  const want = QR_FIELDS.length + (start ? 1 : 0);
  for (let i = start; i < data.length - SIGNATURE_BYTES && text.length < want; i++) {
    if (data[i] === 255) { text.push(latin1(data.subarray(start, i))); start = i + 1; }
  }
  if (text.length < QR_FIELDS.length) throw new RangeError('not_secure_qr');
  const f = Object.fromEntries(QR_FIELDS.map((k, i) => [k, utf8(text[i]!).trim()])) as Record<(typeof QR_FIELDS)[number], string>;
  if (!/^\d{4}/.test(f.ref) || !/^\d$/.test(f.indicator)) throw new RangeError('not_secure_qr');
  const year = /(\d{4})$/.exec(f.dob)?.[1];
  return {
    version, last4: f.ref.slice(0, 4), name: f.name, dob: f.dob, birthYear: year ? Number(year) : null,
    gender: genderOf(f.gender), careOf: f.careOf,
    address: joinAddress([f.house, f.street, f.landmark, f.location, f.vtc, f.postOffice, f.subDistrict, f.district, f.state, f.pincode]),
    district: f.district || f.vtc, state: f.state, pincode: f.pincode,
    signed: data.subarray(0, data.length - SIGNATURE_BYTES), signature: data.subarray(data.length - SIGNATURE_BYTES),
  };
}

const genderOf = (s: string): 'M' | 'F' | 'T' | null => {
  const g = s.trim().toUpperCase();
  return g === 'M' || g === 'MALE' ? 'M' : g === 'F' || g === 'FEMALE' ? 'F' : g === 'T' || g === 'TRANSGENDER' ? 'T' : null;
};
const joinAddress = (parts: string[]) => parts.map(p => p.trim()).filter(Boolean).filter((p, i, all) => all.indexOf(p) === i).join(', ').slice(0, 200);

// ---- the old Aadhaar QR, and other QRs with Aadhaar details ------------------------------------------------
/**
 * Cards, letters and e-Aadhaar printed before about 2019 (and many shop-printed PVC cards made from them) carry an older
 * QR: plain XML, `<PrintLetterBarcodeData uid="…" name="…" …/>` (the oldest e-Aadhaar: `<QPDB u="…" n="…" …/>`). The
 * same reader takes UIDAI's e-KYC layout (`<UidData uid="…"><Poi name="…"/><Poa …/>`, `OfflinePaperlessKyc
 * referenceId="…"`), which some apps and DigiLocker copies carry. None of these has a signature a QR can check, so a
 * scan fills the form and the desk still looks at the card. Only the last 4 digits of the number are kept; a full
 * number must pass the Aadhaar checksum, or it is a misread.
 */
export interface OldAadhaarQr {
  last4: string; name: string; dob: string; birthYear: number | null; gender: 'M' | 'F' | 'T' | null;
  careOf: string; address: string; district: string; state: string; pincode: string;
}

const AADHAAR_TAGS = /<\s*(PrintLetterBarcodeData|QPDB|QDB|QDA|UidData|Poi|Poa|OfflinePaperlessKyc|KycRes)(?![\w-])([^>]*)>?/gi;
const xmlText = (s: string) => s.replace(/&(#x[0-9a-f]+|#\d+|amp|quot|apos|lt|gt);/gi, (_, e: string) => {
  const k = e.toLowerCase();
  if (k[0] === '#') { const n = k[1] === 'x' ? parseInt(k.slice(2), 16) : Number(k.slice(1)); return n > 0 && n < 0x110000 ? String.fromCodePoint(n) : ''; }
  return ({ amp: '&', quot: '"', apos: "'", lt: '<', gt: '>' } as Record<string, string>)[k]!;
});

/** The last 4 digits from a full number (checked), a printed mask ("xxxxxxxx1234"), or a reference ID (its first 4). */
function last4Of(uid: string, ref: string): string | null {
  const u = uid.replace(/[\s-]/g, '');
  if (/^\d{12}$/.test(u)) return isValidAadhaar(u) ? u.slice(8) : null;
  if (/^[x*X]{8}\d{4}$/.test(u)) return u.slice(8);
  return !u && /^\d{4}\d*$/.test(ref) ? ref.slice(0, 4) : null;
}

/** Throws RangeError('not_aadhaar_qr') when it isn't one. */
export function parseOldAadhaarQr(text: string): OldAadhaarQr {
  const a: Record<string, string> = {};
  let tags = 0;
  for (const tag of text.matchAll(AADHAAR_TAGS)) {
    tags++;
    for (const m of tag[2]!.matchAll(/([A-Za-z_][\w-]*)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) {
      const k = m[1]!.toLowerCase();
      if (!a[k]) a[k] = xmlText(m[2] ?? m[3] ?? '').trim();
    }
  }
  if (!tags) throw new RangeError('not_aadhaar_qr');
  const pick = (...keys: string[]) => keys.map(k => a[k]).find(v => v) ?? '';
  const last4 = last4Of(pick('uid', 'u'), pick('referenceid'));
  if (!last4) throw new RangeError('not_aadhaar_qr');
  const name = pick('name', 'n');
  if (!name) throw new RangeError('not_aadhaar_qr');
  const dob = pick('dob', 'd'), yob = pick('yob', 'y');
  const year = /^\d{4}$/.test(yob) ? yob : /(?:^|\D)(\d{4})(?:\D|$)/.exec(dob)?.[1];
  const district = pick('dist', 'district'), vtc = pick('vtc', 'loc');
  const address = pick('a', 'address') || joinAddress([pick('house'), pick('street'), pick('lm', 'landmark'), pick('loc'), pick('vtc'), pick('po'), pick('subdist'), district, pick('state'), pick('pc')]);
  return {
    last4, name, dob, birthYear: year ? Number(year) : null, gender: genderOf(pick('gender', 'g')), careOf: pick('co', 'careof'),
    address: address.slice(0, 200), district: district || vtc, state: pick('state'), pincode: /^\d{6}$/.test(pick('pc')) ? pick('pc') : '',
  };
}

/**
 * Some print shops put their own QR on a PVC copy: plain text with the 12 digits ("Aadhaar No: 2345 6789 0124 …"). One
 * valid number in it is taken (last 4 only); nothing else in such a QR can be trusted.
 */
function numberInText(text: string): OldAadhaarQr | null {
  const found = [...new Set([...text.matchAll(/(?<!\d)([2-9]\d{3})[ -]?(\d{4})[ -]?(\d{4})(?!\d)/g)].map(m => m[1]! + m[2]! + m[3]!).filter(isValidAadhaar))];
  if (found.length !== 1) return null;
  return { last4: found[0]!.slice(8), name: '', dob: '', birthYear: null, gender: null, careOf: '', address: '', district: '', state: '', pincode: '' };
}

/** What a QR that isn't Aadhaar holds, so the desk is told something useful. */
export type OtherQr = 'link' | 'upi' | 'text' | 'number';
export function otherQrKind(text: string): OtherQr {
  const t = text.trim();
  if (/^upi:/i.test(t)) return 'upi';
  if (/^(https?:\/\/|www\.)/i.test(t)) return 'link';
  return /^\d+$/.test(t) ? 'number' : 'text';
}

/**
 * Whatever the scanner read: the Secure QR (one long number), the old XML QR or another Aadhaar XML, or a shop's QR
 * with the number in plain text. Throws RangeError('not_secure_qr') for anything else.
 */
export type AadhaarQr = ({ kind: 'secure' } & SecureQr) | ({ kind: 'old' } & OldAadhaarQr);
export function readAadhaarQr(text: string, inflate: (b: Uint8Array) => Uint8Array): AadhaarQr {
  if (text.includes('<')) {
    try { return { kind: 'old', ...parseOldAadhaarQr(text) }; } catch { /* maybe plain text below */ }
  } else {
    const digits = text.replace(/\s/g, '');
    if (/^\d{100,}$/.test(digits)) return { kind: 'secure', ...decodeSecureQr(digits, inflate) };
  }
  const n = numberInText(text);
  if (n) return { kind: 'old', ...n };
  throw new RangeError('not_secure_qr');
}

/** Bytes as they are, one character each, so the 255 delimiters split cleanly. */
function latin1(b: Uint8Array): string {
  let s = '';
  for (const c of b) s += String.fromCharCode(c);
  return s;
}
/** Fields are UTF-8 (Hindi names on new cards). Plain ES, so this runs in the browser, Node and the domain build alike. */
function utf8(bytes: string): string {
  try { return decodeURIComponent(escape(bytes)); } catch { return bytes; }
}

// ---- Passport machine-readable zone (ICAO 9303, TD3: two lines of 44) --------------------------------
const mrzValue = (c: string) => (c === '<' ? 0 : /\d/.test(c) ? Number(c) : c.charCodeAt(0) - 55);
export function mrzCheckDigit(s: string): number {
  let sum = 0;
  for (let i = 0; i < s.length; i++) sum += mrzValue(s[i]!) * [7, 3, 1][i % 3]!;
  return sum % 10;
}

export interface PassportMrz {
  number: string; country: string; nationality: string; surname: string; givenNames: string;
  birthDate: string; sex: 'M' | 'F' | 'X'; expiry: string;
  /** Every check digit passed. A failed one means a misread or a forged page: ask for the passport again. */
  valid: boolean;
}

/** `today` (YYYY-MM-DD) decides the century of the birth year. Returns null if it is not a TD3 passport MRZ. */
export function parsePassportMrz(input: string, today: string): PassportMrz | null {
  const lines = input.toUpperCase().replace(/[^A-Z0-9<\n]/g, '').split('\n').filter(Boolean);
  const joined = lines.join('');
  if (joined.length !== 88 || joined[0] !== 'P') return null;
  const l1 = joined.slice(0, 44), l2 = joined.slice(44);
  const ok = (field: string, digit: string) => /\d/.test(digit) && mrzCheckDigit(field) === Number(digit);
  const valid = ok(l2.slice(0, 9), l2[9]!) && ok(l2.slice(13, 19), l2[19]!) && ok(l2.slice(21, 27), l2[27]!)
    && (l2.slice(28, 42).replace(/</g, '') === '' && (l2[42] === '<' || l2[42] === '0') || ok(l2.slice(28, 42), l2[42]!))
    && ok(l2.slice(0, 10) + l2.slice(13, 20) + l2.slice(21, 43), l2[43]!);
  const [surname = '', given = ''] = l1.slice(5).split('<<');
  const yy = Number(today.slice(2, 4));
  const date = (s: string, past: boolean) => {
    const y = Number(s.slice(0, 2));
    return `${past ? (y > yy ? 1900 : 2000) + y : 2000 + y}-${s.slice(2, 4)}-${s.slice(4, 6)}`;
  };
  const sex = l2[20] === 'M' || l2[20] === 'F' ? l2[20] : 'X';
  return {
    number: l2.slice(0, 9).replace(/</g, ''), country: l1.slice(2, 5).replace(/</g, ''), nationality: l2.slice(10, 13).replace(/</g, ''),
    surname: surname.replace(/</g, ' ').trim(), givenNames: given.replace(/</g, ' ').trim(),
    birthDate: date(l2.slice(13, 19), true), sex, expiry: date(l2.slice(21, 27), false), valid,
  };
}

export const PASSPORT_NO_RE = /^[A-Z0-9]{6,12}$/;
/** ISO 3166 alpha-3, as printed in passports (Germany is "D"). */
export const COUNTRY_RE = /^(?:[A-Z]{3}|D)$/;

/** The countries most guests in Uttarakhand come from, for the picker. Any other 3-letter code can be typed. */
export const COUNTRIES: Record<string, { en: string; hi: string }> = {
  IND: { en: 'India', hi: 'भारत' }, NPL: { en: 'Nepal', hi: 'नेपाल' }, BTN: { en: 'Bhutan', hi: 'भूटान' }, USA: { en: 'United States', hi: 'अमेरिका' },
  GBR: { en: 'United Kingdom', hi: 'यूनाइटेड किंगडम' }, D: { en: 'Germany', hi: 'जर्मनी' }, FRA: { en: 'France', hi: 'फ़्रांस' }, ISR: { en: 'Israel', hi: 'इज़राइल' },
  RUS: { en: 'Russia', hi: 'रूस' }, AUS: { en: 'Australia', hi: 'ऑस्ट्रेलिया' }, CAN: { en: 'Canada', hi: 'कनाडा' }, NLD: { en: 'Netherlands', hi: 'नीदरलैंड' },
  ITA: { en: 'Italy', hi: 'इटली' }, ESP: { en: 'Spain', hi: 'स्पेन' }, CHE: { en: 'Switzerland', hi: 'स्विट्ज़रलैंड' }, JPN: { en: 'Japan', hi: 'जापान' },
  KOR: { en: 'South Korea', hi: 'दक्षिण कोरिया' }, CHN: { en: 'China', hi: 'चीन' }, LKA: { en: 'Sri Lanka', hi: 'श्रीलंका' }, BGD: { en: 'Bangladesh', hi: 'बांग्लादेश' },
  ARE: { en: 'UAE', hi: 'यूएई' }, SGP: { en: 'Singapore', hi: 'सिंगापुर' }, THA: { en: 'Thailand', hi: 'थाईलैंड' }, NZL: { en: 'New Zealand', hi: 'न्यूज़ीलैंड' },
  SWE: { en: 'Sweden', hi: 'स्वीडन' }, IRL: { en: 'Ireland', hi: 'आयरलैंड' }, BEL: { en: 'Belgium', hi: 'बेल्जियम' }, AUT: { en: 'Austria', hi: 'ऑस्ट्रिया' },
};
export const countryName = (code: string, lang: 'en' | 'hi' = 'en') => COUNTRIES[code]?.[lang] ?? code;
/** Nepal and Bhutan citizens need no visa for India; Form C is still filed for them. */
export const needsVisa = (nationality: string) => nationality !== 'IND' && nationality !== 'NPL' && nationality !== 'BTN';

// ---- Form C (Foreigners Act: the hotel reports every foreign guest to the FRRO within 24 hours) ----------
export const VISA_TYPES = ['tourist', 'e_tourist', 'business', 'e_business', 'medical', 'e_medical', 'employment', 'student', 'conference', 'research', 'journalist', 'transit', 'oci', 'diplomatic', 'other'] as const;
export type VisaType = (typeof VISA_TYPES)[number];

/** Filled at check-in. Passport and visa numbers are stored encrypted, together with the rest of this record. */
export interface FormCDetails {
  passportIssuedAt: string; passportIssuedOn: string; passportExpires: string;
  visaNumber: string; visaType: VisaType | ''; visaIssuedAt: string; visaIssuedOn: string; visaExpires: string;
  arrivedIndiaOn: string; portOfArrival: string; arrivedFrom: string; nextDestination: string;
  addressAbroad: string; contactIndia: string; employedInIndia: boolean;
}

/** The FRRO portal's fields in the portal's order, so staff can copy them one by one. */
export const FORM_C_FIELDS = [
  { key: 'surname', en: 'Surname', hi: 'उपनाम' }, { key: 'givenName', en: 'Given name', hi: 'नाम' }, { key: 'gender', en: 'Gender', hi: 'लिंग' },
  { key: 'birthDate', en: 'Date of birth', hi: 'जन्म तिथि' }, { key: 'nationality', en: 'Nationality', hi: 'राष्ट्रीयता' },
  { key: 'addressAbroad', en: 'Address in country of residence', hi: 'अपने देश का पता' },
  { key: 'passportNumber', en: 'Passport number', hi: 'पासपोर्ट नंबर' }, { key: 'passportIssuedAt', en: 'Passport: place of issue', hi: 'पासपोर्ट: जारी करने का स्थान' },
  { key: 'passportIssuedOn', en: 'Passport: date of issue', hi: 'पासपोर्ट: जारी करने की तिथि' }, { key: 'passportExpires', en: 'Passport: valid till', hi: 'पासपोर्ट: वैध तिथि' },
  { key: 'visaNumber', en: 'Visa number', hi: 'वीज़ा नंबर' }, { key: 'visaType', en: 'Visa type', hi: 'वीज़ा प्रकार' },
  { key: 'visaIssuedAt', en: 'Visa: place of issue', hi: 'वीज़ा: जारी करने का स्थान' }, { key: 'visaIssuedOn', en: 'Visa: date of issue', hi: 'वीज़ा: जारी करने की तिथि' },
  { key: 'visaExpires', en: 'Visa: valid till', hi: 'वीज़ा: वैध तिथि' }, { key: 'arrivedIndiaOn', en: 'Date of arrival in India', hi: 'भारत आगमन की तिथि' },
  { key: 'portOfArrival', en: 'Port of arrival in India', hi: 'भारत में आगमन का पोर्ट' }, { key: 'arrivedFrom', en: 'Arrived from (city, country)', hi: 'कहाँ से आए' },
  { key: 'hotelArrival', en: 'Date and time of arrival at hotel', hi: 'होटल आगमन की तिथि व समय' }, { key: 'stayDays', en: 'Intended stay (days)', hi: 'ठहरने के दिन' },
  { key: 'employedInIndia', en: 'Employed in India', hi: 'भारत में नौकरी' }, { key: 'purpose', en: 'Purpose of visit', hi: 'यात्रा का उद्देश्य' },
  { key: 'nextDestination', en: 'Next destination', hi: 'अगला गंतव्य' }, { key: 'contactIndia', en: 'Contact number in India', hi: 'भारत में संपर्क नंबर' },
  { key: 'roomNumber', en: 'Room number', hi: 'कमरा नंबर' },
] as const;
export type FormCKey = (typeof FORM_C_FIELDS)[number]['key'];
/** Form C is due within 24 hours of the guest's arrival. */
export const FORM_C_DUE_HOURS = 24;

// ---- registers -------------------------------------------------------------------------------------------
export const VISIT_PURPOSES = ['tourism', 'pilgrimage', 'business', 'family', 'medical', 'education', 'other'] as const;
export type VisitPurpose = (typeof VISIT_PURPOSES)[number];

/** One guest-stay as the registers see it (from the stay, the guest, the ID and the room). */
export interface RegisterEntry {
  serial: number; name: string; careOf: string; gender: string; birthYear: number | null; nationality: string; address: string; city: string; phone: string;
  idType: string; idNumber: string; room: string; adults: number; children: number;
  arrivedAt: string; departedAt: string | null; departure: string; comingFrom: string; goingTo: string; purpose: string;
  /**
   * D-60: every person in the room has a line. The main guest (who booked and signs) is marked; the others say who
   * they are with. Absent = main guest. `age` is what was told at the desk (companions have no birth year).
   */
  party?: { main: true } | { main: false; with: string; relation: string; child: boolean };
  age?: number | null;
}

/**
 * Register layouts are data, not code: a column list per register. A police station that wants another layout gets a
 * new template, not a code change. Values are already in the register's language (dates as DD-MM-YYYY, IST).
 */
export const REGISTER_TEMPLATES = {
  guest: { en: 'Guest register', hi: 'अतिथि रजिस्टर', columns: [
    ['serial', 'S. no.', 'क्र.'], ['arrivedOn', 'Arrival date', 'आगमन तिथि'], ['arrivedTime', 'Arrival time', 'आगमन समय'], ['name', 'Name', 'नाम'], ['party', 'Main guest / with', 'मुख्य अतिथि / साथ में'],
    ['nationality', 'Nationality', 'राष्ट्रीयता'], ['address', 'Address', 'पता'], ['phone', 'Mobile', 'मोबाइल'], ['idType', 'ID', 'पहचान पत्र'],
    ['idNumber', 'ID number', 'पहचान संख्या'], ['room', 'Room', 'कमरा'], ['persons', 'Persons', 'व्यक्ति'], ['comingFrom', 'Coming from', 'कहाँ से'],
    ['goingTo', 'Going to', 'कहाँ जाएँगे'], ['purpose', 'Purpose', 'उद्देश्य'], ['departedOn', 'Departure date', 'प्रस्थान तिथि'], ['departedTime', 'Departure time', 'प्रस्थान समय'],
  ] },
  police: { en: 'Police register (daily guest list)', hi: 'पुलिस रजिस्टर (दैनिक अतिथि सूची)', columns: [
    ['serial', 'S. no.', 'क्र.'], ['arrivedOn', 'Arrival', 'आगमन'], ['name', 'Name', 'नाम'], ['party', 'Main guest / with', 'मुख्य अतिथि / साथ में'], ['careOf', "Father's / husband's name", 'पिता / पति का नाम'],
    ['age', 'Age', 'आयु'], ['gender', 'Gender', 'लिंग'], ['nationality', 'Nationality', 'राष्ट्रीयता'], ['address', 'Permanent address', 'स्थायी पता'],
    ['phone', 'Mobile', 'मोबाइल'], ['idType', 'ID type', 'पहचान पत्र'], ['idNumber', 'ID number', 'पहचान संख्या'], ['persons', 'Persons with them', 'साथ में व्यक्ति'],
    ['room', 'Room', 'कमरा'], ['comingFrom', 'Coming from', 'कहाँ से'], ['goingTo', 'Going to', 'कहाँ जाएँगे'], ['purpose', 'Purpose', 'उद्देश्य'], ['departedOn', 'Departure', 'प्रस्थान'],
  ] },
} as const satisfies Record<string, { en: string; hi: string; columns: readonly (readonly [string, string, string])[] }>;
export type RegisterKind = keyof typeof REGISTER_TEMPLATES;

const ID_NAMES: Record<string, { en: string; hi: string }> = {
  aadhaar: { en: 'Aadhaar', hi: 'आधार' }, passport: { en: 'Passport', hi: 'पासपोर्ट' }, driving_licence: { en: 'Driving licence', hi: 'ड्राइविंग लाइसेंस' }, voter_id: { en: 'Voter ID', hi: 'वोटर आईडी' },
};
const PURPOSE_NAMES: Record<VisitPurpose, { en: string; hi: string }> = {
  tourism: { en: 'Tourism', hi: 'पर्यटन' }, pilgrimage: { en: 'Pilgrimage', hi: 'तीर्थ यात्रा' }, business: { en: 'Business', hi: 'व्यापार' },
  family: { en: 'Family / wedding', hi: 'परिवार / शादी' }, medical: { en: 'Medical', hi: 'इलाज' }, education: { en: 'Education', hi: 'शिक्षा' }, other: { en: 'Other', hi: 'अन्य' },
};
export const purposeName = (p: string, lang: 'en' | 'hi' = 'en') => PURPOSE_NAMES[p as VisitPurpose]?.[lang] ?? p;
export const RELATION_NAMES: Record<string, { en: string; hi: string }> = {
  spouse: { en: 'Spouse', hi: 'पति / पत्नी' }, child: { en: 'Child', hi: 'संतान' }, parent: { en: 'Parent', hi: 'माता / पिता' }, sibling: { en: 'Brother / sister', hi: 'भाई / बहन' },
  relative: { en: 'Relative', hi: 'रिश्तेदार' }, friend: { en: 'Friend', hi: 'मित्र' }, colleague: { en: 'Colleague', hi: 'सहकर्मी' }, other: { en: 'Other', hi: 'अन्य' },
};
export const relationName = (r: string, lang: 'en' | 'hi' = 'en') => RELATION_NAMES[r]?.[lang] ?? r;
/** "Main guest", or "Spouse, with Ravi Kumar" (child marked), in the register's language. */
export function partyText(p: RegisterEntry['party'], lang: 'en' | 'hi'): string {
  if (!p || p.main) return lang === 'hi' ? 'मुख्य अतिथि' : 'Main guest';
  const child = p.child && p.relation !== 'child' ? (lang === 'hi' ? ' (बच्चा)' : ' (child)') : '';
  return lang === 'hi' ? `${relationName(p.relation, lang)}${child}, ${p.with} के साथ` : `${relationName(p.relation, lang)}${child}, with ${p.with}`;
}

/** An ISO timestamp as DD-MM-YYYY and HH:MM in India. */
function istParts(iso: string): { day: string; time: string } {
  const d = new Date(new Date(iso).getTime() + 330 * 60_000).toISOString();
  return { day: `${d.slice(8, 10)}-${d.slice(5, 7)}-${d.slice(0, 4)}`, time: d.slice(11, 16) };
}
const dmy = (day: string) => `${day.slice(8, 10)}-${day.slice(5, 7)}-${day.slice(0, 4)}`;

export function registerRow(kind: RegisterKind, e: RegisterEntry, lang: 'en' | 'hi', today: string): string[] {
  const a = istParts(e.arrivedAt), d = e.departedAt ? istParts(e.departedAt) : null;
  const v: Record<string, string> = {
    serial: String(e.serial), arrivedOn: kind === 'police' ? `${a.day} ${a.time}` : a.day, arrivedTime: a.time, name: e.name, careOf: e.careOf,
    party: partyText(e.party, lang),
    age: e.age != null ? String(e.age) : e.birthYear ? String(Number(today.slice(0, 4)) - e.birthYear) : '', gender: e.gender, nationality: countryName(e.nationality, lang),
    address: [e.address, e.address.includes(e.city) ? '' : e.city].filter(Boolean).join(', '), phone: e.phone,
    idType: ID_NAMES[e.idType]?.[lang] ?? e.idType, idNumber: e.idNumber, room: e.room,
    // The main guest's line counts the people with them; a companion's line is one person (already counted there).
    persons: e.party && !e.party.main ? '' : kind === 'police' ? String(Math.max(0, e.adults + e.children - 1)) : String(e.adults + e.children),
    comingFrom: e.comingFrom, goingTo: e.goingTo, purpose: e.purpose ? purposeName(e.purpose, lang) : '',
    departedOn: d ? (kind === 'police' ? `${d.day} ${d.time}` : d.day) : `(${dmy(e.departure)})`, departedTime: d?.time ?? '',
  };
  return REGISTER_TEMPLATES[kind].columns.map(([k]) => v[k] ?? '');
}

/**
 * CSV that Excel opens with Hindi intact (UTF-8 BOM, CRLF). A cell starting with = + - @ is prefixed with ' so a
 * guest named "=HYPERLINK(...)" can't become a formula on the owner's PC.
 */
export function toCsv(header: readonly string[], rows: readonly (readonly string[])[]): string {
  const cell = (s: string) => {
    const safe = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
    return /[",\r\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
  };
  return `﻿${[header, ...rows].map(r => r.map(cell).join(',')).join('\r\n')}\r\n`;
}
