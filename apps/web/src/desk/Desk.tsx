/**
 * Front desk home: the room rack (design D2). Tiles by floor in six states, counts that filter, search by room,
 * guest or phone, and today's work on the right. Keyboard first: "/" search, "W" walk-in, a digit starts a room number.
 * Updates live; re-reads every 60 s as a safety net.
 */
import type { RoomState } from '@pahuna/domain';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate } from 'react-router';
import { api, type Me } from '../api';
import { InvoiceView } from '../docs/InvoiceView';
import { fmtDay, inr } from '../format';
import { Icon, type IconName } from '../ui/Icon';
import { Button, errText, Note, useToast } from '../ui/kit';
import { CheckIn } from './CheckIn';
import { Checkout } from './Checkout';
import { FolioView } from './FolioView';
import { RoomDrawer } from './RoomDrawer';
import { typeName, type Rack, type RackRoom, type StayFacts } from './types';

export const STATE_ICON: Record<RoomState, IconName> = { vac: 'check', occ: 'user', dueout: 'out', arr: 'in', dirty: 'sparkle', ooo: 'wrench' };
type Filter = RoomState | 'all' | 'free';
export type DeskView = { kind: 'room'; roomId: string } | { kind: 'checkin'; roomId: string | null; arrival?: StayFacts } | { kind: 'folio'; stayId: string; addCharge?: boolean; move?: boolean }
  | { kind: 'checkout'; stayId: string } | { kind: 'invoice'; documentId: string } | null;

export const useRack = () => useQuery({ queryKey: ['rack'], queryFn: () => api<Rack>('/desk/rack'), refetchInterval: 60_000 });

export function Desk({ me }: { me: Me }) {
  const { t, i18n } = useTranslation();
  const lang = i18n.language;
  const rack = useRack(), qc = useQueryClient(), toast = useToast();
  // ?stay=<id> opens that guest's folio (links from the leak report and the owner's alerts, S17).
  const [filter, setFilter] = useState<Filter>('all'), [q, setQ] = useState(''), [view, setView] = useState<DeskView>(() => {
    const stay = new URLSearchParams(location.search).get('stay');
    return stay ? { kind: 'folio', stayId: stay } : null;
  });
  const search = useRef<HTMLInputElement>(null), nav = useNavigate();
  const readOnly = me.access.mode === 'read_only';
  const refresh = () => qc.invalidateQueries({ queryKey: ['rack'] });

  const rooms = rack.data?.rooms ?? [];
  const firstFree = rooms.find(r => r.state === 'vac') ?? rooms.find(r => r.state === 'dirty');
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (view || document.querySelector('[role=dialog]') || e.ctrlKey || e.metaKey || e.altKey || /INPUT|TEXTAREA|SELECT/.test((e.target as HTMLElement).tagName)) return;
      if (e.key === '/') { e.preventDefault(); search.current?.focus(); }
      else if (e.key.toLowerCase() === 'w' && !readOnly) { e.preventDefault(); setView({ kind: 'checkin', roomId: firstFree?.id ?? null }); }
      else if (e.key.toLowerCase() === 'n' && !readOnly) { e.preventDefault(); void nav('/bookings?new=1'); }
      else if (/^\d$/.test(e.key)) { e.preventDefault(); setQ(e.key); search.current?.focus(); }
    };
    document.addEventListener('keydown', key);
    return () => document.removeEventListener('keydown', key);
  }, [view, readOnly, firstFree, nav]);

  const count = useMemo(() => {
    const c = (s: RoomState) => rooms.filter(r => r.state === s).length;
    return { arr: rack.data?.arrivals.length ?? 0, occ: c('occ'), dueout: c('dueout'), dirty: c('dirty'), ooo: c('ooo'), vac: c('vac'), free: c('vac') + c('dirty') };
  }, [rooms, rack.data]);
  const floors = useMemo(() => [...new Set(rooms.map(r => r.floor))], [rooms]);

  if (rack.isPending) return <p className="text-muted">{t('common.loading')}</p>;
  if (rack.isError) return <Note tone="danger">{errText(rack.error)} <button type="button" className="font-semibold underline" onClick={() => void rack.refetch()}>{t('common.retry')}</button></Note>;
  const r = rack.data, types = new Map(r.types.map(x => [x.id, x]));
  if (!rooms.length) return <NoRooms isOwner={me.user.role === 'owner'} />;

  const sellable = rooms.length - count.ooo, sold = count.occ + count.dueout;
  const needle = q.trim().toLowerCase();
  const matches = (x: RackRoom) => !needle || x.number.toLowerCase().includes(needle) || !!x.stay && (x.stay.guest.name.toLowerCase().includes(needle) || (x.stay.guest.phone ?? '').includes(needle.replace(/\s/g, '')));
  const inFilter = (x: RackRoom) => filter === 'all' || x.state === filter || (filter === 'free' && (x.state === 'vac' || x.state === 'dirty'));
  const leaving = rooms.filter(x => x.state === 'dueout'), dirty = rooms.filter(x => x.state === 'dirty');
  const chips: [Exclude<Filter, 'all'>, string, number][] = [['arr', t('state.arr'), count.arr], ['dueout', t('state.dueout'), count.dueout], ['occ', t('state.occ'), count.occ], ['dirty', t('state.dirty'), count.dirty], ['ooo', t('state.ooo'), count.ooo], ['free', t('desk.freeTonight'), count.free]];
  const exact = rooms.find(x => x.number.toLowerCase() === needle);

  const markClean = async (x: RackRoom) => {
    try { await api(`/desk/rooms/${x.id}/clean`, { method: 'POST' }); toast(t('desk.cleaned', { room: x.number })); await refresh(); }
    catch (e) { toast(errText(e), 'error'); }
  };
  const after = (msg?: string) => { if (msg) toast(msg); void refresh(); };

  return (
    <div className="mx-auto max-w-[1500px]">
      <div className="mb-4 grid grid-cols-2 gap-2.5 sm:grid-cols-4 xl:grid-cols-7">
        <Kpi on={filter === 'all'} onClick={() => setFilter('all')} label={t('desk.allRooms')} value={rooms.length} sub={t('desk.soldTonight', { sold, total: sellable })} />
        {chips.map(([k, label, n]) => <Kpi key={k} on={filter === k} state={k === 'free' ? 'vac' : k} onClick={() => setFilter(filter === k ? 'all' : k)} label={label} value={n} />)}
      </div>

      <p className="mb-3 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm"><span className="font-semibold text-muted">{t('desk.freeByType')}:</span>
        {r.types.map(ty => <span key={ty.id} className="num">{typeName(ty, lang)} <b className={(r.freeTonight[ty.id] ?? 0) > 0 ? 'text-vac' : 'text-red'}>{r.freeTonight[ty.id] ?? 0}</b></span>)}</p>
      <div className="mb-4 flex flex-wrap items-center gap-2.5">
        <label className="flex min-h-11 w-full min-w-0 items-center gap-2 rounded-[10px] border border-line bg-surface px-3 focus-within:border-brand focus-within:ring-4 focus-within:ring-brand/15 sm:w-auto sm:max-w-md sm:flex-1">
          <Icon name="search" size={18} className="text-muted" />
          <input ref={search} value={q} onChange={e => setQ(e.target.value)} maxLength={40} placeholder={t('desk.search')} aria-label={t('desk.search')} autoComplete="off"
            onKeyDown={e => { if (e.key === 'Enter' && exact) setView({ kind: 'room', roomId: exact.id }); if (e.key === 'Escape') { setQ(''); e.currentTarget.blur(); } }}
            className="min-w-0 flex-1 bg-transparent outline-none" />
          <kbd className="rounded border border-line px-1.5 text-xs text-muted">/</kbd>
        </label>
        <span className="hidden flex-1 sm:block" />
        <Button kind="primary" icon="user" className="max-sm:w-full" disabled={readOnly || !firstFree} onClick={() => setView({ kind: 'checkin', roomId: firstFree?.id ?? null })}>
          {t('desk.walkIn')} <kbd className="rounded border border-white/40 px-1.5 text-xs">W</kbd></Button>
      </div>

      <div className="grid items-start gap-4 xl:grid-cols-[minmax(0,1fr)_320px]">
        <div>
          {floors.map(f => (
            <section key={f} className="mb-5">
              <div className="mb-2 flex items-center gap-2.5"><h3 className="text-xs font-bold uppercase tracking-wider text-muted">{/^\d+$/.test(f) ? t('desk.floor', { floor: f }) : f || t('desk.rooms')}</h3><hr className="flex-1 border-line" /></div>
              <div className="grid grid-cols-[repeat(auto-fill,minmax(150px,1fr))] gap-2.5">
                {rooms.filter(x => x.floor === f).map(x => (
                  <Tile key={x.id} room={x} type={typeName(types.get(x.typeId) ?? { nameEn: '', nameHi: '' }, lang)} today={r.today} checkoutTime={r.checkoutTime}
                    epRate={types.get(x.typeId)?.rates.EP ?? 0} dim={!inFilter(x) || !matches(x)} hit={!!exact && exact.id === x.id}
                    onOpen={() => setView({ kind: 'room', roomId: x.id })} />
                ))}
              </div>
            </section>
          ))}
        </div>

        <aside className="flex flex-col gap-3">
          <div className="rounded-2xl border border-line bg-surface p-4 shadow-card">
            <h3 className="flex items-center gap-2 font-bold"><Icon name="bed" size={18} />{t('desk.tonight')}</h3>
            <p className="mt-1 flex items-baseline gap-1.5"><b className="num text-3xl tracking-tight">{sellable ? Math.round(sold / sellable * 100) : 0}%</b><span className="text-muted">{t('desk.occupancy')}</span></p>
            <div className="my-2 h-2 overflow-hidden rounded-full bg-surface-3"><i className="block h-full rounded-full bg-brand" style={{ width: `${sellable ? sold / sellable * 100 : 0}%` }} /></div>
            <p className="text-sm text-muted">{t('desk.soldFree', { sold, total: sellable, free: count.free })}</p>
          </div>

          <div className="rounded-2xl border border-line bg-surface p-4 shadow-card">
            <h3 className="mb-2 flex items-center gap-2 font-bold"><Icon name="in" size={18} />{t('desk.arrivingToday')}<span className="s-arr state-tag ml-auto rounded-full px-2 text-xs font-bold">{r.arrivals.length}</span></h3>
            {r.arrivals.length ? <ul className="divide-y divide-line">{r.arrivals.map(a => (
              <li key={a.id} className="flex items-center gap-2.5 py-2">
                <span className={`num w-10 font-bold ${a.roomNumber ? '' : 'text-muted'}`}>{a.roomNumber ?? '—'}</span>
                <span className="min-w-0 flex-1"><span className="block truncate text-sm">{a.guest.name}</span>
                  <span className="block truncate text-xs text-muted">{typeName(a.roomType, lang)} · #{a.ref}{a.paidPaise > 0 ? ` · ${t('desk.paidAmount', { amount: inr(a.paidPaise) })}` : ''}</span></span>
                <Button className="!min-h-9 !px-3 text-sm" disabled={readOnly} onClick={() => setView({ kind: 'checkin', roomId: a.roomId, arrival: a })}>{t('desk.checkIn')}</Button>
              </li>))}</ul> : <p className="text-sm text-muted">{t('desk.noArrivals')}</p>}
          </div>

          <div className="rounded-2xl border border-line bg-surface p-4 shadow-card">
            <h3 className="mb-2 flex items-center gap-2 font-bold"><Icon name="out" size={18} />{t('desk.leavingToday')}<span className="s-dueout state-tag ml-auto rounded-full px-2 text-xs font-bold">{leaving.length}</span></h3>
            {leaving.length ? <ul className="divide-y divide-line">{leaving.map(x => (
              <li key={x.id} className="flex items-center gap-2.5 py-2">
                <span className="num w-10 font-bold">{x.number}</span>
                <span className="min-w-0 flex-1"><span className="block truncate text-sm">{x.stay!.guest.name}</span>
                  <span className={`text-xs ${x.stay!.balancePaise > 0 ? 'font-semibold text-red' : 'text-muted'}`}>{x.stay!.balancePaise > 0 ? t('desk.toCollect', { amount: inr(x.stay!.balancePaise) }) : t('desk.paidUp')}</span></span>
                <Button className="!min-h-9 !px-3 text-sm" disabled={readOnly} onClick={() => setView({ kind: 'checkout', stayId: x.stay!.id })}>{t('desk.checkOut')}</Button>
              </li>))}</ul> : <p className="text-sm text-muted">{t('desk.nobodyLeaving')}</p>}
          </div>

          <div className="rounded-2xl border border-line bg-surface p-4 shadow-card">
            <h3 className="mb-2 flex items-center gap-2 font-bold"><Icon name="sparkle" size={18} />{t('desk.needsCleaning')}<span className="s-dirty state-tag ml-auto rounded-full px-2 text-xs font-bold">{dirty.length}</span></h3>
            {dirty.length ? <ul className="divide-y divide-line">{dirty.map(x => (
              <li key={x.id} className="flex items-center gap-2.5 py-2">
                <span className="num w-10 font-bold">{x.number}</span>
                <span className="flex-1 truncate text-sm text-muted">{typeName(types.get(x.typeId) ?? { nameEn: '', nameHi: '' }, lang)}</span>
                <Button className="!min-h-9 !px-3 text-sm" icon="check" disabled={readOnly} onClick={() => void markClean(x)}>{t('desk.markClean')}</Button>
              </li>))}</ul> : <p className="text-sm text-muted">{t('desk.allClean')}</p>}
            <Link to="/hk" className="mt-2 inline-flex items-center gap-1 text-sm font-semibold text-brand">{t('desk.openHk')}<Icon name="arrow" size={15} /></Link>
          </div>
        </aside>
      </div>

      {view?.kind === 'room' && <RoomDrawer rack={r} roomId={view.roomId} readOnly={readOnly} onClose={() => setView(null)} onGo={setView} onDone={after} />}
      {view?.kind === 'checkin' && <CheckIn key={view.arrival?.id ?? view.roomId ?? 'walk-in'} rack={r} roomId={view.roomId} arrival={view.arrival} onClose={() => { setView(null); void refresh(); }} onFolio={stayId => setView({ kind: 'folio', stayId })} />}
      {view?.kind === 'folio' && <FolioView stayId={view.stayId} addCharge={view.addCharge} move={view.move} readOnly={readOnly} onClose={() => { setView(null); void refresh(); }} onCheckout={() => setView({ kind: 'checkout', stayId: view.stayId })} />}
      {view?.kind === 'checkout' && <Checkout stayId={view.stayId} onClose={() => setView(null)}
        onDone={(documentId, room) => { toast(t('checkout.done', { room })); void refresh(); setView(documentId ? { kind: 'invoice', documentId } : null); }} />}
      {view?.kind === 'invoice' && <InvoiceView id={view.documentId} onClose={() => setView(null)} />}
    </div>
  );
}

function Kpi({ on, onClick, label, value, sub, state }: { on: boolean; onClick: () => void; label: string; value: number; sub?: string; state?: RoomState }) {
  return (
    <button type="button" aria-pressed={on} onClick={onClick}
      className={`flex flex-col items-start gap-0.5 rounded-xl border bg-surface px-3.5 py-2.5 text-left transition hover:bg-surface-2 ${on ? 'border-brand ring-1 ring-brand' : 'border-line'} ${state ? `s-${state}` : ''}`}>
      <span className="flex items-center gap-1.5 text-[13px] font-semibold text-muted">{state && <i className="state-dot size-2.5 rounded-[3px]" />}{label}</span>
      <span className="num text-2xl font-extrabold leading-tight tracking-tight">{value}</span>
      {sub && <span className="text-xs font-semibold text-muted">{sub}</span>}
    </button>
  );
}

function Tile({ room: x, type, today, checkoutTime, epRate, dim, hit, onOpen }: { room: RackRoom; type: string; today: string; checkoutTime: string; epRate: number; dim: boolean; hit: boolean; onOpen: () => void }) {
  const { t, i18n } = useTranslation();
  const s = x.stay, lang = i18n.language;
  const nights = s ? Math.max(1, Math.round((Date.parse(s.departure) - Date.parse(s.arrival)) / 86_400_000)) : 0;
  const night = s ? Math.min(nights, Math.round((Date.parse(today) - Date.parse(s.arrival)) / 86_400_000) + 1) : 0;
  const a = x.arriving;
  const sub = x.state === 'arr' && a ? `${t('desk.nights', { count: Math.round((Date.parse(a.departure) - Date.parse(a.arrival)) / 86_400_000) })} · #${a.ref}`
    : x.state === 'occ' ? t('desk.nightOf', { n: night, total: nights, date: fmtDay(s!.departure, lang) })
    : x.state === 'dueout' ? (s!.departure < today ? t('desk.overdue', { date: fmtDay(s!.departure, lang) }) : t('desk.leavingBy', { time: checkoutTime }))
    : x.state === 'dirty' ? t(x.hk === 'inspect' ? 'desk.inspectSub' : 'desk.dirtySub')
    : x.state === 'ooo' ? x.oooReason ?? ''
    : t('desk.tonightRate', { amount: inr(epRate) });
  return (
    <button type="button" onClick={onOpen} aria-label={`${t('desk.room', { room: x.number })}: ${t(`state.${x.state}`)}${s ? `, ${s.guest.name}` : ''}`}
      className={`tile s-${x.state} flex min-h-[118px] min-w-0 flex-col gap-0.5 rounded-xl px-3 py-2.5 text-left transition ${dim ? 'opacity-30' : ''} ${hit ? 'outline-3 outline-offset-1 outline-brand' : ''}`}>
      <span className="flex items-baseline gap-1.5"><span className="num text-[23px] font-extrabold leading-tight tracking-tight">{x.number}</span><span className="ml-auto truncate text-right text-xs font-semibold text-muted">{type}</span></span>
      <span className="state-text inline-flex items-center gap-1.5 text-[13px] font-bold"><Icon name={STATE_ICON[x.state]} size={14} />{t(`state.${x.state}`)}</span>
      {(s ?? a) && <span className="truncate text-sm font-semibold">{(s ?? a)!.guest.name}</span>}
      <span className="truncate text-xs text-muted">{sub}</span>
      <span className="mt-auto flex flex-wrap gap-1 pt-1">
        {x.housekeeper && <span className={`inline-flex max-w-full items-center gap-1 truncate rounded-full border bg-surface px-1.5 py-0.5 text-[11px] font-semibold ${x.housekeeper.since ? 'border-vac/50 text-vac' : 'border-line text-muted'}`}>
          <Icon name="sparkle" size={11} />{x.housekeeper.name.split(' ')[0]} · {x.housekeeper.since ? t('hk.minutes', { mins: Math.max(0, Math.round((Date.now() - Date.parse(x.housekeeper.since)) / 60_000)) }) : t('hk.next')}</span>}
        {x.issue && <span className="inline-flex items-center gap-1 rounded-full bg-red-soft px-1.5 py-0.5 text-[11px] font-bold text-red" title={x.issue}><Icon name="wrench" size={11} />{t('hk.issue')}</span>}
        {s && s.balancePaise > 0 && <span className="rounded-full bg-red-soft px-2 py-0.5 text-xs font-bold text-red">{t('desk.due', { amount: inr(s.balancePaise) })}</span>}
      </span>
    </button>
  );
}

function NoRooms({ isOwner }: { isOwner: boolean }) {
  const { t } = useTranslation();
  return (
    <div className="mx-auto mt-10 max-w-xl rounded-2xl border border-line bg-surface p-8 text-center shadow-card">
      <div className="mx-auto mb-4 grid size-14 place-items-center rounded-2xl bg-brand-soft text-brand"><Icon name="bed" size={26} /></div>
      <h2 className="text-xl font-bold">{t('desk.noRoomsTitle')}</h2>
      <p className="mx-auto mt-2 max-w-md text-muted">{t(isOwner ? 'desk.noRoomsOwner' : 'desk.noRoomsStaff')}</p>
      {isOwner && <Link to="/admin/rooms" className="btn-primary mt-5 inline-flex min-h-11 items-center gap-2 rounded-[10px] px-5 font-semibold">{t('rooms.title')}<Icon name="arrow" size={18} /></Link>}
    </div>
  );
}
