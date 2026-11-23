import { describe, expect, it } from 'vitest';
import { ALERT_RULES, auditChanges, auditOverdue, pastCheckIn } from '../src/index.js';

const at = (ist: string) => new Date(Date.parse(`${ist}+05:30`));
describe("the owner's alerts (S17)", () => {
  it('the night audit is overdue only an hour after the audit hour, so its hourly run has had its chance', () => {
    expect(auditOverdue('2026-11-18', at('2026-11-20T04:30:00'))).toEqual([]); // the 19th closes at 4; it may run until 5
    expect(auditOverdue('2026-11-18', at('2026-11-20T05:10:00'))).toEqual(['2026-11-19']);
    expect(auditOverdue('2026-11-19', at('2026-11-20T13:00:00'))).toEqual([]);
    expect(auditOverdue('2026-11-16', at('2026-11-20T13:00:00'), 2)).toEqual(['2026-11-17', '2026-11-18', '2026-11-19']);
  });
  it('dirty rooms matter from the check-in hour (IST)', () => {
    expect(ALERT_RULES.checkInHour).toBe(12);
    expect(pastCheckIn(at('2026-11-20T11:59:00'))).toBe(false);
    expect(pastCheckIn(at('2026-11-20T12:00:00'))).toBe(true);
  });
});

describe('before → after in the audit log', () => {
  it('a move (from → to), before/after objects, and an old value beside the new one', () => {
    expect(auditChanges({ from: '3', to: '7' })).toEqual([{ field: '', before: '3', after: '7' }]);
    expect(auditChanges({ before: { rate: 3800, plan: 'EP' }, after: { rate: 3500, plan: 'EP' } })).toEqual([{ field: 'rate', before: 3800, after: 3500 }]);
    expect(auditChanges({ oldDeparture: '2026-11-21', departure: '2026-11-23', room: '101' })).toEqual([{ field: 'departure', before: '2026-11-21', after: '2026-11-23' }]);
  });
  it('details without a change give none (shown as they are)', () => {
    expect(auditChanges({ amountPaise: 40_000, reason: 'Repeat guest' })).toEqual([]);
    expect(auditChanges(null)).toEqual([]);
    expect(auditChanges(['a'])).toEqual([]);
    expect(auditChanges({ from: { a: 1 }, to: { a: 2 } })).toEqual([]); // nested objects stay in the details
  });
});
