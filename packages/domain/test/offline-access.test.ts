import { describe, expect, it } from 'vitest';
import { CLOCK_TOLERANCE_MS, isValidSlug, offlineAccess, trustedClock, type LicencePayload } from '../src/index.js';

const DAY = 86_400_000;
const issued = new Date('2026-11-01T10:00:00Z');
const lic = (o: Partial<LicencePayload> = {}): LicencePayload => ({
  v: 1, propertyId: 'p1', slug: 'gangaview', name: 'Ganga View', plan: 'rooms', status: 'trial',
  trialEndsAt: new Date(issued.getTime() + 7 * DAY).toISOString(), validUntil: null, device: 'pc',
  issuedAt: issued.toISOString(), expiresAt: new Date(issued.getTime() + 60 * DAY).toISOString(), ...o,
});
const at = (days: number) => new Date(issued.getTime() + days * DAY);

describe('trusted clock (offline PC)', () => {
  it('moves forward with the PC clock', () => {
    expect(trustedClock(at(2), [issued, at(1)])).toEqual({ now: at(2), behindMs: 0 });
  });
  it('never goes back: a clock set back uses the latest time already seen', () => {
    const c = trustedClock(at(1), [issued, at(9), null, undefined, 'not a date']);
    expect(c.now).toEqual(at(9)); expect(c.behindMs).toBe(8 * DAY);
  });
  it('accepts ISO strings from the database', () => {
    expect(trustedClock(at(0), [at(3).toISOString()]).now).toEqual(at(3));
  });
});

describe('offline access comes from the signed licence only', () => {
  it('trial: full access inside 7 days, view-only after', () => {
    expect(offlineAccess(lic(), trustedClock(at(6), [])).access).toEqual({ mode: 'full' });
    expect(offlineAccess(lic(), trustedClock(at(8), [])).access).toEqual({ mode: 'read_only', reason: 'trial_ended' });
  });
  it('setting the clock back does not reopen an ended trial, and is flagged', () => {
    const r = offlineAccess(lic(), trustedClock(at(3), [at(8)]));
    expect(r.access).toEqual({ mode: 'read_only', reason: 'clock_behind' });
  });
  it('a small drift back (time sync) is forgiven', () => {
    const r = offlineAccess(lic(), trustedClock(new Date(at(2).getTime() - CLOCK_TOLERANCE_MS + 1000), [at(2)]));
    expect(r.access).toEqual({ mode: 'full' });
  });
  it('paid licence: full until renewal is overdue past the grace period', () => {
    const paid = lic({ status: 'active', trialEndsAt: null, validUntil: at(365).toISOString() });
    expect(offlineAccess(paid, trustedClock(at(70), [])).licence).toEqual({ state: 'grace', daysLeft: 20 });
    expect(offlineAccess(paid, trustedClock(at(70), [])).access).toEqual({ mode: 'full' });
    expect(offlineAccess(paid, trustedClock(at(91), [])).access).toEqual({ mode: 'read_only', reason: 'licence_expired' });
  });
  it('suspended by Cynatech, and the plan, are whatever was signed', () => {
    const r = offlineAccess(lic({ status: 'suspended', plan: 'rest' }), trustedClock(at(1), []));
    expect(r).toMatchObject({ plan: 'rest', access: { mode: 'read_only', reason: 'suspended' } });
  });
});

describe('client web addresses', () => {
  it('cannot take names Cynatech uses for its own sites', () => {
    for (const s of ['pahuna', 'demo', 'api', 'mail', 'tally', 'webmail']) expect(isValidSlug(s)).toBe(false);
  });
});
