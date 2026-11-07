/**
 * Housekeeping board (supervisor, front desk, manager, owner): the team at a glance (who is cleaning what, how many
 * rooms each has, done today), then every room that needs work, most urgent first, to give out with one tap.
 * Updates live; re-reads every 60 s as a safety net.
 */
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api, type Me } from '../api';
import { initials } from '../shell/Shell';
import { Icon } from '../ui/Icon';
import { Button, errText, Note, Seg, useToast } from '../ui/kit';
import { minsSince, NEED_STYLE, type HkBoard as Board, type HkRoom } from './types';

export function HkBoard({ me }: { me: Me }) {
  const { t, i18n } = useTranslation();
  const lang = i18n.language as 'en' | 'hi';
  const q = useQuery({ queryKey: ['hk-board'], queryFn: () => api<Board>('/hk/board'), refetchInterval: 60_000 });
  const [show, setShow] = useState<'work' | 'all'>('work'), [busy, setBusy] = useState<string | null>(null);
  const qc = useQueryClient(), toast = useToast();
  const readOnly = me.access.mode === 'read_only';

  const act = async (r: HkRoom, path: string, body: unknown, msg: string) => {
    setBusy(r.id);
    try { await api(`/hk/rooms/${r.id}/${path}`, { method: 'POST', body }); toast(msg); void qc.invalidateQueries({ queryKey: ['hk-board'] }); void qc.invalidateQueries({ queryKey: ['rack'] }); }
    catch (e) { toast(errText(e), 'error'); } finally { setBusy(null); }
  };

  if (q.isPending) return <p className="text-muted">{t('common.loading')}</p>;
  if (q.isError) return <Note tone="danger">{errText(q.error)}</Note>;
  const b = q.data, rooms = show === 'work' ? b.rooms.filter(r => r.need !== 'none' || r.issue || r.startedAt) : b.rooms;
  const unassigned = b.rooms.filter(r => r.need !== 'none' && r.need !== 'after_checkout' && !r.assignee).length;

  return (
    <div className="mx-auto max-w-6xl">
      <div className="mb-5 grid grid-cols-[repeat(auto-fill,minmax(210px,1fr))] gap-2.5">
        {b.staff.map(s => (
          <div key={s.id} className="flex items-center gap-3 rounded-xl border border-line bg-surface p-3">
            <span className={`relative grid size-10 shrink-0 place-items-center rounded-full bg-brand-soft text-sm font-bold text-brand ${s.cleaning ? 'ring-2 ring-vac' : ''}`}>{initials(s.name)}</span>
            <div className="min-w-0">
              <b className="block truncate">{s.name}</b>
              <span className="block truncate text-xs text-muted">{s.cleaning ? <span className="font-semibold text-vac">{t('hk.cleaningNow', { room: s.cleaning })}</span> : t('hk.roomsOpen', { count: s.open })}
                {' · '}{t('hk.doneToday', { count: s.doneToday })}{s.avgMinutes != null ? ` · ${t('hk.avg', { mins: s.avgMinutes })}` : ''}</span>
            </div>
          </div>))}
      </div>

      <div className="mb-3 flex flex-wrap items-center gap-3">
        <Seg label={t('hk.show')} value={show} onChange={setShow} options={[{ v: 'work', label: t('hk.needsWork') }, { v: 'all', label: t('hk.allRooms') }]} />
        {unassigned > 0 && <span className="flex items-center gap-1.5 text-sm font-semibold text-due"><Icon name="alert" size={16} />{t('hk.unassigned', { count: unassigned })}</span>}
      </div>

      {rooms.length === 0 ? <div className="rounded-2xl border border-line bg-surface p-8 text-center text-muted shadow-card"><Icon name="check" size={28} className="mx-auto mb-2 text-vac" />{t('hk.allDone')}</div> : (
        <div className="overflow-hidden rounded-2xl border border-line bg-surface shadow-card">
          <ul className="divide-y divide-line">
            {rooms.map(r => (
              <li key={r.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3">
                <div className="w-24"><b className="num text-xl">{r.number}</b><span className="block truncate text-xs text-muted">{lang === 'hi' && r.type.hi ? r.type.hi : r.type.en}</span></div>
                <div className="min-w-48 flex-1">
                  <span className={`${NEED_STYLE[r.need]} state-tag inline-flex rounded-full px-2.5 py-0.5 text-xs font-bold`}>{t(`hk.need.${r.need}`)}</span>
                  <span className="mt-0.5 block truncate text-sm text-muted">{r.oooReason ? `${t('state.ooo')}: ${r.oooReason}` : r.guest ? (r.arrivingToday && !r.departure ? t('hk.arriving', { name: r.guest }) : r.guest) : ''}</span>
                  {r.issue && <span className="mt-1 flex items-center gap-1.5 text-sm font-semibold text-red"><Icon name="wrench" size={14} />{r.issue}
                    {!readOnly && <button type="button" className="ml-1 text-xs font-semibold text-brand underline" onClick={() => void act(r, 'issue', { note: null }, t('hk.issueCleared', { room: r.number }))}>{t('hk.fixed')}</button>}</span>}
                </div>
                <select aria-label={t('hk.giveTo', { room: r.number })} value={r.assignee?.id ?? ''} disabled={readOnly || busy === r.id || r.need === 'none' || r.need === 'inspect'}
                  onChange={e => void act(r, 'assign', { userId: e.target.value || null }, e.target.value ? t('hk.given', { room: r.number, name: b.staff.find(s => s.id === e.target.value)?.name }) : t('hk.taken', { room: r.number }))}
                  className="min-h-10 w-44 rounded-lg border border-line bg-surface px-2 text-sm">
                  <option value="">{t('hk.nobody')}</option>
                  {b.staff.map(s => <option key={s.id} value={s.id}>{s.name} ({s.open})</option>)}
                </select>
                <div className="flex w-56 items-center justify-end gap-2">
                  {r.need === 'inspect' ? !readOnly && <>
                    <Button className="!min-h-9 text-sm" busy={busy === r.id} onClick={() => { const note = window.prompt(t('hk.whatToFix', { room: r.number })); if (note && note.trim().length >= 3) void act(r, 'inspect', { pass: false, note: note.trim() }, t('hk.sentBack', { room: r.number })); }}>{t('hk.cleanAgain')}</Button>
                    <Button className="!min-h-9 text-sm" icon="check" busy={busy === r.id} onClick={() => void act(r, 'inspect', { pass: true }, t('hk.passedToast', { room: r.number }))}>{t('hk.passed')}</Button></>
                  : r.startedAt ? <>
                    <span className="flex items-center gap-1 text-sm font-semibold text-vac"><span className="size-2 animate-pulse rounded-full bg-vac" />{t('hk.minutes', { mins: minsSince(r.startedAt) })}</span>
                    {!readOnly && <Button className="!min-h-9 text-sm" icon="check" busy={busy === r.id} onClick={() => void act(r, 'done', undefined, t('hk.doneToast', { room: r.number }))}>{t('hk.done')}</Button>}</>
                    : !readOnly && r.need !== 'none' && r.need !== 'after_checkout' && <>
                      <Button className="!min-h-9 text-sm" busy={busy === r.id} disabled={!r.assignee} onClick={() => void act(r, 'start', undefined, t('hk.started', { room: r.number }))}>{t('hk.start')}</Button>
                      <Button className="!min-h-9 text-sm" icon="check" busy={busy === r.id} onClick={() => void act(r, 'done', undefined, t('hk.doneToast', { room: r.number }))}>{t('hk.done')}</Button></>}
                </div>
              </li>))}
          </ul>
        </div>)}
    </div>
  );
}
