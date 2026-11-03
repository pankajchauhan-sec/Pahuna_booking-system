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
    const g = new LocalLicenceGate(payload, file(), [], () => now);
    expect(g.check().access).toEqual({ mode: 'full' });
    now = at(2); expect(g.check().access).toEqual({ mode: 'read_only', reason: 'clock_behind' });
    now = at(5); expect(g.check().access).toEqual({ mode: 'full' });
  });

  it('remembers the latest time in clock.json across restarts', () => {
    const f = file(); let now = at(10);
    new LocalLicenceGate(payload, f, [], () => now).check();
    expect(JSON.parse(readFileSync(f, 'utf8')).latest).toBe(at(10).toISOString());
    now = at(4);
    expect(new LocalLicenceGate(payload, f, [], () => now).check().access).toMatchObject({ reason: 'clock_behind' });
  });

  it('jumping to 2035 and back does not wipe out the real times seen before', () => {
    const f = file(); let now = at(10);
    const g = new LocalLicenceGate(payload, f, [], () => now); g.check();
    now = new Date('2035-01-01'); g.check(); g.save();
    now = at(1);
    expect(g.check().access).toMatchObject({ reason: 'clock_behind' });
    expect(new LocalLicenceGate(payload, f, [at(10), new Date('2035-01-01')], () => now).check().access).toMatchObject({ reason: 'clock_behind' });
  });

  it('a clock briefly far in the future (BIOS glitch) does not lock an honest hotel after it is fixed', () => {
    const f = file(); let now = at(10);
    const g = new LocalLicenceGate(payload, f, [], () => now); g.check();
    now = new Date('2035-01-01'); g.check();
    now = at(10.5);
    expect(new LocalLicenceGate(payload, f, [new Date('2035-01-01')], () => now).check().access).toEqual({ mode: 'full' });
  });
});
