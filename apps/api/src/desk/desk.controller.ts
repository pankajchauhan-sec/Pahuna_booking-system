import { Body, Controller, Get, HttpCode, Inject, Param, ParseUUIDPipe, Post, Query, Req as R } from '@nestjs/common';
import { audit, emit, nextCounter, nextDocSeq, withTenant, type Db, type Tx } from '@pahuna/db';
import {
  addDays, billFor, CHARGE_NAMES, ChargeInput, CheckoutInput, ExtendInput, financialYear, formatInvoiceNo, gstinStateCode, istDate, liveLines,
  normaliseMobile, nightsToBill, OutOfOrderInput, PaymentInput, pendingRoomNights, ReverseWithApproval, roomState, rupeesInWords, STATE_NAMES, DiscountInput, TransferInput, isRoomCharge, APPROVERS,
  WalkInInput, ArrivalCheckInInput, Companions, freeForStay, relationName, nightsOf, routeTo, splitLines, categoryOf, SplitCheckoutInput, moveRule, RoomMoveInput, type Bill, type LocalDate, type SplitCategory, type SplitPlan,
} from '@pahuna/domain';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { freeNights, lockTypes } from '../bookings/inventory.js';
import { finishRoom, logDirty } from '../hk/housekeeping.js';
import { DB, fail, parse, RequiresArea, type Req } from '../common.js';
import { approve } from '../controls/approvals.js';
import { addCompanions, recordRegistration } from '../guests/registration.js';
import { Vault } from '../guests/vault.js';
import { addLine, arrivingStays, inHouseStays, linesOf, pgConstraint, propertyOf, routedNightsOf, stayById, supplierOf, type LineRow, type StayRow } from './data.js';
import { companyById, issueBill, recipientOf, stayForSnapshot } from './settle.js';

const SPLIT_NAMES: Record<SplitCategory, string> = { room: 'room and taxes', food: 'food', bar: 'bar', laundry: 'laundry' };
const planOf = (i: SplitCheckoutInput, now: Record<string, number>): SplitPlan => ({ bills: i.bills.length, categories: i.categories, lines: { ...i.lines, ...now } });


export const stayFacts = (s: StayRow, bill: Bill) => ({
  id: s.id, bookingId: s.bookingId, ref: s.ref, source: s.source, otaRef: s.otaRef, note: s.note, holdExpiresAt: s.holdExpiresAt,
  status: s.status, roomId: s.roomId, roomNumber: s.roomNumber, typeId: s.typeId, roomType: { en: s.roomTypeEn, hi: s.roomTypeHi },
  guest: { name: s.guestName, phone: s.phone, city: s.city, idType: s.idType, idMasked: s.idMasked },
  arrival: s.arrival, departure: s.departure, plan: s.plan, ratePaise: s.ratePaise, adults: s.adults, children: s.children,
  totalPaise: bill.tax.totals.grandTotalPaise, paidPaise: bill.paidPaise - bill.refundedPaise, balancePaise: bill.balancePaise,
  documentId: s.documentId, documentIds: s.documentIds, checkedInAt: s.checkedInAt,
  route: s.route, groupName: s.groupName, masterOpen: !!s.masterFolioId,
});
/** Nights the guest will have paid for if they leave as planned (or today, if they are past their date). */
export const plannedNights = (s: StayRow, today: string) => nightsToBill(s.arrival, s.departure > today ? s.departure : today);
export const billing = (s: StayRow) => ({ roomNumber: s.roomNumber ?? '—', roomTypeName: s.roomTypeEn, plan: s.plan, ratePaise: s.ratePaise, arrival: s.arrival });
/** This room's nights go to its group's master folio (S16). */
export const routesNights = (s: StayRow) => !!s.masterFolioId && s.route !== 'none';
/** The folio a room night of this stay posts to. */
export const nightFolio = (s: StayRow) => (routesNights(s) ? s.masterFolioId! : s.folioId);
/**
 * A room folio's lines with the nights still to post through `through`: `toPost` are the nights not yet charged anywhere
 * (`routed`: this stay's nights already on the group's master folio), `lines` what this folio's bill shows. A room whose
 * nights go to the master shows only its own lines.
 */
export function withNights(s: StayRow, posted: LineRow[], routed: LineRow[], through: LocalDate[]) {
  const toPost = pendingRoomNights(billing(s), [...posted, ...routed], through);
  const pending = routesNights(s) ? [] : toPost;
  return { toPost, pending, lines: [...posted, ...pending] };
}

/** Front desk: the rack, walk-in check-in, the folio, checkout to a GST invoice. */
@Controller('desk') @RequiresArea('desk')
export class DeskController {
  constructor(@Inject(DB) private readonly db: Db, @Inject(Vault) private readonly vault: Vault) {}

  private tx<T>(req: Req, fn: (tx: Tx) => Promise<T>) { return withTenant(this.db, req.tenant!.id, fn); }
  private who(req: Req) { return { actorId: req.user!.id, actorLabel: req.user!.name }; }

  /** Every room with its state tonight, the guest in it and their balance; plus what the desk needs to sell a room. */
  @Get('rack')
  rack(@R() req: Req) {
    return this.tx(req, async tx => {
      const today = istDate(), prop = await propertyOf(tx), sup = supplierOf(prop);
      const types = (await tx.execute(sql`select id, name_en, name_hi, max_guests, rate_ep::text as ep, rate_cp::text as cp, rate_map::text as map
        from room_type where active order by sort, name_en`)).rows as Record<string, string | number>[];
      const rooms = (await tx.execute(sql`select r.id, r.number, r.floor, r.room_type_id, r.hk_status, r.ooo_reason, r.hk_issue, r.hk_started_at, u.name as hk_name
        from room r left join app_user u on u.id = r.hk_assignee where r.active order by r.floor, length(r.number), r.number`)).rows as
        { id: string; number: string; floor: string; room_type_id: string; hk_status: 'clean' | 'dirty' | 'inspect'; ooo_reason: string | null; hk_issue: string | null; hk_started_at: string | null; hk_name: string | null }[];
      const stays = await inHouseStays(tx), arriving = await arrivingStays(tx, today);
      const lines = await linesOf(tx, [...stays, ...arriving].map(s => s.folioId)), routed = await routedNightsOf(tx, [...stays, ...arriving]);
      const facts = (s: StayRow) => stayFacts(s, billFor(withNights(s, lines.get(s.folioId)!, routed.get(s.id)!, plannedNights(s, today)).lines, sup));
      const byRoom = new Map(stays.map(s => [s.roomId, facts(s)]));
      const arrivals = arriving.map(facts);
      const arrivingRoom = new Map(arrivals.filter(a => a.roomId).map(a => [a.roomId, a]));
      const free = await freeNights(tx, today, addDays(today, 1), today);
      return {
        today, checkoutTime: prop.checkoutTime, upiVpa: prop.upiVpa, payee: prop.name, regime: prop.regime,
        types: types.map(t => ({ id: t.id, nameEn: t.name_en, nameHi: t.name_hi, maxGuests: t.max_guests,
          rates: { EP: Number(t.ep), CP: t.cp == null ? null : Number(t.cp), MAP: t.map == null ? null : Number(t.map) } })),
        rooms: rooms.map(r => {
          const stay = byRoom.get(r.id) ?? null, arriving = arrivingRoom.get(r.id) ?? null;
          return { id: r.id, number: r.number, floor: r.floor, typeId: r.room_type_id, hk: r.hk_status, oooReason: r.ooo_reason, issue: r.hk_issue,
            housekeeper: r.hk_name ? { name: r.hk_name, since: r.hk_started_at ? new Date(r.hk_started_at).toISOString() : null } : null,
            state: roomState({ oooReason: r.ooo_reason, hk: r.hk_status, inHouseDeparture: stay?.departure ?? null, arrivingToday: !!arriving }, today), stay, arriving };
        }),
        arrivals,
        freeTonight: Object.fromEntries(Object.entries(free).map(([t, n]) => [t, n[today] ?? 0])),
      };
    });
  }

  /** Returning guest, found by phone number (the most recent one with this number). */
  @Get('guests')
  guest(@R() req: Req, @Query('phone') phone = '') {
    const m = normaliseMobile(phone);
    if (!m) return null;
    return this.tx(req, async tx => (await tx.execute(sql`select g.name, g.city, count(b.id)::int as stays, max(s.arrival)::text as last_stay
      from guest g left join booking b on b.guest_id = g.id left join stay s on s.booking_id = b.id and s.status = 'checked_out'
      where g.phone = ${m} group by g.id order by max(g.created_at) desc limit 1`)).rows[0] ?? null);
  }

  /**
   * Walk-in: guest, masked ID, consent, stay and the advance in one transaction. The price is the owner's list price
   * for the room type and meal plan; the desk can't change it (a price sent by a client is ignored). The database refuses a room that is
   * taken (exclusion constraint), so two desks can't sell the same room at the same moment.
   */
  @Post('walk-in') @HttpCode(201)
  async walkIn(@R() req: Req, @Body() body: unknown) {
    const input = parse(WalkInInput, body);
    try {
      return await this.tx(req, async tx => {
        const room = (await tx.execute(sql`select r.id, r.number, r.room_type_id, r.ooo_reason, r.hk_status, rt.name_en, rt.max_guests, rt.rate_ep::text as ep, rt.rate_cp::text as cp, rt.rate_map::text as map
          from room r join room_type rt on rt.id = r.room_type_id where r.id = ${input.roomId} and r.active for update of r`)).rows[0] as Record<string, string | number | null> | undefined;
        if (!room) return fail(404, 'not_found', 'There is no such room.');
        if (room.ooo_reason) return fail(409, 'room_out_of_order', `Room ${room.number} is out of order: ${room.ooo_reason}`);
        if (input.adults + input.children > Number(room.max_guests) + 2) return fail(422, 'too_many_guests', `Room ${room.number} takes ${room.max_guests} guests (plus extra beds).`);
        const listRate = { EP: room.ep, CP: room.cp, MAP: room.map }[input.plan];
        if (listRate == null) return fail(422, 'plan_not_offered', 'This room type has no price for that meal plan. Set it in Admin → Rooms & rates.');
        const ratePaise = Number(listRate), today = istDate(), u = req.user!;
        await lockTypes(tx, [room.room_type_id as string]);
        const free = await freeNights(tx, today, addDays(today, input.nights), today);
        if (freeForStay(free[room.room_type_id as string], nightsOf(today, addDays(today, input.nights))) < 1)
          return fail(409, 'sold_out', `Every ${room.name_en} room is booked for at least one of those nights. Pick another type or fewer nights.`);

        const guestId = await findOrAddGuest(tx, input.guest);
        const bookingId = ((await tx.execute(sql`insert into booking (property_id, guest_id, source, status, created_by, ref) values (current_property_id(), ${guestId}, 'walk_in', 'in_house', ${u.id}, ${await nextCounter(tx, 'booking')}) returning id`)).rows[0] as { id: string }).id;
        const stayId = ((await tx.execute(sql`insert into stay (property_id, booking_id, room_id, room_type_id, arrival, departure, status, plan, rate_paise, adults, children, checked_in_at, checked_in_by)
          values (current_property_id(), ${bookingId}, ${input.roomId}, ${room.room_type_id}, ${today}, ${addDays(today, input.nights)}, 'in_house', ${input.plan}, ${ratePaise},
            ${input.adults}, ${input.children}, now(), ${u.id}) returning id`)).rows[0] as { id: string }).id;
        const folioId = ((await tx.execute(sql`insert into folio (property_id, booking_id, stay_id) values (current_property_id(), ${bookingId}, ${stayId}) returning id`)).rows[0] as { id: string }).id;
        await recordRegistration(tx, this.vault, { propertyId: req.tenant!.id, userId: u.id, today, guestId, guestName: input.guest.name, stayId,
          id: input.idProof, reg: input.registration, marketing: input.consent.marketing });
        await addCompanions(tx, this.vault, { propertyId: req.tenant!.id, userId: u.id, today, stayId, companions: input.companions });
        if (input.advance) await addLine(tx, { folioId, stayId, kind: 'payment', chargeCode: null, description: 'Advance at check-in', businessDate: today, quantity: 1,
          unitPaise: input.advance.amountPaise, amountPaise: input.advance.amountPaise, payMode: input.advance.mode, reversesId: null, source: 'check_in', userId: u.id });
        await audit(tx, { ...this.who(req), action: 'stay.check_in', entity: 'stay', entityId: stayId, data: {
          room: room.number, nights: input.nights, plan: input.plan, ratePaise, idType: input.idProof.type, foreign: input.registration.nationality !== 'IND', advancePaise: input.advance?.amountPaise ?? 0,
          companions: input.companions.length } });
        // A dirty room may be sold (the guest is waiting); housekeeping hears it is now urgent.
        await emit(tx, 'room.changed', { roomId: input.roomId, state: 'occ', urgentClean: room.hk_status === 'dirty' });
        return { stayId };
      });
    } catch (e) {
      if (pgConstraint(e) === 'stay_one_in_house_per_room') fail(409, 'room_taken', 'Someone else just checked a guest into this room. Pick another room.');
      if (pgConstraint(e) === 'stay_no_double_booking') fail(409, 'room_booked', 'This room is booked for one of those nights. Pick another room, or fewer nights.');
      throw e;
    }
  }

  /**
   * A booked guest arrives: choose the room (if not chosen yet), record the ID and consent, take any more advance.
   * A guest arriving a day late is charged from today (the missed night is not billed; see D-52).
   */
  @Post('stays/:id/check-in') @HttpCode(200)
  async arrive(@R() req: Req, @Param('id', new ParseUUIDPipe()) id: string, @Body() body: unknown) {
    const input = parse(ArrivalCheckInInput, body);
    try {
      return await this.tx(req, async tx => {
        const s = await stayById(tx, id, true);
        if (!s) return fail(404, 'not_found', 'No such booking.');
        const today = istDate(), u = req.user!;
        if (s.status !== 'confirmed') return fail(409, 'not_arriving', s.status === 'hold' ? 'Confirm the hold before checking the guest in.' : 'This booking is not waiting to check in.');
        if (s.arrival > today) return fail(409, 'too_early', `This booking starts on ${s.arrival}. Change its dates first.`);
        if (s.departure <= today) return fail(409, 'booking_over', 'The dates of this booking have passed. Mark it as a no-show, or make a new booking.');
        const room = (await tx.execute(sql`select id, number, room_type_id, ooo_reason, hk_status from room where id = ${input.roomId} and active for update`)).rows[0] as
          { id: string; number: string; room_type_id: string; ooo_reason: string | null; hk_status: string } | undefined;
        if (!room) return fail(404, 'not_found', 'There is no such room.');
        if (room.room_type_id !== s.typeId) return fail(422, 'wrong_type', `Room ${room.number} is a different type from the booking.`);
        if (room.ooo_reason) return fail(409, 'room_out_of_order', `Room ${room.number} is out of order: ${room.ooo_reason}`);
        await tx.execute(sql`update guest set name = ${input.guest.name}, city = ${input.guest.city} where id = ${s.guestId}`);
        await tx.execute(sql`update stay set room_id = ${room.id}, status = 'in_house', arrival = ${today}, adults = ${input.adults}, children = ${input.children},
          checked_in_at = now(), checked_in_by = ${u.id} where id = ${s.id}`);
        await tx.execute(sql`update booking set status = 'in_house' where id = ${s.bookingId}`);
        await recordRegistration(tx, this.vault, { propertyId: req.tenant!.id, userId: u.id, today, guestId: s.guestId, guestName: input.guest.name, stayId: s.id,
          id: input.idProof, reg: input.registration, marketing: input.consent.marketing });
        await addCompanions(tx, this.vault, { propertyId: req.tenant!.id, userId: u.id, today, stayId: s.id, companions: input.companions });
        if (input.advance) await addLine(tx, { folioId: s.folioId, stayId: s.id, kind: 'payment', chargeCode: null, description: 'Advance at check-in', businessDate: today, quantity: 1,
          unitPaise: input.advance.amountPaise, amountPaise: input.advance.amountPaise, payMode: input.advance.mode, reversesId: null, source: 'check_in', userId: u.id });
        await audit(tx, { ...this.who(req), action: 'stay.check_in', entity: 'stay', entityId: s.id, data: {
          room: room.number, booking: s.ref, lateBy: s.arrival < today ? s.arrival : null, idType: input.idProof.type, advancePaise: input.advance?.amountPaise ?? 0,
          companions: input.companions.length } });
        await emit(tx, 'room.changed', { roomId: room.id, state: 'occ', urgentClean: room.hk_status === 'dirty' });
        return { stayId: s.id };
      });
    } catch (e) {
      if (pgConstraint(e) === 'stay_one_in_house_per_room') fail(409, 'room_taken', 'A guest is already in this room. Pick another room.');
      if (pgConstraint(e) === 'stay_no_double_booking') fail(409, 'room_booked', 'This room is booked by someone else for one of these nights. Pick another room.');
      throw e;
    }
  }

  /** The folio: every line, the nights still to post, the bill as planned, and the bill if they left today. */
  @Get('stays/:id')
  folio(@R() req: Req, @Param('id', new ParseUUIDPipe()) id: string) {
    return this.tx(req, async tx => {
      const s = await stayById(tx, id);
      if (!s) return fail(404, 'not_found', 'No such stay.');
      const prop = await propertyOf(tx), sup = supplierOf(prop), today = istDate();
      const posted = (await linesOf(tx, [s.folioId])).get(s.folioId)!, routed = (await routedNightsOf(tx, [s])).get(s.id)!;
      const open = s.status === 'in_house';
      const pending = open ? withNights(s, posted, routed, plannedNights(s, today)).pending : [];
      const planned = billFor([...posted, ...pending], sup);
      const leavingToday = open ? billFor(withNights(s, posted, routed, nightsToBill(s.arrival, today)).lines, sup) : planned;
      const reversed = new Set(posted.filter(l => l.kind === 'reversal').map(l => l.reversesId));
      return {
        today, upiVpa: prop.upiVpa, payee: prop.name, regime: prop.regime, canReverse: true, isApprover: APPROVERS.includes(req.user!.role),
        stay: stayFacts(s, planned),
        lines: posted.map(l => ({ ...l, reversed: reversed.has(l.id) })),
        pending,
        bill: { lines: planned.lines, totals: planned.tax.totals, notes: planned.tax.notes, document: planned.tax.document },
        checkout: { nights: open ? nightsToBill(s.arrival, today).length : 0, lines: leavingToday.lines, totals: leavingToday.tax.totals,
          paidPaise: leavingToday.paidPaise - leavingToday.refundedPaise, balancePaise: leavingToday.balancePaise },
        companions: await companionsOf(tx, s.id),
      };
    });
  }

  /**
   * Others in the room, added after check-in (D-60): someone arrives later, or the desk fills them in once the guest is
   * settled. Same rules as at check-in; each foreign person gets their own Form C (due 24 hours from the stay's arrival).
   */
  @Post('stays/:id/companions') @HttpCode(201)
  companions(@R() req: Req, @Param('id', new ParseUUIDPipe()) id: string, @Body() body: unknown) {
    const { companions } = parse(z.object({ companions: Companions.refine(c => c.length > 0, 'Add at least one person') }), body);
    return this.tx(req, async tx => {
      const s = await this.openStay(tx, id);
      const already = Number(((await tx.execute(sql`select count(*)::int as n from stay_guest where stay_id = ${id}`)).rows[0] as { n: number }).n);
      if (already + companions.length > 11) return fail(422, 'too_many_people', 'At most 12 people can be registered in one room.');
      const ids = await addCompanions(tx, this.vault, { propertyId: req.tenant!.id, userId: req.user!.id, today: istDate(), stayId: id, companions });
      await audit(tx, { ...this.who(req), action: 'stay.companions_added', entity: 'stay', entityId: id, data: {
        room: s.roomNumber, people: companions.map(c => ({ ageGroup: c.ageGroup, relation: c.relation, idType: c.idProof?.type ?? null, foreign: c.nationality !== 'IND' })) } });
      await emit(tx, 'room.changed', { roomId: s.roomId, state: 'occ' });
      return { ids };
    });
  }

  private async openStay(tx: Tx, id: string) {
    const s = await stayById(tx, id, true);
    if (!s) return fail(404, 'not_found', 'No such stay.');
    if (s.status !== 'in_house') return fail(409, 'not_in_house', 'This guest has already checked out.');
    return s;
  }

  @Post('stays/:id/charges') @HttpCode(201)
  charge(@R() req: Req, @Param('id', new ParseUUIDPipe()) id: string, @Body() body: unknown) {
    const input = parse(ChargeInput, body);
    return this.tx(req, async tx => {
      const s = await this.openStay(tx, id);
      const description = input.description ? `${CHARGE_NAMES[input.chargeCode].en} · ${input.description}` : CHARGE_NAMES[input.chargeCode].en;
      // A group room that sends all its charges to the master folio (S16).
      const folioId = routeTo(s.route, input.chargeCode, !!s.masterFolioId) === 'master' ? s.masterFolioId! : s.folioId;
      const lineId = await addLine(tx, { folioId, stayId: s.id, kind: 'charge', chargeCode: input.chargeCode, description, businessDate: istDate(),
        quantity: input.quantity, unitPaise: input.unitPaise, amountPaise: input.quantity * input.unitPaise, payMode: null, reversesId: null, source: 'desk', userId: req.user!.id });
      await audit(tx, { ...this.who(req), action: 'folio.charge', entity: 'folio_line', entityId: lineId!, data: { room: s.roomNumber, code: input.chargeCode, amountPaise: input.quantity * input.unitPaise, ...(folioId !== s.folioId ? { toGroup: s.groupName } : {}) } });
      await emit(tx, 'folio.changed', { stayId: s.id });
      return { lineId };
    });
  }

  @Post('stays/:id/payments') @HttpCode(201)
  payment(@R() req: Req, @Param('id', new ParseUUIDPipe()) id: string, @Body() body: unknown) {
    const input = parse(PaymentInput, body);
    return this.tx(req, async tx => {
      const s = await this.openStay(tx, id);
      const lineId = await addLine(tx, { folioId: s.folioId, stayId: s.id, kind: 'payment', chargeCode: null, description: 'Payment', businessDate: istDate(),
        quantity: 1, unitPaise: input.amountPaise, amountPaise: input.amountPaise, payMode: input.mode, reversesId: null, source: 'desk', userId: req.user!.id });
      await audit(tx, { ...this.who(req), action: 'folio.payment', entity: 'folio_line', entityId: lineId!, data: { room: s.roomNumber, mode: input.mode, amountPaise: input.amountPaise } });
      await emit(tx, 'folio.changed', { stayId: s.id });
      return { lineId };
    });
  }

  /** One more night (or a few). The database refuses if the room is already sold for those nights. */
  @Post('stays/:id/extend') @HttpCode(200)
  async extend(@R() req: Req, @Param('id', new ParseUUIDPipe()) id: string, @Body() body: unknown) {
    const { nights } = parse(ExtendInput, body);
    try {
      return await this.tx(req, async tx => {
        const s = await this.openStay(tx, id);
        const today = istDate(), from = s.departure > today ? s.departure : today, departure = addDays(from, nights);
        await tx.execute(sql`update stay set departure = ${departure} where id = ${s.id}`);
        await audit(tx, { ...this.who(req), action: 'stay.extend', entity: 'stay', entityId: s.id, data: { room: s.roomNumber, from: s.departure, to: departure } });
      await emit(tx, 'folio.changed', { stayId: s.id });
        return { departure };
      });
    } catch (e) {
      if (pgConstraint(e) === 'stay_no_double_booking') fail(409, 'room_taken_later', 'This room is already booked for those nights. Move the guest to another room (coming with Bookings).');
      throw e;
    }
  }

  /** Undo a charge or payment: a mirror line with a reason. Reversing a room night waives it. */
  @Post('lines/:id/reverse') @HttpCode(201)
  reverse(@R() req: Req, @Param('id', new ParseUUIDPipe()) id: string, @Body() body: unknown) {
    const { reason, approval } = parse(ReverseWithApproval, body);
    return this.tx(req, async tx => {
      const l = (await tx.execute(sql`select l.folio_id, l.stay_id, l.kind, f.kind as folio_kind, f.status as folio_status, f.booking_id
        from folio_line l join folio f on f.id = l.folio_id where l.id = ${id} for update of f`)).rows[0] as
        { folio_id: string; stay_id: string | null; kind: string; folio_kind: 'room' | 'master'; folio_status: string; booking_id: string } | undefined;
      if (!l || (!l.stay_id && l.folio_kind === 'room')) return fail(404, 'not_found', 'No such folio line.');
      if (l.kind === 'reversal') return fail(422, 'cannot_reverse_reversal', 'This line is itself a correction.');
      // A line on a group's master folio (S16) is undone while the master is open, whatever its room is doing.
      const master = l.folio_kind === 'master';
      if (master && l.folio_status !== 'open') return fail(409, 'not_in_house', 'This group bill is already settled.');
      const s = master ? null : await this.openStay(tx, l.stay_id!);
      const orig = (await linesOf(tx, [l.folio_id])).get(l.folio_id)!.find(x => x.id === id)!;
      if ((await tx.execute(sql`select 1 from folio_line where reverses_id = ${id}`)).rows.length) return fail(409, 'already_reversed', 'This line was already undone.');
      const where = s ? s.roomNumber : 'group bill';
      const ok = await approve(tx, req, 'folio.reverse', approval, { reason, entity: 'folio_line', entityId: id, data: { room: where, amountPaise: orig.amountPaise } });
      const lineId = await addLine(tx, { folioId: l.folio_id, stayId: l.stay_id, kind: 'reversal', chargeCode: orig.chargeCode, description: `Reversed: ${orig.description}`.slice(0, 120),
        businessDate: istDate(), quantity: orig.quantity, unitPaise: -orig.unitPaise, amountPaise: -orig.amountPaise, payMode: orig.payMode, reversesId: orig.id,
        reason, source: 'desk', userId: req.user!.id });
      await audit(tx, { ...this.who(req), action: 'folio.reverse', entity: 'folio_line', entityId: orig.id, data: { room: where, kind: orig.kind, amountPaise: orig.amountPaise, reason, approvedBy: ok.name } });
      if (s) await emit(tx, 'folio.changed', { stayId: s.id }); else await emit(tx, 'booking.changed', { bookingId: l.booking_id });
      return { lineId };
    });
  }

  /**
   * A discount: its own line, never a changed price. The desk may give up to the hotel's limit (Admin → Controls, 10% by
   * default) of what it applies to; more needs a manager. A room discount lowers the night's value, and so its GST slab.
   */
  @Post('stays/:id/discounts') @HttpCode(201)
  discount(@R() req: Req, @Param('id', new ParseUUIDPipe()) id: string, @Body() body: unknown) {
    const input = parse(DiscountInput, body);
    return this.tx(req, async tx => {
      const s = await this.openStay(tx, id), today = istDate();
      const posted = (await linesOf(tx, [s.folioId])).get(s.folioId)!;
      const routed = (await routedNightsOf(tx, [s])).get(s.id)!;
      const all = [...liveLines(posted), ...withNights(s, posted, routed, plannedNights(s, today)).pending.map((l, i) => ({ ...l, id: `p${i}` }))];
      const family = (c: string | null) => (c && isRoomCharge(c as never) ? 'ROOM' : c);
      const base = all.filter(l => (l.kind === 'charge' || l.kind === 'discount') && family(l.chargeCode) === family(input.chargeCode)).reduce((a, l) => a + l.amountPaise, 0);
      if (input.amountPaise > base) return fail(422, 'discount_too_big', `There is only ₹${(base / 100).toFixed(2)} of this on the bill to discount.`);
      const limit = ((await tx.execute(sql`select coalesce((select discount_pct_desk from property_setting where property_id = current_property_id()), 10) as p`)).rows[0] as { p: number }).p;
      const by = input.amountPaise * 100 > base * limit ? await approve(tx, req, 'folio.discount', input.approval, { reason: input.reason, entity: 'stay', entityId: s.id, data: { amountPaise: input.amountPaise, of: base } }) : null;
      const lineId = await addLine(tx, { folioId: s.folioId, stayId: s.id, kind: 'discount', chargeCode: input.chargeCode, description: `Discount on ${isRoomCharge(input.chargeCode as never) ? 'room' : CHARGE_NAMES[input.chargeCode as keyof typeof CHARGE_NAMES]?.en.toLowerCase() ?? 'charges'}`,
        businessDate: today, quantity: 1, unitPaise: -input.amountPaise, amountPaise: -input.amountPaise, payMode: null, reversesId: null, reason: input.reason, source: 'desk', userId: req.user!.id });
      await audit(tx, { ...this.who(req), action: 'folio.discount', entity: 'folio_line', entityId: lineId!, data: { room: s.roomNumber, amountPaise: input.amountPaise, of: base, reason: input.reason, approvedBy: by?.name ?? null } });
      await emit(tx, 'folio.changed', { stayId: s.id });
      return { lineId };
    });
  }

  /** A charge belongs on another guest's bill (a friend's dinner, a group paying together): moved, never edited. */
  @Post('lines/:id/transfer') @HttpCode(201)
  transfer(@R() req: Req, @Param('id', new ParseUUIDPipe()) id: string, @Body() body: unknown) {
    const input = parse(TransferInput, body);
    return this.tx(req, async tx => {
      const l = (await tx.execute(sql`select stay_id from folio_line where id = ${id} and kind = 'charge'`)).rows[0] as { stay_id: string | null } | undefined;
      if (!l?.stay_id) return fail(404, 'not_found', 'Only a charge can be moved.');
      if (l.stay_id === input.toStayId) return fail(422, 'same_room', 'Pick another room.');
      const from = await this.openStay(tx, l.stay_id), to = await this.openStay(tx, input.toStayId);
      const orig = (await linesOf(tx, [from.folioId])).get(from.folioId)!.find(x => x.id === id)!;
      if (isRoomCharge(orig.chargeCode!)) return fail(422, 'room_night', 'Room nights stay with their room.');
      if ((await tx.execute(sql`select 1 from folio_line where reverses_id = ${id}`)).rows.length) return fail(409, 'already_reversed', 'This charge was already undone or moved.');
      const ok = await approve(tx, req, 'folio.transfer', input.approval, { reason: input.reason, entity: 'folio_line', entityId: id, data: { from: from.roomNumber, to: to.roomNumber, amountPaise: orig.amountPaise } });
      const today = istDate();
      await addLine(tx, { folioId: from.folioId, stayId: from.id, kind: 'reversal', chargeCode: orig.chargeCode, description: `Moved to room ${to.roomNumber}: ${orig.description}`.slice(0, 120),
        businessDate: today, quantity: orig.quantity, unitPaise: -orig.unitPaise, amountPaise: -orig.amountPaise, payMode: null, reversesId: orig.id, reason: input.reason, source: 'desk', userId: req.user!.id });
      const r = (await tx.execute(sql`insert into folio_line (property_id, folio_id, stay_id, kind, charge_code, description, business_date, quantity, unit_paise, amount_paise, source, transferred_from, created_by)
        values (current_property_id(), ${to.folioId}, ${to.id}, 'charge', ${orig.chargeCode}, ${`${orig.description} (from room ${from.roomNumber})`.slice(0, 120)}, ${orig.businessDate},
          ${orig.quantity}, ${orig.unitPaise}, ${orig.amountPaise}, 'desk', ${orig.id}, ${req.user!.id}) returning id`)).rows[0] as { id: string };
      await audit(tx, { ...this.who(req), action: 'folio.transfer', entity: 'folio_line', entityId: id, data: { from: from.roomNumber, to: to.roomNumber, amountPaise: orig.amountPaise, reason: input.reason, approvedBy: ok.name } });
      await emit(tx, 'folio.changed', { stayId: from.id });
      await emit(tx, 'folio.changed', { stayId: to.id });
      return { lineId: r.id };
    });
  }

  /**
   * Checkout: post the nights, take the last payment(s), issue the invoice from the FY series, close the folio and send
   * the room to housekeeping. One transaction: a failure leaves nothing half-done and no gap in the invoice numbers.
   */
  @Post('stays/:id/checkout') @HttpCode(201)
  checkout(@R() req: Req, @Param('id', new ParseUUIDPipe()) id: string, @Body() body: unknown) {
    const input = parse(CheckoutInput, body);
    return this.tx(req, async tx => {
      const s = await this.openStay(tx, id);
      const prop = await propertyOf(tx), today = istDate(), u = req.user!;
      await this.postNights(tx, s, today, u.id);
      for (const p of input.payments) await addLine(tx, { folioId: s.folioId, stayId: s.id, userId: u.id, source: 'checkout', kind: 'payment', chargeCode: null, description: 'Payment at checkout',
        businessDate: today, quantity: 1, unitPaise: p.amountPaise, amountPaise: p.amountPaise, payMode: p.mode, reversesId: null });
      const posted = (await linesOf(tx, [s.folioId])).get(s.folioId)!;
      const departure = today > s.arrival ? today : addDays(s.arrival, 1);
      // City ledger: the company's details go on the invoice, and what is still due moves to its account.
      const company = input.companyId ? await companyById(tx, input.companyId) : null;
      const recipient = recipientOf(input.billTo, company, s.guestName);
      if (routesNights(s) && !liveLines(posted).some(l => l.kind === 'charge')) {
        // A group room whose charges all went to the master folio (S16): nothing to invoice here; an advance left on it goes back.
        const bal = billFor(posted, supplierOf(prop)).balancePaise;
        if (bal < 0) {
          if (!input.refundMode) return fail(422, 'refund_due', `₹${(-bal / 100).toFixed(2)} was paid on this room. Choose how to give it back.`, { refundPaise: -bal });
          await addLine(tx, { folioId: s.folioId, stayId: s.id, userId: u.id, source: 'checkout', kind: 'refund', chargeCode: null, description: 'Refund at checkout', businessDate: today,
            quantity: 1, unitPaise: -bal, amountPaise: -bal, payMode: input.refundMode, reversesId: null });
        }
        await this.closeStay(tx, req, s, departure, { number: null, totalPaise: 0, toGroup: s.groupName });
        return { documentId: null, number: null };
      }
      const doc = await issueBill(tx, { prop, today, userId: u.id, userName: u.name, folioId: s.folioId, stayId: s.id, lines: posted, recipient, company, refundMode: input.refundMode,
        part: null, stay: stayForSnapshot(s, departure) });
      if (company && doc.creditPaise > 0) await tx.execute(sql`update stay set company_id = ${company.id} where id = ${s.id}`);
      await this.closeStay(tx, req, s, departure, { number: doc.number, totalPaise: doc.totalPaise, gstin: recipient.gstin ?? null, company: company?.name ?? null, creditPaise: doc.creditPaise }, doc.documentId);
      return { documentId: doc.documentId, number: doc.number };
    });
  }

  /** The nights not yet charged up to today go on the folio (or the group's master folio, S16). */
  private async postNights(tx: Tx, s: StayRow, today: LocalDate, userId: string) {
    const posted = (await linesOf(tx, [s.folioId])).get(s.folioId)!, routed = (await routedNightsOf(tx, [s])).get(s.id)!;
    for (const n of withNights(s, posted, routed, nightsToBill(s.arrival, today)).toPost)
      await addLine(tx, { ...n, folioId: nightFolio(s), stayId: s.id, userId, source: 'checkout' }, true);
  }

  private async closeStay(tx: Tx, req: Req, s: StayRow, departure: LocalDate, data: Record<string, unknown>, documentId?: string) {
    const u = req.user!;
    await tx.execute(sql`update stay set status = 'checked_out', departure = ${departure}, checked_out_at = now(), checked_out_by = ${u.id} where id = ${s.id}`);
    await tx.execute(sql`update booking set status = 'checked_out' where id = ${s.bookingId}
      and not exists (select 1 from stay o where o.booking_id = ${s.bookingId} and o.id <> ${s.id} and o.status in ('hold', 'confirmed', 'in_house'))`);
    await tx.execute(sql`update folio set status = 'closed', closed_at = now() where id = ${s.folioId}`);
    await tx.execute(sql`update room set hk_status = 'dirty', hk_started_at = null where id = ${s.roomId!}`);
    await logDirty(tx, s.roomId!, u.id);
    await audit(tx, { ...this.who(req), action: 'stay.checkout', entity: documentId ? 'document' : 'stay', entityId: documentId ?? s.id, data: { room: s.roomNumber, ...data } });
    await emit(tx, 'room.changed', { roomId: s.roomId, state: 'dirty', reason: 'checkout' });
    if (s.masterFolioId) await emit(tx, 'booking.changed', { bookingId: s.bookingId });
  }

  /**
   * Split bill (S16), first look: the bills as they would be if the guest left today, each with its own GST. Writes
   * nothing. Lines go to bill A unless a category or the line itself is given to another bill.
   */
  @Post('stays/:id/checkout/split/preview') @HttpCode(200)
  splitPreview(@R() req: Req, @Param('id', new ParseUUIDPipe()) id: string, @Body() body: unknown) {
    const input = parse(SplitCheckoutInput, body);
    return this.tx(req, async tx => {
      const s = await this.openStay(tx, id);
      const prop = await propertyOf(tx), sup = supplierOf(prop), today = istDate();
      const posted = (await linesOf(tx, [s.folioId])).get(s.folioId)!, routed = (await routedNightsOf(tx, [s])).get(s.id)!;
      const pending = withNights(s, posted, routed, nightsToBill(s.arrival, today)).pending.map((l, i) => ({ ...l, id: `pending-${i}` }));
      const now = input.payments.map((p, i) => ({ id: `now-${i}`, kind: 'payment' as const, chargeCode: null, description: 'Payment at checkout', businessDate: today, quantity: 1,
        unitPaise: p.amountPaise, amountPaise: p.amountPaise, payMode: p.mode, reversesId: null }));
      const split = splitLines([...posted, ...pending, ...now], planOf(input, Object.fromEntries(input.payments.map((p, i) => [`now-${i}`, p.bill]))));
      if (!split.ok) return fail(422, split.code, split.message, { bill: split.bill });
      const bills = [];
      for (const [i, lines] of split.bills.entries()) {
        const b = input.bills[i]!, company = b.companyId ? await companyById(tx, b.companyId) : null;
        const recipient = recipientOf(b.billTo, company, s.guestName), bill = billFor(lines, sup, recipient);
        bills.push({ recipient, toAccount: company ? { id: company.id, name: company.name } : null, document: bill.tax.document, lines: bill.lines, totals: bill.tax.totals, notes: bill.tax.notes,
          paidPaise: bill.paidPaise - bill.refundedPaise, balancePaise: bill.balancePaise, lineIds: lines.map(l => l.id) });
      }
      return { bills, nights: nightsToBill(s.arrival, today).length };
    });
  }

  /**
   * Split bill (S16): one folio into 2 to 4 invoices, each from the normal series with its own GST and its own bill-to
   * (the guest, a company with its GSTIN, or another name). Payments and advances count on the bill they are given to;
   * a company's bill can go to its account. One transaction: all the invoices or none.
   */
  @Post('stays/:id/checkout/split') @HttpCode(201)
  splitCheckout(@R() req: Req, @Param('id', new ParseUUIDPipe()) id: string, @Body() body: unknown) {
    const input = parse(SplitCheckoutInput, body);
    return this.tx(req, async tx => {
      const s = await this.openStay(tx, id);
      const prop = await propertyOf(tx), today = istDate(), u = req.user!;
      await this.postNights(tx, s, today, u.id);
      const now: Record<string, number> = {};
      for (const p of input.payments) now[(await addLine(tx, { folioId: s.folioId, stayId: s.id, userId: u.id, source: 'checkout', kind: 'payment', chargeCode: null,
        description: `Payment at checkout (bill ${String.fromCharCode(65 + p.bill)})`, businessDate: today, quantity: 1, unitPaise: p.amountPaise, amountPaise: p.amountPaise, payMode: p.mode, reversesId: null }))!] = p.bill;
      const posted = (await linesOf(tx, [s.folioId])).get(s.folioId)!;
      const split = splitLines(posted, planOf(input, now));
      if (!split.ok) return fail(422, split.code, split.message, { bill: split.bill });
      const departure = today > s.arrival ? today : addDays(s.arrival, 1), of = split.bills.length, docs = [];
      for (const [i, lines] of split.bills.entries()) {
        const b = input.bills[i]!, company = b.companyId ? await companyById(tx, b.companyId) : null, recipient = recipientOf(b.billTo, company, s.guestName);
        const what = [...new Set(liveLines(lines).filter(l => l.kind === 'charge').map(l => SPLIT_NAMES[categoryOf(l.chargeCode!)]))].join(', ');
        const doc = await issueBill(tx, { prop, today, userId: u.id, userName: u.name, folioId: s.folioId, stayId: s.id, lines, recipient, company, refundMode: b.refundMode,
          part: { part: i + 1, of }, label: `Bill ${String.fromCharCode(65 + i)}`, stay: stayForSnapshot(s, departure),
          notes: [`Bill ${i + 1} of ${of} for room ${s.roomNumber}: ${what}.`] });
        for (const lineId of doc.lineIds) await tx.execute(sql`insert into folio_line_bill (property_id, folio_line_id, document_id) values (current_property_id(), ${lineId}, ${doc.documentId})`);
        if (company && doc.creditPaise > 0) await tx.execute(sql`update stay set company_id = ${company.id} where id = ${s.id} and company_id is null`);
        docs.push({ documentId: doc.documentId, number: doc.number, totalPaise: doc.totalPaise, creditPaise: doc.creditPaise, recipient: recipient.name, gstin: recipient.gstin ?? null });
      }
      await this.closeStay(tx, req, s, departure, { split: docs.map(d => ({ number: d.number, totalPaise: d.totalPaise, recipient: d.recipient, gstin: d.gstin, creditPaise: d.creditPaise })) }, docs[0]!.documentId);
      return { documentId: docs[0]!.documentId, number: docs[0]!.number, documents: docs.map(d => ({ documentId: d.documentId, number: d.number, totalPaise: d.totalPaise })) };
    });
  }

  /**
   * Room move after check-in (S16), first step: the rooms the guest can move to for the rest of the stay (free from
   * tonight to the departure, clean, in service), with the price each would mean and whether a manager must approve.
   */
  @Get('stays/:id/move-options')
  moveOptions(@R() req: Req, @Param('id', new ParseUUIDPipe()) id: string) {
    return this.tx(req, async tx => {
      const s = await stayById(tx, id);
      if (!s) return fail(404, 'not_found', 'No such stay.');
      if (s.status !== 'in_house') return fail(409, 'not_in_house', 'This guest has already checked out.');
      const today = istDate(), end = s.departure > today ? s.departure : addDays(today, 1);
      const rooms = (await tx.execute(sql`select r.id, r.number, r.floor, r.room_type_id, rt.name_en, rt.name_hi, rt.max_guests, rt.rate_ep::text as ep, rt.rate_cp::text as cp, rt.rate_map::text as map
        from room r join room_type rt on rt.id = r.room_type_id
        where r.active and rt.active and r.ooo_reason is null and r.hk_status = 'clean' and r.id <> ${s.roomId}
          and not exists (select 1 from stay o where o.room_id = r.id and o.id <> ${s.id} and o.status in ('confirmed', 'in_house')
            and (o.status = 'in_house' or daterange(o.arrival, o.departure) && daterange(${s.arrival}::date, ${end}::date)))
        order by (r.room_type_id <> ${s.typeId}), rt.sort, length(r.number), r.number`)).rows as Record<string, string | number | null>[];
      const free = await freeNights(tx, today, end, today, [s.id]), nights = nightsOf(today, end);
      return {
        today, until: end, plan: s.plan, ratePaise: s.ratePaise, typeId: s.typeId,
        rooms: rooms.filter(r => r.room_type_id === s.typeId || freeForStay(free[r.room_type_id as string], nights) >= 1).map(r => {
          const rate = { EP: r.ep, CP: r.cp, MAP: r.map }[s.plan];
          return { id: r.id, number: r.number, floor: r.floor, typeId: r.room_type_id, type: { en: r.name_en, hi: r.name_hi }, maxGuests: r.max_guests,
            sameType: r.room_type_id === s.typeId, typeRatePaise: rate == null ? null : Number(rate), needsApproval: r.room_type_id !== s.typeId };
        }),
      };
    });
  }

  /**
   * Room move after check-in (S16). From today's business date: the nights before today are posted first, on the old
   * room at the old price; the folio moves with the guest. Same room type: no approval. Another type: keep the old price
   * (an upgrade) or the new type's price from tonight, approved by a manager either way. The old room goes to
   * housekeeping as dirty. The database still refuses a room booked for any of the remaining nights.
   */
  @Post('stays/:id/move') @HttpCode(200)
  async move(@R() req: Req, @Param('id', new ParseUUIDPipe()) id: string, @Body() body: unknown) {
    const input = parse(RoomMoveInput, body);
    try {
      return await this.tx(req, async tx => {
        const s = await this.openStay(tx, id);
        const today = istDate(), u = req.user!, end = s.departure > today ? s.departure : addDays(today, 1);
        const room = (await tx.execute(sql`select r.id, r.number, r.room_type_id, r.ooo_reason, r.hk_status, rt.name_en, rt.rate_ep::text as ep, rt.rate_cp::text as cp, rt.rate_map::text as map
          from room r join room_type rt on rt.id = r.room_type_id where r.id = ${input.toRoomId} and r.active for update of r`)).rows[0] as Record<string, string | null> | undefined;
        if (!room) return fail(404, 'not_found', 'There is no such room.');
        if (room.id === s.roomId) return fail(422, 'same_room', 'The guest is already in this room.');
        if (room.ooo_reason) return fail(409, 'room_out_of_order', `Room ${room.number} is out of order: ${room.ooo_reason}`);
        if (room.hk_status !== 'clean') return fail(409, 'room_not_clean', `Room ${room.number} is not clean yet. Pick a clean room, or have it cleaned first.`);
        const typeRate = { EP: room.ep, CP: room.cp, MAP: room.map }[s.plan];
        const rule = moveRule(s.typeId, room.room_type_id!, input.keepRate, s.ratePaise, typeRate == null ? null : Number(typeRate));
        if ('error' in rule) return fail(422, 'plan_not_offered', `${room.name_en} has no price for this meal plan. Keep the old price, or pick another room.`);
        if (rule.needsApproval && input.reason.length < 3) return fail(422, 'invalid_input', 'Say why, in a few words', { fields: { reason: 'Say why, in a few words' } });
        if (rule.choice !== 'same_type') {
          await lockTypes(tx, [s.typeId, room.room_type_id!]);
          const free = await freeNights(tx, today, end, today, [s.id]);
          if (freeForStay(free[room.room_type_id!], nightsOf(today, end)) < 1) return fail(409, 'sold_out', `Every ${room.name_en} room is booked for at least one of the remaining nights.`);
        }
        const from = { room: s.roomNumber, type: s.roomTypeEn, ratePaise: s.ratePaise }, to = { room: room.number, type: room.name_en, ratePaise: rule.ratePaise };
        const ok = rule.needsApproval ? await approve(tx, req, 'stay.room_move', input.approval, { reason: input.reason, entity: 'stay', entityId: s.id, data: { from, to, choice: rule.choice } }) : null;
        // The nights before today stay with the old room and its price.
        const posted = (await linesOf(tx, [s.folioId])).get(s.folioId)!, routed = (await routedNightsOf(tx, [s])).get(s.id)!;
        for (const n of withNights(s, posted, routed, nightsOf(s.arrival, today)).toPost)
          await addLine(tx, { ...n, folioId: nightFolio(s), stayId: s.id, userId: u.id, source: 'desk' }, true);
        await tx.execute(sql`update stay set room_id = ${room.id}, room_type_id = ${room.room_type_id}, rate_paise = ${rule.ratePaise} where id = ${s.id}`);
        const mv = (await tx.execute(sql`insert into room_move (property_id, stay_id, business_date, from_room_id, to_room_id, from_type_id, to_type_id, rate_choice, old_rate_paise, new_rate_paise, reason, approved_by, created_by)
          values (current_property_id(), ${s.id}, ${today}, ${s.roomId}, ${room.id}, ${s.typeId}, ${room.room_type_id}, ${rule.choice}, ${s.ratePaise}, ${rule.ratePaise}, ${input.reason}, ${ok?.id ?? null}, ${u.id})
          returning id`)).rows[0] as { id: string };
        await tx.execute(sql`update room set hk_status = 'dirty', hk_started_at = null where id = ${s.roomId!}`);
        await logDirty(tx, s.roomId!, u.id);
        await audit(tx, { ...this.who(req), action: 'stay.room_move', entity: 'stay', entityId: s.id, data: { from, to, choice: rule.choice, reason: input.reason, approvedBy: ok?.name ?? null } });
        await emit(tx, 'room.changed', { roomId: s.roomId, state: 'dirty', reason: 'move' });
        await emit(tx, 'room.changed', { roomId: room.id, state: 'occ' });
        await emit(tx, 'folio.changed', { stayId: s.id });
        return { moveId: mv.id, room: room.number, ratePaise: rule.ratePaise, choice: rule.choice };
      });
    } catch (e) {
      if (pgConstraint(e) === 'stay_one_in_house_per_room') fail(409, 'room_taken', 'A guest is already in this room. Pick another room.');
      if (pgConstraint(e) === 'stay_no_double_booking') fail(409, 'room_booked', 'This room is booked by someone else for one of the remaining nights. Pick another room.');
      throw e;
    }
  }

  /** The desk marks a room clean (same logged step as the housekeeper's "Done"). */
  @Post('rooms/:id/clean') @HttpCode(200)
  clean(@R() req: Req, @Param('id', new ParseUUIDPipe()) id: string) {
    return this.tx(req, async tx => {
      return finishRoom(tx, id, req.user!.id, istDate());
    });
  }

  /** Out of order with a reason, or back in service (then housekeeping checks it first). */
  @Post('rooms/:id/out-of-order') @HttpCode(200)
  outOfOrder(@R() req: Req, @Param('id', new ParseUUIDPipe()) id: string, @Body() body: unknown) {
    const { reason } = parse(OutOfOrderInput, body);
    return this.tx(req, async tx => {
      const occupied = (await tx.execute(sql`select 1 from stay where room_id = ${id} and status = 'in_house'`)).rows.length;
      if (reason && occupied) return fail(409, 'room_occupied', 'A guest is in this room. Check them out or move them first.');
      const r = (await tx.execute(reason
        ? sql`update room set ooo_reason = ${reason} where id = ${id} and active returning number`
        : sql`update room set ooo_reason = null, hk_status = 'dirty' where id = ${id} and active and ooo_reason is not null returning number`)).rows[0] as { number: string } | undefined;
      if (!r) return fail(404, 'not_found', 'There is no such room.');
      await audit(tx, { ...this.who(req), action: reason ? 'room.out_of_order' : 'room.back_in_service', entity: 'room', entityId: id, data: { room: r.number, reason } });
      await emit(tx, 'room.changed', { roomId: id, oooReason: reason });
      return { ok: true };
    });
  }
}


/** The people with the main guest, for the folio and the stay drawer: masked IDs only. */
export async function companionsOf(tx: Tx, stayId: string) {
  const rows = (await tx.execute(sql`select sg.id, g.id as guest_id, g.name, g.nationality, sg.age_group, sg.age, sg.relation, d.doc_type, d.masked_number, d.verified,
      (select f.status from form_c f where f.stay_id = sg.stay_id and f.guest_id = g.id) as form_c
    from stay_guest sg join guest g on g.id = sg.guest_id left join id_document d on d.id = sg.id_document_id where sg.stay_id = ${stayId} order by sg.created_at`)).rows as Record<string, unknown>[];
  return rows.map(r => ({ id: r.id as string, guestId: r.guest_id as string, name: r.name as string, nationality: r.nationality as string, ageGroup: r.age_group as 'adult' | 'child',
    age: r.age as number | null, relation: r.relation as string, relationName: { en: relationName(r.relation as string, 'en'), hi: relationName(r.relation as string, 'hi') },
    idProof: r.doc_type ? { type: r.doc_type as string, masked: r.masked_number as string, verified: !!r.verified } : null, formC: (r.form_c as string | null) ?? null }));
}

/** The returning guest with this phone and name, or a new one. */
export async function findOrAddGuest(tx: Tx, g: { name: string; phone: string; city: string }): Promise<string> {
  const existing = (await tx.execute(sql`select id from guest where phone = ${g.phone} and lower(name) = lower(${g.name}) order by created_at desc limit 1`)).rows[0] as { id: string } | undefined;
  if (existing) { if (g.city) await tx.execute(sql`update guest set city = ${g.city} where id = ${existing.id}`); return existing.id; }
  return ((await tx.execute(sql`insert into guest (property_id, name, phone, city) values (current_property_id(), ${g.name}, ${g.phone}, ${g.city}) returning id`)).rows[0] as { id: string }).id;
}
