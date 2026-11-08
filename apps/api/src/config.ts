import { z } from 'zod';

const Env = z.object({
  DATABASE_URL: z.string().url(),                               // the restricted app role (pahuna_app), never the owner
  PORT: z.coerce.number().int().default(3000),
  /** Client sites are <slug>.<base domain>. "localhost" lets developers use pineridge.localhost:3000. */
  BASE_DOMAINS: z.string().default('cynatech.in,localhost').transform(s => s.split(',').map(d => d.trim().toLowerCase()).filter(Boolean)),
  APP_ORIGIN_TEMPLATE: z.string().default('https://{slug}.cynatech.in'),
  COOKIE_SECURE: z.enum(['true', 'false']).default('true').transform(v => v === 'true'),
  SESSION_HOURS: z.coerce.number().int().min(1).max(24 * 30).default(12),
  INVITE_HOURS: z.coerce.number().int().min(1).default(72),
  /** Offline edition: one property per computer, reached as localhost / LAN IP, so the site is fixed instead of read from the address. */
  FIXED_SITE: z.string().regex(/^[a-z0-9-]+$/).optional(),
  /** Cloud only: Ed25519 private key (PEM) that signs offline licences. Without it, activation answers 503. */
  LICENCE_PRIVATE_KEY: z.string().optional(),
  /** Serve the web app (apps/web build) from this folder too; the API then lives under /api. */
  WEB_ROOT: z.string().optional(),
  /**
   * Master key for guest ID encryption (32 random bytes, base64), or a file holding it. Never in the database or git.
   * Without it the desk still works, but passports, Form C and ID photos are refused with 503.
   */
  ID_KEY: z.string().optional(),
  ID_KEY_FILE: z.string().optional(),
  /** UIDAI's certificate(s) for Aadhaar Secure QR signatures (PEM or DER; several separated by ";"). D-57. */
  AADHAAR_QR_CERT_FILE: z.string().optional(),
  /** Day-end summary (S7). WhatsApp Cloud API (D-05); a template is needed for messages the owner didn't start. */
  WHATSAPP_TOKEN: z.string().optional(),
  WHATSAPP_PHONE_ID: z.string().optional(),
  WHATSAPP_TEMPLATE: z.string().optional(),
  /** Email: smtps://user:pass@host:465 (or smtp:// for a relay on the same network), and the From address. */
  SMTP_URL: z.string().url().optional(),
  SMTP_FROM: z.string().optional(),
});
export type Config = z.infer<typeof Env>;

export function loadConfig(env: Record<string, string | undefined> = process.env): Config {
  const r = Env.safeParse(env);
  if (!r.success) throw new Error(`Bad configuration: ${r.error.issues.map(i => `${i.path.join('.')}: ${i.message}`).join('; ')}`);
  return r.data;
}
