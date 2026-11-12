/**
 * Invoices by email (S11, D-48): the HTML invoice is queued in the notification outbox (the same one as the owner's
 * day-end summary) and sent by SMTP when there is internet. On an offline PC with no internet it waits, and goes when
 * the connection is back (the hourly job and every new send try again). Every send is in the audit log, and the
 * invoice screen shows queued / sent / failed next to it.
 */
import { audit, type Tx } from '@pahuna/db';
import { invoiceHtml, invoiceSubject, invoiceText, type InvoiceSnapshot } from '@pahuna/domain';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { fail } from '../common.js';

export const EmailInvoiceInput = z.object({
  to: z.string().trim().toLowerCase().max(120).email('Not an email address').optional(),
  lang: z.enum(['en', 'hi']).default('en'),
});

/** The guest's email on file for a room invoice (none for restaurant bills). */
async function guestOf(tx: Tx, documentId: string): Promise<{ id: string; email: string | null } | null> {
  return (await tx.execute(sql`select g.id, g.email from document d join folio f on f.id = coalesce(d.folio_id, (select o.folio_id from document o where o.id = d.original_id))
    join booking b on b.id = f.booking_id join guest g on g.id = b.guest_id where d.id = ${documentId}`)).rows[0] as { id: string; email: string | null } | undefined ?? null;
}

export async function queueInvoiceEmail(tx: Tx, u: { id: string; name: string }, documentId: string, input: z.infer<typeof EmailInvoiceInput>) {
  const d = (await tx.execute(sql`select number, snapshot from document where id = ${documentId}`)).rows[0] as { number: string; snapshot: InvoiceSnapshot } | undefined;
  if (!d) return fail(404, 'not_found', 'No such invoice.');
  const guest = await guestOf(tx, documentId);
  const to = input.to ?? guest?.email;
  if (!to) return fail(422, 'no_email', 'Type the email address to send it to.');
  const text = invoiceText(d.snapshot, input.lang).slice(0, 4000);
  const n = (await tx.execute(sql`insert into notification (property_id, channel, recipient, kind, subject, body, html, document_id, created_by)
    values (current_property_id(), 'email', ${to}, 'invoice', ${invoiceSubject(d.snapshot, input.lang).slice(0, 200)}, ${text}, ${invoiceHtml(d.snapshot, input.lang)}, ${documentId}, ${u.id}) returning id`)).rows[0] as { id: string };
  // A room guest's address is kept for next time (it goes with their other details on retention).
  if (guest && input.to && guest.email !== input.to) await tx.execute(sql`update guest set email = ${input.to} where id = ${guest.id}`);
  await audit(tx, { actorId: u.id, actorLabel: u.name, action: 'document.email', entity: 'document', entityId: documentId, data: { number: d.number, to, lang: input.lang, notification: n.id } });
  return { id: n.id, to };
}

/** What happened to each email of this invoice, newest first. */
export async function emailsOf(tx: Tx, documentId: string) {
  const rows = (await tx.execute(sql`select n.id, n.recipient, n.status, n.error, n.created_at, n.sent_at, u.name as by from notification n left join app_user u on u.id = n.created_by
    where n.document_id = ${documentId} order by n.created_at desc limit 20`)).rows as Record<string, unknown>[];
  const iso = (v: unknown) => (v ? new Date(v as string).toISOString() : null);
  const guest = await guestOf(tx, documentId);
  return { guestEmail: guest?.email ?? null,
    emails: rows.map(r => ({ id: r.id as string, to: r.recipient as string, status: r.status as 'queued' | 'sent' | 'failed' | 'not_set_up', error: (r.error as string | null) ?? null,
      at: iso(r.created_at), sentAt: iso(r.sent_at), by: (r.by as string | null) ?? null })) };
}
