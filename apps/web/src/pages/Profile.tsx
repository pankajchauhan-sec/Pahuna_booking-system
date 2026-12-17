/**
 * My profile (S10, D-41): everyone signed in changes their own password, sets or changes their own counter PIN, and
 * picks the language Pahuna opens in. The owner and managers also see the counter PINs of the team and can reset one;
 * the person then sets a new PIN themselves, so nobody else ever knows it.
 */
import { checkMessage, checkNewPin, checkPassword, type Role } from '@pahuna/domain';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { api, ApiError, type Bilingual, type Me } from '../api';
import { setLang } from '../i18n';
import { initials } from '../shell/Shell';
import { FormField, useForm } from '../ui/form';
import { Icon } from '../ui/Icon';
import { Button, errText, Field, Input, Modal, Note, Seg, useToast } from '../ui/kit';
import { sameAs } from './Invite';
import { PinPad } from '../ui/PinPad';
import { InstallHint } from '../shell/InstallHint';

interface Profile { id: string; name: string; mobile: string | null; email: string | null; role: Role; roleName: Bilingual; lang: 'en' | 'hi' | null; hasPin: boolean; hasPassword: boolean; counter: boolean; mode: 'cloud' | 'local' }
interface PinPerson { id: string; name: string; role: Role; roleName: Bilingual; hasPin: boolean; locked: boolean; canReset: boolean }

const Section = ({ icon, title, sub, children }: { icon: Parameters<typeof Icon>[0]['name']; title: string; sub?: string; children: React.ReactNode }) => (
  <section className="rounded-2xl border border-line bg-surface p-5 shadow-card">
    <div className="mb-4 flex items-start gap-3"><Icon name={icon} className="mt-0.5 text-brand" />
      <div><h2 className="text-lg font-bold">{title}</h2>{sub && <p className="text-sm text-muted">{sub}</p>}</div></div>
    {children}
  </section>
);

export function ProfilePage({ me }: { me: Me }) {
  const { t, i18n } = useTranslation();
  const p = useQuery({ queryKey: ['profile'], queryFn: () => api<Profile>('/profile') });
  const [pinOpen, setPinOpen] = useState(false);
  const qc = useQueryClient(), toast = useToast(), lang = i18n.language as 'en' | 'hi';
  const support = !!me.support;
  if (p.isPending) return <p className="text-muted">{t('common.loading')}</p>;
  if (p.isError) return <Note tone="danger">{errText(p.error)}</Note>;
  const d = p.data;
  const chooseLang = async (l: 'en' | 'hi') => {
    setLang(l);
    try { await api('/profile/lang', { method: 'POST', body: { lang: l } }); void qc.invalidateQueries({ queryKey: ['profile'] }); toast(t('profile.langSaved')); }
    catch (e) { toast(errText(e), 'error'); }
  };
  return (
    <div className="mx-auto flex max-w-3xl flex-col gap-5">
      <div className="flex items-center gap-4">
        <span className="grid size-14 shrink-0 place-items-center rounded-full bg-[var(--brand-strong)] text-lg font-bold text-white">{initials(d.name)}</span>
        <div className="min-w-0"><h2 className="truncate text-2xl font-bold">{d.name}</h2>
          <p className="break-words text-muted">{d.roleName[lang]} · {me.property.name}{d.mobile ? ` · ${d.mobile.replace(/(\d{5})(\d{5})/, '$1 $2')}` : ''}{d.email ? ` · ${d.email}` : ''}</p></div>
      </div>
      <InstallHint />
      {support && <Note tone="warn" icon="lock">{t('profile.support')}</Note>}

      <Section icon="chat" title={t('profile.lang')} sub={t('profile.langSub')}>
        <Seg label={t('profile.lang')} value={lang} onChange={l => void chooseLang(l)} options={[{ v: 'en', label: 'English' }, { v: 'hi', label: 'हिंदी' }]} />
      </Section>

      {d.counter && <Section icon="key" title={t('profile.pin')} sub={t('profile.pinSub')}>
        <div className="flex flex-wrap items-center gap-3">
          <span className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-sm font-semibold ${d.hasPin ? 'bg-brand-soft text-brand' : 'bg-due-soft text-due'}`}>
            <Icon name={d.hasPin ? 'check' : 'alert'} size={14} />{t(d.hasPin ? 'profile.pinSet' : 'profile.pinNone')}</span>
          <span className="flex-1" />
          <Button kind={d.hasPin ? 'secondary' : 'primary'} disabled={support} onClick={() => setPinOpen(true)}>{t(d.hasPin ? 'profile.changePin' : 'profile.setPin')}</Button>
        </div>
      </Section>}

      {d.hasPassword && <Section icon="lock" title={t('profile.password')} sub={t(d.mode === 'local' ? 'profile.passwordSubLocal' : 'profile.passwordSub')}>
        <PasswordForm disabled={support} />
      </Section>}

      {(me.user.role === 'owner' || me.user.role === 'manager') && !support && <TeamPins me={me} />}
      {pinOpen && <SetPinDialog hasPin={d.hasPin} onClose={() => setPinOpen(false)} onDone={() => { setPinOpen(false); void qc.invalidateQueries({ queryKey: ['profile'] }); void qc.invalidateQueries({ queryKey: ['me'] }); }} />}
    </div>
  );
}

function PasswordForm({ disabled }: { disabled: boolean }) {
  const { t } = useTranslation();
  const [cur, setCur] = useState(''), [pw, setPw] = useState(''), [again, setAgain] = useState(''), [busy, setBusy] = useState(false);
  const [err, setErr] = useState<{ cur?: string; form?: string }>({});
  const toast = useToast();
  const f = useForm(), pwOk = checkPassword(pw);
  const curErr = f.error('current', cur ? { ok: true, value: cur } : { ok: false, code: 'required' }) ? t('profile.curNeeded') : err.cur ?? null;
  const againErr = f.error('again', sameAs(pw, again)) ? t('invite.mismatch') : null;
  const save = async () => {
    setBusy(true); setErr({});
    try { await api('/profile/password', { method: 'POST', body: { current: cur, password: pw } }); toast(t('profile.passwordChanged')); setCur(''); setPw(''); setAgain(''); f.reset(); }
    catch (e2) { if (e2 instanceof ApiError && e2.code === 'wrong_password') setErr({ cur: e2.message }); else if (!f.fromServer(e2)) setErr({ form: errText(e2) }); }
    finally { setBusy(false); }
  };
  const submit = (e: FormEvent) => { e.preventDefault(); f.submit(save); };
  return (
    <form onSubmit={submit} noValidate className="grid gap-4 sm:grid-cols-3 sm:items-start">
      {err.form && <div className="sm:col-span-3"><Note tone="danger">{err.form}</Note></div>}
      <Field label={t('profile.current')} error={curErr}>{(id, d) => <Input id={id} aria-describedby={d} {...f.bind('current')} aria-invalid={!!curErr || undefined} type="password" value={cur} onChange={e => setCur(e.target.value)} maxLength={128} autoComplete="current-password" disabled={disabled} />}</Field>
      <FormField form={f} name="password" label={t('invite.password')} check={pwOk}>{p => <Input {...p} type="password" value={pw} onChange={e => setPw(e.target.value)} maxLength={128} autoComplete="new-password" disabled={disabled} />}</FormField>
      <Field label={t('invite.confirm')} error={againErr}>{(id, d) => <Input id={id} aria-describedby={d} {...f.bind('again')} type="password" value={again} onChange={e => setAgain(e.target.value)} maxLength={128} autoComplete="new-password" disabled={disabled} />}</Field>
      <div className="flex flex-wrap items-center gap-3 sm:col-span-3"><p className="flex-1 text-sm text-muted">{t('invite.rules')} {t('profile.othersOut')}</p>
        <Button kind="primary" type="submit" busy={busy} disabled={disabled}>{t('profile.changePassword')}</Button></div>
    </form>
  );
}

/** New PIN twice on the keypad (and the current PIN or password first, when changing one). */
export function SetPinDialog({ hasPin, onClose, onDone, later }: { hasPin: boolean; onClose: () => void; onDone: () => void; later?: boolean }) {
  const { t, i18n } = useTranslation();
  const [phase, setPhase] = useState<'current' | 'new' | 'again'>(hasPin ? 'current' : 'new'), [byPassword, setByPassword] = useState(false);
  const [current, setCurrent] = useState(''), [pin, setPin] = useState(''), [first, setFirst] = useState(''), [err, setErr] = useState(''), [busy, setBusy] = useState(false), [shake, setShake] = useState(0);
  const toast = useToast();
  const wrong = (m: string) => { setErr(m); setPin(''); setShake(n => n + 1); };
  const submit = async (v: string) => {
    if (phase === 'current') { setCurrent(v); setPin(''); setErr(''); setPhase('new'); return; }
    if (phase === 'new') {
      const r = checkNewPin(v); // the same rule as the API: 4 digits, not 1111 / 1234 / 1212 …
      if (!r.ok) return wrong(r.code === 'pin_trivial' ? t('profile.pinTrivial') : checkMessage(r, i18n.language.startsWith('hi') ? 'hi' : 'en')!);
      setFirst(v); setPin(''); setErr(''); setPhase('again'); return;
    }
    if (v !== first) { setPhase('new'); setFirst(''); return wrong(t('profile.pinMismatch')); }
    setBusy(true);
    try { await api('/profile/pin', { method: 'POST', body: { pin: v, ...(hasPin ? { current } : {}) } }); toast(t('profile.pinSaved')); onDone(); }
    catch (e) {
      if (e instanceof ApiError && e.code === 'wrong_current') { setPhase('current'); setCurrent(''); setPin(''); setErr(e.message); }
      else { setPhase('new'); wrong(errText(e)); }
    } finally { setBusy(false); }
  };
  return (
    <Modal title={t(hasPin ? 'profile.changePin' : 'profile.setPin')} onClose={onClose}
      footer={later ? <Button kind="ghost" onClick={onClose}>{t('profile.later')}</Button> : undefined}>
      <div className="flex flex-col items-center gap-4">
        {phase === 'current' && byPassword ? (
          <form className="flex w-full flex-col gap-4" onSubmit={e => { e.preventDefault(); if (current) { setErr(''); setPhase('new'); } }}>
            <Field label={t('profile.yourPassword')} error={err || null}>{(id, d) => <Input id={id} aria-describedby={d} type="password" value={current} onChange={e => setCurrent(e.target.value)} maxLength={128} autoFocus autoComplete="current-password" />}</Field>
            <Button kind="primary" type="submit" disabled={!current}>{t('setup.next')}</Button>
            <button type="button" onClick={() => { setByPassword(false); setCurrent(''); setErr(''); }} className="text-sm font-semibold text-brand hover:underline">{t('profile.usePin')}</button>
          </form>
        ) : phase === 'current' ? (<>
          <p className="text-center text-lg font-semibold">{t('profile.typeCurrent')}</p>
          {err && <p className="text-center text-sm text-red" role="alert">{err}</p>}
          <PinPad value={pin} onChange={v => { setErr(''); setPin(v); }} onSubmit={v => void submit(v)} busy={busy} shake={shake} />
          <button type="button" onClick={() => { setByPassword(true); setPin(''); setErr(''); }} className="text-sm font-semibold text-brand hover:underline">{t('profile.forgotPin')}</button>
        </>) : (<>
          <p className="text-center text-lg font-semibold">{t(phase === 'new' ? 'profile.typeNew' : 'profile.typeAgain')}</p>
          <p className="text-center text-sm text-muted">{t('profile.pinRules')}</p>
          {err && <p className="text-center text-sm text-red" role="alert">{err}</p>}
          <PinPad value={pin} onChange={v => { setErr(''); setPin(v); }} onSubmit={v => void submit(v)} busy={busy} shake={shake} />
        </>)}
      </div>
    </Modal>
  );
}

function TeamPins({ me }: { me: Me }) {
  const { t, i18n } = useTranslation();
  const lang = i18n.language as 'en' | 'hi';
  const q = useQuery({ queryKey: ['pins'], queryFn: () => api<PinPerson[]>('/pins') });
  const [who, setWho] = useState<PinPerson | null>(null), [busy, setBusy] = useState(false);
  const qc = useQueryClient(), toast = useToast();
  const reset = async () => {
    if (!who) return;
    setBusy(true);
    try { await api(`/pins/${who.id}/reset`, { method: 'POST' }); toast(t('profile.resetDone', { name: who.name })); setWho(null); void qc.invalidateQueries({ queryKey: ['pins'] }); void qc.invalidateQueries({ queryKey: ['staff'] }); }
    catch (e) { toast(errText(e), 'error'); } finally { setBusy(false); }
  };
  return (
    <Section icon="users" title={t('profile.team')} sub={t(me.user.role === 'owner' ? 'profile.teamSubOwner' : 'profile.teamSubManager')}>
      {q.isPending && <p className="text-muted">{t('common.loading')}</p>}
      {q.isError && <Note tone="danger">{errText(q.error)}</Note>}
      <ul className="divide-y divide-line">
        {(q.data ?? []).filter(u => u.id !== me.user.id).map(u => (
          <li key={u.id} className="flex flex-wrap items-center gap-3 py-2.5">
            <span className="grid size-9 shrink-0 place-items-center rounded-full bg-brand-soft text-sm font-bold text-brand">{initials(u.name)}</span>
            <span className="min-w-0 flex-1"><b className="block truncate">{u.name}</b><small className="text-muted">{u.roleName[lang]}</small></span>
            <span className="text-sm text-muted">{u.locked ? t('profile.pinLocked') : t(u.hasPin ? 'profile.pinSet' : 'profile.pinWaiting')}</span>
            {u.canReset && <Button className="!min-h-9" kind="ghost" onClick={() => setWho(u)}>{t('profile.resetPin')}</Button>}
          </li>))}
      </ul>
      {who && <ResetPinDialog name={who.name} busy={busy} onClose={() => setWho(null)} onGo={() => void reset()} />}
    </Section>
  );
}

export function ResetPinDialog({ name, busy, onClose, onGo }: { name: string; busy: boolean; onClose: () => void; onGo: () => void }) {
  const { t } = useTranslation();
  return (
    <Modal title={t('profile.resetTitle', { name })} onClose={onClose}
      footer={<><Button onClick={onClose}>{t('common.cancel')}</Button><Button kind="danger" busy={busy} onClick={onGo}>{t('profile.resetPin')}</Button></>}>
      <p>{t('profile.resetBody', { name })}</p>
    </Modal>
  );
}
