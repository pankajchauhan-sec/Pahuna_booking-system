/**
 * Controls (S6): approvals by a manager's PIN, discounts, moving a charge to another folio, credit notes, cash shifts
 * and companies on credit (city ledger with TDS). Schemas shared by the API and the screens.
 */
import { z } from 'zod';
import { zIndianPhone, zPersonName, zText } from './validation.js';
import { CHARGE_CODES, type ChargeCode } from './gst.js';
import { isValidGstin } from './ids.js';
import type { Role } from './access.js';

/** People who approve. A manager or the owner doing it themselves approves it by doing it. */
export const APPROVERS: Role[] = ['owner', 'manager'];
export const APPROVAL_ACTIONS = ['folio.reverse', 'folio.discount', 'folio.transfer', 'pos.discount', 'pos.cancel_sent', 'document.credit_note', 'shift.variance', 'pos.reprint', 'pos.refund', 'pos.credit', 'stay.room_move'] as const;
export type ApprovalAction = (typeof APPROVAL_ACTIONS)[number];
/** Sent with the request when someone else approves: their PIN, typed on this screen. */
export const ApprovalInput = z.object({ approverId: z.string().uuid(), pin: z.string().regex(/^\d{4}$/, 'A PIN has 4 digits') });
export type ApprovalInput = z.infer<typeof ApprovalInput>;
const Reason = z.string().trim().min(3, 'Say why, in a few words').max(200);
const Money = z.number().int().min(100, 'At least ₹1').max(100_000_000);

export const DiscountInput = z.object({
  chargeCode: z.string().refine((c): c is ChargeCode => c in CHARGE_CODES, 'Pick what the discount is on'),
  amountPaise: Money, reason: Reason, approval: ApprovalInput.optional(),
});
export const TransferInput = z.object({ toStayId: z.string().uuid('Pick the room'), reason: Reason, approval: ApprovalInput.optional() });
export const ReverseWithApproval = z.object({ reason: Reason, approval: ApprovalInput.optional() });
export const CreditNoteInput = z.object({ reason: Reason, approval: ApprovalInput.optional() });
export const PosDiscountInput = z.object({ amountPaise: z.number().int().min(0).max(100_000_000), reason: z.string().trim().max(200).default(''), approval: ApprovalInput.optional() })
  .refine(d => d.amountPaise === 0 || d.reason.length >= 3, { message: 'Say why, in a few words', path: ['reason'] });
export const CancelSentInput = z.object({ reason: Reason, approval: ApprovalInput.optional() });
/**
 * A refund of a settled restaurant bill (D-66): some or all of its items, by quantity. A credit note from the credit-note
 * series records it, the money goes back by the mode chosen, and a manager approves with their PIN.
 */
export const PosRefundInput = z.object({
  items: z.array(z.object({ lineId: z.string().uuid(), qty: z.number().int().min(1).max(99) })).min(1, 'Pick the items to refund').max(60),
  mode: z.enum(['cash', 'upi', 'card']),
  reason: Reason,
  approval: ApprovalInput.optional(),
});
export type PosRefundInput = z.infer<typeof PosRefundInput>;

/** Indian notes and coins, largest first, for counting the drawer. */
export const DENOMINATIONS = [500, 200, 100, 50, 20, 10, 5, 2, 1] as const;
export const Counts = z.partialRecord(z.enum(DENOMINATIONS.map(String) as [string, ...string[]]), z.number().int().min(0).max(10_000));
export const countPaise = (counts: Partial<Record<string, number>>) => Object.entries(counts).reduce((a, [d, n]) => a + Number(d) * 100 * (n ?? 0), 0);
export const ShiftOpenInput = z.object({ openingPaise: z.number().int().min(0).max(100_000_000) });
export const ShiftCloseInput = z.object({ counts: Counts, note: z.string().trim().max(200).default(''), approval: ApprovalInput.optional() });

export const CompanyInput = z.object({
  name: zText(100, 2),
  gstin: z.string().trim().toUpperCase().refine(g => g === '' || isValidGstin(g), 'This GSTIN is not valid').default(''),
  address: z.string().trim().max(200).default(''),
  /** The person to call at the company (D-95): their name and phone, both needed. */
  contactName: zPersonName(),
  contactPhone: zIndianPhone,
  creditLimitPaise: z.number().int().min(0).max(1_000_000_000).default(0),
  tdsBp: z.number().int().min(0).max(3000).default(200),
});
export type CompanyInput = z.infer<typeof CompanyInput>;
/** A company pays: the money received, and the TDS it deducted (shown on its Form 16A; claimed by the hotel). */
export const CompanyPaymentInput = z.object({
  amountPaise: z.number().int().min(0).max(1_000_000_000), tdsPaise: z.number().int().min(0).max(1_000_000_000).default(0),
  mode: z.enum(['cash', 'upi', 'card', 'bank']), reference: zText(60).default(''),
}).refine(p => p.amountPaise + p.tdsPaise > 0, 'Enter the amount received');
/** TDS a company usually deducts on a bill: tds_bp of the value before GST, to the rupee. */
export const tdsOn = (taxablePaise: number, bp: number) => Math.round((taxablePaise * bp) / 10_000 / 100) * 100;
