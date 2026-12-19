/** Invoice numbering inside the caller's tenant transaction (see doc_series in migration 0006). */
import { sql } from 'drizzle-orm';
import type { Tx } from './client.js';

/**
 * The next serial number of a document series for a financial year: 1, 2, 3… with no gaps.
 * The series row stays locked until the caller's transaction ends, so concurrent checkouts queue here, and a
 * checkout that fails (rolls back) gives its number back.
 */
export async function nextDocSeq(tx: Tx, docType: 'tax_invoice' | 'bill_of_supply' | 'credit_note', fy: string, series = 'rooms'): Promise<number> {
  const r = await tx.execute(sql`insert into doc_series (property_id, series, doc_type, fy, next_number) values (current_property_id(), ${series}, ${docType}, ${fy}, 2)
    on conflict (property_id, series, doc_type, fy) do update set next_number = doc_series.next_number + 1 returning next_number - 1 as n`);
  return Number((r.rows[0] as { n: number }).n);
}

/** The next booking number for this property (1001, 1002, …), inside the caller's transaction. */
export async function nextCounter(tx: Tx, name: 'booking' | 'online' | `order:${string}` | `kot:${string}`, start = 1001): Promise<number> {
  const r = await tx.execute(sql`insert into property_counter (property_id, name, next_value) values (current_property_id(), ${name}, ${start + 1})
    on conflict (property_id, name) do update set next_value = property_counter.next_value + 1 returning next_value - 1 as n`);
  return Number((r.rows[0] as { n: number }).n);
}
