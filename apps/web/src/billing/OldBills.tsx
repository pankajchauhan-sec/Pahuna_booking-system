/**
 * Billing → Old bills (D-100): the bill register brought in from the software the hotel used before Pahuna. Search by
 * bill number, name, mobile or GSTIN; the owner or a manager imports more, and the owner exports them with Pahuna's own
 * bills as one register. A record only: these bills keep their old numbers and are not in Pahuna's GST reports.
 */
import { useQuery } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api, type Me } from '../api';
import { ImportPanel } from '../admin/ImportPanel';
import { fmtDoc, inr2 } from '../format';
import { Icon } from '../ui/Icon';
import { Button, errText, Note } from '../ui/kit';

interface OldBill { id: string; number: string; date: string; area: string; customer: string; phone: string | null; gstin: string; taxPaise: number | null; totalPaise: number; paidBy: string; note: string }
interface OldBillList { from: string; to: string; rows: OldBill[]; count: number; totalPaise: number; first: string | null; last: string | null; everImported: number }

export function OldBills({ me }: { me: Me }) {
  const { t } = useTranslation();
  const boss = me.user.role === 'owner' || me.user.role === 'manager', readOnly = me.access.mode === 'read_only';
  const [q, setQ] = useState(''), [term, setTerm] = useState(''), [importing, setImporting] = useState(false);
  useEffect(() => { const h = setTimeout(() => setTerm(q.trim()), 250); return () => clearTimeout(h); }, [q]);
  const list = useQuery({ queryKey: ['old-bills', term], queryFn: () => api<OldBillList>(`/old-bills?from=2000-01-01&q=${encodeURIComponent(term)}`) });
  const d = list.data, none = d && d.everImported === 0;

  return (
    <div>
      <div className="mb-3 flex flex-wrap items-start gap-3">
        <div className="min-w-[16rem] flex-1">
          <h2 className="text-lg font-bold">{t('oldBills.title')}</h2>
          <p className="text-sm text-muted">{t('oldBills.sub')}</p>
        </div>
        {boss && <Button kind={importing || none ? 'primary' : 'secondary'} icon="download" className="!min-h-9" onClick={() => setImporting(!importing)}>{t('imp.open')}</Button>}
      </div>
      {boss && (importing || none) && <div className="mb-4"><ImportPanel kind="bills" readOnly={readOnly} exportable={me.user.role === 'owner'} onImported={() => setImporting(false)} /></div>}
      {!none && <label className="mb-4 flex min-h-12 items-center gap-2.5 rounded-xl border border-line bg-surface px-3.5 shadow-card focus-within:border-brand">
        <Icon name="search" size={19} className="text-muted" />
        <input value={q} onChange={e => setQ(e.target.value)} placeholder={t('oldBills.search')} maxLength={60} type="search" autoComplete="off" aria-label={t('oldBills.search')} className="flex-1 bg-transparent text-[15px] outline-none" />
      </label>}
      {list.isError && <Note tone="danger">{errText(list.error)}</Note>}
      {none && !boss && <div className="rounded-2xl border border-line bg-surface p-8 text-center text-muted shadow-card">{t('oldBills.noneStaff')}</div>}
      {d && !none && (d.rows.length === 0
        ? <div className="rounded-2xl border border-line bg-surface p-8 text-center text-muted shadow-card">{t('oldBills.noMatch')}</div>
        : <>
          <p className="mb-2 text-sm text-muted">{t('oldBills.summary', { count: d.count, total: inr2(d.totalPaise), first: d.first ? fmtDoc(d.first) : '', last: d.last ? fmtDoc(d.last) : '' })}
            {d.count > d.rows.length && ` ${t('oldBills.showing', { count: d.rows.length })}`}</p>
          <div className="overflow-hidden rounded-2xl border border-line bg-surface shadow-card">
            <table className="w-full text-left text-[15px]">
              <thead className="border-b border-line bg-surface-2 text-xs uppercase tracking-wide text-muted max-md:hidden"><tr>
                <th className="px-4 py-3 font-semibold">{t('billing.number')}</th><th className="px-4 py-3 font-semibold">{t('billing.date')}</th>
                <th className="px-4 py-3 font-semibold">{t('oldBills.customer')}</th><th className="px-4 py-3 font-semibold">{t('oldBills.area')}</th>
                <th className="px-4 py-3 text-right font-semibold">{t('billing.taxCol')}</th><th className="px-4 py-3 text-right font-semibold">{t('billing.amount')}</th></tr></thead>
              <tbody>{d.rows.map(b => (
                <tr key={b.id} className="border-b border-line last:border-0 max-md:flex max-md:flex-wrap max-md:gap-x-3 max-md:px-4 max-md:py-3">
                  <td className="num px-4 py-3 font-bold max-md:w-full max-md:p-0">{b.number}</td>
                  <td className="num px-4 py-3 text-sm max-md:p-0">{fmtDoc(b.date)}</td>
                  <td className="px-4 py-3 max-md:p-0"><span className="block">{b.customer || '—'}</span>
                    {(b.phone || b.gstin) && <span className="num text-xs text-muted">{[b.phone && `XXXXXX${b.phone.slice(-4)}`, b.gstin && `GSTIN ${b.gstin}`].filter(Boolean).join(' · ')}</span>}
                    {(b.paidBy || b.note) && <span className="block text-xs text-muted">{[b.paidBy, b.note].filter(Boolean).join(' · ')}</span>}</td>
                  <td className="px-4 py-3 text-sm max-md:p-0">{b.area || '—'}</td>
                  <td className="num px-4 py-3 text-right text-sm text-muted max-md:hidden">{b.taxPaise != null ? inr2(b.taxPaise) : '—'}</td>
                  <td className="num px-4 py-3 text-right font-semibold max-md:ml-auto max-md:p-0">{inr2(b.totalPaise)}</td>
                </tr>))}</tbody>
            </table>
          </div>
        </>)}
      <p className="mt-3 text-xs text-muted">{t('oldBills.notGst')}</p>
    </div>
  );
}
