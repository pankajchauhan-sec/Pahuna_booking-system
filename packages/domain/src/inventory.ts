/**
 * Stock (point 7 of the market list): what the kitchen has, what each dish uses, and what is running low.
 *
 * Quantities are whole thousandths of the item's unit ("milli"), like money in paise: 1.5 kg is 1500, 250 ml in a
 * litre item is 250, 12 pieces is 12000. No floating point anywhere. A dish's recipe says how much of each item one
 * portion uses; when the dish's KOT goes to the kitchen, the database takes that much off (the food is being made).
 * Purchases add, wastage takes off, a count sets the shelf to what was counted.
 */
import { z } from 'zod';
import type { Check } from './validation.js';

export const STOCK_UNITS = ['kg', 'g', 'l', 'ml', 'pcs', 'pkt', 'dozen'] as const;
export type StockUnit = (typeof STOCK_UNITS)[number];
export const STOCK_UNIT_LABEL: Record<StockUnit, { en: string; hi: string }> = {
  kg: { en: 'kg', hi: 'किलो' }, g: { en: 'g', hi: 'ग्राम' }, l: { en: 'litre', hi: 'लीटर' }, ml: { en: 'ml', hi: 'मि.ली.' },
  pcs: { en: 'pcs', hi: 'नग' }, pkt: { en: 'packet', hi: 'पैकेट' }, dozen: { en: 'dozen', hi: 'दर्जन' },
};

/** Ways stock changes. `use` is only made by the database, from a dish's recipe when its KOT is sent. */
export const STOCK_MOVES = ['purchase', 'waste', 'count', 'use'] as const;
export type StockMove = (typeof STOCK_MOVES)[number];

/** Largest quantity in one move or on a shelf: 10 lakh units (1,000,000,000 milli). */
export const STOCK_QTY_MAX_MILLI = 1_000_000_000;

/** "1.5" or "1,500.250" → 1500 / 1500250 milli; null if it isn't a quantity with at most 3 decimals. */
export function parseQty(text: string): number | null {
  const t = text.replace(/,/g, '').trim();
  if (!/^\d{1,7}(\.\d{0,3})?$/.test(t)) return null;
  const [w, f = ''] = t.split('.');
  return Number(w) * 1000 + Number(f.padEnd(3, '0'));
}
/** 1500 → "1.5", 12000 → "12", -250 → "-0.25". */
export function showQty(milli: number): string {
  const sign = milli < 0 ? '-' : '', a = Math.abs(Math.round(milli));
  const w = Math.floor(a / 1000), f = String(a % 1000).padStart(3, '0').replace(/0+$/, '');
  return `${sign}${w.toLocaleString('en-IN')}${f ? `.${f}` : ''}`;
}

const zMilli = (min = 1) => z.number().int().min(min).max(STOCK_QTY_MAX_MILLI);
const name = z.string().trim().min(2, 'Enter a name').max(60);

export const StockItemInput = z.object({
  nameEn: name, nameHi: z.string().trim().max(60).default(''),
  unit: z.enum(STOCK_UNITS),
  /** At or below this, the item is "running low" (0: never). */
  lowAtMilli: zMilli(0).default(0),
}).strict();
export type StockItemInput = z.infer<typeof StockItemInput>;

/** One dish's whole recipe: what one portion uses. An empty list means the dish uses no tracked stock. */
export const RecipeInput = z.object({
  lines: z.array(z.object({ stockItemId: z.string().uuid(), qtyMilli: zMilli(1).max(100_000_000) })).max(30)
    .refine(l => new Set(l.map(x => x.stockItemId)).size === l.length, 'An item is in the recipe twice'),
}).strict();
export type RecipeInput = z.infer<typeof RecipeInput>;

/**
 * A purchase (adds; with what it cost, before GST), wastage (takes off, with why), or a count (the shelf really has
 * this much now; the difference is recorded).
 */
export const StockMoveInput = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('purchase'), stockItemId: z.string().uuid(), qtyMilli: zMilli(1), costPaise: z.number().int().min(0).max(100_000_000).default(0),
    note: z.string().trim().max(120).default('') }).strict(),
  z.object({ kind: z.literal('waste'), stockItemId: z.string().uuid(), qtyMilli: zMilli(1), note: z.string().trim().min(2, 'Say why').max(120) }).strict(),
  z.object({ kind: z.literal('count'), stockItemId: z.string().uuid(), countedMilli: zMilli(0), note: z.string().trim().max(120).default('') }).strict(),
]);
export type StockMoveInput = z.infer<typeof StockMoveInput>;

/** Running low: a limit is set and the shelf is at or under it. */
export const isLow = (onHandMilli: number, lowAtMilli: number) => lowAtMilli > 0 && onHandMilli <= lowAtMilli;

/** Who may change items and recipes (the kitchen records purchases, wastage and counts only). */
export const STOCK_EDITORS = ['owner', 'manager'] as const;

/**
 * A quantity typed on a screen: "1.5" → 1500 milli. Blank is "required", or 0 when `blankIsZero` (a limit).
 * `positive`: more than 0 (a purchase, wastage, a recipe line); a count may be 0.
 */
export function checkQty(text: string, o: { positive?: boolean; blankIsZero?: boolean } = {}): Check<number> {
  if (!text.trim()) return o.blankIsZero ? { ok: true, value: 0 } : { ok: false, code: 'required' };
  const v = parseQty(text);
  if (v === null || v > STOCK_QTY_MAX_MILLI) return { ok: false, code: 'qty' };
  if (o.positive && v === 0) return { ok: false, code: 'qty_zero' };
  return { ok: true, value: v };
}
