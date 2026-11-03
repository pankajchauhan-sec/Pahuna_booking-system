/**
 * Money is always integer paise. Rates are basis points (1% = 100 bp).
 * No floats ever touch an amount.
 */
export type Paise = number;
export type BasisPoints = number;

export function assertPaise(v: number, what = 'amount'): asserts v is Paise {
  if (!Number.isSafeInteger(v)) throw new RangeError(`${what} must be a whole number of paise, got ${v}`);
}

/** Divide and round half away from zero, so a credit note mirrors its invoice exactly. */
export function divRound(numerator: number, denominator: number): number {
  if (denominator <= 0) throw new RangeError('denominator must be positive');
  const sign = numerator < 0 ? -1 : 1;
  const n = Math.abs(numerator);
  const q = Math.floor(n / denominator);
  const r = n - q * denominator;
  const v = sign * (r * 2 >= denominator ? q + 1 : q);
  return v === 0 ? 0 : v; // never -0: it would print as "−₹0.00" on a credit note
}

/** Tax on a value at a rate, rounded to the paisa. */
export function applyRate(value: Paise, rate: BasisPoints): Paise {
  assertPaise(value);
  return divRound(value * rate, 10_000);
}

/** Round to whole rupees (half away from zero) and return [rounded, roundOff]. */
export function roundToRupee(value: Paise): [Paise, Paise] {
  const rounded = divRound(value, 100) * 100;
  return [rounded, rounded - value];
}

export const rupees = (r: number): Paise => {
  const p = Math.round(r * 100);
  assertPaise(p);
  return p;
};

const inr = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', minimumFractionDigits: 2 });
export const formatINR = (p: Paise): string => inr.format(p / 100);
