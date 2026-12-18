/** Shared counter: pick who is taking over, then they type their 4-digit PIN (keypad or keyboard).
 * Someone without a PIN yet sets one here with their password. */
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router';
import { checkMessage, checkNewPin } from '@pahuna/domain';
import { api, ApiError, type CounterPerson, type Me } from '../api';
import { homePath } from '../areas';
import { useSignedIn } from '../session';
import { Icon } from '../ui/Icon';
import { Button, Field, Input, Modal, Note, useToast, PasswordInput } from '../ui/kit';
import { PinPad } from '../ui/PinPad';
import { initials } from './Shell';

export function PinSwitch({ me, onClose }: { me: Me; onClose: () => void }) {
  const { t, i18n } = useTranslation();
  const lang = i18n.language as 'en' | 'hi';
  const people = useQuery({ queryKey: ['counter'], queryFn: () => api<CounterPerson[]>('/auth/counter') });
  const [who, setWho] = useState<CounterPerson | null>(null), [pin, setPin] = useState(''), [err, setErr] = useState(''), [busy, setBusy] = useState(false), [shake, setShake] = useState(0);
  // Someone without a PIN (new, or reset by the owner): their password once, then a new PIN twice.
  const [step, setStep] = useState<'pin' | 'password' | 'new' | 'again'>('pin'), [password, setPassword] = useState(''), [first, setFirst] = useState('');
  const signedIn = useSignedIn(), toast = useToast(), nav = useNavigate();

  const done = (next: Me) => { signedIn(next); toast(t('pin.switched', { name: next.user.name })); onClose(); if (next.user.role !== me.user.role) void nav(homePath(next)); };
  const wrong = (m: string) => { setErr(m); setPin(''); setShake(n => n + 1); };
  const pick = (p: CounterPerson) => { setWho(p); setPin(''); setErr(''); setPassword(''); setFirst(''); setStep(p.hasPin ? 'pin' : 'password'); };
  const submit = (code: string) => {
    if (!who) return;
    if (step === 'new') {
      const r = checkNewPin(code);
      if (!r.ok) return wrong(r.code === 'pin_trivial' ? t('profile.pinTrivial') : checkMessage(r, lang === 'hi' ? 'hi' : 'en')!);
      setFirst(code); setPin(''); setErr(''); setStep('again'); return;
    }
    if (step === 'again' && code !== first) { setStep('new'); setFirst(''); return wrong(t('profile.pinMismatch')); }
    setBusy(true);
    const call = step === 'again'
      ? api<Me>('/auth/counter-pin', { method: 'POST', body: { userId: who.id, password, pin: code } })
      : api<Me>('/auth/switch', { method: 'POST', body: { userId: who.id, pin: code } });
    call.then(done)
      .catch(e => {
        const m = e instanceof ApiError ? e.message : String(e);
        if (step === 'again' && e instanceof ApiError && (e.code === 'wrong_password' || e.code === 'locked')) { setStep('password'); setPassword(''); setFirst(''); setPin(''); setErr(m); }
        else if (step === 'again') { setStep('new'); setFirst(''); wrong(m); }
        else wrong(m);
      })
      .finally(() => setBusy(false));
  };
  const others = (people.data ?? []).filter(p => !p.current);
  return (
    <Modal title={t('pin.title')} onClose={onClose}>
      {!who ? (
        <div className="flex flex-col gap-2">
          <p className="mb-2 text-muted">{t('pin.who')}</p>
          {people.isPending && <p className="text-muted">{t('common.loading')}</p>}
          {people.isSuccess && others.length === 0 && <Note>{t('pin.none')}</Note>}
          {others.map(p => (
            <button key={p.id} type="button" onClick={() => pick(p)} className="flex min-h-14 items-center gap-3 rounded-xl border border-line px-3 text-left hover:border-brand hover:bg-brand-soft">
              <span className="grid size-10 place-items-center rounded-full bg-brand-soft font-bold text-brand">{initials(p.name)}</span>
              <span className="flex-1"><b className="block">{p.name}</b><small className="text-muted">{p.roleName[lang]}</small></span>
              {!p.hasPin && <span className="rounded-full bg-due-soft px-2.5 py-1 text-xs font-semibold text-due">{t('pin.setPin')}</span>}
              <Icon name="arrow" size={18} className="text-muted" />
            </button>
          ))}
        </div>
      ) : step === 'password' ? (
        <form className="flex flex-col gap-4" onSubmit={e => { e.preventDefault(); if (password) { setErr(''); setStep('new'); } }}>
          <button type="button" onClick={() => setWho(null)} className="self-start text-sm font-semibold text-brand">← {t('common.back')}</button>
          <p className="text-lg font-semibold">{t('pin.noPinYet', { name: who.name })}</p>
          <Field label={t('pin.yourPassword')} error={err || null}>{(id, d) => <PasswordInput id={id} aria-describedby={d} value={password} onChange={e => setPassword(e.target.value)} maxLength={128} autoFocus autoComplete="off" />}</Field>
          <Button kind="primary" type="submit" disabled={!password}>{t('setup.next')}</Button>
        </form>
      ) : (
        <div className="flex flex-col items-center gap-5">
          <button type="button" onClick={() => setWho(null)} className="self-start text-sm font-semibold text-brand">← {t('common.back')}</button>
          <p className="text-center text-lg font-semibold">{step === 'pin' ? t('pin.enter', { name: who.name }) : t(step === 'new' ? 'profile.typeNew' : 'profile.typeAgain')}</p>
          {step !== 'pin' && <p className="text-center text-sm text-muted">{t('profile.pinRules')}</p>}
          {err && <p className="text-center text-sm text-red" role="alert">{err}</p>}
          <PinPad value={pin} onChange={v => { setErr(''); setPin(v); }} onSubmit={submit} busy={busy} shake={shake} />
        </div>
      )}
    </Modal>
  );
}
