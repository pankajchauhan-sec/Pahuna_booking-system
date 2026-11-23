/** S14: the shared input rules, with the edge cases people actually type. */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  BOOKING_HORIZON_DAYS, checkAadhaar, checkArrival, checkBirthDate, checkDate, checkDateRange, checkEmail, checkGstin, checkIndianPhone, checkInt, checkInvoicePrefix, checkLabel, checkMobile, checkNewPin, checkPan,
  checkPassportNo, checkPassword, checkPercent, checkPersonName, checkPinCode, checkPrinterAddress, checkRoomNo, checkRupees, checkServerAddress, checkSlug,
  checkStayDates, checkText, checkTime, checkUpi, checkUrl, gstinCheckChar, isGstSlab, isRealDate, latestArrival, optional, ROOM_RATE_MAX_PAISE, RULE_MESSAGES, ruleMessage,
  showIndianPhone, showMobile, typeIndianPhone, typeMobile, typeRupees, verhoeffDigit, zMobile, zPaise, zPersonName,
} from '../src/index.js';

const code = (c: { ok: boolean; code?: string }) => (c.ok ? 'ok' : c.code);

describe('Indian phone (Form C contact in India): mobile or landline', () => {
  it('takes a mobile as checkMobile does', () => {
    expect(checkIndianPhone('+91 98370 10001')).toEqual({ ok: true, value: '9837010001' });
  });
  it('takes a landline with its STD code and keeps it as 0 + 10 digits', () => {
    for (const s of ['0135 2712345', '0135-2712345', '01352712345', '+91 135 2712345', '911352712345', '(011) 2345 6789'])
      expect(checkIndianPhone(s).ok, s).toBe(true);
    expect(checkIndianPhone('0135 2712345')).toEqual({ ok: true, value: '01352712345' });
  });
  it('refuses short, long, foreign and lettered numbers', () => {
    for (const s of ['0135 27123', '0135 27123456', '+1 415 555 0100', '0135 27x2345', '0000000000']) expect(code(checkIndianPhone(s)), s).toBe('phone_in');
    expect(code(optional(checkIndianPhone)(''))).toBe('ok');
  });
  it('typing keeps 11 digits with a leading 0, else 10; shows the STD code apart', () => {
    expect(typeIndianPhone('0135 2712345 9')).toBe('01352712345');
    expect(typeIndianPhone('98370100019')).toBe('9837010001');
    expect(showIndianPhone('01352712345')).toBe('0135 2712345');
    expect(showIndianPhone('01123456789')).toBe('011 23456789');
    expect(showIndianPhone('9837010001')).toBe('98370 10001');
  });
});

describe('Indian mobile', () => {
  it('normalises +91, 91, 0, spaces and dashes to 10 digits', () => {
    for (const s of ['9837010001', '+91 98370 10001', '+91-98370-10001', '919837010001', '09837010001', ' 98370-10001 '])
      expect(checkMobile(s)).toEqual({ ok: true, value: '9837010001' });
  });
  it('refuses 11 digits, 9 digits, a first digit below 6 and letters', () => {
    for (const s of ['98370100011', '983701000', '5837010001', '0583701000', '98370abcde', '+1 415 555 0100']) expect(code(checkMobile(s)), s).toBe('mobile');
    expect(code(checkMobile('  '))).toBe('required');
  });
  it('typing keeps digits only and stops at 10; a pasted +91 or 0 is dropped', () => {
    expect(typeMobile('98370100019999')).toBe('9837010001');
    expect(typeMobile('+91 98370 10001')).toBe('9837010001');
    expect(typeMobile('098370 10001')).toBe('9837010001');
    expect(typeMobile('98a3-7')).toBe('9837');
    expect(showMobile('9837010001')).toBe('98370 10001');
    expect(showMobile('983')).toBe('983');
  });
  it('zod gives the same answer and the cleaned value', () => {
    expect(zMobile.parse('+91 98370 10001')).toBe('9837010001');
    expect(zMobile.safeParse('98370100011').success).toBe(false);
  });
});

describe('person name', () => {
  it('accepts Latin and Devanagari names with . \' -', () => {
    for (const s of ['Ravi Kumar', 'रवि कुमार', 'श्रीमती सुनीता देवी', "D'Souza", 'Anne-Marie', 'R. K. Negi', 'Ng']) expect(checkPersonName(s).ok, s).toBe(true);
    expect(checkPersonName('  Ravi    Kumar ')).toEqual({ ok: true, value: 'Ravi Kumar' });
  });
  it('refuses digits, symbols, one letter and over 80 characters', () => {
    expect(code(checkPersonName('Ravi 2'))).toBe('name_digits');
    expect(code(checkPersonName('रवि १'))).toBe('name_digits');
    expect(code(checkPersonName('Ravi@Kumar'))).toBe('name_chars');
    expect(code(checkPersonName('-Ravi'))).toBe('name_chars');
    expect(code(checkPersonName('R'))).toBe('name_short');
    expect(code(checkPersonName('A'.repeat(81)))).toBe('name_long');
    expect(zPersonName(60).safeParse('Kamal 1').success).toBe(false);
  });
});

describe('email, GSTIN, PAN, PIN code, Aadhaar, passport', () => {
  it('email: complete, at most 120 characters, lower-cased', () => {
    expect(checkEmail(' Negi@PineRidge.in ')).toEqual({ ok: true, value: 'negi@pineridge.in' });
    for (const s of ['negi@', 'negi@pineridge', 'ne gi@x.in', `${'a'.repeat(116)}@x.in`]) expect(code(checkEmail(s)), s).toBe('email');
  });
  it('GSTIN: reuses the checksum', () => {
    const body = '05ABCDE1234F1Z';
    expect(checkGstin(body + gstinCheckChar(body)).ok).toBe(true);
    const wrong = gstinCheckChar(body) === 'A' ? 'B' : 'A';
    expect(code(checkGstin(body + wrong))).toBe('gstin');
    expect(code(checkGstin('5ABCDE1234F1Z5'))).toBe('gstin');
  });
  it('PAN and PIN code', () => {
    expect(checkPan('abcpe1234f').ok).toBe(true);
    expect(code(checkPan('ABCDE1234F'))).toBe('pan'); // D is not a holder type
    expect(checkPinCode('248001').ok).toBe(true);
    for (const s of ['048001', '24800', '2480011', '24800a']) expect(code(checkPinCode(s)), s).toBe('pincode');
  });
  it('Aadhaar (Verhoeff) and passport', () => {
    const a = `23456789012${verhoeffDigit('23456789012')}`;
    expect(checkAadhaar(a.replace(/(\d{4})/g, '$1 ').trim()).ok).toBe(true);
    expect(code(checkAadhaar(`${a.slice(0, 11)}${(Number(a[11]) + 1) % 10}`))).toBe('aadhaar');
    expect(checkPassportNo('z1234567').ok).toBe(true);
    expect(code(checkPassportNo('Z12'))).toBe('passport');
  });
});

describe('money', () => {
  it('rupees with at most 2 decimals become paise', () => {
    expect(checkRupees('2500')).toEqual({ ok: true, value: 250_000 });
    expect(checkRupees('₹2,500.5')).toEqual({ ok: true, value: 250_050 });
    expect(checkRupees('.75', { min: 1 })).toEqual({ ok: true, value: 75 });
  });
  it('refuses 0, negatives, three decimals and over the maximum', () => {
    expect(code(checkRupees('0'))).toBe('money_min');
    expect(checkRupees('0', { allowZero: true })).toEqual({ ok: true, value: 0 });
    expect(code(checkRupees('-100'))).toBe('money_min');
    expect(code(checkRupees('10.555'))).toBe('money_decimals');
    expect(code(checkRupees('1e5'))).toBe('money');
    expect(code(checkRupees('1000001'))).toBe('money_max');
    expect(code(checkRupees('500001', { max: ROOM_RATE_MAX_PAISE }))).toBe('money_max');
    expect(ruleMessage('money_max', 'en', { max: '10,00,000' })).toBe('At most ₹10,00,000');
  });
  it('typing keeps digits and one point with 2 decimals', () => {
    expect(typeRupees('₹2,500.555')).toBe('2500.55');
    expect(typeRupees('1.2.3')).toBe('1.23');
    expect(typeRupees('-0042')).toBe('42');
  });
  it('zod paise: whole numbers in range only', () => {
    const z = zPaise();
    expect(z.safeParse(100).success).toBe(true);
    for (const v of [0, -100, 100.5, 100_000_001]) expect(z.safeParse(v).success, String(v)).toBe(false);
  });
});

describe('counts, percentages, labels', () => {
  it('whole numbers in range', () => {
    expect(checkInt('12', 1, 99)).toEqual({ ok: true, value: 12 });
    for (const s of ['0', '100', '1.5', '-1', '1e2']) expect(checkInt(s, 1, 99).ok, s).toBe(false);
  });
  it('percent and GST slabs', () => {
    expect(checkPercent('12.5')).toEqual({ ok: true, value: 1250 });
    expect(checkPercent('10.01', 0, 10).ok).toBe(false);
    expect(checkPercent('101').ok).toBe(false);
    expect(isGstSlab(500) && isGstSlab(1800) && !isGstSlab(1500)).toBe(true);
  });
  it('room numbers, table names, notes, prefixes, slugs', () => {
    expect(checkRoomNo(' g1 ')).toEqual({ ok: true, value: 'G1' });
    expect(checkRoomNo('Room 1').ok).toBe(false);
    expect(checkLabel('  T  12 ')).toEqual({ ok: true, value: 'T 12' });
    expect(checkLabel('A'.repeat(13)).ok).toBe(false);
    expect(checkText('a'.repeat(301)).ok).toBe(false);
    expect(code(checkText('ab', 200, 3))).toBe('text_short');
    expect(checkInvoicePrefix('pr')).toEqual({ ok: true, value: 'PR' });
    expect(checkInvoicePrefix('PRABCD').ok).toBe(false);
    expect(checkSlug('pine-ridge').ok).toBe(true);
    expect(checkSlug('Pine Ridge').ok).toBe(false);
  });
});

describe('dates', () => {
  it('real calendar dates only', () => {
    expect(isRealDate('2028-02-29')).toBe(true);
    for (const s of ['2027-02-29', '2026-06-31', '2026-13-01', '26-01-01', '']) expect(isRealDate(s), s).toBe(false);
    expect(code(checkDate(''))).toBe('required');
  });
  it('departure after arrival, at most 365 nights; ranges in order', () => {
    expect(checkStayDates('2026-11-16', '2026-11-18')).toEqual({ ok: true, value: 2 });
    expect(code(checkStayDates('2026-11-16', '2026-11-16'))).toBe('date_order');
    expect(code(checkStayDates('2026-11-16', '2027-11-17'))).toBe('stay_long');
    expect(code(checkDateRange('2026-11-16', '2026-11-15'))).toBe('date_range');
  });
  it('a booking arrives today or later, at most a year ahead (D-95)', () => {
    expect(BOOKING_HORIZON_DAYS).toBe(365);
    expect(latestArrival('2026-11-17')).toBe('2027-11-17');
    expect(latestArrival('2027-03-01')).toBe('2028-02-29'); // a leap year: still 365 days
    expect(checkArrival('2026-11-17', '2026-11-17')).toEqual({ ok: true, value: '2026-11-17' });
    expect(checkArrival('2027-11-17', '2026-11-17').ok).toBe(true);
    expect(checkArrival('2027-11-18', '2026-11-17')).toEqual({ ok: false, code: 'date_too_far', params: { max: 365 } });
    expect(code(checkArrival('2026-11-16', '2026-11-17'))).toBe('date_past');
    expect(code(checkArrival('2026-02-30', '2026-11-17'))).toBe('date');
    expect(code(checkArrival('', '2026-11-17'))).toBe('required');
    expect(ruleMessage('date_too_far', 'en', { max: 365 })).toBe('A room can be booked at most 365 days ahead');
    expect(ruleMessage('date_too_far', 'hi', { max: 365 })).toContain('365 दिन');
  });
  it('date of birth: in the past, age in range', () => {
    expect(checkBirthDate('1990-05-01', '2026-11-16').ok).toBe(true);
    expect(code(checkBirthDate('2027-01-01', '2026-11-16'))).toBe('date_future');
    expect(code(checkBirthDate('1900-01-01', '2026-11-16'))).toBe('age_range');
    expect(code(checkBirthDate('2010-01-01', '2026-11-16', 18))).toBe('age_range');
  });
});

describe('PINs, passwords, addresses', () => {
  it('counter PIN: exactly 4 digits, trivial ones refused', () => {
    expect(checkNewPin('4829').ok).toBe(true);
    for (const [p, c] of [['1234', 'pin_trivial'], ['1111', 'pin_trivial'], ['121212', 'pin'], ['40719', 'pin'], ['123', 'pin'], ['1234567', 'pin'], ['12a4', 'pin']]) expect(code(checkNewPin(p!)), p).toBe(c);
  });
  it('password policy', () => {
    expect(checkPassword('Pahuna@2026').ok).toBe(true);
    expect(code(checkPassword('short1'))).toBe('password_short');
    expect(code(checkPassword('12345678901'))).toBe('password_digits');
    expect(code(checkPassword('a'.repeat(129)))).toBe('password_long');
  });
  it('printer address: IPv4, optional port', () => {
    expect(checkPrinterAddress('192.168.1.50').ok).toBe(true);
    expect(checkPrinterAddress('192.168.1.50:9100').ok).toBe(true);
    expect(code(checkPrinterAddress('192.168.1.300'))).toBe('ipv4');
    expect(code(checkPrinterAddress('192.168.1'))).toBe('ipv4');
    expect(code(checkPrinterAddress('192.168.1.5:0'))).toBe('port');
    expect(code(checkPrinterAddress('192.168.1.5:70000'))).toBe('port');
  });
  it('server address: IPv4 or host name, optional port', () => {
    expect(checkServerAddress('192.168.1.20:8080')).toEqual({ ok: true, value: '192.168.1.20:8080' });
    expect(checkServerAddress('https://PineRidge.cynatech.in/')).toEqual({ ok: true, value: 'pineridge.cynatech.in' });
    expect(checkServerAddress('localhost:3000').ok).toBe(true);
    for (const [s, c] of [['', 'required'], ['999.1.1.1', 'ipv4'], ['hotel', 'host'], ['ho tel.in', 'host'], ['-x.in', 'host'], ['x.in:99999', 'port'], ['x.in/pair', 'host']])
      expect(code(checkServerAddress(s!)), s).toBe(c);
  });
  it('UPI, time, logo URL', () => {
    expect(checkUpi('pineridge@okaxis').ok).toBe(true);
    expect(checkUpi('pine ridge@okaxis').ok).toBe(false);
    expect(checkTime('11:00').ok && !checkTime('24:00').ok).toBe(true);
    expect(checkUrl('https://cdn.cynatech.in/logo.png').ok).toBe(true);
    expect(checkUrl('javascript:alert(1)').ok).toBe(false);
    expect(optional(checkUrl)('')).toEqual({ ok: true, value: '' });
  });
});

describe('messages', () => {
  it('every rule has English and Hindi with the same placeholders', () => {
    for (const [k, m] of Object.entries(RULE_MESSAGES)) {
      const ph = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map(x => x[1]).sort();
      expect([k, ph(m.hi)]).toEqual([k, ph(m.en)]);
      expect(m.hi).not.toBe(m.en);
    }
  });
});

describe('the Android app’s address check', () => {
  it('gives the same answer as checkServerAddress', () => {
    const html = readFileSync(new URL('../../../apps/mobile/www/index.html', import.meta.url), 'utf8');
    const src = /\/\/ CHECK-ADDRESS-START([\s\S]*?)\/\/ CHECK-ADDRESS-END/.exec(html)![1]!;
    const checkAddress = new Function(`${src}; return checkAddress;`)() as (s: string) => { ok: boolean; code?: string; value?: string };
    for (const s of ['192.168.1.20:8080', 'http://192.168.1.20', 'pineridge.cynatech.in', 'localhost:3000', '', ' ', '999.1.1.1', '10.0.0.1:0', 'hotel', 'a..b', 'x.in/pair', 'x-.in', 'Name.Cynatech.IN:443', 'ab:cd'])
      expect(checkAddress(s), s).toEqual(checkServerAddress(s));
  });
});
