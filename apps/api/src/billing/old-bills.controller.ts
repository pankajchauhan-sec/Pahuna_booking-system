/**
 * Billing → Old bills (D-100): the bill register brought in from the program the hotel used before Pahuna. Look one up
 * by number, name or mobile, for any dates. A record only: never changed, and not part of Pahuna's GST reports.
 */
import { Controller, Get, Inject, Query, Req as R } from '@nestjs/common';
import { withTenant, type Db } from '@pahuna/db';
import { addDays, istDate, zDay } from '@pahuna/domain';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { AllowWhenReadOnly } from '../auth/access.guard.js';
import { DB, parse, RequiresArea, type Req } from '../common.js';

const Q = z.object({ from: zDay, to: zDay, q: z.string().trim().max(60).default('') });

@Controller('old-bills') @RequiresArea('billing')
export class OldBillsController {
  constructor(@Inject(DB) private readonly db: Db) {}

  @Get() @AllowWhenReadOnly()
  list(@R() req: Req, @Query('from') from?: string, @Query('to') to?: string, @Query('q') q?: string) {
    const today = istDate();
    const f = parse(Q, { from: from ?? addDays(today, -365 * 3), to: to ?? today, q: q ?? '' });
    const like = `%${f.q.replace(/[\\%_]/g, m => `\\${m}`)}%`;
    return withTenant(this.db, req.tenant!.id, async tx => {
      const where = sql`bill_date between ${f.from}::date and ${f.to}::date ${f.q ? sql`and (bill_no ilike ${like} or customer ilike ${like} or phone like ${like} or gstin ilike ${like})` : sql``}`;
      const rows = (await tx.execute(sql`select id, bill_no as number, bill_date::text as date, area, customer, phone, gstin, taxable_paise::float8 as "taxablePaise",
          tax_paise::float8 as "taxPaise", total_paise::float8 as "totalPaise", paid_by as "paidBy", note from old_bill where ${where} order by bill_date desc, bill_no desc limit 500`)).rows;
      const t = (await tx.execute(sql`select count(*)::int as n, coalesce(sum(total_paise), 0)::float8 as total, min(bill_date)::text as first, max(bill_date)::text as last from old_bill where ${where}`)).rows[0] as
        { n: number; total: number; first: string | null; last: string | null };
      const all = (await tx.execute(sql`select count(*)::int as n from old_bill`)).rows[0] as { n: number };
      return { from: f.from, to: f.to, q: f.q, rows, count: t.n, totalPaise: t.total, first: t.first, last: t.last, everImported: all.n };
    });
  }
}
