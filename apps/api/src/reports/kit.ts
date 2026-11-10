/** What every report builder shares: its inputs, a query helper, business-day SQL and table building. */
import type { Tx } from '@pahuna/db';
import { totalsOf, type Cell, type ColType, type LocalDate, type Plan, type ReportCol, type ReportRow, type ReportTable } from '@pahuna/domain';
import { sql, type SQL } from 'drizzle-orm';

export type Row = Record<string, unknown>;
export interface Ctx {
  tx: Tx;
  from: LocalDate; to: LocalDate;
  /** The property's audit hour: the business day of a moment is its IST date, earlier by this many hours (D-49). */
  auditHour: number;
  today: LocalDate;
  plan: Plan;
  regime: 'regular' | 'composition' | 'unregistered';
  stateCode: string;
  q: { staff?: string; action?: string; outlet?: string; page?: number; lang?: 'en' | 'hi' };
}
export const rows = async (tx: Tx, q: SQL) => (await tx.execute(q)).rows as Row[];
export const num = (v: unknown) => (v === null || v === undefined ? 0 : Number(v));
export const iso = (v: unknown) => (v ? new Date(v as string).toISOString() : null);
export const day = (v: unknown) => (v ? String(v).slice(0, 10) : null);

/** The business date of a timestamp column (e.g. a 1 am restaurant payment belongs to the day before). */
export const bizDay = (c: Ctx, col: string) => sql`((${sql.raw(col)} at time zone 'Asia/Kolkata') - make_interval(hours => ${c.auditHour}::int))::date`;
export const inRange = (c: Ctx, expr: SQL) => sql`${expr} between ${c.from}::date and ${c.to}::date`;
export const dateIn = (c: Ctx, col: string) => sql`${sql.raw(col)} between ${c.from}::date and ${c.to}::date`;

/** Rows a detail table sends at most; its totals still cover every row. */
export const DETAIL_LIMIT = 2000;

/** `cols`: "key:type" pairs, e.g. 'mode:enum', 'amount:money'. */
export function cols(spec: string): ReportCol[] {
  return spec.trim().split(/\s+/).map(s => { const [key, type] = s.split(':') as [string, ColType]; return { key, type }; });
}
export function table(id: string, columns: ReportCol[], data: ReportRow[], o: { totals?: ReportRow | false; limit?: number; note?: string } = {}): ReportTable {
  const totals = o.totals === false ? null : totalsOf(columns, data, o.totals || {});
  const limit = o.limit ?? Infinity;
  return { id, columns, rows: data.length > limit ? data.slice(0, limit) : data, totals, ...(data.length > limit ? { truncated: true } : {}), ...(o.note ? { note: o.note } : {}) };
}
export const cell = (v: unknown): Cell => (v === undefined ? null : typeof v === 'bigint' ? Number(v) : (v as Cell));
