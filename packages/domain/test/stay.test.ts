import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  AddRoomsInput, addDays, billFor, CheckoutInput, istDate, maskIdNumber, nightsToBill, parseRoomNumbers, pendingRoomNights, roomState,
  rupeesInWords, upiLink, WalkInInput, type FolioLine,
} from '../src/index.js';

const regular = { stateCode: '05', regime: 'regular' as const, specifiedPremises: false };
let n = 0;
const line = (l: Partial<FolioLine>): FolioLine => ({ id: `L${++n}`, kind: 'charge', chargeCode: 'ROOM', description: 'Room 205, Deluxe', businessDate: '2026-11-03',
  quantity: 1, unitPaise: 390_000, amountPaise: 390_000, payMode: null, reversesId: null, ...l });
const night = (d: string, rate = 390_000, code: FolioLine['chargeCode'] = 'ROOM') => line({ businessDate: d, unitPaise: rate, amountPaise: rate, chargeCode: code });

describe('dates', () => {
  it('India’s date, not the server’s: 23:00 UTC is already tomorrow in IST', () => {
    expect(istDate(new Date('2026-11-03T18:29:00Z'))).toBe('2026-11-03');
    expect(istDate(new Date('2026-11-03T18:30:00Z'))).toBe('2026-11-04');
  });
  it('nights billed at checkout', () => {
    expect(nightsToBill('2026-11-03', '2026-11-05')).toEqual(['2026-11-03', '2026-11-04']);
    expect(nightsToBill('2026-11-03', '2026-11-03')).toEqual(['2026-11-03']); // same-day checkout is one night
    expect(nightsToBill('2026-11-03', '2026-11-04')).toHaveLength(1); // left early or on time
    expect(nightsToBill('2026-03-30', '2026-04-02')).toEqual(['2026-03-30', '2026-03-31', '2026-04-01']); // across the FY
    expect(addDays('2028-02-28', 1)).toBe('2028-02-29');
  });
});

describe('the S1 demo bill', () => {
  // Walk-in for 2 nights at ₹3,900 → laundry ₹300 → checkout with a Delhi company GSTIN.
  const lines = [night('2026-11-03'), night('2026-11-04'), line({ chargeCode: 'LAUNDRY', description: 'Laundry', businessDate: '2026-11-04', quantity: 2, unitPaise: 15_000, amountPaise: 30_000 })];
  const bill = billFor(lines, regular, { name: 'Acme Travels Pvt Ltd', gstin: '07AAACR5055K1Z9', stateCode: '07' });

  it('groups the nights into one line, as a hand-written bill would', () => {
    expect(bill.lines).toHaveLength(2);
    expect(bill.lines[0]).toMatchObject({ chargeCode: 'ROOM', quantity: 2, unitPaise: 390_000, taxablePaise: 780_000, from: '2026-11-03', to: '2026-11-05', sac: '996311', rateBp: 500 });
    expect(bill.lines[1]).toMatchObject({ chargeCode: 'LAUNDRY', quantity: 2, taxablePaise: 30_000, rateBp: 1800 });
  });
  it('CGST + SGST even for a Delhi company, and says why', () => {
    expect(bill.tax.totals).toMatchObject({ taxablePaise: 810_000, cgstPaise: 19_500 + 2_700, sgstPaise: 19_500 + 2_700, igstPaise: 0, grandTotalPaise: 854_400 });
    expect(bill.tax.notes[0]).toMatch(/Place of supply is the property/);
    expect(bill.balancePaise).toBe(854_400);
  });
  it('payments, refunds and the balance', () => {
    const paid = billFor([...lines, line({ kind: 'payment', chargeCode: null, amountPaise: 900_000, payMode: 'upi' }), line({ kind: 'refund', chargeCode: null, amountPaise: 45_600, payMode: 'cash' })], regular);
    expect(paid.paidPaise).toBe(900_000);
    expect(paid.balancePaise).toBe(0);
  });
});

describe('folio rules', () => {
  it('a reversal cancels its charge; both leave the bill', () => {
    const wrong = line({ chargeCode: 'LAUNDRY', description: 'Laundry', amountPaise: 300_000, unitPaise: 300_000 });
    const b = billFor([night('2026-11-03'), wrong, line({ kind: 'reversal', chargeCode: 'LAUNDRY', amountPaise: -300_000, reversesId: wrong.id })], regular);
    expect(b.lines.map(l => l.chargeCode)).toEqual(['ROOM']);
    expect(b.tax.totals.taxablePaise).toBe(390_000);
  });
  it('a rate change mid-stay splits the line, each night at the rate of its date', () => {
    const b = billFor([night('2025-09-21'), night('2025-09-22')], regular);
    expect(b.lines.map(l => [l.quantity, l.rateBp])).toEqual([[1, 1200], [1, 500]]);
  });
  it('extras between the nights don’t split the room line; rooms print first', () => {
    const b = billFor([night('2026-11-03'), line({ chargeCode: 'LAUNDRY', description: 'Laundry', businessDate: '2026-11-04', amountPaise: 30_000, unitPaise: 30_000 }),
      night('2026-11-04'), night('2026-11-05')], regular);
    expect(b.lines.map(l => [l.chargeCode, l.quantity])).toEqual([['ROOM', 3], ['LAUNDRY', 1]]);
  });
  it('a different price splits the line', () => {
    expect(billFor([night('2026-11-03'), night('2026-11-04', 350_000)], regular).lines).toHaveLength(2);
  });
  it('room with breakfast is taxed as accommodation on the package price', () => {
    const b = billFor([night('2026-11-03', 760_000, 'ROOM_CP')], regular);
    expect(b.lines[0]).toMatchObject({ sac: '996311', rateBp: 1800 }); // ₹7,600 package > ₹7,500
  });
  it('a homestay without GST registration gets a bill of supply, no tax', () => {
    const b = billFor([night('2026-11-03', 250_000)], { stateCode: '05', regime: 'unregistered', specifiedPremises: false });
    expect(b.tax.document).toBe('bill_of_supply');
    expect(b.tax.totals.grandTotalPaise).toBe(250_000);
  });
  it('pending nights skip what is already posted; a reversed night is waived, not charged again', () => {
    const stay = { roomNumber: '205', roomTypeName: 'Deluxe', plan: 'CP' as const, ratePaise: 430_000, arrival: '2026-11-03' };
    const posted = night('2026-11-03', 430_000, 'ROOM_CP');
    const p = pendingRoomNights(stay, [posted], nightsToBill('2026-11-03', '2026-11-06'));
    expect(p.map(l => l.businessDate)).toEqual(['2026-11-04', '2026-11-05']);
    expect(p[0]).toMatchObject({ chargeCode: 'ROOM_CP', description: 'Room 205, Deluxe, with breakfast', amountPaise: 430_000 });
    const rev = line({ kind: 'reversal', amountPaise: -430_000, reversesId: posted.id });
    expect(pendingRoomNights(stay, [posted, rev], ['2026-11-03'])).toHaveLength(0);
    expect(billFor([posted, rev], regular).tax.totals.grandTotalPaise).toBe(0);
  });
  it('property: grouping never changes the total (CGST = SGST, total = gross ± round-off)', () => {
    fc.assert(fc.property(fc.array(fc.integer({ min: 100, max: 2_000_000 }), { minLength: 1, maxLength: 10 }), rates => {
      const ls = rates.map((r, i) => night(addDays('2026-11-01', i), r));
      const b = billFor(ls, regular);
      expect(b.tax.totals.cgstPaise).toBe(b.tax.totals.sgstPaise);
      expect(b.tax.totals.taxablePaise).toBe(rates.reduce((a, r) => a + r, 0));
      expect(Math.abs(b.tax.totals.roundOffPaise)).toBeLessThanOrEqual(50);
    }));
  });
});

describe('rack', () => {
  it('room states', () => {
    const t = '2026-11-04';
    expect(roomState({ oooReason: null, hk: 'clean', inHouseDeparture: null }, t)).toBe('vac');
    expect(roomState({ oooReason: null, hk: 'dirty', inHouseDeparture: null }, t)).toBe('dirty');
    expect(roomState({ oooReason: 'Geyser', hk: 'clean', inHouseDeparture: null }, t)).toBe('ooo');
    expect(roomState({ oooReason: null, hk: 'clean', inHouseDeparture: '2026-11-06' }, t)).toBe('occ');
    expect(roomState({ oooReason: null, hk: 'clean', inHouseDeparture: t }, t)).toBe('dueout');
    expect(roomState({ oooReason: null, hk: 'clean', inHouseDeparture: '2026-11-03' }, t)).toBe('dueout'); // overstayed: still "leaving"
  });
  it('adding rooms: "101-108, 110"', () => {
    expect(parseRoomNumbers('101-104, 110 g1')).toEqual({ rooms: ['101', '102', '103', '104', '110', 'G1'] });
    expect(parseRoomNumbers('A1-A3')).toEqual({ rooms: ['A1', 'A2', 'A3'] });
    expect(parseRoomNumbers('01-03')).toEqual({ rooms: ['01', '02', '03'] });
    expect(parseRoomNumbers('108-101')).toHaveProperty('error');
    expect(parseRoomNumbers('101, 101')).toEqual({ error: '101 is listed twice' });
    expect(parseRoomNumbers('1-500')).toHaveProperty('error');
    expect(parseRoomNumbers('Room 5')).toHaveProperty('error');
    expect(AddRoomsInput.safeParse({ numbers: '', roomTypeId: crypto.randomUUID() }).success).toBe(false);
  });
});

describe('privacy and paperwork', () => {
  it('only masked ID numbers are accepted from the check-in screen', () => {
    expect(maskIdNumber('aadhaar', '2345 6789 0124')).toBe('XXXX XXXX 0124');
    expect(maskIdNumber('passport', 'z1234567')).toBe('XXXX4567');
    const base = { roomId: crypto.randomUUID(), guest: { name: 'Rohit Bisht', phone: '98370 12345' }, nights: 2, adults: 2, children: 0,
      plan: 'EP', ratePaise: 390_000, consent: { registration: true } };
    expect(WalkInInput.safeParse({ ...base, idProof: { type: 'aadhaar', masked: 'XXXX XXXX 0124' } }).success).toBe(true);
    expect(WalkInInput.safeParse({ ...base, idProof: { type: 'aadhaar', masked: '234567890124' } }).success).toBe(false);
    expect(WalkInInput.safeParse({ ...base, idProof: { type: 'passport', masked: 'Z1234567' } }).success).toBe(false);
    expect(WalkInInput.safeParse({ ...base, idProof: { type: 'aadhaar', masked: 'XXXX XXXX 0124' }, consent: { registration: false } }).success).toBe(false);
  });
  it('a wrong GSTIN is refused before checkout', () => {
    expect(CheckoutInput.safeParse({ billTo: { name: 'Acme', gstin: '07AAACR5055K1Z8' } }).success).toBe(false);
    expect(CheckoutInput.parse({ billTo: { name: 'Acme', gstin: ' 07aaacr5055k1z9 ' } }).billTo?.gstin).toBe('07AAACR5055K1Z9');
  });
  it('amount in words, Indian style', () => {
    expect(rupeesInWords(854_400)).toBe('Rupees Eight Thousand Five Hundred Forty Four only');
    expect(rupeesInWords(10_000_000)).toBe('Rupees One Lakh only');
    expect(rupeesInWords(12_345_678_950)).toBe('Rupees Twelve Crore Thirty Four Lakh Fifty Six Thousand Seven Hundred Eighty Nine and Fifty Paise only');
    expect(rupeesInWords(0)).toBe('Rupees Zero only');
  });
  it('UPI link with the amount filled in', () => {
    expect(upiLink('pineridge@okaxis', 'Hotel Pine Ridge', 409_500, 'Room 205 advance'))
      .toBe('upi://pay?pa=pineridge%40okaxis&pn=Hotel%20Pine%20Ridge&am=4095.00&cu=INR&tn=Room%20205%20advance');
    expect(() => upiLink('not a vpa', 'x', 100, '')).toThrow();
  });
});
