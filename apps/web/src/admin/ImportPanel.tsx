/**
 * Import rooms, the menu, stock, guests, bookings or old bills from Excel (.xlsx) or .csv (S10, D-100). Pahuna's
 * template, or the file the hotel's old software exported (its usual headings are understood). A preview lists every
 * row with a problem in plain words, and lines left out on purpose; Import brings in all rows or none. Export gives
 * the same list back as the same sheet. Works offline (the PC reads it).
 */
import { useQueryClient } from '@tanstack/react-query';
import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api, ApiError, download } from '../api';
import { fmtDay, fmtDoc, inr, inr2 } from '../format';
import { showQty } from '@pahuna/domain';
import { Icon } from '../ui/Icon';
import { Button, errText, Note, useToast } from '../ui/kit';

export type ImportKind = 'rooms' | 'menu' | 'stock' | 'guests' | 'bookings' | 'bills';
type Kind = ImportKind;
interface RowError { line: number; column?: string; message: string }
interface Preview {
  rows: number; errors: RowError[]; skipped?: RowError[]; summary: Record<string, unknown>;
  preview: Record<string, unknown>[];
}

const toBase64 = (buf: ArrayBuffer) => {
  const bytes = new Uint8Array(buf); let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
};

/** `exportable`: show Export (.xlsx). Lists of guests, bookings and bills export for the owner only. */
export function ImportPanel({ kind, readOnly, onImported, exportable = true }: { kind: Kind; readOnly?: boolean; onImported?: () => void; exportable?: boolean }) {
  const { t, i18n } = useTranslation();
  const [file, setFile] = useState<{ name: string; data: string } | null>(null), [p, setP] = useState<Preview | null>(null);
  const [busy, setBusy] = useState(false), [err, setErr] = useState('');
  const input = useRef<HTMLInputElement>(null), toast = useToast(), qc = useQueryClient();

  const choose = async (f: File | undefined) => {
    setErr(''); setP(null); setFile(null);
    if (!f) return;
    if (f.size > 700_000) { setErr(t('imp.tooBig')); return; }
    const data = toBase64(await f.arrayBuffer());
    setFile({ name: f.name, data }); setBusy(true);
    try { setP(await api<Preview>(`/setup/import/${kind}`, { method: 'POST', body: { fileName: f.name, data } })); }
    catch (e) { setErr(errText(e)); } finally { setBusy(false); if (input.current) input.current.value = ''; }
  };
  const commit = async () => {
    if (!file) return;
    setBusy(true); setErr('');
    try {
      const r = await api<{ imported: number }>(`/setup/import/${kind}`, { method: 'POST', body: { fileName: file.name, data: file.data, commit: true } });
      toast(t(`imp.done_${kind}`, { count: r.imported })); setP(null); setFile(null);
      for (const k of ['setup-rooms', 'pos-admin', 'pos-setup', 'wizard', 'rack', 'stock', 'guests', 'tape', 'old-bills']) void qc.invalidateQueries({ queryKey: [k] });
      onImported?.();
    } catch (e) {
      if (e instanceof ApiError && Array.isArray(e.extra.errors) && p) setP({ ...p, errors: e.extra.errors as RowError[] });
      setErr(errText(e));
    } finally { setBusy(false); }
  };
  const lang = i18n.language === 'hi' ? 'hi' : 'en';
  const get = (fmt: 'xlsx' | 'csv') => download(`/setup/import/${kind}/template?format=${fmt}&lang=${lang}`, `pahuna-${kind}-template.${fmt}`).catch(e => toast(errText(e), 'error'));
  const exp = () => download(`/setup/export/${kind}?lang=${lang}`, `pahuna-${kind}.xlsx`).catch(e => toast(errText(e), 'error'));
  const bad = new Set(p?.errors.map(e => e.line));

  return (
    <div className="rounded-xl border border-dashed border-line bg-surface-2/40 p-4">
      <div className="flex flex-wrap items-start gap-3">
        <Icon name="report" className="mt-0.5 text-brand" />
        <div className="min-w-[14rem] flex-1">
          <b className="block">{t(`imp.title_${kind}`)}</b>
          <p className="text-sm text-muted">{t(`imp.sub_${kind}`)}</p>
          <p className="mt-1 text-xs text-muted">{t('imp.fromOther')}</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button icon="download" className="!min-h-9" onClick={() => void get('xlsx')}>{t('imp.template')}</Button>
          <Button kind="ghost" className="!min-h-9" onClick={() => void get('csv')}>{t('imp.templateCsv')}</Button>
          {exportable && <Button kind="ghost" icon="download" className="!min-h-9" onClick={() => void exp()} title={t('imp.exportHint')}>{t('imp.export')}</Button>}
        </div>
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-3">
        <input ref={input} type="file" accept=".xlsx,.csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,text/csv" className="sr-only" id={`imp-${kind}`}
          onChange={e => void choose(e.target.files?.[0])} disabled={readOnly || busy} />
        <label htmlFor={`imp-${kind}`} className={`inline-flex min-h-10 cursor-pointer items-center gap-2 rounded-[10px] border border-line bg-surface px-4 font-semibold hover:bg-surface-2 ${readOnly ? 'pointer-events-none opacity-60' : ''}`}>
          <Icon name="plus" size={18} />{t('imp.choose')}</label>
        {file && <span className="truncate text-sm text-muted">{file.name}</span>}
        {busy && <span className="size-4 animate-spin rounded-full border-2 border-brand border-t-transparent" aria-label={t('common.loading')} />}
      </div>
      {err && <div className="mt-3"><Note tone="danger">{err}</Note></div>}
      {p && (
        <div className="mt-4 flex flex-col gap-3">
          {p.errors.length > 0
            ? <Note tone="danger"><b>{t('imp.fixFirst', { count: p.errors.length })}</b> {t('imp.nothingYet')}</Note>
            : <Note tone="info">{t(`imp.ready_${kind}`, { count: p.rows })} {summaryText(kind, p.summary, t)}</Note>}
          {(p.skipped?.length ?? 0) > 0 && (
            <details className="rounded-xl border border-due/30 bg-due-soft/40 text-sm">
              <summary className="cursor-pointer px-3 py-2 font-semibold">{t('imp.skipped', { count: p.skipped!.length })}</summary>
              <ul className="max-h-48 overflow-y-auto border-t border-line">{p.skipped!.map((e, i) => (
                <li key={i} className="flex gap-3 border-b border-line px-3 py-1.5 last:border-0"><span className="num shrink-0 font-bold text-due">{t('imp.line', { line: e.line })}</span><span>{e.message}</span></li>))}</ul>
            </details>)}
          {p.errors.length > 0 && (
            <ul className="max-h-56 overflow-y-auto rounded-xl border border-red/30 bg-surface text-sm">
              {p.errors.map((e, i) => (
                <li key={i} className="flex gap-3 border-b border-line px-3 py-2 last:border-0">
                  <span className="num shrink-0 font-bold text-red">{t('imp.line', { line: e.line })}</span>
                  <span>{e.column && <b className="mr-1">{e.column}:</b>}{e.message}</span>
                </li>))}
            </ul>)}
          <div className="max-h-72 overflow-auto rounded-xl border border-line bg-surface">
            <table className="w-full min-w-[520px] text-left text-sm">
              <thead className="sticky top-0 bg-surface-2 text-xs uppercase tracking-wide text-muted">
                <tr>{COLS[kind].map(h => <th key={h} className="px-3 py-2 font-semibold">{t(`imp.col.${h}`)}</th>)}</tr>
              </thead>
              <tbody>
                {p.preview.map(r => {
                  const line = r.line as number, rates = r.rates as Record<string, number | null> | undefined;
                  const cells = kind === 'rooms'
                    ? [r.number, r.floor, r.type, rates?.EP ? inr(rates.EP) : '', rates?.CP ? inr(rates.CP) : '', rates?.MAP ? inr(rates.MAP) : '']
                    : kind === 'menu' ? [r.category, r.name, r.pricePaise ? inr(r.pricePaise as number) : '', t(r.veg ? 'pos.veg' : 'pos.nonVeg'), r.station || '—']
                    : kind === 'stock' ? [r.name, r.unit, showQty(r.qtyMilli as number), r.lowAtMilli ? showQty(r.lowAtMilli as number) : '—', r.costPaise != null ? inr(r.costPaise as number) : '—']
                    : kind === 'bookings' ? [r.guest, r.arrival ? fmtDay(r.arrival as string, lang) : '', r.nights || '', r.type, r.room || '—', r.plan,
                      r.ratePaise != null ? inr(r.ratePaise as number) : t('imp.typeRate'), r.advancePaise ? inr(r.advancePaise as number) : '—']
                    : kind === 'bills' ? [r.number, r.date ? fmtDoc(r.date as string) : '', r.area || '—', r.customer || '—', r.taxPaise != null ? inr2(r.taxPaise as number) : '—', inr2(r.totalPaise as number)]
                    : [r.name, r.mobile ?? '—', r.email ?? '—', r.city || '—'];
                  return <tr key={line} className={`border-t border-line ${bad.has(line) ? 'bg-red-soft' : ''}`}>
                    <td className="num px-3 py-1.5 text-muted">{bad.has(line) && <Icon name="alert" size={13} className="mr-1 inline text-red" />}{line}</td>
                    {cells.map((c, i) => <td key={i} className="px-3 py-1.5">{String(c ?? '')}</td>)}
                  </tr>;
                })}
              </tbody>
            </table>
          </div>
          {p.rows > p.preview.length && <p className="text-xs text-muted">{t('imp.more', { count: p.rows - p.preview.length })}</p>}
          <div className="flex flex-wrap justify-end gap-2">
            <Button onClick={() => { setP(null); setFile(null); }}>{t('common.cancel')}</Button>
            <Button kind="primary" busy={busy} disabled={p.errors.length > 0 || readOnly} onClick={() => void commit()}>{t(`imp.import_${kind}`, { count: p.rows })}</Button>
          </div>
        </div>
      )}
    </div>
  );
}

const COLS: Record<Kind, string[]> = {
  rooms: ['line', 'room', 'floor', 'type', 'ep', 'cp', 'map'], menu: ['line', 'category', 'item', 'price', 'veg', 'station'],
  stock: ['line', 'stockItem', 'unit', 'qty', 'low', 'cost'], guests: ['line', 'guest', 'mobile', 'email', 'city'],
  bookings: ['line', 'guest', 'arrival', 'nights', 'type', 'room', 'plan', 'rate', 'advance'], bills: ['line', 'billNo', 'date', 'area', 'customer', 'tax', 'total'],
};

function summaryText(kind: Kind, s: Record<string, unknown>, t: (k: string, o?: Record<string, unknown>) => string) {
  if (kind === 'stock') return '';
  if (kind === 'guests') return t('imp.withMobile', { count: Number(s.withMobile ?? 0) });
  if (kind === 'bookings') return Number(s.advancePaise) ? t('imp.advances', { amount: inr(Number(s.advancePaise)) }) : '';
  if (kind === 'bills') return t('imp.billsTotal', { amount: inr(Number(s.totalPaise ?? 0)) });
  if (kind === 'rooms') {
    const n = (s.newTypes as string[] | undefined) ?? [];
    return n.length ? t('imp.newTypes', { list: n.join(', ') }) : '';
  }
  const c = (s.categories as string[] | undefined) ?? [];
  return c.length ? t('imp.categories', { list: c.join(', ') }) : '';
}
