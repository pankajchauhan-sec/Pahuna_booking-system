import { describe, expect, it } from 'vitest';
import { billEscPos, EscPos, kotAge, kotEscPos, lineAmount, MenuItemInput, NewOrderInput, posDay, routeKots, tableLabel, toBits, type InvoiceSnapshot } from '../src/index.js';

describe('ESC/POS', () => {
  it('Latin text as is, anything else as "?" (Hindi goes as a picture), and a cut at the end', () => {
    const b = new EscPos(80).line('Dal makhani').line('दाल').cut().bytes();
    const s = Buffer.from(b).toString('latin1');
    expect(s).toContain('Dal makhani\n');
    expect(s).toContain('???\n');
    expect([...b.slice(-4)]).toEqual([0x1d, 0x56, 0x42, 0x03]);
  });
  it('pictures: 1 bit per dot, rows padded to whole bytes, sent in bands', () => {
    const gray = new Uint8Array(10 * 2).fill(255); gray[0] = 0; gray[9] = 0; gray[10] = 0;
    expect([...toBits(gray, 10, 2)]).toEqual([0x80, 0x40, 0x80, 0x00]);
    const big = new EscPos(80).raster(new Uint8Array(72 * 300), 576, 300).bytes();
    expect(Buffer.from(big).indexOf(Buffer.from([0x1d, 0x76, 0x30]), 0)).toBeGreaterThan(0);
    expect(Buffer.from(big).lastIndexOf(Buffer.from([0x1d, 0x76, 0x30, 0, 72, 0, 44, 0]))).toBeGreaterThan(0); // 300 rows = 256 + 44
    expect(() => new EscPos().raster(new Uint8Array(3), 576, 1)).toThrow('raster size');
  });
});

describe('restaurant rules', () => {
  it('a line is the price plus priced notes, times the quantity', () => {
    expect(lineAmount({ qty: 2, unitPaise: 24_000, notes: [{ en: 'Extra butter', hi: '', pricePaise: 3_000 }, { en: 'No onion', hi: '', pricePaise: 0 }] })).toBe(54_000);
  });
  it('one KOT per station', () => {
    const r = routeKots([{ id: 1, stationId: 'k' }, { id: 2, stationId: 't' }, { id: 3, stationId: 'k' }]);
    expect([...r.entries()].map(([k, v]) => [k, v.map(x => x.id)])).toEqual([['k', [1, 3]], ['t', [2]]]);
  });
  it('kitchen timers: late at 15 minutes, very late at 25', () => {
    const now = Date.parse('2026-11-08T10:00:00Z');
    expect(kotAge('2026-11-08T09:50:00Z', now)).toEqual({ mins: 10, level: 'ok' });
    expect(kotAge('2026-11-08T09:44:00Z', now).level).toBe('late');
    expect(kotAge('2026-11-08T09:30:00Z', now).level).toBe('very_late');
  });
  it('the restaurant day turns at 4 am IST', () => {
    expect(posDay(new Date('2026-11-08T19:30:00Z'))).toBe('2026-11-08'); // 1 am on the 9th, India: still the 8th
    expect(posDay(new Date('2026-11-08T23:00:00Z'))).toBe('2026-11-09'); // 4:30 am
  });
  it('labels and inputs', () => {
    expect([tableLabel('dine_in', '4', null, 7), tableLabel('room_service', null, '204', 7), tableLabel('takeaway', null, null, 7)]).toEqual(['T-4', 'Room 204', 'Takeaway #7']);
    expect(NewOrderInput.safeParse({ outletId: crypto.randomUUID(), kind: 'dine_in' }).success).toBe(false); // needs a table
    expect(MenuItemInput.safeParse({ categoryId: crypto.randomUUID(), stationId: crypto.randomUUID(), nameEn: 'Dal', pricePaise: 50, veg: true }).success).toBe(false); // under ₹1
  });
});

describe('slips', () => {
  it('the KOT: big table, quantity × dish, notes underneath', () => {
    const s = Buffer.from(kotEscPos({ outlet: 'Doon Dhaba', station: 'Tandoor', number: 12, where: 'T-4', captain: 'Sunil', at: '2026-11-08T08:00:00Z',
      lines: [{ qty: 2, name: 'Butter naan', notes: ['Butter'] }], reprint: 1 })).toString('latin1');
    expect(s).toContain('T-4');
    expect(s).toContain('KOT 12 - Tandoor (REPRINT 1)');
    expect(s).toContain('13:30'); // IST
    expect(s).toContain('2 x Butter naan');
    expect(s).toContain('>> Butter');
  });
  it('the bill: GST split, total, and the cash drawer when asked', () => {
    const d = { v: 1, docType: 'tax_invoice', number: 'DDR/26-27/0042', date: '2026-11-08', supplier: { name: 'Doon Dhaba', legalName: '', address: 'Rajpur Road', gstin: '05AAECD4471K1ZL', phone: '', stateCode: '05', stateName: 'Uttarakhand', logoUrl: null, regime: 'regular' },
      recipient: { name: 'Walk-in guest', gstin: null, address: '', stateCode: null, stateName: null }, placeOfSupply: { code: '05', name: 'Uttarakhand' }, stay: null, pos: { outlet: 'Doon Dhaba', where: 'T-4', orderRef: 3, covers: 2 },
      lines: [{ chargeCode: 'FNB', description: 'Dal makhani', quantity: 1, unitPaise: 24_000, from: '2026-11-08', to: '2026-11-09', taxablePaise: 24_000, sac: '996331', rateBp: 500, cgstPaise: 600, sgstPaise: 600, igstPaise: 0, outsideGst: false }],
      totals: { taxablePaise: 24_000, cgstPaise: 600, sgstPaise: 600, igstPaise: 0, nonGstPaise: 0, grossPaise: 25_200, roundOffPaise: 0, grandTotalPaise: 25_200 }, notes: [], payments: [], amountInWords: '', issuedBy: 'Aman' } as unknown as InvoiceSnapshot;
    const b = billEscPos(d, 80, { drawer: true }), s = Buffer.from(b).toString('latin1');
    expect(s).toContain('TAX INVOICE');
    expect(s).toContain('DDR/26-27/0042');
    expect(s).toContain('CGST 2.5%');
    expect(s).toMatch(/TOTAL\s+252\.00/);
    expect(s).toContain('SAC 996331');
    expect([...b.slice(-5)]).toEqual([0x1b, 0x70, 0x00, 0x19, 0xfa]);
  });
});
