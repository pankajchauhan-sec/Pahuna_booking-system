/** S15: cash change, quick cash amounts, credit at settle, delivery orders (charge on the bill, address on the slip). */
import { describe, expect, it } from 'vitest';
import { billEscPos, changeDue, daySummaryText, DELIVERY_LINE, NewOrderInput, nextDeliveryStatus, quickTenders, restaurantBill, SettleInput, tableLabel, wrap, type InvoiceSnapshot } from '../src/index.js';

const sup = { stateCode: '05', regime: 'regular' as const, specifiedPremises: false };
const outlet = '00000000-0000-4000-8000-000000000001';

describe('cash: change due and quick amounts', () => {
  it('change is what was handed over less the bill, never negative', () => {
    expect(changeDue(37_800, 50_000)).toBe(12_200);
    expect(changeDue(37_800, 37_800)).toBe(0);
    expect(changeDue(37_800, 20_000)).toBe(0);
  });
  it('exact, then the next ₹10 / ₹50 / ₹100 / ₹500, and ₹2,000; no repeats', () => {
    expect(quickTenders(37_800)).toEqual([37_800, 38_000, 40_000, 50_000, 200_000]);
    expect(quickTenders(37_850)).toEqual([37_850, 38_000, 40_000, 50_000, 200_000]);
    expect(quickTenders(50_000)).toEqual([50_000, 200_000]);
    expect(quickTenders(250_000)).toEqual([250_000]);
    expect(quickTenders(0)).toEqual([]);
  });
});

describe('settle input', () => {
  const pay = (p: object[], extra: object = {}) => SettleInput.safeParse({ payments: p, ...extra }).success;
  it('cash received must cover the cash amount, and only cash has it', () => {
    expect(pay([{ mode: 'cash', amountPaise: 37_800, tenderedPaise: 50_000 }])).toBe(true);
    expect(pay([{ mode: 'cash', amountPaise: 37_800, tenderedPaise: 30_000 }])).toBe(false);
    expect(pay([{ mode: 'upi', amountPaise: 37_800, tenderedPaise: 50_000 }])).toBe(false);
  });
  it('credit names the company, or the customer with a valid mobile', () => {
    expect(pay([{ mode: 'company', amountPaise: 100 }])).toBe(false);
    expect(pay([{ mode: 'company', amountPaise: 100 }], { companyId: outlet })).toBe(true);
    expect(pay([{ mode: 'due', amountPaise: 100 }], { due: { name: 'Ravi Rawat', phone: '12345' } })).toBe(false);
    expect(pay([{ mode: 'due', amountPaise: 100 }], { due: { name: 'Ravi Rawat', phone: '+91 98370 12345' } })).toBe(true);
    expect(pay([{ mode: 'due', amountPaise: 100 }, { mode: 'company', amountPaise: 100 }], { companyId: outlet, due: { name: 'Ravi Rawat', phone: '9837012345' } })).toBe(false);
  });
});

describe('delivery orders', () => {
  const order = (o: object) => NewOrderInput.safeParse({ outletId: outlet, kind: 'delivery', ...o });
  it('need the name, a valid mobile and the address', () => {
    expect(order({ guestName: 'Ravi', phone: '9837012345', delivery: { address: '12 Rajpur Road, Dehradun' } }).success).toBe(true);
    expect(order({ guestName: 'Ravi', phone: '', delivery: { address: '12 Rajpur Road, Dehradun' } }).success).toBe(false);
    expect(order({ guestName: 'Ravi', phone: '1234567890', delivery: { address: '12 Rajpur Road, Dehradun' } }).success).toBe(false);
    expect(order({ guestName: 'Ravi', phone: '9837012345' }).success).toBe(false);
    expect(order({ guestName: '', phone: '9837012345', delivery: { address: '12 Rajpur Road' } }).success).toBe(false);
  });
  it('preparing → out → delivered; labelled "Delivery #ref"', () => {
    expect(nextDeliveryStatus('preparing')).toBe('out');
    expect(nextDeliveryStatus('out')).toBe('delivered');
    expect(nextDeliveryStatus('delivered')).toBeNull();
    expect(tableLabel('delivery', null, null, 7)).toBe('Delivery #7');
  });
  it('the delivery charge is its own line, taxed as the food (5%), not under the service charge or discount', () => {
    const b = restaurantBill([{ description: 'Thali', qty: 2, unitPaise: 20_000 }], '2026-11-19', sup, { deliveryPaise: 4_000, discountPaise: 4_000, serviceChargeBp: 500 });
    const d = b.lines.find(l => l.description === DELIVERY_LINE)!;
    expect(d.taxablePaise).toBe(4_000);
    expect(d.rateBp).toBe(500);
    expect(d.sac).toBe('996331');
    expect(b.serviceChargePaise).toBe(1_800); // 5% of (400 − 40)
    expect(b.tax.totals.taxablePaise).toBe(36_000 + 1_800 + 4_000);
  });
  it('the printed bill carries the address for the rider', () => {
    const s: InvoiceSnapshot = { v: 1, docType: 'tax_invoice', number: 'PRR/26-27/0001', date: '2026-11-19',
      supplier: { name: 'Pine Ridge', legalName: '', address: '', gstin: null, phone: '', stateCode: '05', stateName: 'Uttarakhand', logoUrl: null, regime: 'regular' },
      recipient: { name: 'Ravi', gstin: null, address: '', stateCode: null, stateName: null }, placeOfSupply: { code: '05', name: 'Uttarakhand' }, stay: null,
      pos: { outlet: 'Pine Ridge', where: 'Delivery #7', orderRef: 7, covers: 1, delivery: { name: 'Ravi Rawat', phone: '98370 12345', address: 'Flat 4, Green Park Society, near the clock tower, Rajpur Road, Dehradun', landmark: 'Opposite the school', pay: 'cash' } },
      lines: [], totals: { taxablePaise: 0, cgstPaise: 0, sgstPaise: 0, igstPaise: 0, nonGstPaise: 0, grossPaise: 0, roundOffPaise: 0, grandTotalPaise: 0 } as InvoiceSnapshot['totals'],
      notes: [], payments: [], amountInWords: '', issuedBy: 'Aman' };
    const txt = Buffer.from(billEscPos(s, 58)).toString('latin1');
    expect(txt).toContain('Deliver to: Ravi Rawat');
    expect(txt).toContain('Mobile 98370 12345');
    expect(txt).toContain('Near Opposite the school');
    expect(txt).toContain('Payment: CASH on delivery');
    expect(wrap('Flat 4, Green Park Society, near the clock tower', 20).every(l => l.length <= 20)).toBe(true);
  });
});

describe('day summary', () => {
  it('says what went on credit, apart from what was collected', () => {
    const k = { businessDate: '2026-11-19', roomsTotal: 10, roomsOoo: 0, roomsSold: 5, roomRevenue: 0, fnbRevenue: 100_000, otherRevenue: 0,
      collections: { cash: 60_000, credit: 40_000 }, arrivals: 0, departures: 0, noShows: 0 };
    const en = daySummaryText('Pine Ridge', k);
    expect(en).toContain('Collected: Cash ₹600');
    expect(en).toContain('On credit: ₹400');
    expect(daySummaryText('Pine Ridge', k, 'hi')).toContain('उधार पर: ₹400');
  });
});
