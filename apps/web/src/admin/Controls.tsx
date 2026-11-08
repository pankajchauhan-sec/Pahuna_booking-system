/** Admin → Controls (design S9): what the desk may do alone, the cash tolerance, and the approvals given lately. */
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api, type Me } from '../api';
import { inr } from '../format';
import { Button, errText, Field, Input, Note, useToast } from '../ui/kit';
import { AdminTabs } from './AdminTabs';
import { SummarySettings } from './SummarySettings';

interface Controls { discountPctDesk: number; cashTolerancePaise: number; kotCancelApproval: boolean; recent: { action: string; reason: string; at: string; requestedBy: string; approvedBy: string }[] }

export function ControlsPage({ me }: { me: Me }) {
  const { t, i18n } = useTranslation();
  const q = useQuery({ queryKey: ['controls'], queryFn: () => api<Controls>('/admin/controls') });
  const [pct, setPct] = useState(''), [tol, setTol] = useState(''), [kot, setKot] = useState(true), [busy, setBusy] = useState(false);
  const qc = useQueryClient(), toast = useToast();
  useEffect(() => { if (q.data) { setPct(String(q.data.discountPctDesk)); setTol(String(q.data.cashTolerancePaise / 100)); setKot(q.data.kotCancelApproval); } }, [q.data]);
  const save = async () => {
    setBusy(true);
    try { await api('/admin/controls', { method: 'POST', body: { discountPctDesk: Number(pct) || 0, cashTolerancePaise: Math.round(Number(tol || 0) * 100), kotCancelApproval: kot } }); toast(t('common.saved')); void qc.invalidateQueries({ queryKey: ['controls'] }); }
    catch (e) { toast(errText(e), 'error'); } finally { setBusy(false); }
  };
  return (
    <div className="mx-auto max-w-5xl">
      <AdminTabs me={me} />
      {q.isError && <Note tone="danger">{errText(q.error)}</Note>}
      {q.data && <div className="grid items-start gap-4 lg:grid-cols-2">
        <section className="rounded-2xl border border-line bg-surface p-5 shadow-card">
          <h2 className="mb-1 text-lg font-bold">{t('controls.title')}</h2>
          <p className="mb-4 text-sm text-muted">{t('controls.sub')}</p>
          <div className="flex flex-col gap-4">
            <Field label={t('controls.discount')} hint={t('controls.discountHint')}>{(id, d) => <Input id={id} aria-describedby={d} value={pct} onChange={e => setPct(e.target.value.replace(/\D/g, '').slice(0, 3))} inputMode="numeric" className="num w-24" />}</Field>
            <Field label={t('controls.tolerance')} hint={t('controls.toleranceHint')}>{(id, d) => <Input id={id} aria-describedby={d} value={tol} onChange={e => setTol(e.target.value.replace(/[^\d.]/g, ''))} inputMode="decimal" className="num w-32" />}</Field>
            <label className="flex cursor-pointer items-start gap-3"><input type="checkbox" checked={kot} onChange={e => setKot(e.target.checked)} className="mt-1 size-5 accent-[var(--brand)]" />
              <span><b className="block">{t('controls.kot')}</b><small className="text-muted">{t('controls.kotHint')}</small></span></label>
            <p className="text-sm text-muted">{t('controls.always')}</p>
            <Button kind="primary" className="self-start" busy={busy} onClick={() => void save()}>{t('common.save')}</Button>
          </div>
        </section>
        <section className="rounded-2xl border border-line bg-surface shadow-card">
          <h2 className="px-5 pb-2 pt-5 text-lg font-bold">{t('controls.recent')}</h2>
          {q.data.recent.length === 0 ? <p className="px-5 pb-5 text-sm text-muted">{t('controls.none')}</p> : <ul className="divide-y divide-line">{q.data.recent.map((a, i) => (
            <li key={i} className="px-5 py-2.5 text-sm"><b>{t(`approval.action.${a.action}`, { defaultValue: a.action })}</b> · {t('controls.by', { asked: a.requestedBy, approved: a.approvedBy })}
              <small className="block text-muted">{new Date(a.at).toLocaleString(i18n.language === 'hi' ? 'hi-IN' : 'en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}{a.reason ? ` · “${a.reason}”` : ''}</small></li>))}</ul>}
        </section>
      </div>}
      {q.data && <p className="mt-3 text-xs text-muted">{t('controls.toleranceNow', { amount: inr(q.data.cashTolerancePaise) })}</p>}
      <div className="mt-4"><SummarySettings /></div>
    </div>
  );
}
