/**
 * The owner's alerts and audit log (S17): what is worth a look today, and how an audit entry's details read.
 * The numbers are owner decisions (D-110, D-111); the alert limit for discounts and refunds is set per hotel in
 * Admin → Controls.
 */
import { auditDatesDue } from './audit.js';
import type { LocalDate } from './gst.js';

export const ALERT_KEYS = ['nightAudit', 'unbilledKots', 'cashShort', 'bigMoney', 'leaks', 'formC', 'dirtyRooms', 'lowStock'] as const;
export type AlertKey = (typeof ALERT_KEYS)[number];

export const ALERT_RULES = {
  /** A discount or refund this big or bigger is an alert (per hotel, Admin → Controls). ₹2,000. */
  amountPaise: 200_000,
  /** Food sent to the kitchen this long ago with no bill yet. */
  kotUnbilledMinutes: 120,
  /** A vacant room still dirty after this hour (IST) can't be sold to the guests arriving. */
  checkInHour: 12,
  /** The night audit runs hourly; a day still open this long after the audit hour has been missed. */
  auditGraceHours: 1,
} as const;

/** Business days the night audit should have closed by now but hasn't (empty when it is on time). */
export function auditOverdue(auditedThrough: LocalDate | null, now: Date, auditHour = 4): LocalDate[] {
  return auditDatesDue(auditedThrough, new Date(now.getTime() - ALERT_RULES.auditGraceHours * 3_600_000), auditHour);
}

/** Past the hotel's check-in hour (IST) today. */
export const pastCheckIn = (now: Date, hour: number = ALERT_RULES.checkInHour) => new Date(now.getTime() + 330 * 60_000).getUTCHours() >= hour;

export interface AuditChange { field: string; before: unknown; after: unknown }
/**
 * Before → after pairs in an audit entry's details, as the app records them: { from, to } (a room move, a date change),
 * { before, after } objects, or a key with its old value beside it (`oldX` / `x`). Other details are shown as they are.
 */
export function auditChanges(data: unknown): AuditChange[] {
  if (!data || typeof data !== 'object' || Array.isArray(data)) return [];
  const d = data as Record<string, unknown>, out: AuditChange[] = [];
  if ('from' in d && 'to' in d && (typeof d.from !== 'object' || d.from === null)) out.push({ field: '', before: d.from, after: d.to });
  const b = d.before, a = d.after;
  if (b && a && typeof b === 'object' && typeof a === 'object') {
    for (const k of new Set([...Object.keys(b), ...Object.keys(a)])) {
      const x = (b as Record<string, unknown>)[k], y = (a as Record<string, unknown>)[k];
      if (JSON.stringify(x) !== JSON.stringify(y)) out.push({ field: k, before: x ?? null, after: y ?? null });
    }
  } else if ('before' in d && 'after' in d) out.push({ field: '', before: b ?? null, after: a ?? null });
  for (const k of Object.keys(d)) {
    const m = /^old([A-Z].*)$/.exec(k);
    if (m) { const f = m[1]![0]!.toLowerCase() + m[1]!.slice(1); if (f in d) out.push({ field: f, before: d[k], after: d[f] }); }
  }
  return out;
}
