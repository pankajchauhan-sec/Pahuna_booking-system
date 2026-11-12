/** Small pieces the console screens share: page header, panels, status and plan labels, warning tags. */
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Icon, type IconName } from '../ui/Icon';
import { SERIOUS, type Client } from './data';

export function PageHead({ title, sub, children }: { title: string; sub?: ReactNode; children?: ReactNode }) {
  return (
    <div className="mb-5 flex flex-wrap items-end gap-3">
      <div className="min-w-0 flex-1"><h1 className="text-2xl font-bold">{title}</h1>{sub && <p className="mt-0.5 text-sm text-muted">{sub}</p>}</div>
      {children}
    </div>
  );
}

export function Panel({ title, icon, actions, children, className = '' }: { title?: string; icon?: IconName; actions?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={`rounded-2xl border border-line bg-surface shadow-card ${className}`}>
      {title && <div className="flex flex-wrap items-center gap-2 border-b border-line px-4 py-3">
        {icon && <Icon name={icon} size={18} className="text-muted" />}<h2 className="flex-1 font-bold">{title}</h2>{actions}
      </div>}
      <div className="p-4">{children}</div>
    </section>
  );
}

/** A label: value list, two columns on wide screens. */
export function Facts({ rows }: { rows: [string, ReactNode][] }) {
  return (
    <dl className="grid gap-x-6 gap-y-2.5 text-sm sm:grid-cols-[minmax(120px,max-content)_1fr]">
      {rows.map(([k, v]) => <div key={k} className="contents"><dt className="text-muted">{k}</dt><dd className="min-w-0 break-words font-medium">{v ?? '—'}</dd></div>)}
    </dl>
  );
}

const TONE = { ok: 'bg-vac-soft text-vac', warn: 'bg-due-soft text-due', bad: 'bg-red-soft text-red', info: 'bg-brand-soft text-brand', muted: 'bg-surface-3 text-muted' } as const;
export const Tag = ({ tone = 'muted', children }: { tone?: keyof typeof TONE; children: ReactNode }) =>
  <span className={`inline-flex items-center whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-bold ${TONE[tone]}`}>{children}</span>;

export function StatusTag({ c }: { c: Pick<Client, 'status' | 'renewal'> }) {
  const { t } = useTranslation();
  const tone = c.status === 'suspended' || c.renewal === 'expired' || c.renewal === 'trial_ended' ? 'bad' : c.renewal ? 'warn' : c.status === 'trial' ? 'info' : 'ok';
  return <Tag tone={tone}>{c.renewal === 'expired' || c.renewal === 'trial_ended' ? t(`cn.renewal.${c.renewal}`) : t(`cn.status.${c.status}`)}</Tag>;
}

export function Warnings({ list }: { list: string[] }) {
  const { t } = useTranslation();
  if (!list.length) return <span className="inline-flex items-center gap-1 text-sm text-muted"><Icon name="check" size={14} />{t('cn.ok')}</span>;
  return <div className="flex flex-wrap gap-1">{list.map(w => <Tag key={w} tone={SERIOUS.includes(w) ? 'bad' : 'warn'}>{t(`console.warn.${w}`)}</Tag>)}</div>;
}

export const Empty = ({ children }: { children: ReactNode }) => <p className="rounded-xl border border-dashed border-line px-4 py-8 text-center text-sm text-muted">{children}</p>;

/** A <select> styled like the kit's inputs. */
export function Select({ value, onChange, options, id, label, className = '' }: { value: string; onChange: (v: string) => void; options: { v: string; label: string }[]; id?: string; label?: string; className?: string }) {
  return (
    <select id={id} aria-label={label} value={value} onChange={e => onChange(e.target.value)}
      className={`min-h-11 rounded-lg border border-line bg-surface px-3 text-[15px] text-ink outline-none focus:border-brand focus:ring-4 focus:ring-brand/15 ${className}`}>
      {options.map(o => <option key={o.v} value={o.v}>{o.label}</option>)}
    </select>
  );
}

export function TextArea({ id, value, onChange, rows = 3, placeholder, maxLength }: { id?: string; value: string; onChange: (v: string) => void; rows?: number; placeholder?: string; maxLength?: number }) {
  return <textarea id={id} value={value} rows={rows} placeholder={placeholder} maxLength={maxLength} onChange={e => onChange(e.target.value)}
    className="w-full rounded-lg border border-line bg-surface px-3 py-2 text-[15px] text-ink outline-none focus:border-brand focus:ring-4 focus:ring-brand/15" />;
}

/** A secret shown exactly once (activation key, console password): big, copyable, with a warning. */
export function ShownOnce({ label, value, mono = true }: { label: string; value: string; mono?: boolean }) {
  const { t } = useTranslation();
  return (
    <div className="rounded-xl border border-brand/40 bg-brand-soft p-3.5">
      <p className="mb-1 text-sm font-semibold">{label}</p>
      <div className="flex flex-wrap items-center gap-2">
        <code className={`flex-1 select-all break-all text-lg font-bold ${mono ? 'font-mono tracking-wide' : ''}`}>{value}</code>
        <CopyButton text={value} />
      </div>
      <p className="mt-1.5 text-xs text-muted">{t('cn.shownOnce')}</p>
    </div>
  );
}

export function CopyButton({ text, label }: { text: string; label?: string }) {
  const { t } = useTranslation();
  return (
    <button type="button" onClick={() => void navigator.clipboard?.writeText(text)}
      className="inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-line bg-surface px-3 text-sm font-semibold hover:bg-surface-2">
      <Icon name="copy" size={16} />{label ?? t('cn.copy')}
    </button>
  );
}

export const planLabel = (plan: string, t: (k: string) => string) => t(`cn.plan.${plan}`);
