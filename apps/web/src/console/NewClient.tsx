/**
 * New client, in three steps: who they are (GSTIN checked, the state read from it), what they get (edition, plan,
 * trial or paid until), and the owner. The result is shown once: the owner's invite link to send on WhatsApp or copy,
 * and for the offline edition the activation key. From an enquiry, everything known is filled in already.
 */
import { useQuery } from '@tanstack/react-query';
import { typeMobile, checkDate, checkEmail, checkGstin, checkInvoicePrefix, checkMobile, checkPersonName, checkSlug, checkText, gstinState, isValidGstin, optional } from '@pahuna/domain';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { api, ApiError } from '../api';
import { Icon } from '../ui/Icon';
import { CodeInput, EmailInput, FormField, PhoneInput, TextInput, useForm } from '../ui/form';
import { Button, Field, Input, Note, Seg } from '../ui/kit';
import { addDaysIso, istDay, waLink, type Enquiry } from './data';
import { useAct } from './ClientPage';
import { CopyButton, PageHead, Panel, Select, ShownOnce } from './parts';

interface Form {
  name: string; legalName: string; address: string; city: string; gstin: string; regime: 'regular' | 'composition' | 'unregistered'; invoicePrefix: string; slug: string;
  mode: 'cloud' | 'local'; plan: 'rooms' | 'rest' | 'both'; trial: boolean; validUntil: string;
  ownerName: string; ownerMobile: string; ownerEmail: string;
}
interface Created { id: string; slug: string; url: string; inviteUrl: string; owner: { name: string; mobile: string }; activationKey: string | null }
const EMPTY: Form = { name: '', legalName: '', address: '', city: '', gstin: '', regime: 'unregistered', invoicePrefix: '', slug: '', mode: 'local', plan: 'rooms', trial: true,
  validUntil: addDaysIso(istDay(), 364), ownerName: '', ownerMobile: '', ownerEmail: '' };
const slugFrom = (s: string) => s.toLowerCase().replace(/^(hotel|the)\s+/, '').replace(/&/g, 'and').replace(/[^a-z0-9]+/g, '').slice(0, 24);
const prefixFrom = (s: string) => s.replace(/^(hotel|the)\s+/i, '').split(/\s+/).filter(Boolean).map(w => w[0]!.toUpperCase()).join('').replace(/[^A-Z]/g, '').slice(0, 3);

export function NewClient() {
  const { t } = useTranslation();
  const [sp] = useSearchParams(), nav = useNavigate();
  const enquiryId = Number(sp.get('enquiry')) || undefined;
  const enq = useQuery({ queryKey: ['console', 'enquiries', 'all'], queryFn: () => api<{ enquiries: Enquiry[] }>('/platform/enquiries'), enabled: !!enquiryId });
  const [f, setF] = useState<Form>(EMPTY), [step, setStep] = useState(1), [touched, setTouched] = useState<Record<string, boolean>>({});
  const [err, setErr] = useState(''), [busy, setBusy] = useState(false), [done, setDone] = useState<Created | null>(null);
  const act = useAct();
  const set = <K extends keyof Form>(k: K, v: Form[K]) => setF(x => ({ ...x, [k]: v }));

  // From an enquiry: the hotel, town, owner and what they asked for.
  useEffect(() => {
    const e = enq.data?.enquiries.find(x => x.id === enquiryId);
    if (!e) return;
    setF(x => ({ ...x, name: e.hotel, legalName: e.hotel, city: e.city, slug: slugFrom(e.hotel), invoicePrefix: prefixFrom(e.hotel), plan: e.wants,
      mode: e.edition === 'online' ? 'cloud' : 'local', ownerName: e.name, ownerMobile: typeMobile(e.phone), ownerEmail: e.email ?? '' }));
  }, [enq.data, enquiryId]);

  const form = useForm(), [slugTaken, setSlugTaken] = useState('');
  const gst = f.gstin.trim().toUpperCase(), state = gst && isValidGstin(gst) ? gstinState(gst) : null;
  /** Cross-field: a business with a GSTIN can't be unregistered (the API says the same). */
  const regimeProblem = f.regime === 'unregistered' && gst ? t('cn.new.gstinRegime') : null;
  const chk = {
    name: checkText(f.name, 80, 2), legalName: checkText(f.legalName, 120, 2), address: checkText(f.address, 300), city: checkText(f.city, 80),
    gstin: f.regime === 'unregistered' ? optional(checkGstin)(gst) : checkGstin(gst),
    invoicePrefix: checkInvoicePrefix(f.invoicePrefix), slug: checkSlug(f.slug), validUntil: checkDate(f.validUntil),
    ownerName: checkPersonName(f.ownerName, 60), ownerMobile: checkMobile(f.ownerMobile), ownerEmail: optional(checkEmail)(f.ownerEmail),
  };
  // One form for the wizard: only the fields of the step on screen are checked, so Next checks that step.
  const next = () => form.submit(() => { if (step === 1 && regimeProblem) return; setStep(step + 1); });
  const create = async () => {
    if (!chk.ownerMobile.ok || !chk.ownerName.ok || !chk.ownerEmail.ok) return;
    setBusy(true); setErr(''); setSlugTaken('');
    try {
      const r = await act<Created>('/platform/clients', {
        slug: f.slug, name: f.name.trim(), legalName: f.legalName.trim(), address: f.address.trim(), city: f.city.trim(), gstin: gst, regime: f.regime, invoicePrefix: f.invoicePrefix,
        mode: f.mode, plan: f.plan, trialDays: f.trial ? 7 : 0, ...(f.trial ? {} : { validUntil: f.validUntil }),
        owner: { name: chk.ownerName.value, mobile: chk.ownerMobile.value, email: chk.ownerEmail.value }, ...(enquiryId ? { enquiryId } : {}),
      });
      setDone(r);
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
      form.fromServer(e);
      if (e instanceof ApiError) {
        const fields = (e.extra.fields ?? {}) as Record<string, string>;
        if (e.code === 'slug_taken') setSlugTaken(e.message);
        if (e.code === 'slug_taken' || ['name', 'legalName', 'address', 'city', 'gstin', 'invoicePrefix', 'slug'].some(k => fields[k])) setStep(1);
        else if (fields.validUntil) setStep(2);
      }
    } finally { setBusy(false); }
  };

  if (done) return <Done c={done} f={f} />;
  const steps = ['identity', 'plan', 'owner'];
  return (
    <>
      <nav className="mb-2 text-sm"><Link to="/clients" className="text-muted hover:text-brand">← {t('cn.nav.clients')}</Link></nav>
      <PageHead title={t('cn.newClient')} sub={enquiryId ? t('cn.new.fromEnquiry') : t('cn.new.sub')} />
      <ol className="mb-5 flex flex-wrap gap-2" aria-label={t('cn.new.steps')}>
        {steps.map((s, i) => <li key={s} aria-current={step === i + 1 ? 'step' : undefined}
          className={`flex items-center gap-2 rounded-full border px-3 py-1.5 text-sm font-semibold ${step === i + 1 ? 'border-brand bg-brand-soft' : step > i + 1 ? 'border-line text-ink' : 'border-line text-muted'}`}>
          <span className={`grid size-6 place-items-center rounded-full text-xs ${step > i + 1 ? 'bg-brand text-white' : 'bg-surface-3'}`}>{step > i + 1 ? <Icon name="check" size={14} /> : i + 1}</span>{t(`cn.new.step.${s}`)}</li>)}
      </ol>
      <div className="max-w-3xl">
        {step === 1 && <Panel title={t('cn.new.step.identity')}>
          <div className="grid gap-4 sm:grid-cols-2">
            <FormField form={form} name="name" label={t('cn.id.name')} check={chk.name}>{p => <TextInput {...p} value={f.name} max={80} autoComplete="organization" autoFocus
              onValue={v => setF(x => ({ ...x, name: v, slug: touched.slug ? x.slug : slugFrom(v), invoicePrefix: touched.invoicePrefix ? x.invoicePrefix : prefixFrom(v), legalName: touched.legalName ? x.legalName : v }))} />}</FormField>
            <FormField form={form} name="legalName" label={t('cn.id.legalName')} hint={t('cn.new.legalHint')} check={chk.legalName}>{p => <TextInput {...p} value={f.legalName} max={120} autoComplete="off"
              onValue={v => { setTouched(x => ({ ...x, legalName: true })); set('legalName', v); }} />}</FormField>
            <div className="sm:col-span-2"><FormField form={form} name="address" label={t('cn.id.address')} check={chk.address}>{p => <TextInput {...p} value={f.address} onValue={v => set('address', v)} max={300} autoComplete="street-address" />}</FormField></div>
            <FormField form={form} name="city" label={t('cn.id.city')} check={chk.city}>{p => <TextInput {...p} value={f.city} onValue={v => set('city', v)} max={80} autoComplete="address-level2" />}</FormField>
            <FormField form={form} name="gstin" label={t('cn.id.gstin')} hint={state ? t('cn.new.state', { state: state.name }) : t('cn.new.gstinHint')} check={chk.gstin}>
              {p => <CodeInput {...p} length={15} value={f.gstin} className="font-mono"
                onValue={v => setF(x => ({ ...x, gstin: v, regime: v && x.regime === 'unregistered' ? 'regular' : !v ? 'unregistered' : x.regime }))} />}</FormField>
            <Field label={t('cn.id.regime')}>{id => <Select id={id} value={f.regime} onChange={v => set('regime', v as Form['regime'])} options={['regular', 'composition', 'unregistered'].map(r => ({ v: r, label: t(`cn.regime.${r}`) }))} />}</Field>
            <FormField form={form} name="invoicePrefix" label={t('cn.id.prefix')} hint={t('cn.new.prefixHint')} check={chk.invoicePrefix}>{p => <TextInput {...p} value={f.invoicePrefix} max={5} autoComplete="off" autoCapitalize="characters" className="font-mono uppercase"
              onValue={v => { setTouched(x => ({ ...x, invoicePrefix: true })); set('invoicePrefix', v.toUpperCase().replace(/[^A-Z]/g, '')); }} />}</FormField>
            <div className="sm:col-span-2"><FormField form={form} name="slug" label={t('cn.new.address')} hint={t('cn.new.slugHint')} check={slugTaken ? null : chk.slug}>{p => (
              <div className="flex items-center overflow-hidden rounded-lg border border-line focus-within:border-brand">
                <TextInput {...p} value={f.slug} max={30} autoComplete="off" autoCapitalize="none" spellCheck={false} className="!rounded-none !border-0 font-mono"
                  onValue={v => { setTouched(x => ({ ...x, slug: true })); setSlugTaken(''); set('slug', v.toLowerCase().replace(/[^a-z0-9-]/g, '')); }} />
                <span className="whitespace-nowrap bg-surface-2 px-3 py-2.5 text-sm text-muted">.cynatech.in</span>
              </div>)}</FormField></div>
          </div>
          {slugTaken && <div className="mt-3"><Note tone="danger">{slugTaken}</Note></div>}
          {regimeProblem && <div className="mt-3"><Note tone="warn">{regimeProblem}</Note></div>}
          <div className="mt-5 flex justify-end"><Button kind="primary" onClick={next}>{t('cn.next')}</Button></div>
        </Panel>}

        {step === 2 && <Panel title={t('cn.new.step.plan')}>
          <div className="flex flex-col gap-5">
            <Field label={t('cn.f.edition')} hint={t(f.mode === 'local' ? 'cn.new.localHint' : 'cn.new.cloudHint')}>{() => <Seg label={t('cn.f.edition')} value={f.mode} onChange={v => set('mode', v)}
              options={[{ v: 'local', label: <><Icon name="monitor" size={16} />{t('cn.new.local')}</> }, { v: 'cloud', label: <><Icon name="cloud" size={16} />{t('cn.new.cloud')}</> }]} />}</Field>
            <Field label={t('cn.col.plan')} hint={t('cn.new.planHint')}>{() => <Seg label={t('cn.col.plan')} value={f.plan} onChange={v => set('plan', v)} options={['rooms', 'rest', 'both'].map(p => ({ v: p as Form['plan'], label: t(`cn.plan.${p}`) }))} />}</Field>
            <Field label={t('cn.new.start')}>{() => <Seg label={t('cn.new.start')} value={f.trial ? 'trial' : 'paid'} onChange={v => set('trial', v === 'trial')}
              options={[{ v: 'trial', label: t('cn.new.trial7') }, { v: 'paid', label: t('cn.new.paid') }]} />}</Field>
            {!f.trial && <FormField form={form} name="validUntil" label={t('cn.new.paidUntil')} hint={t('cn.new.paidHint')} check={chk.validUntil}>{p => <Input {...p} type="date" value={f.validUntil} min={istDay()} onChange={e => e.target.value && set('validUntil', e.target.value)} className="w-48" />}</FormField>}
            {f.trial && <Note>{t('cn.new.trialNote')}</Note>}
          </div>
          <div className="mt-5 flex justify-between"><Button onClick={() => setStep(1)}>{t('common.back')}</Button><Button kind="primary" onClick={next}>{t('cn.next')}</Button></div>
        </Panel>}

        {step === 3 && <Panel title={t('cn.new.step.owner')}>
          <div className="grid gap-4 sm:grid-cols-2">
            <FormField form={form} name="owner.name" label={t('cn.new.ownerName')} check={chk.ownerName}>{p => <TextInput {...p} value={f.ownerName} onValue={v => set('ownerName', v)} max={60} autoComplete="off" autoFocus />}</FormField>
            <FormField form={form} name="owner.mobile" label={t('cn.new.ownerMobile')} hint={t('cn.new.mobileHint')} check={chk.ownerMobile}>{p => <PhoneInput {...p} value={f.ownerMobile} onValue={v => set('ownerMobile', v)} autoComplete="off" />}</FormField>
            <FormField form={form} name="owner.email" label={t('cn.new.ownerEmail')} hint={t('cn.optional')} check={chk.ownerEmail}>{p => <EmailInput {...p} value={f.ownerEmail} onValue={v => set('ownerEmail', v)} autoComplete="off" />}</FormField>
          </div>
          <div className="mt-4 rounded-xl bg-surface-2 p-3.5 text-sm">
            <p className="mb-1 font-semibold">{t('cn.new.check')}</p>
            <p>{f.name} · {f.legalName}{state ? ` · ${state.name}` : ''} · <code>{f.slug}.cynatech.in</code></p>
            <p>{t(f.mode === 'local' ? 'cn.new.local' : 'cn.new.cloud')} · {t(`cn.plan.${f.plan}`)} · {f.trial ? t('cn.new.trial7') : t('cn.new.paidUntilDate', { date: f.validUntil })}</p>
          </div>
          {err && <div className="mt-3"><Note tone="danger">{err}</Note></div>}
          <div className="mt-5 flex justify-between"><Button onClick={() => setStep(2)}>{t('common.back')}</Button><Button kind="primary" busy={busy} onClick={() => form.submit(create)}>{t('cn.new.create')}</Button></div>
        </Panel>}
      </div>
      <p className="mt-4 text-sm"><button type="button" className="text-muted hover:text-brand" onClick={() => void nav('/clients')}>{t('common.cancel')}</button></p>
    </>
  );
}

function Done({ c, f }: { c: Created; f: Form }) {
  const { t } = useTranslation();
  const msg = t('cn.wa.welcome', { name: c.owner.name, hotel: f.name, url: c.inviteUrl, key: c.activationKey ?? '' });
  const text = c.activationKey ? `${msg}\n${t('cn.wa.welcomeKey', { key: c.activationKey })}` : msg;
  return (
    <>
      <PageHead title={t('cn.new.created', { name: f.name })} sub={c.url} />
      <div className="flex max-w-2xl flex-col gap-4">
        <Note tone="warn">{t('cn.new.onceOnly')}</Note>
        <Panel title={t('cn.new.invite')} icon="user">
          <p className="mb-2 text-sm text-muted">{t('cn.new.inviteNote', { name: c.owner.name })}</p>
          <ShownOnce label={t('cn.people.link')} value={c.inviteUrl} mono={false} />
        </Panel>
        {c.activationKey && <Panel title={t('cn.new.keyTitle')} icon="key">
          <ShownOnce label={t('cn.new.key')} value={c.activationKey} />
          <p className="mt-2 text-sm text-muted">{t('cn.new.keyNote')}</p>
        </Panel>}
        <div className="flex flex-wrap gap-2">
          <a className="btn-primary inline-flex min-h-10 items-center gap-2 rounded-[10px] px-4 font-semibold" target="_blank" rel="noopener noreferrer" href={waLink(c.owner.mobile, text)}>
            <Icon name="chat" size={18} />{t('cn.wa.sendTo', { mobile: c.owner.mobile })}</a>
          <CopyButton text={text} label={t('cn.wa.copyMessage')} />
          <Link to={`/clients/${c.id}`} className="inline-flex min-h-10 items-center gap-2 rounded-[10px] border border-line px-4 font-semibold hover:bg-surface-2">{t('cn.new.openClient')}</Link>
        </div>
      </div>
    </>
  );
}
