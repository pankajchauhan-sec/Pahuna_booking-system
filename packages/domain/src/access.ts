/**
 * Who can open what: subscription plan (modules), staff role (areas) and subscription status (trial / view-only).
 * The API enforces these; the UI only hides what the API would refuse anyway.
 */

export type Module = 'rooms' | 'rest';
export type Plan = 'rooms' | 'rest' | 'both';
export const PLAN_MODULES: Record<Plan, Module[]> = { rooms: ['rooms'], rest: ['rest'], both: ['rooms', 'rest'] };
export const hasModule = (plan: Plan, m: Module) => PLAN_MODULES[plan].includes(m);

/** Areas of the product. Billing, reports and admin come with every plan (each report checks its own module). */
export type Area = 'desk' | 'bookings' | 'hk' | 'guests' | 'registers' | 'pos' | 'kds' | 'stock' | 'billing' | 'owner' | 'reports' | 'admin' | 'staffapp'
  /** S10: rooms, rates and the restaurant's setup. Managers too, but only while the setup wizard is open (D-81). */
  | 'setup';
export const AREA_MODULE: Partial<Record<Area, Module>> = { desk: 'rooms', bookings: 'rooms', hk: 'rooms', guests: 'rooms', registers: 'rooms', staffapp: 'rooms', pos: 'rest', kds: 'rest', stock: 'rest' };

export type Role = 'owner' | 'manager' | 'frontdesk' | 'captain' | 'kitchen' | 'hksup' | 'housekeeper';
export const ROLES: Record<Role, { en: string; hi: string; areas: Area[] | 'all'; signIn: 'web' | 'app' }> = {
  owner: { en: 'Owner', hi: 'मालिक', areas: 'all', signIn: 'web' },
  manager: { en: 'Manager', hi: 'मैनेजर', areas: ['desk', 'bookings', 'hk', 'guests', 'registers', 'pos', 'kds', 'stock', 'billing', 'owner', 'reports', 'setup'], signIn: 'web' },
  frontdesk: { en: 'Front desk', hi: 'फ्रंट डेस्क', areas: ['desk', 'bookings', 'hk', 'guests', 'registers', 'billing'], signIn: 'web' },
  captain: { en: 'Captain / waiter', hi: 'कैप्टन / वेटर', areas: ['pos', 'kds'], signIn: 'web' },
  kitchen: { en: 'Kitchen', hi: 'किचन', areas: ['kds', 'stock'], signIn: 'web' },
  hksup: { en: 'Housekeeping supervisor', hi: 'हाउसकीपिंग सुपरवाइज़र', areas: ['hk'], signIn: 'web' },
  housekeeper: { en: 'Housekeeping', hi: 'हाउसकीपिंग', areas: ['staffapp'], signIn: 'app' },
};
export const ROLE_LIST = Object.keys(ROLES) as Role[];

export function roleCanOpen(role: Role, area: Area): boolean {
  const a = ROLES[role].areas;
  return a === 'all' ? area !== 'staffapp' : a.includes(area);
}

/** Plan and role together. */
export function canOpen(plan: Plan, role: Role, area: Area): boolean {
  const m = AREA_MODULE[area];
  return (!m || hasModule(plan, m)) && roleCanOpen(role, area);
}

/** Owners manage staff; nobody can create or promote another owner (that is Cynatech's job). */
export const canManageStaff = (role: Role) => role === 'owner';
export const assignableRoles = (): Role[] => ROLE_LIST.filter(r => r !== 'owner');

// ---- subscription status -------------------------------------------------------------------------
export const TRIAL_DAYS = 7;
export type SubscriptionStatus = 'trial' | 'active' | 'suspended';
export interface Subscription { status: SubscriptionStatus; trialEndsAt?: Date | null; validUntil?: Date | null }
/** `licence_expired` and `clock_*` only happen in the offline edition (see offlineAccess in licence.ts). */
export type ReadOnlyReason = 'trial_ended' | 'suspended' | 'expired' | 'licence_expired' | 'clock_behind' | 'clock_ahead';
export type AccessMode = { mode: 'full' } | { mode: 'read_only'; reason: ReadOnlyReason };

/**
 * After the 7-day trial (or when suspended/lapsed) everything becomes view-only: reads, prints and exports
 * keep working, writes are refused with 402. Nothing is deleted; paying restores full access.
 */
export function accessMode(sub: Subscription, now: Date): AccessMode {
  if (sub.status === 'suspended') return { mode: 'read_only', reason: 'suspended' };
  if (sub.status === 'trial') return sub.trialEndsAt && now > sub.trialEndsAt ? { mode: 'read_only', reason: 'trial_ended' } : { mode: 'full' };
  return sub.validUntil && now > sub.validUntil ? { mode: 'read_only', reason: 'expired' } : { mode: 'full' };
}

export const trialEnd = (start: Date) => new Date(start.getTime() + TRIAL_DAYS * 86_400_000);

// ---- client web address ---------------------------------------------------------------------------
/** Clients share cynatech.in with Cynatech's own sites, so these names can never be given to a hotel. */
export const RESERVED_SLUGS = [
  'admin', 'www', 'api', 'app', 'console', 'mail', 'help', 'status', 'cdn', 'pahuna', 'demo', 'docs', 'support', 'blog',
  'shop', 'portal', 'login', 'billing', 'dev', 'staging', 'test', 'beta', 'ftp', 'smtp', 'imap', 'pop', 'webmail', 'vpn',
  'ns1', 'ns2', 'tally', 'cloud', 'static', 'assets', 'media', 'files', 'download', 'downloads', 'update', 'updates',
];
export const isValidSlug = (s: string) => /^[a-z0-9](?:[a-z0-9-]{1,28}[a-z0-9])$/.test(s) && !s.includes('--') && !RESERVED_SLUGS.includes(s);
