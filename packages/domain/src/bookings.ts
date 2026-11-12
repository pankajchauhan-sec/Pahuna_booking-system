/**
 * Advance bookings: how many rooms of each type are free each night, and the rules for a booking.
 * A booking can name a room or only a room type (the room is chosen later, usually on the day). Either way it uses
 * up one room of that type for each of its nights, so the hotel never sells more rooms of a type than it has.
 */
import { z } from 'zod';
import { Companions, foreignGuestProblem, IdProof, MobileNumber, PaymentInput, RegistrationInput } from './schemas.js';
import { addDays, MEAL_PLANS, nightsOf } from './stay.js';
import type { LocalDate } from './gst.js';

/** A stay as it uses inventory: its room type and the nights it holds, [from, to). */
export interface Occupying { typeId: string; from: LocalDate; to: LocalDate }

/**
 * The nights a stay really holds a room. A guest in house past their date keeps the room tonight; a hold whose
 * time has run out holds nothing; cancelled, no-show and checked-out stays hold nothing.
 */
export function occupyingNights(s: { status: string; arrival: LocalDate; departure: LocalDate; holdExpiresAt?: string | null }, today: LocalDate, now = new Date()): { from: LocalDate; to: LocalDate } | null {
  if (s.status === 'in_house') return { from: s.arrival, to: s.departure > today ? s.departure : addDays(today, 1) };
  if (s.status === 'confirmed') return { from: s.arrival, to: s.departure };
  if (s.status === 'hold' && s.holdExpiresAt && Date.parse(s.holdExpiresAt) > now.getTime()) return { from: s.arrival, to: s.departure };
  return null;
}

/** Rooms of each type still free on each night: capacity minus the stays holding that night. Can go below 0 only if data was forced in. */
export function freeByNight(capacity: Record<string, number>, stays: Occupying[], nights: LocalDate[]): Record<string, Record<LocalDate, number>> {
  const out: Record<string, Record<LocalDate, number>> = {};
  for (const [type, cap] of Object.entries(capacity)) out[type] = Object.fromEntries(nights.map(n => [n, cap]));
  for (const s of stays) {
    const t = out[s.typeId];
    if (!t) continue;
    for (const n of nightsOf(s.from, s.to)) if (n in t) t[n]! -= 1;
  }
  return out;
}

/** The fewest rooms of a type free on any of these nights: what can still be sold for the whole stay. */
export const freeForStay = (free: Record<LocalDate, number> | undefined, nights: LocalDate[]) =>
  free ? Math.min(...nights.map(n => free[n] ?? 0)) : 0;

// ---- inputs ----------------------------------------------------------------------------------------
const Day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Pick a date');
const PersonName = z.string().trim().min(2, 'Enter the guest’s name').max(80).refine(s => /\p{L}.*\p{L}/u.test(s), 'Enter the guest’s name');
export const BOOKING_SOURCES = ['phone', 'website', 'ota', 'corporate', 'walk_in'] as const;
export type BookingSource = (typeof BOOKING_SOURCES)[number];

export const NewBookingInput = z.object({
  guest: z.object({ name: PersonName, phone: MobileNumber, city: z.string().trim().max(60).default('') }),
  arrival: Day,
  nights: z.number().int().min(1).max(30),
  rooms: z.array(z.object({
    roomTypeId: z.string().uuid('Pick a room type'),
    plan: z.enum(MEAL_PLANS),
    count: z.number().int().min(1).max(20),
    adults: z.number().int().min(1).max(12),
    /** A particular room (only when count is 1). Otherwise the room is chosen later. */
    roomId: z.string().uuid().nullable().default(null),
  })).min(1, 'Add at least one room').max(10),
  source: z.enum(BOOKING_SOURCES.filter(s => s !== 'walk_in') as [BookingSource, ...BookingSource[]]),
  otaRef: z.string().trim().max(40).default(''),
  note: z.string().trim().max(300).default(''),
  /** Keep the rooms for a few hours without an advance; they free themselves when the time runs out. */
  holdHours: z.number().int().min(1).max(72).nullable().default(null),
  advance: PaymentInput.nullable().default(null),
}).refine(b => !(b.holdHours && b.advance), { message: 'A booking with an advance is confirmed, not held', path: ['holdHours'] })
  .refine(b => !b.holdHours || b.rooms.every(r => !r.roomId), { message: 'A hold keeps a room type; choose the room when confirming', path: ['rooms'] })
  .refine(b => b.rooms.every(r => !r.roomId || r.count === 1), { message: 'Pick one room at a time', path: ['rooms'] })
  .refine(b => b.source !== 'ota' || b.otaRef.length > 0, { message: 'Enter the booking number from the OTA', path: ['otaRef'] });
export type NewBookingInput = z.infer<typeof NewBookingInput>;

export const AssignRoomInput = z.object({ roomId: z.string().uuid().nullable() });
export const StayDatesInput = z.object({ arrival: Day, nights: z.number().int().min(1).max(30) });
export const CancelInput = z.object({ reason: z.string().trim().min(3, 'Say why, in a few words').max(200) });

/** Checking in a guest who booked: the room (if not chosen yet), the ID, consent, and any more advance. */
export const ArrivalCheckInInput = z.object({
  roomId: z.string().uuid('Pick a room'),
  guest: z.object({ name: PersonName, city: z.string().trim().max(60).default('') }),
  idProof: IdProof,
  adults: z.number().int().min(1).max(12),
  children: z.number().int().min(0).max(12),
  advance: PaymentInput.nullable().default(null),
  registration: RegistrationInput.default({}),
  companions: Companions,
  consent: z.object({
    registration: z.literal(true, { errorMap: () => ({ message: 'The guest must agree to the registration record' }) }),
    marketing: z.boolean().default(false),
  }),
}).superRefine((v, ctx) => { const p = foreignGuestProblem(v.registration, v.idProof); if (p) ctx.addIssue({ code: 'custom', path: ['registration'], message: p }); });
export type ArrivalCheckInInput = z.infer<typeof ArrivalCheckInInput>;
