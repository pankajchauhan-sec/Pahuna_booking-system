/**
 * Announcements: a message to every hotel or to chosen ones, shown as a banner the staff can dismiss. Cloud hotels see
 * it at once; an offline PC with its next sync (every 2 minutes when online).
 */
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api } from '../api';
import { checkDate, checkText } from '@pahuna/domain';
import { FormField, NoteInput, useForm } from '../ui/form';
import { Button, Chip, errText, Field, Input, Note, Seg, useToast } from '../ui/kit';
import { useAct } from './ClientPage';
import { addDaysIso, fmtDate, fmtWhen, istDay, useClients } from './data';
import { Empty, PageHead, Panel, Tag } from './parts';

interface Ann { id: number; at: string; en: string; hi: string | null; tone: 'info' | 'warn'; endsAt: string; endedAt: string | null; by: string; active: boolean; to: { id: string; name: string }[] | null }

export function Announcements() {
  const { t, i18n } = useTranslation();
  const q = useQuery({ queryKey: ['console', 'announcements'], queryFn: () => api<{ announcements: Ann[] }>('/platform/announcements') });
  const clients = useClients();
  const [en, setEn] = useState(''), [hi, setHi] = useState(''), [tone, setTone] = useState<'info' | 'warn'>('info'), [all, setAll] = useState(true), [pick, setPick] = useState<string[]>([]),
    [until, setUntil] = useState(addDaysIso(istDay(), 3)), [busy, setBusy] = useState(false), [err, setErr] = useState('');
  const act = useAct(), toast = useToast(), form = useForm();
  const send = async () => {
    setBusy(true); setErr('');
    try { await act('/platform/announcements', { en: en.trim(), hi: hi.trim() || undefined, tone, properties: all ? null : pick, until }, t('cn.ann.sent')); setEn(''); setHi(''); setPick([]); form.reset(); }
    catch (e) { if (!form.fromServer(e)) setErr(errText(e)); } finally { setBusy(false); }
  };
  return (
    <>
      <PageHead title={t('cn.nav.announcements')} sub={t('cn.ann.sub')} />
      <div className="grid gap-5 lg:grid-cols-[minmax(320px,460px)_1fr]">
        <Panel title={t('cn.ann.new')} icon="chat">
          <div className="flex flex-col gap-4">
            <FormField form={form} name="en" label={t('cn.ann.en')} check={checkText(en, 300, 3)}>{p => <NoteInput {...p} value={en} onValue={setEn} rows={3} max={300} />}</FormField>
            <FormField form={form} name="hi" label={t('cn.ann.hi')} hint={t('cn.ann.hiHint')} check={checkText(hi, 300)}>{p => <NoteInput {...p} value={hi} onValue={setHi} rows={2} max={300} lang="hi" />}</FormField>
            <Field label={t('cn.ann.tone')}>{() => <Seg label={t('cn.ann.tone')} value={tone} onChange={setTone} options={[{ v: 'info', label: t('cn.ann.info') }, { v: 'warn', label: t('cn.ann.warn') }]} />}</Field>
            <Field label={t('cn.ann.to')}>{() => <Seg label={t('cn.ann.to')} value={all ? 'all' : 'some'} onChange={v => setAll(v === 'all')} options={[{ v: 'all', label: t('cn.ann.all') }, { v: 'some', label: t('cn.ann.some') }]} />}</Field>
            {!all && <div className="flex max-h-48 flex-wrap gap-1.5 overflow-y-auto">{(clients.data?.clients ?? []).map(c =>
              <Chip key={c.id} on={pick.includes(c.id)} onClick={() => setPick(p => (p.includes(c.id) ? p.filter(x => x !== c.id) : [...p, c.id]))}>{c.name}</Chip>)}</div>}
            <FormField form={form} name="until" label={t('cn.ann.until')} check={checkDate(until)}>{p => <Input {...p} type="date" value={until} min={istDay()} onChange={e => e.target.value && setUntil(e.target.value)} className="w-48" />}</FormField>
            {en.trim().length >= 3 && <div className={`rounded-lg border px-3 py-2 text-sm ${tone === 'warn' ? 'border-due/30 bg-due-soft' : 'border-brand/30 bg-brand-soft'}`}><b>{t('cn.ann.preview')}:</b> {i18n.language === 'hi' && hi ? hi : en}</div>}
            {err && <Note tone="danger">{err}</Note>}
            <Button kind="primary" busy={busy} disabled={!all && !pick.length} onClick={() => form.submit(send)}>{t('cn.ann.send')}</Button>
          </div>
        </Panel>
        <Panel title={t('cn.ann.list')} icon="clock">
          {q.data && q.data.announcements.length === 0 ? <Empty>{t('cn.ann.none')}</Empty> : (
            <ul className="-my-1 divide-y divide-line">{(q.data?.announcements ?? []).map(a => (
              <li key={a.id} className="flex flex-wrap items-start gap-3 py-3">
                <div className="min-w-0 flex-1 text-sm"><p>{a.en}</p>{a.hi && <p className="text-muted">{a.hi}</p>}
                  <small className="text-muted">{a.by} · {fmtWhen(a.at, i18n.language)} · {a.to ? a.to.map(x => x.name).join(', ') : t('cn.ann.all')} · {t('cn.ann.till', { date: fmtDate(a.endsAt, i18n.language) })}</small></div>
                <Tag tone={a.active ? (a.tone === 'warn' ? 'warn' : 'info') : 'muted'}>{a.active ? t('cn.ann.showing') : t('cn.ann.ended')}</Tag>
                {a.active && <Button className="!min-h-9" kind="ghost" onClick={() => void act(`/platform/announcements/${a.id}/end`, {}, t('cn.ann.endedToast')).catch(e => toast(errText(e), 'error'))}>{t('cn.ann.end')}</Button>}
              </li>))}</ul>
          )}
        </Panel>
      </div>
    </>
  );
}
