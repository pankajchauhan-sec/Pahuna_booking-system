/**
 * Reports (S8): the catalogue (which report needs which module), the shape every report comes back in, the date
 * presets and the CSV that opens cleanly in Excel. Pure: the API runs the SQL, the screen and the CSV only format.
 *
 * Every report is a list of tables. A table names its columns and their kind; money is always paise. The totals row is
 * worked out by the server from the same rows the table shows, so a printed total can never disagree with its lines.
 */
import type { Module } from './access.js';
import type { LocalDate } from './gst.js';
import { addDays } from './stay.js';

export type ReportSection = 'money' | 'gst' | 'rooms' | 'restaurant' | 'people';
/** range: from–to; date: one day (front desk lists); none: as things stand now. */
export type ReportPeriod = 'range' | 'date' | 'none';
export const REPORT_KEYS = ['collection', 'gst_register', 'gstr1', 'outstanding', 'advances', 'exceptions', 'occupancy', 'frontdesk', 'bookings', 'guests', 'housekeeping',
  'items', 'kot', 'captains', 'activity'] as const;
export type ReportKey = (typeof REPORT_KEYS)[number];
export interface ReportInfo { key: ReportKey; section: ReportSection; module?: Module; period: ReportPeriod; filters?: ('staff' | 'action' | 'outlet')[] }

/** In the order the list shows them. Money, GST and staff reports come with every plan. */
export const REPORTS: ReportInfo[] = [
  { key: 'collection', section: 'money', period: 'range' },
  { key: 'outstanding', section: 'money', period: 'none' },
  { key: 'advances', section: 'money', module: 'rooms', period: 'none' },
  { key: 'exceptions', section: 'money', period: 'range' },
  { key: 'gst_register', section: 'gst', period: 'range' },
  { key: 'gstr1', section: 'gst', period: 'range' },
  { key: 'occupancy', section: 'rooms', module: 'rooms', period: 'range' },
  { key: 'frontdesk', section: 'rooms', module: 'rooms', period: 'date' },
  { key: 'bookings', section: 'rooms', module: 'rooms', period: 'range' },
  { key: 'guests', section: 'rooms', module: 'rooms', period: 'range' },
  { key: 'housekeeping', section: 'rooms', module: 'rooms', period: 'range' },
  { key: 'items', section: 'restaurant', module: 'rest', period: 'range', filters: ['outlet'] },
  { key: 'kot', section: 'restaurant', module: 'rest', period: 'range' },
  { key: 'captains', section: 'restaurant', module: 'rest', period: 'range' },
  { key: 'activity', section: 'people', period: 'range', filters: ['staff', 'action'] },
];
export const REPORT_SECTIONS: ReportSection[] = ['money', 'gst', 'rooms', 'restaurant', 'people'];
export const reportInfo = (key: string) => REPORTS.find(r => r.key === key);

// ---- the shape of a report -------------------------------------------------------------------------
/**
 * text: as is · enum: a code the screen translates (cash, walk_in…) · money: paise · int: a count · num1: one decimal ·
 * pct: a percentage with one decimal · date: YYYY-MM-DD · datetime: ISO instant (shown in IST) · mins: minutes.
 */
export type ColType = 'text' | 'enum' | 'money' | 'int' | 'num1' | 'pct' | 'date' | 'datetime' | 'mins';
export interface ReportCol { key: string; type: ColType }
export type Cell = string | number | null;
export type ReportRow = Record<string, Cell>;
export interface ReportTable {
  id: string;
  columns: ReportCol[];
  rows: ReportRow[];
  /** The totals row (null when a total would mean nothing). */
  totals: ReportRow | null;
  /** More rows exist than were sent (the totals still cover all of them). */
  truncated?: boolean;
  /** A code the screen explains under the table (e.g. 'credit_not_cash'). */
  note?: string;
}
export interface ReportResult { key: ReportKey; from: LocalDate; to: LocalDate; tables: ReportTable[]; notes: string[] }

const SUMMED: ColType[] = ['money', 'int'];
/** Totals of the money and count columns; `label` goes in the first text column. Extra values (rates, averages) override. */
export function totalsOf(columns: ReportCol[], rows: ReportRow[], extra: ReportRow = {}, label: Cell = 'total'): ReportRow {
  const t: ReportRow = {};
  const first = columns.find(c => c.type === 'text' || c.type === 'enum' || c.type === 'date' || c.type === 'datetime');
  if (first) t[first.key] = label;
  for (const c of columns) if (SUMMED.includes(c.type)) t[c.key] = rows.reduce((a, r) => a + (Number(r[c.key]) || 0), 0);
  return { ...t, ...extra };
}
/** Share as a percentage with one decimal; 0 when there is nothing to divide by. */
export const pct = (part: number, whole: number) => (whole ? Math.round((part / whole) * 1000) / 10 : 0);
export const per = (amount: number, count: number) => (count ? Math.round(amount / count) : 0);

// ---- dates -----------------------------------------------------------------------------------------
export type RangePreset = 'today' | 'yesterday' | 'this_month' | 'last_month' | 'this_fy' | 'last_fy';
export const RANGE_PRESETS: RangePreset[] = ['today', 'yesterday', 'this_month', 'last_month', 'this_fy'];
/** 1 April of the financial year a date falls in. */
export const fyStart = (d: LocalDate): LocalDate => { const y = Number(d.slice(0, 4)), m = Number(d.slice(5, 7)); return `${m >= 4 ? y : y - 1}-04-01`; };
const monthStart = (d: LocalDate) => `${d.slice(0, 7)}-01`;
export function presetRange(p: RangePreset, today: LocalDate): { from: LocalDate; to: LocalDate } {
  switch (p) {
    case 'today': return { from: today, to: today };
    case 'yesterday': { const y = addDays(today, -1); return { from: y, to: y }; }
    case 'this_month': return { from: monthStart(today), to: today };
    case 'last_month': { const end = addDays(monthStart(today), -1); return { from: monthStart(end), to: end }; }
    case 'this_fy': return { from: fyStart(today), to: today };
    case 'last_fy': { const s = fyStart(today); return { from: fyStart(addDays(s, -1)), to: addDays(s, -1) }; }
  }
}
/** The preset a range matches, if any (so the picker can show it as chosen). */
export const presetOf = (r: { from: LocalDate; to: LocalDate }, today: LocalDate) =>
  RANGE_PRESETS.find(p => { const x = presetRange(p, today); return x.from === r.from && x.to === r.to; }) ?? null;
/** The longest range one report covers (a financial year, with a leap day to spare). */
export const MAX_REPORT_DAYS = 366;

// ---- CSV ---------------------------------------------------------------------------------------------
/** "2026-11-08T14:05:00Z" → "2026-11-08 19:35" (India). */
export const istStamp = (iso: string) => new Date(Date.parse(iso) + 330 * 60_000).toISOString().slice(0, 16).replace('T', ' ');
/** A cell as Excel should read it: numbers plain (rupees with 2 decimals, no ₹, no commas), text guarded against formulas. */
export function csvCell(type: ColType, v: Cell, enumLabel: (code: string) => string = c => c): string {
  if (v === null || v === undefined || v === '') return '';
  let s: string;
  switch (type) {
    case 'money': s = typeof v === 'number' ? (v / 100).toFixed(2) : String(v); break;
    case 'int': case 'mins': s = typeof v === 'number' ? String(Math.round(v)) : String(v); break;
    case 'num1': case 'pct': s = typeof v === 'number' ? v.toFixed(1) : String(v); break;
    case 'datetime': s = istStamp(String(v)); break;
    case 'enum': s = enumLabel(String(v)); break;
    default: s = String(v);
  }
  const numeric = typeof v === 'number' && type !== 'text' && type !== 'enum';
  const safe = !numeric && /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
  return /[",\r\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}
/**
 * One table as CSV for Excel: UTF-8 with a byte-order mark (so ₹ and Hindi survive), CRLF lines, a header row, then
 * the rows and the totals row. `title` lines go first (hotel, report, dates), separated by an empty line.
 */
export function reportCsv(t: Pick<ReportTable, 'columns' | 'rows' | 'totals'>, header: (key: string) => string, enumLabel?: (code: string) => string, title: string[] = []): string {
  const line = (cells: string[]) => cells.join(',');
  const out = [...title.map(x => csvCell('text', x)), ...(title.length ? [''] : []), line(t.columns.map(c => csvCell('text', header(c.key))))];
  for (const r of t.rows) out.push(line(t.columns.map(c => csvCell(c.type, r[c.key] ?? null, enumLabel))));
  if (t.totals) out.push(line(t.columns.map(c => csvCell(c.type, t.totals![c.key] ?? null, enumLabel))));
  return `﻿${out.join('\r\n')}\r\n`;
}

// ---- GST helpers -----------------------------------------------------------------------------------
/** What each SAC is, for the HSN / SAC summary. */
export const SAC_NAMES: Record<string, string> = {
  '996311': 'Room or unit accommodation services',
  '996331': 'Restaurant services (food and beverages)',
  '996332': 'Restaurant services in specified premises',
  '999712': 'Laundry services',
};
/**
 * City-ledger ageing: apply every credit (payment, TDS, credit note) to the oldest invoices first, then put what is
 * still owed in age buckets by invoice date. An account in credit shows the credit as a negative "not yet due".
 */
export interface LedgerItem { date: LocalDate; amountPaise: number }
export const AGE_BUCKETS = ['d0_30', 'd31_60', 'd61_90', 'd90_plus'] as const;
export function ageLedger(items: LedgerItem[], asOf: LocalDate): Record<(typeof AGE_BUCKETS)[number], number> & { credit: number; owed: number } {
  const open = items.filter(i => i.amountPaise > 0).sort((a, b) => a.date.localeCompare(b.date)).map(i => ({ ...i, left: i.amountPaise }));
  let credit = -items.filter(i => i.amountPaise < 0).reduce((a, i) => a + i.amountPaise, 0);
  for (const o of open) { const used = Math.min(o.left, credit); o.left -= used; credit -= used; }
  const out = { d0_30: 0, d31_60: 0, d61_90: 0, d90_plus: 0, credit: credit ? -credit : 0, owed: 0 };
  for (const o of open) {
    if (!o.left) continue;
    const age = Math.round((Date.parse(asOf) - Date.parse(o.date)) / 86_400_000);
    out[age <= 30 ? 'd0_30' : age <= 60 ? 'd31_60' : age <= 90 ? 'd61_90' : 'd90_plus'] += o.left;
  }
  out.owed = out.d0_30 + out.d31_60 + out.d61_90 + out.d90_plus + out.credit;
  return out;
}

/** What the staff-activity report may show of an audit entry: never a secret, never a full ID number. */
const SECRET_KEY = /pass|pin|token|secret|otp|hash|key|enc|passport|visa|number_full/i;
export function safeAuditData(data: unknown, depth = 0): unknown {
  if (data === null || data === undefined) return null;
  if (typeof data === 'string') return data.replace(/\b\d{4}\s?\d{4}\s?(\d{4})\b/g, 'XXXX XXXX $1').slice(0, 160);
  if (typeof data !== 'object') return data;
  if (depth > 2) return '…';
  if (Array.isArray(data)) return data.slice(0, 10).map(x => safeAuditData(x, depth + 1));
  return Object.fromEntries(Object.entries(data as Record<string, unknown>).filter(([k]) => !SECRET_KEY.test(k)).map(([k, v]) => [k, safeAuditData(v, depth + 1)]));
}
/** One line from the (already safe) details: "room 105 · ₹4,000 · Repeat guest". */
export function auditSummary(data: unknown): string {
  if (!data || typeof data !== 'object') return '';
  const parts: string[] = [];
  for (const [k, v] of Object.entries(data as Record<string, unknown>)) {
    if (v === null || v === undefined || v === '' || typeof v === 'object') continue;
    parts.push(/paise$/i.test(k) && typeof v === 'number' ? `${k.replace(/Paise$/i, '')} ₹${(v / 100).toLocaleString('en-IN')}` : `${k} ${String(v)}`);
    if (parts.length >= 5) break;
  }
  return parts.join(' · ').slice(0, 200);
}
