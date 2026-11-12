/**
 * Demo mode (S12): the public sales demo at demo.cynatech.in, a separate deployment with its own database that is wiped
 * and seeded again every night (infra/demo). DEMO_MODE=true on that deployment only:
 *   - the sign-in page lists the demo logins and says that changes are wiped every night;
 *   - actions that would reach outside the demo, or lock the next visitor out, are refused
 *     (staff and their passwords, phone pairing, invites, support links, licences, sync, the console, enquiries);
 *   - it must be pinned to one hotel (FIXED_SITE), so no other property and no console is reachable from it,
 *     and it must not hold the licence signing key.
 */
import { ROLES, type Role } from '@pahuna/domain';

export interface DemoSettings { DEMO_MODE: boolean; FIXED_SITE?: string; LICENCE_PRIVATE_KEY?: string }

/** Why this configuration can't run as the public demo; empty when it can (or when demo mode is off). */
export function demoConfigProblems(cfg: DemoSettings): string[] {
  if (!cfg.DEMO_MODE) return [];
  const out: string[] = [];
  if (!cfg.FIXED_SITE) out.push('DEMO_MODE needs FIXED_SITE (the demo hotel, e.g. pineridge), so no other property or the console can be reached.');
  if (cfg.LICENCE_PRIVATE_KEY) out.push('DEMO_MODE must not hold LICENCE_PRIVATE_KEY: the demo never signs licences.');
  return out;
}

/** Path prefixes (after any /api prefix is removed) that the demo refuses for every method. */
const ALWAYS = ['/platform', '/licence', '/sync', '/hub', '/enquiry'];
/** Path prefixes that the demo refuses for changes (anything but GET / HEAD / OPTIONS). */
const WRITES = ['/staff', '/auth/reset-password', '/auth/accept-invite', '/auth/pair', '/auth/support', '/admin/identity', '/admin/summary'];

const under = (path: string, prefix: string) => path === prefix || path.startsWith(`${prefix}/`) || path.startsWith(`${prefix}?`);

/** True when demo mode refuses this request. `url` is the API path, e.g. "/staff/123/remove?x=1". */
export function demoRefuses(method: string, url: string): boolean {
  const path = (url.split('?')[0] ?? '/').replace(/\/+$/, '') || '/';
  if (ALWAYS.some(p => under(path, p))) return true;
  const write = !['GET', 'HEAD', 'OPTIONS'].includes(method.toUpperCase());
  return write && WRITES.some(p => under(path, p));
}

export const DEMO_REFUSED = { code: 'demo', message: 'Not available in the demo. Everything else works; changes are wiped every night.' } as const;

/** Demo logins shown on the sign-in page, in a stable order. Passwords are the seed's shared demo password. */
const ORDER: Role[] = ['owner', 'manager', 'frontdesk', 'captain', 'kitchen', 'hksup', 'housekeeper'];
export interface DemoLogin { name: string; role: Role; roleName: { en: string; hi: string }; id: string }
export function demoLogins(rows: { name: string; role: Role; email: string | null; mobile: string | null }[]): DemoLogin[] {
  return rows
    .filter(r => r.email || r.mobile)
    .sort((a, b) => ORDER.indexOf(a.role) - ORDER.indexOf(b.role) || a.name.localeCompare(b.name))
    .map(r => ({ name: r.name, role: r.role, roleName: { en: ROLES[r.role].en, hi: ROLES[r.role].hi }, id: r.role === 'owner' && r.email ? r.email : (r.mobile ?? r.email!) }));
}
