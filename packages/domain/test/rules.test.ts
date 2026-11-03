import { describe, expect, it } from 'vitest';
import {
  accessMode, AddStaffInput, applyRate, assignableRoles, canManageStaff, canOpen, divRound, financialYear, formatInvoiceNo, formatKey,
  generateKey, gstinCheckChar, isEmail, isValidAadhaar, isValidGstin, isValidInvoiceNo, isValidKey, isValidSlug, keyBody, LoginInput,
  maskAadhaar, normaliseMobile, parseLoginId, roleCanOpen, roundToRupee, trialEnd, verhoeffDigit, verhoeffValid,
} from '../src/index.js';

describe('money', () => {
  it('rounds half away from zero, symmetric for negatives', () => {
    expect(divRound(5, 10)).toBe(1); expect(divRound(4, 10)).toBe(0); expect(divRound(-5, 10)).toBe(-1); expect(divRound(-4, 10)).toBe(0);
    expect(applyRate(100, 250)).toBe(3); expect(applyRate(-100, 250)).toBe(-3);
    expect(roundToRupee(429_976)).toEqual([430_000, 24]); expect(roundToRupee(429_949)).toEqual([429_900, -49]);
  });
  it('refuses fractional paise', () => expect(() => applyRate(10.5, 500)).toThrow(RangeError));
});

describe('invoice numbers', () => {
  it('financial year runs April to March', () => {
    expect(financialYear('2026-10-30')).toBe('26-27'); expect(financialYear('2027-03-31')).toBe('26-27');
    expect(financialYear('2027-04-01')).toBe('27-28'); expect(financialYear('2099-04-01')).toBe('99-00');
  });
  it('formats within the 16-character legal limit', () => {
    expect(formatInvoiceNo('PR', '2026-10-30', 418)).toBe('PR/26-27/0418');
    expect(formatInvoiceNo('ABCD', '2026-10-30', 12345)).toBe('ABCD/26-27/12345'); // exactly 16
    // A 5-letter prefix leaves room for 9,999 invoices a year; the 10,000th would break the legal limit.
    expect(formatInvoiceNo('ABCDE', '2026-10-30', 9999)).toBe('ABCDE/26-27/9999');
    expect(() => formatInvoiceNo('ABCDE', '2026-10-30', 10000)).toThrow(/longer than 16/);
    expect(() => formatInvoiceNo('pr', '2026-10-30', 1)).toThrow(); expect(() => formatInvoiceNo('PR', '2026-10-30', 0)).toThrow();
    expect(isValidInvoiceNo('PR/26-27/0418')).toBe(true); expect(isValidInvoiceNo('PR 26')).toBe(false);
  });
});

describe('Aadhaar', () => {
  it('accepts numbers that pass Verhoeff (values from an independent implementation)', () => {
    for (const n of ['498112374524', '2345 6789 0124', '9999-0000-1119']) expect(isValidAadhaar(n)).toBe(true);
  });
  it('rejects a single wrong digit, swapped digits, leading 0/1 and wrong length', () => {
    expect(isValidAadhaar('498112374525')).toBe(false); expect(isValidAadhaar('948112374524')).toBe(false);
    expect(isValidAadhaar('123456789012')).toBe(false); expect(isValidAadhaar('49811237452')).toBe(false); expect(isValidAadhaar('abcd')).toBe(false);
  });
  it('generates check digits that validate', () => {
    for (let i = 0; i < 200; i++) { const b = String(2e10 + i * 7919); expect(verhoeffValid(b + verhoeffDigit(b))).toBe(true); }
  });
  it('only the masked form is ever produced', () => {
    expect(maskAadhaar('4981 1237 4524')).toBe('XXXX XXXX 4524'); expect(() => maskAadhaar('123')).toThrow();
  });
});

describe('GSTIN', () => {
  it('matches the published sample and our demo hotels', () => {
    expect(gstinCheckChar('27AAPFU0939F1Z')).toBe('V');
    expect(isValidGstin('27AAPFU0939F1ZV')).toBe(true); expect(isValidGstin(' 05aahfp2210l1zh ')).toBe(true);
  });
  it('rejects a wrong check character, bad format or unknown state', () => {
    expect(isValidGstin('27AAPFU0939F1ZW')).toBe(false); expect(isValidGstin('27AAPFU0939F1Z')).toBe(false); expect(isValidGstin('25AAPFU0939F1ZV')).toBe(false);
  });
});

describe('contacts', () => {
  it('normalises Indian mobiles the way people type them', () => {
    for (const s of ['9837011223', '98370 11223', '+91 98370-11223', '09837011223', '919837011223']) expect(normaliseMobile(s)).toBe('9837011223');
    for (const s of ['5837011223', '983701122', '98370112233', '']) expect(normaliseMobile(s)).toBeNull();
  });
  it('emails and login ids', () => {
    expect(isEmail('negi@pineridge.in')).toBe(true); expect(isEmail('negi@pineridge')).toBe(false); expect(isEmail('a b@x.in')).toBe(false);
    expect(parseLoginId(' Negi@PineRidge.in ')).toEqual({ kind: 'email', value: 'negi@pineridge.in' });
    expect(parseLoginId('+91 98370 00001')).toEqual({ kind: 'mobile', value: '9837000001' });
    expect(parseLoginId('12345')).toBeNull();
  });
});

describe('activation keys', () => {
  it('generated keys validate and a single typo is caught', () => {
    let seed = 1; const rnd = (n: number) => Uint8Array.from({ length: n }, () => (seed = (seed * 1103515245 + 12345) % 2147483648) % 256);
    for (let i = 0; i < 100; i++) {
      const k = generateKey(rnd); expect(k).toMatch(/^PHN-[A-Z2-9]{4}(-[A-Z2-9]{4}){3}$/); expect(isValidKey(k)).toBe(true);
      const b = keyBody(k), j = i % 15, alt = b[j] === 'A' ? 'B' : 'A';
      expect(isValidKey(b.slice(0, j) + alt + b.slice(j + 1))).toBe(false);
    }
  });
  it('typed keys are cleaned: lower case, spaces, no prefix, no 0/O/1/I', () => {
    expect(keyBody('phn abcd-efgh 0O1I')).toBe('ABCDEFGH'); expect(formatKey('ABCDEFGH')).toBe('PHN-ABCD-EFGH');
  });
});

describe('access', () => {
  it('plan and role combine', () => {
    expect(canOpen('rooms', 'owner', 'pos')).toBe(false); expect(canOpen('both', 'hksup', 'hk')).toBe(true);
    expect(canOpen('both', 'hksup', 'desk')).toBe(false); expect(canOpen('both', 'hksup', 'kds')).toBe(false);
    expect(roleCanOpen('housekeeper', 'staffapp')).toBe(true); expect(roleCanOpen('housekeeper', 'hk')).toBe(false);
    expect(roleCanOpen('owner', 'admin')).toBe(true); expect(roleCanOpen('manager', 'admin')).toBe(false);
  });
  it('only owners manage staff, and nobody can be made owner', () => {
    expect(canManageStaff('owner')).toBe(true); expect(canManageStaff('manager')).toBe(false);
    expect(assignableRoles()).not.toContain('owner');
  });
  it('7-day trial, then view-only; paying restores', () => {
    const start = new Date('2026-10-30T10:00:00+05:30'), end = trialEnd(start);
    expect(accessMode({ status: 'trial', trialEndsAt: end }, new Date('2026-11-06T09:59:00+05:30'))).toEqual({ mode: 'full' });
    expect(accessMode({ status: 'trial', trialEndsAt: end }, new Date('2026-11-06T10:01:00+05:30'))).toEqual({ mode: 'read_only', reason: 'trial_ended' });
    expect(accessMode({ status: 'active', validUntil: new Date('2027-10-30') }, new Date('2026-11-10'))).toEqual({ mode: 'full' });
    expect(accessMode({ status: 'suspended' }, new Date())).toEqual({ mode: 'read_only', reason: 'suspended' });
  });
  it('web addresses', () => {
    for (const s of ['pineridge', 'doon-dhaba', 'abc']) expect(isValidSlug(s)).toBe(true);
    for (const s of ['admin', 'ab', '-abc', 'abc-', 'a--b', 'Pine', 'pine_ridge', 'x'.repeat(31)]) expect(isValidSlug(s)).toBe(false);
  });
});

describe('input schemas', () => {
  it('login accepts mobile or email and rejects junk', () => {
    expect(LoginInput.parse({ id: '+91 98370-00001', password: 'x' }).id).toEqual({ kind: 'mobile', value: '9837000001' });
    expect(LoginInput.safeParse({ id: '12345', password: 'x' }).success).toBe(false);
    expect(LoginInput.safeParse({ id: 'a@b.in', password: '' }).success).toBe(false);
  });
  it('add staff: name, valid mobile, never owner', () => {
    expect(AddStaffInput.parse({ name: 'Pushpa Negi', mobile: '98370 55555', role: 'housekeeper' }).mobile).toBe('9837055555');
    expect(AddStaffInput.safeParse({ name: 'P', mobile: '9837055555', role: 'housekeeper' }).success).toBe(false);
    expect(AddStaffInput.safeParse({ name: 'Pushpa', mobile: '58370 55555', role: 'housekeeper' }).success).toBe(false);
    expect(AddStaffInput.safeParse({ name: 'Pushpa', mobile: '9837055555', role: 'owner' }).success).toBe(false);
  });
});
