/**
 * The Hindi name box next to an English one: it writes the Hindi draft by itself as the English is typed (offline, see
 * toHindi), until someone changes the Hindi by hand; from then on it is theirs and is never overwritten. An "Auto" mark
 * shows while the text is the draft, so people know to check it.
 */
import { toHindi } from '@pahuna/domain';
import { useEffect, useRef, type ComponentProps } from 'react';
import { useTranslation } from 'react-i18next';
import { TextInput } from './form';

type Props = Omit<ComponentProps<typeof TextInput>, 'value' | 'onValue'> & { value: string; onValue: (v: string) => void; from: string };

export function HindiInput({ value, onValue, from, max, ...rest }: Props) {
  const { t } = useTranslation();
  // The last draft we wrote. An existing name that isn't our draft counts as typed by hand.
  const auto = useRef<string | null>(value ? null : '');
  const first = useRef(true);
  useEffect(() => {
    if (first.current) { first.current = false; if (value) return; }
    if (auto.current === null || value !== auto.current) return;
    const draft = toHindi(from).slice(0, max ?? 60);
    auto.current = draft;
    if (draft !== value) onValue(draft);
  }, [from]); // eslint-disable-line react-hooks/exhaustive-deps
  const isAuto = !!value && value === auto.current;
  return (
    <div className="relative">
      <TextInput {...rest} max={max} value={value} lang="hi" className={isAuto ? 'pr-16' : ''}
        onValue={v => { auto.current = v === '' ? '' : null; onValue(v); }} />
      {isAuto && <span className="pointer-events-none absolute right-2 top-1/2 -translate-y-1/2 rounded-md bg-brand-soft px-1.5 py-0.5 text-[11px] font-bold text-brand"
        title={t('hindi.autoHint')}>{t('hindi.auto')}</span>}
    </div>
  );
}
