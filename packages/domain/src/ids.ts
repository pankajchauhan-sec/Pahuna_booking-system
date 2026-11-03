/**
 * Identity numbers: Aadhaar (Verhoeff checksum, stored masked only) and GSTIN (mod-36 check character).
 */

// ---- Aadhaar --------------------------------------------------------------------------------------
const D = [
  [0, 1, 2, 3, 4, 5, 6, 7, 8, 9], [1, 2, 3, 4, 0, 6, 7, 8, 9, 5], [2, 3, 4, 0, 1, 7, 8, 9, 5, 6], [3, 4, 0, 1, 2, 8, 9, 5, 6, 7],
  [4, 0, 1, 2, 3, 9, 5, 6, 7, 8], [5, 9, 8, 7, 6, 0, 4, 3, 2, 1], [6, 5, 9, 8, 7, 1, 0, 4, 3, 2], [7, 6, 5, 9, 8, 2, 1, 0, 4, 3],
  [8, 7, 6, 5, 9, 3, 2, 1, 0, 4], [9, 8, 7, 6, 5, 4, 3, 2, 1, 0],
];
const Pm = [
  [0, 1, 2, 3, 4, 5, 6, 7, 8, 9], [1, 5, 7, 6, 2, 8, 3, 0, 9, 4], [5, 8, 0, 3, 7, 9, 6, 1, 4, 2], [8, 9, 1, 6, 0, 4, 3, 5, 2, 7],
  [9, 4, 5, 3, 1, 2, 6, 8, 7, 0], [4, 2, 8, 6, 5, 7, 3, 9, 0, 1], [2, 7, 9, 3, 8, 0, 6, 4, 1, 5], [7, 0, 4, 6, 9, 1, 3, 2, 5, 8],
];
const INV = [0, 4, 3, 2, 1, 5, 6, 7, 8, 9];

/** True if the digit string passes the Verhoeff check (last digit is the check digit). */
export function verhoeffValid(digits: string): boolean {
  if (!/^\d+$/.test(digits)) return false;
  let c = 0;
  [...digits].reverse().forEach((ch, i) => { c = D[c]![Pm[i % 8]![Number(ch)]!]!; });
  return c === 0;
}

/** Check digit to append to a digit string. */
export function verhoeffDigit(digits: string): number {
  let c = 0;
  [...digits].reverse().forEach((ch, i) => { c = D[c]![Pm[(i + 1) % 8]![Number(ch)]!]!; });
  return INV[c]!;
}

export const aadhaarDigits = (input: string) => input.replace(/[\s-]/g, '');

/** 12 digits, does not start with 0 or 1, and passes Verhoeff. */
export function isValidAadhaar(input: string): boolean {
  const d = aadhaarDigits(input);
  return /^[2-9]\d{11}$/.test(d) && verhoeffValid(d);
}

/** The only form we ever store or show: XXXX XXXX 1234. */
export function maskAadhaar(input: string): string {
  const d = aadhaarDigits(input);
  if (!/^\d{12}$/.test(d)) throw new RangeError('Aadhaar must have 12 digits');
  return `XXXX XXXX ${d.slice(8)}`;
}

// ---- GSTIN ----------------------------------------------------------------------------------------
const GA = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ';
export const GSTIN_RE = /^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;

export function gstinCheckChar(first14: string): string {
  let s = 0;
  for (let i = 0; i < 14; i++) {
    const p = GA.indexOf(first14[i]!) * (i % 2 ? 2 : 1);
    s += Math.floor(p / 36) + (p % 36);
  }
  return GA[(36 - (s % 36)) % 36]!;
}

export const normaliseGstin = (g: string) => g.trim().toUpperCase();

export function isValidGstin(input: string): boolean {
  const g = normaliseGstin(input);
  return GSTIN_RE.test(g) && STATE_NAMES[g.slice(0, 2)] !== undefined && gstinCheckChar(g.slice(0, 14)) === g[14];
}
export const gstinStateCode = (g: string) => normaliseGstin(g).slice(0, 2);
export const gstinPan = (g: string) => normaliseGstin(g).slice(2, 12);

/** GST state codes (CBIC). */
export const STATE_NAMES: Record<string, string> = {
  '01': 'Jammu and Kashmir', '02': 'Himachal Pradesh', '03': 'Punjab', '04': 'Chandigarh', '05': 'Uttarakhand', '06': 'Haryana',
  '07': 'Delhi', '08': 'Rajasthan', '09': 'Uttar Pradesh', '10': 'Bihar', '11': 'Sikkim', '12': 'Arunachal Pradesh', '13': 'Nagaland',
  '14': 'Manipur', '15': 'Mizoram', '16': 'Tripura', '17': 'Meghalaya', '18': 'Assam', '19': 'West Bengal', '20': 'Jharkhand',
  '21': 'Odisha', '22': 'Chhattisgarh', '23': 'Madhya Pradesh', '24': 'Gujarat', '26': 'Dadra and Nagar Haveli and Daman and Diu',
  '27': 'Maharashtra', '29': 'Karnataka', '30': 'Goa', '31': 'Lakshadweep', '32': 'Kerala', '33': 'Tamil Nadu', '34': 'Puducherry',
  '35': 'Andaman and Nicobar Islands', '36': 'Telangana', '37': 'Andhra Pradesh', '38': 'Ladakh', '97': 'Other Territory', '99': 'Centre Jurisdiction',
};
