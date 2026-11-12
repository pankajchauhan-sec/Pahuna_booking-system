/** Shared counter: pick who is taking over, then they type their PIN, 4 to 6 digits (keypad or keyboard). */
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router';
import { api, ApiError, type CounterPerson, type Me } from '../api';
import { homePath } from '../areas';
import { useSignedIn } from '../session';
import { Icon } from '../ui/Icon';
import { Modal, Note, useToast } from '../ui/kit';
import { PinPad } from '../ui/PinPad';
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
          {err && <p className="text-sm text-red" role="alert">{err}</p>}
          <PinPad value={pin} onChange={v => { setErr(''); setPin(v); }} onSubmit={submit} busy={busy} shake={shake} />
        </div>
      )}
    </Modal>
  );
}
