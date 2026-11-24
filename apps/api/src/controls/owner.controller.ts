/**
 * The owner's alerts and the audit log (S17), owners and managers only, phone first. Read-only, and built from what is
 * already recorded (leak report, shifts, folio and restaurant lines, rooms, Form C, the night audit, the audit log):
 * nothing new is tracked. For a hotel on the offline edition opened on the cloud, both live on the hotel's PC.
 */
import { Controller, Get, Inject, Query, Req as R } from '@nestjs/common';
import { withTenant, type Db, type Tx } from '@pahuna/db';
import { ALERT_RULES, auditChanges, auditOverdue, auditSummary, FORM_C_DUE_HOURS, istDate, pastCheckIn, safeAuditData, zDay, type AlertKey, showQty } from '@pahuna/domain';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { DB, fail, parse, RequiresArea, type Req } from '../common.js';
import { leakSections } from './controls.controller.js';
import { LINE_VALUE } from './leaks-day-end.js';

type Row = Record<string, unknown>;
const iso = (v: unknown) => (v ? new Date(v as string).toISOString() : null);
const BOSSES = ['owner', 'manager'];

export type AlertLink = { kind: 'order' | 'stay' | 'leaks' | 'shift' | 'hk' | 'registers' | 'owner' | 'audit' | 'stock'; id?: string };
export interface AlertItem { id: string; at: string | null; what: string; by: string | null; amountPaise: number | null; count?: number; link: AlertLink | null }
export interface Alert { key: AlertKey; tone: 'danger' | 'warn'; count: number; amountPaise: number | null; items: AlertItem[] }

const item = (r: Row, link: AlertLink | null): AlertItem => ({ id: String(r.id), at: iso(r.at), what: String(r.what ?? ''), by: (r.by as string | null) ?? null,
  amountPaise: r.amount == null ? null : Number(r.amount), link });

/** Today's alerts, most urgent first; only those with something in them. */
export async function ownerAlerts(tx: Tx, now = new Date()): Promise<{ today: string; limitPaise: number; alerts: Alert[] }> {
  const today = istDate(now);
  const q = async (s: ReturnType<typeof sql>) => (await tx.execute(s)).rows as Row[];
  const set = (await q(sql`select audited_through::text as t, coalesce(audit_hour, 4) as h, alert_amount_paise::text as lim from property_setting where property_id = current_property_id()`))[0];
  const limit = Number(set?.lim ?? ALERT_RULES.amountPaise), isToday = (col: string) => sql`(${sql.raw(col)} at time zone 'Asia/Kolkata')::date = ${today}::date`;
  const alerts: Alert[] = [];
  const add = (key: AlertKey, tone: Alert['tone'], items: AlertItem[], sum = true) => {
    if (items.length) alerts.push({ key, tone, count: items.length, amountPaise: sum ? items.reduce((a, i) => a + Math.abs(i.amountPaise ?? 0), 0) : null, items });
  };

  // The night audit hasn't closed a day it should have.
  const overdue = auditOverdue((set?.t as string | null) ?? null, now, Number(set?.h ?? 4));
  add('nightAudit', 'danger', overdue.map(d => ({ id: d, at: null, what: d, by: null, amountPaise: null, link: { kind: 'owner' } })), false);

  // Food in the kitchen for 2 hours or more, and still no bill.
  add('unbilledKots', 'danger', (await q(sql`select o.id, min(k.created_at) as at, concat('Order #', o.ref, case when t.name is not null then concat(' · table ', t.name) else '' end) as what,
      sum(${LINE_VALUE}) as amount, u.name as by
    from pos_order o join pos_line l on l.order_id = o.id and l.kot_id is not null and l.cancelled_at is null join kot k on k.id = l.kot_id
      left join dining_table t on t.id = o.table_id left join app_user u on u.id = o.opened_by
    where o.status = 'open' group by o.id, o.ref, t.name, u.name
    having min(k.created_at) < ${new Date(now.getTime() - ALERT_RULES.kotUnbilledMinutes * 60_000).toISOString()}::timestamptz order by 2`)).map(r => item(r, { kind: 'order', id: String(r.id) })));

  // Cash short at a shift closed today.
  add('cashShort', 'danger', (await q(sql`select x.id, x.closed_at as at, concat('Shift ', to_char(x.opened_at at time zone 'Asia/Kolkata', 'HH24:MI'), '–', to_char(x.closed_at at time zone 'Asia/Kolkata', 'HH24:MI')) as what,
      -x.variance_paise as amount, u.name as by from shift x join app_user u on u.id = x.user_id where x.variance_paise < 0 and ${isToday('x.closed_at')} order by x.closed_at desc`))
    .map(r => item(r, { kind: 'shift' })));

  // Discounts and refunds today at or above the hotel's limit.
  add('bigMoney', 'warn', (await q(sql`select x.id::text as id, x.created_at as at, concat('Discount · ', x.description) as what, -x.amount_paise as amount, u.name as by, 'stay' as lk, x.stay_id as lid
      from folio_line x join app_user u on u.id = x.created_by where x.kind = 'discount' and -x.amount_paise >= ${limit} and ${isToday('x.created_at')}
    union all select x.id::text, x.created_at, concat('Refund · ', x.description), x.amount_paise, u.name, 'stay', x.stay_id
      from folio_line x join app_user u on u.id = x.created_by where x.kind = 'refund' and x.amount_paise >= ${limit} and ${isToday('x.created_at')}
    union all select a.id::text, a.at, concat('Restaurant discount · order #', o.ref), (a.data->>'amountPaise')::bigint, a.actor_label, 'order', o.id
      from audit_event a join pos_order o on o.id::text = a.entity_id where a.action = 'pos.discount' and (a.data->>'amountPaise')::bigint >= ${limit} and ${isToday('a.at')}
    union all select x.id::text, x.created_at, concat('Restaurant refund · order #', o.ref), x.amount_paise, u.name, 'order', o.id
      from pos_refund x join pos_order o on o.id = x.order_id join app_user u on u.id = x.created_by where x.amount_paise >= ${limit} and ${isToday('x.created_at')}
    order by 2 desc`)).map(r => item(r, r.lid ? { kind: r.lk as 'stay' | 'order', id: String(r.lid) } : null)));

  // What the leak report has for today (cash shortages and unbilled KOTs have their own alerts above).
  const leaks = await leakSections(tx, today, today);
  add('leaks', 'warn', Object.entries(leaks).filter(([k, rows]) => rows.length && k !== 'cashShortages' && k !== 'unbilledKots')
    .map(([k, rows]) => ({ id: k, at: rows[0]!.at, what: k, by: null, amountPaise: rows.reduce((a, r) => a + Math.abs(r.amountPaise ?? 0), 0), count: rows.length, link: { kind: 'leaks' } })));

  // Form C still to submit, due within 24 hours (or already late).
  const formC = await q(sql`select f.id, s.checked_in_at + make_interval(hours => ${FORM_C_DUE_HOURS}::int) as at, concat(g.name, coalesce(' · room ' || r.number, '')) as what
    from form_c f join stay s on s.id = f.stay_id join guest g on g.id = f.guest_id left join room r on r.id = s.room_id
    where f.status = 'pending' and s.checked_in_at is not null and s.status <> 'cancelled'
      and s.checked_in_at + make_interval(hours => ${FORM_C_DUE_HOURS}::int) <= ${new Date(now.getTime() + 24 * 3_600_000).toISOString()}::timestamptz order by 2`);
  add('formC', formC.some(f => Date.parse(String(iso(f.at))) < now.getTime()) ? 'danger' : 'warn', formC.map(r => item(r, { kind: 'registers' })), false);

  // Past check-in time, empty rooms still dirty (and who is waiting for them).
  if (pastCheckIn(now)) add('dirtyRooms', 'warn', (await q(sql`select r.id, (select max(e.at) from room_status_event e where e.room_id = r.id and e.action = 'dirty') as at,
      concat('Room ', r.number, coalesce(' · ' || (select g.name from stay s join booking b on b.id = s.booking_id join guest g on g.id = b.guest_id
        where s.room_id = r.id and s.status = 'confirmed' and s.arrival = ${today}::date limit 1), '')) as what
    from room r where r.active and r.hk_status = 'dirty' and r.ooo_reason is null and not exists (select 1 from stay s where s.room_id = r.id and s.status = 'in_house')
    order by length(r.number), r.number`)).map(r => item(r, { kind: 'hk' })), false);

  // Stock at or below its limit (Restaurant → Stock). The "amount" is what is left, in the item's unit, as text.
  add('lowStock', 'warn', (await q(sql`select s.id, null::timestamptz as at, s.name_en as what, null as by,
      coalesce((select sum(m.qty_milli) from stock_move m where m.stock_item_id = s.id), 0) as left_milli, s.low_at_milli, s.unit
    from stock_item s where s.active and s.low_at_milli > 0
      and coalesce((select sum(m.qty_milli) from stock_move m where m.stock_item_id = s.id), 0) <= s.low_at_milli order by lower(s.name_en)`))
    .map(r => ({ ...item({ ...r, amount: null }, { kind: 'stock' }), what: `${String(r.what)} · ${showQty(Number(r.left_milli))} ${String(r.unit)}` })), false);

  return { today, limitPaise: limit, alerts };
}

const LogQuery = z.object({
  from: zDay.optional(), to: zDay.optional(), staff: z.string().uuid().optional(),
  action: z.string().regex(/^[a-z_]{2,30}(\.[a-z_]{2,30})?$/).optional(), q: z.string().trim().max(60).optional(),
  page: z.coerce.number().int().min(0).max(10_000).default(0),
});
export const LOG_PAGE = 50;

@Controller('owner') @RequiresArea('owner')
export class OwnerControlsController {
  constructor(@Inject(DB) private readonly db: Db) {}
  private boss(req: Req) {
    if (!BOSSES.includes(req.user!.role)) fail(403, 'role_not_allowed', 'Only the owner or a manager sees this.');
    if (req.cloudCopy) fail(409, 'runs_on_pc', 'This hotel runs on its own PC. Its alerts and audit log are there.');
  }

  /** Today's alerts for the owner's phone; each opens its detail (the items) and links to the screen to act on. */
  @Get('alerts')
  alerts(@R() req: Req) {
    this.boss(req);
    return withTenant(this.db, req.tenant!.id, tx => ownerAlerts(tx));
  }

  /** The audit log, read-only: who, what, when, and before → after where the entry has it. Newest first, 50 a page. */
  @Get('audit-log')
  auditLog(@R() req: Req, @Query() query: Record<string, string>) {
    this.boss(req);
    const f = parse(LogQuery, query), today = istDate();
    const from = f.from ?? today, to = f.to ?? from;
    if (from > to) return fail(422, 'invalid_input', 'The start date must be before the end date.');
    return withTenant(this.db, req.tenant!.id, async tx => {
      const where = sql`(a.at at time zone 'Asia/Kolkata')::date between ${from}::date and ${to}::date
        ${f.staff ? sql`and a.actor_id = ${f.staff}` : sql``}
        ${f.action ? (f.action.includes('.') ? sql`and a.action = ${f.action}` : sql`and a.action like ${`${f.action}.%`}`) : sql``}
        ${f.q ? sql`and (a.actor_label ilike ${`%${f.q}%`} or a.action ilike ${`%${f.q}%`} or a.data::text ilike ${`%${f.q}%`})` : sql``}`;
      const total = Number(((await tx.execute(sql`select count(*)::int as n from audit_event a where ${where}`)).rows[0] as { n: number }).n);
      const list = (await tx.execute(sql`select a.id, a.at, a.actor_label, a.action, a.entity, a.entity_id, a.data from audit_event a where ${where}
        order by a.id desc limit ${LOG_PAGE} offset ${f.page * LOG_PAGE}`)).rows as Row[];
      const staff = (await tx.execute(sql`select id, name, role from app_user order by status = 'removed', name`)).rows as Row[];
      const actions = (await tx.execute(sql`select distinct split_part(action, '.', 1) as a from audit_event order by 1`)).rows as { a: string }[];
      return {
        from, to, page: f.page, pages: Math.max(1, Math.ceil(total / LOG_PAGE)), total,
        entries: list.map(a => {
          const data = safeAuditData(a.data);
          return { id: String(a.id), at: iso(a.at), who: a.actor_label as string, action: a.action as string, entity: (a.entity as string | null) ?? null,
            summary: auditSummary(data), changes: auditChanges(data), data };
        }),
        staff: staff.map(s => ({ id: s.id as string, name: s.name as string, role: s.role as string })), actions: actions.map(x => x.a),
      };
    });
  }
}
