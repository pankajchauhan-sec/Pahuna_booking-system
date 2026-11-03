/** Contact details as people actually type them. */

/**
 * Indian mobile number → 10 digits, or null. Accepts "+91 98370-11223", "09837011223", "98370 11223".
 * Must start with 6, 7, 8 or 9.
 */
export function normaliseMobile(input: string): string | null {
  let d = input.replace(/\D/g, '');
  if (d.length === 12 && d.startsWith('91')) d = d.slice(2);
  else if (d.length === 11 && d.startsWith('0')) d = d.slice(1);
  return /^[6-9]\d{9}$/.test(d) ? d : null;
}

export const formatMobile = (d: string) => (d.length === 10 ? `${d.slice(0, 5)} ${d.slice(5)}` : d);

const EMAIL_RE = /^[^\s@]+@[^\s@.]+(?:\.[^\s@.]+)*\.[a-z]{2,}$/i;
export const normaliseEmail = (e: string) => e.trim().toLowerCase();
export const isEmail = (e: string) => e.length <= 254 && EMAIL_RE.test(e.trim());

/** A login identifier is either an email or a mobile number. */
export type LoginId = { kind: 'email'; value: string } | { kind: 'mobile'; value: string };
export function parseLoginId(input: string): LoginId | null {
  const s = input.trim();
  if (/[a-z@]/i.test(s)) return isEmail(s) ? { kind: 'email', value: normaliseEmail(s) } : null;
  const m = normaliseMobile(s);
  return m ? { kind: 'mobile', value: m } : null;
}
