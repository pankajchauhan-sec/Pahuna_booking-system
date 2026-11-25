/**
 * Bookings (design D6): the tape chart. Rooms by type down the side, days across; each type shows the rooms still free
 * every night, and a "no room yet" lane for bookings made by type. Drag a booking to another room or day; click an
 * empty day to book it; click a booking to manage it. Keyboard: N new booking, ← → move a week.
 */
import { addDays, daysBetween, isRealDate } from '@pahuna/domain';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useSearchParams } from 'react-router';
import { api, type Me } from '../api';
import { typeName } from '../desk/types';
import { fmtDay } from '../format';
import { Icon } from '../ui/Icon';
import { Button, errText, Note, useToast } from '../ui/kit';
import { ImportPanel } from '../admin/ImportPanel';
import { BookingDrawer } from './BookingDrawer';
import { NewBooking, type NewBookingSeed } from './NewBooking';
import type { Tape, TapeStay } from './types';

const W = 64, LABEL = 150; // px per night, room label column
const STATUS_STYLE: Record<string, string> = {
  hold: 'tape-hold text-ink', confirmed: 'bg-arr text-white', in_house: 'bg-occ text-white', checked_out: 'bg-surface-3 text-muted',
};

export function Bookings({ me }: { me: Me }) {
  const { t, i18n } = useTranslation();
  const lang = i18n.language;
  const [params, setParams] = useSearchParams();
  const [from, setFrom] = useState<string | null>(null);
  const tape = useQuery({ queryKey: ['tape', from], queryFn: () => api<Tape>(`/bookings/tape${from ? `?from=${from}&days=14` : ''}`), refetchInterval: 60_000 });
  const [open, setOpen] = useState<{ bookingId: string; stayId: string } | null>(null), [seed, setSeed] = useState<NewBookingSeed | null>(null);
  const [drag, setDrag] = useState<TapeStay | null>(null);
  const qc = useQueryClient(), toast = useToast();
  const readOnly = me.access.mode === 'read_only';
  const boss = me.user.role === 'owner' || me.user.role === 'manager', [importing, setImporting] = useState(false);
  const refresh = () => { void qc.invalidateQueries({ queryKey: ['tape'] }); void qc.invalidateQueries({ queryKey: ['rack'] }); };

  const d = tape.data, start = d?.from ?? '';
  useEffect(() => { if (params.get('new') && !readOnly) { setSeed({}); setParams({}, { replace: true }); } }, [params, readOnly, setParams]);
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (open || seed || document.querySelector('[role=dialog]') || e.ctrlKey || e.metaKey || e.altKey || /INPUT|TEXTAREA|SELECT/.test((e.target as HTMLElement).tagName) || !d) return;
      if (e.key.toLowerCase() === 'n' && !readOnly) { e.preventDefault(); setSeed({}); }
      else if (e.key === 'ArrowRight') setFrom(addDays(d.from, 7));
      else if (e.key === 'ArrowLeft') setFrom(addDays(d.from, -7));
    };
    document.addEventListener('keydown', key);
    return () => document.removeEventListener('keydown', key);
  }, [open, seed, d, readOnly]);

  const days = useMemo(() => (d ? Array.from({ length: d.days }, (_, i) => addDays(d.from, i)) : []), [d]);
  if (tape.isPending) return <p className="text-muted">{t('common.loading')}</p>;
  if (tape.isError) return <Note tone="danger">{errText(tape.error)}</Note>;
  const tp = tape.data;

  /** Drop a booking on a room row (or the type's "no room yet" lane) at a day. */
  const drop = async (roomId: string | null, typeId: string, day: string) => {
    const s = drag; setDrag(null);
    if (!s || readOnly) return;
    if (s.typeId !== typeId) { toast(t('tape.otherType'), 'error'); return; }
    if (s.status !== 'confirmed' && !(s.status === 'hold' && roomId === null)) { toast(t('tape.cantMove'), 'error'); return; }
    try {
      if (day !== s.arrival) await api(`/bookings/stays/${s.id}/dates`, { method: 'POST', body: { arrival: day, nights: daysBetween(s.arrival, s.departure) } });
      if (roomId !== s.roomId) await api(`/bookings/stays/${s.id}/room`, { method: 'POST', body: { roomId } });
      toast(t('tape.moved', { ref: s.ref }));
    } catch (e) { toast(errText(e), 'error'); }
    refresh();
  };

  return (
    <div className="mx-auto max-w-[1600px]">
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <Button icon="arrow" className="[&>svg]:rotate-180" aria-label={t('tape.prev')} onClick={() => setFrom(addDays(start, -7))}>{''}</Button>
        <Button onClick={() => setFrom(null)}>{t('billing.today')}</Button>
        <Button icon="arrow" aria-label={t('tape.next')} onClick={() => setFrom(addDays(start, 7))}>{''}</Button>
        <label className="flex min-h-10 items-center gap-2 rounded-[10px] border border-line bg-surface px-3 text-sm"><Icon name="calendar" size={16} className="text-muted" />
          <input type="date" value={start} onChange={e => isRealDate(e.target.value) && setFrom(e.target.value)} aria-label={t('tape.jump')} className="bg-transparent outline-none" /></label>
        <span className="flex-1" />
        <Legend />
        {boss && <Button kind={importing ? 'primary' : 'secondary'} icon="download" onClick={() => setImporting(!importing)}>{t('imp.open')}</Button>}
        <Button kind="primary" icon="plus" disabled={readOnly} onClick={() => setSeed({})}>{t('tape.new')} <kbd className="rounded border border-white/40 px-1.5 text-xs">N</kbd></Button>
      </div>
      {importing && <div className="mb-4"><ImportPanel kind="bookings" readOnly={readOnly} exportable={me.user.role === 'owner'} onImported={() => setImporting(false)} /></div>}

      <div className="overflow-x-auto rounded-2xl border border-line bg-surface shadow-card">
        <div style={{ width: LABEL + W * tp.days }} className="relative">
          <div className="sticky top-0 z-10 flex border-b border-line bg-surface-2">
            <div style={{ width: LABEL }} className="shrink-0 px-3 py-2 text-xs font-bold uppercase tracking-wide text-muted">{t('tape.room')}</div>
            {days.map(day => (
              <div key={day} style={{ width: W }} className={`shrink-0 border-l border-line py-1.5 text-center text-xs ${day === tp.today ? 'bg-brand-soft font-bold text-brand' : 'text-muted'}`}>
                <div>{new Date(`${day}T00:00:00Z`).toLocaleDateString(lang === 'hi' ? 'hi-IN' : 'en-IN', { weekday: 'short', timeZone: 'UTC' })}</div>
                <div className="num text-sm font-semibold text-ink">{Number(day.slice(8))}</div>
              </div>))}
          </div>

          {tp.types.map(ty => {
            const rooms = tp.rooms.filter(r => r.typeId === ty.id), stays = tp.stays.filter(s => s.typeId === ty.id);
            const lanes = laneUp(stays.filter(s => !s.roomId));
            return (
              <section key={ty.id} aria-label={typeName(ty, lang)}>
                <div className="flex border-b border-line bg-surface-2/60">
                  <div style={{ width: LABEL }} className="shrink-0 truncate px-3 py-1.5 text-sm font-bold">{typeName(ty, lang)}</div>
                  {days.map(day => { const n = tp.free[ty.id]?.[day] ?? 0; return (
                    <div key={day} style={{ width: W }} title={t('tape.freeTitle', { count: n })} className={`num shrink-0 border-l border-line py-1.5 text-center text-xs font-bold ${n > 0 ? 'text-vac' : 'text-red'}`}>{n}</div>); })}
                </div>
                {[...lanes, ...(lanes.length ? [] : [[]])].map((lane, i) => (
                  <Row key={`u${i}`} label={i === 0 ? t('tape.noRoom') : ''} muted days={days} stays={lane} tp={tp} canDrop={!!drag && drag.typeId === ty.id}
                    onDrop={day => void drop(null, ty.id, day)} onDrag={setDrag} onOpen={s => setOpen({ bookingId: s.bookingId, stayId: s.id })}
                    onEmpty={day => !readOnly && day >= tp.today && setSeed({ arrival: day, typeId: ty.id })} />
                ))}
                {rooms.map(r => (
                  <Row key={r.id} label={r.number} sub={r.oooReason ? t('state.ooo') : undefined} days={days} stays={stays.filter(s => s.roomId === r.id)} tp={tp}
                    canDrop={!!drag && drag.typeId === ty.id} onDrop={day => void drop(r.id, ty.id, day)} onDrag={setDrag}
                    onOpen={s => setOpen({ bookingId: s.bookingId, stayId: s.id })} onEmpty={day => !readOnly && day >= tp.today && setSeed({ arrival: day, typeId: ty.id, roomId: r.id, roomNumber: r.number })} />
                ))}
              </section>
            );
          })}
        </div>
      </div>
      <p className="mt-2 text-xs text-muted">{t('tape.hint')}</p>

      {seed && <NewBooking seed={seed} today={tp.today} types={tp.types} regime={tp.regime} onClose={() => setSeed(null)}
        onDone={(ref, bookingId) => { setSeed(null); toast(t('booking.made', { ref })); refresh(); setOpen({ bookingId, stayId: '' }); }} />}
      {open && <BookingDrawer bookingId={open.bookingId} stayId={open.stayId} tape={tp} readOnly={readOnly} onClose={() => setOpen(null)} onChanged={refresh} />}
    </div>
  );
}

/** Bookings without a room, packed into as few lanes as possible (no two overlapping in one lane). */
function laneUp(stays: TapeStay[]): TapeStay[][] {
  const lanes: TapeStay[][] = [];
  for (const s of [...stays].sort((a, b) => a.arrival.localeCompare(b.arrival))) {
    const lane = lanes.find(l => l.every(o => o.departure <= s.arrival || o.arrival >= s.departure));
    if (lane) lane.push(s); else lanes.push([s]);
  }
  return lanes;
}

function Row({ label, sub, muted, days, stays, tp, canDrop, onDrop, onDrag, onOpen, onEmpty }: {
  label: string; sub?: string; muted?: boolean; days: string[]; stays: TapeStay[]; tp: Tape; canDrop: boolean;
  onDrop: (day: string) => void; onDrag: (s: TapeStay | null) => void; onOpen: (s: TapeStay) => void; onEmpty: (day: string) => void;
}) {
  const { t, i18n } = useTranslation();
  const [over, setOver] = useState<string | null>(null);
  const first = days[0]!, last = addDays(days.at(-1)!, 1);
  return (
    <div className="relative flex h-11 border-b border-line last:border-b-0">
      <div style={{ width: LABEL }} className={`flex shrink-0 items-center gap-2 px-3 ${muted ? 'text-xs italic text-muted' : 'num font-bold'}`}>
        {label}{sub && <span className="s-ooo state-tag rounded-full px-1.5 text-[11px] font-bold not-italic">{sub}</span>}</div>
      {days.map(day => (
        <button key={day} type="button" tabIndex={-1} aria-label={`${label} ${day}`} style={{ width: W }}
          className={`shrink-0 border-l border-line ${day === tp.today ? 'bg-brand-soft/40' : ''} ${over === day && canDrop ? 'bg-brand/20' : day >= tp.today ? 'hover:bg-surface-2' : ''}`}
          onClick={() => onEmpty(day)} onDragOver={e => { if (canDrop) { e.preventDefault(); setOver(day); } }} onDragLeave={() => setOver(null)}
          onDrop={e => { e.preventDefault(); setOver(null); onDrop(day); }} />
      ))}
      {stays.map(s => {
        const a = s.arrival < first ? first : s.arrival, dep = s.departure > last ? last : s.departure;
        const left = LABEL + daysBetween(first, a) * W + (s.arrival < first ? 0 : W / 2), right = LABEL + daysBetween(first, dep) * W + (s.departure > last ? 0 : W / 2);
        const expired = s.status === 'hold' && s.holdExpiresAt && Date.parse(s.holdExpiresAt) < Date.now();
        const movable = s.status === 'confirmed' || s.status === 'hold';
        return (
          <button key={s.id} type="button" draggable={movable} onDragStart={e => { e.dataTransfer.effectAllowed = 'move'; onDrag(s); }} onDragEnd={() => onDrag(null)}
            onClick={() => onOpen(s)} style={{ left: left + 2, width: Math.max(right - left - 4, 24) }}
            title={`#${s.ref} ${s.group ? `${s.group} · ` : ''}${s.guest} · ${fmtDay(s.arrival, i18n.language)} → ${fmtDay(s.departure, i18n.language)}`}
            className={`absolute top-1.5 flex h-8 items-center gap-1 overflow-hidden rounded-lg px-2 text-left text-xs font-semibold shadow-sm ${STATUS_STYLE[s.status]} ${expired ? 'opacity-50' : ''} ${movable ? 'cursor-grab' : ''}`}>
            {s.status === 'hold' && <Icon name="clock" size={13} />}
            {s.group && <Icon name="users" size={12} />}
            <span className="truncate">{s.group ?? s.guest}</span>
            {s.roomsInBooking > 1 && <span className="shrink-0 rounded bg-black/15 px-1 text-[10px]">×{s.roomsInBooking}</span>}
            {expired && <span className="shrink-0 text-[10px]">{t('tape.expired')}</span>}
          </button>
        );
      })}
    </div>
  );
}

function Legend() {
  const { t } = useTranslation();
  const item = (cls: string, label: string) => <span className="flex items-center gap-1.5"><i className={`inline-block h-3 w-5 rounded ${cls}`} />{label}</span>;
  return <div className="flex flex-wrap items-center gap-3 text-xs text-muted">{item('bg-arr', t('tape.booked'))}{item('tape-hold border border-line', t('tape.hold'))}{item('bg-occ', t('state.occ'))}{item('bg-surface-3', t('tape.left'))}</div>;
}
