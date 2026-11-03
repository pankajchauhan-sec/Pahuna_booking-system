/** Input schemas shared by the API and the web app: one definition of every command. */
import { z } from 'zod';
import { assignableRoles, type Role } from './access.js';
import { normaliseMobile, parseLoginId } from './contact.js';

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
