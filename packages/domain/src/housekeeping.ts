/**
 * Housekeeping: what each room needs today, and in which order. The order is the design's: a room with a guest
 * arriving comes first, then rooms already empty, then rooms to clean after today's checkouts, then daily service.
 */
import type { LocalDate } from './gst.js';

/** `inspect`: cleaned, waiting for the supervisor (hotels that turn inspection on, D-55). */
export type HkNeed = 'arrival' | 'inspect' | 'departure' | 'after_checkout' | 'stayover' | 'none';
/** Lower is more urgent. */
export const HK_PRIORITY: Record<HkNeed, number> = { arrival: 1, inspect: 2, departure: 3, after_checkout: 4, stayover: 5, none: 9 };

export interface HkRoomFacts {
  hk: 'clean' | 'dirty' | 'inspect';
  outOfOrder: boolean;
  /** The guest in the room now, if any. */
  inHouse: { arrival: LocalDate; departure: LocalDate } | null;
  /** A booked guest has this room for tonight. */
  arrivingToday: boolean;
  /** Last day the staying guest's room had its daily service. */
  serviceDate: LocalDate | null;
}

export function hkNeed(r: HkRoomFacts, today: LocalDate): HkNeed {
  if (r.outOfOrder) return 'none';
  if (r.inHouse) {
    if (r.inHouse.departure <= today) return 'after_checkout';
    // Daily service from the second day of a stay, once a day.
    return r.inHouse.arrival < today && (r.serviceDate === null || r.serviceDate < today) ? 'stayover' : 'none';
  }
  if (r.hk === 'inspect') return 'inspect';
  if (r.hk === 'dirty') return r.arrivingToday ? 'arrival' : 'departure';
  return 'none';
}

/** Minutes between two times, rounded; for "how long a room took". */
export const minutesBetween = (from: string, to: string) => Math.max(0, Math.round((Date.parse(to) - Date.parse(from)) / 60_000));
