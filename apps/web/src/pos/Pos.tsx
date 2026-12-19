/**
 * Restaurant floor (design R1). Today at a glance on top (sales, running orders, the kitchen,
 * items out of stock), then Dine-in / Takeaway / Room service. Every table is coloured by state (free, running, bill
 * printed) with the guests, minutes, captain and amount. Tap a free table and the order opens at once, with 2 guests
 * (corrected on the order if needed); a running table continues. Live: changes on any phone appear here.
 * S15: Delivery orders (name, mobile, address, delivery charge, rider; preparing → out → delivered) and the customer
 * dues still to collect.
 */
import { checkMobile, checkPersonName, checkRupees, checkText, DELIVERY_PAY, optional } from '@pahuna/domain';
import { useQuery } from '@tanstack/react-query';
import { useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router';
import { api, type Me } from '../api';
import { fmtDay, fmtTime, inr } from '../format';
import { Icon, type IconName } from '../ui/Icon';
import { FormField, MoneyInput, PhoneInput, TextInput, useForm } from '../ui/form';
import { Button, Chip, errText, Modal, Note, Seg, useToast } from '../ui/kit';
import { StockSheet } from './Kds';
import { OrderScreen } from './OrderScreen';
import { OnlineBanner, OnlineSheet, useOnlineOrders, useRing } from './OnlineOrders';
import type { FloorOrder, PosBill, PosDue, PosSetup } from './types';

const mins = (iso: string) => Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 60_000));
const LATE_MIN = 20;
type Tab = 'dine' | 'takeaway' | 'delivery' | 'room';
type Kot = { id: string; status: 'new' | 'preparing' | 'ready'; at: string };

export function Pos({ me }: { me: Me }) {
  const { t } = useTranslation();
  const toast = useToast(), nav = useNavigate();
  const setup = useQuery({ queryKey: ['pos-setup'], queryFn: () => api<PosSetup>('/pos/setup'), staleTime: 60_000 });
  const [outletId, setOutletId] = useState<string | null>(null);
  const outlet = outletId ?? setup.data?.outlets[0]?.id ?? null;
  const floor = useQuery({ queryKey: ['pos-floor', outlet], enabled: !!outlet, queryFn: () => api<{ orders: FloorOrder[] }>(`/pos/floor?outletId=${outlet}`), refetchInterval: 60_000 });
  const bills = useQuery({ queryKey: ['pos-bills', outlet], enabled: !!outlet, queryFn: () => api<{ bills: PosBill[] }>(`/pos/bills?outletId=${outlet}`) });
  const kitchen = me.areas.includes('kds');
  const kots = useQuery({ queryKey: ['kds', null], enabled: kitchen, queryFn: () => api<{ kots: Kot[] }>('/kds'), refetchInterval: 60_000 });
  const [tab, setTab] = useState<Tab>('dine'), [area, setArea] = useState<string | null>(null);
  const [sheet, setSheet] = useState<null | 'bills' | 'stock' | 'room' | 'delivery' | 'dues' | 'online'>(null);
  // D-124: online orders (add-on); rings while one waits for an answer.
  const online = useOnlineOrders(!me.cloudCopy);
  useRing(online.data?.on ? online.data.orders.filter(o => o.status === 'new').length : 0);
  // ?order=<id> opens that order (links from the leak report and the owner's alerts, S17).
  const [open, setOpen] = useState<string | null>(() => new URLSearchParams(location.search).get('order')), [opening, setOpening] = useState('');
  const readOnly = me.access.mode === 'read_only';

  if (setup.isPending) return <p className="text-muted">{t('common.loading')}</p>;
  if (setup.isError) return <Note tone="danger">{errText(setup.error)}</Note>;
  const s = setup.data;
  if (!s.outlets.length) return <Note>{t('pos.noOutlet')}</Note>;
  const orders = floor.data?.orders ?? [];
  const byTable = new Map(orders.filter(o => o.tableId && o.kind === 'dine_in').map(o => [o.tableId!, o]));
  const tables = s.tables.filter(x => x.outletId === outlet);
  const areas = [...new Set(tables.map(x => x.area || t('pos.tables')))];
  const shownArea = area && areas.includes(area) ? area : areas[0]!;
  const dine = orders.filter(o => o.kind === 'dine_in'), take = orders.filter(o => o.kind === 'takeaway'), room = orders.filter(o => o.kind === 'room_service');
  const deliv = orders.filter(o => o.kind === 'delivery');
  const others = tab === 'takeaway' ? take : tab === 'delivery' ? deliv : room;

  // Today at a glance
  const settled = (bills.data?.bills ?? []).filter(b => b.status === 'settled');
  const sales = settled.reduce((a, b) => a + b.totalPaise - b.refundedPaise, 0);
  const running = orders.filter(o => o.status === 'open');
  const cooking = (kots.data?.kots ?? []).filter(k => k.status !== 'ready');
  const late = cooking.filter(k => mins(k.at) >= LATE_MIN).length;
  const outOfStock = s.items.filter(i => !i.available && s.categories.some(c => c.id === i.categoryId && c.outletId === outlet)).length;

  /** One tap: the order opens straight away (2 guests, or 1 at a one-seat table; corrected on the order). */
  const start = async (kind: FloorOrder['kind'], extra: { tableId?: string; stayId?: string; covers?: number; guestName?: string; phone?: string; delivery?: object }) => {
    if (readOnly || opening) return false;
    setOpening(extra.tableId ?? extra.stayId ?? kind);
    try {
      const r = await api<{ id: string }>('/pos/orders', { method: 'POST', body: { outletId: outlet, kind, tableId: extra.tableId ?? null, stayId: extra.stayId ?? null, covers: extra.covers ?? 2,
        ...(extra.delivery ? { guestName: extra.guestName, phone: extra.phone, delivery: extra.delivery } : {}) } });
      setSheet(null); setOpen(r.id); return true;
    } catch (e) { if (extra.delivery) throw e; toast(errText(e), 'error'); void floor.refetch(); return false; } finally { setOpening(''); }
  };

  return (
    <div className="mx-auto max-w-7xl">
      {s.outlets.length > 1 && <div className="mb-3 flex flex-wrap gap-2">{s.outlets.map(o => <Chip key={o.id} on={o.id === outlet} onClick={() => setOutletId(o.id)}>{o.nameEn}</Chip>)}</div>}

      {online.data?.on && <OnlineBanner data={online.data} onOpen={() => setSheet('online')} />}
      <div className="mb-4 grid grid-cols-2 gap-2.5 lg:grid-cols-4">
        <Stat label={t('pos.kpi.sales')} value={inr(sales)} sub={t('pos.kpi.salesSub', { count: settled.length })} onClick={() => setSheet('bills')} />
        <Stat label={t('pos.kpi.running')} value={String(running.length)} sub={t('pos.kpi.runningSub', { amount: inr(running.reduce((a, o) => a + o.amountPaise, 0)) })} />
        {kitchen
          ? <Stat label={t('pos.kpi.kots')} value={String(cooking.length)} sub={late ? t('pos.kpi.kotsLate', { count: late, mins: LATE_MIN }) : t('pos.kpi.kotsOnTime')} tone={late ? 'due' : undefined} onClick={() => nav('/kds')} />
          : <Stat label={t('pos.kpi.billed')} value={String(orders.filter(o => o.status === 'billed').length)} sub={t('pos.kpi.billedSub')} />}
        <Stat label={t('pos.kpi.out')} value={String(outOfStock)} sub={t('pos.kpi.outSub')} tone={outOfStock ? 'red' : undefined} onClick={kitchen ? () => setSheet('stock') : undefined} />
      </div>

      <div className="mb-4 flex flex-wrap items-center gap-2">
        <Seg<Tab> label={t('pos.kind')} value={tab} onChange={setTab} options={[
          { v: 'dine', label: <><Icon name="utensils" size={15} className="max-sm:hidden" />{t('pos.tab.dine')}<Count n={dine.length} /></> },
          { v: 'takeaway', label: <><Icon name="out" size={15} className="max-sm:hidden" />{t('pos.takeaway')}<Count n={take.length} /></> },
          { v: 'delivery', label: <><Icon name="arrow" size={15} className="max-sm:hidden" />{t('pos.delivery.tab')}<Count n={deliv.length} /></> },
          { v: 'room', label: <><Icon name="bed" size={15} className="max-sm:hidden" />{t('pos.roomService')}<Count n={room.length} /></> }]} />
        <span className="flex-1" />
        <div className="flex gap-2 max-sm:grid max-sm:w-full max-sm:grid-cols-2">
          {kitchen && <Button icon="alert" onClick={() => setSheet('stock')}>{t('pos.menuStock')}</Button>}
          {kitchen && <Button className="max-sm:hidden" icon="chef" onClick={() => nav('/kds')}>{t('pos.kitchen')}</Button>}
          <Button icon="receipt" onClick={() => setSheet('bills')}>{t('pos.bills.btn')}</Button>
          <Button icon="user" onClick={() => setSheet('dues')}>{t('pos.dues.btn')}</Button>
        </div>
      </div>

      {tab === 'dine' ? <>
        <div className="mb-3 flex flex-wrap items-center gap-2">
          {areas.length > 1 && <Seg label={t('pos.area')} value={shownArea} onChange={setArea} options={areas.map(a => ({ v: a, label: a }))} />}
          <span className="flex-1" />
          <Legend />
        </div>
        {!tables.length && <NoTables outletId={outlet!} admin={me.areas.includes('admin') && !readOnly} onAdded={() => void setup.refetch()} />}
        <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 md:grid-cols-4 xl:grid-cols-6">
          {tables.filter(x => (x.area || t('pos.tables')) === shownArea).map(x => {
            const o = byTable.get(x.id);
            const state = !o ? 'free' : o.status === 'billed' ? 'billed' : 'running';
            return (
              <Card key={x.id} state={state} busy={opening === x.id} label={`${t('pos.table', { name: x.name })}: ${t(`pos.state.${state}`)}`} title={x.name}
                pill={o && <StatePill o={o} />}
                onClick={() => (o ? setOpen(o.id) : void start('dine_in', { tableId: x.id, covers: Math.min(2, x.seats || 2) }))}>
                {o ? <>
                  <Line icon="users">{t('pos.guests', { count: o.covers })}</Line>
                  <Line icon="clock">{t('pos.minsBy', { mins: mins(o.openedAt), name: o.captain })}</Line>
                  <b className="num mt-auto pt-1.5 text-lg">{inr(o.amountPaise)}</b>
                </> : <>
                  <Line icon="users">{t('pos.seats', { count: x.seats })}</Line>
                  <span className="mt-auto pt-1.5 text-sm text-muted">{readOnly ? t('pos.state.free') : t('pos.tapToStart')}</span>
                </>}
              </Card>
            );
          })}
        </div>
      </> : (
        <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 md:grid-cols-4 xl:grid-cols-6">
          {!readOnly && (tab === 'takeaway'
            ? <NewCard icon="plus" busy={opening === 'takeaway'} onClick={() => void start('takeaway', { covers: 1 })}>{t('pos.newTakeaway')}</NewCard>
            : tab === 'delivery'
              ? <NewCard icon="plus" onClick={() => setSheet('delivery')}>{t('pos.delivery.new')}</NewCard>
              : <NewCard icon="bed" disabled={!s.inHouse.length} onClick={() => setSheet('room')}>{s.inHouse.length ? t('pos.newRoom') : t('pos.noInHouse')}</NewCard>)}
          {others.map(o => (
            <Card key={o.id} state={o.status === 'billed' ? 'billed' : 'running'} label={o.where} title={o.delivery ? o.guestName || o.where : o.where} pill={<StatePill o={o} />} onClick={() => setOpen(o.id)}>
              {o.delivery ? <>
                <Line icon="receipt">#{o.ref}{o.delivery.rider ? ` · ${o.delivery.rider}` : ''}</Line>
                <span className="line-clamp-2 text-sm text-muted">{o.delivery.address}</span>
              </> : <Line icon="receipt">#{o.ref}</Line>}
              <Line icon="clock">{t('pos.minsBy', { mins: mins(o.openedAt), name: o.captain })}</Line>
              <b className="num mt-auto pt-1.5 text-lg">{inr(o.amountPaise)}</b>
            </Card>))}
          {readOnly && !others.length && <p className="col-span-full rounded-xl border border-dashed border-line p-6 text-center text-sm text-muted">{t('pos.noOthers')}</p>}
        </div>
      )}

      {sheet === 'room' && (
        <Modal title={t('pos.roomService')} sub={t('pos.pickRoom')} onClose={() => setSheet(null)} footer={<Button onClick={() => setSheet(null)}>{t('common.cancel')}</Button>}>
          <div className="grid grid-cols-3 gap-2 sm:grid-cols-4">{s.inHouse.map(g => (
            <button key={g.id} type="button" disabled={!!opening} onClick={() => void start('room_service', { stayId: g.id, covers: 1 })}
              className="rounded-xl border-2 border-line p-2.5 text-left hover:border-brand disabled:opacity-60">
              <b className="num block text-lg">{g.room}</b><small className="block truncate text-muted">{g.guest}</small></button>))}</div>
        </Modal>
      )}
      {sheet === 'stock' && <StockSheet setup={s} onClose={() => setSheet(null)} />}
      {sheet === 'delivery' && <NewDeliverySheet busy={opening === 'delivery'} onClose={() => setSheet(null)} onStart={body => start('delivery', { covers: 1, ...body })} />}
      {sheet === 'dues' && <DuesSheet readOnly={readOnly} onClose={() => setSheet(null)} />}
      {sheet === 'online' && online.data?.on && <OnlineSheet me={me} data={online.data} onClose={() => setSheet(null)} onOpenOrder={id => { setSheet(null); setOpen(id); }} />}
      {sheet === 'bills' && outlet && <BillsSheet outletId={outlet} onClose={() => setSheet(null)} onOpen={id => { setSheet(null); setOpen(id); }} />}
      {open && <OrderScreen id={open} setup={s} me={me} onClose={() => { setOpen(null); void floor.refetch(); }} />}
    </div>
  );
}

function Stat({ label, value, sub, tone, onClick }: { label: string; value: string; sub: string; tone?: 'due' | 'red'; onClick?: () => void }) {
  const body = <><span className="text-sm text-muted">{label}</span><b className="num text-2xl font-extrabold">{value}</b>
    <span className={`text-xs ${tone === 'due' ? 'font-semibold text-due' : tone === 'red' ? 'font-semibold text-red' : 'text-muted'}`}>{sub}</span></>;
  const cls = 'flex flex-col gap-0.5 rounded-2xl border border-line bg-surface p-3.5 text-left shadow-card';
  return onClick ? <button type="button" onClick={onClick} className={`${cls} transition hover:border-brand/50`}>{body}</button> : <div className={cls}>{body}</div>;
}
const Count = ({ n }: { n: number }) => (n ? <span className="num rounded-full bg-brand-soft px-1.5 text-xs font-bold text-brand">{n}</span> : null);
const Line = ({ icon, children }: { icon: IconName; children: ReactNode }) => <span className="flex items-center gap-1.5 text-sm text-muted"><Icon name={icon} size={14} />{children}</span>;
const PILL = { brand: 'bg-surface text-brand ring-1 ring-brand/30', due: 'bg-surface text-due ring-1 ring-due/30', vac: 'bg-vac text-white' } as const;
const Pill = ({ tone, icon, children }: { tone: keyof typeof PILL; icon?: IconName; children: ReactNode }) =>
  <span className={`inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full px-2 py-0.5 text-[11px] font-bold ${PILL[tone]}`}>{icon && <Icon name={icon} size={11} />}{children}</span>;
function StatePill({ o }: { o: FloorOrder }) {
  const { t } = useTranslation();
  if (o.delivery?.status === 'out') return <Pill tone="due" icon="arrow">{t('pos.delivery.status.out')}</Pill>;
  if (o.readyKots) return <Pill tone="vac" icon="chef">{t('pos.foodReady')}</Pill>;
  return o.status === 'billed' ? <Pill tone="due">{t('pos.state.billed')}</Pill> : <Pill tone="brand">{t('pos.state.running')}</Pill>;
}

function Card({ state, title, pill, label, busy, onClick, children }: { state: 'free' | 'running' | 'billed'; title: string; pill?: ReactNode; label: string; busy?: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button type="button" onClick={onClick} aria-label={label} aria-busy={busy || undefined}
      className={`flex min-h-[124px] flex-col gap-1 rounded-2xl border-2 p-3.5 text-left transition hover:-translate-y-0.5 ${busy ? 'opacity-60' : ''}
        ${state === 'free' ? 'border-dashed border-line bg-surface hover:border-brand/60' : state === 'running' ? 'border-brand bg-brand-soft shadow-card' : 'border-due bg-due-soft shadow-card'}`}>
      <span className="flex items-start justify-between gap-2"><span className="num min-w-0 truncate text-xl font-extrabold">{title}</span>{pill}</span>
      {children}
    </button>
  );
}
/** A new restaurant has no tables yet: say so, and let the owner or manager add ten in one tap (renamed later in Settings). */
function NoTables({ outletId, admin, onAdded }: { outletId: string; admin: boolean; onAdded: () => void }) {
  const { t } = useTranslation();
  const toast = useToast(), nav = useNavigate();
  const [busy, setBusy] = useState(false);
  const addTen = async () => {
    setBusy(true);
    try {
      for (let n = 1; n <= 10; n++) await api(`/pos/admin/outlets/${outletId}/tables`, { method: 'POST', body: { name: `T${n}`, area: '', seats: 4 } });
      toast(t('pos.tablesAdded'), 'ok');
    } catch (e) { toast(errText(e), 'error'); } finally { setBusy(false); onAdded(); }
  };
  return (
    <div className="flex flex-col items-center gap-3 rounded-2xl border-2 border-dashed border-line bg-surface px-4 py-10 text-center">
      <Icon name="utensils" size={28} className="text-brand" />
      <b className="text-lg">{t('pos.noTables')}</b>
      <p className="max-w-md text-muted">{admin ? t('pos.noTablesSub') : t('pos.noTablesAsk')}</p>
      {admin && <div className="flex flex-wrap justify-center gap-2">
        <Button kind="primary" icon="plus" busy={busy} onClick={() => void addTen()}>{t('pos.quickTables')}</Button>
        <Button icon="gear" onClick={() => nav('/admin/restaurant?tab=tables')}>{t('pos.setUpTables')}</Button>
      </div>}
    </div>
  );
}
function NewCard({ icon, disabled, busy, onClick, children }: { icon: IconName; disabled?: boolean; busy?: boolean; onClick: () => void; children: ReactNode }) {
  return <button type="button" onClick={onClick} disabled={disabled || busy}
    className="flex min-h-[124px] flex-col items-center justify-center gap-2 rounded-2xl border-2 border-dashed border-brand/50 bg-surface p-3.5 text-center font-semibold text-brand transition hover:border-brand hover:bg-brand-soft disabled:border-line disabled:text-muted disabled:hover:bg-surface">
    <Icon name={icon} size={22} />{children}</button>;
}

function Legend() {
  const { t } = useTranslation();
  return <div className="flex items-center gap-3 text-xs text-muted max-md:hidden">
    {(['free', 'running', 'billed'] as const).map(s => <span key={s} className="flex items-center gap-1.5"><span className={`size-3 rounded border-2 ${s === 'free' ? 'border-dashed border-line bg-surface' : s === 'running' ? 'border-brand bg-brand-soft' : 'border-due bg-due-soft'}`} />{t(`pos.state.${s}`)}</span>)}
  </div>;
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

/** S15: a new delivery order: who, their mobile, where (with a landmark), the delivery charge, the rider, how it is paid. */
function NewDeliverySheet({ busy, onClose, onStart }: { busy: boolean; onClose: () => void;
  onStart: (b: { guestName: string; phone: string; delivery: object }) => Promise<boolean> }) {
  const { t } = useTranslation();
  const [v, setV] = useState({ name: '', phone: '', address: '', landmark: '', charge: '', rider: '' });
  const [pay, setPay] = useState<(typeof DELIVERY_PAY)[number]>('cash'), [err, setErr] = useState('');
  const f = useForm();
  const c = { name: checkPersonName(v.name, 60), phone: checkMobile(v.phone), address: checkText(v.address, 200, 5), landmark: checkText(v.landmark, 80),
    charge: optional(x => checkRupees(x, { allowZero: true, max: 100_000 }))(v.charge), rider: checkText(v.rider, 40) };
  const go = async () => {
    setErr('');
    try { await onStart({ guestName: v.name.trim(), phone: v.phone, delivery: { address: v.address.trim(), landmark: v.landmark.trim(), chargePaise: c.charge.ok ? c.charge.value ?? 0 : 0, rider: v.rider.trim(), pay } }); }
    catch (e) { if (!f.fromServer(e)) setErr(errText(e)); }
  };
  const set = (k: keyof typeof v) => (x: string) => setV(o => ({ ...o, [k]: x }));
  return (
    <Modal title={t('pos.delivery.new')} sub={t('pos.delivery.sub')} onClose={onClose} wide
      footer={<><Button onClick={onClose}>{t('common.cancel')}</Button><Button kind="primary" icon="plus" busy={busy} onClick={() => f.submit(go)}>{t('pos.delivery.start')}</Button></>}>
      <div className="grid gap-3 sm:grid-cols-2">
        <FormField form={f} name="guestName" label={t('pos.delivery.name')} check={c.name}>{p => <TextInput {...p} value={v.name} onValue={set('name')} max={60} autoComplete="off" autoFocus />}</FormField>
        <FormField form={f} name="phone" label={t('pos.delivery.mobile')} check={c.phone}>{p => <PhoneInput {...p} value={v.phone} onValue={set('phone')} />}</FormField>
        <div className="sm:col-span-2"><FormField form={f} name="delivery.address" label={t('pos.delivery.address')} check={c.address}>{p => <TextInput {...p} value={v.address} onValue={set('address')} max={200} autoComplete="off" />}</FormField></div>
        <FormField form={f} name="delivery.landmark" label={t('pos.delivery.landmark')} check={c.landmark}>{p => <TextInput {...p} value={v.landmark} onValue={set('landmark')} max={80} autoComplete="off" />}</FormField>
        <FormField form={f} name="delivery.chargePaise" label={t('pos.delivery.charge')} hint={t('pos.delivery.chargeHint')} check={c.charge}>{p => <MoneyInput {...p} value={v.charge} onValue={set('charge')} />}</FormField>
        <FormField form={f} name="delivery.rider" label={t('pos.delivery.rider')} check={c.rider}>{p => <TextInput {...p} value={v.rider} onValue={set('rider')} max={40} autoComplete="off" />}</FormField>
        <div className="flex flex-col gap-1.5"><span className="text-sm font-semibold">{t('pos.delivery.payHow')}</span>
          <Seg label={t('pos.delivery.payHow')} value={pay} onChange={setPay} options={DELIVERY_PAY.map(x => ({ v: x, label: t(`pos.delivery.pay.${x}`) }))} /></div>
      </div>
      {err && <div className="mt-3"><Note tone="danger">{err}</Note></div>}
    </Modal>
  );
}

/** S15: customer dues (bills put on a customer's name): collect all or part, by cash, UPI or card. No export (privacy). */
function DuesSheet({ readOnly, onClose }: { readOnly: boolean; onClose: () => void }) {
  const { t, i18n } = useTranslation();
  const toast = useToast();
  const q = useQuery({ queryKey: ['pos-dues'], queryFn: () => api<{ dues: PosDue[] }>('/pos/dues') });
  const [pick, setPick] = useState<PosDue | null>(null), [amt, setAmt] = useState(''), [mode, setMode] = useState('cash'), [busy, setBusy] = useState(false);
  const f = useForm(), amtOk = checkRupees(amt, { max: pick?.leftPaise });
  const collect = async () => {
    if (!pick || !amtOk.ok) return;
    setBusy(true);
    try { await api(`/pos/dues/${pick.id}/payments`, { method: 'POST', body: { mode, amountPaise: amtOk.value } }); toast(t('pos.dues.collected', { amount: inr(amtOk.value!), name: pick.name })); setPick(null); void q.refetch(); }
    catch (e) { if (!f.fromServer(e)) toast(errText(e), 'error'); } finally { setBusy(false); }
  };
  if (pick) return (
    <Modal title={t('pos.dues.collect', { name: pick.name })} sub={t('pos.dues.left', { amount: inr(pick.leftPaise) })} onClose={() => setPick(null)}
      footer={<><Button onClick={() => setPick(null)}>{t('common.cancel')}</Button><Button kind="primary" icon="check" busy={busy} onClick={() => f.submit(collect)}>{t('pos.dues.record')}</Button></>}>
      <div className="flex flex-col gap-3">
        <div className="flex items-end gap-2"><div className="flex-1"><FormField form={f} name="amountPaise" label={t('pos.dues.amount')} check={amtOk}>{p => <MoneyInput {...p} value={amt} onValue={setAmt} className="text-lg" autoFocus />}</FormField></div>
          <Button className="!min-h-11" onClick={() => setAmt(String(pick.leftPaise / 100))}>{t('pos.all')}</Button></div>
        <Seg label={t('pay.mode')} value={mode} onChange={setMode} options={['cash', 'upi', 'card'].map(v => ({ v, label: t(`pay.${v}`) }))} />
      </div>
    </Modal>
  );
  return (
    <Modal title={t('pos.dues.title')} sub={t('pos.dues.sub')} onClose={onClose} wide>
      {q.isPending && <p className="text-muted">{t('common.loading')}</p>}
      {q.isError && <Note tone="danger">{errText(q.error)}</Note>}
      {q.data && !q.data.dues.length && <p className="p-6 text-center text-muted">{t('pos.dues.none')}</p>}
      <ul className="divide-y divide-line rounded-xl border border-line">
        {q.data?.dues.map(d => (
          <li key={d.id} className="flex items-center gap-3 px-3 py-2.5">
            <span className="min-w-0 flex-1"><b className="block truncate">{d.name} <span className="num font-normal text-muted">· {d.phone}</span></b>
              <small className="block truncate text-muted">{d.number} · {fmtDay(d.at.slice(0, 10), i18n.language)} · {t('pos.dues.of', { amount: inr(d.amountPaise) })}</small></span>
            <b className="num text-due">{inr(d.leftPaise)}</b>
            {!readOnly && <Button className="!min-h-9" icon="rupee" onClick={() => { setPick(d); setAmt(String(d.leftPaise / 100)); }}>{t('pos.dues.collectBtn')}</Button>}
          </li>))}
      </ul>
    </Modal>
  );
}
