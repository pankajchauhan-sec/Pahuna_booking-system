import { describe, expect, it } from 'vitest';
import { freeByNight, freeForStay, NewBookingInput, nightsOf, occupyingNights } from '../src/index.js';

const today = '2026-11-05';
describe('rooms free each night', () => {
  it('counts every stay of a type on each of its nights, assigned to a room or not', () => {
    const nights = nightsOf(today, '2026-11-09');
    const free = freeByNight({ DLX: 3, STE: 1 }, [
      { typeId: 'DLX', from: '2026-11-05', to: '2026-11-07' },
      { typeId: 'DLX', from: '2026-11-06', to: '2026-11-08' },
      { typeId: 'STE', from: '2026-11-08', to: '2026-11-12' },
    ], nights);
    expect(free.DLX).toEqual({ '2026-11-05': 2, '2026-11-06': 1, '2026-11-07': 2, '2026-11-08': 3 });
    expect(freeForStay(free.DLX, nightsOf('2026-11-05', '2026-11-08'))).toBe(1);
    expect(freeForStay(free.STE, ['2026-11-08'])).toBe(0);
  });
  it('which stays hold rooms', () => {
    const s = { arrival: '2026-11-03', departure: '2026-11-05' };
    expect(occupyingNights({ ...s, status: 'in_house' }, today)).toEqual({ from: '2026-11-03', to: '2026-11-06' }); // past their date: still here tonight
    expect(occupyingNights({ ...s, status: 'confirmed' }, today)).toEqual({ from: '2026-11-03', to: '2026-11-05' });
    const now = new Date('2026-11-05T10:00:00Z');
    expect(occupyingNights({ ...s, status: 'hold', holdExpiresAt: '2026-11-05T12:00:00Z' }, today, now)).not.toBeNull();
    expect(occupyingNights({ ...s, status: 'hold', holdExpiresAt: '2026-11-05T09:00:00Z' }, today, now)).toBeNull(); // ran out
    for (const status of ['cancelled', 'no_show', 'checked_out']) expect(occupyingNights({ ...s, status }, today)).toBeNull();
  });
});

describe('booking rules', () => {
  const base = { guest: { name: 'Kavya Reddy', phone: '9845012345' }, arrival: '2026-11-07', nights: 2, source: 'phone',
    rooms: [{ roomTypeId: crypto.randomUUID(), plan: 'CP', count: 2, adults: 2 }] };
  it('accepts a phone booking for two rooms of a type', () => expect(NewBookingInput.safeParse(base).success).toBe(true));
  it('a hold has no advance and no particular room; an OTA booking needs its number', () => {
    expect(NewBookingInput.safeParse({ ...base, holdHours: 6, advance: { mode: 'upi', amountPaise: 100_000 } }).success).toBe(false);
    expect(NewBookingInput.safeParse({ ...base, holdHours: 6, rooms: [{ ...base.rooms[0], count: 1, roomId: crypto.randomUUID() }] }).success).toBe(false);
    expect(NewBookingInput.safeParse({ ...base, rooms: [{ ...base.rooms[0], roomId: crypto.randomUUID() }] }).success).toBe(false); // 2 rooms, one id
    expect(NewBookingInput.safeParse({ ...base, source: 'ota' }).success).toBe(false);
    expect(NewBookingInput.safeParse({ ...base, source: 'ota', otaRef: 'BDC-4412' }).success).toBe(true);
  });
});
