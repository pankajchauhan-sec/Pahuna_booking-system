import { Body, Controller, Get, HttpCode, Inject, Param, ParseUUIDPipe, Post, Query, Req as R } from '@nestjs/common';
import { audit, withTenant, type Db } from '@pahuna/db';
import { istDate, addDays } from '@pahuna/domain';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { AllowWhenReadOnly, AllowForSupport } from '../auth/access.guard.js';
import { CONFIG, DB, fail, parse, RequiresArea, type Req } from '../common.js';
import type { Config } from '../config.js';
import { sendQueued } from '../audit/notify.js';
import { EmailInvoiceInput, emailsOf, queueInvoiceEmail } from './mail.js';

const Day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

/** Billing → invoices: the list for a date range, one invoice as issued, and a log of every print. */
@Controller('documents') @RequiresArea('billing')
export class DocumentsController {
  constructor(@Inject(DB) private readonly db: Db, @Inject(CONFIG) private readonly cfg: Config) {}

  /** Email the invoice (D-48): queued in the outbox, sent now if the internet is there, else when it is back. */
  @Post(':id/email') @HttpCode(202)
  async email(@R() req: Req, @Param('id', new ParseUUIDPipe()) id: string, @Body() body: unknown) {
    const input = parse(EmailInvoiceInput, body ?? {});
    const r = await withTenant(this.db, req.tenant!.id, tx => queueInvoiceEmail(tx, req.user!, id, input));
    kickMail(this.db, req.tenant!.id, this.cfg);
    return r;
  }

  @Get(':id/emails')
  emails(@R() req: Req, @Param('id', new ParseUUIDPipe()) id: string) {
    return withTenant(this.db, req.tenant!.id, tx => emailsOf(tx, id));
  }

  @Get()
  list(@R() req: Req, @Query('from') from?: string, @Query('to') to?: string) {
    const today = istDate();
    const range = parse(z.object({ from: Day, to: Day }).refine(r => r.from <= r.to, 'The start date must be before the end date'),
      { from: from ?? addDays(today, -6), to: to ?? today });
    return withTenant(this.db, req.tenant!.id, async tx => {
      const rows = (await tx.execute(sql`select d.id, d.doc_type, d.number, d.doc_date::text as doc_date, d.recipient_name, d.recipient_gstin, d.total_paise::text as total,
          d.cgst_paise::text as cgst, d.sgst_paise::text as sgst, d.igst_paise::text as igst, d.snapshot->'stay'->>'room' as room, d.created_at, u.name as issued_by
        from document d join app_user u on u.id = d.created_by
        where d.doc_date between ${range.from} and ${range.to} order by d.doc_date desc, d.seq desc limit 1000`)).rows as Record<string, string | null>[];
      return {
        from: range.from, to: range.to,
        documents: rows.map(r => ({ id: r.id, docType: r.doc_type, number: r.number, date: r.doc_date, recipient: r.recipient_name, gstin: r.recipient_gstin,
          room: r.room, totalPaise: Number(r.total), taxPaise: Number(r.cgst) + Number(r.sgst) + Number(r.igst), issuedBy: r.issued_by,
          createdAt: new Date(r.created_at as string).toISOString() })),
      };
    });
  }

  /** The invoice exactly as issued (its frozen snapshot). */
  @Get(':id')
  async one(@R() req: Req, @Param('id', new ParseUUIDPipe()) id: string) {
    const r = await withTenant(this.db, req.tenant!.id, async tx => (await tx.execute(sql`select id, snapshot from document where id = ${id}`)).rows[0] as { id: string; snapshot: unknown } | undefined);
    if (!r) return fail(404, 'not_found', 'No such invoice.');
    return { id: r.id, ...(r.snapshot as object) };
  }

  /** Every print and reprint goes into the audit log (design: reprints are a common leak). Allowed when view-only. */
  @Post(':id/printed') @HttpCode(204) @AllowWhenReadOnly() @AllowForSupport()
  async printed(@R() req: Req, @Param('id', new ParseUUIDPipe()) id: string, @Body() body: unknown) {
    const { format } = parse(z.object({ format: z.enum(['a4', 'r80']) }), body ?? {});
    await withTenant(this.db, req.tenant!.id, async tx => {
      const d = (await tx.execute(sql`select number from document where id = ${id}`)).rows[0] as { number: string } | undefined;
      if (!d) return fail(404, 'not_found', 'No such invoice.');
      await audit(tx, { actorId: req.user!.id, actorLabel: req.user!.name, action: 'document.print', entity: 'document', entityId: id, data: { number: d.number, format } });
    });
  }
}

/** Try the outbox now, without making the person wait for the mail server. */
export function kickMail(db: Db, propertyId: string, cfg: Config) {
  setTimeout(() => void sendQueued(db, propertyId, cfg).catch(e => console.error('Email:', (e as Error).message)), 0).unref?.();
}
