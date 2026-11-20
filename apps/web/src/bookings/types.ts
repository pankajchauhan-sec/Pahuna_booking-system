/** What the bookings API returns (apps/api/src/bookings/bookings.controller.ts). */
import type { LocalDate, MealPlan, Regime, TaxResult } from '@pahuna/domain';
import type { Line, RoomType, StayFacts } from '../desk/types';

export interface TapeStay {
  id: string; bookingId: string; ref: number; roomId: string | null; typeId: string; arrival: LocalDate; departure: LocalDate;
  status: 'hold' | 'confirmed' | 'in_house' | 'checked_out'; holdExpiresAt: string | null; plan: MealPlan; adults: number;
  guest: string; phone: string | null; source: string; otaRef: string | null; roomsInBooking: number;
  /** S16: the group's name, when the booking is a group. */
  group?: string | null;
}
export interface Tape {
  today: LocalDate; from: LocalDate; days: number; regime: Regime; types: RoomType[];
  rooms: { id: string; number: string; floor: string; typeId: string; oooReason: string | null }[];
  stays: TapeStay[];
  free: Record<string, Record<LocalDate, number>>;
}
export interface Booking { id: string; ref: number; status: string; createdAt: string; createdBy: string; today: LocalDate; stays: StayFacts[]; group?: Group | null }
/** S16: a group booking's master folio. */
export interface Group {
  name: string; masterFolioId: string; status: 'open' | 'closed';
  payer: { companyId: string | null; name: string | null; gstin: string | null; address: string };
  rooms: { stayId: string; room: string | null; roomType: { en: string; hi: string }; status: string; route: 'none' | 'room' | 'all' }[];
  lines: (Omit<Line, 'reversed'> & { reversed: boolean; room: string | null })[];
  pendingNights: number; totals: TaxResult['totals']; paidPaise: number; balancePaise: number; document: { id: string; number: string } | null;
}
