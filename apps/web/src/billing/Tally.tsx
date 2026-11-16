/**
 * Billing → Tally (S7): the client's ledger names (set once with their accountant), then every invoice and credit
 * note for any dates as Tally Prime "Import Data" XML (Gateway of Tally → Import → Vouchers).
 */
import { addDays, checkText, DEFAULT_TALLY_LEDGERS, istDate, type TallyLedgers } from '@pahuna/domain';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api } from '../api';
import { FormField, TextInput, useForm } from '../ui/form';
import { Button, errText, Field, Input, Note, useToast } from '../ui/kit';

export function TallyPanel() {
  const { t } = useTranslation();
  const q = useQuery({ queryKey: ['tally'], queryFn: () => api<{ company: string; ledgers: TallyLedgers }>('/admin/tally') });
  const [company, setCompany] = useState(''), [ledgers, setLedgers] = useState<TallyLedgers>(DEFAULT_TALLY_LEDGERS), [busy, setBusy] = useState(false);
  const [from, setFrom] = useState(addDays(istDate(), -6)), [to, setTo] = useState(istDate());
  const qc = useQueryClient(), toast = useToast(), form = useForm();
  useEffect(() => { if (q.data) { setCompany(q.data.company); setLedgers(q.data.ledgers); } }, [q.data]);
  const save = async () => {
    setBusy(true);
    try { await api('/admin/tally', { method: 'POST', body: { company, ledgers } }); toast(t('common.saved')); void qc.invalidateQueries({ queryKey: ['tally'] }); }
    catch (e) { if (!form.fromServer(e)) toast(errText(e), 'error'); } finally { setBusy(false); }
  };
  if (q.isError) return <Note tone="danger">{errText(q.error)}</Note>;
  return (
    <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
      <section className="rounded-2xl border border-line bg-surface p-5 shadow-card">
        <h2 className="mb-1 text-lg font-bold">{t('tally.export')}</h2>
        <p className="mb-4 text-sm text-muted">{t('tally.exportSub')}</p>
        <div className="flex flex-wrap items-end gap-2">
          <Field label={t('billing.from')}>{id => <Input id={id} type="date" value={from} min="2017-07-01" max={to} onChange={e => e.target.value && setFrom(e.target.value)} />}</Field>
          <Field label={t('billing.to')}>{id => <Input id={id} type="date" value={to} min={from} max="2199-12-31" onChange={e => e.target.value && setTo(e.target.value)} />}</Field>
          <a href={`/api/exports/tally?from=${from}&to=${to}`} download className="inline-flex min-h-11 items-center gap-2 rounded-lg bg-brand px-4 font-semibold text-white">{t('tally.download')}</a>
        </div>
        <p className="mt-3 text-xs text-muted">{t('tally.how')}</p>
      </section>
      <section className="rounded-2xl border border-line bg-surface p-5 shadow-card">
        <h2 className="mb-1 text-lg font-bold">{t('tally.ledgers')}</h2>
        <p className="mb-4 text-sm text-muted">{t('tally.ledgersSub')}</p>
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="sm:col-span-2"><FormField form={form} name="company" label={t('tally.company')} check={checkText(company, 100)}>{p => <TextInput {...p} value={company} onValue={setCompany} max={100} />}</FormField></div>
          {(Object.keys(DEFAULT_TALLY_LEDGERS) as (keyof TallyLedgers)[]).map(k => (
            <FormField key={k} form={form} name={`ledgers.${k}`} label={t(`tally.l.${k}`)} check={checkText(ledgers[k], 100, 1)}>{p => <TextInput {...p} value={ledgers[k]} onValue={v => setLedgers({ ...ledgers, [k]: v })} max={100} />}</FormField>))}
        </div>
        <Button kind="primary" className="mt-4" busy={busy} onClick={() => form.submit(save)}>{t('common.save')}</Button>
      </section>
    </div>
  );
}
