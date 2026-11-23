/**
 * Front desk money (S16): moving an in-house guest to another room, splitting one folio into several invoices at
 * checkout, and a group's master folio. Pure rules; the API loads rows and writes. GST is never worked out here:
 * each bill goes through billFor() (and so computeTax) on its own lines, exactly like a one-bill checkout.
 */
import { z } from 'zod';
import type { ChargeCode } from './gst.js';
import { ApprovalInput } from './controls.js';
import { BillTo, PaymentInput } from './schemas.js';
import { isRoomCharge, PAY_MODES, type FolioLine, type PayMode } from './stay.js';

// ---- room move ------------------------------------------------------------------------------------
export type RateChoice = 'same_type' | 'keep_rate' | 'new_rate';
/**
 * A move to a room of the same type needs nobody's approval. To another type the desk chooses: keep the old price (an
 * upgrade at the same price) or the new type's list price from tonight; either needs a manager.
 */
export function moveRule(fromTypeId: string, toTypeId: string, keepRate: boolean, oldRatePaise: number, newTypeRatePaise: number | null):
  { choice: RateChoice; needsApproval: boolean; ratePaise: number } | { error: 'plan_not_offered' } {
  if (fromTypeId === toTypeId) return { choice: 'same_type', needsApproval: false, ratePaise: oldRatePaise };
  if (keepRate) return { choice: 'keep_rate', needsApproval: true, ratePaise: oldRatePaise };
  if (newTypeRatePaise == null) return { error: 'plan_not_offered' };
  return { choice: 'new_rate', needsApproval: true, ratePaise: newTypeRatePaise };
}
export const RoomMoveInput = z.object({
  toRoomId: z.string().uuid('Pick the room'),
  /** Only for another room type: true keeps the old price, false applies the new type's price from tonight. */
  keepRate: z.boolean().default(true),
  reason: z.string().trim().max(200).default(''),
  approval: ApprovalInput.optional(),
});
export type RoomMoveInput = z.infer<typeof RoomMoveInput>;

// ---- split bill -----------------------------------------------------------------------------------
/** How the desk picks a whole kind of charge for a bill: the room (with extra bed), food, bar, laundry. */
export const SPLIT_CATEGORIES = ['room', 'food', 'bar', 'laundry'] as const;
export type SplitCategory = (typeof SPLIT_CATEGORIES)[number];
export function categoryOf(code: ChargeCode): SplitCategory {
  if (isRoomCharge(code) || code === 'EXTRA_BED') return 'room';
  if (code === 'LIQUOR') return 'bar';
  if (code === 'LAUNDRY') return 'laundry';
  return 'food';
}
export const MAX_BILLS = 4;
const BillNo = z.number().int().min(0).max(MAX_BILLS - 1);

export interface SplitPlan {
  bills: number;
  /** A whole category to a bill (index from 0: bill A, B, …). Room nights still to post follow 'room'. */
  categories: Partial<Record<SplitCategory, number>>;
  /** One line to a bill: a charge, a discount, or an advance/payment. Wins over its category. */
  lines: Record<string, number>;
}

/** Discounts sit with the charges they come off: a room discount with the room nights, others with their own code. */
const family = (c: ChargeCode) => (isRoomCharge(c) ? 'ROOM' : c);

export type SplitResult<T> = { ok: true; bills: T[][] } | { ok: false; code: 'bad_bill' | 'empty_bill' | 'discount_split'; bill: number; message: string };

/**
 * Shares out a folio's lines between the bills. Unassigned charges, discounts and payments go to bill A (index 0);
 * a correction (reversal) goes with the line it undoes. Each bill needs a charge still standing, and a discount must
 * go to a bill that holds at least as much of what it is on.
 */
export function splitLines<T extends FolioLine>(lines: T[], plan: SplitPlan): SplitResult<T> {
  const bills: T[][] = Array.from({ length: plan.bills }, () => []);
  const where = new Map<string, number>();
  const pick = (l: T): number => {
    if (l.kind === 'reversal') return where.get(l.reversesId!) ?? 0;
    const own = plan.lines[l.id];
    if (own !== undefined) return own;
    if ((l.kind === 'charge' || l.kind === 'discount') && l.chargeCode) return plan.categories[categoryOf(l.chargeCode)] ?? 0;
    return 0;
  };
  // Originals first, so a reversal finds where its line went whatever the order.
  for (const l of [...lines.filter(x => x.kind !== 'reversal'), ...lines.filter(x => x.kind === 'reversal')]) {
    const b = pick(l);
    if (!Number.isInteger(b) || b < 0 || b >= plan.bills) return { ok: false, code: 'bad_bill', bill: b, message: `There is no bill ${String.fromCharCode(65 + b)}.` };
    where.set(l.id, b); bills[b]!.push(l);
  }
  for (const [i, bill] of bills.entries()) {
    const reversed = new Set(bill.filter(l => l.kind === 'reversal').map(l => l.reversesId));
    const live = bill.filter(l => l.kind !== 'reversal' && !reversed.has(l.id));
    const name = String.fromCharCode(65 + i);
    if (!live.some(l => l.kind === 'charge')) return { ok: false, code: 'empty_bill', bill: i, message: `Bill ${name} has no charges. Give it something to bill, or use fewer bills.` };
    const charges = new Map<string, number>(), discounts = new Map<string, number>();
    for (const l of live) {
      if (l.kind === 'charge') charges.set(family(l.chargeCode!), (charges.get(family(l.chargeCode!)) ?? 0) + l.amountPaise);
      if (l.kind === 'discount') discounts.set(family(l.chargeCode!), (discounts.get(family(l.chargeCode!)) ?? 0) - l.amountPaise);
    }
    for (const [f, d] of discounts) if (d > (charges.get(f) ?? 0))
      return { ok: false, code: 'discount_split', bill: i, message: `Bill ${name} has a discount larger than what it is on. Put the discount on the bill with those charges.` };
  }
  return { ok: true, bills };
}

/** One bill of a split checkout: who it is made out to, and whether what is left goes to a company's account. */
export const SplitBillInput = z.object({
  /** Null: the guest. A company or another person, with a GSTIN for a B2B invoice. */
  billTo: BillTo.nullable().default(null),
  /** City ledger: what this bill still owes goes to this company's account. */
  companyId: z.string().uuid().nullable().default(null),
  /** When this bill was paid more than it comes to: how the difference is given back. */
  refundMode: z.enum(PAY_MODES as [PayMode, ...PayMode[]]).nullable().default(null),
});
export const SplitCheckoutInput = z.object({
  bills: z.array(SplitBillInput).min(2, 'A split needs at least two bills').max(MAX_BILLS),
  categories: z.partialRecord(z.enum(SPLIT_CATEGORIES), BillNo).default({}),
  lines: z.record(z.string().uuid(), BillNo).default({}),
  /** Money taken now, each on the bill it pays. */
  payments: z.array(PaymentInput.extend({ bill: BillNo })).max(8).default([]),
});
export type SplitCheckoutInput = z.infer<typeof SplitCheckoutInput>;

// ---- group master folio ---------------------------------------------------------------------------
/** What a room of a group sends to the master folio: nothing, its room nights, or every charge. */
export const ROUTES = ['none', 'room', 'all'] as const;
export type Route = (typeof ROUTES)[number];
/** Where a charge posts: the room's own folio, or the group's master folio (only while the master is open). */
export function routeTo(route: Route, chargeCode: ChargeCode, masterOpen: boolean): 'room' | 'master' {
  if (!masterOpen || route === 'none') return 'room';
  if (route === 'all') return 'master';
  return isRoomCharge(chargeCode) ? 'master' : 'room';
}
export const GroupInput = z.object({
  name: z.string().trim().min(2, 'Name the group, like "Sharma wedding"').max(80),
  /** The payer: a company on the books (city ledger possible), or a name with an optional GSTIN. */
  payer: z.object({ companyId: z.string().uuid().nullable().default(null), billTo: BillTo.nullable().default(null) })
    .refine(p => !!p.companyId || !!p.billTo, 'Choose who pays the group bill'),
  routes: z.array(z.object({ stayId: z.string().uuid(), route: z.enum(ROUTES) })).max(60).default([]),
});
export type GroupInput = z.infer<typeof GroupInput>;
export const GroupCheckoutInput = z.object({
  payments: z.array(PaymentInput).max(3).default([]),
  /** City ledger: what is still due goes to the paying company's account. */
  onAccount: z.boolean().default(false),
  refundMode: z.enum(PAY_MODES as [PayMode, ...PayMode[]]).nullable().default(null),
});
