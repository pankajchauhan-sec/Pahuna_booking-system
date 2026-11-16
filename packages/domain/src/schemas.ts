/** Input schemas shared by the API and the web app: one definition of every command. */
import { z } from 'zod';
import { assignableRoles, type Role } from './access.js';
import { parseLoginId } from './contact.js';
import { isValidGstin } from './ids.js';
import { parseRoomNumbers } from './rooms.js';
import { COUNTRY_RE, needsVisa, PASSPORT_NO_RE, VISA_TYPES, VISIT_PURPOSES } from './guest-id.js';
import { EXTRA_CHARGES, ID_TYPES, istDate, MASKED_ID_RE, MEAL_PLANS, PAY_MODES, type PayMode } from './stay.js';
import { AGE_MAX, checkBirthDate, checkUpi, MONEY_LINE_MAX_PAISE, ROOM_RATE_MAX_PAISE, ruleMessage, zDay, zMobile, zOptionalIndianPhone, zOptionalMobile, zPaise, zPersonName, zRule } from './validation.js';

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

/** S14: the shared rule (validation.ts): 10 digits starting 6–9, after +91 / 0 / spaces are dropped. */
export const MobileNumber = zMobile;

export const AddStaffInput = z.object({
  name: zPersonName(60),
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

// PinInput (4 to 6 digits since S10) and NewPin live in golive.ts.

// ---- front desk (S1) -------------------------------------------------------------------------------
const PersonName = zPersonName();
const Count = (min: number, max: number) => z.number().int().min(min).max(max);
/** Up to ₹10,00,000 in one line or payment: a typo guard, not a business limit. */
export const Amount = zPaise(100, MONEY_LINE_MAX_PAISE);

const Day = zDay;

/**
 * The ID shown at check-in. Aadhaar, licence and voter ID travel masked only. A passport also carries its full number,
 * which the API stores encrypted (Form C needs it, D-47). `qrToken` is the API's receipt for an Aadhaar Secure QR scan:
 * the screen can't mark an ID "verified" on its own.
 */
export const IdProof = z.object({
  type: z.enum(ID_TYPES),
  masked: z.string(),
  qrToken: z.string().max(600).optional(),
  passport: z.object({
    number: z.string().trim().toUpperCase().regex(PASSPORT_NO_RE, 'A passport number has 6 to 12 letters and digits'),
    country: z.string().regex(COUNTRY_RE, 'Pick the country that issued the passport'),
    expires: Day,
    /** The two MRZ lines when the passport was scanned; the API checks them again. */
    mrz: z.string().max(100).optional(),
  }).optional(),
})
  .refine(p => MASKED_ID_RE[p.type].test(p.masked), 'Send only the masked ID number')
  .refine(p => p.type !== 'passport' || (!!p.passport && p.masked.endsWith(p.passport.number.slice(-4))), 'Enter the passport details')
  .refine(p => p.type === 'passport' || !p.passport, 'Passport details are only for a passport');
export type IdProof = z.infer<typeof IdProof>;

/** Filled for every foreign guest (Form C, within 24 hours). Visa fields are optional for Nepal and Bhutan. */
export const FormCInput = z.object({
  birthDate: Day,
  passportIssuedAt: z.string().trim().min(2, 'Where was the passport issued?').max(60),
  passportIssuedOn: Day,
  visaNumber: z.string().trim().toUpperCase().max(20).regex(/^[A-Z0-9/-]*$/, 'Letters and digits only').default(''),
  visaType: z.enum(VISA_TYPES).or(z.literal('')).default(''),
  visaIssuedAt: z.string().trim().max(60).default(''),
  visaIssuedOn: Day.or(z.literal('')).default(''),
  visaExpires: Day.or(z.literal('')).default(''),
  arrivedIndiaOn: Day,
  portOfArrival: z.string().trim().min(2, 'Where did they enter India?').max(60),
  arrivedFrom: z.string().trim().max(80).default(''),
  nextDestination: z.string().trim().max(80).default(''),
  addressAbroad: z.string().trim().min(5, 'Enter their home address abroad').max(200),
  contactIndia: zOptionalIndianPhone.default(''),
  employedInIndia: z.boolean().default(false),
}).superRefine((f, ctx) => {
  const today = istDate();
  const birth = checkBirthDate(f.birthDate, today, 0, AGE_MAX);
  if (!birth.ok) ctx.addIssue({ code: 'custom', path: ['birthDate'], message: ruleMessage(birth.code, 'en', birth.params) });
  for (const k of ['passportIssuedOn', 'arrivedIndiaOn', 'visaIssuedOn'] as const)
    if (f[k] && f[k] > today) ctx.addIssue({ code: 'custom', path: [k], message: ruleMessage('date_future') });
  if (f.visaIssuedOn && f.visaExpires && f.visaExpires < f.visaIssuedOn) ctx.addIssue({ code: 'custom', path: ['visaExpires'], message: 'The visa expires before it was issued' });
});
export type FormCInput = z.infer<typeof FormCInput>;

/** What the guest and police registers ask for, beyond name and phone. All optional except for foreign guests. */
export const RegistrationInput = z.object({
  nationality: z.string().regex(COUNTRY_RE, 'Pick a nationality').default('IND'),
  gender: z.enum(['M', 'F', 'T']).nullable().default(null),
  birthYear: z.number().int().refine(y => { const now = Number(istDate().slice(0, 4)); return y <= now && y >= now - AGE_MAX; }, 'A birth year in the last 120 years').nullable().default(null),
  careOf: z.string().trim().max(80).default(''),
  address: z.string().trim().max(200).default(''),
  comingFrom: z.string().trim().max(60).default(''),
  goingTo: z.string().trim().max(60).default(''),
  purpose: z.enum(VISIT_PURPOSES).nullable().default(null),
  formC: FormCInput.nullable().default(null),
});
export type RegistrationInput = z.infer<typeof RegistrationInput>;

/** Cross-checks shared by walk-in and booked check-in. Returns the first problem, for the person to fix. */
export function foreignGuestProblem(reg: RegistrationInput, id: IdProof): string | null {
  if (reg.nationality === 'IND') return reg.formC ? 'Form C is only for foreign guests' : null;
  if (id.type !== 'passport') return 'A foreign guest checks in with their passport';
  if (!reg.formC) return 'Fill in the Form C details for this foreign guest';
  if (needsVisa(reg.nationality) && (!reg.formC.visaNumber || !reg.formC.visaType || !reg.formC.visaExpires)) return 'Enter the visa number, type and expiry date';
  return null;
}

/** How someone sharing the room is related to the main guest (registers print it). */
export const RELATIONS = ['spouse', 'child', 'parent', 'sibling', 'relative', 'friend', 'colleague', 'other'] as const;
export type Relation = (typeof RELATIONS)[number];
export const ADULT_AGE = 18;

/**
 * Another person in the room (D-60): every adult with their own ID, with the same rules as the main guest (Aadhaar
 * masked only, passport with Form C for a foreigner). An Indian child may come without an ID; a foreign child needs
 * their passport and Form C like anyone else.
 */
export const CompanionInput = z.object({
  name: PersonName,
  ageGroup: z.enum(['adult', 'child']),
  age: z.number().int().min(0).max(120).nullable().default(null),
  gender: z.enum(['M', 'F', 'T']).nullable().default(null),
  relation: z.enum(RELATIONS),
  nationality: z.string().regex(COUNTRY_RE, 'Pick a nationality').default('IND'),
  idProof: IdProof.nullable().default(null),
  formC: FormCInput.nullable().default(null),
}).superRefine((c, ctx) => {
  if (c.age != null && (c.ageGroup === 'child') !== (c.age < ADULT_AGE)) ctx.addIssue({ code: 'custom', path: ['age'], message: c.ageGroup === 'child' ? 'A child is under 18' : 'An adult is 18 or older' });
  if (!c.idProof) {
    if (c.ageGroup === 'adult') ctx.addIssue({ code: 'custom', path: ['idProof'], message: 'Every adult needs an ID' });
    else if (c.nationality !== 'IND') ctx.addIssue({ code: 'custom', path: ['idProof'], message: 'A foreign guest checks in with their passport' });
    return;
  }
  const p = foreignGuestProblem({ nationality: c.nationality, gender: c.gender, birthYear: null, careOf: '', address: '', comingFrom: '', goingTo: '', purpose: null, formC: c.formC }, c.idProof);
  if (p) ctx.addIssue({ code: 'custom', path: ['formC'], message: p });
});
export type CompanionInput = z.infer<typeof CompanionInput>;
export const Companions = z.array(CompanionInput).max(11, 'At most 11 more people in one room').default([]);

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
  registration: RegistrationInput.default({}),
  companions: Companions,
  consent: z.object({
    registration: z.literal(true, { errorMap: () => ({ message: 'The guest must agree to the registration record' }) }),
    marketing: z.boolean().default(false),
  }),
}).superRefine((v, ctx) => { const p = foreignGuestProblem(v.registration, v.idProof); if (p) ctx.addIssue({ code: 'custom', path: ['registration'], message: p }); });
export type WalkInInput = z.infer<typeof WalkInInput>;

export const ChargeInput = z.object({
  chargeCode: z.enum(EXTRA_CHARGES),
  description: z.string().trim().max(60).default(''),
  quantity: Count(1, 99),
  unitPaise: Amount,
}).refine(c => c.quantity * c.unitPaise <= MONEY_LINE_MAX_PAISE, { path: ['unitPaise'], message: ruleMessage('money_max', 'en', { max: '10,00,000' }) });
export type ChargeInput = z.infer<typeof ChargeInput>;

export const ReverseInput = z.object({ reason: z.string().trim().min(3, 'Say why, in a few words').max(200) });

export const BillTo = z.object({
  name: z.string().trim().min(2, 'Enter the name on the invoice').max(100),
  gstin: z.string().trim().toUpperCase().refine(isValidGstin, 'This GSTIN is not valid. Check the 15 characters.').optional(),
  address: z.string().trim().max(200).default(''),
});
export type BillTo = z.infer<typeof BillTo>;

export const CheckoutInput = z.object({
  /** City ledger (S6): what is still due goes to this company's account instead of being paid now. */
  companyId: z.string().uuid().nullable().default(null),
  payments: z.array(PaymentInput).max(3).default([]),
  billTo: BillTo.nullable().default(null),
  /** When the advance was more than the bill (left early): how the difference is given back. */
  refundMode: z.enum(PAY_MODES as [PayMode, ...PayMode[]]).nullable().default(null),
});
export type CheckoutInput = z.infer<typeof CheckoutInput>;

export const ExtendInput = z.object({ nights: Count(1, 30) });
export const OutOfOrderInput = z.object({ reason: z.string().trim().min(3, 'Say what is wrong, in a few words').max(120).nullable() });

// ---- admin: rooms & rates --------------------------------------------------------------------------
/** A night's price: ₹1 to ₹5,00,000 (D-95). */
const RoomRate = zPaise(100, ROOM_RATE_MAX_PAISE);
export const RoomTypeInput = z.object({
  nameEn: z.string().trim().min(2, 'Name the room type, like Deluxe').max(40),
  nameHi: z.string().trim().max(40).default(''),
  maxGuests: Count(1, 12),
  rates: z.object({ EP: RoomRate, CP: RoomRate.nullable(), MAP: RoomRate.nullable() }),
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
  upiVpa: zRule(checkUpi).nullable(),
  checkoutTime: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Use a time like 11:00'),
  /** Supervisor inspects every cleaned room before it is Ready (D-55). */
  hkInspect: z.boolean().default(false),
});

// ---- guests, IDs and privacy (S3) ------------------------------------------------------------------
/** Admin → Data & privacy (D-06): how long ID photos and register details are kept. */
export const PrivacySettingsInput = z.object({
  idImageDays: z.number().int().min(1, 'At least 1 day').max(365, 'At most a year'),
  registerYears: z.number().int().min(1, 'At least 1 year').max(10, 'At most 10 years'),
});
export type PrivacySettingsInput = z.infer<typeof PrivacySettingsInput>;

/** A photo of an ID (licence, voter ID, passport page), taken at the desk. JPEG only, resized by the screen first. */
export const IdImageInput = z.object({
  side: z.enum(['front', 'back']),
  jpegBase64: z.string().max(1_000_000, 'The photo is too large').regex(/^[A-Za-z0-9+/]+={0,2}$/, 'Not a photo'),
});
export type IdImageInput = z.infer<typeof IdImageInput>;

/** A guest changes their mind about marketing messages (registration consent can't be withdrawn while staying). */
export const ConsentChangeInput = z.object({ marketing: z.boolean() });
