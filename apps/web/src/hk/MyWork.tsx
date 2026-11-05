/**
 * The housekeeper's phone ("My work"): only my rooms, most urgent first, as big cards with one obvious button.
 * Start → Done (the desk sees the room turn Ready), and "Report a problem" for anything broken. Touch-first, large type,
 * works in Hindi. Refreshes every 15 s, and when the phone comes back to the page.
 */
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api, type Me } from '../api';
import { Icon } from '../ui/Icon';
import { Button, errText, Note, useToast } from '../ui/kit';
import { minsSince, NEED_STYLE, type HkRoom, type MyWork as Work } from './types';

export function MyWork({ me }: { me: Me }) {
  const { t, i18n } = useTranslation();
  const lang = i18n.language as 'en' | 'hi';
  const q = useQuery({ queryKey: ['my-work'], queryFn: () => api<Work>('/my-work'), refetchInterval: 15_000 });
  const [busy, setBusy] = useState<string | null>(null), [reporting, setReporting] = useState<HkRoom | null>(null), [note, setNote] = useState('');
  const qc = useQueryClient(), toast = useToast();
  const readOnly = me.access.mode === 'read_only';

  const act = async (r: HkRoom, path: string, body: unknown, msg: string) => {
    setBusy(r.id);
    try { await api(`/my-work/rooms/${r.id}/${path}`, { method: 'POST', body }); toast(msg); setReporting(null); setNote(''); void qc.invalidateQueries({ queryKey: ['my-work'] }); }
    catch (e) { toast(errText(e), 'error'); } finally { setBusy(null); }
  };

  if (q.isPending) return <p className="text-muted">{t('common.loading')}</p>;
  if (q.isError) return <Note tone="danger">{errText(q.error)}</Note>;
  const w = q.data;
  return (
    <div className="mx-auto flex max-w-md flex-col gap-3">
      <div className="mb-1">
        <h2 className="text-2xl font-bold">{t('mywork.hello', { name: me.user.name.split(' ')[0] })}</h2>
        <p className="text-muted">{t('mywork.summary', { count: w.rooms.length })} · {t('hk.doneToday', { count: w.doneToday })}</p>
      </div>

      {w.rooms.length === 0 && <div className="rounded-2xl border border-line bg-surface p-8 text-center shadow-card">
        <div className="mx-auto mb-3 grid size-14 place-items-center rounded-full bg-vac-soft text-vac"><Icon name="check" size={28} /></div>
        <p className="text-lg font-semibold">{t('mywork.nothing')}</p><p className="text-muted">{t('mywork.nothingSub')}</p></div>}

      {w.rooms.map((r, i) => (
        <article key={r.id} className={`rounded-2xl border bg-surface p-4 shadow-card ${r.startedAt ? 'border-vac ring-2 ring-vac/30' : i === 0 ? 'border-brand/50' : 'border-line'}`}>
          <div className="flex items-start gap-3">
            <div className="flex-1">
              <p className="num text-4xl font-extrabold leading-none">{r.number}</p>
              <p className="mt-1 text-sm text-muted">{lang === 'hi' && r.type.hi ? r.type.hi : r.type.en}{r.floor ? ` · ${/^\d+$/.test(r.floor) ? t('desk.floor', { floor: r.floor }) : r.floor}` : ''}</p>
            </div>
            <span className={`${NEED_STYLE[r.need]} state-tag rounded-full px-3 py-1 text-sm font-bold`}>{t(`hk.need.${r.need}`)}</span>
          </div>
          <p className="mt-2 text-[15px]">{t(`mywork.why.${r.need}`, { name: r.guest ?? '' })}</p>
          {r.issue && <p className="mt-2 flex items-center gap-1.5 text-sm font-semibold text-red"><Icon name="wrench" size={15} />{r.issue}</p>}

          {reporting?.id === r.id ? (
            <form className="mt-3 flex flex-col gap-2" onSubmit={e => { e.preventDefault(); if (note.trim().length >= 3) void act(r, 'issue', { note: note.trim() }, t('mywork.reported')); }}>
              <label className="text-sm font-semibold" htmlFor={`issue-${r.id}`}>{t('mywork.whatsWrong')}</label>
              <textarea id={`issue-${r.id}`} value={note} onChange={e => setNote(e.target.value)} maxLength={200} rows={2} autoFocus
                className="rounded-lg border border-line bg-surface p-3 text-[15px] outline-none focus:border-brand" placeholder={t('mywork.issueHint')} />
              <div className="flex gap-2"><Button className="flex-1" onClick={() => setReporting(null)}>{t('common.cancel')}</Button>
                <Button kind="danger" type="submit" className="flex-1" busy={busy === r.id} disabled={note.trim().length < 3}>{t('mywork.send')}</Button></div>
            </form>
          ) : !readOnly && (
            <div className="mt-4 flex flex-col gap-2">
              {r.need === 'after_checkout' ? <p className="rounded-xl bg-surface-2 px-3 py-3 text-center text-sm font-semibold text-muted">{t('mywork.waitCheckout')}</p>
                : r.startedAt ? <Button kind="primary" icon="check" className="!min-h-14 text-lg" busy={busy === r.id} onClick={() => void act(r, 'done', undefined, t('hk.doneToast', { room: r.number }))}>
                  {t('mywork.done')} · {t('hk.minutes', { mins: minsSince(r.startedAt) })}</Button>
                : <Button kind="primary" icon="sparkle" className="!min-h-14 text-lg" busy={busy === r.id} onClick={() => void act(r, 'start', undefined, t('hk.started', { room: r.number }))}>{t('mywork.start')}</Button>}
              <Button icon="wrench" className="!min-h-11" onClick={() => { setReporting(r); setNote(''); }}>{t('mywork.report')}</Button>
            </div>
          )}
        </article>
      ))}
    </div>
  );
}
