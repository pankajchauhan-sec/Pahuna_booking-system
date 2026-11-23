import { describe, expect, it } from 'vitest';
import { auditDatesDue, daySummaryText, kpiRates, tallyBalanced, tallyXml, type DayKpi, type TallyVoucher } from '../src/index.js';

const at = (ist: string) => new Date(Date.parse(`${ist}+05:30`));
describe('which days the night audit closes', () => {
  it('a day closes after 4 am the next morning; 1 am still belongs to the day before', () => {
    expect(auditDatesDue('2026-11-06', at('2026-11-08T03:30:00'))).toEqual([]); // 3:30 am on the 8th: the 7th is not over yet
    expect(auditDatesDue('2026-11-06', at('2026-11-08T04:10:00'))).toEqual(['2026-11-07']);
  });
  it('a PC switched off for three days closes them all, in order; the first ever run closes only yesterday', () => {
    expect(auditDatesDue('2026-11-04', at('2026-11-08T09:00:00'))).toEqual(['2026-11-05', '2026-11-06', '2026-11-07']);
    expect(auditDatesDue(null, at('2026-11-08T09:00:00'))).toEqual(['2026-11-07']);
    expect(auditDatesDue('2026-11-07', at('2026-11-08T09:00:00'))).toEqual([]);
  });
});

const k: DayKpi = { businessDate: '2026-11-07', roomsTotal: 22, roomsOoo: 1, roomsSold: 14, roomRevenue: 5_460_000, fnbRevenue: 1_280_000, otherRevenue: 30_000,
  collections: { cash: 2_000_000, upi: 3_150_000, card: 0 }, arrivals: 5, departures: 4, noShows: 1 };
describe("the owner's numbers", () => {
  it('occupancy of rooms that could be sold, ADR and RevPAR', () => expect(kpiRates(k)).toEqual({ occupancyPct: 66.7, adrPaise: 390_000, revparPaise: 260_000 }));
  it('the day-end message, English and Hindi', () => {
    const en = daySummaryText('Hotel Pine Ridge', k);
    expect(en).toContain('*Hotel Pine Ridge* · 07/11/2026');
    expect(en).toContain('Rooms: 14/21 (66.7%) · ADR ₹3,900 · RevPAR ₹2,600');
    expect(en).toContain('Sales: ₹67,700 (rooms ₹54,600, food ₹12,800, other ₹300)');
    expect(en).toContain('Collected: Cash ₹20,000, UPI ₹31,500');
    expect(en).toContain('no-shows 1');
    expect(daySummaryText('होटल', k, 'hi')).toContain('कमरे: 14/21 (66.7%)');
  });
});

describe('Tally Prime XML', () => {
  const sale: TallyVoucher = { kind: 'sales', number: 'PR/26-27/0042', date: '2026-11-07', party: 'Acme & Sons <Delhi>', partyGstin: '07AAACR5055K1Z9',
    room: 780_000, food: 0, other: 30_000, cgst: 20_250, sgst: 20_250, igst: 0, roundOff: -50, total: 850_450, narration: 'Invoice PR/26-27/0042' };
  it('a sales voucher: party debited, sales and GST credited, names escaped', () => {
    const x = tallyXml('Pine Ridge Hospitality LLP', [sale]);
    expect(x).toContain('<SVCURRENTCOMPANY>Pine Ridge Hospitality LLP</SVCURRENTCOMPANY>');
    expect(x).toContain('<VOUCHER VCHTYPE="Sales" ACTION="Create"');
    expect(x).toContain('<DATE>20261107</DATE>');
    expect(x).toContain('<LEDGERNAME>Acme &amp; Sons &lt;Delhi&gt;</LEDGERNAME><ISDEEMEDPOSITIVE>Yes</ISDEEMEDPOSITIVE><AMOUNT>-8504.50</AMOUNT>');
    expect(x).toContain('<LEDGERNAME>Room Sales</LEDGERNAME><ISDEEMEDPOSITIVE>No</ISDEEMEDPOSITIVE><AMOUNT>7800.00</AMOUNT>');
    expect(x).toContain('<LEDGERNAME>Output CGST</LEDGERNAME><ISDEEMEDPOSITIVE>No</ISDEEMEDPOSITIVE><AMOUNT>202.50</AMOUNT>');
    expect(x).toContain('<LEDGERNAME>Round Off</LEDGERNAME><ISDEEMEDPOSITIVE>Yes</ISDEEMEDPOSITIVE><AMOUNT>-0.50</AMOUNT>');
    expect(x).not.toContain('Food Sales'); // nothing to post
    expect(tallyBalanced(sale)).toBe(true);
  });
  it('a credit note reverses every side', () => {
    const cn: TallyVoucher = { ...sale, kind: 'credit_note', number: 'CPR/26-27/0001', room: -780_000, other: -30_000, cgst: -20_250, sgst: -20_250, roundOff: 50, total: -850_450 };
    const x = tallyXml('X', [cn]);
    expect(x).toContain('VCHTYPE="Credit Note"');
    expect(x).toContain('<LEDGERNAME>Acme &amp; Sons &lt;Delhi&gt;</LEDGERNAME><ISDEEMEDPOSITIVE>No</ISDEEMEDPOSITIVE><AMOUNT>8504.50</AMOUNT>');
    expect(x).toContain('<LEDGERNAME>Room Sales</LEDGERNAME><ISDEEMEDPOSITIVE>Yes</ISDEEMEDPOSITIVE><AMOUNT>-7800.00</AMOUNT>');
    expect(tallyBalanced(cn)).toBe(true);
    expect(tallyBalanced({ ...sale, cgst: 1 })).toBe(false);
  });
});
