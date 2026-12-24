/** Shapes the console API returns (apps/api/src/platform/console.controller.ts), and small helpers shared by its screens. */
import { useQuery } from '@tanstack/react-query';
import type { ConsoleAction, ConsoleRole } from '@pahuna/domain';
import type { TFunction } from 'i18next';
import { api, ApiError } from '../api';

export type Plan = 'rooms' | 'rest' | 'both';
export type Renewal = 'trial_ending' | 'trial_ended' | 'due' | 'expired' | null;
export interface ConsoleMe { user: { id: string; name: string; email: string; role: ConsoleRole }; can: ConsoleAction[] }

export interface Client {
  id: string; slug: string; name: string; legalName: string; city: string; stateCode: string; gstin: string | null; mode: 'cloud' | 'local'; plan: Plan;
  status: 'trial' | 'active' | 'suspended'; trialEndsAt: string | null; validUntil: string | null; suspendedReason: string | null; createdAt: string;
  device: string | null; hasKey: boolean; keyRevoked: boolean; activatedAt: string | null; renewedAt: string | null; syncedAt: string | null; appVersion: string | null;
  backupAt: string | null; backupCopyAt: string | null; openAlerts: number; seriousAlerts: number; staff: number; openRequests: number; lastPaymentAt: string | null;
  owner: { id: string; name: string; mobile: string | null; email: string | null; status: string } | null;
  warnings: string[]; renewal: Renewal; url?: string;
}
export interface Identity { name: string; legalName: string; address: string; city: string; gstin: string | null; regime: 'regular' | 'composition' | 'unregistered'; stateCode: string; invoicePrefix: string; logoUrl: string | null }
export interface ClientDetail {
  client: Client; identity: Identity;
  /** Shown in “Hotels using Pahuna” on pahuna.cynatech.in. */
  onSite: boolean;
  /** White label (add-on). Absent before migration 0030. */
  whiteLabel?: { on: boolean; name: string | null; color: string | null };
  /** Online orders (add-on, D-124); lastFetch: when the client's offline PC last fetched orders. */
  onlineOrders?: { on: boolean; lastFetch: string | null };
  /** 1.4.2: the offline PC's own note after each sync attempt (absent before migration 0036; null until a 1.4.2 PC reports). */
  syncHealth?: { reportedAt: string; triedAt: string | null; pushedAt: string | null; lastError: string | null; waiting: number | null; appVersion: string | null;
    resendAskedAt: string | null; resendAskedBy: string | null; resentAt: string | null } | null;
  keys: { id: string; device: string | null; activatedAt: string | null; revokedAt: string | null; renewedAt: string | null; createdAt: string; activations: number }[];
  users: { id: string; name: string; role: string; status: string; mobile: string | null; email: string | null; locked: boolean; failed: number; lastActiveAt: string | null; sessions: number }[];
  payments: { id: number; at: string; amountPaise: number; mode: string; reference: string | null; from: string; to: string; by: string; note: string | null }[];
  notes: { id: number; at: string; author: string; body: string }[];
  alerts: { id: number; at: string; kind: string; detail: Record<string, unknown>; seenAt: string | null; seenBy: string | null }[];
  requests: IdRequest[];
  support: { id: string; agent: string; reason: string; readOnly: boolean; createdAt: string; expiresAt: string; usedAt: string | null; endedAt: string | null; active: boolean }[];
  timeline: { at: string; who: string; action: string; data: Record<string, unknown> }[];
}
export interface IdRequest {
  id: number; at: string; by: string; changes: Record<string, string>; note: string | null; status: 'open' | 'done' | 'declined'; handledBy: string | null; handledAt: string | null; reply: string | null;
  propertyId?: string; property?: string; slug?: string; current?: Record<string, string | null>;
}
export interface Enquiry {
  id: number; at: string; name: string; phone: string; email: string | null; hotel: string; city: string; rooms: number | null; wants: Plan; edition: 'offline' | 'online' | 'unsure';
  message: string | null; lang: 'en' | 'hi'; status: 'new' | 'called' | 'demo' | 'won' | 'lost'; note: string | null; handledBy: string | null; handledAt: string | null; propertyId: string | null; source?: 'site' | 'demo' }
export interface AuditEntry { id: number; at: string; who: string; action: string; propertyId: string | null; property: string | null; data: Record<string, unknown> }

export const useConsoleMe = () => useQuery({
  queryKey: ['platform-me'],
  queryFn: () => api<ConsoleMe>('/platform/me').catch(e => (e instanceof ApiError && e.status === 401 ? null : Promise.reject(e))),
});
export const useClients = () => useQuery({ queryKey: ['console', 'clients'], queryFn: () => api<{ clients: Client[] }>('/platform/clients'), refetchInterval: 60_000 });

// ---- formatting ------------------------------------------------------------------------------------
const loc = (lang: string) => (lang === 'hi' ? 'hi-IN' : 'en-IN');
export const fmtDate = (iso: string | null | undefined, lang: string) => (iso ? new Date(iso).toLocaleDateString(loc(lang), { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata' }) : '—');
export const fmtWhen = (iso: string, lang: string) => new Date(iso).toLocaleString(loc(lang), { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Kolkata' });
/** A date input's value (YYYY-MM-DD) in India time. */
export const istDay = (d = new Date()) => new Date(d.getTime() + 330 * 60_000).toISOString().slice(0, 10);
export const addDaysIso = (day: string, n: number) => new Date(Date.parse(`${day}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
export const ago = (iso: string | null, t: TFunction) => {
  if (!iso) return t('console.never');
  const h = (Date.now() - Date.parse(iso)) / 3_600_000;
  return h < 1 ? t('console.minsAgo', { count: Math.max(1, Math.round(h * 60)) }) : h < 48 ? t('console.hoursAgo', { count: Math.round(h) }) : t('console.daysAgo', { count: Math.round(h / 24) });
};
/** Days from now to a date (negative: in the past). */
export const daysTo = (iso: string | null) => (iso ? Math.ceil((Date.parse(iso) - Date.now()) / 86_400_000) : null);
export const waLink = (mobile: string | null | undefined, text: string) => `https://wa.me/${mobile ? `91${mobile}` : ''}?text=${encodeURIComponent(text)}`;
export const SERIOUS = ['serious_alerts', 'key_revoked', 'sync_stale', 'suspended'];
