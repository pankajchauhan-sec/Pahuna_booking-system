import { Body, Controller, Get, HttpCode, Inject, Post, Query, Req as R, Res } from '@nestjs/common';
import { audit, withTenant, type Db } from '@pahuna/db';
import { addDays, auditDatesDue, DEFAULT_TALLY_LEDGERS, istDate, kpiRates, normaliseMobile, tallyBalanced, tallyXml, type TallyLedgers, type TallyVoucher } from '@pahuna/domain';
import { sql } from 'drizzle-orm';
import type { FastifyReply } from 'fastify';
import { z } from 'zod';
import { CONFIG, DB, fail, parse, RequiresArea, type Req } from '../common.js';
import type { Config } from '../config.js';
import { AuditJob } from './audit.job.js';
import { channelsReady } from './notify.js';

const Day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const iso = (v: unknown) => (v ? new Date(v as string).toISOString() : null);
type Row = Record<string, unknown>;
/** A Postgres array literal: Drizzle would spread a JS array into separate parameters. */
const pgArray = (a: string[]) => `{${a.map(x => `"${x.replace(/["\\]/g, '\\$&')}"`).join(',')}}`;
const kpiOf = (r: Row) => {
  const k = { businessDate: String(r.business_date).slice(0, 10), roomsTotal: Number(r.rooms_total), roomsOoo: Number(r.rooms_ooo), roomsSold: Number(r.rooms_sold),
    roomRevenue: Number(r.room_revenue), fnbRevenue: Number(r.fnb_revenue), otherRevenue: Number(r.other_revenue), collections: (r.collections ?? {}) as Record<string, number>,
    arrivals: Number(r.arrivals), departures: Number(r.departures), noShows: Number(r.no_shows) };
  return { ...k, ...kpiRates(k) };
};

/** The night audit's status, "close the day now", and the owner's trends (S7). Owners and managers. */
@Controller() @RequiresArea('owner')
export class AuditController {
  constructor(@Inject(DB) private readonly db: Db, @Inject(AuditJob) private readonly job: AuditJob) {}

  @Get('audit')
  status(@R() req: Req) {
    return withTenant(this.db, req.tenant!.id, async tx => {
      const s = (await tx.execute(sql`select coalesce(audit_hour, 4) as h, audited_through::text as t from property_setting where property_id = current_property_id()`)).rows[0] as { h: number; t: string | null } | undefined;
      const notes = (await tx.execute(sql`select channel, recipient, status, error, created_at, sent_at from notification order by created_at desc limit 10`)).rows as Row[];
      return { auditHour: s?.h ?? 4, auditedThrough: s?.t ?? null, due: auditDatesDue(s?.t ?? null, new Date(), s?.h ?? 4),
        notifications: notes.map(n => ({ channel: n.channel, to: n.recipient, status: n.status, error: n.error, at: iso(n.created_at), sentAt: iso(n.sent_at) })) };
    });
  }

  /** Close the days that are due now (instead of waiting for the hourly check). */
  @Post('audit/run') @HttpCode(200)
  async run(@R() req: Req) {
    if (req.cloudCopy) return fail(409, 'runs_on_pc', 'The hotel’s PC runs its night audit.');
    const r = await this.job.runFor(req.tenant!.id, new Date(), req.user!.name);
    return { closed: r.map(x => ({ date: x.date, nightsPosted: x.nightsPosted, noShows: x.noShows, noShowsWithAdvance: x.noShowsWithAdvance })) };
  }

  /** The last N closed days, oldest first (live, or the PC's synced copy for an offline hotel on the cloud). */
  @Get('owner/trends')
  trends(@R() req: Req, @Query('days') days = '30') {
    const n = Math.min(366, Math.max(7, Number(days) || 30));
    return withTenant(this.db, req.tenant!.id, async tx => {
      const rows = req.cloudCopy
        ? ((await tx.execute(sql`select data from replica_row where tbl = 'day_kpi' and (data->>'business_date')::date > current_date - ${n}::int order by data->>'business_date'`)).rows as { data: Row }[]).map(r => r.data)
        : (await tx.execute(sql`select * from day_kpi where business_date > current_date - ${n}::int order by business_date`)).rows as Row[];
      const days = rows.map(kpiOf);
      const sum = (f: (d: (typeof days)[number]) => number) => days.reduce((a, d) => a + f(d), 0);
      const sold = sum(d => d.roomsSold), sellable = sum(d => d.roomsTotal - d.roomsOoo), roomRev = sum(d => d.roomRevenue);
      return { days, totals: { roomRevenue: roomRev, fnbRevenue: sum(d => d.fnbRevenue), otherRevenue: sum(d => d.otherRevenue), roomsSold: sold,
        occupancyPct: sellable ? Math.round((sold / sellable) * 1000) / 10 : 0, adrPaise: sold ? Math.round(roomRev / sold) : 0, revparPaise: sellable ? Math.round(roomRev / sellable) : 0 } };
    });
  }
}

const SummaryInput = z.object({
  auditHour: z.number().int().min(0).max(8),
  enabled: z.boolean(),
  phones: z.array(z.string()).max(5).transform((a, ctx) => a.map(p => { const m = normaliseMobile(p); if (!m) ctx.addIssue({ code: 'custom', message: `${p} is not a mobile number` }); return m ?? ''; })),
  emails: z.array(z.string().trim().toLowerCase().email('Not an email address')).max(5),
  lang: z.enum(['en', 'hi']),
});

/** Admin → Day-end summary: who gets it, in which language, and when the business day ends. */
@Controller('admin/summary') @RequiresArea('admin')
export class SummarySettingsController {
  constructor(@Inject(DB) private readonly db: Db, @Inject(CONFIG) private readonly cfg: Config) {}
  @Get()
  get(@R() req: Req) {
    return withTenant(this.db, req.tenant!.id, async tx => {
      const s = (await tx.execute(sql`select audit_hour, summary_enabled, summary_phones, summary_emails, summary_lang from property_setting where property_id = current_property_id()`)).rows[0] as Row | undefined;
      return { auditHour: s?.audit_hour ?? 4, enabled: s?.summary_enabled ?? true, phones: s?.summary_phones ?? [], emails: s?.summary_emails ?? [], lang: s?.summary_lang ?? 'en', channels: channelsReady(this.cfg) };
    });
  }
  @Post() @HttpCode(200)
  save(@R() req: Req, @Body() body: unknown) {
    const i = parse(SummaryInput, body);
    return withTenant(this.db, req.tenant!.id, async tx => {
      await tx.execute(sql`insert into property_setting (property_id, audit_hour, summary_enabled, summary_phones, summary_emails, summary_lang)
        values (current_property_id(), ${i.auditHour}, ${i.enabled}, ${pgArray(i.phones)}::text[], ${pgArray(i.emails)}::text[], ${i.lang})
        on conflict (property_id) do update set audit_hour = excluded.audit_hour, summary_enabled = excluded.summary_enabled, summary_phones = excluded.summary_phones,
          summary_emails = excluded.summary_emails, summary_lang = excluded.summary_lang, updated_at = now()`);
      await audit(tx, { actorId: req.user!.id, actorLabel: req.user!.name, action: 'setup.summary', entity: 'property', entityId: req.tenant!.id, data: i });
      return { ok: true };
    });
  }
}

/** Ledgers added later (the service charge, S11) default to their usual name, so an older screen can still save. */
const TallyInput = z.object({ company: z.string().trim().max(100), ledgers: z.object(Object.fromEntries(Object.keys(DEFAULT_TALLY_LEDGERS).map(k => {
  const name = z.string().trim().min(1).max(100);
  return [k, k === 'serviceCharge' ? name.default(DEFAULT_TALLY_LEDGERS.serviceCharge) : name];
}))) });

/** Tally Prime: the ledger names (once, with the client's accountant), then an XML of every invoice for any dates. */
@Controller() @RequiresArea('billing')
export class TallyController {
  constructor(@Inject(DB) private readonly db: Db) {}

  @Get('admin/tally')
  mapping(@R() req: Req) {
    return withTenant(this.db, req.tenant!.id, async tx => {
      const s = (await tx.execute(sql`select tally_company, tally_ledgers, (select legal_name from property) as legal from property_setting where property_id = current_property_id()`)).rows[0] as Row | undefined;
      return { company: (s?.tally_company as string) || (s?.legal as string) || '', ledgers: { ...DEFAULT_TALLY_LEDGERS, ...(s?.tally_ledgers as object ?? {}) } };
    });
  }
  @Post('admin/tally') @HttpCode(200)
  saveMapping(@R() req: Req, @Body() body: unknown) {
    if (!['owner', 'manager'].includes(req.user!.role)) return fail(403, 'role_not_allowed', 'Only the owner or a manager sets up Tally.');
    const i = parse(TallyInput, body);
    return withTenant(this.db, req.tenant!.id, async tx => {
      await tx.execute(sql`insert into property_setting (property_id, tally_company, tally_ledgers) values (current_property_id(), ${i.company}, ${JSON.stringify(i.ledgers)}::jsonb)
        on conflict (property_id) do update set tally_company = excluded.tally_company, tally_ledgers = excluded.tally_ledgers, updated_at = now()`);
      return { ok: true };
    });
  }

  @Get('exports/tally')
  async tally(@R() req: Req, @Res({ passthrough: true }) reply: FastifyReply, @Query('from') from?: string, @Query('to') to?: string) {
    if (!['owner', 'manager'].includes(req.user!.role)) return fail(403, 'role_not_allowed', 'Only the owner or a manager exports to Tally.');
    const today = istDate(), r = parse(z.object({ from: Day, to: Day }).refine(x => x.from <= x.to), { from: from ?? addDays(today, -6), to: to ?? today });
    const { company, ledgers, vouchers } = await withTenant(this.db, req.tenant!.id, async tx => {
      const m = (await tx.execute(sql`select tally_company, tally_ledgers, (select legal_name from property) as legal from property_setting where property_id = current_property_id()`)).rows[0] as Row | undefined;
      const ledgers: TallyLedgers = { ...DEFAULT_TALLY_LEDGERS, ...(m?.tally_ledgers as object ?? {}) };
      const docs = (await tx.execute(sql`select d.doc_type, d.number, d.doc_date::text as date, d.recipient_name, d.recipient_gstin, d.snapshot, d.cgst_paise::text c, d.sgst_paise::text s, d.igst_paise::text i,
          d.round_off_paise::text r, d.total_paise::text t, d.non_gst_paise::text n,
          (select c.name from ledger_entry e join company c on c.id = e.company_id where e.document_id = d.id limit 1) as company
        from document d where d.doc_date between ${r.from}::date and ${r.to}::date order by d.doc_date, d.number`)).rows as Row[];
      const vouchers: TallyVoucher[] = docs.map(d => {
        const lines = ((d.snapshot as { lines: { chargeCode: string; taxablePaise: number }[] }).lines);
        const part = (f: (c: string) => boolean) => lines.filter(l => f(l.chargeCode)).reduce((a, l) => a + l.taxablePaise, 0);
        const room = part(c => c.startsWith('ROOM') || c === 'EXTRA_BED'), food = part(c => c.startsWith('FNB')), service = part(c => c === 'SERVICE_CHARGE');
        const other = part(c => !c.startsWith('ROOM') && c !== 'EXTRA_BED' && !c.startsWith('FNB') && c !== 'SERVICE_CHARGE') + Number(d.n);
        const party = (d.company as string | null) ?? (d.recipient_gstin ? d.recipient_name as string : ledgers.cashParty);
        return { kind: d.doc_type === 'credit_note' ? 'credit_note' : 'sales', number: d.number as string, date: d.date as string, party, partyGstin: (d.recipient_gstin as string | null) ?? null,
          room, food, other, service, cgst: Number(d.c), sgst: Number(d.s), igst: Number(d.i), roundOff: Number(d.r), total: Number(d.t),
          narration: `${d.doc_type === 'credit_note' ? 'Credit note' : 'Invoice'} ${d.number as string} · ${d.recipient_name as string}` };
      });
      return { company: (m?.tally_company as string) || (m?.legal as string) || 'Company', ledgers, vouchers };
    });
    const bad = vouchers.filter(v => !tallyBalanced(v));
    if (bad.length) return fail(500, 'unbalanced', `These invoices don't add up and were not exported: ${bad.map(b => b.number).join(', ')}. Call Cynatech.`);
    reply.header('content-type', 'application/xml; charset=utf-8').header('content-disposition', `attachment; filename="tally-${r.from}-to-${r.to}.xml"`);
    return tallyXml(company, vouchers, ledgers);
  }
}
