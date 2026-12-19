/**
 * Sign-in for this web address (or this computer, in the offline edition). Always dark: aurora, stars, the ridge.
 * A wrong PC clock or an expiring licence is shown here, before anyone signs in, so it is fixed first.
 */
import { checkPassword, isResetCodeShape, parseLoginId, showMobile, typeEmail, typeMobile } from '@pahuna/domain';
import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { useLocation, useNavigate } from 'react-router';
import { api, ApiError, type Me, type Site } from '../api';
import { homePath } from '../areas';
import { setLang } from '../i18n';
import { useSignedIn, useSite } from '../session';
import { FormField, useForm } from '../ui/form';
import { Icon } from '../ui/Icon';
import { Button, Field, Input, Note, Rich, PasswordInput } from '../ui/kit';
import { sameAs } from './Invite';

export function AuthFrame({ children, aside }: { children: ReactNode; aside?: ReactNode }) {
  const { t, i18n } = useTranslation();
  return (
    <div className="dark auth-bg relative isolate flex min-h-full items-center justify-center overflow-hidden px-4 py-16 text-[#E8EAF7]">
      <div className="aurora pointer-events-none absolute inset-0 -z-10" aria-hidden="true"><i className="a1" /><i className="a2" /><i className="a3" /></div>
      <div className="auth-grid auth-stars pointer-events-none absolute inset-0 -z-10" aria-hidden="true" />
      <svg className="pointer-events-none absolute inset-x-0 bottom-0 -z-10 h-40 w-full" viewBox="0 0 1440 160" preserveAspectRatio="none" aria-hidden="true">
        <path d="M0 160V96l90-28 70 18 110-52 90 38 80-22 120 46 100-60 130 58 90-24 110 32 120-66 110 50 90-20 130 40V160z" fill="#111435" />
        <path d="M0 160v-30l120-22 100 16 140-34 120 30 150-26 130 22 160-38 130 32 140-20 150 30 100-8V160z" fill="#0A0C22" />
      </svg>
      <button type="button" onClick={() => setLang(i18n.language === 'hi' ? 'en' : 'hi')} aria-label={t('common.languageLabel')}
        className="absolute right-4 top-4 min-h-10 rounded-lg border border-white/20 bg-white/5 px-3.5 text-sm font-semibold hover:bg-white/10">{t('common.language')}</button>
      {aside
        ? <div className="grid w-full max-w-[1100px] items-center gap-12 lg:grid-cols-[minmax(0,1fr)_420px] xl:gap-20">
            <div className="hidden lg:block">{aside}</div>
            <div className="mx-auto w-full max-w-[420px]">{children}</div>
          </div>
        : <div className="w-full max-w-[420px]">{children}</div>}
    </div>
  );
}

const POINTS = [
  { icon: 'bed', key: 'rooms' }, { icon: 'utensils', key: 'restaurant' }, { icon: 'receipt', key: 'gst' }, { icon: 'shield', key: 'safe' },
] as const;
const TIPS = 5;

/**
 * The left half of the sign-in page on a laptop or PC: what the software does, and a tip that changes every few seconds.
 * Hidden on phones, where the sign-in card is all there is room for. White label: "Pahuna" in these texts becomes the
 * client's name (i18n post-processor), and the Pahuna mark is left out.
 */
function SignInAside({ site }: { site: Site }) {
  const { t } = useTranslation();
  const [tip, setTip] = useState(() => Math.floor(Math.random() * TIPS));
  useEffect(() => {
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const id = setInterval(() => setTip(n => (n + 1) % TIPS), 7000);
    return () => clearInterval(id);
  }, []);
  return (
    <section aria-label={t('auth.aside.label')} className="max-w-[560px]">
      <p className="mb-5 inline-flex items-center gap-2 rounded-full border border-white/15 bg-white/5 px-3 py-1 text-sm text-[#C9C6F5]">
        {!site.brand && <img src="/mark.svg" alt="" className="size-4" />}{t(site.cloudCopy ? 'auth.aside.tagCopy' : site.mode === 'local' ? 'auth.aside.tagLocal' : 'auth.aside.tagCloud')}</p>
      <h2 className="text-[40px] font-extrabold leading-[1.1] tracking-tight text-white">{t('auth.aside.title')}</h2>
      <p className="mt-4 text-lg text-[#B9BDDD]">{t('auth.aside.sub')}</p>
      <ul className="mt-8 grid gap-4 sm:grid-cols-2">
        {POINTS.map(x => <li key={x.key} className="glass flex gap-3 rounded-2xl p-4">
          <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-[var(--brand-strong)]/25 text-white"><Icon name={x.icon} size={20} /></span>
          <span className="min-w-0"><b className="block text-white">{t(`auth.aside.${x.key}`)}</b><small className="block text-sm leading-snug text-[#A6ABCB]">{t(`auth.aside.${x.key}Sub`)}</small></span>
        </li>)}
      </ul>
      <div className="mt-8 flex items-start gap-3 rounded-2xl border border-white/10 bg-white/[.04] p-4" aria-live="polite">
        <Icon name="sparkle" size={20} className="mt-0.5 shrink-0 text-[#F0C36A]" />
        <p className="text-sm text-[#D5D7EE]"><b className="text-white">{t('auth.aside.tip')}</b> {t(`auth.aside.tips.${tip}`)}</p>
      </div>
    </section>
  );
}

export function PropertyMark({ site }: { site: Pick<Site, 'name' | 'logoUrl'> }) {
  const initials = site.name.split(/\s+/).filter(w => !/^(hotel|the)$/i.test(w)).slice(0, 2).map(w => w[0]).join('').toUpperCase();
  return site.logoUrl
    ? <img src={site.logoUrl} alt="" className="size-14 rounded-2xl bg-white object-contain p-1" />
    : <div className="grid size-14 place-items-center rounded-2xl bg-[#E9E6FF] text-lg font-extrabold text-[#3B32B8]" aria-hidden="true">{initials || 'P'}</div>;
}

/** A mobile number as people say it: 98370 10001. Emails stay as they are. */
export const showLoginId = (id: string) => (/^\d{10}$/.test(id) ? `${id.slice(0, 5)} ${id.slice(5)}` : id);

/** The public demo (demo.cynatech.in): who to sign in as. A tap fills the form; Sign in still has to be pressed. */
function DemoLogins({ demo, lang, onPick }: { demo: NonNullable<Site['demo']>; lang: string; onPick: (l: NonNullable<Site['demo']>['logins'][number]) => void }) {
  const { t } = useTranslation();
  return (
    <section className="glass mt-4 rounded-2xl p-5" aria-labelledby="demo-title">
      <h2 id="demo-title" className="font-bold text-white">{t('demo.signInTitle')}</h2>
      <p className="mb-3 text-sm text-[#F3E3C8]">{t('demo.wiped')}</p>
      <ul className="flex flex-col gap-1.5">
        {demo.logins.map(l => <li key={l.id}>
          <button type="button" onClick={() => onPick(l)} className="flex min-h-11 w-full items-center gap-3 rounded-lg border border-white/10 bg-white/5 px-3 text-left text-sm hover:bg-white/10">
            <span className="min-w-0 flex-1"><b className="block truncate text-white">{l.roleName[lang === 'hi' ? 'hi' : 'en']}</b><small className="block truncate text-[#A6ABCB]">{l.name}</small></span>
            <span className="font-mono text-xs text-[#C9C6F5]">{showLoginId(l.id)}</span>
          </button></li>)}
      </ul>
      <p className="mt-3 text-xs text-[#A6ABCB]">{t('demo.password', { password: demo.password })}</p>
    </section>
  );
}

const when = (iso: string | undefined, lang: string) => (iso ? new Intl.DateTimeFormat(lang === 'hi' ? 'hi-IN' : 'en-IN', { day: 'numeric', month: 'short', year: 'numeric' }).format(new Date(iso)) : '');

export function SignIn() {
  const { t, i18n } = useTranslation();
  const site = useSite(), signedIn = useSignedIn(), nav = useNavigate(), loc = useLocation();
  const [id, setId] = useState(''), [pw, setPw] = useState(''), [show, setShow] = useState(false);
  const [err, setErr] = useState<{ id?: string; pw?: string; form?: string }>({}), [busy, setBusy] = useState(false), [shake, setShake] = useState(0);
  const [resetting, setResetting] = useState(false), [ask, setAsk] = useState<null | 'confirm' | 'sending' | 'sent'>(null);
  const sendAsk = () => { setAsk('sending'); api('/auth/owner-reset-request', { method: 'POST' }).then(() => setAsk('sent')).catch(e => { setAsk(null); setErr({ form: e instanceof ApiError ? e.message : String(e) }); }); };
  const f = useForm();

  if (site.isPending) return <AuthFrame><p className="text-center text-[#A6ABCB]">{t('common.loading')}</p></AuthFrame>;
  if (site.isError) {
    const noSite = site.error instanceof ApiError && site.error.code === 'no_property';
    return <AuthFrame><div className="glass rounded-2xl p-7 text-center"><Icon name="alert" size={28} className="mx-auto mb-3 text-[#F0A64A]" />
      <p>{t(noSite ? 'auth.noSite' : 'auth.unreachable')}</p>{!noSite && <Button className="mt-4" onClick={() => void site.refetch()}>{t('common.retry')}</Button>}</div></AuthFrame>;
  }
  const s = site.data, local = s.mode === 'local' && !s.cloudCopy, emailOnly = !s.signIn.includes('mobile'), lang = i18n.language;

  // The same rule as the API's LoginInput: a 10-digit mobile (6–9 first) or a complete email; the offline PC: email only.
  const parsed = parseLoginId(id);
  const idErr = f.error('id', parsed && (!emailOnly || parsed.kind === 'email') ? { ok: true, value: id } : { ok: false, code: 'required' }) ? t(emailOnly ? 'auth.badIdLocal' : 'auth.badId') : err.id ?? null;
  const pwErr = f.error('password', pw ? { ok: true, value: pw } : { ok: false, code: 'required' }) ? t('auth.noPassword') : err.pw ?? null;
  const save = async () => {
    setBusy(true); setErr({});
    try {
      const me = await api<Me>('/auth/login', { method: 'POST', body: { id, password: pw } });
      signedIn(me);
      const from = (loc.state as { from?: string } | null)?.from;
      void nav(from && from !== '/login' ? from : homePath(me), { replace: true });
    } catch (e) {
      setErr({ form: e instanceof ApiError ? (e.code === 'invalid_credentials' ? t('auth.wrong') : e.message) : String(e) }); setShake(n => n + 1); setPw('');
    } finally { setBusy(false); }
  };
  // No shake on a field error: the form would be re-created and focus would leave the field that needs fixing.
  const submit = (e: FormEvent) => { e.preventDefault(); f.submit(save); };
  /** Digits are a mobile number (kept to 10, shown 98370 10001); a letter or @ makes it an email (no spaces). */
  const typeId = (raw: string) => (/[a-z@]/i.test(raw) ? typeEmail(raw) : showMobile(typeMobile(raw)));

  if (resetting) return <AuthFrame aside={<SignInAside site={s} />}><PcReset site={s} onBack={() => setResetting(false)} /></AuthFrame>;
  return (
    <AuthFrame aside={<SignInAside site={s} />}>
      <form onSubmit={submit} noValidate key={shake} className={`glass rounded-2xl p-7 shadow-2xl ${shake ? 'shake' : ''}`}>
        <div className="mb-6 flex items-center gap-4">
          <PropertyMark site={s} />
          <div><h1 className="text-2xl font-bold text-white">{t('auth.title')}</h1>
            <p className="text-[#A6ABCB]">{t(s.cloudCopy ? 'auth.toCopy' : local ? 'auth.toLocal' : 'auth.to', { name: s.name })}</p></div>
        </div>
        <div className="mb-5 flex flex-col gap-3">
          {s.clock && s.clock.state !== 'ok' && <Note tone="warn" icon="clock"><span className="text-[#F3E3C8]"><Rich text={t(`clock.${s.clock.state}`, {
            pc: when(s.clock.pcTime, lang), good: when(s.clock.state === 'ahead' ? s.clock.realTime : s.clock.notBefore, lang) })} /></span></Note>}
          {s.licence?.state === 'grace' && <Note tone="warn"><span className="text-[#F3E3C8]">{t('licence.grace', { count: s.licence.daysLeft })}</span></Note>}
          {s.licence?.state === 'expired' && <Note tone="danger"><span className="text-[#F8D4D0]">{t('licence.expired')}</span></Note>}
          {s.cloudCopy && <Note><span className="text-[#D6D8EE]">{t('auth.copyNote')}</span></Note>}
          {err.form && <Note tone="danger"><span className="font-semibold text-[#FFD9D4]">{err.form}</span></Note>}
        </div>
        <div className="flex flex-col gap-4 [&_label]:text-[#D6D8EE]">
          <Field label={t(emailOnly ? 'auth.idEmail' : 'auth.id')} error={idErr} hint={emailOnly ? t('auth.idHintLocal') : undefined}>
            {(fid, d) => <Input id={fid} aria-describedby={d} {...f.bind('id')} invalid={!!idErr} value={id} onChange={e => setId(emailOnly ? typeEmail(e.target.value) : typeId(e.target.value))}
              onPaste={e => { e.preventDefault(); const v = e.clipboardData.getData('text').trim(); setId(emailOnly || /[a-z@]/i.test(v) ? typeEmail(v) : showMobile(typeMobile(v))); }}
              autoComplete="username" autoCapitalize="none" spellCheck={false} maxLength={120} inputMode={emailOnly ? 'email' : 'text'} autoFocus placeholder={emailOnly ? 'name@example.com' : '98XXX XXXXX'} />}
          </Field>
          <Field label={t('auth.password')} error={pwErr}>
            {(fid, d) => <div className="relative">
              <Input id={fid} aria-describedby={d} {...f.bind('password')} invalid={!!pwErr} type={show ? 'text' : 'password'} value={pw} onChange={e => setPw(e.target.value)} maxLength={128} autoComplete="current-password" className="pr-20" />
              <button type="button" onClick={() => setShow(v => !v)} className="absolute right-1 top-1 min-h-9 rounded-md px-3 text-sm font-semibold text-[#C9C6F5] hover:bg-white/10">{t(show ? 'auth.hide' : 'auth.show')}</button>
            </div>}
          </Field>
          <Button kind="primary" type="submit" busy={busy} className="mt-1 min-h-12 w-full text-base">{t(busy ? 'auth.busy' : 'auth.submit')}</Button>
          {s.pcReset
            ? <button type="button" onClick={() => setResetting(true)} className="min-h-10 text-center text-sm font-semibold text-[#C9C6F5] underline-offset-4 hover:underline">{t('pcreset.link')}</button>
            : <div className="text-center text-sm text-[#A6ABCB]"><p>{t('auth.forgot')}</p>
              <button type="button" onClick={() => setAsk('confirm')} className="mt-1 min-h-10 font-semibold text-[#C9C6F5] underline-offset-4 hover:underline">{t('auth.ownerForgot')}</button></div>}
        </div>
      </form>
      {ask && <div className="fixed inset-0 z-50 grid place-items-center bg-black/60 px-4" role="dialog" aria-modal="true" aria-labelledby="ask-title">
        <div className="glass w-full max-w-[400px] rounded-2xl p-6 text-center shadow-2xl">
          <Icon name={ask === 'sent' ? 'check' : 'key'} size={30} className={`mx-auto mb-3 ${ask === 'sent' ? 'text-[#6FD3A6]' : 'text-[#C9C6F5]'}`} />
          <h2 id="ask-title" className="mb-2 text-lg font-bold text-white">{t(ask === 'sent' ? 'auth.askSentTitle' : 'auth.askTitle')}</h2>
          <p className="mb-5 text-sm text-[#C9C6F5]">{t(ask === 'sent' ? 'auth.askSent' : 'auth.askBody')}</p>
          {ask === 'sent'
            ? <Button kind="primary" className="w-full" onClick={() => setAsk(null)} autoFocus>{t('auth.askOk')}</Button>
            : <div className="flex gap-3"><Button className="flex-1" onClick={() => setAsk(null)}>{t('common.cancel')}</Button>
                <Button kind="primary" className="flex-1" busy={ask === 'sending'} onClick={sendAsk} autoFocus>{t('auth.askSend')}</Button></div>}
        </div>
      </div>}
      {s.demo && <DemoLogins demo={s.demo} lang={lang} onPick={l => { setId(l.id); setPw(s.demo!.password); setErr({}); f.reset(); }} />}
      {!s.brand && <p className="mt-6 flex items-center justify-center gap-2 text-sm text-[#8C91B5]"><img src="/mark.svg" alt="" className="size-5" />{t('common.poweredBy')}</p>}
    </AuthFrame>
  );
}

/**
 * "Forgot password?" on the offline PC (S10, D-77): the owner calls Cynatech, reads back the one-time code from the
 * console, and chooses a new password here. No internet needed: the PC checks the code against its signed licence.
 */
function PcReset({ site, onBack }: { site: Site; onBack: () => void }) {
  const { t } = useTranslation();
  const signedIn = useSignedIn(), nav = useNavigate();
  const [code, setCode] = useState(''), [pw, setPw] = useState(''), [again, setAgain] = useState(''), [busy, setBusy] = useState(false);
  const [err, setErr] = useState<{ code?: string; form?: string }>({});
  const f = useForm(), pwOk = checkPassword(pw);
  const codeErr = f.error('code', isResetCodeShape(code) ? { ok: true, value: code } : { ok: false, code: 'required' }) ? t('pcreset.badCode') : err.code ?? null;
  const againErr = f.error('again', sameAs(pw, again)) ? t('invite.mismatch') : null;
  const submit = (e: FormEvent) => { e.preventDefault(); f.submit(save); };
  const save = async () => {
    setBusy(true); setErr({});
    try {
      const me = await api<Me>('/auth/pc-reset', { method: 'POST', body: { code, password: pw } });
      signedIn(me); void nav(homePath(me), { replace: true });
    } catch (e2) {
      const c = e2 instanceof ApiError ? e2.code : '';
      if (['wrong_code', 'code_used', 'code_expired'].includes(c)) setErr({ code: (e2 as Error).message });
      else if (!f.fromServer(e2)) setErr({ form: e2 instanceof Error ? e2.message : String(e2) });
    } finally { setBusy(false); }
  };
  return (
    <form onSubmit={submit} noValidate className="glass rounded-2xl p-7 shadow-2xl">
      <div className="mb-5 flex items-center gap-4">
        <PropertyMark site={site} />
        <div><h1 className="text-2xl font-bold text-white">{t('pcreset.title')}</h1><p className="text-[#A6ABCB]">{site.name}</p></div>
      </div>
      <ol className="mb-5 list-decimal space-y-1 pl-5 text-sm text-[#C9C6F5]">
        <li>{t('pcreset.step1')}</li><li>{t('pcreset.step2')}</li><li>{t('pcreset.step3')}</li>
      </ol>
      <div className="flex flex-col gap-4 [&_label]:text-[#D6D8EE]">
        {err.form && <Note tone="danger"><span className="text-[#F8D4D0]">{err.form}</span></Note>}
        <Field label={t('pcreset.code')} error={codeErr} hint={t('pcreset.codeHint')}>
          {(id, d) => <Input id={id} aria-describedby={d} {...f.bind('code')} invalid={!!codeErr} value={code} onChange={e => setCode(e.target.value.toUpperCase().replace(/[^A-Z0-9-\s]/g, ''))} autoFocus autoComplete="one-time-code"
            autoCapitalize="characters" spellCheck={false} className="num text-lg tracking-[0.2em]" placeholder="XXXXX-XXXXX" maxLength={14} />}
        </Field>
        <FormField form={f} name="password" label={t('invite.password')} hint={t('invite.rules')} check={pwOk}>
          {p => <PasswordInput {...p} value={pw} onChange={e => setPw(e.target.value)} maxLength={128} autoComplete="new-password" />}
        </FormField>
        <Field label={t('invite.confirm')} error={againErr}>
          {(id, d) => <PasswordInput id={id} aria-describedby={d} {...f.bind('again')} value={again} onChange={e => setAgain(e.target.value)} maxLength={128} autoComplete="new-password" />}
        </Field>
        <Button kind="primary" type="submit" busy={busy} className="mt-1 min-h-12 w-full text-base">{t('pcreset.submit')}</Button>
        <button type="button" onClick={onBack} className="min-h-10 text-sm font-semibold text-[#C9C6F5] hover:underline">← {t('pcreset.back')}</button>
      </div>
    </form>
  );
}
