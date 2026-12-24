/**
 * Decides on every request what this PC may do: plan and subscription from the signed licence (never from the local
 * database, whose passwords are on this PC), on a clock that only moves forward. The latest time seen is kept in
 * memory, saved to clock.json, and also recovered at start from the newest audit entry, so deleting clock.json or
 * setting the Windows clock back gains nothing.
 *
 * After a renewal the cloud's real time is known: from then on the gate measures the PC clock against it (in both
 * directions), and a clock that was wrongly far ahead (BIOS reset) is put right instead of leaving the hotel stuck.
 */
import { checkResetCode, type ClockStatus, type LicenceGate, type ResetCheck } from '@pahuna/api';
import {
  CLOCK_TOLERANCE_MS, istDay, LICENCE_GRACE_DAYS, offlineAccess, trustedClock, type LicencePayload, type LicenceReportKind, type Notice, type OfflineAccess, type PcSyncStatus, type UpdateStatus, type TrustedClock,
} from '@pahuna/domain';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { performance } from 'node:perf_hooks';

const SAVE_EVERY_MS = 5 * 60_000;

/**
 * Seen-times later than this are a clock error, not real use (the licence would be long expired by then), so they are
 * ignored one by one. Ignoring them individually matters: setting the clock to 2035, signing in, then setting it back
 * must not wipe out the real times recorded before.
 */
export const plausibleUntil = (p: LicencePayload) => new Date(Date.parse(p.expiresAt) + (LICENCE_GRACE_DAYS + 1) * 86_400_000);

export interface GateOptions {
  /** Stands in for the Windows clock in tests. */
  clock?: () => Date;
  /** Monotonic milliseconds (unaffected by clock changes); for tests. */
  mono?: () => number;
  onReport?: (kind: LicenceReportKind) => void;
  /** Cynatech's announcements from the last sync (S9). */
  notices?: () => Notice[];
  /** Sends a Business details change request to Cynatech's cloud (request.ts). */
  sendRequest?: (r: { by: string; changes: Record<string, string>; note?: string }) => Promise<{ id: number }>;
  /** 1.3.0: the online update (online-update.ts). */
  updater?: { status(): UpdateStatus; install(by: string): Promise<{ version: string }> };
  /** 1.4.2: the sync to the cloud (server.ts). */
  sync?: { status(): Promise<PcSyncStatus>; now(): Promise<PcSyncStatus> };
}

export class LocalLicenceGate implements LicenceGate {
  propertyId: string;
  private latest: number;
  private savedAt = 0;
  private ceiling: number;
  private anchor: { real: number; mono: number } | null = null;
  private reportedBehind = false;
  private trustedNow = 0;
  private readonly clock: () => Date;
  private readonly mono: () => number;

  constructor(private payload: LicencePayload, private readonly file: string, seen: readonly (Date | string | null)[], private readonly o: GateOptions = {}) {
    this.clock = o.clock ?? (() => new Date());
    this.mono = o.mono ?? (() => performance.now());
    this.propertyId = payload.propertyId;
    this.ceiling = plausibleUntil(payload).getTime();
    const plausible = [payload.issuedAt, readMark(file), ...seen].filter(d => d && new Date(d).getTime() <= this.ceiling);
    this.latest = trustedClock(new Date(0), plausible).now.getTime();
  }

  check(): OfflineAccess & { clock: ClockStatus } {
    const pc = this.clock();
    let c: TrustedClock;
    if (this.anchor) {
      const real = this.anchor.real + (this.mono() - this.anchor.mono);
      c = { now: new Date(Math.max(real, this.latest)), behindMs: Math.max(0, real - pc.getTime()), aheadMs: Math.max(0, pc.getTime() - real) };
    } else c = trustedClock(pc, [new Date(this.latest)]);
    if (c.now.getTime() <= this.ceiling) this.latest = Math.max(this.latest, c.now.getTime());
    this.trustedNow = c.now.getTime();
    if (this.latest - this.savedAt > SAVE_EVERY_MS) this.save();

    const r = offlineAccess(this.payload, c);
    if (r.access.mode === 'read_only' && r.access.reason === 'clock_behind' && !this.reportedBehind) { this.reportedBehind = true; this.o.onReport?.('clock_behind'); }
    return { ...r, clock: this.status(pc, c) };
  }

  notices(): Notice[] { return this.o.notices?.() ?? []; }
  updateStatus(): UpdateStatus | undefined { return this.o.updater?.status(); }
  installUpdate(by: string): Promise<{ version: string }> {
    return this.o.updater ? this.o.updater.install(by) : Promise.reject(Object.assign(new Error('Updates are not available on this computer.'), { code: 'no_update' }));
  }
  syncStatus(): Promise<PcSyncStatus> { return this.o.sync ? this.o.sync.status() : Promise.reject(Object.assign(new Error('Not available here.'), { code: 'no_sync' })); }
  syncNow(): Promise<PcSyncStatus> { return this.o.sync ? this.o.sync.now() : Promise.reject(Object.assign(new Error('Not available here.'), { code: 'no_sync' })); }
  sendRequest(r: { by: string; changes: Record<string, string>; note?: string }): Promise<{ id: number }> {
    return this.o.sendRequest ? this.o.sendRequest(r) : Promise.reject(Object.assign(new Error('Not available here.'), { code: 'no_internet' }));
  }

  /**
   * S10 (D-77): the owner's one-time reset code, checked against the commitments in the signed licence on the trusted
   * clock (setting the PC's date back doesn't revive an old code). Used codes are remembered in the database.
   */
  resetCheck(code: string): ResetCheck {
    this.check();
    return checkResetCode(this.payload.reset, this.payload.propertyId, code, istDay(new Date(this.trustedNow).toISOString())!);
  }

  /** A renewed licence arrived: its issue time is the cloud's real time. */
  renewed(payload: LicencePayload): void {
    this.payload = payload;
    this.ceiling = plausibleUntil(payload).getTime();
    const real = Date.parse(payload.issuedAt);
    this.anchor = { real, mono: this.mono() };
    this.latest = real;
    this.save();
  }

  save(): void {
    try { writeFileSync(this.file, JSON.stringify({ latest: new Date(this.latest).toISOString() })); this.savedAt = this.latest; }
    catch { /* the audit log still carries the time */ }
  }

  private status(pc: Date, c: TrustedClock): ClockStatus {
    const base = { pcTime: pc.toISOString(), ...(this.anchor ? { realTime: c.now.toISOString() } : {}) };
    if (c.behindMs > CLOCK_TOLERANCE_MS) return { state: 'behind', ...base, notBefore: c.now.toISOString() };
    if ((c.aheadMs ?? 0) > CLOCK_TOLERANCE_MS) return { state: 'ahead', ...base };
    if (pc.getTime() > this.ceiling) return { state: 'suspicious', ...base };
    return { state: 'ok', ...base };
  }
}

function readMark(file: string): string | null {
  try { return existsSync(file) ? (JSON.parse(readFileSync(file, 'utf8')) as { latest?: string }).latest ?? null : null; }
  catch { return null; }
}
