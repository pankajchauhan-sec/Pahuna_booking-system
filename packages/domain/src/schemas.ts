/** Input schemas shared by the API and the web app: one definition of every command. */
import { z } from 'zod';
import { assignableRoles, type Role } from './access.js';
import { normaliseMobile, parseLoginId } from './contact.js';
import { isValidGstin } from './ids.js';
import { parseRoomNumbers } from './rooms.js';
import { EXTRA_CHARGES, ID_TYPES, MASKED_ID_RE, MEAL_PLANS, PAY_MODES, UPI_VPA_RE, type PayMode } from './stay.js';

export const LoginInput = z.object({
  id: z.string().trim().min(1, 'Enter your mobile number or email').max(254)
    .transform((v, ctx) => {
      const p = parseLoginId(v);
      if (!p) { ctx.addIssue({ code: 'custom', message: 'Enter a 10-digit mobile number or a complete email' }); return z.NEVER; }
      return p;
    }),
  password: z.string().min(1, 'Enter your password').max(128),
});
export type LoginInput = z.infer<typeof LoginInput>;

export const MobileNumber = z.string().transform((v, ctx) => {
  const m = normaliseMobile(v);
  if (!m) { ctx.addIssue({ code: 'custom', message: 'Mobile number needs 10 digits and must start with 6, 7, 8 or 9' }); return z.NEVER; }
  return m;
});

export const AddStaffInput = z.object({
  name: z.string().trim().min(2, 'Enter their name').max(60).refine(s => /\p{L}.*\p{L}/u.test(s), 'Enter their name'),
  mobile: MobileNumber,
  role: z.enum(assignableRoles() as [Role, ...Role[]]),
});
export type AddStaffInput = z.infer<typeof AddStaffInput>;

export const RemoveStaffInput = z.object({
  reason: z.enum(['left', 'role_change', 'other']),
  reassignTo: z.string().uuid().nullable().optional(),
});
export type RemoveStaffInput = z.infer<typeof RemoveStaffInput>;

/** Passwords people set from the WhatsApp invite: long enough, not a phone number. */
export const NewPassword = z.string().min(8, 'At least 8 characters').max(128)
  .refine(p => !/^\d+$/.test(p), 'Use letters too, not only numbers');

export const PinInput = z.string().regex(/^\d{4}$/, 'PIN has 4 digits');

// ---- front desk (S1) -------------------------------------------------------------------------------
const PersonName = z.string().trim().min(2, 'Enter the full name').max(80).refine(s => /\p{L}.*\p{L}/u.test(s), 'Enter the full name');
const Count = (min: number, max: number) => z.number().int().min(min).max(max);
/** Up to ₹10,00,000 in one line or payment: a typo guard, not a business limit. */
export const Amount = z.number().int('Amount must be in whole paise').min(100, 'Amount must be at least ₹1').max(100_000_000, 'Amount looks too large');

export const IdProof = z.object({ type: z.enum(ID_TYPES), masked: z.string() })
  .refine(p => MASKED_ID_RE[p.type].test(p.masked), 'Send only the masked ID number');

export const PaymentInput = z.object({ mode: z.enum(PAY_MODES as [PayMode, ...PayMode[]]), amountPaise: Amount });
export type PaymentInput = z.infer<typeof PaymentInput>;

export const WalkInInput = z.object({
  roomId: z.string().uuid(),
  guest: z.object({ name: PersonName, phone: MobileNumber, city: z.string().trim().max(60).default('') }),
  idProof: IdProof,
  nights: Count(1, 30),
  adults: Count(1, 12),
  children: Count(0, 12),
  plan: z.enum(MEAL_PLANS),
  // No price here: the room is always sold at the owner's price from Rooms & rates (the server looks it up).
  advance: PaymentInput.nullable().default(null),
  consent: z.object({
    registration: z.literal(true, { errorMap: () => ({ message: 'The guest must agree to the registration record' }) }),
    marketing: z.boolean().default(false),
  }),
});
export type WalkInInput = z.infer<typeof WalkInInput>;

export const ChargeInput = z.object({
  chargeCode: z.enum(EXTRA_CHARGES),
  description: z.string().trim().max(60).default(''),
  quantity: Count(1, 99),
  unitPaise: Amount,
});
export type ChargeInput = z.infer<typeof ChargeInput>;

export const ReverseInput = z.object({ reason: z.string().trim().min(3, 'Say why, in a few words').max(200) });

export const BillTo = z.object({
  name: z.string().trim().min(2, 'Enter the name on the invoice').max(100),
  gstin: z.string().trim().toUpperCase().refine(isValidGstin, 'This GSTIN is not valid. Check the 15 characters.').optional(),
  address: z.string().trim().max(200).default(''),
});
export type BillTo = z.infer<typeof BillTo>;

export const CheckoutInput = z.object({
  payments: z.array(PaymentInput).max(3).default([]),
  billTo: BillTo.nullable().default(null),
  /** When the advance was more than the bill (left early): how the difference is given back. */
  refundMode: z.enum(PAY_MODES as [PayMode, ...PayMode[]]).nullable().default(null),
});
export type CheckoutInput = z.infer<typeof CheckoutInput>;

export const ExtendInput = z.object({ nights: Count(1, 30) });
export const OutOfOrderInput = z.object({ reason: z.string().trim().min(3, 'Say what is wrong, in a few words').max(120).nullable() });

// ---- admin: rooms & rates --------------------------------------------------------------------------
const OptionalAmount = Amount.nullable();
export const RoomTypeInput = z.object({
  nameEn: z.string().trim().min(2, 'Name the room type, like Deluxe').max(40),
  nameHi: z.string().trim().max(40).default(''),
  maxGuests: Count(1, 12),
  rates: z.object({ EP: Amount, CP: OptionalAmount, MAP: OptionalAmount }),
});
export type RoomTypeInput = z.infer<typeof RoomTypeInput>;

export const AddRoomsInput = z.object({
  numbers: z.string().transform((v, ctx) => {
    const r = parseRoomNumbers(v);
    if ('error' in r) { ctx.addIssue({ code: 'custom', message: r.error }); return z.NEVER; }
    return r.rooms;
  }),
  floor: z.string().trim().max(12).default(''),
  roomTypeId: z.string().uuid('Pick a room type'),
});

export const DeskSettingsInput = z.object({
  upiVpa: z.string().trim().refine(v => UPI_VPA_RE.test(v), 'A UPI ID looks like hotelname@okaxis').nullable(),
  checkoutTime: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Use a time like 11:00'),
  /** Supervisor inspects every cleaned room before it is Ready (D-55). */
  hkInspect: z.boolean().default(false),
});
