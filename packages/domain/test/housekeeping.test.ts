import { describe, expect, it } from 'vitest';
import { HK_PRIORITY, hkNeed, minutesBetween, type HkRoomFacts } from '../src/index.js';

const today = '2026-11-05';
const room = (r: Partial<HkRoomFacts>): HkRoomFacts => ({ hk: 'clean', outOfOrder: false, inHouse: null, arrivingToday: false, serviceDate: null, ...r });

describe('what a room needs today', () => {
  it('an empty dirty room: urgent when a booked guest arrives today', () => {
    expect(hkNeed(room({ hk: 'dirty' }), today)).toBe('departure');
    expect(hkNeed(room({ hk: 'dirty', arrivingToday: true }), today)).toBe('arrival');
    expect(HK_PRIORITY.arrival).toBeLessThan(HK_PRIORITY.departure);
  });
  it('guests leaving today: clean after checkout', () => {
    expect(hkNeed(room({ inHouse: { arrival: '2026-11-03', departure: today } }), today)).toBe('after_checkout');
  });
  it('staying guests: daily service from the second day, once a day', () => {
    expect(hkNeed(room({ inHouse: { arrival: today, departure: '2026-11-07' } }), today)).toBe('none'); // checked in today
    expect(hkNeed(room({ inHouse: { arrival: '2026-11-04', departure: '2026-11-07' } }), today)).toBe('stayover');
    expect(hkNeed(room({ inHouse: { arrival: '2026-11-04', departure: '2026-11-07' }, serviceDate: today }), today)).toBe('none');
  });
  it('with inspection on, a cleaned room waits for the supervisor, right after arrivals', () => {
    expect(hkNeed(room({ hk: 'inspect' }), today)).toBe('inspect');
    expect(HK_PRIORITY.arrival).toBeLessThan(HK_PRIORITY.inspect);
    expect(HK_PRIORITY.inspect).toBeLessThan(HK_PRIORITY.departure);
  });
  it('clean empty rooms and rooms out of order need nothing', () => {
    expect(hkNeed(room({}), today)).toBe('none');
    expect(hkNeed(room({ hk: 'dirty', outOfOrder: true }), today)).toBe('none');
  });
  it('minutes taken', () => expect(minutesBetween('2026-11-05T05:00:00Z', '2026-11-05T05:22:40Z')).toBe(23));
});
