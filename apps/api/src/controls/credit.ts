/**
 * Credit notes (S6) from their own series: one for the whole invoice (it cancels it), or, for a refund of some items of
 * a restaurant bill (S11, D-66), a partial one. An issued invoice is never edited.
 */
import { nextDocSeq, type Tx } from '@pahuna/db';
import { financialYear, formatInvoiceNo, istDate, rupeesInWords, type InvoiceLine, type InvoiceSnapshot, type TaxResult } from '@pahuna/domain';
import { sql } from 'drizzle-orm';
import { reversePoints } from '../loyalty/loyalty.js';

export interface DocRow {
  id: string; doc_type: string; series: string; number: string; snapshot: InvoiceSnapshot; pos_order_id: string | null; recipient_name: string; recipient_gstin: string | null;
  place_of_supply: string; t: string; c: string; s: string; i: string; n: string; r: string; tot: string;
}
export const DOC_ROW = sql`select id, doc_type, series, number, doc_date::text as date, snapshot, pos_order_id, recipient_name, recipient_gstin, place_of_supply,
  taxable_paise::text t, cgst_paise::text c, sgst_paise::text s, igst_paise::text i, non_gst_paise::text n, round_off_paise::text r, total_paise::text tot from document`;

const neg = (n: number) => (n === 0 ? 0 : -n);

/**
 * Issues the credit note. Without `part` it mirrors the whole invoice. With `part` (positive amounts: the lines and
 * totals being given back) it is partial, and several may stand against one invoice.
 */
export async function issueCreditNote(tx: Tx, d: DocRow, reason: string, issuedBy: string, userId: string,
  part?: { lines: InvoiceLine[]; totals: TaxResult['totals'] }): Promise<{ id: string; number: string; totalPaise: number }> {
  const today = istDate(), fy = financialYear(today), series = `cn:${d.series}`, seq = await nextDocSeq(tx, 'credit_note', fy, series);
  const prefix = `C${d.number.split('/')[0]}`.slice(0, 5), number = formatInvoiceNo(prefix, today, seq);
  const o = d.snapshot;
  const lines = part?.lines ?? o.lines, totals = part?.totals ?? o.totals;
  const snapshot: InvoiceSnapshot = {
    ...o, docType: 'credit_note', number, date: today, payments: [], issuedBy,
    lines: lines.map(l => ({ ...l, taxablePaise: neg(l.taxablePaise), cgstPaise: neg(l.cgstPaise), sgstPaise: neg(l.sgstPaise), igstPaise: neg(l.igstPaise) })),
    totals: Object.fromEntries(Object.entries(totals).map(([k, v]) => [k, neg(v)])) as InvoiceSnapshot['totals'],
    notes: [`${part ? 'Credit note (refund of some items)' : 'Credit note'} against invoice ${o.number} dated ${o.date.split('-').reverse().join('/')}. Reason: ${reason}`],
    amountInWords: rupeesInWords(neg(totals.grandTotalPaise)), against: { number: o.number, date: o.date, reason },
  };
  const t = part ? { t: totals.taxablePaise, c: totals.cgstPaise, s: totals.sgstPaise, i: totals.igstPaise, n: totals.nonGstPaise, r: totals.roundOffPaise, tot: totals.grandTotalPaise }
    : { t: Number(d.t), c: Number(d.c), s: Number(d.s), i: Number(d.i), n: Number(d.n), r: Number(d.r), tot: Number(d.tot) };
  const cn = (await tx.execute(sql`insert into document (property_id, series, doc_type, fy, seq, number, doc_date, original_id, partial, recipient_name, recipient_gstin, place_of_supply,
      taxable_paise, cgst_paise, sgst_paise, igst_paise, non_gst_paise, round_off_paise, total_paise, snapshot, created_by)
    values (current_property_id(), ${series}, 'credit_note', ${fy}, ${seq}, ${number}, ${today}, ${d.id}, ${!!part}, ${d.recipient_name}, ${d.recipient_gstin}, ${d.place_of_supply},
      ${neg(t.t)}, ${neg(t.c)}, ${neg(t.s)}, ${neg(t.i)}, ${neg(t.n)}, ${neg(t.r)}, ${neg(t.tot)}, ${JSON.stringify(snapshot)}::jsonb, ${userId}) returning id`)).rows[0] as { id: string };
  // D-121: the points that bill earned go back with it, in proportion.
  await reversePoints(tx, { originalId: d.id, creditNoteId: cn.id, creditPaise: t.tot, billPaise: Number(d.tot), userId, number });
  return { id: cn.id, number, totalPaise: t.tot };
}
