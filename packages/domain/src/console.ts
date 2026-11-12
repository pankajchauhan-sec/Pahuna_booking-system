/**
 * Cynatech's console (Pahuna Admin, S9): who may do what, and the rules for a new client.
 * The same table lives in the database (pc_roles in migration 0017), which checks it again on every call; a test
 * keeps the two equal. The UI only hides what the API and the database would refuse anyway.
 */
import { z } from 'zod';
import { isValidGstin, normaliseGstin, STATE_NAMES } from './ids.js';
import { isValidSlug } from './access.js';
import { normaliseMobile } from './contact.js';

/** admin: everything. support: clients and their accounts, no money or plan changes. sales: enquiries and new clients. */
export type ConsoleRole = 'admin' | 'support' | 'sales';
export const CONSOLE_ROLES: ConsoleRole[] = ['admin', 'support', 'sales'];

const ALL: ConsoleRole[] = ['admin', 'support', 'sales'], AS: ConsoleRole[] = ['admin', 'support'], ASA: ConsoleRole[] = ['admin', 'sales'], A: ConsoleRole[] = ['admin'];
export const CONSOLE_ACTIONS = {
  clients: ALL, client: ALL, add_note: ALL,
  create_client: ASA,
  set_plan: A, extend_trial: A, record_payment: A, suspend: A, resume: A,
  edit_identity: AS, requests: AS, handle_request: AS,
  revoke_key: AS, move_pc: AS,
  owner_reset: AS, unlock_user: AS, sign_out_all: AS,
  open_support: AS, end_support: AS,
  enquiries: ASA, update_enquiry: ASA,
  announcements: AS, announce: AS, end_announcement: AS,
  users: A, add_user: A, deactivate_user: A, audit_log: A,
  prices: ALL, set_price: A, ack_alert: AS,
  pc_reset_code: AS, releases: ALL, add_release: A,
} as const satisfies Record<string, ConsoleRole[]>;
export type ConsoleAction = keyof typeof CONSOLE_ACTIONS;
export const consoleCan = (role: ConsoleRole, action: ConsoleAction) => (CONSOLE_ACTIONS[action] as readonly ConsoleRole[]).includes(role);

/** How long Cynatech can look at a client's screens per support session, in minutes. */
export const SUPPORT_MINUTES = { default: 30, min: 5, max: 60 } as const;

/** The state a GSTIN belongs to (its first two digits), or null. */
export const gstinState = (g: string): { code: string; name: string } | null => {
  const code = normaliseGstin(g).slice(0, 2);
  return STATE_NAMES[code] ? { code, name: STATE_NAMES[code]! } : null;
};

const text = (min: number, max: number) => z.string().trim().min(min).max(max);
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Pick a date');

/** Identity fields only Cynatech sets (D-31: an invoice prefix of at most 5 letters). */
export const IdentityFields = z.object({
  name: text(2, 80), legalName: text(2, 120), address: z.string().trim().max(300), city: z.string().trim().max(80),
  gstin: z.string().trim().toUpperCase().refine(g => g === '' || isValidGstin(g), 'This GSTIN is not valid. Check the 15 characters.'),
  regime: z.enum(['regular', 'composition', 'unregistered']),
  invoicePrefix: z.string().trim().toUpperCase().regex(/^[A-Z]{1,5}$/, 'One to five capital letters'),
  logoUrl: z.union([z.literal(''), z.string().trim().url().max(300)]),
});
export type IdentityFields = z.infer<typeof IdentityFields>;
export const identityProblem = (f: Partial<IdentityFields>): string | null =>
  f.regime && f.regime !== 'unregistered' && !f.gstin ? 'A registered business needs its GSTIN.' : f.regime === 'unregistered' && f.gstin ? 'A business with a GSTIN is registered: choose regular or composition.' : null;

export const NewClientInput = IdentityFields.omit({ logoUrl: true }).extend({
  slug: z.string().trim().toLowerCase().refine(isValidSlug, 'Lower-case letters, digits and dashes (3–30), not a reserved name'),
  mode: z.enum(['cloud', 'local']),
  plan: z.enum(['rooms', 'rest', 'both']),
  /** 0: already paid until `validUntil`. */
  trialDays: z.number().int().min(0).max(60),
  validUntil: isoDate.optional(),
  owner: z.object({
    name: text(2, 60),
    mobile: z.string().transform((v, ctx) => { const m = normaliseMobile(v); if (!m) ctx.addIssue({ code: 'custom', message: 'Enter a 10-digit mobile number' }); return m ?? ''; }),
    email: z.union([z.literal(''), z.string().trim().toLowerCase().email().max(120)]),
  }),
  enquiryId: z.number().int().positive().optional(),
}).strict().superRefine((v, ctx) => {
  const p = identityProblem(v);
  if (p) ctx.addIssue({ code: 'custom', path: ['gstin'], message: p });
  if (v.trialDays === 0 && !v.validUntil) ctx.addIssue({ code: 'custom', path: ['validUntil'], message: 'Without a trial, say until when it is paid' });
});
export type NewClientInput = z.infer<typeof NewClientInput>;

/** A message from Cynatech shown as a banner in the hotel's app (cloud: live; offline PC: with the next sync). */
export interface Notice { id: number; en: string; hi: string | null; tone: 'info' | 'warn'; at: string; endsAt: string }
