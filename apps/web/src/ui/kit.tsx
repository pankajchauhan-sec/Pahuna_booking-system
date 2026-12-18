/**
 * The small set of parts every screen is built from (design/design-system.md §5): Button, Field, Modal, Note, Rich, toasts.
 * Rules kept here so screens can't drift: labels above fields, the hint is replaced by the error, never colour alone,
 * one primary button per view, targets of at least 40px.
 */
import { createContext, useCallback, useContext, useEffect, useId, useRef, useState, type ButtonHTMLAttributes, type ComponentProps, type ReactNode } from 'react';
import i18next from 'i18next';
import { Icon, type IconName } from './Icon';

type Kind = 'primary' | 'secondary' | 'ghost' | 'danger';
const KIND: Record<Kind, string> = {
  primary: 'btn-primary',
  secondary: 'bg-surface border border-line text-ink hover:bg-surface-2',
  ghost: 'text-ink hover:bg-surface-2',
  danger: 'bg-red text-white hover:brightness-110',
};
export function Button({ kind = 'secondary', icon, busy, children, className = '', ...rest }:
  ButtonHTMLAttributes<HTMLButtonElement> & { kind?: Kind; icon?: IconName; busy?: boolean }) {
  return (
    <button type="button" {...rest} disabled={rest.disabled || busy} aria-busy={busy || undefined}
      className={`inline-flex min-h-10 items-center justify-center gap-2 rounded-[10px] px-4 font-semibold transition disabled:cursor-not-allowed disabled:opacity-60 ${KIND[kind]} ${className}`}>
      {busy ? <span className="size-4 animate-spin rounded-full border-2 border-current border-t-transparent" /> : icon && <Icon name={icon} size={18} />}
      {children}
    </button>
  );
}

export function Field({ label, hint, error, children }: { label: string; hint?: ReactNode; error?: string | null; children: (id: string, describedBy: string | undefined) => ReactNode }) {
  const id = useId(), helpId = `${id}-help`;
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={id} className="text-sm font-semibold">{label}</label>
      {children(id, hint || error ? helpId : undefined)}
      {error ? <p id={helpId} className="flex items-center gap-1.5 text-sm text-red" role="alert"><Icon name="alert" size={15} />{error}</p>
        : hint ? <p id={helpId} className="text-sm text-muted">{hint}</p> : null}
    </div>
  );
}

export function Input({ invalid, className = '', ...rest }: ComponentProps<'input'> & { invalid?: boolean }) {
  const bad = !!invalid || rest['aria-invalid'] === true || rest['aria-invalid'] === 'true';
  return <input {...rest} aria-invalid={bad || undefined}
    className={`min-h-11 w-full rounded-lg border bg-surface px-3 text-[15px] text-ink outline-none transition focus:border-brand focus:ring-4 focus:ring-brand/15 ${bad ? 'border-red' : 'border-line'} ${className}`} />;
}

/** A password box with Show / Hide, so people can check what they typed (every password field uses it). */
export function PasswordInput({ className = '', ...rest }: Omit<ComponentProps<'input'>, 'type'> & { invalid?: boolean }) {
  const t = i18next.t.bind(i18next);
  const [show, setShow] = useState(false);
  return <div className="relative">
    <Input {...rest} type={show ? 'text' : 'password'} className={`pr-20 ${className}`} spellCheck={false} />
    <button type="button" onClick={() => setShow(v => !v)} aria-pressed={show} aria-label={t(show ? 'auth.hidePassword' : 'auth.showPassword')}
      className="absolute right-1 top-1 min-h-9 rounded-md px-3 text-sm font-semibold text-muted hover:bg-surface-2 hover:text-ink">{t(show ? 'auth.hide' : 'auth.show')}</button>
  </div>;
}

/** Strings from the catalogues may contain <b>…</b> and nothing else; render that without innerHTML. */
export function Rich({ text }: { text: string }) {
  return <>{text.split(/(<b>.*?<\/b>)/g).map((p, i) => (p.startsWith('<b>') ? <b key={i}>{p.slice(3, -4)}</b> : p))}</>;
}

export function Note({ tone = 'info', icon, children }: { tone?: 'info' | 'warn' | 'danger'; icon?: IconName; children: ReactNode }) {
  const c = tone === 'danger' ? 'bg-red-soft text-red' : tone === 'warn' ? 'bg-due-soft text-due' : 'bg-brand-soft text-brand';
  return (
    <div className={`flex items-start gap-2.5 rounded-xl px-3.5 py-3 text-sm ${c}`} role={tone === 'info' ? undefined : 'alert'}>
      <Icon name={icon ?? (tone === 'info' ? 'check' : 'alert')} size={18} className="mt-0.5" />
      <div className="text-ink">{children}</div>
    </div>
  );
}

/** Desk: a sheet from the right. Phone: from the bottom. Escape and the backdrop close it; focus stays inside. */
export function Modal({ title, sub, onClose, children, footer, wide }: { title: string; sub?: ReactNode; onClose: () => void; children: ReactNode; footer?: ReactNode; wide?: boolean | 'xl' }) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const prev = document.activeElement as HTMLElement | null;
    const b = box.current;
    (b?.querySelector<HTMLElement>('[autofocus], [data-autofocus]') ?? b?.querySelector<HTMLElement>('input:not([type=checkbox]), select, textarea')
      ?? [...(b?.querySelectorAll<HTMLElement>('[data-footer] button:not(:disabled)') ?? [])].at(-1) ?? b?.querySelector<HTMLElement>('button:not([data-close])'))?.focus();
    const key = (e: KeyboardEvent) => {
      // A sheet opened on top of this one (e.g. adding a person from the folio) handles its own keys.
      const top = e.target instanceof Element ? e.target.closest('[role=dialog]') : null;
      if (top && top !== box.current) return;
      if (e.key === 'Escape') onClose();
      if (e.key !== 'Tab' || !box.current) return;
      const f = [...box.current.querySelectorAll<HTMLElement>('button, input, select, textarea, a[href]')].filter(el => !el.hasAttribute('disabled'));
      const first = f[0], last = f[f.length - 1];
      if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last?.focus(); }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first?.focus(); }
    };
    document.addEventListener('keydown', key);
    return () => { document.removeEventListener('keydown', key); prev?.focus(); };
  }, [onClose]);
  return (
    <div className="fixed inset-0 z-40 flex justify-end bg-black/40 max-sm:items-end" onMouseDown={e => { if (e.target === e.currentTarget) onClose(); }}>
      <div ref={box} role="dialog" aria-modal="true" aria-label={title}
        className={`sheet-in flex max-h-full w-full flex-col bg-surface shadow-card sm:h-full ${wide === 'xl' ? 'sm:max-w-3xl' : wide ? 'sm:max-w-xl' : 'sm:max-w-md'} max-sm:max-h-[92%] max-sm:rounded-t-2xl`}>
        <div className="flex items-center gap-3 border-b border-line px-5 py-4">
          <div className="min-w-0 flex-1"><h2 className="truncate text-lg font-bold">{title}</h2>{sub && <div className="truncate text-sm text-muted">{sub}</div>}</div>
          <button type="button" data-close onClick={onClose} className="grid size-10 place-items-center rounded-lg hover:bg-surface-2" aria-label="Close"><Icon name="x" /></button>
        </div>
        <div className="flex-1 overflow-y-auto px-5 py-5">{children}</div>
        {footer && <div data-footer className="flex flex-wrap items-center justify-end gap-2 border-t border-line px-5 py-4">{footer}</div>}
      </div>
    </div>
  );
}

/* ---------- toasts: bottom-centre, 5 s, optional action (design-system §5) ---------- */
type Toast = { id: number; text: string; tone: 'ok' | 'error' };
const ToastCtx = createContext<(text: string, tone?: Toast['tone']) => void>(() => {});
export const useToast = () => useContext(ToastCtx);
export function Toasts({ children }: { children: ReactNode }) {
  const [list, setList] = useState<Toast[]>([]);
  const show = useCallback((text: string, tone: Toast['tone'] = 'ok') => {
    const id = Date.now() + Math.random();
    setList(l => [...l, { id, text, tone }]);
    setTimeout(() => setList(l => l.filter(t => t.id !== id)), 5000);
  }, []);
  return (
    <ToastCtx.Provider value={show}>
      {children}
      <div className="pointer-events-none fixed inset-x-0 bottom-5 z-50 flex flex-col items-center gap-2 px-4" aria-live="polite">
        {list.map(t => (
          <div key={t.id} className="toast-in pointer-events-auto flex max-w-lg items-center gap-2.5 rounded-xl bg-[#11142B] px-4 py-3 text-sm text-white shadow-card dark:bg-[#E8EAF7] dark:text-[#11142B]">
            <Icon name={t.tone === 'ok' ? 'check' : 'alert'} size={18} className={t.tone === 'ok' ? 'text-vac' : 'text-red'} />{t.text}
          </div>
        ))}
      </div>
    </ToastCtx.Provider>
  );
}

/* ---------- choices: segmented switch, chips, number stepper (design-system §5) ---------- */
export function Seg<T extends string>({ value, options, onChange, label }: { value: T; options: { v: T; label: ReactNode }[]; onChange: (v: T) => void; label: string }) {
  return (
    <div role="group" aria-label={label} className="inline-flex flex-wrap gap-0.5 rounded-[10px] bg-surface-3 p-[3px]">
      {options.map(o => (
        <button key={o.v} type="button" aria-pressed={value === o.v} onClick={() => onChange(o.v)}
          className={`inline-flex min-h-9 items-center gap-1.5 whitespace-nowrap rounded-lg px-3 text-sm font-semibold ${value === o.v ? 'bg-surface text-ink shadow-card' : 'text-muted hover:text-ink'}`}>{o.label}</button>
      ))}
    </div>
  );
}

export function Chip({ on, onClick, children, disabled }: { on: boolean; onClick: () => void; children: ReactNode; disabled?: boolean }) {
  return (
    <button type="button" aria-pressed={on} onClick={onClick} disabled={disabled}
      className={`inline-flex min-h-10 items-center gap-1.5 rounded-[10px] border px-3.5 text-sm font-semibold transition disabled:opacity-50 ${on ? 'border-brand bg-brand-soft text-ink ring-1 ring-brand' : 'border-line bg-surface hover:bg-surface-2'}`}>{children}</button>
  );
}

export function Stepper({ value, min, max, onChange, label }: { value: number; min: number; max: number; onChange: (v: number) => void; label: string }) {
  return (
    <div className="inline-flex items-center overflow-hidden rounded-[10px] border border-line bg-surface" role="group" aria-label={label}>
      <button type="button" className="grid size-10 place-items-center hover:bg-surface-2 disabled:opacity-40" disabled={value <= min} onClick={() => onChange(value - 1)} aria-label={`${label} −1`}><Icon name="minus" size={16} /></button>
      <output className="num min-w-8 text-center font-bold" aria-live="polite">{value}</output>
      <button type="button" className="grid size-10 place-items-center hover:bg-surface-2 disabled:opacity-40" disabled={value >= max} onClick={() => onChange(value + 1)} aria-label={`${label} +1`}><Icon name="plus" size={16} /></button>
    </div>
  );
}

/**
 * "Something went wrong" from any API error, in the words the API chose. The day lock's refusal (S17) is shown in the
 * person's language, since it can come from any screen that posts money.
 */
export const errText = (e: unknown) => ((e as { code?: unknown } | null)?.code === 'day_closed' && i18next.exists('dayLock.closed') ? i18next.t('dayLock.closed')
  : e instanceof Error ? e.message : String(e));
