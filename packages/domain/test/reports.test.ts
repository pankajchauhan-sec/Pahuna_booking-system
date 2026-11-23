import { describe, expect, it } from 'vitest';
import { ageLedger, auditSummary, csvCell, fyStart, pct, presetOf, presetRange, reportCsv, safeAuditData, totalsOf, type ReportCol } from '../src/index.js';

describe('date presets', () => {
  it('today, yesterday, this and last month, this financial year (from 1 April)', () => {
    expect(presetRange('today', '2026-11-11')).toEqual({ from: '2026-11-11', to: '2026-11-11' });
    expect(presetRange('yesterday', '2026-03-01')).toEqual({ from: '2026-02-28', to: '2026-02-28' });
    expect(presetRange('this_month', '2026-11-11')).toEqual({ from: '2026-11-01', to: '2026-11-11' });
    expect(presetRange('last_month', '2026-01-15')).toEqual({ from: '2025-12-01', to: '2025-12-31' });
    expect(presetRange('this_fy', '2026-11-11')).toEqual({ from: '2026-04-01', to: '2026-11-11' });
    expect(presetRange('this_fy', '2027-02-10')).toEqual({ from: '2026-04-01', to: '2027-02-10' });
    expect(presetRange('last_fy', '2026-11-11')).toEqual({ from: '2025-04-01', to: '2026-03-31' });
    expect(fyStart('2026-03-31')).toBe('2025-04-01');
    expect(presetOf({ from: '2026-11-01', to: '2026-11-11' }, '2026-11-11')).toBe('this_month');
    expect(presetOf({ from: '2026-11-02', to: '2026-11-11' }, '2026-11-11')).toBeNull();
  });
});

describe('totals', () => {
  it('sums money and counts only; rates come from the caller', () => {
    const c: ReportCol[] = [{ key: 'mode', type: 'enum' }, { key: 'n', type: 'int' }, { key: 'amount', type: 'money' }, { key: 'occ', type: 'pct' }];
    expect(totalsOf(c, [{ mode: 'cash', n: 2, amount: 100, occ: 50 }, { mode: 'upi', n: 1, amount: -40, occ: 10 }], { occ: pct(1, 3) })).toEqual({ mode: 'total', n: 3, amount: 60, occ: 33.3 });
  });
});

describe('CSV for Excel', () => {
  it('rupees as plain numbers, negatives stay numbers, text guarded against formulas, quotes escaped', () => {
    expect(csvCell('money', 123_450)).toBe('1234.50');
    expect(csvCell('money', -5)).toBe('-0.05');
    expect(csvCell('text', '=SUM(A1)')).toBe("'=SUM(A1)");
    expect(csvCell('text', '-1 night')).toBe("'-1 night");
    expect(csvCell('text', 'Negi, "Mr."')).toBe('"Negi, ""Mr."""');
    expect(csvCell('pct', 66.66)).toBe('66.7');
    expect(csvCell('datetime', '2026-11-08T08:35:00.000Z')).toBe('2026-11-08 14:05');
    expect(csvCell('enum', 'upi', c => c.toUpperCase())).toBe('UPI');
    expect(csvCell('int', null)).toBe('');
  });
  it('starts with a byte-order mark so ₹ and Hindi open correctly', () => {
    const csv = reportCsv({ columns: [{ key: 'item', type: 'text' }], rows: [{ item: 'दाल मखनी' }], totals: null }, () => 'वस्तु');
    expect(csv).toBe('﻿वस्तु\r\nदाल मखनी\r\n');
  });
});

describe('city-ledger ageing', () => {
  it('payments clear the oldest invoices first; what is left is aged by invoice date', () => {
    const a = ageLedger([{ date: '2026-07-01', amountPaise: 10_000 }, { date: '2026-09-20', amountPaise: 20_000 }, { date: '2026-11-01', amountPaise: 5_000 }, { date: '2026-11-05', amountPaise: -12_000 }], '2026-11-11');
    expect(a).toEqual({ d0_30: 5_000, d31_60: 18_000, d61_90: 0, d90_plus: 0, credit: 0, owed: 23_000 });
  });
  it('an account in credit shows the credit', () => {
    expect(ageLedger([{ date: '2026-11-01', amountPaise: 1_000 }, { date: '2026-11-02', amountPaise: -1_500 }], '2026-11-11')).toMatchObject({ d0_30: 0, credit: -500, owed: -500 });
  });
});

describe('staff activity details', () => {
  it('drop secrets and mask 12-digit numbers', () => {
    const safe = safeAuditData({ room: '105', pinHash: 'x', token: 'y', aadhaar: '1234 5678 9012', nested: { password: 'p', amountPaise: 40_000 } });
    expect(safe).toEqual({ room: '105', aadhaar: 'XXXX XXXX 9012', nested: { amountPaise: 40_000 } });
    expect(auditSummary({ room: '105', amountPaise: 400_000, reason: 'Repeat guest' })).toBe('room 105 · amount ₹4,000 · reason Repeat guest');
  });
});
