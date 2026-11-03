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
});
export type Config = z.infer<typeof Env>;

export function loadConfig(env: Record<string, string | undefined> = process.env): Config {
  const r = Env.safeParse(env);
  if (!r.success) throw new Error(`Bad configuration: ${r.error.issues.map(i => `${i.path.join('.')}: ${i.message}`).join('; ')}`);
  return r.data;
}
