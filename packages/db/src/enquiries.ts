/**
 * Purchase enquiries from pahuna.cynatech.in, for Cynatech's sales follow-up (owner connection on the cloud server; the
 * Pahuna Admin dashboard will call these, until then `pnpm --filter @pahuna/db enquiries`).
 */
import pg from 'pg';

export type EnquiryStatus = 'new' | 'called' | 'demo' | 'won' | 'lost';
export interface Enquiry {
  id: number; at: Date; name: string; phone: string; email: string | null; hotel: string; city: string; rooms: number | null;
  wants: string; edition: string; message: string | null; lang: string; status: EnquiryStatus; note: string | null; handledBy: string | null;
}

async function withClient<T>(ownerUrl: string, f: (c: pg.Client) => Promise<T>): Promise<T> {
  const c = new pg.Client({ connectionString: ownerUrl });
  await c.connect();
  try { return await f(c); } finally { await c.end(); }
}

export const listEnquiries = (ownerUrl: string, o: { all?: boolean; limit?: number } = {}) => withClient(ownerUrl, async c =>
  (await c.query<Enquiry>(`SELECT id::int, at, name, phone, email, hotel, city, rooms, wants, edition, message, lang, status, note, handled_by AS "handledBy"
    FROM enquiry WHERE $1 OR status = 'new' ORDER BY at DESC, id DESC LIMIT $2`, [o.all ?? false, o.limit ?? 100])).rows);

export const markEnquiry = (ownerUrl: string, id: number, status: EnquiryStatus, by: string, note?: string) => withClient(ownerUrl, async c =>
  (await c.query('UPDATE enquiry SET status = $2, handled_by = $3, handled_at = now(), note = coalesce($4, note) WHERE id = $1', [id, status, by, note ?? null])).rowCount === 1);

/** DPDP: enquiries that didn't become clients are deleted 12 months after the last contact. */
export const purgeEnquiries = (ownerUrl: string) => withClient(ownerUrl, async c =>
  (await c.query<{ n: number }>('SELECT purge_enquiries() AS n')).rows[0]!.n);
