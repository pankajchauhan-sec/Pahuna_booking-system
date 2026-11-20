import { Body, Controller, Get, HttpCode, Inject, Param, ParseUUIDPipe, Post, Query, Req as R } from '@nestjs/common';
import { audit, emit, withTenant, type Db, type Tx } from '@pahuna/db';
import { addDays, CompanyInput, CompanyPaymentInput, countPaise, CreditNoteInput, gstinStateCode, istDate, ShiftCloseInput, ShiftOpenInput, zDay, zPaise, zQty, type Role } from '@pahuna/domain';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { DB, fail, parse, RequiresArea, type Req } from '../common.js';
import { approve, approvers } from './approvals.js';
import { issueCreditNote, type DocRow } from './credit.js';
import { dayEndLeaks, reprintedBills } from './leaks-day-end.js';

type Row = Record<string, unknown>;
const Day = zDay;
const iso = (v: unknown) => (v ? new Date(v as string).toISOString() : null);
const CASHIERS: Role[] = ['owner', 'manager', 'frontdesk', 'captain'];

/** Cash this person took in (and gave back) since a moment: folio payments and refunds, restaurant bills and their refunds (S11), customer dues collected (S15). */
async function cashSince(tx: Tx, userId: string, since: string): Promise<number> {
  const r = (await tx.execute(sql`select
      coalesce((select sum(case kind when 'payment' then amount_paise when 'refund' then -amount_paise else 0 end) from folio_line
        where created_by = ${userId} and pay_mode = 'cash' and kind in ('payment', 'refund') and created_at >= ${since}), 0)
    + coalesce((select sum(l.amount_paise) from folio_line l join folio_line o on o.id = l.reverses_id
        where l.created_by = ${userId} and l.kind = 'reversal' and o.pay_mode = 'cash' and o.kind = 'payment' and l.created_at >= ${since}), 0)
    + coalesce((select sum(amount_paise) from pos_payment where created_by = ${userId} and mode = 'cash' and created_at >= ${since}), 0)
    + coalesce((select sum(amount_paise) from pos_due_payment where created_by = ${userId} and mode = 'cash' and created_at >= ${since}), 0)
    - coalesce((select sum(amount_paise) from pos_refund where created_by = ${userId} and mode = 'cash' and created_at >= ${since}), 0) as cash`)).rows[0] as { cash: string };
  return Number(r.cash);
}

/** The cash drawer: open a shift with the float, close it by counting; the difference is recorded (D-65, design S6). */
@Controller('shifts')
export class ShiftsController {
  constructor(@Inject(DB) private readonly db: Db) {}
  private tx<T>(req: Req, fn: (tx: Tx) => Promise<T>) {
    if (!CASHIERS.includes(req.user!.role)) return fail(403, 'role_not_allowed', 'Your role doesn’t take cash.');
    return withTenant(this.db, req.tenant!.id, fn);
  }

  @Get()
  async mine(@R() req: Req) {
    return this.tx(req, async tx => {
      const open = (await tx.execute(sql`select id, opened_at, opening_paise::text as opening from shift where user_id = ${req.user!.id} and closed_at is null`)).rows[0] as Row | undefined;
      const all = ['owner', 'manager'].includes(req.user!.role);
      const recent = (await tx.execute(sql`select s.id, u.name, s.opened_at, s.closed_at, s.opening_paise::text as opening, s.expected_paise::text as expected, s.counted_paise::text as counted,
          s.variance_paise::text as variance, s.note, a.name as approved_by
        from shift s join app_user u on u.id = s.user_id left join app_user a on a.id = s.approved_by
        where s.closed_at is not null ${all ? sql`` : sql`and s.user_id = ${req.user!.id}`} order by s.closed_at desc limit 30`)).rows as Row[];
      const tol = ((await tx.execute(sql`select coalesce((select cash_tolerance from property_setting where property_id = current_property_id()), 10000)::text as t`)).rows[0] as { t: string }).t;
      return {
        open: open ? { id: open.id, openedAt: iso(open.opened_at), openingPaise: Number(open.opening), expectedPaise: Number(open.opening) + await cashSince(tx, req.user!.id, open.opened_at as string) } : null,
        tolerancePaise: Number(tol),
        recent: recent.map(r => ({ id: r.id, name: r.name, openedAt: iso(r.opened_at), closedAt: iso(r.closed_at), openingPaise: Number(r.opening), expectedPaise: Number(r.expected),
          countedPaise: Number(r.counted), variancePaise: Number(r.variance), note: r.note, approvedBy: r.approved_by })),
      };
    });
  }

  @Post('open') @HttpCode(201)
  async openShift(@R() req: Req, @Body() body: unknown) {
    const { openingPaise } = parse(ShiftOpenInput, body);
    try {
      return await this.tx(req, async tx => {
        const r = (await tx.execute(sql`insert into shift (property_id, user_id, opening_paise) values (current_property_id(), ${req.user!.id}, ${openingPaise}) returning id`)).rows[0] as { id: string };
        await audit(tx, { actorId: req.user!.id, actorLabel: req.user!.name, action: 'shift.open', entity: 'shift', entityId: r.id, data: { openingPaise } });
        return r;
      });
    } catch (e) {
      if (JSON.stringify(e).includes('shift_one_open')) return fail(409, 'shift_open', 'You already have a shift open. Close it first.');
      throw e;
    }
  }

  /** Count the drawer. A difference beyond the hotel's tolerance needs a manager. */
  @Post('close') @HttpCode(200)
  close(@R() req: Req, @Body() body: unknown) {
    const input = parse(ShiftCloseInput, body);
    return this.tx(req, async tx => {
      const s = (await tx.execute(sql`select id, opened_at, opening_paise::text as opening from shift where user_id = ${req.user!.id} and closed_at is null for update`)).rows[0] as Row | undefined;
      if (!s) return fail(409, 'no_shift', 'You have no shift open.');
      const expected = Number(s.opening) + await cashSince(tx, req.user!.id, s.opened_at as string), counted = countPaise(input.counts), variance = counted - expected;
      const tol = Number(((await tx.execute(sql`select coalesce((select cash_tolerance from property_setting where property_id = current_property_id()), 10000)::text as t`)).rows[0] as { t: string }).t);
      const by = Math.abs(variance) > tol ? await approve(tx, req, 'shift.variance', input.approval, { reason: input.note || `Cash ${variance < 0 ? 'short' : 'over'} by ₹${Math.abs(variance) / 100}`,
        entity: 'shift', entityId: s.id as string, data: { expected, counted, variance } }) : null;
      await tx.execute(sql`update shift set closed_at = now(), expected_paise = ${expected}, counted_paise = ${counted}, variance_paise = ${variance}, counts = ${JSON.stringify(input.counts)}::jsonb,
        note = ${input.note || null}, approved_by = ${by?.id ?? null} where id = ${s.id}`);
      await audit(tx, { actorId: req.user!.id, actorLabel: req.user!.name, action: 'shift.close', entity: 'shift', entityId: s.id as string, data: { expected, counted, variance, approvedBy: by?.name ?? null } });
      return { expectedPaise: expected, countedPaise: counted, variancePaise: variance };
    });
  }
}

/** Who can approve on this screen (the PIN sheet lists them). */
@Controller('approvers')
export class ApproversController {
  constructor(@Inject(DB) private readonly db: Db) {}
  @Get() list(@R() req: Req) { return withTenant(this.db, req.tenant!.id, async tx => ({ approvers: (await approvers(tx)).filter(a => a.id !== req.user!.id) })); }
}

/** Billing: credit notes, companies (city ledger) and the leak report. */
@Controller() @RequiresArea('billing')
export class ControlsController {
  constructor(@Inject(DB) private readonly db: Db) {}
  private tx<T>(req: Req, fn: (tx: Tx) => Promise<T>) { return withTenant(this.db, req.tenant!.id, fn); }
  private who(req: Req) { return { actorId: req.user!.id, actorLabel: req.user!.name }; }

  /**
   * A credit note cancels an issued invoice (never edited). A restaurant bill not yet paid goes back to its running
   * order, to be corrected and billed again; a company's account is credited.
   */
  @Post('documents/:id/credit-note') @HttpCode(201)
  creditNote(@R() req: Req, @Param('id', new ParseUUIDPipe()) id: string, @Body() body: unknown) {
    const input = parse(CreditNoteInput, body);
    return this.tx(req, async tx => {
      const d = (await tx.execute(sql`select id, doc_type, series, number, doc_date::text as date, snapshot, pos_order_id, recipient_name, recipient_gstin, place_of_supply,
          taxable_paise::text t, cgst_paise::text c, sgst_paise::text s, igst_paise::text i, non_gst_paise::text n, round_off_paise::text r, total_paise::text tot,
          (select status from pos_order o where o.id = d.pos_order_id) as order_status
        from document d where id = ${id}`)).rows[0] as Row | undefined;
      if (!d) return fail(404, 'not_found', 'No such invoice.');
      if (d.doc_type === 'credit_note') return fail(422, 'is_credit_note', 'This is already a credit note.');
      if (d.pos_order_id && d.order_status !== 'billed') return fail(409, 'already_paid', 'This bill is settled. Use Refund on the bill instead: it gives the money back and makes the credit note.');
      if ((await tx.execute(sql`select 1 from document where original_id = ${id}`)).rows.length) return fail(409, 'already_credited', 'This invoice already has a credit note.');
      const ok = await approve(tx, req, 'document.credit_note', input.approval, { reason: input.reason, entity: 'document', entityId: id, data: { number: d.number, totalPaise: Number(d.tot) } });
      const { id: cnId, number } = await issueCreditNote(tx, d as unknown as DocRow, input.reason, req.user!.name, req.user!.id);
      const cn = { id: cnId };
      if (d.pos_order_id) await tx.execute(sql`update pos_order set status = 'open', document_id = null where id = ${d.pos_order_id}`);
      const company = (await tx.execute(sql`select company_id, amount_paise::text as a from ledger_entry where document_id = ${id} and kind = 'invoice'`)).rows[0] as { company_id: string; a: string } | undefined;
      if (company) await tx.execute(sql`insert into ledger_entry (property_id, company_id, kind, document_id, amount_paise, created_by) values (current_property_id(), ${company.company_id}, 'credit_note', ${cn.id}, ${-Number(company.a)}, ${req.user!.id})`);
      await audit(tx, { ...this.who(req), action: 'document.credit_note', entity: 'document', entityId: cn.id, data: { number, against: d.number, totalPaise: -Number(d.tot), reason: input.reason, approvedBy: ok.name } });
      if (d.pos_order_id) await emit(tx, 'pos.changed', { orderId: d.pos_order_id });
      return { documentId: cn.id, number };
    });
  }

  // ---- companies (city ledger) ---------------------------------------------------------------------
  @Get('companies')
  companies(@R() req: Req) {
    return this.tx(req, async tx => ({
      companies: ((await tx.execute(sql`select c.id, c.name, c.gstin, c.address, c.contact_name, c.contact_phone, c.credit_limit_paise::text as lim, c.tds_bp, c.active,
          coalesce((select sum(amount_paise) from ledger_entry e where e.company_id = c.id), 0)::text as owed,
          (select min(e.created_at) from ledger_entry e where e.company_id = c.id and e.kind = 'invoice'
             and (select coalesce(sum(amount_paise), 0) from ledger_entry x where x.company_id = c.id) > 0) as oldest
        from company c order by c.active desc, c.name`)).rows as Row[]).map(c => ({ id: c.id, name: c.name, gstin: c.gstin, address: c.address, contactName: c.contact_name, contactPhone: c.contact_phone,
          creditLimitPaise: Number(c.lim), tdsBp: c.tds_bp, active: c.active, owedPaise: Number(c.owed), oldestAt: iso(c.oldest) })),
    }));
  }

  @Post('companies') @HttpCode(201) addCompany(@R() req: Req, @Body() b: unknown) { return this.saveCompany(req, null, b); }
  @Post('companies/:id') @HttpCode(200) editCompany(@R() req: Req, @Param('id', new ParseUUIDPipe()) id: string, @Body() b: unknown) { return this.saveCompany(req, id, b); }
  private saveCompany(req: Req, id: string | null, body: unknown) {
    const c = parse(CompanyInput, body);
    return this.tx(req, async tx => {
      const r = (await tx.execute(id
        ? sql`update company set name = ${c.name}, gstin = ${c.gstin || null}, address = ${c.address}, contact_name = ${c.contactName}, contact_phone = ${c.contactPhone}, credit_limit_paise = ${c.creditLimitPaise}, tds_bp = ${c.tdsBp} where id = ${id} returning id`
        : sql`insert into company (property_id, name, gstin, address, contact_name, contact_phone, credit_limit_paise, tds_bp) values (current_property_id(), ${c.name}, ${c.gstin || null}, ${c.address}, ${c.contactName}, ${c.contactPhone}, ${c.creditLimitPaise}, ${c.tdsBp}) returning id`)).rows[0] as { id: string } | undefined;
      if (!r) return fail(404, 'not_found', 'No such company.');
      await audit(tx, { ...this.who(req), action: id ? 'company.edit' : 'company.add', entity: 'company', entityId: r.id, data: { name: c.name, gstin: c.gstin || null, state: c.gstin ? gstinStateCode(c.gstin) : null } });
      return r;
    });
  }

  @Get('companies/:id')
  statement(@R() req: Req, @Param('id', new ParseUUIDPipe()) id: string) {
    return this.tx(req, async tx => {
      const c = (await tx.execute(sql`select id, name, gstin, tds_bp, contact_name, contact_phone from company where id = ${id}`)).rows[0] as Row | undefined;
      if (!c) return fail(404, 'not_found', 'No such company.');
      const entries = (await tx.execute(sql`select e.id, e.kind, e.amount_paise::text as amount, e.mode, e.reference, e.created_at, d.number, d.doc_date::text as doc_date, d.taxable_paise::text as taxable, u.name as by
        from ledger_entry e left join document d on d.id = e.document_id join app_user u on u.id = e.created_by where e.company_id = ${id} order by e.created_at, e.id`)).rows as Row[];
      let running = 0;
      return { id: c.id, name: c.name, gstin: c.gstin, tdsBp: c.tds_bp, contactName: c.contact_name, contactPhone: c.contact_phone,
        entries: entries.map(e => { running += Number(e.amount); return { id: e.id, kind: e.kind, amountPaise: Number(e.amount), balancePaise: running, mode: e.mode, reference: e.reference,
          at: iso(e.created_at), number: e.number, docDate: e.doc_date, taxablePaise: e.taxable == null ? null : Number(e.taxable), by: e.by }; }),
        owedPaise: running };
    });
  }

  /** The company pays: what arrived, and the TDS it kept back (claimed by the hotel against its Form 16A). */
  @Post('companies/:id/payments') @HttpCode(201)
  receive(@R() req: Req, @Param('id', new ParseUUIDPipe()) id: string, @Body() body: unknown) {
    const p = parse(CompanyPaymentInput, body);
    return this.tx(req, async tx => {
      const c = (await tx.execute(sql`select name, coalesce((select sum(amount_paise) from ledger_entry e where e.company_id = company.id), 0)::text as owed from company where id = ${id}`)).rows[0] as { name: string; owed: string } | undefined;
      if (!c) return fail(404, 'not_found', 'No such company.');
      if (p.amountPaise + p.tdsPaise > Number(c.owed)) return fail(422, 'more_than_owed', `${c.name} owes ₹${(Number(c.owed) / 100).toFixed(2)}.`);
      if (p.amountPaise) await tx.execute(sql`insert into ledger_entry (property_id, company_id, kind, amount_paise, mode, reference, created_by) values (current_property_id(), ${id}, 'payment', ${-p.amountPaise}, ${p.mode}, ${p.reference}, ${req.user!.id})`);
      if (p.tdsPaise) await tx.execute(sql`insert into ledger_entry (property_id, company_id, kind, amount_paise, reference, created_by) values (current_property_id(), ${id}, 'tds', ${-p.tdsPaise}, ${p.reference}, ${req.user!.id})`);
      await audit(tx, { ...this.who(req), action: 'company.payment', entity: 'company', entityId: id, data: { ...p, company: c.name } });
      return { ok: true };
    });
  }

  // ---- the leak report ------------------------------------------------------------------------------
  /**
   * Where money can quietly go missing (design: leak reports): food cancelled after the kitchen made it, orders
   * dropped, charges undone, discounts, credit notes, reprinted bills, cash shortages, and rooms cleaned while nobody
   * was booked in them. Owners and managers only.
   */
  @Get('reports/leaks')
  leaks(@R() req: Req, @Query('from') from?: string, @Query('to') to?: string) {
    if (!['owner', 'manager'].includes(req.user!.role)) return fail(403, 'role_not_allowed', 'Only the owner or a manager sees this report.');
    const today = istDate(), r = parse(z.object({ from: Day, to: Day }), { from: from ?? addDays(today, -6), to: to ?? today });
    return this.tx(req, async tx => ({ from: r.from, to: r.to, sections: await leakSections(tx, r.from, r.to) }));
  }
}

/**
 * The leak report's sections for a range of days (IST calendar dates): shared by Billing → Leak report and
 * Reports → Discounts, voids and credit notes (S8), so the two can never disagree.
 */
export async function leakSections(tx: Tx, from: string, to: string) {
  const range = (col: string) => sql`(${sql.raw(col)} at time zone 'Asia/Kolkata')::date between ${from}::date and ${to}::date`;
  const q = async (s: ReturnType<typeof sql>) => (await tx.execute(s)).rows as Row[];
  const approvedBy = (entity: string) => sql`(select a.name from approval ap join app_user a on a.id = ap.approved_by where ap.entity = ${entity} and ap.entity_id = x.id::text order by ap.at desc limit 1)`;
  const sections = {
    cancelledFood: await q(sql`select x.id, x.cancelled_at as at, x.name_en as what, x.qty, x.qty * x.unit_paise as amount, x.cancel_reason as reason, u.name as by, ${approvedBy('pos_line')} as approved_by
      from pos_line x join app_user u on u.id = x.cancelled_by where x.kot_id is not null and x.cancelled_at is not null and ${range('x.cancelled_at')} order by x.cancelled_at desc`),
    droppedOrders: await q(sql`select x.id, x.closed_at as at, concat('Order #', x.ref) as what, u.name as by from pos_order x join app_user u on u.id = x.opened_by
      where x.status = 'cancelled' and ${range('x.closed_at')} order by x.closed_at desc`),
    reversals: await q(sql`select x.id, x.created_at as at, x.description as what, -x.amount_paise as amount, x.reason, u.name as by,
        (select a.name from approval ap join app_user a on a.id = ap.approved_by where ap.entity = 'folio_line' and ap.entity_id = x.reverses_id::text order by ap.at desc limit 1) as approved_by
      from folio_line x join app_user u on u.id = x.created_by where x.kind = 'reversal' and ${range('x.created_at')} order by x.created_at desc`),
    discounts: await q(sql`select x.id, x.created_at as at, x.description as what, -x.amount_paise as amount, x.reason, u.name as by,
        (select a.name from approval ap join app_user a on a.id = ap.approved_by where ap.action = 'folio.discount' and ap.entity_id = x.stay_id::text and abs(extract(epoch from ap.at - x.created_at)) < 60 order by ap.at desc limit 1) as approved_by
      from folio_line x join app_user u on u.id = x.created_by where x.kind = 'discount' and ${range('x.created_at')}
      union all select x.id, x.opened_at, concat('Restaurant order #', x.ref), x.discount_paise, x.discount_reason, u.name, ${approvedBy('pos_order')}
      from pos_order x join app_user u on u.id = x.discount_by where x.discount_paise > 0 and ${range('x.opened_at')} order by 2 desc`),
    creditNotes: await q(sql`select x.id, x.created_at as at, concat(x.number, ' against ', o.number) as what, -x.total_paise as amount, x.snapshot->'against'->>'reason' as reason, u.name as by
      from document x join document o on o.id = x.original_id join app_user u on u.id = x.created_by where x.doc_type = 'credit_note' and not x.partial and ${range('x.created_at')} order by x.created_at desc`),
    restaurantRefunds: await q(sql`select x.id, x.created_at as at, concat(d.number, ' · ', upper(x.mode), ' · order #', o.ref) as what, x.amount_paise as amount, x.reason, u.name as by, a.name as approved_by
      from pos_refund x join document d on d.id = x.document_id join pos_order o on o.id = x.order_id join app_user u on u.id = x.created_by join app_user a on a.id = x.approved_by
      where ${range('x.created_at')} order by x.created_at desc`),
    serviceChargeRemoved: await q(sql`select x.id, x.sc_waived_at as at, concat('Restaurant order #', x.ref) as what, x.sc_waive_reason as reason, u.name as by
      from pos_order x join app_user u on u.id = x.sc_waived_by where x.sc_waived_at is not null and ${range('x.sc_waived_at')} order by x.sc_waived_at desc`),
    reprints: await reprintedBills(tx, from, to), // S17: with who printed last, the amount and a link
    cashShortages: await q(sql`select x.id, x.closed_at as at, concat('Shift ', to_char(x.opened_at at time zone 'Asia/Kolkata', 'DD Mon HH24:MI')) as what, x.variance_paise as amount, x.note as reason, u.name as by, a.name as approved_by
      from shift x join app_user u on u.id = x.user_id left join app_user a on a.id = x.approved_by where x.variance_paise <> 0 and ${range('x.closed_at')} order by x.closed_at desc`),
    emptyRoomsCleaned: await q(sql`select x.id, x.at, concat('Room ', r.number) as what, u.name as by from room_status_event x join room r on r.id = x.room_id left join app_user u on u.id = x.actor_id
      where x.action in ('clean', 'service') and ${range('x.at')}
        and not exists (select 1 from stay s where s.room_id = x.room_id and s.status in ('in_house', 'checked_out')
          and s.arrival <= (x.at at time zone 'Asia/Kolkata')::date and coalesce((s.checked_out_at at time zone 'Asia/Kolkata')::date, s.departure) >= (x.at at time zone 'Asia/Kolkata')::date - 1)
        and not exists (select 1 from room_status_event y where y.room_id = x.room_id and y.action in ('dirty', 'failed') and y.at between x.at - interval '3 days' and x.at)
      order by x.at desc`),
    // S16: room moves and rate changes after check-in (see roomMoveRows below).
    roomMoves: await roomMoveRows(tx, range),
    ...await dayEndLeaks(tx, from, to), // S17: KOTs never billed, orders closed at ₹0, early checkouts with no refund
  };
  const norm = (rows: Row[]) => rows.map(x => ({ id: String(x.id), at: iso(x.at), what: x.what, qty: x.qty ?? null, amountPaise: x.amount == null ? null : Number(x.amount),
    reason: x.reason ?? null, by: x.by ?? null, approvedBy: x.approved_by ?? null, times: x.times == null ? null : Number(x.times),
    link: x.link_kind && x.link_id ? { kind: x.link_kind as 'order' | 'stay', id: String(x.link_id) } : null }));
  return Object.fromEntries(Object.entries(sections).map(([k, v]) => [k, norm(v)])) as Record<keyof typeof sections, ReturnType<typeof norm>>;
}

// ---- leak report: room moves / rate changes (S16) ----------------------------------------------------
/**
 * Every move of an in-house guest to another room: another type at the old price (an upgrade given away) or at the
 * new type's price, or a plain move within the type. Who moved, who approved, why.
 */
async function roomMoveRows(tx: Tx, range: (col: string) => ReturnType<typeof sql>): Promise<Row[]> {
  const rows = (await tx.execute(sql`select x.id, x.created_at as at, fr.number as from_no, tr.number as to_no, ft.name_en as from_type, tt.name_en as to_type, x.rate_choice,
      x.old_rate_paise::text as old_rate, x.new_rate_paise::text as new_rate,
      (select case s.plan when 'EP' then tt.rate_ep when 'CP' then tt.rate_cp else tt.rate_map end from stay s where s.id = x.stay_id)::text as list_rate,
      x.reason, u.name as by, a.name as approved_by
    from room_move x join room fr on fr.id = x.from_room_id join room tr on tr.id = x.to_room_id join room_type ft on ft.id = x.from_type_id join room_type tt on tt.id = x.to_type_id
      join app_user u on u.id = x.created_by left join app_user a on a.id = x.approved_by
    where ${range('x.created_at')} order by x.created_at desc`)).rows as Row[];
  const rs = (p: unknown) => `₹${(Number(p) / 100).toLocaleString('en-IN')}`;
  return rows.map(m => ({ id: m.id, at: m.at, by: m.by, approved_by: m.approved_by, reason: (m.reason as string) || null,
    what: `Room ${m.from_no} → ${m.to_no}` + (m.rate_choice === 'same_type' ? ` · ${m.from_type}`
      : m.rate_choice === 'keep_rate' ? ` · ${m.from_type} → ${m.to_type} · old price ${rs(m.old_rate)} kept${m.list_rate ? ` (list ${rs(m.list_rate)})` : ''}`
      : ` · ${m.from_type} → ${m.to_type} · price ${rs(m.old_rate)} → ${rs(m.new_rate)}`) }));
}

/** Admin → Controls: the desk's discount limit, the cash tolerance, and whether cancelling cooked food needs a manager. */
@Controller('admin/controls') @RequiresArea('admin')
export class ControlSettingsController {
  constructor(@Inject(DB) private readonly db: Db) {}
  @Get()
  get(@R() req: Req) {
    return withTenant(this.db, req.tenant!.id, async tx => {
      const s = (await tx.execute(sql`select discount_pct_desk, cash_tolerance::text as tol, kot_cancel_approval, alert_amount_paise::text as alert from property_setting where property_id = current_property_id()`)).rows[0] as Row | undefined;
      const recent = (await tx.execute(sql`select ap.action, ap.reason, ap.at, r.name as requested_by, a.name as approved_by from approval ap join app_user r on r.id = ap.requested_by join app_user a on a.id = ap.approved_by
        where ap.requested_by <> ap.approved_by order by ap.at desc limit 50`)).rows as Row[];
      return { discountPctDesk: s?.discount_pct_desk ?? 10, cashTolerancePaise: Number(s?.tol ?? 10000), kotCancelApproval: s?.kot_cancel_approval ?? true, alertAmountPaise: Number(s?.alert ?? 200000),
        recent: recent.map(x => ({ action: x.action, reason: x.reason, at: iso(x.at), requestedBy: x.requested_by, approvedBy: x.approved_by })) };
    });
  }
  @Post() @HttpCode(200)
  save(@R() req: Req, @Body() body: unknown) {
    // alertAmountPaise (S17, D-110): optional, so an older screen can still save; left out, it stays as it was.
    const i = parse(z.object({ discountPctDesk: zQty(0, 100), cashTolerancePaise: zPaise(0, 10_000_000), kotCancelApproval: z.boolean(), alertAmountPaise: zPaise(0, 100_000_000).optional() }), body);
    return withTenant(this.db, req.tenant!.id, async tx => {
      await tx.execute(sql`insert into property_setting (property_id, discount_pct_desk, cash_tolerance, kot_cancel_approval, alert_amount_paise)
          values (current_property_id(), ${i.discountPctDesk}, ${i.cashTolerancePaise}, ${i.kotCancelApproval}, coalesce(${i.alertAmountPaise ?? null}::bigint, 200000))
        on conflict (property_id) do update set discount_pct_desk = excluded.discount_pct_desk, cash_tolerance = excluded.cash_tolerance, kot_cancel_approval = excluded.kot_cancel_approval,
          alert_amount_paise = coalesce(${i.alertAmountPaise ?? null}::bigint, property_setting.alert_amount_paise), updated_at = now()`);
      await audit(tx, { actorId: req.user!.id, actorLabel: req.user!.name, action: 'setup.controls', entity: 'property', entityId: req.tenant!.id, data: i });
      return { ok: true };
    });
  }
}
