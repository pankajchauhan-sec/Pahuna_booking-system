/**
 * Billing → Cash shift, Companies and Leak report (S6).
 * Shift: open with the float; close by counting notes and coins; the screen shows expected vs counted.
 * Companies: accounts billed on credit (city ledger), what each owes, and payments received with TDS.
 * Leak report: where money can quietly go missing, with who did it and who approved (owner and manager).
 */
import { BIG_MONEY_MAX_PAISE, checkGstin, checkIndianPhone, checkPercent, checkPersonName, checkRupees, checkText, DENOMINATIONS, MONEY_LINE_MAX_PAISE, optional, showIndianPhone, tdsOn, typeDigits } from '@pahuna/domain';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { api, type Me } from '../api';
import { fmtDay, fmtTime, inr } from '../format';
import { linkTo, type ScreenLink } from '../owner/links';
import { shown, useApproved } from '../ui/Approval';
import { Icon } from '../ui/Icon';
import { CodeInput, FormField, IndianPhoneInput, MoneyInput, TextInput, useForm } from '../ui/form';
import { Button, errText, Input, Modal, Note, Seg, useToast } from '../ui/kit';

interface Shifts { open: { id: string; openedAt: string; openingPaise: number; expectedPaise: number } | null; tolerancePaise: number;
  recent: { id: string; name: string; openedAt: string; closedAt: string; openingPaise: number; expectedPaise: number; countedPaise: number; variancePaise: number; note: string | null; approvedBy: string | null }[] }

export function ShiftPanel({ me }: { me: Me }) {
  const { t, i18n } = useTranslation();
  const q = useQuery({ queryKey: ['shifts'], queryFn: () => api<Shifts>('/shifts'), refetchInterval: 60_000 });
  const [opening, setOpening] = useState('2000'), [counts, setCounts] = useState<Record<string, string>>({}), [note, setNote] = useState(''), [busy, setBusy] = useState(false);
  const qc = useQueryClient(), toast = useToast(), approved = useApproved();
  const counted = DENOMINATIONS.reduce((a, d) => a + d * 100 * (Number(counts[d]) || 0), 0);
  // The float can be ₹0; a note is optional (at most 200 characters). Counts are digits only, at most 9,999 of a note.
  const form = useForm(), openingOk = checkRupees(opening, { min: 0, allowZero: true, max: MONEY_LINE_MAX_PAISE }), noteOk = checkText(note, 200);
  const s = q.data;
  const openShift = async () => {
    setBusy(true);
    try { await api('/shifts/open', { method: 'POST', body: { openingPaise: openingOk.ok ? openingOk.value : 0 } }); toast(t('shift.opened')); void qc.invalidateQueries({ queryKey: ['shifts'] }); }
    catch (e) { toast(errText(e), 'error'); } finally { setBusy(false); }
  };
  const close = async () => {
    setBusy(true);
    try {
      const r = await approved<{ variancePaise: number }>('/shifts/close', { counts: Object.fromEntries(Object.entries(counts).filter(([, v]) => Number(v) > 0).map(([d, v]) => [d, Number(v)])), note });
      toast(r.variancePaise === 0 ? t('shift.closedExact') : t('shift.closedVar', { amount: inr(Math.abs(r.variancePaise)), dir: t(r.variancePaise < 0 ? 'shift.short' : 'shift.over') }));
      setCounts({}); setNote(''); void qc.invalidateQueries({ queryKey: ['shifts'] });
    } catch (e) { if (shown(e)) toast(errText(e), 'error'); } finally { setBusy(false); }
  };
  if (q.isPending) return <p className="text-muted">{t('common.loading')}</p>;
  if (q.isError) return <Note tone="danger">{errText(q.error)}</Note>;
  const diff = s!.open ? counted - s!.open.expectedPaise : 0;
  return (
    <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
      <section className="rounded-2xl border border-line bg-surface p-5 shadow-card">
        {!s!.open ? <>
          <h2 className="mb-1 text-lg font-bold">{t('shift.openTitle')}</h2>
          <p className="mb-4 text-sm text-muted">{t('shift.openSub')}</p>
          <div className="flex items-end gap-3">
            <div className="w-40"><FormField form={form} name="openingPaise" label={t('shift.float')} check={openingOk}>{p => <MoneyInput {...p} value={opening} onValue={setOpening} />}</FormField></div>
            <Button kind="primary" className="shrink-0 whitespace-nowrap" busy={busy} disabled={me.access.mode === 'read_only'} onClick={() => form.submit(openShift)}>{t('shift.open')}</Button>
          </div>
        </> : <>
          <h2 className="mb-1 text-lg font-bold">{t('shift.closeTitle')}</h2>
          <p className="mb-4 text-sm text-muted">{t('shift.since', { time: `${fmtDay(new Date(Date.parse(s!.open.openedAt) + 330 * 60_000).toISOString().slice(0, 10), i18n.language)} ${fmtTime(s!.open.openedAt, i18n.language)}` })} · {t('shift.floatWas', { amount: inr(s!.open.openingPaise) })}</p>
          <div className="grid grid-cols-3 gap-2 sm:grid-cols-5">{DENOMINATIONS.map(d => (
            <label key={d} className="flex flex-col gap-1 rounded-lg border border-line p-2 text-center"><span className="num text-sm font-semibold">₹{d}</span>
              <input value={counts[d] ?? ''} onChange={e => setCounts(c => ({ ...c, [d]: typeDigits(e.target.value, 4) }))} inputMode="numeric" maxLength={4} autoComplete="off" aria-label={`₹${d}`}
                className="num min-h-10 rounded-md border border-line bg-surface text-center text-lg outline-none focus:border-brand" placeholder="0" /></label>))}</div>
          <div className="mt-4 rounded-xl bg-surface-2 p-3 text-[15px]">
            <p className="flex justify-between"><span>{t('shift.expected')}</span><b className="num">{inr(s!.open.expectedPaise)}</b></p>
            <p className="flex justify-between"><span>{t('shift.counted')}</span><b className="num">{inr(counted)}</b></p>
            <p className={`flex justify-between font-bold ${diff === 0 ? 'text-vac' : Math.abs(diff) > s!.tolerancePaise ? 'text-red' : 'text-due'}`}><span>{t('shift.difference')}</span><span className="num">{diff > 0 ? '+' : diff < 0 ? '−' : ''}{inr(Math.abs(diff))}</span></p>
          </div>
          {Math.abs(diff) > s!.tolerancePaise && <p className="mt-2 text-sm text-muted">{t('shift.needsManager', { amount: inr(s!.tolerancePaise) })}</p>}
          <div className="mt-3"><FormField form={form} name="note" label={t('shift.note')} check={noteOk}>{p => <TextInput {...p} value={note} onValue={setNote} max={200} />}</FormField></div>
          <Button kind="primary" className="mt-3" busy={busy} onClick={() => form.submit(close)}>{t('shift.close')}</Button>
        </>}
      </section>
      <section className="rounded-2xl border border-line bg-surface shadow-card">
        <h2 className="px-5 pb-2 pt-5 text-lg font-bold">{t('shift.recent')}</h2>
        {s!.recent.length === 0 ? <p className="px-5 pb-5 text-sm text-muted">—</p> : <ul className="divide-y divide-line">{s!.recent.map(r => (
          <li key={r.id} className="flex items-center gap-3 px-5 py-2.5 text-sm">
            <span className="flex-1"><b>{r.name}</b><small className="block text-muted">{fmtDay(new Date(Date.parse(r.closedAt) + 330 * 60_000).toISOString().slice(0, 10), i18n.language)} {fmtTime(r.openedAt, i18n.language)}–{fmtTime(r.closedAt, i18n.language)}{r.approvedBy ? ` · ${t('shift.approvedBy', { name: r.approvedBy })}` : ''}</small></span>
            <span className="num">{inr(r.countedPaise)}</span>
            <b className={`num w-20 text-right ${r.variancePaise === 0 ? 'text-vac' : r.variancePaise < 0 ? 'text-red' : 'text-due'}`}>{r.variancePaise === 0 ? '✓' : `${r.variancePaise < 0 ? '−' : '+'}${inr(Math.abs(r.variancePaise))}`}</b>
          </li>))}</ul>}
      </section>
    </div>
  );
}

interface Company { id: string; name: string; gstin: string | null; address: string; contactName: string; contactPhone: string; creditLimitPaise: number; tdsBp: number; active: boolean; owedPaise: number; oldestAt: string | null }
interface Statement { id: string; name: string; gstin: string | null; tdsBp: number; contactName: string; contactPhone: string; owedPaise: number;
  entries: { id: string; kind: string; amountPaise: number; balancePaise: number; mode: string | null; reference: string; at: string; number: string | null; taxablePaise: number | null; by: string }[] }

/** The person to call at a company: name · phone (either may be missing on accounts made before D-95). */
const contactOf = (c: { contactName?: string; contactPhone?: string }) => [c.contactName, c.contactPhone ? showIndianPhone(c.contactPhone) : ''].filter(Boolean).join(' · ');

export function CompaniesPanel() {
  const { t, i18n } = useTranslation();
  const q = useQuery({ queryKey: ['companies'], queryFn: () => api<{ companies: Company[] }>('/companies') });
  const [edit, setEdit] = useState<Partial<Company> | null>(null), [open, setOpen] = useState<string | null>(null);
  const total = (q.data?.companies ?? []).reduce((a, c) => a + Math.max(0, c.owedPaise), 0);
  return (
    <div>
      <div className="mb-3 flex items-center gap-3"><p className="flex-1 text-sm text-muted">{t('company.totalOwed', { amount: inr(total) })}</p>
        <Button kind="primary" icon="plus" onClick={() => setEdit({ tdsBp: 200, creditLimitPaise: 0 })}>{t('company.add')}</Button></div>
      {q.data && (q.data.companies.length === 0 ? <Note>{t('company.none')}</Note> : (
        <ul className="overflow-hidden rounded-2xl border border-line bg-surface shadow-card">{q.data.companies.map(c => (
          <li key={c.id} className="border-b border-line last:border-0"><button type="button" onClick={() => setOpen(c.id)} className="flex w-full items-center gap-3 px-4 py-3 text-left hover:bg-surface-2">
            <Icon name="building" size={20} className="text-muted" />
            <span className="flex-1"><b>{c.name}</b><small className="num block text-muted">{c.gstin ?? t('company.noGstin')}{c.creditLimitPaise ? ` · ${t('company.limit', { amount: inr(c.creditLimitPaise) })}` : ''}{contactOf(c) ? ` · ${contactOf(c)}` : ''}</small></span>
            {c.oldestAt && <small className="text-muted">{t('company.since', { date: fmtDay(c.oldestAt.slice(0, 10), i18n.language) })}</small>}
            <b className={`num w-28 text-right ${c.owedPaise > 0 ? 'text-due' : ''}`}>{inr(c.owedPaise)}</b>
          </button></li>))}</ul>))}
      {edit && <CompanyForm company={edit} onClose={() => setEdit(null)} />}
      {open && <StatementView id={open} onClose={() => setOpen(null)} onEdit={c => { setOpen(null); setEdit(c); }} companies={q.data?.companies ?? []} />}
    </div>
  );
}

function CompanyForm({ company, onClose }: { company: Partial<Company>; onClose: () => void }) {
  const { t } = useTranslation();
  const [v, setV] = useState({ name: company.name ?? '', gstin: company.gstin ?? '', address: company.address ?? '', contactName: company.contactName ?? '', contactPhone: company.contactPhone ?? '',
    limit: company.creditLimitPaise ? String(company.creditLimitPaise / 100) : '', tds: String((company.tdsBp ?? 200) / 100) });
  const [busy, setBusy] = useState(false), [err, setErr] = useState('');
  const qc = useQueryClient(), form = useForm();
  // The same limits as the API's CompanyInput: credit limit ₹0 to ₹1 crore, TDS 0 to 30%.
  const c = {
    name: checkText(v.name, 100, 2), gstin: optional(checkGstin)(v.gstin), contactName: checkPersonName(v.contactName), contactPhone: checkIndianPhone(v.contactPhone), address: checkText(v.address, 200),
    limit: optional(s => checkRupees(s, { min: 0, allowZero: true, max: BIG_MONEY_MAX_PAISE }))(v.limit), tds: checkPercent(v.tds || '0', 0, 30),
  };
  const save = async () => {
    setBusy(true); setErr('');
    try {
      await api(company.id ? `/companies/${company.id}` : '/companies', { method: 'POST', body: { name: v.name.trim(), gstin: c.gstin.ok ? c.gstin.value : '', address: v.address.trim(), contactName: c.contactName.ok ? c.contactName.value : v.contactName.trim(), contactPhone: c.contactPhone.ok ? c.contactPhone.value : v.contactPhone,
        creditLimitPaise: c.limit.ok ? c.limit.value || 0 : 0, tdsBp: c.tds.ok ? c.tds.value : 0 } });
      void qc.invalidateQueries({ queryKey: ['companies'] }); onClose();
    } catch (e) { if (!form.fromServer(e)) setErr(errText(e)); } finally { setBusy(false); }
  };
  return (
    <Modal title={company.id ? company.name ?? '' : t('company.add')} onClose={onClose} footer={<><Button onClick={onClose}>{t('common.cancel')}</Button><Button kind="primary" busy={busy} onClick={() => form.submit(save)}>{t('common.save')}</Button></>}>
      <div className="grid gap-3 sm:grid-cols-2">
        <FormField form={form} name="name" label={t('company.name')} check={c.name}>{p => <TextInput {...p} value={v.name} onValue={x => setV({ ...v, name: x })} max={100} autoComplete="organization" autoFocus />}</FormField>
        <FormField form={form} name="gstin" label="GSTIN" check={c.gstin}>{p => <CodeInput {...p} length={15} value={v.gstin} onValue={x => setV({ ...v, gstin: x })} placeholder="05AAACR5055K1Z9" />}</FormField>
        <FormField form={form} name="contactName" label={t('company.contactName')} check={c.contactName}>{p => <TextInput {...p} value={v.contactName} onValue={x => setV({ ...v, contactName: x })} max={80} autoComplete="off" />}</FormField>
        <FormField form={form} name="contactPhone" label={t('company.contactPhone')} check={c.contactPhone}>{p => <IndianPhoneInput {...p} value={v.contactPhone} onValue={x => setV({ ...v, contactPhone: x })} autoComplete="off" />}</FormField>
        <div className="sm:col-span-2"><FormField form={form} name="address" label={t('checkout.address')} check={c.address}>{p => <TextInput {...p} value={v.address} onValue={x => setV({ ...v, address: x })} max={200} autoComplete="street-address" />}</FormField></div>
        <FormField form={form} name="creditLimitPaise" label={t('company.creditLimit')} hint={t('company.creditLimitHint')} check={c.limit}>{p => <MoneyInput {...p} value={v.limit} onValue={x => setV({ ...v, limit: x })} />}</FormField>
        <FormField form={form} name="tdsBp" label={t('company.tds')} hint={t('company.tdsHint')} check={c.tds}>{p => <Input {...p} value={v.tds} onChange={e => setV({ ...v, tds: e.target.value.replace(/[^\d.]/g, '').slice(0, 5) })} inputMode="decimal" maxLength={5} autoComplete="off" className="num" />}</FormField>
      </div>
      {err && <div className="mt-3"><Note tone="danger">{err}</Note></div>}
    </Modal>
  );
}

function StatementView({ id, onClose, onEdit, companies }: { id: string; onClose: () => void; onEdit: (c: Company) => void; companies: Company[] }) {
  const { t, i18n } = useTranslation();
  const q = useQuery({ queryKey: ['company', id], queryFn: () => api<Statement>(`/companies/${id}`) });
  const [pay, setPay] = useState(false), [amount, setAmount] = useState(''), [tds, setTds] = useState(''), [mode, setMode] = useState<'bank' | 'upi' | 'cash' | 'card'>('bank'), [ref, setRef] = useState('');
  const [busy, setBusy] = useState(false), [err, setErr] = useState('');
  const qc = useQueryClient(), toast = useToast(), form = useForm();
  const s = q.data;
  // ₹0 to ₹1 crore each (the API's CompanyPaymentInput); something must be received or deducted.
  const big = (x: string) => checkRupees(x || '0', { min: 0, allowZero: true, max: BIG_MONEY_MAX_PAISE });
  const amountOk = big(amount), tdsOk = big(tds), refOk = checkText(ref, 60);
  const amountCheck = amountOk.ok && tdsOk.ok && amountOk.value + tdsOk.value === 0 ? checkRupees('0') : amountOk;
  const startPay = () => {
    const taxable = (s?.entries ?? []).filter(e => e.kind === 'invoice').reduce((a, e) => a + (e.taxablePaise ?? 0), 0);
    const suggested = Math.min(s!.owedPaise, tdsOn(taxable, s!.tdsBp));
    setTds(String(suggested / 100)); setAmount(String((s!.owedPaise - suggested) / 100)); setPay(true);
  };
  const receive = async () => {
    setBusy(true); setErr('');
    try {
      await api(`/companies/${id}/payments`, { method: 'POST', body: { amountPaise: amountOk.ok ? amountOk.value : 0, tdsPaise: tdsOk.ok ? tdsOk.value : 0, mode, reference: ref.trim() } });
      toast(t('company.received')); setPay(false); void qc.invalidateQueries({ queryKey: ['company', id] }); void qc.invalidateQueries({ queryKey: ['companies'] });
    } catch (e) { if (!form.fromServer(e)) setErr(errText(e)); } finally { setBusy(false); }
  };
  return (
    <Modal wide title={s?.name ?? t('common.loading')} sub={s ? t('company.owes', { amount: inr(s.owedPaise) }) : undefined} onClose={onClose}
      footer={<><Button onClick={() => onEdit(companies.find(c => c.id === id)!)}>{t('company.edit')}</Button><span className="flex-1" /><Button onClick={onClose}>{t('common.close')}</Button>
        {s && s.owedPaise > 0 && !pay && <Button kind="primary" icon="rupee" onClick={startPay}>{t('company.receive')}</Button>}</>}>
      {pay && <div className="mb-4 grid gap-3 rounded-xl border border-brand/40 bg-brand-soft/40 p-4 sm:grid-cols-2">
        <FormField form={form} name="amountPaise" label={t('company.amountReceived')} check={amountCheck}>{p => <MoneyInput {...p} value={amount} onValue={setAmount} autoFocus />}</FormField>
        <FormField form={form} name="tdsPaise" label={t('company.tdsDeducted')} hint={t('company.tdsSuggest', { pct: (s!.tdsBp / 100).toString() })} check={tdsOk}>{p => <MoneyInput {...p} value={tds} onValue={setTds} />}</FormField>
        <Seg label={t('pay.mode')} value={mode} onChange={setMode} options={(['bank', 'upi', 'card', 'cash'] as const).map(m => ({ v: m, label: t(`pay.${m}`) }))} />
        <FormField form={form} name="reference" label={t('company.reference')} check={refOk}>{p => <TextInput {...p} value={ref} onValue={setRef} max={60} placeholder="NEFT / cheque no." />}</FormField>
        {err && <div className="sm:col-span-2"><Note tone="danger">{err}</Note></div>}
        <div className="flex gap-2 sm:col-span-2"><Button onClick={() => setPay(false)}>{t('common.cancel')}</Button><Button kind="primary" busy={busy} onClick={() => form.submit(receive)}>{t('company.record')}</Button></div>
      </div>}
      {s && <p className="mb-3 flex items-center gap-2 text-sm text-muted"><Icon name="phone" size={16} />{contactOf(s) || t('company.contactNone')}</p>}
      {s && <table className="w-full text-sm"><thead><tr className="border-b border-line text-left text-xs uppercase text-muted"><th className="py-2">{t('folio.date')}</th><th>{t('company.entry')}</th><th className="text-right">{t('folio.amount')}</th><th className="text-right">{t('company.balance')}</th></tr></thead>
        <tbody>{s.entries.map(e => <tr key={e.id} className="border-b border-line last:border-0">
          <td className="num py-2 text-muted">{fmtDay(new Date(Date.parse(e.at) + 330 * 60_000).toISOString().slice(0, 10), i18n.language)}</td>
          <td>{t(`company.kind.${e.kind}`)} {e.number && <span className="num text-muted">{e.number}</span>}{e.reference && <span className="text-muted"> · {e.reference}</span>}</td>
          <td className={`num text-right ${e.amountPaise < 0 ? 'text-vac' : ''}`}>{e.amountPaise < 0 ? `− ${inr(-e.amountPaise)}` : inr(e.amountPaise)}</td>
          <td className="num text-right">{inr(e.balancePaise)}</td></tr>)}</tbody></table>}
    </Modal>
  );
}

type Leak = { id: string; at: string | null; what: string; qty: number | null; amountPaise: number | null; reason: string | null; by: string | null; approvedBy: string | null; times: number | null; link?: ScreenLink };
/** S17's sections come first (unbilled KOTs are the #1 restaurant leak); their labels are under leaksDayEnd.* in the locales. */
const DAY_END_SECTIONS = ['unbilledKots', 'zeroClosed', 'earlyCheckouts'] as const;
const SECTIONS = ['cancelledFood', 'droppedOrders', 'reversals', 'discounts', 'creditNotes', 'restaurantRefunds', 'serviceChargeRemoved', 'reprints', 'cashShortages', 'emptyRoomsCleaned', 'roomMoves'] as const;

export function LeaksPanel({ me }: { me?: Me }) {
  const { t, i18n } = useTranslation();
  const [range, setRange] = useState<{ from: string; to: string } | null>(null);
  const q = useQuery({ queryKey: ['leaks', range], queryFn: () => api<{ from: string; to: string; sections: Record<string, Leak[]> }>(`/reports/leaks${range ? `?from=${range.from}&to=${range.to}` : ''}`) });
  if (q.isError) return <Note tone="danger">{errText(q.error)}</Note>;
  const d = q.data;
  return (
    <div>
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <input type="date" aria-label={t('billing.from')} value={range?.from ?? d?.from ?? ''} onChange={e => e.target.value && setRange(r => ({ from: e.target.value, to: r?.to ?? d?.to ?? e.target.value }))} className="min-h-10 rounded-lg border border-line bg-surface px-2" />
        <span className="text-muted">→</span>
        <input type="date" aria-label={t('billing.to')} value={range?.to ?? d?.to ?? ''} onChange={e => e.target.value && setRange(r => ({ from: r?.from ?? d?.from ?? e.target.value, to: e.target.value }))} className="min-h-10 rounded-lg border border-line bg-surface px-2" />
        <p className="text-sm text-muted">{t('leaks.sub')}</p>
      </div>
      {!d ? <p className="text-muted">{t('common.loading')}</p> : (
        <div className="grid gap-3 lg:grid-cols-2">{[...DAY_END_SECTIONS, ...SECTIONS].map(k => {
          const rows = d.sections[k] ?? [], label = (DAY_END_SECTIONS as readonly string[]).includes(k) ? 'leaksDayEnd' : 'leaks';
          const sum = rows.reduce((a, r) => a + Math.abs(r.amountPaise ?? 0), 0);
          return (
            <section key={k} className="rounded-2xl border border-line bg-surface shadow-card">
              <header className="flex items-center gap-2 px-4 pb-2 pt-3.5">
                <b className="flex-1">{t(`${label}.${k}`)}</b>
                <span className={`rounded-full px-2.5 py-0.5 text-xs font-bold ${rows.length ? 'bg-due-soft text-due' : 'bg-vac-soft text-vac'}`}>{rows.length}{sum ? ` · ${inr(sum)}` : ''}</span>
              </header>
              <p className="px-4 pb-2 text-xs text-muted">{t(`${label}.why.${k}`)}</p>
              {rows.length > 0 && <ul className="divide-y divide-line border-t border-line">{rows.slice(0, 12).map(r => { const to = me ? linkTo(r.link ?? null, me) : null; return (
                <li key={r.id} className="px-4 py-2 text-sm">
                  <div className="flex gap-2"><span className="flex-1">{r.qty ? `${r.qty} × ` : ''}{to ? <Link to={to} className="font-semibold text-brand underline-offset-2 hover:underline">{r.what}</Link> : r.what}{r.times ? ` · ${t('leaks.times', { count: r.times })}` : ''}</span>{r.amountPaise != null && <b className="num">{inr(Math.abs(r.amountPaise))}</b>}</div>
                  <small className="text-muted">{r.at ? `${fmtDay(new Date(Date.parse(r.at) + 330 * 60_000).toISOString().slice(0, 10), i18n.language)} ${fmtTime(r.at, i18n.language)}` : ''}{r.by ? ` · ${r.by}` : ''}{r.approvedBy && r.approvedBy !== r.by ? ` · ${t('leaks.approvedBy', { name: r.approvedBy })}` : ''}{r.reason ? ` · “${r.reason}”` : ''}</small>
                </li>); })}</ul>}
            </section>
          );
        })}</div>)}
    </div>
  );
}
