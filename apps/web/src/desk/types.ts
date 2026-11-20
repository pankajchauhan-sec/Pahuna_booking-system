/** What the front-desk API returns (apps/api/src/desk/desk.controller.ts). */
import type { ChargeCode, InvoiceLine, LocalDate, MealPlan, PayMode, Regime, RoomState, TaxResult } from '@pahuna/domain';

export interface Bilingual { en: string; hi: string }
export interface RoomType { id: string; nameEn: string; nameHi: string; maxGuests: number; rates: Record<MealPlan, number | null> }

export interface StayFacts {
  id: string; bookingId: string; ref: number; source: string; otaRef: string | null; note: string; holdExpiresAt: string | null;
  status: 'hold' | 'confirmed' | 'in_house' | 'checked_out' | 'cancelled' | 'no_show'; roomId: string | null; roomNumber: string | null; typeId: string; roomType: Bilingual;
  guest: { name: string; phone: string | null; city: string; idType: string | null; idMasked: string | null };
  arrival: LocalDate; departure: LocalDate; plan: MealPlan; ratePaise: number; adults: number; children: number;
  totalPaise: number; paidPaise: number; balancePaise: number; documentId: string | null; checkedInAt: string | null;
  /** S16: every invoice of the folio (more than one after a split bill); the group this room belongs to and what it sends to the master. */
  documentIds?: string[]; route?: 'none' | 'room' | 'all'; groupName?: string | null; masterOpen?: boolean;
}

export interface RackRoom { id: string; number: string; floor: string; typeId: string; hk: 'clean' | 'dirty' | 'inspect'; oooReason: string | null; state: RoomState; stay: StayFacts | null; arriving: StayFacts | null;
  /** Problem reported from the room; who has the room for cleaning, and since when they are cleaning it. */
  issue: string | null; housekeeper: { name: string; since: string | null } | null }
export interface Rack {
  today: LocalDate; checkoutTime: string; upiVpa: string | null; payee: string; regime: Regime; types: RoomType[]; rooms: RackRoom[];
  /** Booked guests due today, with or without a room chosen. */
  arrivals: StayFacts[];
  /** Rooms still free tonight per type, after today's bookings (by type) are counted. */
  freeTonight: Record<string, number>;
}

export interface Line {
  id: string; kind: 'charge' | 'payment' | 'refund' | 'reversal' | 'discount'; chargeCode: ChargeCode | null; description: string; businessDate: LocalDate;
  quantity: number; unitPaise: number; amountPaise: number; payMode: PayMode | null; reversesId: string | null; reason: string | null;
  source: string; createdAt: string; by: string; reversed: boolean; stayId?: string | null;
}
export interface Folio {
  today: LocalDate; upiVpa: string | null; payee: string; regime: Regime; canReverse: boolean;
  stay: StayFacts;
  lines: Line[];
  pending: Omit<Line, 'id' | 'reason' | 'source' | 'createdAt' | 'by' | 'reversed'>[];
  bill: { lines: InvoiceLine[]; totals: TaxResult['totals']; notes: string[]; document: 'tax_invoice' | 'bill_of_supply' };
  checkout: { nights: number; lines: InvoiceLine[]; totals: TaxResult['totals']; paidPaise: number; balancePaise: number };
  /** D-60: the others in the room. */
  companions: Companion[];
}
export interface Companion { id: string; guestId: string; name: string; nationality: string; ageGroup: 'adult' | 'child'; age: number | null; relation: string;
  idProof: { type: string; masked: string; verified: boolean } | null; formC: 'pending' | 'submitted' | null }

export interface DocListItem { id: string; docType: 'tax_invoice' | 'bill_of_supply'; number: string; date: LocalDate; recipient: string; gstin: string | null; room: string | null; totalPaise: number; taxPaise: number; issuedBy: string; createdAt: string }

/** Room type name in the person's language (Hindi falls back to English when the owner left it blank). */
export const typeName = (t: Bilingual | { nameEn: string; nameHi: string }, lang: string) => {
  const en = 'en' in t ? t.en : t.nameEn, hi = 'hi' in t ? t.hi : t.nameHi;
  return lang === 'hi' && hi ? hi : en;
};
