/**
 * Group booking with a master folio (S16). A booking of several rooms (a tour group, a wedding) can be marked as a
 * group with a name and a payer (a company on the books, or a person, with a GSTIN for a B2B invoice). It gets one extra
 * folio, the master. Each room says what goes there: nothing, its room nights, or every charge; the night audit, the
 * desk, the restaurant and checkout post accordingly. Each room settles its own extras at its checkout; the master is
 * settled at the end with its own invoice. No rooming lists, no allotments.
 */
import { Body, Controller, HttpCode, Inject, Param, ParseUUIDPipe, Post, Req as R } from '@nestjs/common';
import { audit, emit, withTenant, type Db, type Tx } from '@pahuna/db';
import { billFor, GroupCheckoutInput, GroupInput, gstinStateCode, istDate, liveLines, PaymentInput, type LocalDate, type MealPlan, type Recipient, type Supplier } from '@pahuna/domain';
import { sql } from 'drizzle-orm';
import { DB, fail, parse, RequiresArea, type Req } from '../common.js';
import { addLine, linesOf, propertyOf, routedNightsOf, staysOfBooking, supplierOf } from '../desk/data.js';
import { plannedNights, withNights } from '../desk/desk.controller.js';
import { companyById, issueBill } from '../desk/settle.js';

interface GroupRow { group_name: string | null; payer_company_id: string | null; payer_name: string | null; payer_gstin: string | null; payer_address: string; master_id: string | null; master_status: string | null }
async function groupRow(tx: Tx, bookingId: string, lock = false): Promise<GroupRow | undefined> {
  return (await tx.execute(sql`select b.group_name, b.payer_company_id, b.payer_name, b.payer_gstin, b.payer_address, f.id as master_id, f.status as master_status
    from booking b left join folio f on f.booking_id = b.id and f.kind = 'master' where b.id = ${bookingId} ${lock ? sql`for update of b` : sql``}`)).rows[0] as GroupRow | undefined;
}
const payerOf = (g: GroupRow): Recipient => g.payer_gstin ? { name: g.payer_name!, gstin: g.payer_gstin, stateCode: gstinStateCode(g.payer_gstin), address: g.payer_address } : { name: g.payer_name!, address: g.payer_address };

/** The group of a booking for the bookings drawer: rooms and what they send, the master's lines and its balance (with nights still to come). */
export async function groupOf(tx: Tx, bookingId: string, sup: Supplier, today: LocalDate) {
  const g = await groupRow(tx, bookingId);
  if (!g?.group_name || !g.master_id) return null;
  const stays = await staysOfBooking(tx, bookingId);
  const lines = (await linesOf(tx, [g.master_id])).get(g.master_id)!;
  const own = await linesOf(tx, stays.map(s => s.folioId)), routed = await routedNightsOf(tx, stays);
  const pending = stays.filter(s => ['confirmed', 'in_house'].includes(s.status) && s.masterFolioId && s.route !== 'none')
    .flatMap(s => withNights(s, own.get(s.folioId)!, routed.get(s.id)!, plannedNights(s, today)).toPost);
  const bill = billFor([...lines, ...pending], sup, payerOf(g));
  const reversed = new Set(lines.filter(l => l.kind === 'reversal').map(l => l.reversesId));
  const doc = (await tx.execute(sql`select id, number from document where folio_id = ${g.master_id} limit 1`)).rows[0] as { id: string; number: string } | undefined;
  return {
    name: g.group_name, masterFolioId: g.master_id, status: g.master_status as 'open' | 'closed',
    payer: { companyId: g.payer_company_id, name: g.payer_name, gstin: g.payer_gstin, address: g.payer_address },
    rooms: stays.map(s => ({ stayId: s.id, room: s.roomNumber, roomType: { en: s.roomTypeEn, hi: s.roomTypeHi }, status: s.status, route: s.route })),
    lines: lines.map(l => ({ ...l, reversed: reversed.has(l.id), room: stays.find(s => s.id === l.stayId)?.roomNumber ?? null })),
    pendingNights: pending.length,
    totals: bill.tax.totals, paidPaise: bill.paidPaise - bill.refundedPaise, balancePaise: bill.balancePaise,
    document: doc ? { id: doc.id, number: doc.number } : null,
  };
}

@Controller('bookings') @RequiresArea('bookings')
export class GroupController {
  constructor(@Inject(DB) private readonly db: Db) {}
  private tx<T>(req: Req, fn: (tx: Tx) => Promise<T>) { return withTenant(this.db, req.tenant!.id, fn); }
  private who(req: Req) { return { actorId: req.user!.id, actorLabel: req.user!.name }; }

  /** Make a booking of several rooms a group (or change its name, payer and what each room sends to the master). */
  @Post(':id/group') @HttpCode(200)
  setGroup(@R() req: Req, @Param('id', new ParseUUIDPipe()) id: string, @Body() body: unknown) {
    const input = parse(GroupInput, body);
    return this.tx(req, async tx => {
      const g = await groupRow(tx, id, true);
      if (!g) return fail(404, 'not_found', 'No such booking.');
      if (g.master_status === 'closed') return fail(409, 'group_settled', 'This group’s bill is already settled.');
      const stays = (await staysOfBooking(tx, id)).filter(s => s.status !== 'cancelled' && s.status !== 'no_show');
      if (stays.length < 2) return fail(422, 'one_room', 'A group needs two or more rooms in the booking.');
      if (!stays.some(s => ['hold', 'confirmed', 'in_house'].includes(s.status))) return fail(409, 'closed', 'This booking is closed.');
      for (const r of input.routes) if (!stays.some(s => s.id === r.stayId)) return fail(422, 'invalid_input', 'That room is not in this booking.');
      const company = input.payer.companyId ? await companyById(tx, input.payer.companyId) : null;
      const to = input.payer.billTo ?? { name: company!.name, gstin: company!.gstin ?? undefined, address: company!.address };
      await tx.execute(sql`update booking set group_name = ${input.name}, payer_company_id = ${company?.id ?? null}, payer_name = ${to.name}, payer_gstin = ${to.gstin ?? null},
        payer_address = ${to.address ?? ''} where id = ${id}`);
      if (!g.master_id) await tx.execute(sql`insert into folio (property_id, booking_id, stay_id, kind, label) values (current_property_id(), ${id}, null, 'master', 'Group')`);
      for (const r of input.routes) await tx.execute(sql`update stay set route = ${r.route} where id = ${r.stayId} and booking_id = ${id}`);
      await audit(tx, { ...this.who(req), action: 'booking.group', entity: 'booking', entityId: id, data: { ref: stays[0]!.ref, name: input.name, payer: to.name, gstin: to.gstin ?? null,
        company: company?.name ?? null, routes: input.routes.map(r => ({ room: stays.find(s => s.id === r.stayId)!.roomNumber, route: r.route })) } });
      await emit(tx, 'booking.changed', { bookingId: id });
      return { ok: true };
    });
  }

  /** Money towards the group's bill (an advance from the organiser). */
  @Post(':id/group/payments') @HttpCode(201)
  payment(@R() req: Req, @Param('id', new ParseUUIDPipe()) id: string, @Body() body: unknown) {
    const input = parse(PaymentInput, body);
    return this.tx(req, async tx => {
      const g = await this.openMaster(tx, id);
      const lineId = await addLine(tx, { folioId: g.master_id!, stayId: null, kind: 'payment', chargeCode: null, description: 'Group payment', businessDate: istDate(),
        quantity: 1, unitPaise: input.amountPaise, amountPaise: input.amountPaise, payMode: input.mode, reversesId: null, source: 'desk', userId: req.user!.id });
      await audit(tx, { ...this.who(req), action: 'folio.payment', entity: 'folio_line', entityId: lineId!, data: { group: g.group_name, mode: input.mode, amountPaise: input.amountPaise } });
      await emit(tx, 'booking.changed', { bookingId: id });
      return { lineId };
    });
  }

  /**
   * Settle the master folio once every room has checked out: its own invoice (from the normal series) to the payer,
   * paid now or put on the paying company's account.
   */
  @Post(':id/group/checkout') @HttpCode(201)
  checkout(@R() req: Req, @Param('id', new ParseUUIDPipe()) id: string, @Body() body: unknown) {
    const input = parse(GroupCheckoutInput, body);
    return this.tx(req, async tx => {
      const g = await this.openMaster(tx, id), u = req.user!, today = istDate();
      const stays = await staysOfBooking(tx, id);
      const still = stays.filter(s => ['hold', 'confirmed', 'in_house'].includes(s.status));
      if (still.length) return fail(409, 'rooms_open', `Check out (or cancel) every room of the group first: ${still.map(s => s.roomNumber ?? s.roomTypeEn).join(', ')}.`);
      const prop = await propertyOf(tx), master = g.master_id!;
      for (const p of input.payments) await addLine(tx, { folioId: master, stayId: null, kind: 'payment', chargeCode: null, description: 'Group payment at checkout', businessDate: today,
        quantity: 1, unitPaise: p.amountPaise, amountPaise: p.amountPaise, payMode: p.mode, reversesId: null, source: 'checkout', userId: u.id });
      const lines = (await linesOf(tx, [master])).get(master)!;
      let doc: { documentId: string; number: string; totalPaise: number; creditPaise: number } | null = null;
      if (liveLines(lines).some(l => l.kind === 'charge')) {
        if (input.onAccount && !g.payer_company_id) return fail(422, 'no_company', 'The group’s payer is not a company account. Choose a company as the payer, or take the payment now.');
        const company = input.onAccount ? await companyById(tx, g.payer_company_id!) : null;
        const stayed = stays.filter(s => s.status === 'checked_out'), first = stayed[0] ?? stays[0]!, rooms = stayed.map(s => s.roomNumber!).filter(Boolean);
        doc = await issueBill(tx, { prop, today, userId: u.id, userName: u.name, folioId: master, stayId: null, lines, recipient: payerOf(g), company, refundMode: input.refundMode, part: null,
          stay: { room: rooms.join(', '), roomType: 'Group', guest: first.guestName, phone: first.phone ?? '', arrival: stayed.reduce((a, s) => (s.arrival < a ? s.arrival : a), first.arrival),
            departure: stayed.reduce((a, s) => (s.departure > a ? s.departure : a), first.departure), adults: stayed.reduce((a, s) => a + s.adults, 0),
            children: stayed.reduce((a, s) => a + s.children, 0), plan: first.plan as MealPlan },
          group: { name: g.group_name!, rooms }, notes: [`Group bill: ${g.group_name} (booking ${first.ref}), rooms ${rooms.join(', ')}.`] });
      } else {
        const bal = billFor(lines, supplierOf(prop)).balancePaise;
        if (bal < 0) {
          if (!input.refundMode) return fail(422, 'refund_due', `₹${(-bal / 100).toFixed(2)} was paid towards the group. Choose how to give it back.`, { refundPaise: -bal });
          await addLine(tx, { folioId: master, stayId: null, kind: 'refund', chargeCode: null, description: 'Group refund', businessDate: today, quantity: 1, unitPaise: -bal, amountPaise: -bal,
            payMode: input.refundMode, reversesId: null, source: 'checkout', userId: u.id });
        }
      }
      await tx.execute(sql`update folio set status = 'closed', closed_at = now() where id = ${master}`);
      await audit(tx, { ...this.who(req), action: 'group.checkout', entity: doc ? 'document' : 'booking', entityId: doc?.documentId ?? id,
        data: { group: g.group_name, number: doc?.number ?? null, totalPaise: doc?.totalPaise ?? 0, payer: g.payer_name, gstin: g.payer_gstin, creditPaise: doc?.creditPaise ?? 0 } });
      await emit(tx, 'booking.changed', { bookingId: id });
      return { documentId: doc?.documentId ?? null, number: doc?.number ?? null };
    });
  }

  private async openMaster(tx: Tx, bookingId: string) {
    const g = await groupRow(tx, bookingId, true);
    if (!g) return fail(404, 'not_found', 'No such booking.');
    if (!g.group_name || !g.master_id) return fail(409, 'not_group', 'This booking is not a group.');
    if (g.master_status !== 'open') return fail(409, 'group_settled', 'This group’s bill is already settled.');
    await tx.execute(sql`select id from folio where id = ${g.master_id} for update`);
    return g;
  }
}

