/**
 * Decides on every request what this PC may do: plan and subscription from the signed licence (never from the local
 * database, whose passwords are on this PC), on a clock that only moves forward. The latest time seen is kept in
 * memory, saved to clock.json, and also recovered at start from the newest audit entry, so deleting clock.json or
 * setting the Windows clock back gains nothing.
 */
import type { LicenceGate } from '@pahuna/api';
import { LICENCE_GRACE_DAYS, offlineAccess, trustedClock, type LicencePayload, type OfflineAccess } from '@pahuna/domain';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';

const SAVE_EVERY_MS = 5 * 60_000;

/**
 * Seen-times later than this are a clock error, not real use (the licence would be long expired by then), so they are
 * ignored one by one. Ignoring them individually matters: setting the clock to 2035, signing in, then setting it back
 * must not wipe out the real times recorded before.
 */
export const plausibleUntil = (p: LicencePayload) => new Date(Date.parse(p.expiresAt) + (LICENCE_GRACE_DAYS + 1) * 86_400_000);

export class LocalLicenceGate implements LicenceGate {
  readonly propertyId: string;
  private latest: number;
  private savedAt = 0;
  private readonly ceiling: number;

  constructor(private readonly payload: LicencePayload, private readonly file: string, seen: readonly (Date | string | null)[],
    private readonly clock: () => Date = () => new Date()) {
    this.propertyId = payload.propertyId;
    this.ceiling = plausibleUntil(payload).getTime();
    const plausible = [payload.issuedAt, readMark(file), ...seen].filter(d => d && new Date(d).getTime() <= this.ceiling);
    this.latest = trustedClock(new Date(0), plausible).now.getTime();
  }

  check(): OfflineAccess {
    const c = trustedClock(this.clock(), [new Date(this.latest)]);
    if (c.now.getTime() <= this.ceiling) this.latest = c.now.getTime();
    if (this.latest - this.savedAt > SAVE_EVERY_MS) this.save();
    return offlineAccess(this.payload, c);
  }

  save(): void {
    try { writeFileSync(this.file, JSON.stringify({ latest: new Date(this.latest).toISOString() })); this.savedAt = this.latest; }
    catch { /* the audit log still carries the time */ }
  }
}

function readMark(file: string): string | null {
  try { return existsSync(file) ? (JSON.parse(readFileSync(file, 'utf8')) as { latest?: string }).latest ?? null : null; }
  catch { return null; }
}
