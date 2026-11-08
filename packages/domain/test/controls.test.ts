import { describe, expect, it } from 'vitest';
import { billFor, CompanyPaymentInput, countPaise, tdsOn, type FolioLine } from '../src/index.js';

const sup = { stateCode: '05', regime: 'regular' as const, specifiedPremises: false };
const night = (date: string, rate: number): Omit<FolioLine, 'id'> => ({ kind: 'charge', chargeCode: 'ROOM', description: 'Room 304, Suite', businessDate: date, quantity: 1, unitPaise: rate, amountPaise: rate, payMode: null, reversesId: null });
const discount = (code: FolioLine['chargeCode'], amount: number): Omit<FolioLine, 'id'> => ({ kind: 'discount', chargeCode: code, description: 'Discount', businessDate: '2026-11-08', quantity: 1, unitPaise: -amount, amountPaise: -amount, payMode: null, reversesId: null });

describe('discounts on the bill', () => {
  it('a room discount is taxed on what the guest pays: ₹7,800 a night less ₹400 drops from 18% to 5%', () => {
    expect(billFor([night('2026-11-08', 780_000)], sup).lines[0]!.rateBp).toBe(1800);
    const b = billFor([night('2026-11-08', 780_000), discount('ROOM', 40_000)], sup);
    expect(b.lines[0]).toMatchObject({ taxablePaise: 740_000, rateBp: 500, discountPaise: 40_000 });
    expect(b.tax.totals.grandTotalPaise).toBe(777_000);
  });
  it('spreads over the lines it is on, in proportion, to the paisa', () => {
    const food = (d: string, a: number): Omit<FolioLine, 'id'> => ({ kind: 'charge', chargeCode: 'FNB', description: d, businessDate: '2026-11-08', quantity: 1, unitPaise: a, amountPaise: a, payMode: null, reversesId: null });
    const b = billFor([food('Dal', 24_000), food('Naan', 11_000), discount('FNB', 3_500)], sup);
    expect(b.lines.map(l => l.taxablePaise)).toEqual([21_600, 9_900]);
    expect(b.lines.reduce((a, l) => a + (l.discountPaise ?? 0), 0)).toBe(3_500);
  });
  it('a reversed discount no longer counts; one bigger than the charges is capped', () => {
    const d = { ...discount('ROOM', 40_000), id: 'd1' };
    const undone = billFor([night('2026-11-08', 780_000), d, { ...discount('ROOM', 40_000), kind: 'reversal', unitPaise: 40_000, amountPaise: 40_000, reversesId: 'd1', id: 'r1' }], sup);
    expect(undone.lines[0]!.taxablePaise).toBe(780_000);
    expect(billFor([night('2026-11-08', 100_000), discount('ROOM', 500_000)], sup).lines[0]!.taxablePaise).toBe(0);
  });
});

describe('cash and companies', () => {
  it('counts the drawer', () => expect(countPaise({ 500: 4, 100: 3, 10: 2 })).toBe(232_000));
  it('suggests TDS on the value before GST, to the rupee', () => expect(tdsOn(780_050, 200)).toBe(15_600));
  it('a payment needs an amount or TDS', () => {
    expect(CompanyPaymentInput.safeParse({ amountPaise: 0, tdsPaise: 0, mode: 'bank' }).success).toBe(false);
    expect(CompanyPaymentInput.safeParse({ amountPaise: 0, tdsPaise: 1500, mode: 'bank' }).success).toBe(true);
  });
});
