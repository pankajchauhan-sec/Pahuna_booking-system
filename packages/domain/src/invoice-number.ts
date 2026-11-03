/**
 * Invoice numbers: one gap-free series per financial year (Rule 46(b) CGST Rules): at most 16 characters,
 * letters, digits, '-' and '/', unique within the FY. Format: PREFIX/YY-YY/NNNN, e.g. PR/26-27/0418.
 */
import type { LocalDate } from './gst.js';

/** Indian financial year label for a date: 2026-10-30 → "26-27", 2027-03-31 → "26-27", 2027-04-01 → "27-28". */
export function financialYear(date: LocalDate): string {
  const [y, m] = date.split('-').map(Number) as [number, number];
  const start = m >= 4 ? y : y - 1;
  return `${String(start % 100).padStart(2, '0')}-${String((start + 1) % 100).padStart(2, '0')}`;
}

export const INVOICE_NO_MAX = 16;
const PREFIX_RE = /^[A-Z]{1,5}$/;

export function formatInvoiceNo(prefix: string, date: LocalDate, n: number, digits = 4): string {
  if (!PREFIX_RE.test(prefix)) throw new RangeError('Invoice prefix must be 1–5 capital letters');
  if (!Number.isSafeInteger(n) || n < 1) throw new RangeError('Invoice number must be a positive whole number');
  const no = `${prefix}/${financialYear(date)}/${String(n).padStart(digits, '0')}`;
  if (no.length > INVOICE_NO_MAX) throw new RangeError(`Invoice number ${no} is longer than ${INVOICE_NO_MAX} characters`);
  return no;
}

export const isValidInvoiceNo = (s: string) => s.length <= INVOICE_NO_MAX && /^[A-Za-z0-9/-]+$/.test(s);
