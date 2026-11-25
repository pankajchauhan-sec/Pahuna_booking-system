/**
 * Loyalty points and offers on WhatsApp (D-121). Pure rules shared by the API, the PC and the screens.
 * A member is a mobile number. Points: so many per ₹100 of a bill, each worth so many paise when redeemed. Offers go
 * only to people whose latest answer was yes, from the hotel's own WhatsApp, and always say how to stop them.
 */
import { z } from 'zod';
import { zMobile } from './validation.js';

export interface LoyaltySettings { on: boolean; per100: number; pointPaise: number; minRedeem: number }
export const LOYALTY_DEFAULTS: LoyaltySettings = { on: false, per100: 1, pointPaise: 100, minRedeem: 50 };
export const LoyaltySettingsInput = z.object({
  on: z.boolean(),
  per100: z.number().int().min(1, 'At least 1 point per ₹100').max(20, 'At most 20 points per ₹100'),
  pointPaise: z.number().int().min(10, 'A point is worth at least 10 paise').max(1000, 'A point is worth at most ₹10'),
  minRedeem: z.number().int().min(0).max(100000),
}).strict();

/** Points a bill earns: whole points only, on the amount paid in money or on credit (not with points). */
export const pointsFor = (paise: number, per100: number) => (paise > 0 ? Math.floor((paise * per100) / 10000) : 0);
/** What a credit note takes back from what its bill earned: in proportion, never more than was earned. */
export const pointsToReverse = (earned: number, creditPaise: number, billPaise: number) =>
  earned <= 0 || billPaise <= 0 ? 0 : Math.min(earned, Math.round((earned * Math.abs(creditPaise)) / billPaise));
/** Rupees a number of points pays. */
export const pointsValue = (points: number, pointPaise: number) => points * pointPaise;
/** Why points can't pay this much, or null. `points` is what the customer wants to use. */
export function redeemProblem(s: LoyaltySettings, balance: number, points: number, billPaise: number): string | null {
  if (!s.on) return 'Loyalty points are off. The owner turns them on in Admin → Loyalty & offers.';
  if (!Number.isInteger(points) || points < 1) return 'Use a whole number of points.';
  if (points > balance) return `Only ${balance} points are there to use.`;
  if (balance < s.minRedeem) return `Points can be used from ${s.minRedeem} points; there are ${balance}.`;
  if (pointsValue(points, s.pointPaise) > billPaise) return 'That is more than the bill.';
  return null;
}

export const LoyaltyAdjustInput = z.object({
  phone: zMobile, points: z.number().int().min(-100000).max(100000).refine(n => n !== 0, 'Add or take off at least 1 point'),
  note: z.string().trim().min(3, 'Say why, in a few words').max(120),
}).strict();
export const RoomRedeemInput = z.object({ points: z.number().int().min(1).max(10000000) }).strict();

// ---- offers on WhatsApp ----------------------------------------------------------------------------------
export const OfferConsentInput = z.object({
  phone: zMobile, name: z.string().trim().max(80).default(''), granted: z.boolean(), source: z.enum(['pos', 'desk', 'guest_request', 'stop']),
}).strict();
export const AUDIENCE_WHO = ['all', 'rooms', 'restaurant'] as const;
export const Audience = z.object({
  who: z.enum(AUDIENCE_WHO).default('all'),
  /** Came in the last N days, or hasn't come for N days (to win them back); null: anyone. */
  visited: z.object({ kind: z.enum(['within', 'notSince']), days: z.number().int().min(1).max(3650) }).nullable().default(null),
  minPoints: z.number().int().min(0).max(10000000).default(0),
}).strict();
export type Audience = z.infer<typeof Audience>;
export const CAMPAIGN_MAX = 1000;
export const CampaignInput = z.object({
  title: z.string().trim().min(2, 'Give the offer a short name').max(60),
  message: z.string().trim().min(10, 'Write the message').max(600, 'Keep the message under 600 letters'),
  audience: Audience.prefault({}),
}).strict();

/** The words that fill in for each person. */
export const MESSAGE_FIELDS = ['{name}', '{points}', '{hotel}'] as const;
export const STOP_LINE = { en: 'Reply STOP to stop these messages.', hi: 'ये संदेश बंद करने के लिए STOP लिखकर भेजें।' };
/** The message one person gets: their name and points filled in, and always how to stop. */
export function renderOffer(template: string, p: { name: string; points: number; hotel: string }): string {
  const first = p.name.trim().split(/\s+/)[0] || '';
  const body = template.replace(/\{name\}/g, first).replace(/\{points\}/g, String(p.points)).replace(/\{hotel\}/g, p.hotel)
    .replace(/[ \t]+([,.!?])/g, '$1').replace(/ {2,}/g, ' ').trim();
  const hindi = /[ऀ-ॿ]/.test(template);
  return `${body}\n\n${hindi ? STOP_LINE.hi : STOP_LINE.en}`;
}
/** Opens WhatsApp (phone or computer) with the message ready to send to this number. */
export const whatsappLink = (phone: string, text: string) => `https://wa.me/91${phone}?text=${encodeURIComponent(text)}`;
