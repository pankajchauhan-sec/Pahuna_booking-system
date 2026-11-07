/** Rooms on the rack: their state tonight, and adding many at once ("101-108, 110"). */
import type { LocalDate } from './gst.js';

/**
 * The six states of a rack tile (design: colour + icon + plain words).
 * arr arrives with bookings (S2); until then a room is never "arriving".
 */
export type RoomState = 'vac' | 'occ' | 'dueout' | 'arr' | 'dirty' | 'ooo';
export const ROOM_STATES: RoomState[] = ['arr', 'dueout', 'occ', 'dirty', 'ooo', 'vac'];

/** hk 'inspect': cleaned, waiting for the supervisor; not Ready yet, so it shows as Needs cleaning. */
export interface RoomFacts { oooReason: string | null; hk: 'clean' | 'dirty' | 'inspect'; inHouseDeparture: LocalDate | null; arrivingToday?: boolean }

export function roomState(r: RoomFacts, today: LocalDate): RoomState {
  if (r.inHouseDeparture) return r.inHouseDeparture <= today ? 'dueout' : 'occ';
  if (r.oooReason) return 'ooo';
  if (r.arrivingToday) return 'arr';
  return r.hk === 'clean' ? 'vac' : 'dirty';
}

/** 101, G1, A12, 12B, PH1: digits with at most two letters before and one after. */
export const ROOM_NO_RE = /^[A-Z]{0,2}\d{1,4}[A-Z]?$/;
export const MAX_ROOMS_AT_ONCE = 100;

/**
 * "101-108, 110 G1" → 101…108, 110, G1. A range keeps a letter prefix ("A1-A4") and the number's width ("01-03").
 * Otherwise an error people can act on.
 */
export function parseRoomNumbers(input: string): { rooms: string[] } | { error: string } {
  const out: string[] = [];
  for (const raw of input.toUpperCase().split(/[\s,;]+/).filter(Boolean)) {
    const m = /^([A-Z]*)(\d+)-\1?(\d+)$/.exec(raw);
    if (m) {
      const [, pre = '', a = '', b = ''] = m, from = Number(a), to = Number(b);
      if (to < from) return { error: `${raw}: the second number must be bigger` };
      if (to - from + 1 > MAX_ROOMS_AT_ONCE) return { error: `${raw}: at most ${MAX_ROOMS_AT_ONCE} rooms at once` };
      for (let n = from; n <= to; n++) out.push(`${pre}${String(n).padStart(a.length, '0')}`);
    } else if (ROOM_NO_RE.test(raw)) out.push(raw);
    else return { error: `${raw}: use a room number, like 101 or G1` };
  }
  if (!out.length) return { error: 'Type room numbers, like 101-108' };
  if (out.length > MAX_ROOMS_AT_ONCE) return { error: `At most ${MAX_ROOMS_AT_ONCE} rooms at once` };
  const bad = out.find(r => !ROOM_NO_RE.test(r));
  if (bad) return { error: `${bad}: use a room number, like 101 or G1` };
  const dup = out.find((r, i) => out.indexOf(r) !== i);
  if (dup) return { error: `${dup} is listed twice` };
  return { rooms: out };
}
