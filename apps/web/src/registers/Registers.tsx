/**
 * Registers & compliance (design D16): the guest register and the police register for any dates (screen, print,
 * Excel/CSV, in English or Hindi), and Form C for every foreign guest: each field in the FRRO portal's order with a
 * copy button, then "Mark as submitted". Registers show masked ID numbers only; downloads are logged.
 */
import { addDays, checkText, istDate, type RegisterKind } from '@pahuna/domain';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { api, type Me } from '../api';
import { fmtDay, fmtTime } from '../format';
import { Icon } from '../ui/Icon';
import { FormField, useForm } from '../ui/form';
import { Button, errText, Input, Modal, Note, Seg, useToast } from '../ui/kit';

type Tab = RegisterKind | 'formc';
type Preset = 'today' | '7' | '30' | 'custom';
interface Register { kind: RegisterKind; title: string; from: string; to: string; header: string[]; rows: string[][]; purged: number }
interface FormCItem {
  id: string; status: 'pending' | 'submitted'; name: string; nationality: string; room: string | null; visaType: string; visaExpires: string | null;
  arrivedAt: string | null; dueAt: string | null; stayStatus: string; frroRef: string | null; submittedBy: string | null; submittedAt: string | null; purged: boolean;
}
interface FormCDetail { id: string; status: string; frroRef: string | null; name: string; fields: { key: string; en: string; hi: string; value: string }[] }

export function Registers({ me }: { me: Me }) {
  const { t } = useTranslation();
  const [tab, setTab] = useState<Tab>('police');
  const pending = useQuery({ queryKey: ['form-c'], queryFn: () => api<{ forms: FormCItem[] }>('/registers/form-c') });
  const due = pending.data?.forms.filter(f => f.status === 'pending').length ?? 0;
  return (
    <div className="mx-auto max-w-7xl">
      <nav className="mb-4 flex gap-1 border-b border-line" aria-label={t('nav.registers')}>
        {(['police', 'guest', 'formc'] as Tab[]).map(k => (
          <button key={k} type="button" onClick={() => setTab(k)} aria-current={tab === k ? 'page' : undefined}
            className={`-mb-px flex min-h-11 items-center gap-2 border-b-2 px-4 pt-1 text-[15px] font-semibold ${tab === k ? 'border-brand text-ink' : 'border-transparent text-muted hover:text-ink'}`}>
            {t(`registers.tab.${k}`)}{k === 'formc' && due > 0 && <span className="rounded-full bg-due px-2 text-xs font-bold text-white">{due}</span>}
          </button>
        ))}
      </nav>
      {tab === 'formc' ? <FormCList me={me} /> : <RegisterView kind={tab} />}
    </div>
  );
}

function RegisterView({ kind }: { kind: RegisterKind }) {
  const { t, i18n } = useTranslation();
  const [lang, setLang] = useState<'en' | 'hi'>(i18n.language === 'hi' ? 'hi' : 'en');
  const [preset, setPreset] = useState<Preset>('today'), [range, setRange] = useState<{ from: string; to: string } | null>(null);
  const qs = `${range ? `from=${range.from}&to=${range.to}&` : ''}lang=${lang}`;
  const q = useQuery({ queryKey: ['register', kind, range, lang], queryFn: () => api<Register>(`/registers/${kind}?${qs}`) });
  const pick = (p: Preset) => {
    setPreset(p);
    if (p === 'custom') return;
    const end = istDate();
    setRange(p === 'today' ? null : { from: addDays(end, -(Number(p) - 1)), to: end });
  };
  const r = q.data;
  return (
    <div>
      <div className="mb-4 flex flex-wrap items-end gap-3">
        <Seg label={t('billing.period')} value={preset} onChange={pick} options={[{ v: 'today', label: t('billing.today') }, { v: '7', label: t('billing.days', { count: 7 }) }, { v: '30', label: t('billing.days', { count: 30 }) }, { v: 'custom', label: t('billing.pick') }]} />
        {preset === 'custom' && <div className="flex items-center gap-2">
          <input type="date" aria-label={t('billing.from')} value={range?.from ?? r?.from ?? ''} max={range?.to} onChange={e => e.target.value && setRange(x => ({ from: e.target.value, to: x?.to ?? r?.to ?? e.target.value }))} className="min-h-10 rounded-lg border border-line bg-surface px-2" />
          <span className="text-muted">→</span>
          <input type="date" aria-label={t('billing.to')} value={range?.to ?? r?.to ?? ''} min={range?.from} onChange={e => e.target.value && setRange(x => ({ from: x?.from ?? r?.from ?? e.target.value, to: e.target.value }))} className="min-h-10 rounded-lg border border-line bg-surface px-2" />
        </div>}
        <Seg label={t('registers.language')} value={lang} onChange={setLang} options={[{ v: 'en', label: 'English' }, { v: 'hi', label: 'हिन्दी' }]} />
        <span className="flex-1" />
        <a href={`/api/registers/${kind}?${qs}&format=csv`} download className="inline-flex min-h-11 items-center gap-2 rounded-lg border border-line bg-surface px-4 font-semibold hover:bg-surface-2">
          <Icon name="receipt" size={17} />{t('registers.excel')}</a>
        <Button kind="primary" icon="print" disabled={!r?.rows.length} onClick={() => window.print()}>{t('invoice.print')}</Button>
      </div>
      {q.isError && <Note tone="danger">{errText(q.error)}</Note>}
      {q.isPending && <p className="text-muted">{t('common.loading')}</p>}
      {r && <>
        <p className="mb-2 text-sm text-muted">{r.title} · {fmtDay(r.from, lang)}{r.to !== r.from ? ` – ${fmtDay(r.to, lang)}` : ''} · {t('registers.count', { count: r.rows.length })}
          {r.purged > 0 && <> · {t('registers.purged', { count: r.purged })}</>}</p>
        {r.rows.length === 0
          ? <div className="rounded-2xl border border-line bg-surface p-8 text-center text-muted shadow-card"><Icon name="idcard" size={28} className="mx-auto mb-2" />{t('registers.none')}</div>
          : <div className="overflow-x-auto rounded-2xl border border-line bg-surface shadow-card"><RegisterTable r={r} /></div>}
        {createPortal(<div className="paper register"><style>{'@page { size: A4 landscape; margin: 10mm; }'}</style>
          <h1 className="mb-1 text-lg font-bold">{r.title}</h1><p className="mb-3 text-sm">{fmtDay(r.from, lang)} – {fmtDay(r.to, lang)}</p><RegisterTable r={r} /></div>, document.getElementById('print-root')!)}
      </>}
    </div>
  );
}

function RegisterTable({ r }: { r: Register }) {
  return (
    <table className="w-full min-w-[1100px] border-collapse text-[13px]">
      <thead><tr className="bg-surface-2 text-left">{r.header.map(h => <th key={h} className="whitespace-nowrap border-b border-line px-2.5 py-2 font-semibold">{h}</th>)}</tr></thead>
      <tbody>{r.rows.map((row, i) => <tr key={i} className="border-b border-line align-top last:border-0">{row.map((c, j) => <td key={j} className={`px-2.5 py-2 ${j === 0 ? 'num text-muted' : ''} ${c.length > 22 ? 'min-w-[11rem]' : 'whitespace-nowrap'}`}>{c}</td>)}</tr>)}</tbody>
    </table>
  );
}

function FormCList({ me }: { me: Me }) {
  const { t, i18n } = useTranslation();
  const q = useQuery({ queryKey: ['form-c'], queryFn: () => api<{ forms: FormCItem[]; dueHours: number }>('/registers/form-c') });
  const [open, setOpen] = useState<string | null>(null);
  const now = Date.now();
  if (q.isPending) return <p className="text-muted">{t('common.loading')}</p>;
  if (q.isError) return <Note tone="danger">{errText(q.error)}</Note>;
  return (
    <div>
      <Note icon="shield">{t('registers.formCWhy', { hours: q.data.dueHours })}</Note>
      {q.data.forms.length === 0
        ? <div className="mt-4 rounded-2xl border border-line bg-surface p-8 text-center text-muted shadow-card">{t('registers.noForeign')}</div>
        : <ul className="mt-4 flex flex-col gap-2">
          {q.data.forms.map(f => {
            const overdue = f.status === 'pending' && f.dueAt && Date.parse(f.dueAt) < now;
            return (
              <li key={f.id}>
                <button type="button" onClick={() => setOpen(f.id)} disabled={f.purged}
                  className="flex w-full flex-wrap items-center gap-3 rounded-xl border border-line bg-surface p-3.5 text-left shadow-card hover:border-brand/50 disabled:opacity-60">
                  <span className={`state-tag rounded-full px-2.5 py-1 text-xs font-bold ${f.status === 'submitted' ? 'bg-vac-soft text-vac' : overdue ? 'bg-red-soft text-red' : 'bg-due-soft text-due'}`}>
                    {t(f.status === 'submitted' ? 'registers.submitted' : overdue ? 'registers.overdue' : 'registers.pending')}</span>
                  <b className="flex-1">{f.name} <span className="font-normal text-muted">· {f.nationality}{f.room ? ` · ${t('desk.room', { room: f.room })}` : ''}</span></b>
                  <span className="text-sm text-muted">{f.status === 'submitted'
                    ? `${f.submittedBy} · ${f.submittedAt ? fmtTime(f.submittedAt, i18n.language) : ''}${f.frroRef ? ` · ${f.frroRef}` : ''}`
                    : f.dueAt ? t('registers.dueBy', { time: `${fmtDay(new Date(Date.parse(f.dueAt) + 330 * 60_000).toISOString().slice(0, 10), i18n.language)} ${fmtTime(f.dueAt, i18n.language)}` }) : ''}</span>
                  <Icon name="arrow" size={17} className="text-muted" />
                </button>
              </li>
            );
          })}
        </ul>}
      {open && <FormCSheet id={open} readOnly={me.access.mode === 'read_only'} onClose={() => setOpen(null)} />}
    </div>
  );
}

function FormCSheet({ id, readOnly, onClose }: { id: string; readOnly: boolean; onClose: () => void }) {
  const { t, i18n } = useTranslation();
  const lang = i18n.language as 'en' | 'hi';
  const q = useQuery({ queryKey: ['form-c', id], queryFn: () => api<FormCDetail>(`/registers/form-c/${id}`), staleTime: Infinity });
  const [ref, setRef] = useState(''), [busy, setBusy] = useState(false), [copied, setCopied] = useState('');
  const form = useForm(), refOk = checkText(ref, 40);
  const qc = useQueryClient(), toast = useToast();
  const copy = (k: string, v: string) => { void navigator.clipboard?.writeText(v).then(() => { setCopied(k); setTimeout(() => setCopied(''), 1500); }); };
  const submit = async () => {
    setBusy(true);
    try { await api(`/registers/form-c/${id}/submitted`, { method: 'POST', body: { frroRef: ref.trim() } }); toast(t('registers.markedDone')); void qc.invalidateQueries({ queryKey: ['form-c'] }); onClose(); }
    catch (e) { if (!form.fromServer(e)) toast(errText(e), 'error'); } finally { setBusy(false); }
  };
  const d = q.data;
  return (
    <Modal wide title={t('registers.formCFor', { name: d?.name ?? '' })} sub={t('registers.formCSub')} onClose={onClose} footer={<>
      <Button onClick={onClose}>{t('common.close')}</Button>
      {d && <Button icon="print" onClick={() => window.print()}>{t('invoice.print')}</Button>}
      {d?.status === 'pending' && !readOnly && <Button kind="primary" icon="check" busy={busy} onClick={() => form.submit(submit)}>{t('registers.markSubmitted')}</Button>}
    </>}>
      {q.isError && <Note tone="danger">{errText(q.error)}</Note>}
      {!d ? <p className="text-muted">{t('common.loading')}</p> : <>
        <ol className="grid gap-x-6 sm:grid-cols-2">
          {d.fields.map((f, i) => (
            <li key={f.key} className="flex items-center gap-2 border-b border-line py-2">
              <span className="num w-6 text-xs text-muted">{i + 1}</span>
              <span className="min-w-0 flex-1"><small className="block text-xs text-muted">{f[lang]}</small><b className="block truncate">{f.value || '—'}</b></span>
              {f.value && <button type="button" onClick={() => copy(f.key, f.value)} aria-label={`${t('common.copy')}: ${f[lang]}`}
                className={`grid size-9 place-items-center rounded-lg hover:bg-surface-2 ${copied === f.key ? 'text-vac' : 'text-muted'}`}><Icon name={copied === f.key ? 'check' : 'copy'} size={16} /></button>}
            </li>
          ))}
        </ol>
        {d.status === 'pending' && !readOnly && <div className="mt-4 max-w-xs"><FormField form={form} name="frroRef" label={t('registers.frroRef')} hint={t('registers.frroRefHint')} check={refOk}>{p => <Input {...p} value={ref} onChange={e => setRef(e.target.value.toUpperCase().replace(/[^A-Z0-9/ -]/g, '').slice(0, 40))} maxLength={40} autoComplete="off" autoCapitalize="characters" className="num" />}</FormField></div>}
        {d.status === 'submitted' && <div className="mt-4"><Note icon="check">{t('registers.alreadyDone')}{d.frroRef ? ` · ${d.frroRef}` : ''}</Note></div>}
        {createPortal(<div className="paper a4"><h1 className="mb-3 text-lg font-bold">Form C · {d.name}</h1>
          <table className="w-full border-collapse text-sm"><tbody>{d.fields.map((f, i) => <tr key={f.key} className="border-b"><td className="py-1.5 pr-3 text-gray-600">{i + 1}. {f.en}</td><td className="py-1.5 font-semibold">{f.value}</td></tr>)}</tbody></table></div>,
        document.getElementById('print-root')!)}
      </>}
    </Modal>
  );
}
