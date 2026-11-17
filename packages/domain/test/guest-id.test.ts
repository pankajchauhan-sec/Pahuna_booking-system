import { deflateSync, gunzipSync, gzipSync, unzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import {
  decodeSecureQr, decimalToBytes, otherQrKind, parseOldAadhaarQr, readAadhaarQr, foreignGuestProblem, mrzCheckDigit, parsePassportMrz, registerRow, RegistrationInput, toCsv, WalkInInput,
  type RegisterEntry,
} from '../src/index.js';

/** Builds a Secure QR the way UIDAI does: fields + 255, photo, signature; gzip; big-endian bytes as one decimal number. */
export function fakeSecureQr(fields: string[], opts: { v2?: boolean; version?: string; signature?: Uint8Array; zlib?: boolean } = {}) {
  const enc = new TextEncoder();
  const parts: number[] = [];
  if (opts.v2) parts.push(0x56, 0x32, 255);
  if (opts.version) parts.push(...enc.encode(opts.version), 255);
  for (const f of fields) parts.push(...enc.encode(f), 255);
  parts.push(...[0xff, 0x4f, 0xff, 0x51, 1, 2, 3]); // a few bytes standing in for the JPEG 2000 photo
  const body = Uint8Array.from(parts);
  const sig = opts.signature ?? new Uint8Array(256).fill(7);
  const gz = (opts.zlib ? deflateSync : gzipSync)(Buffer.concat([body, sig]));
  return { decimal: BigInt(`0x${gz.toString('hex')}`).toString(10), body };
}
const gunzip = (b: Uint8Array) => new Uint8Array(gunzipSync(b));
const FIELDS = ['3', '123420191231120000123', 'Sunita Rawat', '12-04-1988', 'F', 'W/O Mohan Rawat', 'Chamoli', 'Near Temple', 'House 12', 'Gopeshwar',
  '246401', 'Gopeshwar', 'Uttarakhand', 'Main Road', 'Chamoli', 'Gopeshwar'];

describe('Aadhaar Secure QR', () => {
  it('reads the fields, keeps only the last 4 digits, and splits off the signed part', () => {
    const { decimal, body } = fakeSecureQr(FIELDS);
    const q = decodeSecureQr(decimal, gunzip);
    expect(q).toMatchObject({ version: 'V1', last4: '1234', name: 'Sunita Rawat', birthYear: 1988, gender: 'F', careOf: 'W/O Mohan Rawat', district: 'Chamoli', state: 'Uttarakhand', pincode: '246401' });
    expect(q.address).toBe('House 12, Main Road, Near Temple, Gopeshwar, Chamoli, Uttarakhand, 246401');
    expect(Buffer.from(q.signed).equals(Buffer.from(body))).toBe(true);
    expect(q.signature).toHaveLength(256);
    expect(JSON.stringify({ ...q, signed: undefined, signature: undefined })).not.toMatch(/123420191231/); // the reference ID is not kept
  });
  it('reads version 2 and Hindi names', () => {
    const { decimal } = fakeSecureQr([...FIELDS.slice(0, 2), 'सुनीता रावत', ...FIELDS.slice(3), '9876'], { v2: true });
    expect(decodeSecureQr(decimal, gunzip)).toMatchObject({ version: 'V2', name: 'सुनीता रावत', last4: '1234' });
  });
  it('refuses anything else', () => {
    expect(() => decodeSecureQr('1234', gunzip)).toThrow('not_secure_qr');
    expect(() => decodeSecureQr('9'.repeat(400), gunzip)).toThrow('not_secure_qr');
    expect(() => decimalToBytes('<PrintLetterBarcodeData uid="1234"/>')).toThrow('not_secure_qr'); // the old XML QR
  });
  it('reads later versions and zlib-compressed QRs', () => {
    const unzip = (b: Uint8Array) => new Uint8Array(unzipSync(b));
    expect(decodeSecureQr(fakeSecureQr([...FIELDS, '9876'], { version: 'V4' }).decimal, unzip)).toMatchObject({ version: 'V4', name: 'Sunita Rawat', last4: '1234' });
    expect(decodeSecureQr(fakeSecureQr(FIELDS, { zlib: true }).decimal, unzip)).toMatchObject({ version: 'V1', last4: '1234' });
  });
});

describe('the old Aadhaar QR (XML, before 2019)', () => {
  // 2345 6789 0124 passes the Verhoeff check; a scanner types the XML exactly as the card has it.
  const letter = `<?xml version="1.0" encoding="UTF-8"?> <PrintLetterBarcodeData uid="234567890124" name="Ramesh Singh Negi" gender="M" yob="1979" co="S/O: Bhagwan Singh" house="12" street="Mall Road" lm="near SBI" loc="Tallital" vtc="Nainital" po="Nainital" dist="Nainital" subdist="Nainital" state="Uttarakhand" pc="263001" dob="05/06/1979"/>`;
  it('reads the details and keeps only the last 4 digits', () => {
    const q = parseOldAadhaarQr(letter);
    expect(q).toEqual({ last4: '0124', name: 'Ramesh Singh Negi', dob: '05/06/1979', birthYear: 1979, gender: 'M', careOf: 'S/O: Bhagwan Singh',
      address: '12, Mall Road, near SBI, Tallital, Nainital, Uttarakhand, 263001', district: 'Nainital', state: 'Uttarakhand', pincode: '263001' });
    expect(JSON.stringify(q)).not.toContain('23456789');
    expect(readAadhaarQr(letter, gunzip)).toMatchObject({ kind: 'old', last4: '0124' });
  });
  it('reads the oldest e-Aadhaar form, entities and a printed mask', () => {
    expect(parseOldAadhaarQr(`<QPDB u="xxxxxxxx0124" n="Asha &amp; Devi" g="FEMALE" d="1990-01-02" a="Ward 3, Almora"/>`))
      .toMatchObject({ last4: '0124', name: 'Asha & Devi', gender: 'F', birthYear: 1990, address: 'Ward 3, Almora' });
  });
  it('reads UIDAI e-KYC XML (some apps and DigiLocker copies)', () => {
    const kyc = `<OfflinePaperlessKyc referenceId="012420240101101010123"><UidData><Poi dob="05-06-1979" gender="M" name="Ramesh Negi"/><Poa careof="S/O Bhagwan Singh" dist="Nainital" house="12" landmark="near SBI" loc="Tallital" pc="263001" state="Uttarakhand" vtc="Nainital"/></UidData></OfflinePaperlessKyc>`;
    expect(readAadhaarQr(kyc, gunzip)).toMatchObject({ kind: 'old', last4: '0124', name: 'Ramesh Negi', gender: 'M', birthYear: 1979, careOf: 'S/O Bhagwan Singh', district: 'Nainital', pincode: '263001' });
    expect(parseOldAadhaarQr('<KycRes><UidData uid="xxxxxxxx0124"><Poi name="Asha Devi" gender="F" dob="1990"/></UidData></KycRes>')).toMatchObject({ last4: '0124', name: 'Asha Devi', birthYear: 1990 });
  });
  it('a print shop QR with the 12 digits in plain text gives the last 4 only', () => {
    expect(readAadhaarQr('Name: Ramesh Negi\nAadhaar No: 2345 6789 0124\nPrinted by XYZ Digital', gunzip)).toMatchObject({ kind: 'old', last4: '0124', name: '' });
    expect(() => readAadhaarQr('Aadhaar No: 2345 6789 0125', gunzip)).toThrow('not_secure_qr'); // fails the checksum
  });
  it('says what a QR that is not Aadhaar is', () => {
    expect(otherQrKind('https://example.com/card')).toBe('link');
    expect(otherQrKind('upi://pay?pa=shop@upi')).toBe('upi');
    expect(otherQrKind('12345')).toBe('number');
    expect(otherQrKind('hello')).toBe('text');
  });
  it('refuses a misread number or a QR that is not Aadhaar', () => {
    expect(() => parseOldAadhaarQr(letter.replace('234567890124', '234567890125'))).toThrow('not_aadhaar_qr');
    expect(() => parseOldAadhaarQr('<html><body>hello</body></html>')).toThrow('not_aadhaar_qr');
    expect(() => readAadhaarQr('<PrintLetterBarcodeData name="X"/>', gunzip)).toThrow('not_secure_qr');
    expect(() => readAadhaarQr('https://example.com', gunzip)).toThrow('not_secure_qr');
  });
});

describe('passport MRZ', () => {
  const icao = 'P<UTOERIKSSON<<ANNA<MARIA<<<<<<<<<<<<<<<<<<<\nL898902C36UTO7408122F1204159ZE184226B<<<<<10';
  it('the ICAO specimen passes every check digit', () => {
    expect(mrzCheckDigit('L898902C3')).toBe(6);
    expect(parsePassportMrz(icao, '2026-11-08')).toEqual({ number: 'L898902C3', country: 'UTO', nationality: 'UTO', surname: 'ERIKSSON', givenNames: 'ANNA MARIA',
      birthDate: '1974-08-12', sex: 'F', expiry: '2012-04-15', valid: true });
  });
  it('one misread character fails it', () => {
    expect(parsePassportMrz(icao.replace('L898902C3', 'L898902C8'), '2026-11-08')?.valid).toBe(false);
    expect(parsePassportMrz('not a passport', '2026-11-08')).toBeNull();
  });
});

describe('registers', () => {
  const e: RegisterEntry = { serial: 1, name: 'Sunita Rawat', careOf: 'W/O Mohan Rawat', gender: 'F', birthYear: 1988, nationality: 'IND', address: 'House 12, Gopeshwar', city: 'Gopeshwar',
    phone: '9837012345', idType: 'aadhaar', idNumber: 'XXXX XXXX 1234', room: '204', adults: 2, children: 1, arrivedAt: '2026-11-08T08:15:00Z', departedAt: null,
    departure: '2026-11-10', comingFrom: 'Delhi', goingTo: 'Badrinath', purpose: 'pilgrimage' };
  it('the police register in Hindi: IST times, age, companions, the masked ID', () => {
    const row = registerRow('police', e, 'hi', '2026-11-08');
    expect(row.slice(0, 8)).toEqual(['1', '08-11-2026 13:45', 'Sunita Rawat', 'मुख्य अतिथि', 'W/O Mohan Rawat', '38', 'F', 'भारत']);
    expect(row).toContain('XXXX XXXX 1234');
    expect(row).toContain('2'); // two people with her
    expect(row).toContain('तीर्थ यात्रा');
    expect(row.at(-1)).toBe('(10-11-2026)'); // still staying: the expected departure, in brackets
  });
  it('every person in the room has a line (D-60): the main guest is marked, a companion says who they are with', () => {
    const kid = registerRow('police', { ...e, serial: 2, name: 'Aarav Rawat', careOf: '', birthYear: null, age: 9, idType: '', idNumber: '',
      party: { main: false, with: 'Sunita Rawat', relation: 'child', child: true } }, 'en', '2026-11-08');
    expect(kid.slice(0, 6)).toEqual(['2', '08-11-2026 13:45', 'Aarav Rawat', 'Child, with Sunita Rawat', '', '9']);
    expect(kid[12]).toBe(''); // persons with them: counted on the main guest's line only
    expect(registerRow('guest', { ...e, party: { main: false, with: 'Sunita Rawat', relation: 'spouse', child: false } }, 'hi', '2026-11-08')[4]).toBe('पति / पत्नी, Sunita Rawat के साथ');
  });
  it('CSV opens in Excel with Hindi, and a formula is never a formula', () => {
    const csv = toCsv(['नाम', 'Room'], [['=HYPERLINK("x")', '204'], ['a,b', '1']]);
    expect(csv.startsWith('﻿')).toBe(true);
    expect(csv).toContain(`"'=HYPERLINK(""x"")",204`);
    expect(csv).toContain('"a,b",1');
  });
});

describe('foreign guests', () => {
  const passport = { type: 'passport' as const, masked: 'XXXXX1234', passport: { number: 'Z1231234', country: 'GBR', expires: '2030-01-01' } };
  const formC = { birthDate: '1985-01-01', passportIssuedAt: 'London', passportIssuedOn: '2020-01-01', arrivedIndiaOn: '2026-11-01', portOfArrival: 'Delhi airport', addressAbroad: '12 High St, Leeds' };
  it('need a passport and Form C, and a visa unless from Nepal or Bhutan', () => {
    const reg = (r: object) => RegistrationInput.parse(r);
    expect(foreignGuestProblem(reg({ nationality: 'GBR' }), passport)).toMatch(/Form C/);
    expect(foreignGuestProblem(reg({ nationality: 'GBR', formC }), passport)).toMatch(/visa/);
    expect(foreignGuestProblem(reg({ nationality: 'GBR', formC: { ...formC, visaNumber: 'v1', visaType: 'e_tourist', visaExpires: '2027-01-01' } }), passport)).toBeNull();
    expect(foreignGuestProblem(reg({ nationality: 'NPL', formC }), passport)).toBeNull();
    expect(foreignGuestProblem(reg({ nationality: 'GBR', formC }), { type: 'aadhaar', masked: 'XXXX XXXX 1234' })).toMatch(/passport/);
    expect(foreignGuestProblem(reg({}), { type: 'aadhaar', masked: 'XXXX XXXX 1234' })).toBeNull();
  });
  it('the walk-in refuses a full number in the masked field and a passport without details', () => {
    const base = { roomId: crypto.randomUUID(), guest: { name: 'Anna Eriksson', phone: '9837012345' }, nights: 1, adults: 1, children: 0, plan: 'EP', consent: { registration: true } };
    expect(WalkInInput.safeParse({ ...base, idProof: { type: 'passport', masked: 'XXXXX1234' } }).success).toBe(false);
    expect(WalkInInput.safeParse({ ...base, idProof: { type: 'aadhaar', masked: '234123412346' } }).success).toBe(false);
    expect(WalkInInput.safeParse({ ...base, idProof: passport }).success).toBe(true);
  });
});
