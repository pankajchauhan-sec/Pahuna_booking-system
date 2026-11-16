/** Admin → Controls → Day-end summary (S7): when the business day ends, and who gets the owner's summary, how. */
import { checkEmail, checkMobile, type Check } from '@pahuna/domain';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api } from '../api';
import { FormField, useForm } from '../ui/form';
import { Button, errText, Field, Input, Note, Seg, useToast } from '../ui/kit';

/** Up to 5 recipients, each passing `rule` (the API takes at most 5 numbers and 5 emails). The first bad one is reported. */
function listOf(text: string, sep: RegExp, rule: (s: string) => Check): Check<string[]> {
  const items = text.split(sep).map(x => x.trim()).filter(Boolean), out: string[] = [];
  if (items.length > 5) return { ok: false, code: 'int_range', params: { min: 0, max: 5 } };
  for (const x of items) { const r = rule(x); if (!r.ok) return r; out.push(r.value); }
  return { ok: true, value: [...new Set(out)] };
}

interface Summary { auditHour: number; enabled: boolean; phones: string[]; emails: string[]; lang: 'en' | 'hi'; channels: { whatsapp: boolean; email: boolean } }

export function SummarySettings() {
  const { t } = useTranslation();
  const q = useQuery({ queryKey: ['summary-settings'], queryFn: () => api<Summary>('/admin/summary') });
  const [v, setV] = useState({ hour: '4', enabled: true, phones: '', emails: '', lang: 'en' as 'en' | 'hi' }), [busy, setBusy] = useState(false), [err, setErr] = useState('');
  const qc = useQueryClient(), toast = useToast();
  useEffect(() => { if (q.data) setV({ hour: String(q.data.auditHour), enabled: q.data.enabled, phones: q.data.phones.join(', '), emails: q.data.emails.join(', '), lang: q.data.lang }); }, [q.data]);
  const f = useForm();
  // Numbers are split on commas only, so "98370 10001" stays one number; emails on commas or spaces.
  const phones = listOf(v.phones, /[,;\n]+/, checkMobile), emails = listOf(v.emails, /[,;\s]+/, checkEmail);
  const save = async () => {
    if (!phones.ok || !emails.ok) return;
    setBusy(true); setErr('');
    try { await api('/admin/summary', { method: 'POST', body: { auditHour: Number(v.hour), enabled: v.enabled, phones: phones.value, emails: emails.value, lang: v.lang } }); toast(t('common.saved')); void qc.invalidateQueries({ queryKey: ['summary-settings'] }); }
    catch (e) { if (!f.fromServer(e)) setErr(errText(e)); } finally { setBusy(false); }
  };
  const c = q.data?.channels;
  return (
    <section className="rounded-2xl border border-line bg-surface p-5 shadow-card">
      <h2 className="mb-1 text-lg font-bold">{t('summary.title')}</h2>
      <p className="mb-4 text-sm text-muted">{t('summary.sub')}</p>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label={t('summary.hour')} hint={t('summary.hourHint')}>{(id, d) => <select id={id} aria-describedby={d} value={v.hour} onChange={e => setV({ ...v, hour: e.target.value })} className="min-h-11 rounded-lg border border-line bg-surface px-3">
          {[0, 1, 2, 3, 4, 5, 6, 7, 8].map(h => <option key={h} value={h}>{String(h).padStart(2, '0')}:00</option>)}</select>}</Field>
        <div className="flex flex-col gap-1.5"><span className="text-sm font-semibold">{t('summary.lang')}</span><Seg label={t('summary.lang')} value={v.lang} onChange={l => setV({ ...v, lang: l })} options={[{ v: 'en', label: 'English' }, { v: 'hi', label: 'हिन्दी' }]} /></div>
        <FormField form={f} name="phones" label={t('summary.phones')} hint={c?.whatsapp ? t('summary.ready') : t('summary.waOff')} check={phones}>{p => <Input {...p} value={v.phones}
          onChange={e => setV({ ...v, phones: e.target.value.replace(/[^\d+,;\s-]/g, '').slice(0, 100) })} inputMode="tel" autoComplete="off" maxLength={100} placeholder="98370 00001, 94111 00002" className="num" />}</FormField>
        <FormField form={f} name="emails" label={t('summary.emails')} hint={c?.email ? t('summary.ready') : t('summary.mailOff')} check={emails}>{p => <Input {...p} value={v.emails}
          onChange={e => setV({ ...v, emails: e.target.value.slice(0, 640) })} inputMode="email" autoComplete="off" autoCapitalize="none" spellCheck={false} maxLength={640} placeholder="owner@hotel.in" />}</FormField>
        <label className="flex cursor-pointer items-center gap-3 sm:col-span-2"><input type="checkbox" checked={v.enabled} onChange={e => setV({ ...v, enabled: e.target.checked })} className="size-5 accent-[var(--brand)]" />{t('summary.enabled')}</label>
      </div>
      {err && <div className="mt-3"><Note tone="danger">{err}</Note></div>}
      <Button kind="primary" className="mt-4" busy={busy} onClick={() => f.submit(save)}>{t('common.save')}</Button>
    </section>
  );
}
