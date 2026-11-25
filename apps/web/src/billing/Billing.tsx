/**
 * Billing → invoices (design D12/D17, first part): every invoice in a date range, newest first, with totals.
 * Dates: Today / 7 days / 30 days, or any range from the calendar. Open one to reprint it exactly as issued.
 */
import { addDays } from '@pahuna/domain';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api, type Me } from '../api';
import type { DocListItem } from '../desk/types';
import { InvoiceView } from '../docs/InvoiceView';
import { fmtDay, inr, inr2 } from '../format';
import { Icon } from '../ui/Icon';
import { errText, Note, Seg } from '../ui/kit';
import { CompaniesPanel, LeaksPanel, ShiftPanel } from './Money';
import { OldBills } from './OldBills';
import { TallyPanel } from './Tally';

type Preset = 'today' | '7' | '30' | 'custom';

type Tab = 'invoices' | 'shift' | 'companies' | 'leaks' | 'tally' | 'old';
/** Billing (S6): invoices, my cash shift, companies on credit, and the leak report for owners and managers. */
export function Billing({ me }: { me: Me }) {
  const { t } = useTranslation();
  const boss = me.user.role === 'owner' || me.user.role === 'manager';
  const tabs: Tab[] = ['invoices', 'shift', 'companies', ...(boss ? ['leaks' as const, 'tally' as const] : []), 'old'];
  // ?tab=leaks (or shift) opens that tab: the owner's alerts link here (S17).
  const [tab, setTab] = useState<Tab>(() => { const w = new URLSearchParams(location.search).get('tab') as Tab | null; return w && tabs.includes(w) ? w : 'invoices'; });
  return (
    <div className="mx-auto max-w-6xl">
      <nav className="mb-4 flex gap-1 overflow-x-auto border-b border-line" aria-label={t('nav.billing')}>
        {tabs.map(k => <button key={k} type="button" onClick={() => setTab(k)} aria-current={tab === k ? 'page' : undefined}
          className={`-mb-px min-h-11 shrink-0 whitespace-nowrap border-b-2 px-4 pt-1 text-[15px] font-semibold ${tab === k ? 'border-brand text-ink' : 'border-transparent text-muted hover:text-ink'}`}>{t(`billing.tab.${k}`)}</button>)}
      </nav>
      {tab === 'invoices' ? <Invoices me={me} /> : tab === 'shift' ? <ShiftPanel me={me} /> : tab === 'companies' ? <CompaniesPanel /> : tab === 'tally' ? <TallyPanel /> : tab === 'old' ? <OldBills me={me} /> : <LeaksPanel me={me} />}
    </div>
  );
}

function Invoices({ me }: { me: Me }) {
  const { t, i18n } = useTranslation();
  const lang = i18n.language;
  const [preset, setPreset] = useState<Preset>('7'), [range, setRange] = useState<{ from: string; to: string } | null>(null), [open, setOpen] = useState<string | null>(null);
  const q = useQuery({ queryKey: ['documents', preset, range], queryFn: () => {
    const qs = range ? `?from=${range.from}&to=${range.to}` : '';
    return api<{ from: string; to: string; documents: DocListItem[] }>(`/documents${qs}`);
  } });
  const today = q.data?.to ?? '';
  const pick = (p: Preset) => {
    setPreset(p);
    if (p === 'custom') return;
    // The server knows today's date in India; ranges are counted back from it.
    const end = today || new Date().toISOString().slice(0, 10);
    setRange({ from: p === 'today' ? end : addDays(end, -(Number(p) - 1)), to: end });
  };
  const docs = q.data?.documents ?? [];
  const total = docs.reduce((a, d) => a + d.totalPaise, 0), tax = docs.reduce((a, d) => a + d.taxPaise, 0);

  return (
    <div>
      <div className="mb-4 flex flex-wrap items-end gap-3">
        <Seg label={t('billing.period')} value={preset} onChange={pick} options={[{ v: 'today', label: t('billing.today') }, { v: '7', label: t('billing.days', { count: 7 }) }, { v: '30', label: t('billing.days', { count: 30 }) }, { v: 'custom', label: t('billing.pick') }]} />
        {preset === 'custom' && <div className="flex items-center gap-2">
          <input type="date" aria-label={t('billing.from')} value={range?.from ?? q.data?.from ?? ''} max={range?.to} onChange={e => e.target.value && setRange(r => ({ from: e.target.value, to: r?.to ?? q.data?.to ?? e.target.value }))} className="min-h-10 rounded-lg border border-line bg-surface px-2" />
          <span className="text-muted">→</span>
          <input type="date" aria-label={t('billing.to')} value={range?.to ?? q.data?.to ?? ''} min={range?.from} onChange={e => e.target.value && setRange(r => ({ from: r?.from ?? q.data?.from ?? e.target.value, to: e.target.value }))} className="min-h-10 rounded-lg border border-line bg-surface px-2" />
        </div>}
        <span className="flex-1" />
        {q.data && <p className="text-sm text-muted">{fmtDay(q.data.from, lang)} – {fmtDay(q.data.to, lang)}</p>}
      </div>

      <div className="mb-4 grid grid-cols-3 gap-2.5">
        <Stat label={t('billing.count')} value={String(docs.length)} />
        <Stat label={t('billing.total')} value={inr(total)} />
        <Stat label={t('billing.tax')} value={inr(tax)} />
      </div>

      {q.isError && <Note tone="danger">{errText(q.error)}</Note>}
      {q.isPending && <p className="text-muted">{t('common.loading')}</p>}
      {q.isSuccess && (docs.length === 0
        ? <div className="rounded-2xl border border-line bg-surface p-8 text-center text-muted shadow-card"><Icon name="receipt" size={28} className="mx-auto mb-2" />{t('billing.none')}</div>
        : <div className="overflow-hidden rounded-2xl border border-line bg-surface shadow-card">
          <table className="w-full text-left text-[15px]">
            <thead className="border-b border-line bg-surface-2 text-xs uppercase tracking-wide text-muted max-md:hidden"><tr>
              <th className="px-4 py-3 font-semibold">{t('billing.number')}</th><th className="px-4 py-3 font-semibold">{t('billing.date')}</th>
              <th className="px-4 py-3 font-semibold">{t('billing.billedTo')}</th><th className="px-4 py-3 font-semibold">{t('billing.room')}</th>
              <th className="px-4 py-3 text-right font-semibold">{t('billing.taxCol')}</th><th className="px-4 py-3 text-right font-semibold">{t('billing.amount')}</th></tr></thead>
            <tbody>{docs.map(d => (
              <tr key={d.id} onClick={() => setOpen(d.id)} className="cursor-pointer border-b border-line last:border-0 hover:bg-surface-2 max-md:flex max-md:flex-wrap max-md:gap-x-3 max-md:px-4 max-md:py-3">
                <td className="px-4 py-3 max-md:w-full max-md:p-0"><button type="button" className="num font-bold text-brand" onClick={e => { e.stopPropagation(); setOpen(d.id); }}>{d.number}</button>
                  {d.docType === 'bill_of_supply' && <span className="ml-2 text-xs text-muted">{t('invoice.bos')}</span>}</td>
                <td className="px-4 py-3 text-sm max-md:p-0">{fmtDay(d.date, lang)}</td>
                <td className="px-4 py-3 max-md:p-0"><span className="block">{d.recipient}</span>{d.gstin && <span className="num text-xs text-muted">GSTIN {d.gstin}</span>}</td>
                <td className="num px-4 py-3 max-md:p-0">{d.room ?? '—'}</td>
                <td className="num px-4 py-3 text-right text-sm text-muted max-md:hidden">{inr2(d.taxPaise)}</td>
                <td className="num px-4 py-3 text-right font-semibold max-md:ml-auto max-md:p-0">{inr2(d.totalPaise)}</td>
              </tr>))}</tbody>
          </table>
        </div>)}
      {me.access.mode === 'read_only' && <p className="mt-3 text-sm text-muted">{t('billing.readOnly')}</p>}
      {open && <InvoiceView id={open} onClose={() => setOpen(null)} />}
    </div>
  );
}

const Stat = ({ label, value }: { label: string; value: string }) => (
  <div className="rounded-xl border border-line bg-surface px-4 py-3"><p className="text-sm font-semibold text-muted">{label}</p><p className="num text-2xl font-extrabold tracking-tight">{value}</p></div>
);
