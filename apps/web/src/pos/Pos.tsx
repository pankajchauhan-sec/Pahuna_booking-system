/**
 * Restaurant floor (design R1, Petpooja's table view): every table by area, coloured by state (free, running, bill
 * printed), with the amount, minutes since it opened and a dot when the kitchen has food ready. Tap a free table to
 * open it, a running one to continue. Takeaway and room service sit on the right. Live: changes on any phone appear here.
 */
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api, type Me } from '../api';
import { inr } from '../format';
import { Icon } from '../ui/Icon';
import { Button, Chip, errText, Modal, Note, Stepper } from '../ui/kit';
import { OrderScreen } from './OrderScreen';
import type { FloorOrder, PosBill, PosSetup } from './types';
import { fmtTime } from '../format';

const mins = (iso: string) => Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 60_000));

export function Pos({ me }: { me: Me }) {
  const { t } = useTranslation();
  const setup = useQuery({ queryKey: ['pos-setup'], queryFn: () => api<PosSetup>('/pos/setup'), staleTime: 60_000 });
  const [outletId, setOutletId] = useState<string | null>(null);
  const outlet = outletId ?? setup.data?.outlets[0]?.id ?? null;
  const floor = useQuery({ queryKey: ['pos-floor', outlet], enabled: !!outlet, queryFn: () => api<{ orders: FloorOrder[] }>(`/pos/floor?outletId=${outlet}`), refetchInterval: 60_000 });
  const [bills, setBills] = useState(false);
  const [open, setOpen] = useState<string | null>(null), [starting, setStarting] = useState<{ kind: FloorOrder['kind']; tableId?: string } | null>(null);
  const readOnly = me.access.mode === 'read_only';

  if (setup.isPending) return <p className="text-muted">{t('common.loading')}</p>;
  if (setup.isError) return <Note tone="danger">{errText(setup.error)}</Note>;
  const s = setup.data;
  if (!s.outlets.length) return <Note>{t('pos.noOutlet')}</Note>;
  const orders = floor.data?.orders ?? [];
  const byTable = new Map(orders.filter(o => o.tableId && o.kind === 'dine_in').map(o => [o.tableId!, o]));
  const tables = s.tables.filter(x => x.outletId === outlet);
  const areas = [...new Set(tables.map(x => x.area || t('pos.tables')))];
  const others = orders.filter(o => o.kind !== 'dine_in' || o.status === 'billed' && !byTable.has(o.tableId ?? ''));
  const running = orders.filter(o => o.kind === 'dine_in').length;

  return (
    <div className="mx-auto max-w-7xl">
      <div className="mb-4 flex flex-wrap items-center gap-2">
        {s.outlets.length > 1 && s.outlets.map(o => <Chip key={o.id} on={o.id === outlet} onClick={() => setOutletId(o.id)}>{o.nameEn}</Chip>)}
        <p className="text-sm text-muted">{t('pos.summary', { running, free: tables.length - running })}</p>
        <span className="flex-1" />
        <Legend />
        <Button icon="receipt" onClick={() => setBills(true)}>{t('pos.bills.btn')}</Button>
        {!readOnly && <>
          <Button icon="plus" onClick={() => setStarting({ kind: 'takeaway' })}>{t('pos.takeaway')}</Button>
          <Button icon="bed" onClick={() => setStarting({ kind: 'room_service' })} disabled={!s.inHouse.length}>{t('pos.roomService')}</Button>
        </>}
      </div>

      <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_300px]">
        <div className="flex flex-col gap-4">
          {areas.map(area => (
            <section key={area}>
              <h3 className="mb-2 text-sm font-bold uppercase tracking-wide text-muted">{area}</h3>
              <div className="grid grid-cols-3 gap-2.5 sm:grid-cols-4 md:grid-cols-6">
                {tables.filter(x => (x.area || t('pos.tables')) === area).map(x => {
                  const o = byTable.get(x.id);
                  const state = !o ? 'free' : o.status === 'billed' ? 'billed' : 'running';
                  return (
                    <button key={x.id} type="button" onClick={() => (o ? setOpen(o.id) : !readOnly && setStarting({ kind: 'dine_in', tableId: x.id }))}
                      aria-label={`${t('pos.table', { name: x.name })}: ${t(`pos.state.${state}`)}`}
                      className={`relative flex aspect-[4/3] flex-col items-center justify-center rounded-2xl border-2 p-2 text-center shadow-card transition hover:-translate-y-0.5
                        ${state === 'free' ? 'border-line bg-surface' : state === 'running' ? 'border-brand bg-brand-soft' : 'border-due bg-due-soft'}`}>
                      {!!o?.readyKots && <span className="absolute right-2 top-2 flex items-center gap-1 rounded-full bg-vac px-1.5 py-0.5 text-[10px] font-bold text-white"><Icon name="chef" size={11} />{t('pos.ready')}</span>}
                      <span className="num text-2xl font-extrabold">{x.name}</span>
                      {o ? <><span className="num text-sm font-semibold">{inr(o.amountPaise)}</span><span className="text-xs text-muted">{mins(o.openedAt)}′ · {o.covers}<Icon name="users" size={11} className="ml-0.5 inline" /></span></>
                        : <span className="text-xs text-muted">{t('pos.seats', { count: x.seats })}</span>}
                    </button>
                  );
                })}
              </div>
            </section>
          ))}
        </div>

        <aside className="flex flex-col gap-2">
          <h3 className="text-sm font-bold uppercase tracking-wide text-muted">{t('pos.others')}</h3>
          {others.length === 0 && <p className="rounded-xl border border-dashed border-line p-4 text-center text-sm text-muted">{t('pos.noOthers')}</p>}
          {others.map(o => (
            <button key={o.id} type="button" onClick={() => setOpen(o.id)} className="flex items-center gap-3 rounded-xl border border-line bg-surface p-3 text-left shadow-card hover:border-brand/50">
              <Icon name={o.kind === 'room_service' ? 'bed' : o.kind === 'takeaway' ? 'out' : 'utensils'} size={18} className="text-muted" />
              <span className="flex-1"><b className="block">{o.where}</b><small className="text-muted">#{o.ref} · {mins(o.openedAt)}′ · {o.captain}</small></span>
              <span className="text-right"><b className="num block">{inr(o.amountPaise)}</b>{o.status === 'billed' && <small className="font-semibold text-due">{t('pos.state.billed')}</small>}</span>
            </button>
          ))}
        </aside>
      </div>

      {starting && <StartOrder setup={s} outletId={outlet!} kind={starting.kind} tableId={starting.tableId} onClose={() => setStarting(null)} onOpened={id => { setStarting(null); setOpen(id); }} />}
      {bills && outlet && <BillsSheet outletId={outlet} onClose={() => setBills(false)} onOpen={id => { setBills(false); setOpen(id); }} />}
      {open && <OrderScreen id={open} setup={s} me={me} onClose={() => { setOpen(null); void floor.refetch(); }} />}
    </div>
  );
}

function Legend() {
  const { t } = useTranslation();
  return <div className="flex items-center gap-3 text-xs text-muted max-md:hidden">
    {(['free', 'running', 'billed'] as const).map(s => <span key={s} className="flex items-center gap-1.5"><span className={`size-3 rounded border-2 ${s === 'free' ? 'border-line bg-surface' : s === 'running' ? 'border-brand bg-brand-soft' : 'border-due bg-due-soft'}`} />{t(`pos.state.${s}`)}</span>)}
  </div>;
}

/** Covers for a table; the room for room service. One tap for takeaway. */
function StartOrder({ setup, outletId, kind, tableId, onClose, onOpened }: { setup: PosSetup; outletId: string; kind: FloorOrder['kind']; tableId?: string; onClose: () => void; onOpened: (id: string) => void }) {
  const { t } = useTranslation();
  const [covers, setCovers] = useState(2), [stayId, setStayId] = useState(setup.inHouse[0]?.id ?? ''), [busy, setBusy] = useState(false), [err, setErr] = useState('');
  const table = setup.tables.find(x => x.id === tableId);
  const go = async () => {
    setBusy(true); setErr('');
    try { const r = await api<{ id: string }>('/pos/orders', { method: 'POST', body: { outletId, kind, tableId: tableId ?? null, stayId: kind === 'room_service' ? stayId : null, covers } }); onOpened(r.id); }
    catch (e) { setErr(errText(e)); } finally { setBusy(false); }
  };
  return (
    <Modal title={kind === 'dine_in' ? t('pos.openTable', { name: table?.name }) : t(kind === 'takeaway' ? 'pos.takeaway' : 'pos.roomService')} onClose={onClose}
      footer={<><Button onClick={onClose}>{t('common.cancel')}</Button><Button kind="primary" busy={busy} disabled={kind === 'room_service' && !stayId} onClick={() => void go()}>{t('pos.start')}</Button></>}>
      {kind === 'room_service' ? (
        <div className="grid grid-cols-3 gap-2 sm:grid-cols-4">{setup.inHouse.map(s => (
          <button key={s.id} type="button" onClick={() => setStayId(s.id)} className={`rounded-xl border-2 p-2.5 text-left ${stayId === s.id ? 'border-brand bg-brand-soft' : 'border-line'}`}>
            <b className="num block text-lg">{s.room}</b><small className="block truncate text-muted">{s.guest}</small></button>))}</div>
      ) : kind === 'dine_in' ? (
        <div className="flex items-center gap-4"><span className="font-semibold">{t('pos.covers')}</span><Stepper label={t('pos.covers')} value={covers} min={1} max={30} onChange={setCovers} /></div>
      ) : <p className="text-muted">{t('pos.takeawayHint')}</p>}
      {err && <div className="mt-3"><Note tone="danger">{err}</Note></div>}
    </Modal>
  );
}

/** Today's bills (restaurant business day): reopen one to reprint, email or refund it after the table has gone. */
function BillsSheet({ outletId, onClose, onOpen }: { outletId: string; onClose: () => void; onOpen: (orderId: string) => void }) {
  const { t, i18n } = useTranslation();
  const q = useQuery({ queryKey: ['pos-bills', outletId], queryFn: () => api<{ date: string; bills: PosBill[] }>(`/pos/bills?outletId=${outletId}`) });
  return (
    <Modal title={t('pos.bills.title')} sub={t('pos.bills.sub')} onClose={onClose} wide>
      {q.isPending && <p className="text-muted">{t('common.loading')}</p>}
      {q.isError && <Note tone="danger">{errText(q.error)}</Note>}
      {q.data && !q.data.bills.length && <p className="p-6 text-center text-muted">{t('pos.bills.none')}</p>}
      <ul className="divide-y divide-line rounded-xl border border-line">
        {q.data?.bills.map(b => (
          <li key={b.documentId}><button type="button" onClick={() => onOpen(b.orderId)} className="flex w-full items-center gap-3 px-3 py-2.5 text-left hover:bg-surface-2">
            <span className="min-w-0 flex-1"><b className="num block">{b.number}</b><small className="block truncate text-muted">{b.where} · #{b.ref} · {fmtTime(b.at, i18n.language)}{b.modes ? ` · ${b.modes.toUpperCase()}` : ''}</small></span>
            <span className="text-right"><b className="num block">{inr(b.totalPaise)}</b>
              <small className={`font-semibold ${b.refundedPaise ? 'text-red' : b.status === 'billed' ? 'text-due' : 'text-muted'}`}>
                {b.refundedPaise ? t('pos.bills.refunded', { amount: inr(b.refundedPaise) }) : t(`pos.status.${b.status}`)}</small></span>
            <Icon name="chevR" size={16} className="text-muted" />
          </button></li>))}
      </ul>
    </Modal>
  );
}
