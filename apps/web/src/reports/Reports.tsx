/**
 * Reports (S8): a list of reports on the left grouped by section, the chosen one on the right with its dates and
 * filters, plain tables with a totals row, a small chart only where it helps (occupancy by day, sales by hour), Print
 * (A4: only the report, with the hotel, the dates and when it was printed; Ctrl+P prints the same) and CSV for Excel.
 * Reports outside the plan show a lock. Everything comes from the API, so cloud and the offline PC look the same.
 */
import {
  hasModule, istDate, istStamp, REPORT_SECTIONS, REPORTS, reportCsv, reportInfo, type Cell, type ColType, type ReportCol, type ReportInfo, type ReportKey, type ReportResult, type ReportTable,
} from '@pahuna/domain';
import { useQuery } from '@tanstack/react-query';
import { useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { useSearchParams } from 'react-router';
import { api, type Me } from '../api';
import { fmtDay, fmtDoc, inr } from '../format';
import { DateRange, rangeLabel, type Range } from '../ui/DateRange';
import { Icon } from '../ui/Icon';
import { Button, errText, Note } from '../ui/kit';

interface Options { staff: { id: string; name: string; removed: boolean }[]; actions: string[]; outlets: { id: string; en: string; hi: string }[] }
const NUMERIC: ColType[] = ['money', 'int', 'num1', 'pct', 'mins'];

export function Reports({ me }: { me: Me }) {
  const { t, i18n } = useTranslation();
  const lang = i18n.language === 'hi' ? 'hi' : 'en';
  const [sp, setSp] = useSearchParams();
  const today = istDate();
  const locked = (r: ReportInfo) => !!r.module && !hasModule(me.property.plan, r.module);
  const info = reportInfo(sp.get('r') ?? '') ?? REPORTS[0]!;
  const range: Range = { from: sp.get('from') ?? today, to: info.period === 'range' ? (sp.get('to') ?? sp.get('from') ?? today) : (sp.get('from') ?? today) };
  const filters = { staff: sp.get('staff') ?? '', action: sp.get('action') ?? '', outlet: sp.get('outlet') ?? '', page: Number(sp.get('page') ?? 0) };
  const set = (patch: Record<string, string | null>) => setSp(prev => {
    const n = new URLSearchParams(prev);
    for (const [k, v] of Object.entries(patch)) if (v === null || v === '') n.delete(k); else n.set(k, v);
    return n;
  }, { replace: true });
  const choose = (k: ReportKey) => setSp(prev => { const n = new URLSearchParams(); n.set('r', k); for (const x of ['from', 'to']) { const v = prev.get(x); if (v) n.set(x, v); } return n; });

  const qs = new URLSearchParams({ lang, ...(info.period === 'none' ? {} : info.period === 'date' ? { date: range.from } : { from: range.from, to: range.to }) });
  if (info.key === 'activity') { if (filters.staff) qs.set('staff', filters.staff); if (filters.action) qs.set('action', filters.action); if (filters.page) qs.set('page', String(filters.page)); }
  if (info.key === 'items' && filters.outlet) qs.set('outlet', filters.outlet);
  const isLocked = locked(info);
  const q = useQuery({ queryKey: ['report', info.key, qs.toString()], queryFn: () => api<ReportResult>(`/reports/${info.key}?${qs.toString()}`), enabled: !isLocked });
  const opts = useQuery({ queryKey: ['report-options'], queryFn: () => api<Options>('/reports/options'), enabled: !!info.filters?.length });
  const r = q.data;
  const title = t(`reports.r.${info.key}.title`);
  const period = info.period === 'none' ? t('reports.asOf', { when: rangeLabel({ from: today, to: today }, lang) }) : rangeLabel(range, lang);
  const meta = Object.fromEntries((r?.notes ?? []).filter(n => n.includes(':')).map(n => n.split(':') as [string, string]));
  const notes = (r?.notes ?? []).filter(n => !n.includes(':'));

  return (
    <div className="grid gap-5 lg:grid-cols-[15rem_minmax(0,1fr)]">
      {/* the list of reports */}
      <nav aria-label={t('reports.title')} className="hidden lg:block">
        <div className="sticky top-4 rounded-2xl border border-line bg-surface p-2 shadow-card">
          {REPORT_SECTIONS.map(s => {
            const list = REPORTS.filter(x => x.section === s);
            return <div key={s} className="mb-1">
              <p className="px-2.5 pb-1 pt-2 text-[11px] font-bold uppercase tracking-wider text-muted">{t(`reports.section.${s}`)}</p>
              {list.map(x => {
                const lock = locked(x), on = x.key === info.key;
                return <button key={x.key} type="button" onClick={() => choose(x.key)} aria-current={on ? 'page' : undefined} title={lock ? t('reports.lockedHint') : undefined}
                  className={`flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-sm ${on ? 'bg-brand-soft font-semibold text-ink' : lock ? 'text-muted hover:bg-surface-2' : 'hover:bg-surface-2'}`}>
                  <span className="flex-1">{t(`reports.r.${x.key}.title`)}</span>{lock && <Icon name="lock" size={14} className="text-muted" />}
                </button>;
              })}
            </div>;
          })}
        </div>
      </nav>

      <section className="min-w-0">
        <label className="mb-3 block lg:hidden"><span className="sr-only">{t('reports.choose')}</span>
          <select value={info.key} onChange={e => choose(e.target.value as ReportKey)} className="min-h-11 w-full rounded-[10px] border border-line bg-surface px-3 font-semibold">
            {REPORT_SECTIONS.map(s => <optgroup key={s} label={t(`reports.section.${s}`)}>{REPORTS.filter(x => x.section === s).map(x => <option key={x.key} value={x.key}>{t(`reports.r.${x.key}.title`)}{locked(x) ? ` · ${t('reports.notInPlan')}` : ''}</option>)}</optgroup>)}
          </select>
        </label>
        <header className="mb-4">
          <h1 className="text-xl font-bold">{title}</h1>
          <p className="text-sm text-muted">{t(`reports.r.${info.key}.desc`)}</p>
        </header>

        {isLocked ? (
          <div className="rounded-2xl border border-line bg-surface p-8 text-center shadow-card">
            <div className="mx-auto mb-3 grid size-12 place-items-center rounded-2xl bg-surface-2 text-muted"><Icon name="lock" size={22} /></div>
            <p className="font-semibold">{t(`locked.title_${info.module}`)}</p><p className="mt-1 text-sm text-muted">{t('reports.lockedHint')}</p>
          </div>
        ) : <>
          <div className="mb-4 flex flex-wrap items-center gap-2.5">
            {info.period === 'none' ? <span className="inline-flex min-h-10 items-center gap-2 text-sm text-muted"><Icon name="clock" size={17} />{period}</span>
              : <DateRange value={range} single={info.period === 'date'} max={info.period === 'range' ? today : undefined}
                  onChange={v => set({ from: v.from, to: info.period === 'range' ? v.to : null, page: null })} />}
            {info.key === 'activity' && opts.data && <>
              <Select label={t('reports.staff')} value={filters.staff} onChange={v => set({ staff: v, page: null })} all={t('reports.allStaff')}
                options={opts.data.staff.map(s => ({ v: s.id, label: s.name }))} />
              <Select label={t('reports.action')} value={filters.action} onChange={v => set({ action: v, page: null })} all={t('reports.allActions')}
                options={opts.data.actions.map(a => ({ v: a, label: a }))} />
            </>}
            {info.key === 'items' && opts.data && opts.data.outlets.length > 1 && <Select label={t('reports.outlet')} value={filters.outlet} onChange={v => set({ outlet: v })} all={t('reports.allOutlets')}
              options={opts.data.outlets.map(o => ({ v: o.id, label: lang === 'hi' && o.hi ? o.hi : o.en }))} />}
            <span className="flex-1" />
            <Button kind="primary" icon="print" disabled={!r} onClick={() => window.print()}>{t('reports.print')}</Button>
          </div>

          {q.isError && <Note tone="danger">{errText(q.error)}</Note>}
          {q.isPending && <p className="text-muted">{t('common.loading')}</p>}
          {r && <div className={`space-y-5 transition-opacity ${q.isFetching ? 'opacity-60' : ''}`}>
            {notes.map(n => <Note key={n} tone={n === 'gstr1_check_with_ca' ? 'warn' : 'info'}>{t(`reports.note.${n}`)}</Note>)}
            {r.tables.map(tb => <div key={tb.id} className="space-y-3">
              {info.key === 'occupancy' && tb.id === 'by_day' && tb.rows.length > 1 && <BarChart title={t('reports.chart.occ')} unit="pct"
                points={tb.rows.map(x => ({ label: fmtDay(String(x.date), lang), value: Number(x.occupancy), tip: `${t('reports.col.sold')} ${String(x.sold)} / ${String(x.available)} · ${inr(Number(x.revenue))}` }))} />}
              {info.key === 'items' && tb.id === 'hourly' && tb.rows.length > 0 && <BarChart title={t('reports.chart.hourly')} unit="money"
                points={hours(tb).map(x => ({ label: `${x.hour}:00`, value: x.net, tip: `${t('reports.col.orders')} ${x.orders}` }))} />}
              <TableCard t={tb} report={info} title={title} period={period} property={me.property.name} />
            </div>)}
            {info.key === 'activity' && meta.pages && Number(meta.pages) > 1 && <div className="flex items-center gap-3">
              <Button icon="chevL" disabled={filters.page === 0} onClick={() => set({ page: String(filters.page - 1) })}>{t('reports.prev')}</Button>
              <span className="num text-sm text-muted">{t('reports.page', { page: filters.page + 1, pages: meta.pages, total: meta.total })}</span>
              <Button disabled={filters.page + 1 >= Number(meta.pages)} onClick={() => set({ page: String(filters.page + 1) })}>{t('reports.next')}<Icon name="chevR" size={18} /></Button>
            </div>}
          </div>}
          {r && createPortal(<PrintPaper r={r} report={info} title={title} period={period} property={me.property.name} />, document.getElementById('print-root')!)}
        </>}
      </section>
    </div>
  );
}

function Select({ label, value, onChange, options, all }: { label: string; value: string; onChange: (v: string) => void; options: { v: string; label: string }[]; all: string }) {
  return <label className="inline-flex items-center"><span className="sr-only">{label}</span>
    <select value={value} onChange={e => onChange(e.target.value)} className="min-h-10 rounded-[10px] border border-line bg-surface px-3 font-semibold">
      <option value="">{all}</option>{options.map(o => <option key={o.v} value={o.v}>{o.label}</option>)}
    </select></label>;
}

/** Every hour from the first to the last with sales, so a quiet hour shows as a gap, not as nothing. */
function hours(tb: ReportTable) {
  const have = new Map(tb.rows.map(x => [Number(String(x.hour).slice(0, 2)), { orders: Number(x.orders), net: Number(x.net) }]));
  const hs = [...have.keys()], lo = Math.min(...hs), hi = Math.max(...hs);
  return Array.from({ length: hi - lo + 1 }, (_, i) => ({ hour: `${String(lo + i).padStart(2, '0')}`, ...(have.get(lo + i) ?? { orders: 0, net: 0 }) }));
}

/** How a cell reads on screen and on paper. */
function useFormat(report: ReportInfo) {
  const { t, i18n } = useTranslation();
  const lang = i18n.language;
  const gst = report.section === 'gst';
  return (c: ReportCol, v: Cell, total = false): string => {
    if (v === null || v === undefined || v === '') return '';
    if (total && v === 'total') return t('reports.total');
    switch (c.type) {
      case 'money': return inr(Number(v));
      case 'pct': return `${Number(v).toFixed(1)}%`;
      case 'num1': return Number(v).toLocaleString('en-IN', { maximumFractionDigits: 1 });
      case 'int': return Number(v).toLocaleString('en-IN');
      case 'mins': return `${Number(v)} min`;
      case 'date': return gst ? fmtDoc(String(v)) : fmtDay(String(v), lang);
      case 'datetime': { const s = istStamp(String(v)); return `${fmtDay(s.slice(0, 10), lang)}, ${s.slice(11)}`; }
      case 'enum': return t(`reports.enum.${String(v)}`, { defaultValue: String(v) });
      default: return String(v);
    }
  };
}

function TableCard({ t: tb, report, title, period, property }: { t: ReportTable; report: ReportInfo; title: string; period: string; property: string }) {
  const { t } = useTranslation();
  const name = t(`reports.t.${tb.id}`);
  const csv = () => {
    const totals = tb.totals ? Object.fromEntries(Object.entries(tb.totals).map(([k, v]) => [k, v === 'total' ? t('reports.total') : v])) : null;
    const text = reportCsv({ ...tb, totals }, k => t(`reports.col.${k}`), c => t(`reports.enum.${c}`, { defaultValue: c }), [property, `${title}: ${name}`, period]);
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([text], { type: 'text/csv;charset=utf-8' }));
    a.download = `${report.key}-${tb.id}-${istDate()}.csv`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  };
  return (
    <div className="overflow-hidden rounded-2xl border border-line bg-surface shadow-card">
      <div className="flex items-center gap-3 border-b border-line px-4 py-2.5">
        <h2 className="flex-1 font-bold">{name} <span className="num ml-1 text-sm font-normal text-muted">{tb.rows.length || ''}</span></h2>
        <Button kind="ghost" icon="download" className="min-h-9 px-2.5 text-sm" onClick={csv} title={t('reports.csvOf', { table: name })} disabled={!tb.rows.length}>{t('reports.csv')}</Button>
      </div>
      {tb.rows.length === 0 ? <p className="px-4 py-6 text-center text-sm text-muted">{t('reports.none')}</p>
        : <div className="max-h-[70vh] overflow-auto"><Table tb={tb} report={report} /></div>}
      {(tb.note || tb.truncated) && <p className="border-t border-line px-4 py-2 text-xs text-muted">
        {tb.note && t(`reports.note.${tb.note}`)}{tb.truncated && <> {t('reports.truncated', { count: tb.rows.length })}</>}</p>}
    </div>
  );
}

function Table({ tb, report, paper }: { tb: ReportTable; report: ReportInfo; paper?: boolean }) {
  const { t } = useTranslation();
  const fmt = useFormat(report);
  const right = (c: ReportCol) => NUMERIC.includes(c.type);
  const neg = (c: ReportCol, v: Cell) => c.type === 'money' && Number(v) < 0;
  if (paper) return (
    <table><thead><tr>{tb.columns.map(c => <th key={c.key} className={right(c) ? 'r' : ''}>{t(`reports.col.${c.key}`)}</th>)}</tr></thead>
      <tbody>{tb.rows.map((x, i) => <tr key={i}>{tb.columns.map(c => { const s = fmt(c, x[c.key] ?? null); return <td key={c.key} className={`${right(c) ? 'r' : ''} ${s.length <= 18 ? 'nw' : ''}`}>{s}</td>; })}</tr>)}
        {tb.totals && <tr className="tot">{tb.columns.map(c => <td key={c.key} className={right(c) ? 'r' : ''}>{fmt(c, tb.totals![c.key] ?? null, true)}</td>)}</tr>}</tbody></table>
  );
  return (
    <table className="w-full border-collapse text-[13.5px]">
      <thead className="sticky top-0 z-10"><tr className="bg-surface-2">{tb.columns.map(c =>
        <th key={c.key} scope="col" className={`whitespace-nowrap border-b border-line px-3 py-2 text-xs font-semibold text-muted ${right(c) ? 'text-right' : 'text-left'}`}>{t(`reports.col.${c.key}`)}</th>)}</tr></thead>
      <tbody>{tb.rows.map((x, i) => <tr key={i} className="border-b border-line last:border-0 hover:bg-surface-2/60">{tb.columns.map(c => {
        const v = x[c.key] ?? null;
        return <td key={c.key} className={`px-3 py-1.5 ${right(c) ? 'num whitespace-nowrap text-right' : String(v ?? '').length > 28 ? 'min-w-[12rem]' : 'whitespace-nowrap'} ${neg(c, v) ? 'text-red' : ''}`}>{fmt(c, v)}</td>;
      })}</tr>)}</tbody>
      {tb.totals && <tfoot className="sticky bottom-0"><tr className="border-t-2 border-ink/70 bg-surface-2 font-bold">{tb.columns.map(c =>
        <td key={c.key} className={`px-3 py-2 ${right(c) ? 'num whitespace-nowrap text-right' : 'whitespace-nowrap'}`}>{fmt(c, tb.totals![c.key] ?? null, true)}</td>)}</tr></tfoot>}
    </table>
  );
}

/** What Print (or Ctrl+P) puts on paper: the hotel, the report, the dates, when printed, the tables. Nothing else. */
function PrintPaper({ r, report, title, period, property }: { r: ReportResult; report: ReportInfo; title: string; period: string; property: string }) {
  const { t, i18n } = useTranslation();
  const wide = r.tables.some(x => x.columns.length > 8);
  const now = useMemo(() => new Date().toISOString(), [r]); // eslint-disable-line react-hooks/exhaustive-deps
  const s = istStamp(now);
  return (
    <div className="paper report-paper">
      <style>{`@page { size: A4 ${wide ? 'landscape' : 'portrait'}; margin: 12mm; } .report-paper h2 { font-size: 13px; font-weight: 700; margin: 14px 0 4px; } .report-paper td, .report-paper th { padding: 4px 5px; font-size: 10.5px; } .report-paper .tot td { font-size: 11px; white-space: nowrap; } .report-paper .nw { white-space: nowrap; }`}</style>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', borderBottom: '1.5px solid #141A17', paddingBottom: 6, marginBottom: 6 }}>
        <div><b style={{ fontSize: 15 }}>{property}</b><div style={{ fontSize: 13, fontWeight: 700 }}>{title}</div></div>
        <div className="muted" style={{ textAlign: 'right' }}><div>{period}</div><div>{t('reports.printedAt', { when: `${fmtDay(s.slice(0, 10), i18n.language)} ${s.slice(0, 4)}, ${s.slice(11)}` })}</div></div>
      </div>
      {r.notes.filter(n => !n.includes(':')).map(n => <p key={n} className="muted">{t(`reports.note.${n}`)}</p>)}
      {r.tables.map(tb => <section key={tb.id} style={{ breakInside: tb.rows.length < 25 ? 'avoid' : 'auto' }}>
        <h2>{t(`reports.t.${tb.id}`)}</h2>
        {tb.rows.length ? <Table tb={tb} report={report} paper /> : <p className="muted">{t('reports.none')}</p>}
        {tb.note && <p className="muted" style={{ fontSize: 10 }}>{t(`reports.note.${tb.note}`)}</p>}
      </section>)}
    </div>
  );
}

/**
 * One series of bars (occupancy by day, sales by hour) in the brand's first chart colour, rounded at the data end,
 * a recessive grid, and a readout on hover or focus. The same numbers are in the table below.
 */
function BarChart({ title, points, unit }: { title: string; points: { label: string; value: number; tip: string }[]; unit: 'pct' | 'money' }) {
  const [hover, setHover] = useState<number | null>(null);
  const W = 720, H = 170, P = { l: 48, r: 8, t: 10, b: 22 };
  /** The top of the axis: a round number (₹1k, ₹2k, ₹5k, ₹10k…) just above the tallest bar. */
  const nice = (v: number) => { const m = 10 ** Math.floor(Math.log10(v)); return [1, 2, 5, 10].map(k => k * m).find(x => x >= v)!; };
  const max = unit === 'pct' ? 100 : nice(Math.max(100, ...points.map(p => p.value)));
  const step = (W - P.l - P.r) / Math.max(1, points.length), bw = Math.max(3, Math.min(28, step - 4));
  const y = (v: number) => H - P.b - (Math.max(0, v) / max) * (H - P.t - P.b);
  const fmt = (v: number) => (unit === 'pct' ? `${Math.round(v)}%` : v >= 10_000_000 ? `₹${(v / 10_000_000).toFixed(1)}L` : v >= 100_000 ? `₹${Math.round(v / 100_000)}k` : `₹${Math.round(v / 100)}`);
  const bar = (x: number, top: number) => { const r = Math.min(4, bw / 2, H - P.b - top); const b = H - P.b; return `M${x},${b}V${top + r}Q${x},${top} ${x + r},${top}H${x + bw - r}Q${x + bw},${top} ${x + bw},${top + r}V${b}Z`; };
  const h = hover == null ? null : points[hover]!;
  const every = Math.ceil(points.length / 12);
  return (
    <figure className="rounded-2xl border border-line bg-surface p-4 shadow-card">
      <figcaption className="mb-1 flex flex-wrap items-baseline gap-x-3"><b>{title}</b>
        {h && <span className="num ml-auto text-sm">{h.label}: <b>{unit === 'pct' ? `${h.value.toFixed(1)}%` : inr(h.value)}</b> <span className="text-muted">· {h.tip}</span></span>}</figcaption>
      <svg viewBox={`0 0 ${W} ${H}`} className="w-full" role="img" aria-label={`${title}: ${points.map(p => `${p.label} ${fmt(p.value)}`).join(', ')}`} onMouseLeave={() => setHover(null)}>
        {[0, 0.5, 1].map(g => <g key={g}><line x1={P.l} x2={W - P.r} y1={y(max * g)} y2={y(max * g)} className="stroke-[var(--line)]" strokeWidth={1} />
          <text x={P.l - 6} y={y(max * g) + 4} textAnchor="end" className="fill-[var(--muted)] text-[11px]">{fmt(max * g)}</text></g>)}
        {points.map((p, i) => {
          const x = P.l + i * step + (step - bw) / 2;
          return <g key={i} onMouseEnter={() => setHover(i)} onFocus={() => setHover(i)} tabIndex={0} aria-label={`${p.label}: ${fmt(p.value)}`}>
            {p.value > 0 && <path d={bar(x, y(p.value))} fill="var(--series-1)" opacity={hover == null || hover === i ? 1 : 0.5} />}
            <rect x={P.l + i * step} y={P.t} width={step} height={H - P.t - P.b} fill="transparent" />
            {i % every === 0 && <text x={x + bw / 2} y={H - 6} textAnchor="middle" className="fill-[var(--muted)] text-[11px]">{p.label}</text>}
          </g>;
        })}
      </svg>
    </figure>
  );
}
