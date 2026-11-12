/**
 * New client, in three steps: who they are (GSTIN checked, the state read from it), what they get (edition, plan,
 * trial or paid until), and the owner. The result is shown once: the owner's invite link to send on WhatsApp or copy,
 * and for the offline edition the activation key. From an enquiry, everything known is filled in already.
 */
import { useQuery } from '@tanstack/react-query';
import { gstinState, isValidGstin, isValidSlug, normaliseMobile } from '@pahuna/domain';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { api, ApiError } from '../api';
import { Icon } from '../ui/Icon';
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
  const [errs, setErrs] = useState<Record<string, string>>({}), [err, setErr] = useState(''), [busy, setBusy] = useState(false), [done, setDone] = useState<Created | null>(null);
  const act = useAct();
  const set = <K extends keyof Form>(k: K, v: Form[K]) => setF(x => ({ ...x, [k]: v }));

  // From an enquiry: the hotel, town, owner and what they asked for.
  useEffect(() => {
    const e = enq.data?.enquiries.find(x => x.id === enquiryId);
    if (!e) return;
    setF(x => ({ ...x, name: e.hotel, legalName: e.hotel, city: e.city, slug: slugFrom(e.hotel), invoicePrefix: prefixFrom(e.hotel), plan: e.wants,
      mode: e.edition === 'online' ? 'cloud' : 'local', ownerName: e.name, ownerMobile: e.phone, ownerEmail: e.email ?? '' }));
  }, [enq.data, enquiryId]);

  const gst = f.gstin.trim().toUpperCase(), gstOk = !gst || isValidGstin(gst), state = gst && isValidGstin(gst) ? gstinState(gst) : null;
  const local: Record<string, string | null> = {
    name: f.name.trim().length < 2 ? t('cn.new.need') : null,
    legalName: f.legalName.trim().length < 2 ? t('cn.new.need') : null,
    gstin: !gstOk ? t('cn.new.gstinBad') : f.regime !== 'unregistered' && !gst ? t('cn.new.gstinNeeded') : f.regime === 'unregistered' && gst ? t('cn.new.gstinRegime') : null,
    invoicePrefix: !/^[A-Z]{1,5}$/.test(f.invoicePrefix) ? t('cn.new.prefixHint') : null,
    slug: !isValidSlug(f.slug) ? t('cn.new.slugHint') : null,
    ownerName: f.ownerName.trim().length < 2 ? t('cn.new.need') : null,
    ownerMobile: !normaliseMobile(f.ownerMobile) ? t('cn.new.mobileBad') : null,
  };
  const stepFields: Record<number, string[]> = { 1: ['name', 'legalName', 'gstin', 'invoicePrefix', 'slug'], 2: [], 3: ['ownerName', 'ownerMobile'] };
  const problem = (k: string) => (touched[k] || errs[k] ? errs[k] ?? local[k] : null) ?? undefined;
  const next = () => {
    const bad = stepFields[step]!.filter(k => local[k]);
    setTouched(x => ({ ...x, ...Object.fromEntries(stepFields[step]!.map(k => [k, true])) }));
    if (!bad.length) setStep(step + 1);
  };
  const create = async () => {
    if (stepFields[3]!.some(k => local[k])) { setTouched(x => ({ ...x, ownerName: true, ownerMobile: true })); return; }
    setBusy(true); setErr(''); setErrs({});
    try {
      const r = await act<Created>('/platform/clients', {
        slug: f.slug, name: f.name.trim(), legalName: f.legalName.trim(), address: f.address.trim(), city: f.city.trim(), gstin: gst, regime: f.regime, invoicePrefix: f.invoicePrefix,
        mode: f.mode, plan: f.plan, trialDays: f.trial ? 7 : 0, ...(f.trial ? {} : { validUntil: f.validUntil }),
        owner: { name: f.ownerName.trim(), mobile: f.ownerMobile, email: f.ownerEmail.trim() }, ...(enquiryId ? { enquiryId } : {}),
      });
      setDone(r);
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
      if (e instanceof ApiError) {
        const fields = (e.extra.fields ?? {}) as Record<string, string>, map: Record<string, string> = { 'owner.mobile': 'ownerMobile', 'owner.name': 'ownerName' };
        setErrs({ ...Object.fromEntries(Object.entries(fields).map(([k, v]) => [map[k] ?? k, v])), ...(e.code === 'slug_taken' ? { slug: e.message } : {}) });
        if (e.code === 'slug_taken' || ['name', 'legalName', 'gstin', 'invoicePrefix', 'slug'].some(k => fields[k])) setStep(1);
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
            <Field label={t('cn.id.name')} error={problem('name')}>{id => <Input id={id} value={f.name} onBlur={() => setTouched(x => ({ ...x, name: true }))} maxLength={80} invalid={!!problem('name')}
              onChange={e => { const v = e.target.value; setF(x => ({ ...x, name: v, slug: touched.slug ? x.slug : slugFrom(v), invoicePrefix: touched.invoicePrefix ? x.invoicePrefix : prefixFrom(v), legalName: touched.legalName ? x.legalName : v })); }} autoFocus />}</Field>
            <Field label={t('cn.id.legalName')} hint={t('cn.new.legalHint')} error={problem('legalName')}>{id => <Input id={id} value={f.legalName} onChange={e => { setTouched(x => ({ ...x, legalName: true })); set('legalName', e.target.value); }} maxLength={120} />}</Field>
            <div className="sm:col-span-2"><Field label={t('cn.id.address')}>{id => <Input id={id} value={f.address} onChange={e => set('address', e.target.value)} maxLength={300} />}</Field></div>
            <Field label={t('cn.id.city')}>{id => <Input id={id} value={f.city} onChange={e => set('city', e.target.value)} maxLength={80} />}</Field>
            <Field label={t('cn.id.gstin')} hint={state ? t('cn.new.state', { state: state.name }) : t('cn.new.gstinHint')} error={problem('gstin')}>
              {id => <Input id={id} value={f.gstin} maxLength={15} className="font-mono uppercase" invalid={!!problem('gstin')} onBlur={() => setTouched(x => ({ ...x, gstin: true }))}
                onChange={e => { const v = e.target.value.toUpperCase().replace(/\s/g, ''); setF(x => ({ ...x, gstin: v, regime: v && x.regime === 'unregistered' ? 'regular' : !v ? 'unregistered' : x.regime })); }} />}</Field>
            <Field label={t('cn.id.regime')}>{id => <Select id={id} value={f.regime} onChange={v => set('regime', v as Form['regime'])} options={['regular', 'composition', 'unregistered'].map(r => ({ v: r, label: t(`cn.regime.${r}`) }))} />}</Field>
            <Field label={t('cn.id.prefix')} hint={t('cn.new.prefixHint')} error={problem('invoicePrefix')}>{id => <Input id={id} value={f.invoicePrefix} maxLength={5} className="font-mono uppercase"
              onChange={e => { setTouched(x => ({ ...x, invoicePrefix: true })); set('invoicePrefix', e.target.value.toUpperCase().replace(/[^A-Z]/g, '')); }} />}</Field>
            <div className="sm:col-span-2"><Field label={t('cn.new.address')} hint={t('cn.new.slugHint')} error={problem('slug')}>{id => (
              <div className="flex items-center overflow-hidden rounded-lg border border-line focus-within:border-brand">
                <Input id={id} value={f.slug} onChange={e => { setTouched(x => ({ ...x, slug: true })); set('slug', e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, '')); }} maxLength={30} className="!rounded-none !border-0 font-mono" />
                <span className="whitespace-nowrap bg-surface-2 px-3 py-2.5 text-sm text-muted">.cynatech.in</span>
              </div>)}</Field></div>
          </div>
          <div className="mt-5 flex justify-end"><Button kind="primary" onClick={next}>{t('cn.next')}</Button></div>
        </Panel>}

        {step === 2 && <Panel title={t('cn.new.step.plan')}>
          <div className="flex flex-col gap-5">
            <Field label={t('cn.f.edition')} hint={t(f.mode === 'local' ? 'cn.new.localHint' : 'cn.new.cloudHint')}>{() => <Seg label={t('cn.f.edition')} value={f.mode} onChange={v => set('mode', v)}
              options={[{ v: 'local', label: <><Icon name="monitor" size={16} />{t('cn.new.local')}</> }, { v: 'cloud', label: <><Icon name="cloud" size={16} />{t('cn.new.cloud')}</> }]} />}</Field>
            <Field label={t('cn.col.plan')} hint={t('cn.new.planHint')}>{() => <Seg label={t('cn.col.plan')} value={f.plan} onChange={v => set('plan', v)} options={['rooms', 'rest', 'both'].map(p => ({ v: p as Form['plan'], label: t(`cn.plan.${p}`) }))} />}</Field>
            <Field label={t('cn.new.start')}>{() => <Seg label={t('cn.new.start')} value={f.trial ? 'trial' : 'paid'} onChange={v => set('trial', v === 'trial')}
              options={[{ v: 'trial', label: t('cn.new.trial7') }, { v: 'paid', label: t('cn.new.paid') }]} />}</Field>
            {!f.trial && <Field label={t('cn.new.paidUntil')} hint={t('cn.new.paidHint')}>{id => <Input id={id} type="date" value={f.validUntil} min={istDay()} onChange={e => e.target.value && set('validUntil', e.target.value)} className="w-48" />}</Field>}
            {f.trial && <Note>{t('cn.new.trialNote')}</Note>}
          </div>
          <div className="mt-5 flex justify-between"><Button onClick={() => setStep(1)}>{t('common.back')}</Button><Button kind="primary" onClick={next}>{t('cn.next')}</Button></div>
        </Panel>}

        {step === 3 && <Panel title={t('cn.new.step.owner')}>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label={t('cn.new.ownerName')} error={problem('ownerName')}>{id => <Input id={id} value={f.ownerName} onChange={e => set('ownerName', e.target.value)} onBlur={() => setTouched(x => ({ ...x, ownerName: true }))} maxLength={60} autoFocus />}</Field>
            <Field label={t('cn.new.ownerMobile')} hint={t('cn.new.mobileHint')} error={problem('ownerMobile')}>{id => <Input id={id} value={f.ownerMobile} inputMode="tel" onChange={e => set('ownerMobile', e.target.value)} onBlur={() => setTouched(x => ({ ...x, ownerMobile: true }))} className="num" />}</Field>
            <Field label={t('cn.new.ownerEmail')} hint={t('cn.optional')}>{id => <Input id={id} type="email" value={f.ownerEmail} onChange={e => set('ownerEmail', e.target.value)} maxLength={120} />}</Field>
          </div>
          <div className="mt-4 rounded-xl bg-surface-2 p-3.5 text-sm">
            <p className="mb-1 font-semibold">{t('cn.new.check')}</p>
            <p>{f.name} · {f.legalName}{state ? ` · ${state.name}` : ''} · <code>{f.slug}.cynatech.in</code></p>
            <p>{t(f.mode === 'local' ? 'cn.new.local' : 'cn.new.cloud')} · {t(`cn.plan.${f.plan}`)} · {f.trial ? t('cn.new.trial7') : t('cn.new.paidUntilDate', { date: f.validUntil })}</p>
          </div>
          {err && <div className="mt-3"><Note tone="danger">{err}</Note></div>}
          <div className="mt-5 flex justify-between"><Button onClick={() => setStep(2)}>{t('common.back')}</Button><Button kind="primary" busy={busy} onClick={() => void create()}>{t('cn.new.create')}</Button></div>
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
