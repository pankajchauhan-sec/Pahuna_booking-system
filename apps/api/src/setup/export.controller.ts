/**
 * S10: "Download all my data" (DPDP Act). The owner gets one ZIP of CSV files with the hotel's records: guests with
 * masked ID numbers only (never ID photos, never decrypted passport numbers or Form C details), bookings, stays, folios,
 * invoices, payments, restaurant orders, rooms, the menu, stock, old bills brought in from another program, staff (no
 * passwords or PINs) and the audit log. Once an hour at most, audited,
 * and it works on the offline PC the same way (it only reads this hotel's database).
 */
import { Controller, Get, Inject, Req as R, Res } from '@nestjs/common';
import { audit, withTenant, type Db, type Tx } from '@pahuna/db';
import { sql } from 'drizzle-orm';
import type { FastifyReply } from 'fastify';
import { strToU8, zipSync, type Zippable } from 'fflate';
import { DB, fail, type Req } from '../common.js';
import { AllowWhenReadOnly } from '../auth/access.guard.js';
import { writeCsv } from './sheets.js';

/** File name → table and the columns that never leave (secrets, keys, encrypted data). */
const FILES: { file: string; table: string; drop?: string[]; where?: ReturnType<typeof sql>}[] = [
  { file: 'guests', table: 'guest' },
  { file: 'guest_ids_masked', table: 'id_document', drop: ['number_enc', 'number_bidx', 'key_id'] },
  { file: 'guest_consents', table: 'consent' },
  { file: 'bookings', table: 'booking' },
  { file: 'stays', table: 'stay' },
  { file: 'folios', table: 'folio' },
  { file: 'folio_lines', table: 'folio_line' },
  { file: 'payments_rooms', table: 'folio_line', where: sql`kind in ('payment', 'refund')` },
  { file: 'invoices', table: 'document' },
  { file: 'invoice_lines', table: 'document_line' },
  { file: 'restaurant_orders', table: 'pos_order' },
  { file: 'restaurant_order_items', table: 'pos_line' },
  { file: 'restaurant_kots', table: 'kot' },
  { file: 'payments_restaurant', table: 'pos_payment' },
  { file: 'companies', table: 'company' },
  { file: 'company_ledger', table: 'ledger_entry' },
  { file: 'staff', table: 'app_user', drop: ['password_hash', 'pin_hash', 'invite_token_hash', 'reset_token_hash', 'failed_logins', 'locked_until', 'pin_failed', 'pin_locked_until'] },
  { file: 'room_types', table: 'room_type' },
  { file: 'rooms', table: 'room' },
  { file: 'menu_categories', table: 'menu_category' },
  { file: 'menu_items', table: 'menu_item' },
  { file: 'stock_items', table: 'stock_item' },
  { file: 'stock_moves', table: 'stock_move' },
  { file: 'recipes', table: 'recipe_line' },
  { file: 'old_bills', table: 'old_bill' },
  { file: 'loyalty_points', table: 'loyalty_move' },
  { file: 'offer_answers', table: 'offer_consent' },
  { file: 'offer_campaigns', table: 'campaign' },
  { file: 'offer_sends', table: 'campaign_send' },
  { file: 'audit_log', table: 'audit_event' },
];
const HOURS_BETWEEN = 1;

const cell = (v: unknown) => (v == null ? '' : typeof v === 'object' ? JSON.stringify(v) : String(v));

async function tableCsv(tx: Tx, f: (typeof FILES)[number]): Promise<{ csv: string; rows: number }> {
  const drop = f.drop?.length ? sql.raw(f.drop.map(c => ` - '${c}'`).join('')) : sql``;
  const rows = (await tx.execute(sql`select to_jsonb(t)${drop} as d from ${sql.identifier(f.table)} t where ${f.where ?? sql`true`} order by to_jsonb(t)->>'created_at', length(to_jsonb(t)->>'id'), to_jsonb(t)->>'id'`)).rows as { d: Record<string, unknown> }[];
  const cols: string[] = [];
  for (const r of rows) for (const k of Object.keys(r.d)) if (!cols.includes(k)) cols.push(k);
  return { csv: writeCsv([cols, ...rows.map(r => cols.map(c => cell(r.d[c])))]), rows: rows.length };
}

@Controller('exports')
export class ExportController {
  constructor(@Inject(DB) private readonly db: Db) {}

  @Get('all') @AllowWhenReadOnly()
  async all(@R() req: Req, @Res({ passthrough: true }) reply: FastifyReply) {
    if (req.user!.role !== 'owner' || req.user!.support) return fail(403, 'role_not_allowed', 'Only the owner can download all the hotel’s data.');
    const t = req.tenant!;
    const out = await withTenant(this.db, t.id, async tx => {
      const last = (await tx.execute(sql`select at from audit_event where action = 'data.export_all' and at > now() - make_interval(hours => ${HOURS_BETWEEN}) order by at desc limit 1`)).rows[0] as { at: string } | undefined;
      if (last) return { wait: Math.max(1, Math.ceil((Date.parse(new Date(last.at).toISOString()) + HOURS_BETWEEN * 3_600_000 - Date.now()) / 60_000)) };
      const files: Zippable = {}, counts: Record<string, number> = {};
      for (const f of FILES) { const r = await tableCsv(tx, f); files[`${f.file}.csv`] = strToU8(r.csv); counts[f.file] = r.rows; }
      const now = new Date().toISOString();
      files['README.txt'] = strToU8([
        `${t.name}: all data held by Pahuna, exported ${now} by ${req.user!.name}.`, '',
        'One CSV file per kind of record (UTF-8; open in Excel or LibreOffice). Money is in paise: divide by 100 for rupees.',
        'Guest ID numbers are masked (last 4 characters only). ID photos, full passport numbers and Form C details are not included:',
        'they stay encrypted in Pahuna and are erased on the retention schedule (Admin → Data & privacy).',
        'Staff passwords and PINs are never exported. Times are UTC unless a column says otherwise.', '',
        ...Object.entries(counts).map(([k, n]) => `${k}.csv: ${n} rows`),
      ].join('\r\n'));
      await audit(tx, { actorId: req.user!.id, actorLabel: req.user!.name, action: 'data.export_all', data: { files: Object.keys(counts).length, rows: counts } });
      return { zip: zipSync(files, { level: 6 }) };
    });
    if ('wait' in out) return fail(429, 'too_soon', `The data was downloaded less than an hour ago. Try again in ${out.wait} minutes.`, { minutes: out.wait });
    reply.header('content-type', 'application/zip').header('content-disposition', `attachment; filename="${t.slug}-pahuna-data-${new Date().toISOString().slice(0, 10)}.zip"`);
    return Buffer.from(out.zip);
  }
}
