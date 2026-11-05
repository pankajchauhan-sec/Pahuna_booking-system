/** What the bookings API returns (apps/api/src/bookings/bookings.controller.ts). */
import type { LocalDate, MealPlan, Regime } from '@pahuna/domain';
import type { RoomType, StayFacts } from '../desk/types';

export interface TapeStay {
  id: string; bookingId: string; ref: number; roomId: string | null; typeId: string; arrival: LocalDate; departure: LocalDate;
  status: 'hold' | 'confirmed' | 'in_house' | 'checked_out'; holdExpiresAt: string | null; plan: MealPlan; adults: number;
  guest: string; phone: string | null; source: string; otaRef: string | null; roomsInBooking: number;
}
export interface Tape {
  today: LocalDate; from: LocalDate; days: number; regime: Regime; types: RoomType[];
  rooms: { id: string; number: string; floor: string; typeId: string; oooReason: string | null }[];
  stays: TapeStay[];
  free: Record<string, Record<LocalDate, number>>;
}
export interface Booking { id: string; ref: number; status: string; createdAt: string; createdBy: string; today: LocalDate; stays: StayFacts[] }
