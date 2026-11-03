import type { LicencePayload } from '@pahuna/domain';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { LocalLicenceGate } from '../src/gate.js';

const DAY = 86_400_000, T0 = Date.parse('2026-11-01T10:00:00Z');
const at = (d: number) => new Date(T0 + d * DAY);
const payload: LicencePayload = {
  v: 1, propertyId: 'p1', slug: 'gangaview', name: 'Ganga View', plan: 'rooms', status: 'active', trialEndsAt: null,
  validUntil: at(365).toISOString(), device: 'pc', issuedAt: at(0).toISOString(), expiresAt: at(60).toISOString(),
};
const file = () => join(mkdtempSync(join(tmpdir(), 'pahuna-gate-')), 'clock.json');

describe('licence gate clock', () => {
  it('a clock set back while running is caught, and recovers once corrected', () => {
    let now = at(5);
    const g = new LocalLicenceGate(payload, file(), [], { clock: () => now });
    expect(g.check().access).toEqual({ mode: 'full' });
    now = at(2); expect(g.check().access).toEqual({ mode: 'read_only', reason: 'clock_behind' });
    now = at(5); expect(g.check().access).toEqual({ mode: 'full' });
  });

  it('remembers the latest time in clock.json across restarts', () => {
    const f = file(); let now = at(10);
    new LocalLicenceGate(payload, f, [], { clock: () => now }).check();
    expect(JSON.parse(readFileSync(f, 'utf8')).latest).toBe(at(10).toISOString());
    now = at(4);
    expect(new LocalLicenceGate(payload, f, [], { clock: () => now }).check().access).toMatchObject({ reason: 'clock_behind' });
  });

  it('jumping to 2035 and back does not wipe out the real times seen before', () => {
    const f = file(); let now = at(10);
    const g = new LocalLicenceGate(payload, f, [], { clock: () => now }); g.check();
    now = new Date('2035-01-01'); g.check(); g.save();
    now = at(1);
    expect(g.check().access).toMatchObject({ reason: 'clock_behind' });
    expect(new LocalLicenceGate(payload, f, [at(10), new Date('2035-01-01')], { clock: () => now }).check().access).toMatchObject({ reason: 'clock_behind' });
  });

  it('a clock briefly far in the future (BIOS glitch) does not lock an honest hotel after it is fixed', () => {
    const f = file(); let now = at(10);
    const g = new LocalLicenceGate(payload, f, [], { clock: () => now }); g.check();
    now = new Date('2035-01-01'); g.check();
    now = at(10.5);
    expect(new LocalLicenceGate(payload, f, [new Date('2035-01-01')], { clock: () => now }).check().access).toEqual({ mode: 'full' });
  });

  it('the sign-in screen gets the clock status: behind (with the earliest correct date), ok, suspicious', () => {
    let now = at(10);
    const g = new LocalLicenceGate(payload, file(), [], { clock: () => now });
    expect(g.check().clock.state).toBe('ok');
    now = at(3);
    expect(g.check().clock).toMatchObject({ state: 'behind', pcTime: at(3).toISOString(), notBefore: at(10).toISOString() });
    now = new Date('2035-01-01');
    expect(g.check().clock.state).toBe('suspicious');
  });

  it('reports a clock set back once, for Cynatech', () => {
    let now = at(10); const kinds: string[] = [];
    const g = new LocalLicenceGate(payload, file(), [], { clock: () => now, onReport: k => kinds.push(k) });
    g.check(); now = at(3); g.check(); g.check();
    expect(kinds).toEqual(['clock_behind']);
  });
});

describe('after a renewal the real time is known', () => {
  const renewedAt = (d: number): LicencePayload => ({ ...payload, issuedAt: at(d).toISOString(), expiresAt: at(d + 60).toISOString() });

  it('a PC clock ahead of the real time is caught, then fine once corrected', () => {
    let now = at(30), mono = 0;
    const g = new LocalLicenceGate(payload, file(), [], { clock: () => now, mono: () => mono });
    g.renewed(renewedAt(10));
    expect(g.check().access).toEqual({ mode: 'read_only', reason: 'clock_ahead' });
    expect(g.check().clock).toMatchObject({ state: 'ahead', realTime: at(10).toISOString() });
    mono = 3_600_000; now = new Date(at(10).getTime() + 3_600_000);
    expect(g.check().access).toEqual({ mode: 'full' });
  });

  it('a clock that was wrongly ahead (BIOS) no longer leaves the hotel stuck once the licence renews', () => {
    const f = file(); let now = at(30), mono = 0;
    const g = new LocalLicenceGate(payload, f, [], { clock: () => now, mono: () => mono }); g.check(); // mark at day 30
    now = at(10);
    expect(g.check().access).toMatchObject({ reason: 'clock_behind' });   // before: stuck until day 30
    g.renewed(renewedAt(10));
    expect(g.check().access).toEqual({ mode: 'full' });
    // …and after a restart, the old day-30 mark (clock.json and audit entries from before the renewal) no longer counts.
    const after = { ...renewedAt(10), auditSeq: 5 };
    expect(new LocalLicenceGate(after, f, [], { clock: () => now }).check().access).toEqual({ mode: 'full' });
  });
});
