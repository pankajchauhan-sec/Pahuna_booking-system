/** Money and dates as people read them in India: ₹3,900 and ₹1,23,456.50; "4 Nov" / "4 नव॰". Amounts are always paise. */
import type { LocalDate } from '@pahuna/domain';

const whole = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 0 });
const exact = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', minimumFractionDigits: 2, maximumFractionDigits: 2 });
const plain = new Intl.NumberFormat('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** ₹3,900 (paise shown only when there are any). */
export const inr = (paise: number) => (paise % 100 ? exact : whole).format(paise / 100);
/** ₹3,900.00, for invoices and tax amounts. */
export const inr2 = (paise: number) => exact.format(paise / 100);
/** 3,900.00 without the symbol, for invoice columns. */
export const num2 = (paise: number) => plain.format(paise / 100);

/** What staff type in a rupee box ("3900", "3,900.50") → paise, or null if it isn't an amount. */
export function toPaise(input: string): number | null {
  const s = input.replace(/[₹,\s]/g, '');
  if (!/^\d{1,8}(\.\d{1,2})?$/.test(s)) return null;
  return Math.round(Number(s) * 100);
}
export const rupeesText = (paise: number) => (paise % 100 ? (paise / 100).toFixed(2) : String(paise / 100));

const loc = (lang: string) => (lang === 'hi' ? 'hi-IN' : 'en-IN');
const asDate = (d: LocalDate) => new Date(`${d}T00:00:00Z`);
/** 4 Nov */
export const fmtDay = (d: LocalDate, lang: string) => asDate(d).toLocaleDateString(loc(lang), { day: 'numeric', month: 'short', timeZone: 'UTC' });
/** Wed, 4 Nov */
export const fmtDayW = (d: LocalDate, lang: string) => asDate(d).toLocaleDateString(loc(lang), { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' });
/** 04/11/2026, as printed on invoices. */
export const fmtDoc = (d: LocalDate) => d.split('-').reverse().join('/');
/** 14:05 in India. */
export const fmtTime = (iso: string, lang: string) => new Date(iso).toLocaleTimeString(loc(lang), { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Kolkata' });
