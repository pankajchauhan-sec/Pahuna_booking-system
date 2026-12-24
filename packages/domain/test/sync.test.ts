import { describe, expect, it } from 'vitest';
import { ownerDay, REPLICATED, syncProblem } from '../src/index.js';

const today = '2026-11-08';
describe("the owner's day", () => {
  const rooms = [{ id: 'r1', number: '101', active: true }, { id: 'r2', number: '102', active: true }, { id: 'r3', number: '103', active: true, ooo_reason: 'leak' }, { id: 'r4', number: '104', active: false }];
  const stays = [
    { id: 's1', booking_id: 'b1', room_id: 'r2', status: 'in_house', arrival: '2026-11-07', departure: '2026-11-08', checked_in_at: '2026-11-07T08:00:00Z' },
    { id: 's2', booking_id: 'b2', room_id: 'r1', status: 'in_house', arrival: '2026-11-08', departure: '2026-11-11', checked_in_at: '2026-11-08T05:00:00Z' },
    { id: 's3', booking_id: 'b3', room_id: null, status: 'confirmed', arrival: '2026-11-08', departure: '2026-11-09' },
    { id: 's4', booking_id: 'b4', room_id: 'r1', status: 'checked_out', arrival: '2026-11-05', departure: '2026-11-08', checked_out_at: '2026-11-08T04:00:00Z' },
  ];
  const lines = [
    { id: 'l1', kind: 'payment', pay_mode: 'upi', amount_paise: 500_000, business_date: today },
    { id: 'l2', kind: 'payment', pay_mode: 'cash', amount_paise: 200_000, business_date: today },
    { id: 'l3', kind: 'reversal', reverses_id: 'l2', amount_paise: 200_000, business_date: today }, // wrong cash entry undone
    { id: 'l4', kind: 'refund', pay_mode: 'cash', amount_paise: 50_000, business_date: today },
    { id: 'l5', kind: 'payment', pay_mode: 'card', amount_paise: 999_999, business_date: '2026-11-07' }, // yesterday
    { id: 'l6', kind: 'charge', amount_paise: 300_000, business_date: today },
  ];
  const documents = [{ number: 'PR/26-27/0042', doc_date: today, total_paise: 672_000, cgst_paise: 16_000, sgst_paise: 16_000, igst_paise: 0, recipient_name: 'Anjali Rawat', created_at: '2026-11-08T04:00:00Z' }];
  const d = ownerDay({ today, rooms, stays, lines, documents, bookings: [{ id: 'b1', guest_id: 'g1' }, { id: 'b2', guest_id: 'g2' }], guests: [{ id: 'g1', name: 'Anjali' }, { id: 'g2', name: 'Vikram' }] });

  it('counts rooms, arrivals and departures for today', () => {
    expect(d.rooms).toEqual({ total: 3, outOfOrder: 1, occupied: 2, occupancyPct: 100 });
    expect(d.arrivals).toEqual({ expected: 1, arrived: 1 });
    expect(d.departures).toEqual({ expected: 1, left: 1 });
    expect(d.inHouse.map(s => [s.room, s.guest])).toEqual([['101', 'Vikram'], ['102', 'Anjali']]);
  });
  it('money: invoices issued today, and what was collected by mode, less refunds and undone payments', () => {
    expect(d.sales).toEqual({ invoices: 1, totalPaise: 672_000, taxPaise: 32_000 });
    expect(d.collected).toEqual({ totalPaise: 450_000, byMode: { upi: 500_000, cash: -50_000 } });
  });
  it('the next 7 nights', () => {
    expect(d.next7[0]).toEqual({ date: today, occupied: 3 }); // two in house (one leaving today but still here tonight) + the booking
    expect(d.next7[1]).toEqual({ date: '2026-11-09', occupied: 1 });
  });
  it('guest secrets never leave the PC', () => {
    expect(REPLICATED.id_document).toContain('number_enc');
    expect(REPLICATED.form_c).toContain('details_enc');
    expect(Object.keys(REPLICATED)).not.toContain('id_image');
    expect(Object.keys(REPLICATED)).not.toContain('app_user');
  });
});

describe('1.4.2: a sync problem in plain words', () => {
  it('tells no internet, a blocking antivirus or firewall, a slow line and the cloud apart', () => {
    expect(syncProblem(null)).toBeNull();
    expect(syncProblem('net:ENOTFOUND')!.kind).toBe('network');
    expect(syncProblem('offline')!.kind).toBe('network'); // what PCs before 1.4.2 saved
    expect(syncProblem('net:UNABLE_TO_GET_ISSUER_CERT_LOCALLY')).toMatchObject({ kind: 'blocked', en: expect.stringContaining('antivirus') });
    expect(syncProblem('net:SELF_SIGNED_CERT_IN_CHAIN')!.kind).toBe('blocked');
    expect(syncProblem('net:ECONNRESET')).toMatchObject({ kind: 'blocked', en: expect.stringContaining('firewall') });
    expect(syncProblem('timeout')!.en).toContain('slow');
    expect(syncProblem('http_413')!.kind).toBe('cloud');
    expect(syncProblem('http_500')!.en).toContain('http_500');
    expect(syncProblem('not_this_pc')!.kind).toBe('pc');
    expect(syncProblem('something_new')).toMatchObject({ kind: 'cloud', en: expect.stringContaining('something_new'), hi: expect.stringContaining('something_new') });
  });
});
