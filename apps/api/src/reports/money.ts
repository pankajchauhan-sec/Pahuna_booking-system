/**
 * Money and GST reports (S8): daily collection, what is owed to the hotel, advances held, the exceptions (discounts,
 * voids, credit notes, moved charges), the GST sales register with its tax summary, and the GSTR-1 helper.
 */
import { ageLedger, billFor, nightsToBill, SAC_NAMES, STATE_NAMES, type ReportTable } from '@pahuna/domain';
import { sql } from 'drizzle-orm';
import { leakSections } from '../controls/controls.controller.js';
import { inHouseStays, linesOf, propertyOf, routedNightsOf, supplierOf } from '../desk/data.js';
import { withNights } from '../desk/desk.controller.js';
import { bizDay, cols, dateIn, DETAIL_LIMIT, inRange, iso, num, rows, table, type Ctx } from './kit.js';

export const MONEY_MODES = ['cash', 'upi', 'card', 'bank'] as const;
const pos = (code: unknown) => (code ? `${code as string}-${STATE_NAMES[code as string] ?? ''}` : '');

/**
 * Money received net of money given back, in the folio: a payment counts +, a refund −, and undoing either counts the
 * other way. Lines moved to a company's account (pay mode 'company') are not money and are left out by the callers.
 */
const SIGNED = sql`case l.kind when 'payment' then l.amount_paise when 'refund' then -l.amount_paise
  else case o.kind when 'refund' then -l.amount_paise else l.amount_paise end end`;
const MONEY_LINE = sql`(l.kind in ('payment', 'refund') or (l.kind = 'reversal' and o.kind in ('payment', 'refund')))`;

// ---- 1. daily collection ----------------------------------------------------------------------------
export async function collection(c: Ctx): Promise<ReportTable[]> {
  const all = await rows(c.tx, sql`select * from (
      select l.created_at as at, u.name as staff, 'rooms' as area, l.pay_mode as mode, l.kind, ${SIGNED} as amount, concat_ws(' · ', 'Room ' || r.number, g.name) as ref
      from folio_line l left join folio_line o on o.id = l.reverses_id join app_user u on u.id = l.created_by join folio f on f.id = l.folio_id
        join stay s on s.id = f.stay_id left join room r on r.id = s.room_id join booking b on b.id = s.booking_id join guest g on g.id = b.guest_id
      where ${dateIn(c, 'l.business_date')} and ${MONEY_LINE} and l.pay_mode not in ('earlier', 'points')
      union all
      select p.created_at, u.name, 'restaurant', p.mode, 'payment', p.amount_paise, concat_ws(' · ', concat(ou.name_en, ' #', o.ref), co.name, du.name)
      from pos_payment p join pos_order o on o.id = p.order_id join outlet ou on ou.id = o.outlet_id join app_user u on u.id = p.created_by
        left join company co on co.id = p.company_id left join pos_due du on du.order_id = o.id and p.mode = 'due'
      where ${inRange(c, bizDay(c, 'p.created_at'))} and p.mode <> 'points'
      union all
      select x.created_at, u.name, 'restaurant', x.mode, 'payment', x.amount_paise, concat(ou.name_en, ' #', o.ref, ' · ', d.name, ' (due)')
      from pos_due_payment x join pos_due d on d.id = x.due_id join pos_order o on o.id = d.order_id join outlet ou on ou.id = o.outlet_id join app_user u on u.id = x.created_by
      where ${inRange(c, bizDay(c, 'x.created_at'))}
      union all
      select p.created_at, u.name, 'restaurant', p.mode, 'refund', -p.amount_paise, concat(ou.name_en, ' #', o.ref, ' · ', d.number)
      from pos_refund p join pos_order o on o.id = p.order_id join outlet ou on ou.id = o.outlet_id join app_user u on u.id = p.created_by join document d on d.id = p.document_id
      where ${inRange(c, bizDay(c, 'p.created_at'))}
      union all
      select e.created_at, u.name, 'company', e.mode, 'payment', -e.amount_paise, concat_ws(' · ', co.name, nullif(e.reference, ''))
      from ledger_entry e join company co on co.id = e.company_id join app_user u on u.id = e.created_by
      where e.kind = 'payment' and ${inRange(c, bizDay(c, 'e.created_at'))}
    ) x order by at`);
  // On credit (a company's account at checkout or in the restaurant, a restaurant customer's due, S15) is not money:
  // it is listed apart and counted when it is collected (the company's payment, the due's payment).
  const onCredit = (m: unknown) => m === 'company' || m === 'due';
  const money = all.filter(l => !onCredit(l.mode)), credit = all.filter(l => onCredit(l.mode));
  const byMode = MONEY_MODES.map(mode => {
    const of = (area: string) => money.filter(l => l.mode === mode && l.area === area).reduce((a, l) => a + num(l.amount), 0);
    const r = { mode, rooms: of('rooms'), restaurant: of('restaurant'), company: of('company') };
    return { ...r, total: r.rooms + r.restaurant + r.company };
  });
  const staff = [...new Set(money.map(l => l.staff as string))].sort();
  const byStaff = staff.map(name => {
    const mine = money.filter(l => l.staff === name), of = (m: string) => mine.filter(l => l.mode === m).reduce((a, l) => a + num(l.amount), 0);
    const refunds = mine.filter(l => num(l.amount) < 0).reduce((a, l) => a + num(l.amount), 0);
    return { staff: name, cash: of('cash'), upi: of('upi'), card: of('card'), bank: of('bank'), refunds, total: mine.reduce((a, l) => a + num(l.amount), 0) };
  });
  const detail = money.map(l => ({ at: iso(l.at), staff: l.staff as string, area: l.area as string, mode: l.mode as string, kind: l.kind as string, ref: l.ref as string, amount: num(l.amount) }));
  const out = [
    table('by_mode', cols('mode:enum rooms:money restaurant:money company:money total:money'), byMode),
    table('by_staff', cols('staff:text cash:money upi:money card:money bank:money refunds:money total:money'), byStaff),
    table('payments', cols('at:datetime staff:text area:enum mode:enum kind:enum ref:text amount:money'), detail, { limit: DETAIL_LIMIT }),
  ];
  if (credit.length) out.push(table('on_account', cols('at:datetime staff:text ref:text amount:money'),
    credit.map(l => ({ at: iso(l.at), staff: l.staff as string, ref: l.ref as string, amount: num(l.amount) })), { note: 'credit_not_cash' }));
  return out;
}

// ---- 6. outstanding ------------------------------------------------------------------------------------
export async function outstanding(c: Ctx): Promise<ReportTable[]> {
  const out: ReportTable[] = [];
  if (c.plan !== 'rest') {
    const sup = supplierOf(await propertyOf(c.tx)), stays = await inHouseStays(c.tx), lines = await linesOf(c.tx, stays.map(s => s.folioId)), routed = await routedNightsOf(c.tx, stays);
    const data = stays.map(s => {
      const posted = lines.get(s.folioId)!, bill = billFor(withNights(s, posted, routed.get(s.id) ?? [], nightsToBill(s.arrival, c.today)).lines, sup);
      return { room: s.roomNumber ?? '', guest: s.guestName, arrival: s.arrival, departure: s.departure, billed: bill.tax.totals.grandTotalPaise, paid: bill.paidPaise - bill.refundedPaise, balance: bill.balancePaise };
    }).sort((a, b) => a.room.localeCompare(b.room, 'en', { numeric: true }));
    out.push(table('in_house', cols('room:text guest:text arrival:date departure:date billed:money paid:money balance:money'), data, { note: 'balance_if_leaving_today' }));
  }
  // City ledger: every company's account, aged from its oldest unpaid invoice.
  const entries = await rows(c.tx, sql`select co.id, co.name, co.gstin, co.credit_limit_paise::text as lim, ((e.created_at at time zone 'Asia/Kolkata')::date)::text as d, e.amount_paise::text as amount
    from ledger_entry e join company co on co.id = e.company_id order by co.name, e.created_at`);
  const companies = new Map<string, { name: string; gstin: string; limit: number; items: { date: string; amountPaise: number }[] }>();
  for (const e of entries) {
    const k = e.id as string;
    if (!companies.has(k)) companies.set(k, { name: e.name as string, gstin: (e.gstin as string | null) ?? '', limit: num(e.lim), items: [] });
    companies.get(k)!.items.push({ date: e.d as string, amountPaise: num(e.amount) });
  }
  const aged = [...companies.values()].map(co => ({ company: co.name, gstin: co.gstin, ...ageLedger(co.items, c.today), limit: co.limit }))
    .filter(r => r.owed !== 0).map(({ company, gstin, d0_30, d31_60, d61_90, d90_plus, credit, owed }) => ({ company, gstin, d0_30, d31_60, d61_90, d90_plus, credit, owed }));
  out.push(table('city_ledger', cols('company:text gstin:text d0_30:money d31_60:money d61_90:money d90_plus:money credit:money owed:money'), aged));
  // S15: restaurant customers' dues (bills put on their name), still to collect.
  if (c.plan !== 'rooms') {
    const dues = await rows(c.tx, sql`select * from (select d.name, d.phone, d.created_at as at, doc.number, d.amount_paise::text as amount,
        coalesce((select sum(x.amount_paise) from pos_due_payment x where x.due_id = d.id), 0)::text as paid
      from pos_due d join document doc on doc.id = d.document_id) z where z.amount::bigint > z.paid::bigint order by z.at`);
    out.push(table('customer_dues', cols('at:datetime customer:text phone:text bill:text amount:money paid:money owed:money'), dues.map(d => ({
      at: iso(d.at), customer: d.name as string, phone: `${(d.phone as string).slice(0, 5)} ${(d.phone as string).slice(5)}`, bill: d.number as string,
      amount: num(d.amount), paid: num(d.paid), owed: num(d.amount) - num(d.paid) }))));
  }
  return out;
}

// ---- 7. advances held -----------------------------------------------------------------------------------
export async function advances(c: Ctx): Promise<ReportTable[]> {
  const future = await rows(c.tx, sql`select b.ref, g.name as guest, s.arrival::text as arrival, s.departure::text as departure, rt.name_en as type, r.number as room, b.source, s.status,
      (select coalesce(sum(${SIGNED}), 0) from folio_line l left join folio_line o on o.id = l.reverses_id where l.folio_id = f.id and ${MONEY_LINE} and l.pay_mode <> 'company')::text as paid
    from stay s join folio f on f.stay_id = s.id join booking b on b.id = s.booking_id join guest g on g.id = b.guest_id join room_type rt on rt.id = s.room_type_id left join room r on r.id = s.room_id
    where s.status in ('hold', 'confirmed') order by s.arrival, b.ref`);
  const sup = supplierOf(await propertyOf(c.tx)), stays = await inHouseStays(c.tx), lines = await linesOf(c.tx, stays.map(s => s.folioId)), routed = await routedNightsOf(c.tx, stays);
  const inHouse = stays.map(s => {
    const posted = lines.get(s.folioId)!, bill = billFor(withNights(s, posted, routed.get(s.id) ?? [], nightsToBill(s.arrival, c.today)).lines, sup);
    const paid = bill.paidPaise - bill.refundedPaise;
    return { room: s.roomNumber ?? '', guest: s.guestName, departure: s.departure, paid, billed: bill.tax.totals.grandTotalPaise, held: Math.max(0, -bill.balancePaise) };
  }).filter(r => r.paid > 0).sort((a, b) => a.room.localeCompare(b.room, 'en', { numeric: true }));
  return [
    table('future', cols('ref:int guest:text arrival:date departure:date type:text room:text source:enum paid:money'),
      future.filter(f => num(f.paid) > 0).map(f => ({ ref: num(f.ref), guest: f.guest as string, arrival: f.arrival as string, departure: f.departure as string, type: f.type as string,
        room: (f.room as string | null) ?? '', source: f.source as string, paid: num(f.paid) })), { totals: { ref: null } }),
    table('in_house', cols('room:text guest:text departure:date paid:money billed:money held:money'), inHouse),
  ];
}

// ---- 8. discounts, voids, credit notes, moved charges ----------------------------------------------------
export async function exceptions(c: Ctx): Promise<ReportTable[]> {
  const s = await leakSections(c.tx, c.from, c.to);
  const range = (col: string) => sql`(${sql.raw(col)} at time zone 'Asia/Kolkata')::date between ${c.from}::date and ${c.to}::date`;
  const moved = await rows(c.tx, sql`select x.created_at as at, x.description as what, x.amount_paise as amount, v.reason, u.name as by,
      (select a.name from approval ap join app_user a on a.id = ap.approved_by where ap.action = 'folio.transfer' and ap.entity_id = x.transferred_from::text order by ap.at desc limit 1) as approved_by
    from folio_line x join app_user u on u.id = x.created_by left join folio_line v on v.reverses_id = x.transferred_from
    where x.transferred_from is not null and ${range('x.created_at')} order by x.created_at desc`);
  const T = cols('at:datetime what:text amount:money reason:text by:text approvedBy:text');
  const map = (r: { at: string | null; what: unknown; amountPaise: number | null; reason: unknown; by: unknown; approvedBy: unknown; qty?: unknown }) =>
    ({ at: r.at, what: r.qty ? `${String(r.what)} × ${String(r.qty)}` : String(r.what ?? ''), amount: r.amountPaise ?? 0, reason: (r.reason as string | null) ?? '', by: (r.by as string | null) ?? '', approvedBy: (r.approvedBy as string | null) ?? '' });
  return [
    table('discounts', T, s.discounts.map(map)),
    table('reversals', T, s.reversals.filter(r => !String(r.what).startsWith('Moved to room')).map(map)),
    table('moved', T, moved.map(m => ({ at: iso(m.at), what: m.what as string, amount: num(m.amount), reason: (m.reason as string | null) ?? '', by: m.by as string, approvedBy: (m.approved_by as string | null) ?? '' }))),
    table('credit_notes', T, s.creditNotes.map(map)),
    ...(c.plan !== 'rooms' ? [table('restaurant_refunds', T, s.restaurantRefunds.map(map)), table('service_charge_removed', cols('at:datetime what:text reason:text by:text'),
      s.serviceChargeRemoved.map(r => ({ at: r.at, what: String(r.what), reason: String(r.reason ?? ''), by: String(r.by ?? '') }))), table('cancelled_food', T, s.cancelledFood.map(map)), table('dropped_orders', cols('at:datetime what:text by:text'), s.droppedOrders.map(r => ({ at: r.at, what: String(r.what), by: String(r.by ?? '') })))] : []),
    table('cash_short', T, s.cashShortages.map(map)),
  ];
}

// ---- 2. GST sales register and the tax summary ---------------------------------------------------------
const DOCS = sql`document d left join document od on od.id = d.original_id`;
export async function gstRegister(c: Ctx): Promise<ReportTable[]> {
  const docs = await rows(c.tx, sql`select d.number, d.doc_date::text as date, d.doc_type, d.recipient_name, d.recipient_gstin, d.place_of_supply, od.number as against,
      case when coalesce(d.pos_order_id, od.pos_order_id) is not null then 'restaurant' else 'rooms' end as source,
      d.taxable_paise::text t, d.cgst_paise::text c, d.sgst_paise::text s, d.igst_paise::text i, d.non_gst_paise::text n, d.round_off_paise::text r, d.total_paise::text tot
    from ${DOCS} where ${dateIn(c, 'd.doc_date')} order by d.doc_date, d.series, d.doc_type, d.seq`);
  const register = docs.map(d => ({ date: d.date as string, number: d.number as string, type: d.doc_type as string, against: (d.against as string | null) ?? '', source: d.source as string,
    customer: d.recipient_name as string, gstin: (d.recipient_gstin as string | null) ?? '', pos: pos(d.place_of_supply),
    taxable: num(d.t), cgst: num(d.c), sgst: num(d.s), igst: num(d.i), nonGst: num(d.n), roundOff: num(d.r), total: num(d.tot) }));
  const rates = await rows(c.tx, sql`select (l->>'outsideGst')::boolean as outside, (l->>'rateBp')::int as rate, count(distinct d.id)::int as docs,
      sum((l->>'taxablePaise')::bigint)::text t, sum((l->>'cgstPaise')::bigint)::text c, sum((l->>'sgstPaise')::bigint)::text s, sum((l->>'igstPaise')::bigint)::text i
    from ${DOCS} cross join lateral jsonb_array_elements(d.snapshot->'lines') l where ${dateIn(c, 'd.doc_date')} group by 1, 2 order by 1, 2`);
  const summary = rates.map(r => {
    const out = r.outside === true, t = num(r.t), cg = num(r.c), sg = num(r.s), ig = num(r.i);
    return { rate: out ? 'outside_gst' : `${num(r.rate) / 100}%`, docs: num(r.docs), taxable: out ? 0 : t, cgst: cg, sgst: sg, igst: ig, tax: cg + sg + ig, nonGst: out ? t : 0 };
  });
  return [
    table('register', cols('date:date number:text type:enum against:text source:enum customer:text gstin:text pos:text taxable:money cgst:money sgst:money igst:money nonGst:money roundOff:money total:money'), register),
    table('tax_summary', cols('rate:enum docs:int taxable:money cgst:money sgst:money igst:money tax:money nonGst:money'), summary, { totals: { docs: register.length } }),
  ];
}

// ---- 3. GSTR-1 helper ------------------------------------------------------------------------------------
/**
 * The sections an accountant copies into GSTR-1 (B2B, B2CS, CDNR, HSN/SAC summary, documents issued). Not the
 * portal's JSON: the CA checks the layout before anyone files from it (D-71). Registered (regular) hotels only.
 */
export async function gstr1(c: Ctx): Promise<{ tables: ReportTable[]; notes: string[] }> {
  if (c.regime !== 'regular') return { tables: [], notes: ['gstr1_not_registered'] };
  const lines = await rows(c.tx, sql`select d.id, d.number, d.doc_date::text as date, d.doc_type, d.recipient_name, d.recipient_gstin, d.place_of_supply, d.total_paise::text as tot,
      od.number as against, od.doc_date::text as against_date, (l->>'rateBp')::int as rate, l->>'sac' as sac, (l->>'quantity')::int as qty,
      (l->>'taxablePaise')::bigint as t, (l->>'cgstPaise')::bigint as c, (l->>'sgstPaise')::bigint as s, (l->>'igstPaise')::bigint as i
    from ${DOCS} cross join lateral jsonb_array_elements(d.snapshot->'lines') l
    where ${dateIn(c, 'd.doc_date')} and d.doc_type in ('tax_invoice', 'credit_note') and not coalesce((l->>'outsideGst')::boolean, false) order by d.doc_date, d.series, d.seq`);
  const group = <K extends string>(list: typeof lines, key: (l: (typeof lines)[number]) => K) => {
    const m = new Map<K, typeof lines>();
    for (const l of list) { const k = key(l); m.set(k, [...(m.get(k) ?? []), l]); }
    return [...m.entries()];
  };
  const sums = (ls: typeof lines) => ({ taxable: ls.reduce((a, l) => a + num(l.t), 0), cgst: ls.reduce((a, l) => a + num(l.c), 0), sgst: ls.reduce((a, l) => a + num(l.s), 0), igst: ls.reduce((a, l) => a + num(l.i), 0) });
  const abs = (o: ReturnType<typeof sums>) => ({ taxable: Math.abs(o.taxable), cgst: Math.abs(o.cgst), sgst: Math.abs(o.sgst), igst: Math.abs(o.igst) });
  const rateOf = (l: (typeof lines)[number]) => num(l.rate) / 100;

  const b2b = group(lines.filter(l => l.doc_type === 'tax_invoice' && l.recipient_gstin), l => `${l.id as string}|${num(l.rate)}`).map(([, ls]) => {
    const f = ls[0]!;
    return { gstin: f.recipient_gstin as string, name: f.recipient_name as string, number: f.number as string, date: f.date as string, value: num(f.tot), pos: pos(f.place_of_supply),
      reverseCharge: 'N', invoiceType: 'Regular B2B', rate: rateOf(f), ...sums(ls), cess: 0 };
  });
  const b2cs = group(lines.filter(l => !l.recipient_gstin), l => `${l.place_of_supply as string}|${num(l.rate)}`).map(([, ls]) => {
    const f = ls[0]!;
    return { type: 'OE', pos: pos(f.place_of_supply), rate: rateOf(f), ...sums(ls), cess: 0 };
  }).sort((a, b) => a.pos.localeCompare(b.pos) || a.rate - b.rate);
  const cdnr = group(lines.filter(l => l.doc_type === 'credit_note' && l.recipient_gstin), l => `${l.id as string}|${num(l.rate)}`).map(([, ls]) => {
    const f = ls[0]!;
    return { gstin: f.recipient_gstin as string, name: f.recipient_name as string, number: f.number as string, date: f.date as string, noteType: 'C', pos: pos(f.place_of_supply),
      reverseCharge: 'N', supplyType: 'Regular B2B', value: Math.abs(num(f.tot)), against: (f.against as string | null) ?? '', againstDate: (f.against_date as string | null) ?? '', rate: rateOf(f), ...abs(sums(ls)), cess: 0 };
  });
  const hsn = group(lines, l => `${l.sac as string}|${num(l.rate)}`).map(([, ls]) => {
    const f = ls[0]!, s = sums(ls);
    return { sac: f.sac as string, description: SAC_NAMES[f.sac as string] ?? '', uqc: 'NA', qty: ls.reduce((a, l) => a + Math.sign(num(l.t) || 1) * num(l.qty), 0),
      value: s.taxable + s.cgst + s.sgst + s.igst, rate: rateOf(f), ...s, cess: 0 };
  }).sort((a, b) => a.sac.localeCompare(b.sac) || a.rate - b.rate);
  // Documents issued: each series (outlet, rooms, credit notes) and year, first and last number, how many, how many cancelled by a credit note.
  const docs = await rows(c.tx, sql`select d.series, d.doc_type, d.fy, min(d.seq) as lo, max(d.seq) as hi, count(*)::int as n,
      (array_agg(d.number order by d.seq))[1] as first, (array_agg(d.number order by d.seq desc))[1] as last,
      count(*) filter (where exists (select 1 from document x where x.original_id = d.id and not x.partial))::int as cancelled
    from document d where ${dateIn(c, 'd.doc_date')} group by 1, 2, 3 order by 2 desc, 1, 3`);
  const docSummary = docs.map(d => ({ nature: d.doc_type === 'credit_note' ? 'Credit Note' : d.doc_type === 'bill_of_supply' ? 'Bill of Supply' : 'Invoices for outward supply',
    from: d.first as string, to: d.last as string, total: num(d.n), cancelled: num(d.cancelled), net: num(d.n) - num(d.cancelled) }));
  /** An invoice with two GST rates has two rows; its value is counted once. */
  const onceEach = (list: { number: string; value: number }[]) => [...new Map(list.map(r => [r.number, r.value])).values()].reduce((a, v) => a + v, 0);
  const money4 = 'taxable:money cgst:money sgst:money igst:money cess:money';
  return {
    tables: [
      table('b2b', cols(`gstin:text name:text number:text date:date value:money pos:text reverseCharge:text invoiceType:text rate:num1 ${money4}`), b2b,
        { totals: { value: onceEach(b2b), rate: null } }),
      table('b2cs', cols(`type:text pos:text rate:num1 ${money4}`), b2cs, { totals: { rate: null } }),
      table('cdnr', cols(`gstin:text name:text number:text date:date noteType:text pos:text reverseCharge:text supplyType:text value:money against:text againstDate:date rate:num1 ${money4}`), cdnr,
        { totals: { value: onceEach(cdnr), rate: null } }),
      table('hsn', cols(`sac:text description:text uqc:text qty:int value:money rate:num1 ${money4}`), hsn, { totals: { rate: null } }),
      table('docs', cols('nature:text from:text to:text total:int cancelled:int net:int'), docSummary),
    ],
    notes: ['gstr1_check_with_ca'],
  };
}
