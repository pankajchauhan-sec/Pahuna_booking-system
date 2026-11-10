/**
 * A calendar date picker (design: calendars, never week paging). Range mode: presets on the left (Today, Yesterday,
 * This month, Last month, This FY), a month calendar on the right: tap the first day, then the last. Single mode: one
 * tap picks the day. Keyboard: arrows move, Enter picks, Escape closes.
 */
import { addDays, istDate, presetOf, presetRange, RANGE_PRESETS, type RangePreset } from '@pahuna/domain';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Icon } from './Icon';

export interface Range { from: string; to: string }
const loc = (lang: string) => (lang === 'hi' ? 'hi-IN' : 'en-IN');
const label = (d: string, lang: string, year = true) => new Date(`${d}T00:00:00Z`).toLocaleDateString(loc(lang), { day: 'numeric', month: 'short', ...(year ? { year: 'numeric' } : {}), timeZone: 'UTC' });
export const rangeLabel = (r: Range, lang: string) => (r.from === r.to ? label(r.from, lang) : `${label(r.from, lang, r.from.slice(0, 4) !== r.to.slice(0, 4))} – ${label(r.to, lang)}`);

export function DateRange({ value, onChange, single, max }: { value: Range; onChange: (r: Range) => void; single?: boolean; max?: string }) {
  const { t, i18n } = useTranslation();
  const lang = i18n.language, today = istDate();
  const [open, setOpen] = useState(false), [start, setStart] = useState<string | null>(null), [hover, setHover] = useState<string | null>(null);
  const [month, setMonth] = useState(value.to.slice(0, 7)), [focus, setFocus] = useState(value.to);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const off = (e: MouseEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false); };
    document.addEventListener('mousedown', off);
    return () => document.removeEventListener('mousedown', off);
  }, [open]);
  const show = () => { setMonth(value.to.slice(0, 7)); setFocus(value.to); setStart(null); setOpen(o => !o); };
  const pick = (d: string) => {
    if (max && d > max) return;
    if (single) { onChange({ from: d, to: d }); setOpen(false); return; }
    if (!start) { setStart(d); return; }
    onChange(d < start ? { from: d, to: start } : { from: start, to: d }); setStart(null); setOpen(false);
  };
  const preset = (p: RangePreset) => { onChange(presetRange(p, today)); setOpen(false); };
  const chosen = single ? null : presetOf(value, today);

  // The month grid: weeks start on Monday.
  const first = `${month}-01`, dow = (new Date(`${first}T00:00:00Z`).getUTCDay() + 6) % 7;
  const days = Array.from({ length: 42 }, (_, i) => addDays(first, i - dow));
  const shift = (n: number) => { const d = new Date(`${month}-15T00:00:00Z`); d.setUTCMonth(d.getUTCMonth() + n); setMonth(d.toISOString().slice(0, 7)); };
  const lo = start ? (hover && hover < start ? hover : start) : value.from, hi = start ? (hover && hover > start ? hover : start) : value.to;
  const key = (e: React.KeyboardEvent) => {
    const step = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 }[e.key];
    if (step) { e.preventDefault(); const f = addDays(focus, step); setFocus(f); setMonth(f.slice(0, 7)); if (start) setHover(f); }
    else if (e.key === 'Enter') { e.preventDefault(); pick(focus); }
    else if (e.key === 'Escape') setOpen(false);
  };
  const weekdays = Array.from({ length: 7 }, (_, i) => new Date(Date.UTC(2026, 0, 5 + i)).toLocaleDateString(loc(lang), { weekday: 'narrow', timeZone: 'UTC' }));

  return (
    <div ref={box} className="relative">
      <button type="button" onClick={show} aria-haspopup="dialog" aria-expanded={open}
        className="inline-flex min-h-10 items-center gap-2 rounded-[10px] border border-line bg-surface px-3.5 font-semibold hover:bg-surface-2">
        <Icon name="calendar" size={18} className="text-muted" />
        <span className="num">{rangeLabel(value, lang)}</span>
        {chosen && <span className="text-sm font-normal text-muted">· {t(`reports.preset.${chosen}`)}</span>}
      </button>
      {open && (
        <div role="dialog" aria-label={single ? t('reports.pickDate') : t('reports.pickDates')} onKeyDown={key}
          className="absolute left-0 top-full z-30 mt-2 flex max-w-[calc(100vw-2rem)] flex-col gap-3 rounded-2xl border border-line bg-surface p-3 shadow-card sm:flex-row">
          {!single && <ul className="flex flex-wrap gap-1 sm:w-36 sm:flex-col sm:border-r sm:border-line sm:pr-3">
            {RANGE_PRESETS.map(p => <li key={p}><button type="button" onClick={() => preset(p)} aria-pressed={chosen === p}
              className={`w-full rounded-lg px-2.5 py-2 text-left text-sm font-semibold ${chosen === p ? 'bg-brand-soft text-ink' : 'text-muted hover:bg-surface-2 hover:text-ink'}`}>{t(`reports.preset.${p}`)}</button></li>)}
          </ul>}
          <div className="w-[17.5rem]">
            <div className="mb-1 flex items-center justify-between">
              <button type="button" onClick={() => shift(-1)} aria-label={t('reports.prevMonth')} className="grid size-9 place-items-center rounded-lg hover:bg-surface-2"><Icon name="chevL" size={18} /></button>
              <b className="text-sm">{new Date(`${month}-01T00:00:00Z`).toLocaleDateString(loc(lang), { month: 'long', year: 'numeric', timeZone: 'UTC' })}</b>
              <button type="button" onClick={() => shift(1)} aria-label={t('reports.nextMonth')} className="grid size-9 place-items-center rounded-lg hover:bg-surface-2"><Icon name="chevR" size={18} /></button>
            </div>
            <div className="grid grid-cols-7 text-center text-[11px] font-semibold text-muted">{weekdays.map((w, i) => <span key={i} className="py-1">{w}</span>)}</div>
            <div role="grid" className="grid grid-cols-7" onMouseLeave={() => setHover(null)}>
              {days.map(d => {
                const inMonth = d.slice(0, 7) === month, off = !!max && d > max, ends = d === lo || d === hi, mid = d > lo && d < hi;
                return (
                  <button key={d} type="button" role="gridcell" disabled={off} tabIndex={d === focus ? 0 : -1} aria-selected={ends || mid}
                    onClick={() => pick(d)} onMouseEnter={() => start && setHover(d)}
                    className={`num h-9 text-sm ${mid ? 'bg-brand-soft' : ''} ${ends ? 'rounded-lg bg-brand font-bold text-white' : 'rounded-lg hover:bg-surface-2'}
                      ${inMonth ? '' : 'text-muted/60'} ${d === today && !ends ? 'font-bold text-brand' : ''} ${d === focus ? 'ring-2 ring-brand/40' : ''} disabled:cursor-not-allowed disabled:opacity-30`}>
                    {Number(d.slice(8))}
                  </button>
                );
              })}
            </div>
            {!single && <p className="mt-2 text-xs text-muted">{start ? `${rangeLabel({ from: start, to: start }, lang)} → …` : t('reports.startEnd')}</p>}
          </div>
        </div>
      )}
    </div>
  );
}
