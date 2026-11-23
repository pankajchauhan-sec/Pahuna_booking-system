import { Body, Controller, Get, HttpCode, Inject, Param, ParseUUIDPipe, Post, Query, Req as R } from '@nestjs/common';
import { audit, emit, nextCounter, withTenant, type Db, type Tx } from '@pahuna/db';
import { addDays, AssignRoomInput, billFor, CancelInput, checkArrival, freeForStay, istDate, NewBookingInput, nightsOf, PAY_MODES, ruleMessage, StayDatesInput, zDay, type PayMode } from '@pahuna/domain';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { DB, fail, parse, RequiresArea, type Req } from '../common.js';
import { addLine, linesOf, pgConstraint, propertyOf, routedNightsOf, stayById, staysOfBooking, supplierOf, type StayRow } from '../desk/data.js';
import { findOrAddGuest, plannedNights, stayFacts, withNights } from '../desk/desk.controller.js';
import { groupOf } from './group.controller.js';
import { freeNights, lockTypes } from './inventory.js';

const Day = zDay;
const SOURCE_NAMES: Record<string, string> = { phone: 'Phone', website: 'Website', ota: 'OTA', corporate: 'Company', walk_in: 'Walk-in' };
/** A booking's arrival must be today or later, and at most a year ahead (D-95). Walk-ins arrive today and skip this. */
function arrivalAllowed(arrival: string, today: string) {
  const c = checkArrival(arrival, today);
  if (c.ok) return;
  if (c.code === 'date_past') fail(422, 'invalid_input', 'The arrival date has passed.', { fields: { arrival: 'Pick today or a later date' } });
  const msg = ruleMessage(c.code, 'en', c.params);
  fail(422, 'invalid_input', msg, { fields: { arrival: msg } });
}
const ROOM_BOOKED = 'That room is already booked for one of those nights. Leave the room unchosen, or pick another.';

/**
 * Bookings (design D6–D8): the calendar, new bookings and holds, choosing rooms, new dates, cancellations, no-shows.
 * Rooms of a type are never oversold: each change locks the room types it sells, then counts (see inventory.ts).
 */
@Controller('bookings') @RequiresArea('bookings')
export class BookingsController {
  constructor(@Inject(DB) private readonly db: Db) {}
  private tx<T>(req: Req, fn: (tx: Tx) => Promise<T>) { return withTenant(this.db, req.tenant!.id, fn); }
  private who(req: Req) { return { actorId: req.user!.id, actorLabel: req.user!.name }; }

  /** Rooms free per type for each night of a stay: what the new-booking form shows live. */
  @Get('availability')
  availability(@R() req: Req, @Query('arrival') arrival: string, @Query('nights') nightsQ: string) {
    const { a, n } = parse(z.object({ a: Day, n: z.coerce.number().int().min(1).max(30) }), { a: arrival, n: nightsQ });
    return this.tx(req, async tx => {
      const today = istDate(), free = await freeNights(tx, a, addDays(a, n), today), nights = nightsOf(a, addDays(a, n));
      return { arrival: a, nights: n, free: Object.fromEntries(Object.entries(free).map(([t, f]) => [t, freeForStay(f, nights)])) };
    });
  }

  /** The tape chart: rooms by type, every stay touching the dates (with or without a room), and rooms free per night. */
  @Get('tape')
  tape(@R() req: Req, @Query('from') fromQ?: string, @Query('days') daysQ?: string) {
    const today = istDate();
    const { from, days } = parse(z.object({ from: Day, days: z.coerce.number().int().min(7).max(31) }), { from: fromQ ?? addDays(today, -1), days: daysQ ?? 14 });
    const to = addDays(from, days);
    return this.tx(req, async tx => {
      const types = (await tx.execute(sql`select id, name_en, name_hi, max_guests, rate_ep::text as ep, rate_cp::text as cp, rate_map::text as map from room_type where active order by sort, name_en`)).rows as Record<string, string | number | null>[];
      const rooms = (await tx.execute(sql`select id, number, floor, room_type_id, ooo_reason from room where active order by length(number), number`)).rows as Record<string, string | null>[];
      const stays = (await tx.execute(sql`select s.id, s.booking_id, b.ref, s.room_id, s.room_type_id, s.arrival::text as arrival, s.departure::text as departure, s.status,
          s.hold_expires_at, s.plan, s.adults, g.name, g.phone, b.source, b.ota_ref,
          (select count(*)::int from stay o where o.booking_id = s.booking_id and o.status not in ('cancelled', 'no_show')) as rooms_in_booking, b.group_name
        from stay s join booking b on b.id = s.booking_id join guest g on g.id = b.guest_id
        where s.status in ('hold', 'confirmed', 'in_house', 'checked_out') and s.arrival < ${to} and (s.departure > ${from} or s.status = 'in_house')
        order by s.arrival, b.ref`)).rows as Record<string, string | number | null>[];
      const free = await freeNights(tx, from, to, today), regime = (await propertyOf(tx)).regime;
      return {
        today, from, days, regime,
        types: types.map(t => ({ id: t.id, nameEn: t.name_en, nameHi: t.name_hi, maxGuests: t.max_guests, rates: { EP: Number(t.ep), CP: t.cp == null ? null : Number(t.cp), MAP: t.map == null ? null : Number(t.map) } })),
        rooms: rooms.map(r => ({ id: r.id, number: r.number, floor: r.floor, typeId: r.room_type_id, oooReason: r.ooo_reason })),
        stays: stays.map(s => ({ id: s.id, bookingId: s.booking_id, ref: s.ref, roomId: s.room_id, typeId: s.room_type_id, arrival: s.arrival, departure: s.departure,
          status: s.status, holdExpiresAt: s.hold_expires_at ? new Date(s.hold_expires_at as string).toISOString() : null, plan: s.plan, adults: s.adults,
          guest: s.name, phone: s.phone, source: s.source, otaRef: s.ota_ref, roomsInBooking: s.rooms_in_booking, group: s.group_name })),
        free,
      };
    });
  }

  /** New booking or hold: one guest, one or more rooms (by type, or a particular room), an optional advance. */
  @Post() @HttpCode(201)
  async create(@R() req: Req, @Body() body: unknown) {
    const b = parse(NewBookingInput, body);
    const today = istDate();
    arrivalAllowed(b.arrival, today);
    const nights = nightsOf(b.arrival, addDays(b.arrival, b.nights));
    try {
      return await this.tx(req, async tx => {
        const u = req.user!;
        await lockTypes(tx, b.rooms.map(r => r.roomTypeId));
        const types = new Map(((await tx.execute(sql`select id, name_en, rate_ep::text as ep, rate_cp::text as cp, rate_map::text as map from room_type
          where active and id in (${sql.join(b.rooms.map(r => sql`${r.roomTypeId}`), sql`, `)})`)).rows as Record<string, string | null>[]).map(t => [t.id!, t]));
        const free = await freeNights(tx, b.arrival, addDays(b.arrival, b.nights), today);
        const want = new Map<string, number>();
        for (const r of b.rooms) {
          const t = types.get(r.roomTypeId);
          if (!t) return fail(422, 'invalid_input', 'Pick a room type', { fields: { rooms: 'Pick a room type' } });
          if ({ EP: t.ep, CP: t.cp, MAP: t.map }[r.plan] == null) return fail(422, 'plan_not_offered', `${t.name_en} has no price for that meal plan.`);
          want.set(r.roomTypeId, (want.get(r.roomTypeId) ?? 0) + r.count);
        }
        for (const [typeId, n] of want) {
          const left = freeForStay(free[typeId], nights);
          if (left < n) return fail(409, 'sold_out', left > 0 ? `Only ${left} ${types.get(typeId)!.name_en} room${left > 1 ? 's are' : ' is'} free for all those nights.`
            : `${types.get(typeId)!.name_en} is full on at least one of those nights.`, { typeId, free: left });
        }
        for (const r of b.rooms.filter(x => x.roomId)) {
          const room = (await tx.execute(sql`select room_type_id from room where id = ${r.roomId} and active`)).rows[0] as { room_type_id: string } | undefined;
          if (!room || room.room_type_id !== r.roomTypeId) return fail(422, 'wrong_type', 'That room is not of the chosen type.');
        }

        const guestId = await findOrAddGuest(tx, b.guest);
        const hold = b.holdHours ? new Date(Date.now() + b.holdHours * 3_600_000) : null, status = hold ? 'hold' : 'confirmed';
        const ref = await nextCounter(tx, 'booking');
        const bookingId = ((await tx.execute(sql`insert into booking (property_id, guest_id, source, status, created_by, ref, ota_ref, note)
          values (current_property_id(), ${guestId}, ${b.source}, ${status}, ${u.id}, ${ref}, ${b.otaRef || null}, ${b.note}) returning id`)).rows[0] as { id: string }).id;
        let firstFolio: { folioId: string; stayId: string } | null = null;
        for (const r of b.rooms) for (let i = 0; i < r.count; i++) {
          const t = types.get(r.roomTypeId)!, rate = Number({ EP: t.ep, CP: t.cp, MAP: t.map }[r.plan]);
          const stayId = ((await tx.execute(sql`insert into stay (property_id, booking_id, room_id, room_type_id, arrival, departure, status, plan, rate_paise, adults, hold_expires_at)
            values (current_property_id(), ${bookingId}, ${r.roomId}, ${r.roomTypeId}, ${b.arrival}, ${addDays(b.arrival, b.nights)}, ${status}, ${r.plan}, ${rate}, ${r.adults}, ${hold})
            returning id`)).rows[0] as { id: string }).id;
          const folioId = ((await tx.execute(sql`insert into folio (property_id, booking_id, stay_id) values (current_property_id(), ${bookingId}, ${stayId}) returning id`)).rows[0] as { id: string }).id;
          firstFolio ??= { folioId, stayId };
        }
        if (b.advance) await addLine(tx, { ...firstFolio!, kind: 'payment', chargeCode: null, description: 'Advance with the booking', businessDate: today, quantity: 1,
          unitPaise: b.advance.amountPaise, amountPaise: b.advance.amountPaise, payMode: b.advance.mode, reversesId: null, source: 'desk', userId: u.id });
        await audit(tx, { ...this.who(req), action: hold ? 'booking.hold' : 'booking.create', entity: 'booking', entityId: bookingId, data: {
          ref, arrival: b.arrival, nights: b.nights, rooms: b.rooms.map(r => ({ type: types.get(r.roomTypeId)!.name_en, count: r.count, plan: r.plan })),
          source: SOURCE_NAMES[b.source], advancePaise: b.advance?.amountPaise ?? 0, holdUntil: hold?.toISOString() ?? null } });
        await emit(tx, 'booking.changed', { bookingId });
        return { bookingId, ref };
      });
    } catch (e) {
      if (pgConstraint(e) === 'stay_no_double_booking') fail(409, 'room_booked', ROOM_BOOKED);
      throw e;
    }
  }

  /** One booking: its guest, every room, and what has been paid. */
  @Get(':id')
  one(@R() req: Req, @Param('id', new ParseUUIDPipe()) id: string) {
    return this.tx(req, async tx => {
      const stays = await staysOfBooking(tx, id);
      if (!stays.length) return fail(404, 'not_found', 'No such booking.');
      const sup = supplierOf(await propertyOf(tx)), today = istDate(), lines = await linesOf(tx, stays.map(s => s.folioId)), routed = await routedNightsOf(tx, stays);
      const b = (await tx.execute(sql`select status, created_at, (select name from app_user u where u.id = booking.created_by) as by from booking where id = ${id}`)).rows[0] as { status: string; created_at: string; by: string };
      return {
        id, ref: stays[0]!.ref, status: b.status, createdAt: new Date(b.created_at).toISOString(), createdBy: b.by, today,
        stays: stays.map(s => {
          const posted = lines.get(s.folioId)!;
          const pending = ['hold', 'confirmed', 'in_house'].includes(s.status) ? withNights(s, posted, routed.get(s.id)!, plannedNights(s, today)).pending : [];
          return stayFacts(s, billFor([...posted, ...pending], sup));
        }),
        group: await groupOf(tx, id, sup, today),
      };
    });
  }

  private async stayToChange(tx: Tx, id: string): Promise<StayRow> {
    const s = await stayById(tx, id, true);
    if (!s) return fail(404, 'not_found', 'No such booking.');
    if (s.status === 'in_house') return fail(409, 'in_house', 'The guest is already in. Move them from the front desk: open the folio, then Move to another room.');
    if (s.status !== 'confirmed' && s.status !== 'hold') return fail(409, 'closed', 'This booking is closed.');
    return s;
  }

  /** Choose (or clear) the room of a booked stay. Same room type only; the database refuses a room taken those nights. */
  @Post('stays/:id/room') @HttpCode(200)
  async assign(@R() req: Req, @Param('id', new ParseUUIDPipe()) id: string, @Body() body: unknown) {
    const { roomId } = parse(AssignRoomInput, body);
    try {
      return await this.tx(req, async tx => {
        const s = await this.stayToChange(tx, id);
        if (s.status === 'hold' && roomId) return fail(409, 'hold', 'Confirm the hold first, then choose the room.');
        let number: string | null = null;
        if (roomId) {
          const r = (await tx.execute(sql`select number, room_type_id from room where id = ${roomId} and active`)).rows[0] as { number: string; room_type_id: string } | undefined;
          if (!r) return fail(404, 'not_found', 'There is no such room.');
          if (r.room_type_id !== s.typeId) return fail(422, 'wrong_type', `Room ${r.number} is a different type. Change the booking’s room type first.`);
          number = r.number;
        }
        await tx.execute(sql`update stay set room_id = ${roomId} where id = ${s.id}`);
        await audit(tx, { ...this.who(req), action: 'booking.room', entity: 'stay', entityId: s.id, data: { booking: s.ref, from: s.roomNumber, to: number } });
        await emit(tx, 'booking.changed', { bookingId: s.bookingId });
        return { roomId };
      });
    } catch (e) {
      if (pgConstraint(e) === 'stay_no_double_booking') fail(409, 'room_booked', ROOM_BOOKED);
      throw e;
    }
  }

  /** New dates (move or extend before arrival). Re-checks that the room type has a room for every new night. */
  @Post('stays/:id/dates') @HttpCode(200)
  async dates(@R() req: Req, @Param('id', new ParseUUIDPipe()) id: string, @Body() body: unknown) {
    const d = parse(StayDatesInput, body);
    const today = istDate();
    arrivalAllowed(d.arrival, today);
    try {
      return await this.tx(req, async tx => {
        const s = await this.stayToChange(tx, id);
        await lockTypes(tx, [s.typeId]);
        const departure = addDays(d.arrival, d.nights), free = await freeNights(tx, d.arrival, departure, today, [s.id]);
        if (freeForStay(free[s.typeId], nightsOf(d.arrival, departure)) < 1) return fail(409, 'sold_out', `${s.roomTypeEn} is full on at least one of those nights.`);
        await tx.execute(sql`update stay set arrival = ${d.arrival}, departure = ${departure} where id = ${s.id}`);
        await audit(tx, { ...this.who(req), action: 'booking.dates', entity: 'stay', entityId: s.id, data: { booking: s.ref, from: [s.arrival, s.departure], to: [d.arrival, departure] } });
        await emit(tx, 'booking.changed', { bookingId: s.bookingId });
        return { arrival: d.arrival, departure };
      });
    } catch (e) {
      if (pgConstraint(e) === 'stay_no_double_booking') fail(409, 'room_booked', 'The chosen room is booked on one of the new nights. Clear the room (or pick another), then change the dates.');
      throw e;
    }
  }

  /** A hold becomes a booking, optionally with an advance. If the hold ran out, the rooms must still be free. */
  @Post(':id/confirm') @HttpCode(200)
  confirm(@R() req: Req, @Param('id', new ParseUUIDPipe()) id: string, @Body() body: unknown) {
    const { advance } = parse(z.object({ advance: z.object({ mode: z.enum(PAY_MODES as [PayMode, ...PayMode[]]), amountPaise: z.number().int().min(100).max(100_000_000) }).nullable().default(null) }), body ?? {});
    return this.tx(req, async tx => {
      const stays = (await staysOfBooking(tx, id)).filter(s => s.status === 'hold');
      if (!stays.length) return fail(409, 'not_hold', 'This booking is not on hold.');
      const today = istDate();
      await lockTypes(tx, stays.map(s => s.typeId));
      const first = stays[0]!, free = await freeNights(tx, first.arrival, first.departure, today, stays.map(s => s.id));
      const want = new Map<string, number>();
      for (const s of stays) want.set(s.typeId, (want.get(s.typeId) ?? 0) + 1);
      for (const [typeId, n] of want) if (freeForStay(free[typeId], nightsOf(first.arrival, first.departure)) < n)
        return fail(409, 'sold_out', 'The hold ran out and those rooms have been sold. Make a new booking with other rooms or dates.');
      await tx.execute(sql`update stay set status = 'confirmed', hold_expires_at = null where booking_id = ${id} and status = 'hold'`);
      await tx.execute(sql`update booking set status = 'confirmed' where id = ${id}`);
      if (advance) await addLine(tx, { folioId: first.folioId, stayId: first.id, kind: 'payment', chargeCode: null, description: 'Advance with the booking', businessDate: today,
        quantity: 1, unitPaise: advance.amountPaise, amountPaise: advance.amountPaise, payMode: advance.mode, reversesId: null, source: 'desk', userId: req.user!.id });
      await audit(tx, { ...this.who(req), action: 'booking.confirm', entity: 'booking', entityId: id, data: { ref: first.ref, advancePaise: advance?.amountPaise ?? 0 } });
      await emit(tx, 'booking.changed', { bookingId: id });
      return { ok: true };
    });
  }

  /**
   * Cancel one room or the whole booking, or mark a no-show (on or after the arrival date). Any advance on those rooms is
   * given back and recorded; keeping it as a cancellation fee needs a GST invoice of its own and waits for the CA (D-52).
   */
  @Post(':id/cancel') @HttpCode(200)
  cancel(@R() req: Req, @Param('id', new ParseUUIDPipe()) id: string, @Body() body: unknown) {
    const input = parse(CancelInput.extend({
      stayId: z.string().uuid().nullable().default(null),
      noShow: z.boolean().default(false),
      refundMode: z.enum(PAY_MODES as [PayMode, ...PayMode[]]).nullable().default(null),
    }), body);
    return this.tx(req, async tx => {
      const today = istDate(), u = req.user!;
      const all = await staysOfBooking(tx, id);
      if (!all.length) return fail(404, 'not_found', 'No such booking.');
      const stays = all.filter(s => (input.stayId ? s.id === input.stayId : true) && (s.status === 'confirmed' || s.status === 'hold'));
      if (!stays.length) return fail(409, 'closed', 'Nothing left to cancel in this booking.');
      if (input.noShow && stays.some(s => s.arrival > today)) return fail(409, 'not_due', 'A no-show can be marked on or after the arrival date.');
      const lines = await linesOf(tx, stays.map(s => s.folioId));
      const sup = supplierOf(await propertyOf(tx));
      const refunds = stays.map(s => { const b = billFor(lines.get(s.folioId)!, sup); return { s, paid: b.paidPaise - b.refundedPaise }; });
      // A group's master folio (S16) closes with the booking when nobody ever stayed; money paid towards it goes back too.
      const closesAll = all.every(s => stays.includes(s) || s.status === 'cancelled' || s.status === 'no_show');
      const master = closesAll ? (await tx.execute(sql`select id from folio where booking_id = ${id} and kind = 'master' and status = 'open' for update`)).rows[0] as { id: string } | undefined : undefined;
      const masterPaid = master ? (b => b.paidPaise - b.refundedPaise)(billFor((await linesOf(tx, [master.id])).get(master.id)!, sup)) : 0;
      const toRefund = refunds.reduce((a, r) => a + r.paid, 0) + masterPaid;
      if (toRefund > 0 && !input.refundMode) return fail(422, 'refund_due', `₹${(toRefund / 100).toFixed(2)} was paid in advance. Choose how to give it back.`, { refundPaise: toRefund });
      for (const { s, paid } of refunds) {
        if (paid > 0) await addLine(tx, { folioId: s.folioId, stayId: s.id, kind: 'refund', chargeCode: null, description: input.noShow ? 'Advance returned (no-show)' : 'Advance returned (cancelled)',
          businessDate: today, quantity: 1, unitPaise: paid, amountPaise: paid, payMode: input.refundMode, reversesId: null, source: 'desk', userId: u.id });
        await tx.execute(sql`update stay set status = ${input.noShow ? 'no_show' : 'cancelled'}, cancelled_at = now(), cancel_reason = ${input.reason} where id = ${s.id}`);
        await tx.execute(sql`update folio set status = 'closed', closed_at = now() where id = ${s.folioId}`);
      }
      if (master) {
        if (masterPaid > 0) await addLine(tx, { folioId: master.id, stayId: null, kind: 'refund', chargeCode: null, description: input.noShow ? 'Group advance returned (no-show)' : 'Group advance returned (cancelled)',
          businessDate: today, quantity: 1, unitPaise: masterPaid, amountPaise: masterPaid, payMode: input.refundMode, reversesId: null, source: 'desk', userId: u.id });
        await tx.execute(sql`update folio set status = 'closed', closed_at = now() where id = ${master.id}`);
      }
      const left = (await tx.execute(sql`select count(*)::int as n from stay where booking_id = ${id} and status not in ('cancelled', 'no_show')`)).rows[0] as { n: number };
      if (left.n === 0) await tx.execute(sql`update booking set status = ${input.noShow ? 'no_show' : 'cancelled'} where id = ${id}`);
      await audit(tx, { ...this.who(req), action: input.noShow ? 'booking.no_show' : 'booking.cancel', entity: 'booking', entityId: id,
        data: { ref: all[0]!.ref, rooms: stays.length, reason: input.reason, refundPaise: toRefund } });
      await emit(tx, 'booking.changed', { bookingId: id });
      return { refundPaise: toRefund };
    });
  }
}

