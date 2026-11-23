/**
 * The audit log for the owner (S17): who did what, when, and before → after where the entry has it. Read-only, owners
 * and managers. Filters: dates (calendar), person, kind of action, and words (a room, a guest, a reason). 50 a page.
 * The log itself is tamper-evident (a hash chain, S1); nothing here can change it.
 */
import { istDate } from '@pahuna/domain';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api } from '../api';
import { fmtDay, fmtTime } from '../format';
import { DateRange, type Range } from '../ui/DateRange';
import { Icon } from '../ui/Icon';
import { Button, errText, Input, Note } from '../ui/kit';

interface Change { field: string; before: unknown; after: unknown }
interface Entry { id: string; at: string; who: string; action: string; entity: string | null; summary: string; changes: Change[]; data: Record<string, unknown> | null }
interface Log { from: string; to: string; page: number; pages: number; total: number; entries: Entry[]; staff: { id: string; name: string; role: string }[]; actions: string[] }

const show = (v: unknown) => (v === null || v === undefined || v === '' ? '—' : typeof v === 'object' ? JSON.stringify(v) : String(v));
const istDay = (iso: string) => new Date(Date.parse(iso) + 330 * 60_000).toISOString().slice(0, 10);

export function AuditLog() {
  const { t, i18n } = useTranslation();
  const lang = i18n.language, today = istDate();
  const [range, setRange] = useState<Range>({ from: today, to: today });
  const [staff, setStaff] = useState(''), [action, setAction] = useState(''), [words, setWords] = useState(''), [typed, setTyped] = useState(''), [page, setPage] = useState(0);
  const [open, setOpen] = useState<string | null>(null);
  const qs = new URLSearchParams({ from: range.from, to: range.to, page: String(page), ...(staff ? { staff } : {}), ...(action ? { action } : {}), ...(words ? { q: words } : {}) });
  const q = useQuery({ queryKey: ['owner-audit-log', qs.toString()], queryFn: () => api<Log>(`/owner/audit-log?${qs.toString()}`), placeholderData: p => p });
  const reset = () => setPage(0);
  const sel = 'min-h-11 w-full rounded-lg border border-line bg-surface px-2 text-sm';
  return (
    <section className="rounded-2xl border border-line bg-surface shadow-card" aria-labelledby="audit-log-title">
      <header className="px-4 pb-2 pt-4">
        <h3 id="audit-log-title" className="font-bold">{t('auditLog.title')}</h3>
        <p className="text-sm text-muted">{t('auditLog.sub')}</p>
      </header>
      <div className="grid grid-cols-2 gap-2 px-4 pb-3 sm:grid-cols-4">
        <div className="col-span-2 sm:col-span-1"><DateRange value={range} max={today} onChange={r => { setRange(r); reset(); }} /></div>
        <select aria-label={t('auditLog.person')} value={staff} onChange={e => { setStaff(e.target.value); reset(); }} className={sel}>
          <option value="">{t('auditLog.everyone')}</option>
          {q.data?.staff.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
        </select>
        <select aria-label={t('auditLog.kind')} value={action} onChange={e => { setAction(e.target.value); reset(); }} className={sel}>
          <option value="">{t('auditLog.allKinds')}</option>
          {q.data?.actions.map(a => <option key={a} value={a}>{t(`auditLog.group.${a}`, { defaultValue: a })}</option>)}
        </select>
        <form className="col-span-2 flex gap-2 sm:col-span-1" onSubmit={e => { e.preventDefault(); setWords(typed.trim()); reset(); }}>
          <Input aria-label={t('auditLog.search')} placeholder={t('auditLog.search')} value={typed} maxLength={60} onChange={e => setTyped(e.target.value)} className="min-w-0 flex-1" />
          <Button type="submit" icon="search" aria-label={t('auditLog.search')}>{''}</Button>
        </form>
      </div>
      {q.isError ? <div className="px-4 pb-4"><Note tone="danger">{errText(q.error)}</Note></div> : !q.data ? <p className="px-4 pb-4 text-sm text-muted">{t('common.loading')}</p> : (
        <>
          <p className="px-4 pb-2 text-xs text-muted">{t('auditLog.count', { count: q.data.total })}</p>
          {q.data.entries.length === 0 ? <p className="px-4 pb-4 text-sm text-muted">{t('auditLog.none')}</p> : (
            <ul className="divide-y divide-line border-t border-line">
              {q.data.entries.map(e => {
                const shown = open === e.id;
                return (
                  <li key={e.id}>
                    <button type="button" onClick={() => setOpen(shown ? null : e.id)} aria-expanded={shown} className="flex w-full items-start gap-3 px-4 py-2.5 text-left text-sm hover:bg-surface-2">
                      <span className="num w-14 shrink-0 text-muted">{istDay(e.at) === today ? '' : <small className="block">{fmtDay(istDay(e.at), lang)}</small>}{fmtTime(e.at, lang)}</span>
                      <span className="min-w-0 flex-1">
                        <b>{e.who}</b> <span className="text-muted">· {t(`auditLog.group.${e.action.split('.')[0]}`, { defaultValue: e.action.split('.')[0] })}</span>
                        <code className="block truncate text-xs text-muted">{e.action}</code>
                        {e.changes.length > 0
                          ? e.changes.map((c, i) => <small key={i} className="block">{c.field ? `${c.field}: ` : ''}<s className="text-muted">{show(c.before)}</s> → <b>{show(c.after)}</b></small>)
                          : e.summary && <small className="block truncate text-muted">{e.summary}</small>}
                      </span>
                      <Icon name={shown ? 'minus' : 'plus'} size={16} className="mt-1 shrink-0 text-muted" />
                    </button>
                    {shown && e.data && (
                      <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 bg-surface-2 px-4 py-2 text-xs">
                        {Object.entries(e.data).map(([k, v]) => [<dt key={`${k}-k`} className="text-muted">{k}</dt>, <dd key={`${k}-v`} className="break-all">{show(v)}</dd>])}
                      </dl>)}
                  </li>);
              })}
            </ul>)}
          {q.data.pages > 1 && (
            <div className="flex items-center justify-between gap-2 px-4 py-3">
              <Button icon="chevL" disabled={page === 0} onClick={() => setPage(p => p - 1)}>{t('auditLog.newer')}</Button>
              <span className="text-sm text-muted">{t('auditLog.page', { page: page + 1, pages: q.data.pages })}</span>
              <Button disabled={page + 1 >= q.data.pages} onClick={() => setPage(p => p + 1)}>{t('auditLog.older')}<Icon name="chevR" size={16} /></Button>
            </div>)}
        </>)}
    </section>
  );
}
