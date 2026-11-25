import { describe, expect, it } from 'vitest';
import { checkBillSheet, checkBookingSheet, sheetDate, signedRupeesToPaise, type MealPlan } from '../src/index.js';

describe('dates as other software writes them (D-100)', () => {
  it('reads Excel day numbers and the usual Indian formats, day first', () => {
    expect(sheetDate('46371')).toBe('2026-12-15');
    expect(sheetDate('15/12/2026')).toBe('2026-12-15');
    expect(sheetDate('5-1-27')).toBe('2027-01-05');
    expect(sheetDate('15.12.2026 14:00')).toBe('2026-12-15');
    expect(sheetDate('2026-12-15T10:30:00')).toBe('2026-12-15');
    expect(sheetDate('15-Dec-2026')).toBe('2026-12-15');
    expect(sheetDate('15 Sept 2026')).toBe('2026-09-15');
    expect(sheetDate('Dec 15, 2026')).toBe('2026-12-15');
    expect(sheetDate('')).toBe('');
    for (const bad of ['31/02/2026', '12/31/2026', 'tomorrow', '15/13/2026', '123']) expect(sheetDate(bad), bad).toBeNull();
  });
  it('reads negative amounts in a bill register', () => {
    expect(signedRupeesToPaise('-250')).toBe(-25000);
    expect(signedRupeesToPaise('(1,250.50)')).toBe(-125050);
    expect(signedRupeesToPaise('₹2,499')).toBe(249900);
    expect(signedRupeesToPaise('')).toBeNull();
    expect(Number.isNaN(signedRupeesToPaise('abc'))).toBe(true);
  });
});

const plans = (...p: MealPlan[]) => p;
const facts = {
  today: '2026-12-01', refs: ['R-1'], rooms: [{ number: '101', type: 'Deluxe' }, { number: '201', type: 'Suite' }],
  types: [{ name: 'Deluxe', plans: plans('EP', 'CP') }, { name: 'Suite', plans: plans('EP') }],
};
const H = ['Guest Name', 'Mobile No', 'Check In', 'Check Out', 'Nights', 'Room Type', 'Room No', 'Plan', 'Pax', 'Room Rate', 'Advance', 'Business Source', 'Reservation No', 'Remarks'];
const row = (o: Partial<Record<'guest' | 'arrival' | 'departure' | 'nights' | 'type' | 'room' | 'plan' | 'pax' | 'ref', string>>) =>
  [o.guest ?? 'Guest', '', o.arrival ?? '', o.departure ?? '', o.nights ?? '', o.type ?? 'Deluxe', o.room ?? '', o.plan ?? '', o.pax ?? '', '', '', '', o.ref ?? '', ''];

describe('reservations from the old software (D-100)', () => {
  it('turns a reservation list into bookings, reading the column names other software uses', () => {
    const r = checkBookingSheet([['Reservations export'], H,
      ['Anil Sharma', '+91 98370 12345', '15/12/2026', '17/12/2026', '', 'deluxe', '101', 'CP', '2', '2,800', '1000', 'Travel site', 'R-2', 'Late arrival'],
      ['Priya Negi', '', '20-Dec-2026', '', '3', 'Suite', '', '', '', '', '', 'Phone', 'R-3', ''],
    ], facts);
    expect(r.errors).toEqual([]);
    expect(r.rows[0]).toMatchObject({ guest: 'Anil Sharma', mobile: '9837012345', arrival: '2026-12-15', departure: '2026-12-17', nights: 2, type: 'Deluxe', room: '101',
      plan: 'CP', adults: 2, ratePaise: 280000, advancePaise: 100000, source: 'ota', sourceText: 'Travel site', ref: 'R-2', note: 'Late arrival' });
    expect(r.rows[1]).toMatchObject({ departure: '2026-12-23', nights: 3, plan: 'EP', adults: 2, ratePaise: null, advancePaise: 0, source: 'phone' });
  });

  it('leaves out stays that are over, guests already in, and bookings brought in before', () => {
    const r = checkBookingSheet([H,
      row({ guest: 'Old Stay', arrival: '20/11/2026', departure: '22/11/2026', ref: 'R-9' }),
      row({ guest: 'In House', arrival: '30/11/2026', departure: '03/12/2026', ref: 'R-8' }),
      row({ guest: 'Again', arrival: '10/12/2026', departure: '11/12/2026', ref: 'r-1' }),
    ], facts);
    expect(r.rows).toEqual([]);
    expect(r.errors).toEqual([]);
    expect(r.skipped!.map(s => s.line)).toEqual([2, 3, 4]);
    expect(r.skipped!.map(s => s.message).join(' | ')).toMatch(/over.*arrived on 30\/11\/2026.*already brought/);
  });

  it('names every problem by line and column', () => {
    const r = checkBookingSheet([H,
      row({ guest: 'A', arrival: '15/12/2026', departure: '14/12/2026' }),
      row({ guest: 'Bina Rawat', arrival: 'soon', type: 'Cottage' }),
      row({ guest: 'Chetan', arrival: '15/12/2026', departure: '16/12/2026', nights: '2', room: '201', plan: 'MAP', pax: '15', ref: 'X' }),
      row({ guest: 'Dev', arrival: '15/12/2026', departure: '16/12/2026', type: 'Suite', ref: 'X' }),
      row({ guest: 'Esha', arrival: '15/12/2027', departure: '16/12/2027' }),
    ], facts);
    const at = (line: number) => r.errors.filter(e => e.line === line).map(e => e.column);
    expect(at(2)).toEqual(['Guest name', 'Departure date']);
    expect(at(3)).toEqual(['Arrival date', 'Room type']);
    expect(at(4)).toEqual(['Nights', 'Room number', 'Adults', 'Meal plan (EP/CP/MAP)']);
    expect(at(5)).toEqual(['Old booking number']);
    expect(at(6)).toEqual(['Arrival date']);
  });
});

describe('old bills (D-100)', () => {
  const B = ['Invoice No', 'Invoice Date', 'Outlet', 'Customer Name', 'Phone', 'GST No', 'Sub Total', 'Total Tax', 'Grand Total', 'Payment Type'];
  const bill = (no: string, date: string, total: string) => [no, date, '', '', '', '', '', '', total, ''];

  it('reads a bill-wise register, credit notes negative', () => {
    const r = checkBillSheet([B,
      ['INV-1', '02/11/2026', 'Restaurant', 'Anil', '9837012345', '05abcde1234f1z5', '840', '42', '882', 'UPI'],
      bill('CN-1', '03/11/2026', '-882'),
    ], { today: '2026-12-01', keys: [] });
    expect(r.errors).toEqual([]);
    expect(r.rows[0]).toMatchObject({ number: 'INV-1', date: '2026-11-02', area: 'Restaurant', customer: 'Anil', mobile: '9837012345', gstin: '05ABCDE1234F1Z5',
      taxablePaise: 84000, taxPaise: 4200, totalPaise: 88200, paidBy: 'UPI' });
    expect(r.rows[1]!.totalPaise).toBe(-88200);
  });

  it('refuses an item-wise export and future dates, and leaves out bills brought in before', () => {
    const r = checkBillSheet([B,
      bill('INV-1', '02/11/2026', '882'), bill('INV-1', '02/11/2026', '100'), bill('INV-2', '02/01/2027', '100'), bill('INV-0', '01/11/2026', '100'), bill('INV-3', '01/11/2026', ''),
    ], { today: '2026-12-01', keys: ['INV-0|2026-11-01'] });
    expect(r.errors.map(e => [e.line, e.column])).toEqual([[3, 'Bill number'], [4, 'Bill date'], [6, 'Bill total']]);
    expect(r.errors[0]!.message).toMatch(/bill-wise/);
    expect(r.skipped!.map(s => s.line)).toEqual([5]);
  });
});
