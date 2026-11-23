/**
 * A keypad for counter PINs (4 to 6 digits, S10): dots, big keys, the keyboard works too. OK (or Enter) sends it;
 * the sixth digit sends it by itself.
 */
import { PIN_MAX, PIN_MIN } from '@pahuna/domain';
import { useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { Icon } from './Icon';

export { PIN_MAX, PIN_MIN };

export function PinPad({ value, onChange, onSubmit, busy, shake = 0, label }: {
  value: string; onChange: (v: string) => void; onSubmit: (v: string) => void; busy?: boolean; shake?: number; label?: string;
}) {
  const { t } = useTranslation();
  const press = (d: string) => {
    if (busy || value.length >= PIN_MAX || !/^\d$/.test(d)) return;
    const next = value + d;
    onChange(next);
    if (next.length === PIN_MAX) onSubmit(next);
  };
  const ok = () => { if (!busy && value.length >= PIN_MIN) onSubmit(value); };
  useEffect(() => {
    // Captured first and kept here: the page underneath must not also take the digits (the front desk would start a
    // room search with them).
    const key = (e: KeyboardEvent) => {
      if (/INPUT|TEXTAREA|SELECT/.test((e.target as HTMLElement | null)?.tagName ?? '') || e.ctrlKey || e.metaKey || e.altKey) return;
      if (/^\d$/.test(e.key)) press(e.key);
      else if (e.key === 'Backspace') onChange(value.slice(0, -1));
      else if (e.key === 'Enter') ok();
      else return;
      e.preventDefault(); e.stopImmediatePropagation();
    };
    document.addEventListener('keydown', key, true);
    return () => document.removeEventListener('keydown', key, true);
  });
  return (
    <div className="flex flex-col items-center gap-5">
      <div key={shake} className={`flex gap-3 ${shake ? 'shake' : ''}`} role="img" aria-label={label ?? t('pin.digits', { count: value.length })}>
        {Array.from({ length: Math.max(PIN_MIN, Math.min(PIN_MAX, value.length + (value.length < PIN_MAX ? 1 : 0))) }, (_, i) =>
          <span key={i} className={`size-4 rounded-full border-2 ${i < value.length ? 'border-brand bg-brand' : 'border-line'}`} />)}
      </div>
      <div className="grid grid-cols-3 gap-3">
        {['1', '2', '3', '4', '5', '6', '7', '8', '9', 'del', '0', 'ok'].map(k => k === 'ok' ? (
          <button key={k} type="button" disabled={busy || value.length < PIN_MIN} onClick={ok} aria-label={t('pin.ok')}
            className="btn-primary grid size-16 place-items-center rounded-2xl text-lg font-bold active:scale-95 disabled:opacity-40"><Icon name="check" size={24} /></button>
        ) : k === 'del' ? (
          <button key={k} type="button" disabled={busy || !value} onClick={() => onChange(value.slice(0, -1))} aria-label={t('pin.delete')}
            className="grid size-16 place-items-center rounded-2xl border border-line bg-surface text-xl hover:bg-surface-2 active:scale-95 disabled:opacity-40">⌫</button>
        ) : (
          <button key={k} type="button" disabled={busy} onClick={() => press(k)} aria-label={k}
            className="num size-16 rounded-2xl border border-line bg-surface text-2xl font-semibold hover:bg-surface-2 active:scale-95 disabled:opacity-50">{k}</button>
        ))}
      </div>
    </div>
  );
}
