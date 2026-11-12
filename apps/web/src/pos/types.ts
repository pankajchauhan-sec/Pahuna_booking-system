import type { QuickNote } from '@pahuna/domain';

export interface Bi { en: string; hi: string }
export interface PosItem { id: string; categoryId: string; stationId: string; nameEn: string; nameHi: string; shortCode: string; pricePaise: number; veg: boolean; notes: QuickNote[]; available: boolean }
export interface PosSetup {
  outlets: { id: string; nameEn: string; nameHi: string; prefix: string; billPrinterId: string | null; serviceChargeBp: number }[];
  stations: { id: string; nameEn: string; nameHi: string; printerId: string | null; kotLanguage: 'en' | 'hi' }[];
  categories: { id: string; outletId: string; nameEn: string; nameHi: string }[];
  items: PosItem[];
  tables: { id: string; outletId: string; name: string; area: string; seats: number }[];
  printers: { id: string; name: string; kind: 'network' | 'hub' | 'browser'; address: string; width: 58 | 80 }[];
  inHouse: { id: string; room: string; guest: string }[];
}
export interface FloorOrder { id: string; ref: number; kind: 'dine_in' | 'takeaway' | 'room_service'; outletId: string; tableId: string | null; where: string; status: 'open' | 'billed';
  covers: number; captain: string; openedAt: string; amountPaise: number; unsent: number; readyKots: number }
export interface OrderLine { id: string; itemId: string; name: Bi; qty: number; unitPaise: number; notes: QuickNote[]; text: string; amountPaise: number; kotId: string | null; cancelled: boolean; refundedQty: number }
export interface Order {
  id: string; ref: number; kind: FloorOrder['kind']; status: 'open' | 'billed' | 'settled' | 'posted_to_room' | 'cancelled' | 'merged'; outletId: string; outlet: string; where: string;
  tableId: string | null; stayId: string | null; room: string | null; covers: number; guestName: string; captain: string; openedAt: string; documentId: string | null;
  discountPaise: number; discountReason: string | null;
  lines: OrderLine[]; kots: { id: string; number: number; status: 'new' | 'preparing' | 'ready' | 'served'; station: string; at: string }[];
  totals: { taxablePaise: number; cgstPaise: number; sgstPaise: number; grandTotalPaise: number; roundOffPaise: number };
  payments: { mode: string; amountPaise: number }[];
  /** D-13: the outlet's rate, the rate on this order now (0 when removed), and the amount before GST. */
  serviceCharge: { outletBp: number; bp: number; paise: number; removed: boolean; reason: string | null };
  /** D-66: money given back on this bill, each with its credit note. */
  refunds: { id: string; mode: string; amountPaise: number; reason: string; at: string; documentId: string; number: string; by: string }[];
}
export interface PosBill { orderId: string; ref: number; status: 'billed' | 'settled'; documentId: string; number: string; totalPaise: number; refundedPaise: number; credited: boolean;
  recipient: string; modes: string; at: string; where: string }
export const itemName = (i: { nameEn: string; nameHi: string } | Bi, lang: string) => ('nameEn' in i ? (lang === 'hi' && i.nameHi ? i.nameHi : i.nameEn) : (lang === 'hi' && i.hi ? i.hi : i.en));
