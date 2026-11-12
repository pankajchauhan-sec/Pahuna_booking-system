/**
 * Reports (S8): owners and managers, cloud and offline alike (the same API runs on the hotel's PC). Each report needs
 * its module (rooms / restaurant); money, GST and staff reports come with every plan. Read-only: works in view-only
 * mode too. Dates are business dates in India (the day turns at the audit hour, D-49); invoices use their own date.
 */
import { Controller, Get, Inject, Param, Query, Req as R } from '@nestjs/common';
import { withTenant, type Db } from '@pahuna/db';
import { auditSummary, daysBetween, hasModule, istDate, MAX_REPORT_DAYS, REPORT_KEYS, reportInfo, safeAuditData, type ReportResult, type ReportTable } from '@pahuna/domain';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { DB, fail, parse, RequiresArea, type Req } from '../common.js';
import { cols, inRange, iso, num, rows, table, type Ctx } from './kit.js';
import { advances, collection, exceptions, gstRegister, gstr1, outstanding } from './money.js';
import { captains, items, kot } from './restaurant.js';
import { bookings, frontDesk, guests, housekeeping, occupancy } from './rooms.js';

const Day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Pick a date');
const Query_ = z.object({
  from: Day.optional(), to: Day.optional(), date: Day.optional(),
  staff: z.string().uuid().optional(), action: z.string().regex(/^[a-z_]{2,30}(\.[a-z_]{2,30})?$/).optional(), outlet: z.string().uuid().optional(),
  page: z.coerce.number().int().min(0).max(10_000).default(0), lang: z.enum(['en', 'hi']).default('en'),
});
export const ACTIVITY_PAGE = 200;

/** 15. Who did what: the audit log by clock date (IST), read-only, one page at a time; details without secrets or full ID numbers. */
async function activity(c: Ctx): Promise<{ tables: ReportTable[]; notes: string[] }> {
  const where = sql`${inRange(c, sql`(a.at at time zone 'Asia/Kolkata')::date`)} ${c.q.staff ? sql`and a.actor_id = ${c.q.staff}` : sql``}
    ${c.q.action ? (c.q.action.includes('.') ? sql`and a.action = ${c.q.action}` : sql`and a.action like ${`${c.q.action}.%`}`) : sql``}`;
  const total = num((await rows(c.tx, sql`select count(*)::int as n from audit_event a where ${where}`))[0]?.n);
  const page = c.q.page ?? 0;
  const list = await rows(c.tx, sql`select a.at, a.actor_label, a.action, a.entity, a.data from audit_event a where ${where} order by a.id desc limit ${ACTIVITY_PAGE} offset ${page * ACTIVITY_PAGE}`);
  return {
    tables: [table('log', cols('at:datetime person:text action:text entity:text details:text'), list.map(a => ({
      at: iso(a.at), person: a.actor_label as string, action: a.action as string, entity: (a.entity as string | null) ?? '', details: auditSummary(safeAuditData(a.data)) })),
    { totals: false, ...(total > (page + 1) * ACTIVITY_PAGE ? { note: 'more_pages' } : {}) })],
    notes: [`total:${total}`, `page:${page}`, `pages:${Math.max(1, Math.ceil(total / ACTIVITY_PAGE))}`],
  };
}

@Controller('reports') @RequiresArea('reports')
export class ReportsController {
  constructor(@Inject(DB) private readonly db: Db) {}

  /** What the filters offer: staff (for the activity log), action groups, outlets. */
  @Get('options')
  options(@R() req: Req) {
    return withTenant(this.db, req.tenant!.id, async tx => ({
      staff: (await rows(tx, sql`select id, name, role, status from app_user order by status = 'removed', name`)).map(u => ({ id: u.id, name: u.name, role: u.role, removed: u.status === 'removed' })),
      actions: (await rows(tx, sql`select distinct split_part(action, '.', 1) as a from audit_event order by 1`)).map(a => a.a as string),
      outlets: hasModule(req.tenant!.plan, 'rest') ? (await rows(tx, sql`select id, name_en, name_hi from outlet where active order by name_en`)).map(o => ({ id: o.id, en: o.name_en, hi: o.name_hi })) : [],
    }));
  }

  @Get(':key')
  async run(@R() req: Req, @Param('key') key: string, @Query() query: Record<string, string>): Promise<ReportResult> {
    const info = reportInfo(key);
    if (!info || !(REPORT_KEYS as readonly string[]).includes(key)) return fail(404, 'not_found', 'No such report.');
    if (info.module && !hasModule(req.tenant!.plan, info.module)) return fail(403, 'module_not_in_plan', 'This report is not part of your plan. Ask Cynatech to add it.');
    const q = parse(Query_, query);
    const today = istDate();
    const from = info.period === 'date' ? (q.date ?? q.from ?? today) : info.period === 'none' ? today : (q.from ?? today);
    const to = info.period === 'range' ? (q.to ?? from) : from;
    if (from > to) return fail(422, 'invalid_input', 'The start date must be before the end date.');
    if (daysBetween(from, to) >= MAX_REPORT_DAYS) return fail(422, 'invalid_input', 'Pick at most a year.');
    return withTenant(this.db, req.tenant!.id, async tx => {
      const p = (await rows(tx, sql`select p.regime, p.state_code, coalesce(s.audit_hour, 4) as h from property p left join property_setting s on s.property_id = p.id`))[0]!;
      const c: Ctx = { tx, from, to, today, auditHour: num(p.h), plan: req.tenant!.plan, regime: p.regime as Ctx['regime'], stateCode: p.state_code as string,
        q: { staff: q.staff, action: q.action, outlet: q.outlet, page: q.page, lang: q.lang } };
      let tables: ReportTable[], notes: string[] = [];
      switch (info.key) {
        case 'collection': tables = await collection(c); break;
        case 'outstanding': tables = await outstanding(c); break;
        case 'advances': tables = await advances(c); break;
        case 'exceptions': tables = await exceptions(c); break;
        case 'gst_register': tables = await gstRegister(c); break;
        case 'gstr1': ({ tables, notes } = await gstr1(c)); break;
        case 'occupancy': tables = await occupancy(c); break;
        case 'frontdesk': tables = await frontDesk(c); break;
        case 'bookings': tables = await bookings(c); break;
        case 'guests': tables = await guests(c); break;
        case 'housekeeping': tables = await housekeeping(c); break;
        case 'items': tables = await items(c); break;
        case 'kot': tables = await kot(c); break;
        case 'captains': tables = await captains(c); break;
        case 'activity': ({ tables, notes } = await activity(c)); break;
      }
      return { key: info.key, from, to, tables, notes };
    });
  }
}
