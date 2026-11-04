/** Shared counter: pick who is taking over, then they type their 4-digit PIN (keypad or keyboard). */
import { useQuery } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router';
import { api, ApiError, type CounterPerson, type Me } from '../api';
import { homePath } from '../areas';
import { useSignedIn } from '../session';
import { Icon } from '../ui/Icon';
import { Modal, Note, useToast } from '../ui/kit';
import { initials } from './Shell';

export function PinSwitch({ me, onClose }: { me: Me; onClose: () => void }) {
  const { t, i18n } = useTranslation();
  const lang = i18n.language as 'en' | 'hi';
  const people = useQuery({ queryKey: ['counter'], queryFn: () => api<CounterPerson[]>('/auth/counter') });
  const [who, setWho] = useState<CounterPerson | null>(null), [pin, setPin] = useState(''), [err, setErr] = useState(''), [busy, setBusy] = useState(false), [shake, setShake] = useState(0);
  const signedIn = useSignedIn(), toast = useToast(), nav = useNavigate();

  const submit = (code: string) => {
    if (!who) return;
    setBusy(true);
    api<Me>('/auth/switch', { method: 'POST', body: { userId: who.id, pin: code } })
      .then(next => { signedIn(next); toast(t('pin.switched', { name: next.user.name })); onClose(); if (next.user.role !== me.user.role) void nav(homePath(next)); })
      .catch(e => { setErr(e instanceof ApiError ? e.message : String(e)); setPin(''); setShake(n => n + 1); })
      .finally(() => setBusy(false));
  };
  const press = (d: string) => {
    if (busy || pin.length >= 4) return;
    const next = pin + d;
    setErr(''); setPin(next);
    if (next.length === 4) submit(next); // the fourth digit sends it: no extra button at a busy counter
  };
  useEffect(() => {
    if (!who) return;
    const key = (e: KeyboardEvent) => { if (/^\d$/.test(e.key)) press(e.key); else if (e.key === 'Backspace') setPin(p => p.slice(0, -1)); };
    document.addEventListener('keydown', key);
    return () => document.removeEventListener('keydown', key);
  });

  const others = (people.data ?? []).filter(p => !p.current);
  return (
    <Modal title={t('pin.title')} onClose={onClose}>
      {!who ? (
        <div className="flex flex-col gap-2">
          <p className="mb-2 text-muted">{t('pin.who')}</p>
          {people.isPending && <p className="text-muted">{t('common.loading')}</p>}
          {people.isSuccess && others.length === 0 && <Note>{t('pin.none')}</Note>}
          {others.map(p => (
            <button key={p.id} type="button" onClick={() => setWho(p)} className="flex min-h-14 items-center gap-3 rounded-xl border border-line px-3 text-left hover:border-brand hover:bg-brand-soft">
              <span className="grid size-10 place-items-center rounded-full bg-brand-soft font-bold text-brand">{initials(p.name)}</span>
              <span className="flex-1"><b className="block">{p.name}</b><small className="text-muted">{p.roleName[lang]}</small></span>
              <Icon name="arrow" size={18} className="text-muted" />
            </button>
          ))}
        </div>
      ) : (
        <div className="flex flex-col items-center gap-5">
          <button type="button" onClick={() => { setWho(null); setPin(''); setErr(''); }} className="self-start text-sm font-semibold text-brand">← {t('common.back')}</button>
          <p className="text-lg font-semibold">{t('pin.enter', { name: who.name })}</p>
          <div key={shake} className={`flex gap-4 ${shake ? 'shake' : ''}`} aria-label={`${pin.length} / 4`}>
            {[0, 1, 2, 3].map(i => <span key={i} className={`size-4 rounded-full border-2 ${i < pin.length ? 'border-brand bg-brand' : 'border-line'}`} />)}
          </div>
          {err && <p className="text-sm text-red" role="alert">{err}</p>}
          <div className="grid grid-cols-3 gap-3">
            {['1', '2', '3', '4', '5', '6', '7', '8', '9', '', '0', '⌫'].map((k, i) => k === '' ? <span key={i} /> : (
              <button key={i} type="button" disabled={busy} onClick={() => (k === '⌫' ? setPin(p => p.slice(0, -1)) : press(k))}
                aria-label={k === '⌫' ? 'Delete' : k}
                className="num size-16 rounded-2xl border border-line bg-surface text-2xl font-semibold hover:bg-surface-2 active:scale-95 disabled:opacity-50">{k}</button>
            ))}
          </div>
        </div>
      )}
    </Modal>
  );
}
