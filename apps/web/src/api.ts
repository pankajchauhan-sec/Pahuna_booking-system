/**
 * Talking to the Pahuna API. Same origin, under /api (apps/api/src/web.ts). Every write carries the x-pahuna header,
 * which other sites can't send, so together with the SameSite cookie it stops cross-site requests.
 */
import type { AccessMode, Area, LicenceState, Plan, Role } from '@pahuna/domain';

export class ApiError extends Error {
  constructor(readonly status: number, readonly code: string, message: string, readonly extra: Record<string, unknown> = {}) { super(message); }
}

export async function api<T>(path: string, init: { method?: 'GET' | 'POST'; body?: unknown } = {}): Promise<T> {
  const method = init.method ?? 'GET';
  let r: Response;
  try {
    r = await fetch(`/api${path}`, {
      method, credentials: 'same-origin',
      headers: { ...(method !== 'GET' ? { 'x-pahuna': '1' } : {}), ...(init.body !== undefined ? { 'content-type': 'application/json' } : {}) },
      ...(init.body !== undefined ? { body: JSON.stringify(init.body) } : {}),
    });
  } catch {
    throw new ApiError(0, 'offline', 'Can’t reach Pahuna. Check the connection to the server.');
  }
  if (r.status === 204) return undefined as T;
  const data = await r.json().catch(() => null) as Record<string, unknown> | null;
  // No JSON from a gateway (the dev proxy or Caddy when the API is down): the server isn't there, not a real answer.
  if (!data && (r.status === 500 || r.status >= 502)) throw new ApiError(0, 'offline', 'Can’t reach the Pahuna server.');
  if (!r.ok) {
    const { code, message, ...extra } = (data ?? {}) as { code?: string; message?: string };
    throw new ApiError(r.status, code ?? 'error', message ?? `Something went wrong (${r.status}).`, extra);
  }
  return data as T;
}

/* ---------- shapes the API returns ---------- */
export interface Bilingual { en: string; hi: string }
export interface ClockStatus { state: 'ok' | 'behind' | 'ahead' | 'suspicious'; pcTime: string; notBefore?: string; realTime?: string }
export interface Site {
  name: string; city: string | null; logoUrl: string | null; mode: 'cloud' | 'local'; signIn: ('mobile' | 'email')[];
  /** White label (add-on): the client's own product name and colour; null shows Pahuna. */
  brand?: { name: string; color: string } | null;
  clock?: ClockStatus; licence?: LicenceState; access?: AccessMode;
  /** Offline PC (S10, D-77): the owner can reset their password here with Cynatech's one-time code. */
  pcReset?: boolean;
  /** The cloud's copy of a hotel that runs on its own PC: the owner's summary only, with a password separate from the PC's. */
  cloudCopy?: boolean;
  /** The public demo (DEMO_MODE on the server): who to sign in as, with the shared demo password. */
  demo?: { password: string; logins: { name: string; role: Role; roleName: Bilingual; id: string }[] };
}
export interface Me {
  user: { id: string; name: string; role: Role; roleName: Bilingual };
  property: { id: string; name: string; city: string | null; plan: Plan; status: string; mode: 'cloud' | 'local' };
  access: AccessMode; areas: Area[]; licence?: LicenceState; clock?: ClockStatus;
  /** On the cloud, a hotel that runs on its own PC: only the owner's synced summary opens here. */
  cloudCopy?: boolean;
  /** This browser is Cynatech's "Open as client" session (S9). */
  support?: { id: string; agent: string; readOnly: boolean; until: string };
  /** Cynatech support is looking at this account right now: a banner for everyone. */
  supportActive?: { agent: string; reason: string; until: string; readOnly: boolean };
  /** S10 (D-41): a counter PIN yet? Their chosen language. `counter`: their role uses PIN switching. */
  profile?: { hasPin: boolean; lang: 'en' | 'hi' | null; counter: boolean };
  /** The public demo: changes are wiped every night. */
  demo?: boolean;
}
/** A message from Cynatech, shown as a banner that can be dismissed. */
export interface Notice { id: number; en: string; hi: string | null; tone: 'info' | 'warn'; at: string; endsAt: string }
/** S10: the first-run setup wizard. */
export type SetupStepName = 'types' | 'rooms' | 'restaurant' | 'menu' | 'printers' | 'staff';
export interface Wizard {
  needed: boolean; closed: boolean; canInvite: boolean; steps: { step: SetupStepName; state: 'done' | 'skipped' | 'open' }[];
  counts: { types: number; rooms: number; outlets: number; tables: number; stations: number; items: number; printers: number; staff: number };
}
/** Downloads a file from the API (GET, same cookie): templates, the data export. */
export async function download(path: string, fallbackName: string): Promise<void> {
  let r: Response;
  try { r = await fetch(`/api${path}`, { credentials: 'same-origin' }); } catch { throw new ApiError(0, 'offline', 'Can’t reach Pahuna. Check the connection to the server.'); }
  if (!r.ok) {
    const data = await r.json().catch(() => null) as { code?: string; message?: string } | null;
    throw new ApiError(r.status, data?.code ?? 'error', data?.message ?? `Something went wrong (${r.status}).`);
  }
  const name = /filename="([^"]+)"/.exec(r.headers.get('content-disposition') ?? '')?.[1] ?? fallbackName;
  const url = URL.createObjectURL(await r.blob()), a = document.createElement('a');
  a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
export interface CounterPerson { id: string; name: string; role: Role; hasPin: boolean; current: boolean; roleName: Bilingual }
export interface StaffMember {
  id: string; name: string; mobile: string; email: string | null; role: Role; status: 'invited' | 'active' | 'removed';
  last_active_at: string | null; removed_at: string | null; removed_reason: 'left' | 'role_change' | 'other' | null; created_at: string; has_pin: boolean; phones: number;
}
