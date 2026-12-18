import { z } from 'zod';
import { demoConfigProblems } from './demo.js';

const Env = z.object({
  DATABASE_URL: z.string().url(),                               // the restricted app role (pahuna_app), never the owner
  PORT: z.coerce.number().int().default(3000),
  /** Address to listen on. 127.0.0.1 when a web server on the same machine (Caddy) is the only way in (infra/native). */
  HOST: z.string().default('0.0.0.0'),
  /** Client sites are <slug>.<base domain>. "localhost" lets developers use pineridge.localhost:3000. */
  BASE_DOMAINS: z.string().default('cynatech.in,localhost').transform(s => s.split(',').map(d => d.trim().toLowerCase()).filter(Boolean)),
  APP_ORIGIN_TEMPLATE: z.string().default('https://{slug}.cynatech.in'),
  /** Read the visitor's address from X-Forwarded-For. Only behind Caddy (cloud); the offline PC is reached directly, so false there. */
  TRUST_PROXY: z.enum(['true', 'false']).default('true').transform(v => v === 'true'),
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
  /** The English template's language code as created in Meta (often en or en_US). */
  WHATSAPP_TEMPLATE_LANG: z.string().optional(),
  /** Cynatech's own WhatsApp number: an owner's "forgot password" request is sent there (and always to the console's Requests). */
  CYNATECH_WHATSAPP: z.string().optional(),
  /** Email: smtps://user:pass@host:465 (or smtp:// for a relay on the same network), and the From address. */
  SMTP_URL: z.string().url().optional(),
  SMTP_FROM: z.string().optional(),
  /** The public sales demo only (demo.cynatech.in, infra/demo): demo logins on the sign-in page, account actions refused. See demo.ts. */
  DEMO_MODE: z.enum(['true', 'false']).default('false').transform(v => v === 'true'),
});
export type Config = z.infer<typeof Env>;

export function loadConfig(env: Record<string, string | undefined> = process.env): Config {
  const r = Env.safeParse(env);
  if (!r.success) throw new Error(`Bad configuration: ${r.error.issues.map(i => `${i.path.join('.')}: ${i.message}`).join('; ')}`);
  const demo = demoConfigProblems(r.data);
  if (demo.length) throw new Error(`Bad configuration: ${demo.join(' ')}`);
  return r.data;
}
