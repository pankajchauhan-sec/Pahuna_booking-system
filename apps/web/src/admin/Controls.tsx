/** Admin → Controls (design S9): what the desk may do alone, the cash tolerance, and the approvals given lately. */
import { checkInt, checkRupees } from '@pahuna/domain';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api, type Me } from '../api';
import { inr, rupeesText } from '../format';
import { FormField, IntInput, MoneyInput, useForm } from '../ui/form';
import { Button, errText, Note, useToast } from '../ui/kit';
import { AdminTabs } from './AdminTabs';
import { SummarySettings } from './SummarySettings';

interface Controls { discountPctDesk: number; cashTolerancePaise: number; kotCancelApproval: boolean; alertAmountPaise?: number; recent: { action: string; reason: string; at: string; requestedBy: string; approvedBy: string }[] }

export function ControlsPage({ me }: { me: Me }) {
  const { t, i18n } = useTranslation();
  const q = useQuery({ queryKey: ['controls'], queryFn: () => api<Controls>('/admin/controls') });
  const [pct, setPct] = useState(''), [tol, setTol] = useState(''), [kot, setKot] = useState(true), [busy, setBusy] = useState(false), [alertAt, setAlertAt] = useState('');
  const qc = useQueryClient(), toast = useToast();
  useEffect(() => { if (q.data) { setPct(String(q.data.discountPctDesk)); setTol(rupeesText(q.data.cashTolerancePaise)); setKot(q.data.kotCancelApproval); setAlertAt(rupeesText(q.data.alertAmountPaise ?? 200_000)); } }, [q.data]);
  // Same limits as the API: a whole percentage 0–100; a tolerance from ₹0 to ₹1,00,000.
  const f = useForm(), pctOk = checkInt(pct, 0, 100), tolOk = checkRupees(tol, { min: 0, max: 10_000_000, allowZero: true });
  // S17 (D-110): a discount or refund this big shows on the owner's alerts. ₹0 to ₹10,00,000.
  const alertOk = checkRupees(alertAt, { min: 0, max: 100_000_000, allowZero: true });
  const save = async () => {
    if (!pctOk.ok || !tolOk.ok || !alertOk.ok) return;
    setBusy(true);
    try { await api('/admin/controls', { method: 'POST', body: { discountPctDesk: pctOk.value, cashTolerancePaise: tolOk.value, kotCancelApproval: kot, alertAmountPaise: alertOk.value } }); toast(t('common.saved')); void qc.invalidateQueries({ queryKey: ['controls'] }); }
    catch (e) { if (!f.fromServer(e)) toast(errText(e), 'error'); } finally { setBusy(false); }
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
            <FormField form={f} name="discountPctDesk" label={t('controls.discount')} hint={t('controls.discountHint')} check={pctOk}>{p => <IntInput {...p} value={pct} onValue={setPct} digits={3} className="w-24" />}</FormField>
            <div className="w-40"><FormField form={f} name="cashTolerancePaise" label={t('controls.tolerance')} hint={t('controls.toleranceHint')} check={tolOk}>{p => <MoneyInput {...p} value={tol} onValue={setTol} />}</FormField></div>
            <label className="flex cursor-pointer items-start gap-3"><input type="checkbox" checked={kot} onChange={e => setKot(e.target.checked)} className="mt-1 size-5 accent-[var(--brand)]" />
              <span><b className="block">{t('controls.kot')}</b><small className="text-muted">{t('controls.kotHint')}</small></span></label>
            <div className="w-40"><FormField form={f} name="alertAmountPaise" label={t('alerts.limit')} hint={t('alerts.limitHint')} check={alertOk}>{p => <MoneyInput {...p} value={alertAt} onValue={setAlertAt} />}</FormField></div>
            <p className="text-sm text-muted">{t('controls.always')}</p>
            <Button kind="primary" className="self-start" busy={busy} onClick={() => f.submit(save)}>{t('common.save')}</Button>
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
