/**
 * S11: service charge on restaurant bills (D-13), refunds of settled bills (D-66), the invoice by email (D-48) and
 * other people in the room (D-60). GST on the service charge is at the food's rate and SAC.
 */
import { describe, expect, it } from 'vitest';
import {
  CompanionInput, invoiceHtml, invoiceText, refundBill, restaurantBill, restaurantLines, serviceChargeLabel, serviceChargePaise, tallyBalanced, tallyXml,
  DEFAULT_TALLY_LEDGERS, type InvoiceSnapshot,
} from '../src/index.js';

const sup = { stateCode: '05', regime: 'regular' as const, specifiedPremises: false };
const items = [{ description: 'Dal makhani', qty: 1, unitPaise: 32_000 }, { description: 'Butter naan', qty: 2, unitPaise: 6_000 }, { description: 'Masala chai', qty: 2, unitPaise: 3_000 }];
// food = 320 + 120 + 60 = ₹500

describe('service charge (D-13)', () => {
  it('is off unless the outlet turns it on: no line at all', () => {
    const b = restaurantBill(items, '2026-11-12', sup);
    expect(b.lines.map(l => l.chargeCode)).toEqual(['FNB', 'FNB', 'FNB']);
    expect(b.serviceChargePaise).toBe(0);
    expect(b.tax.totals.grandTotalPaise).toBe(52_500); // 500 + 5% GST
  });
  it('is its own line, says "optional", and is taxed at the food rate (5%, SAC 996331)', () => {
    const b = restaurantBill(items, '2026-11-12', sup, { serviceChargeBp: 500 });
    const sc = b.lines.at(-1)!;
    expect(sc).toMatchObject({ chargeCode: 'SERVICE_CHARGE', description: 'Service charge (optional) @ 5%', taxablePaise: 2_500, sac: '996331', rateBp: 500, cgstPaise: 63, sgstPaise: 63 });
    expect(b.tax.totals.taxablePaise).toBe(52_500);
    expect(b.tax.totals.cgstPaise).toBe(b.tax.totals.sgstPaise);
    // food 500 → GST 25.00 (per line, to the paisa); SC 25 → GST 1.26; total 551.26 → 551
    expect(b.tax.totals.cgstPaise + b.tax.totals.sgstPaise).toBe(2_500 + 126);
    expect(b.tax.totals.grandTotalPaise).toBe(55_100);
  });
  it('is worked out on the food after the discount', () => {
    const b = restaurantBill(items, '2026-11-12', sup, { serviceChargeBp: 1000, discountPaise: 5_000 });
    expect(b.serviceChargePaise).toBe(4_500); // 10% of ₹450
    expect(b.tax.totals.taxablePaise).toBe(45_000 + 4_500);
  });
  it('follows the restaurant rate: 18% (SAC 996332) in specified premises; no GST on a bill of supply', () => {
    const sp = restaurantBill(items, '2026-11-12', { ...sup, specifiedPremises: true }, { serviceChargeBp: 500 });
    expect(sp.lines.at(-1)).toMatchObject({ sac: '996332', rateBp: 1800, cgstPaise: 225, sgstPaise: 225 });
    const comp = restaurantBill(items, '2026-11-12', { ...sup, regime: 'composition' }, { serviceChargeBp: 500 });
    expect(comp.tax.document).toBe('bill_of_supply');
    expect(comp.tax.totals.grandTotalPaise).toBe(52_500);
  });
  it('rounds to the paisa, and the label never hides it', () => {
    expect(serviceChargePaise(33_333, 750)).toBe(2_500);
    expect(serviceChargePaise(10_000, 0)).toBe(0);
    expect(serviceChargeLabel(250, 'hi')).toBe('सर्विस चार्ज (वैकल्पिक) 2.5%');
  });
  it('goes to a room folio as its own SERVICE_CHARGE line after the food', () => {
    const l = restaurantLines(items, '2026-11-12', { serviceChargeBp: 500, chargeCode: 'FNB_ROOMSVC' });
    expect(l.map(x => [x.chargeCode, x.amountPaise])).toEqual([['FNB_ROOMSVC', 32_000], ['FNB_ROOMSVC', 12_000], ['FNB_ROOMSVC', 6_000], ['SERVICE_CHARGE', 2_500]]);
  });
});

const snapshot = (over: Partial<InvoiceSnapshot> = {}): InvoiceSnapshot => {
  const b = restaurantBill(items, '2026-11-12', sup, { serviceChargeBp: 500, discountPaise: 5_000 });
  return {
    v: 1, docType: 'tax_invoice', number: 'PRR/26-27/0007', date: '2026-11-12',
    supplier: { name: 'Pine Ridge · Rasoi', legalName: 'Pine Ridge Hospitality LLP', address: 'Mall Road, Mussoorie <UK>', gstin: '05ABCDE1234F1Z5', phone: '0135 263 2000', stateCode: '05', stateName: 'Uttarakhand', logoUrl: null, regime: 'regular' },
    recipient: { name: 'Walk-in guest', gstin: null, address: '', stateCode: null, stateName: null },
    placeOfSupply: { code: '05', name: 'Uttarakhand' }, stay: null, pos: { outlet: 'Rasoi', where: 'T-2', orderRef: 7, covers: 2, serviceChargeBp: 500 },
    lines: b.lines, totals: b.tax.totals, notes: [], payments: [{ kind: 'payment', mode: 'upi', amountPaise: b.tax.totals.grandTotalPaise, date: '2026-11-12' }],
    amountInWords: 'Rupees Four Hundred Ninety Eight only', issuedBy: 'Ramesh', ...over,
  };
};

describe('refund of some items (D-66)', () => {
  it('gives back their share of the discount and the service charge, at the invoice\'s own rate', () => {
    const orig = snapshot();
    const r = refundBill(orig, [{ description: 'Masala chai', qty: 2, unitPaise: 3_000 }], { foodGrossPaise: 50_000, discountPaise: 5_000 });
    // ₹60 of ₹500: discount share ₹6 → ₹54; SC 5% = ₹2.70; GST 5% on both
    expect(r.lines.map(l => [l.chargeCode, l.taxablePaise])).toEqual([['FNB', 5_400], ['SERVICE_CHARGE', 270]]);
    expect(r.tax.totals.taxablePaise).toBe(5_670);
    expect(r.tax.totals.grandTotalPaise).toBe(6_000); // 56.70 + 2.84 GST = 59.54 → 60
  });
  it('keeps the frozen rate even if the restaurant has since become "specified premises"', () => {
    const r = refundBill(snapshot(), [{ description: 'Dal makhani', qty: 1, unitPaise: 32_000 }], { foodGrossPaise: 50_000, discountPaise: 0 });
    expect(r.lines.every(l => l.rateBp === 500 && l.sac === '996331')).toBe(true);
  });
  it('no service charge comes back when the guest had it removed', () => {
    const r = refundBill(snapshot({ pos: { outlet: 'Rasoi', where: 'T-2', orderRef: 7, covers: 2, serviceChargeBp: 0 } }), [{ description: 'Dal makhani', qty: 1, unitPaise: 32_000 }], { foodGrossPaise: 50_000, discountPaise: 0 });
    expect(r.serviceChargePaise).toBe(0);
  });
});

describe('the invoice by email and WhatsApp (D-48)', () => {
  it('HTML: the property, GSTIN, every line with SAC and CGST / SGST, the totals; text is escaped', () => {
    const h = invoiceHtml(snapshot());
    expect(h).toContain('Pine Ridge · Rasoi');
    expect(h).toContain('Mall Road, Mussoorie &lt;UK&gt;');
    expect(h).toContain('GSTIN 05ABCDE1234F1Z5');
    expect(h).toContain('996331');
    expect(h).toContain('Service charge (optional) @ 5%');
    expect(h).toContain('CGST');
    expect(h).toContain('Rupees Four Hundred Ninety Eight only');
    expect(h).not.toMatch(/<script/i);
  });
  it('in Hindi the labels are bilingual; the legal words stay', () => {
    const h = invoiceHtml(snapshot(), 'hi');
    expect(h).toContain('कर बीजक / Tax invoice');
    expect(h).toContain('lang="hi"');
    expect(h).toContain('GSTIN 05ABCDE1234F1Z5');
  });
  it('the WhatsApp text is a short summary with the total', () => {
    const w = invoiceText(snapshot());
    expect(w).toContain('PRR/26-27/0007');
    expect(w).toMatch(/\*Total: ₹[\d,]+\.\d\d\*/);
  });
});

describe('Tally with a service charge', () => {
  it('posts it to its own ledger and the voucher still balances', () => {
    const v = { kind: 'sales' as const, number: 'PRR/26-27/0007', date: '2026-11-12', party: 'Cash Sales', partyGstin: null, room: 0, food: 45_000, other: 0, service: 2_250,
      cgst: 1_181, sgst: 1_181, igst: 0, roundOff: -12, total: 49_600, narration: 'x' };
    expect(tallyBalanced(v)).toBe(true);
    const x = tallyXml('Pine Ridge', [v]);
    expect(x).toContain('<LEDGERNAME>Service Charge</LEDGERNAME><ISDEEMEDPOSITIVE>No</ISDEEMEDPOSITIVE><AMOUNT>22.50</AMOUNT>');
    expect(DEFAULT_TALLY_LEDGERS.serviceCharge).toBe('Service Charge');
  });
});

describe('other people in the room (D-60)', () => {
  const aadhaar = { type: 'aadhaar' as const, masked: 'XXXX XXXX 1234' };
  it('every adult needs an ID; an Indian child may come without one', () => {
    expect(CompanionInput.safeParse({ name: 'Mohan Rawat', ageGroup: 'adult', relation: 'spouse' }).success).toBe(false);
    expect(CompanionInput.safeParse({ name: 'Mohan Rawat', ageGroup: 'adult', relation: 'spouse', idProof: aadhaar }).success).toBe(true);
    expect(CompanionInput.safeParse({ name: 'Aarav Rawat', ageGroup: 'child', age: 9, relation: 'child' }).success).toBe(true);
    expect(CompanionInput.safeParse({ name: 'Aarav Rawat', ageGroup: 'child', age: 19, relation: 'child' }).success).toBe(false);
  });
  it('Aadhaar travels masked only', () => {
    expect(CompanionInput.safeParse({ name: 'Mohan Rawat', ageGroup: 'adult', relation: 'spouse', idProof: { type: 'aadhaar', masked: '234567891234' } }).success).toBe(false);
  });
  it('a foreign companion, child or not, needs a passport and their own Form C', () => {
    const passport = { type: 'passport' as const, masked: 'XXXX1234', passport: { number: 'Z1231234', country: 'GBR', expires: '2030-01-01' } };
    const formC = { birthDate: '2016-01-01', passportIssuedAt: 'London', passportIssuedOn: '2020-01-01', arrivedIndiaOn: '2026-11-01', portOfArrival: 'Delhi airport', addressAbroad: '12 High St, Leeds',
      visaNumber: 'V123', visaType: 'tourist', visaExpires: '2027-01-01' };
    expect(CompanionInput.safeParse({ name: 'Emma Smith', ageGroup: 'child', age: 10, relation: 'child', nationality: 'GBR' }).success).toBe(false);
    expect(CompanionInput.safeParse({ name: 'Emma Smith', ageGroup: 'child', age: 10, relation: 'child', nationality: 'GBR', idProof: passport }).success).toBe(false);
    expect(CompanionInput.safeParse({ name: 'Emma Smith', ageGroup: 'child', age: 10, relation: 'child', nationality: 'GBR', idProof: passport, formC }).success).toBe(true);
  });
});
