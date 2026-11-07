/** What the housekeeping API returns (apps/api/src/hk). */
import type { HkNeed, LocalDate } from '@pahuna/domain';

export interface HkRoom {
  id: string; number: string; floor: string; type: { en: string; hi: string }; hk: 'clean' | 'dirty' | 'inspect'; oooReason: string | null; issue: string | null;
  need: HkNeed; priority: number; assignee: { id: string; name: string } | null; startedAt: string | null;
  guest: string | null; departure: LocalDate | null; arrivingToday: boolean;
}
export interface HkStaff { id: string; name: string; role: string; open: number; cleaning: string | null; doneToday: number; avgMinutes: number | null }
export interface HkBoard { today: LocalDate; inspect: boolean; rooms: HkRoom[]; staff: HkStaff[] }
export interface MyWork { today: LocalDate; rooms: HkRoom[]; doneToday: number }

/** Minutes since a time, for "cleaning for 12 min". */
export const minsSince = (iso: string) => Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 60_000));
export const NEED_STYLE: Record<HkNeed, string> = { arrival: 's-arr', inspect: 's-occ', departure: 's-dirty', after_checkout: 's-dueout', stayover: 's-occ', none: 's-vac' };
