/**
 * S14: checked fields. Every form uses the same rules as the API (packages/domain/src/validation.ts), so the screen and
 * the server can't disagree. How it works on a screen:
 *
 *   const f = useForm();
 *   <FormField form={f} name="guest.phone" label={t('x.phone')} check={checkMobile(phone)}>
 *     {p => <PhoneInput {...p} value={phone} onValue={setPhone} />}
 *   </FormField>
 *   <Button kind="primary" onClick={() => f.submit(save)}>Save</Button>
 *
 * A field shows its error once it has been left (blur) or after a submit attempt. `submit` refuses an invalid form
 * and moves focus to the first bad field. `f.fromServer(e)` shows the API's per-field errors (field name = the API path).
 * Messages come in English or Hindi from the shared rule table; the API's English messages are translated back too.
 */
import { checkMessage, RULE_MESSAGES, showIndianPhone, showMobile, typeCode, typeDigits, typeEmail, typeIndianPhone, typeMobile, typeRupees, type Check, type RuleCode } from '@pahuna/domain';
import { useCallback, useRef, useState, type ClipboardEvent, type ComponentProps, type ReactNode, type Ref } from 'react';
import { useTranslation } from 'react-i18next';
import { ApiError } from '../api';
import { Field, Input } from './kit';

type Lang = 'en' | 'hi';
const langOf = (l: string): Lang => (l.startsWith('hi') ? 'hi' : 'en');

/** The API's English rule messages, matched back to their Hindi text (placeholders included). */
const BACK = (Object.entries(RULE_MESSAGES) as [RuleCode, { en: string; hi: string }][]).map(([, m]) => {
  const keys: string[] = [];
  const re = new RegExp(`^${m.en.replace(/[.*+?^$()|[\]\\]/g, '\\$&').replace(/\{(\w+)\}/g, (_, k: string) => { keys.push(k); return '(.+?)'; })}$`);
  return { re, keys, hi: m.hi };
});
export function translateServerMessage(message: string, lang: Lang): string {
  if (lang === 'en') return message;
  for (const b of BACK) {
    const m = b.re.exec(message);
    if (m) return b.hi.replace(/\{(\w+)\}/g, (_, k: string) => m[b.keys.indexOf(k) + 1] ?? '');
  }
  return message;
}

export interface FieldProps {
  id: string;
  ref: Ref<HTMLInputElement & HTMLSelectElement & HTMLTextAreaElement>;
  onBlur: () => void;
  'aria-describedby': string | undefined;
  'aria-invalid': boolean | undefined;
  'data-field': string;
}

export interface Form {
  /** Records a field's check for this render; returns the message to show (null while untouched or valid). */
  error(name: string, check?: Check<unknown> | null): string | null;
  /** Props for the input element: ref (for focus), blur tracking, aria-invalid. */
  bind(name: string): Omit<FieldProps, 'id' | 'aria-describedby'>;
  /** Runs `fn` when every recorded check passes; otherwise shows all errors and focuses the first bad field. */
  submit(fn: () => unknown): boolean;
  /** True when every field checked in this render is valid. */
  readonly valid: boolean;
  /** Shows the API's per-field errors (`extra.fields`); returns true if any matched a field on this form. */
  fromServer(e: unknown): boolean;
  /** Forget touched fields and server errors (after a successful save that keeps the form open). */
  reset(): void;
  lang: Lang;
}

export function useForm(): Form {
  const { i18n } = useTranslation();
  const lang = langOf(i18n.language);
  const results = useRef(new Map<string, Check<unknown>>());
  const els = useRef(new Map<string, HTMLElement>());
  const [touched, setTouched] = useState<ReadonlySet<string>>(new Set());
  const [tried, setTried] = useState(false);
  const [server, setServer] = useState<Record<string, string>>({});
  // Checks persist between renders (React may re-render this component without its fields, so they can't be reset
  // here). A field that was bound to an input counts only while that input is on screen, so hidden fields don't block.
  const bound = useRef(new Set<string>());
  const refs = useRef(new Map<string, (el: HTMLElement | null) => void>());
  const live = () => [...results.current].filter(([n]) => !bound.current.has(n) || !!els.current.get(n)?.isConnected);

  const shown = (name: string) => tried || touched.has(name);
  const error = (name: string, check?: Check<unknown> | null): string | null => {
    // A check object is this render's result; null means "no rule applies now" (an earlier failure must not stick:
    // the console's password field passed null once filled and kept "This is needed" forever). undefined = not given.
    if (check) results.current.set(name, check);
    else if (check === null) results.current.delete(name);
    const r = results.current.get(name);
    if (r && !r.ok) return shown(name) ? checkMessage(r, lang) : null;
    return server[name] ? translateServerMessage(server[name]!, lang) : null;
  };
  const blur = useCallback((name: string) => setTouched(s => (s.has(name) ? s : new Set(s).add(name))), []);
  /** One ref callback per field for the life of the form, so React only calls it on mount and unmount. */
  const refFor = (name: string) => {
    let r = refs.current.get(name);
    if (!r) { r = (el: HTMLElement | null) => { if (el) els.current.set(name, el); else els.current.delete(name); }; refs.current.set(name, r); }
    return r;
  };
  const bind = (name: string) => (bound.current.add(name), {
    ref: refFor(name),
    onBlur: () => blur(name),
    'aria-invalid': !!error(name) || undefined,
    'data-field': name,
  });
  const firstBad = (names: string[]) => names.map(n => els.current.get(n)).filter((el): el is HTMLElement => !!el && el.isConnected)
    .sort((a, b) => (a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1))[0];
  const submit = (fn: () => unknown) => {
    setTried(true);
    const bad = live().filter(([, r]) => !r.ok).map(([n]) => n);
    if (bad.length) { firstBad(bad)?.focus(); return false; }
    setServer({});
    void fn();
    return true;
  };
  const fromServer = (e: unknown) => {
    const fields = e instanceof ApiError ? (e.extra.fields as Record<string, string> | undefined) : undefined;
    if (!fields) return false;
    setServer(fields);
    setTried(true);
    const mine = Object.keys(fields).filter(k => els.current.has(k));
    firstBad(mine)?.focus();
    return mine.length > 0;
  };
  return {
    error, bind, submit, fromServer, lang,
    get valid() { return live().every(([, r]) => r.ok); },
    reset: () => { setTried(false); setTouched(new Set()); setServer({}); },
  };
}

/** A labelled field whose error comes from a rule. The child gets the props for its input. */
export function FormField({ form, name, label, hint, check, children }: {
  form: Form; name: string; label: string; hint?: ReactNode; check?: Check<unknown> | null; children: (p: FieldProps) => ReactNode;
}) {
  const err = form.error(name, check);
  return <Field label={label} hint={hint} error={err}>{(id, d) => children({ id, 'aria-describedby': d, ...form.bind(name) } as FieldProps)}</Field>;
}

/* ---------- inputs that only accept what the rule allows ---------- */
type Base = Omit<ComponentProps<'input'>, 'value' | 'onChange' | 'type'> & { invalid?: boolean };
type Valued = Base & { value: string; onValue: (v: string) => void };

/** Indian mobile: digits only, stops at 10, shown as 98370 10001; a pasted +91 / 0 / dashes are cleaned. */
export function PhoneInput({ value, onValue, className = '', ...rest }: Valued) {
  const paste = (e: ClipboardEvent<HTMLInputElement>) => { e.preventDefault(); onValue(typeMobile(e.clipboardData.getData('text'))); };
  return <Input {...rest} type="text" inputMode="numeric" autoComplete={rest.autoComplete ?? 'tel-national'} maxLength={11} placeholder={rest.placeholder ?? '98370 10001'}
    value={showMobile(value)} onChange={e => onValue(typeMobile(e.target.value))} onPaste={paste} className={`num ${className}`} />;
}

/** A mobile or a landline with its STD code (Form C's contact in India). */
export function IndianPhoneInput({ value, onValue, className = '', ...rest }: Valued) {
  const paste = (e: ClipboardEvent<HTMLInputElement>) => { e.preventDefault(); onValue(typeIndianPhone(e.clipboardData.getData('text'))); };
  return <Input {...rest} type="text" inputMode="numeric" autoComplete={rest.autoComplete ?? 'tel-national'} maxLength={12} placeholder={rest.placeholder ?? '98370 10001'}
    value={showIndianPhone(value)} onChange={e => onValue(typeIndianPhone(e.target.value))} onPaste={paste} className={`num ${className}`} />;
}

/** Rupees: digits and one decimal point, at most 2 decimals. The value stays text; checkRupees turns it into paise. */
export function MoneyInput({ value, onValue, className = '', ...rest }: Valued) {
  const paste = (e: ClipboardEvent<HTMLInputElement>) => { e.preventDefault(); onValue(typeRupees(e.clipboardData.getData('text'))); };
  return (
    <div className="relative">
      <span className="pointer-events-none absolute inset-y-0 left-3 grid place-items-center text-muted" aria-hidden>₹</span>
      <Input {...rest} type="text" inputMode="decimal" autoComplete="off" maxLength={12} value={value} onChange={e => onValue(typeRupees(e.target.value))} onPaste={paste} className={`num pl-7 ${className}`} />
    </div>
  );
}

/** Whole numbers only (quantities, counts, ports, PIN codes): digits, at most `digits` of them. */
export function IntInput({ value, onValue, digits = 3, className = '', ...rest }: Valued & { digits?: number }) {
  return <Input {...rest} type="text" inputMode="numeric" autoComplete={rest.autoComplete ?? 'off'} maxLength={digits} value={value}
    onChange={e => onValue(typeDigits(e.target.value, digits))} className={`num ${className}`} />;
}

/** Email: no spaces, at most 120 characters. */
export function EmailInput({ value, onValue, ...rest }: Valued) {
  return <Input {...rest} type="email" inputMode="email" autoComplete={rest.autoComplete ?? 'email'} autoCapitalize="none" spellCheck={false} maxLength={120} value={value} onChange={e => onValue(typeEmail(e.target.value))} />;
}

/** GSTIN (15) or PAN (10): capitals and digits only. */
export function CodeInput({ value, onValue, length, className = '', ...rest }: Valued & { length: number }) {
  return <Input {...rest} type="text" autoComplete="off" autoCapitalize="characters" spellCheck={false} maxLength={length} value={value}
    onChange={e => onValue(typeCode(e.target.value, length))} className={`num uppercase ${className}`} />;
}

/** Plain text with a hard length limit (names, notes). */
export function TextInput({ value, onValue, max, ...rest }: Valued & { max: number }) {
  return <Input {...rest} type="text" maxLength={max} value={value} onChange={e => onValue(e.target.value)} />;
}

/** A multi-line note with a length limit and a counter near the limit. */
export function NoteInput({ value, onValue, max, className = '', ...rest }: Omit<ComponentProps<'textarea'>, 'value' | 'onChange'> & { value: string; onValue: (v: string) => void; max: number }) {
  const bad = rest['aria-invalid'] === true;
  return (
    <div className="relative">
      <textarea {...rest} maxLength={max} value={value} onChange={e => onValue(e.target.value)}
        className={`min-h-20 w-full rounded-lg border bg-surface px-3 py-2 text-[15px] text-ink outline-none transition focus:border-brand focus:ring-4 focus:ring-brand/15 ${bad ? 'border-red' : 'border-line'} ${className}`} />
      {value.length > max * 0.8 && <span className="num absolute bottom-1.5 right-2 text-xs text-muted" aria-hidden>{value.length}/{max}</span>}
    </div>
  );
}
