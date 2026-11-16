/** Plans & pricing: demo prices per plan (per room per month, or flat), placeholders until the owner decides (D-10). */
import { useQuery } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api } from '../api';
import { checkInt, checkRupees } from '@pahuna/domain';
import { inr, rupeesText } from '../format';
import { FormField, IntInput, MoneyInput, useForm } from '../ui/form';
import { Button, errText, Note, Seg, useToast } from '../ui/kit';
import { useAct } from './ClientPage';
import { fmtDate, type ConsoleMe } from './data';
import { PageHead, Panel } from './parts';

interface Price { plan: 'rooms' | 'rest' | 'both'; basis: 'per_room' | 'flat'; monthlyPaise: number; yearlyMonths: number; updatedAt: string; updatedBy: string | null }

export function Pricing({ me }: { me: ConsoleMe }) {
  const { t } = useTranslation();
  const q = useQuery({ queryKey: ['console', 'prices'], queryFn: () => api<{ prices: Price[] }>('/platform/prices') });
  return (
    <>
      <PageHead title={t('cn.nav.pricing')} sub={t('cn.price.sub')} />
      <div className="mb-4 max-w-3xl"><Note tone="warn">{t('cn.price.placeholder')}</Note></div>
      <div className="grid gap-4 md:grid-cols-3">{(q.data?.prices ?? []).map(p => <PlanPrice key={p.plan} p={p} edit={me.can.includes('set_price')} />)}</div>
      <p className="mt-4 max-w-3xl text-sm text-muted">{t('cn.price.always')}</p>
    </>
  );
}

function PlanPrice({ p, edit }: { p: Price; edit: boolean }) {
  const { t, i18n } = useTranslation();
  const [basis, setBasis] = useState(p.basis), [amount, setAmount] = useState(rupeesText(p.monthlyPaise)), [months, setMonths] = useState(String(p.yearlyMonths)), [busy, setBusy] = useState(false);
  useEffect(() => { setBasis(p.basis); setAmount(rupeesText(p.monthlyPaise)); setMonths(String(p.yearlyMonths)); }, [p]);
  const act = useAct(), toast = useToast(), form = useForm();
  const amountOk = checkRupees(amount, { min: 0, max: 100_000_000 }), monthsOk = checkInt(months, 1, 12), paise = amountOk.ok ? amountOk.value : null;
  const dirty = basis !== p.basis || paise !== p.monthlyPaise || Number(months) !== p.yearlyMonths;
  const save = async () => { setBusy(true); try { await act(`/platform/prices/${p.plan}`, { basis, monthlyPaise: paise, yearlyMonths: Number(months) }, t('cn.saved')); } catch (e) { if (!form.fromServer(e)) toast(errText(e), 'error'); } finally { setBusy(false); } };
  const yearly = (paise ?? 0) * Number(months || 0);
  return (
    <Panel title={t(`cn.plan.${p.plan}`)}>
      <div className="flex flex-col gap-3">
        <p className="num text-2xl font-extrabold">{inr(p.monthlyPaise)}<small className="text-sm font-medium text-muted"> / {t(p.basis === 'per_room' ? 'cn.price.perRoomMonth' : 'cn.price.month')}</small></p>
        {edit && <>
          <Seg label={t('cn.price.basis')} value={basis} onChange={setBasis} options={[{ v: 'flat', label: t('cn.price.flat') }, { v: 'per_room', label: t('cn.price.perRoom') }]} />
          <FormField form={form} name="monthlyPaise" label={t(basis === 'per_room' ? 'cn.price.amountRoom' : 'cn.price.amount')} check={amountOk}>{f => <MoneyInput {...f} value={amount} onValue={setAmount} />}</FormField>
          <FormField form={form} name="yearlyMonths" label={t('cn.price.yearly')} hint={t('cn.price.yearlyHint', { amount: inr(yearly) })} check={monthsOk}>{f => <IntInput {...f} value={months} onValue={setMonths} digits={2} className="w-24" />}</FormField>
          <Button kind="primary" busy={busy} disabled={!dirty} onClick={() => form.submit(save)}>{t('cn.save')}</Button>
        </>}
        <small className="text-muted">{t('cn.price.updated', { date: fmtDate(p.updatedAt, i18n.language), who: p.updatedBy ?? '—' })}</small>
      </div>
    </Panel>
  );
}
