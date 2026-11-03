import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { computeTax, DEFAULT_RULES, findRule, isSpecifiedPremises, TaxRuleError, type ChargeCode } from '../src/index.js';

const supplier = { stateCode: '05', regime: 'regular' as const };
const prop = { specifiedPremises: false };

describe('whole invoices', () => {
  it('stay across the 22 Sep 2025 rate change: each night taxed at the rate of its own date', () => {
    const r = computeTax({ supplier, property: prop, lines: [
      { chargeCode: 'ROOM', taxableValuePaise: 390_000, date: '2025-09-21' },
      { chargeCode: 'ROOM', taxableValuePaise: 390_000, date: '2025-09-22' },
    ] });
    expect(r.lines.map(l => l.rateBp)).toEqual([1200, 500]);
    expect(r.totals.cgstPaise).toBe(23_400 + 9_750);
  });

  it('mixed bill: room + room service + laundry + liquor; liquor outside GST but in the total', () => {
    const r = computeTax({ supplier, property: prop, lines: [
      { chargeCode: 'ROOM', taxableValuePaise: 780_000, unitDayValuePaise: 390_000, date: '2026-10-30' },
      { chargeCode: 'FNB_ROOMSVC', taxableValuePaise: 45_000, date: '2026-10-30' },
      { chargeCode: 'LAUNDRY', taxableValuePaise: 30_000, date: '2026-10-30' },
      { chargeCode: 'LIQUOR', taxableValuePaise: 120_000, date: '2026-10-30' },
    ] });
    expect(r.totals.taxablePaise).toBe(855_000);
    expect(r.totals.nonGstPaise).toBe(120_000);
    expect(r.totals.cgstPaise).toBe(19_500 + 1_125 + 2_700);
    expect(r.totals.cgstPaise).toBe(r.totals.sgstPaise);
    expect(r.totals.grandTotalPaise % 100).toBe(0);
    expect(r.totals.grossPaise + r.totals.roundOffPaise).toBe(r.totals.grandTotalPaise);
    expect(r.notes.join(' ')).toMatch(/outside GST/);
  });

  it('explains CGST + SGST for an out-of-state company', () => {
    const r = computeTax({ supplier, recipient: { gstin: '07AAACR5055K1Z9', stateCode: '07' }, property: prop,
      lines: [{ chargeCode: 'ROOM', taxableValuePaise: 390_000, date: '2026-10-30' }] });
    expect(r.interState).toBe(false);
    expect(r.placeOfSupply).toBe('05');
    expect(r.notes[0]).toMatch(/Place of supply is the property/);
  });

  it('round-off: ₹4,095.00 + 5% → ₹4,299.75 → ₹4,300 with +₹0.25 round off', () => {
    const r = computeTax({ supplier, property: prop, lines: [{ chargeCode: 'ROOM', taxableValuePaise: 409_500, date: '2026-10-30' }] });
    expect(r.totals.grossPaise).toBe(429_976); // 10,238 + 10,238 tax (each half rounded)
    expect(r.totals.grandTotalPaise).toBe(430_000);
    expect(r.totals.roundOffPaise).toBe(24);
  });

  it('refuses dates before any rule and unknown codes', () => {
    expect(() => computeTax({ supplier, property: prop, lines: [{ chargeCode: 'ROOM', taxableValuePaise: 1, date: '2017-06-30' }] })).toThrow(TaxRuleError);
    expect(() => computeTax({ supplier, property: prop, lines: [{ chargeCode: 'SPA' as ChargeCode, taxableValuePaise: 1, date: '2026-10-30' }] })).toThrow(TaxRuleError);
    expect(() => computeTax({ supplier, property: prop, lines: [{ chargeCode: 'ROOM', taxableValuePaise: 1.5, date: '2026-10-30' }] })).toThrow(RangeError);
  });

  it('the default rule table has no gaps or overlaps for rooms between ₹0 and ₹1,00,000 on any date', () => {
    for (const date of ['2022-07-18', '2024-01-01', '2025-09-21', '2025-09-22', '2030-01-01'])
      for (const v of [0, 1, 750_000, 750_001, 10_000_000]) expect(() => findRule(DEFAULT_RULES, 'accommodation', date, v, false)).not.toThrow();
  });

  it('specified premises: decided from the highest room price in the previous FY', () => {
    expect(isSpecifiedPremises(750_000)).toBe(false);
    expect(isSpecifiedPremises(750_001)).toBe(true);
    expect(isSpecifiedPremises(100_000, true)).toBe(true);
  });
});

describe('properties (any amounts)', () => {
  const code = fc.constantFrom<ChargeCode>('ROOM', 'ROOM_CP', 'FNB', 'FNB_ROOMSVC', 'LAUNDRY', 'LIQUOR', 'EXTRA_BED');
  const line = fc.record({ chargeCode: code, taxableValuePaise: fc.integer({ min: 0, max: 50_000_000 }), date: fc.constantFrom('2024-06-01', '2026-10-30') });
  const input = fc.record({ lines: fc.array(line, { minLength: 1, maxLength: 12 }), specified: fc.boolean() });

  it('CGST always equals SGST, nothing is negative, and total = lines + tax ± round-off (< ₹1)', () => {
    fc.assert(fc.property(input, ({ lines, specified }) => {
      const r = computeTax({ supplier, property: { specifiedPremises: specified }, lines });
      expect(r.totals.cgstPaise).toBe(r.totals.sgstPaise);
      r.lines.forEach(l => { expect(l.cgstPaise).toBeGreaterThanOrEqual(0); expect(l.cgstPaise).toBe(l.sgstPaise); });
      expect(Math.abs(r.totals.roundOffPaise)).toBeLessThanOrEqual(50);
      expect(r.totals.grossPaise).toBe(lines.reduce((a, l) => a + l.taxableValuePaise, 0) + r.totals.cgstPaise * 2);
    }));
  });

  it('a credit note is the exact mirror of its invoice', () => {
    fc.assert(fc.property(input, ({ lines, specified }) => {
      const inv = computeTax({ supplier, property: { specifiedPremises: specified }, lines });
      const cn = computeTax({ supplier, property: { specifiedPremises: specified }, lines: lines.map(l => ({ ...l, taxableValuePaise: -l.taxableValuePaise, unitDayValuePaise: l.taxableValuePaise })) });
      const neg = (v: number) => (v === 0 ? 0 : -v);
      expect(cn.totals.cgstPaise).toBe(neg(inv.totals.cgstPaise));
      expect(cn.totals.grossPaise).toBe(neg(inv.totals.grossPaise));
    }));
  });
});
