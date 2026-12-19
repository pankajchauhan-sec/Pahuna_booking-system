/**
 * Online orders on the restaurant screen (add-on, D-124). A new order rings (a short tone every few seconds until
 * someone answers) and shows who, what, where (company, building, floor) and when. Accept with the time promised: it
 * becomes a delivery order and goes to the kitchen at once. Reject with a reason. Then out for delivery → delivered,
 * as for any delivery. Each step has a one-tap WhatsApp message from the restaurant's own number (free: staff press
 * Send in WhatsApp).
 */
import { ONLINE_ETAS, ONLINE_PC_SILENT_MS, onlineUpdateMessage, whatsappLink, type OnlineOrderView, type OnlineUpdate } from '@pahuna/domain';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router';
import { api, ApiError, type Me } from '../api';
import { fmtTime, inr } from '../format';
import { Icon } from '../ui/Icon';
import { Button, Chip, errText, Modal, Note, useToast } from '../ui/kit';

export interface OnlineList { on: boolean; open?: boolean; hours?: { from: string; to: string }; orderUrl?: string | null; shop?: string; lastFetch?: string | null; orders: OnlineOrderView[] }

/** Today's online orders for the POS screen; off (no requests after the first) when the add-on isn't on. */
export function useOnlineOrders(enabled: boolean) {
  return useQuery({ queryKey: ['online-orders'], enabled, queryFn: () => api<OnlineList>('/online-orders'),
    refetchInterval: q => (q.state.data && !q.state.data.on ? false : 20_000) });
}

/** A short two-note chime (no sound file needed; works offline). Browsers allow it once someone has tapped the page. */
function chime() {
  try {
    const Ctx = window.AudioContext ?? (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    const ctx = new Ctx(), now = ctx.currentTime;
    for (const [i, f] of [880, 1175].entries()) {
      const o = ctx.createOscillator(), g = ctx.createGain();
      o.frequency.value = f; o.type = 'sine';
      g.gain.setValueAtTime(0.0001, now + i * 0.18); g.gain.exponentialRampToValueAtTime(0.35, now + i * 0.18 + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, now + i * 0.18 + 0.32);
      o.connect(g).connect(ctx.destination); o.start(now + i * 0.18); o.stop(now + i * 0.18 + 0.35);
    }
    setTimeout(() => void ctx.close(), 1000);
  } catch { /* no sound on this device */ }
}

/** Rings every 8 seconds while any order is waiting for an answer. */
export function useRing(waiting: number) {
  const seen = useRef(0);
  useEffect(() => {
    if (!waiting) { seen.current = 0; return; }
    if (waiting > seen.current) chime();
    seen.current = waiting;
    const id = setInterval(chime, 8_000);
    return () => clearInterval(id);
  }, [waiting]);
}

const ago = (iso: string) => Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 60_000));

export function OnlineBanner({ data, onOpen }: { data: OnlineList; onOpen: () => void }) {
  const { t } = useTranslation();
  const waiting = data.orders.filter(o => o.status === 'new').length, going = data.orders.filter(o => o.status === 'accepted' || o.status === 'out').length;
  const silent = data.lastFetch !== undefined && (!data.lastFetch || Date.now() - Date.parse(data.lastFetch) > ONLINE_PC_SILENT_MS);
  return (
    <button type="button" onClick={onOpen} className={`mb-4 flex w-full items-center gap-3 rounded-2xl border-2 p-3.5 text-left transition ${waiting ? 'animate-pulse border-due bg-due-soft' : 'border-line bg-surface hover:border-brand/50'}`}>
      <span className={`grid size-10 shrink-0 place-items-center rounded-xl ${waiting ? 'bg-due text-white' : 'bg-brand-soft text-brand'}`}><Icon name="phone" /></span>
      <span className="min-w-0 flex-1">
        <b className="block">{waiting ? t('online.waiting', { count: waiting }) : t('online.title')}</b>
        <small className="text-muted">{!data.open ? t('online.paused') : silent ? t('online.pcSilent') : t('online.going', { count: going })}</small>
      </span>
      <Icon name="chevR" />
    </button>
  );
}

export function OnlineSheet({ me, data, onClose, onOpenOrder }: { me: Me; data: OnlineList; onClose: () => void; onOpenOrder: (posOrderId: string) => void }) {
  const { t, i18n } = useTranslation();
  const toast = useToast(), qc = useQueryClient(), nav = useNavigate();
  const [accepting, setAccepting] = useState<OnlineOrderView | null>(null), [rejecting, setRejecting] = useState<OnlineOrderView | null>(null), [busy, setBusy] = useState('');
  const readOnly = me.access.mode === 'read_only', lang = i18n.language === 'hi' ? 'hi' : 'en';
  const refresh = () => Promise.all([qc.invalidateQueries({ queryKey: ['online-orders'] }), qc.invalidateQueries({ queryKey: ['pos-floor'] })]);
  const run = async (key: string, fn: () => Promise<unknown>, ok?: string) => {
    setBusy(key);
    try { await fn(); if (ok) toast(ok); } catch (e) { toast(errText(e), 'error'); } finally { setBusy(''); void refresh(); }
  };
  const link = (o: OnlineOrderView) => (data.orderUrl ? `${data.orderUrl}/s/${o.token}` : null);
  const wa = (o: OnlineOrderView, kind: OnlineUpdate) => whatsappLink(o.phone, onlineUpdateMessage(kind, o, data.shop ?? '', link(o), lang));
  const step = (o: OnlineOrderView, status: 'out' | 'delivered') => run(o.id, async () => {
    try { await api(`/pos/orders/${o.posOrderId}/delivery`, { method: 'POST', body: { status } }); }
    catch (e) { if (e instanceof ApiError && e.code === 'not_billed') { onOpenOrder(o.posOrderId!); } throw e; }
  }, t(status === 'out' ? 'online.sentOut' : 'online.markedDelivered'));
  const silent = data.lastFetch !== undefined && (!data.lastFetch || Date.now() - Date.parse(data.lastFetch) > ONLINE_PC_SILENT_MS);

  const groups: [string, OnlineOrderView[]][] = [
    ['new', data.orders.filter(o => o.status === 'new')],
    ['going', data.orders.filter(o => o.status === 'accepted' || o.status === 'out')],
    ['done', data.orders.filter(o => ['delivered', 'rejected', 'cancelled'].includes(o.status))],
  ];

  return (
    <Modal wide title={t('online.title')} sub={data.hours && (data.hours.from === data.hours.to ? t('online.allDay') : t('online.hours', data.hours))} onClose={onClose} footer={<>
      {me.areas.includes('admin') && <Button icon="gear" onClick={() => nav('/admin/online')}>{t('online.settings')}</Button>}
      <Button onClick={onClose}>{t('common.close')}</Button></>}>
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <span className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-sm font-bold ${data.open ? 'bg-vac-soft text-vac' : 'bg-due-soft text-due'}`}>
          <i className={`size-2 rounded-full ${data.open ? 'bg-vac' : 'bg-due'}`} />{data.open ? t('online.taking') : t('online.paused')}</span>
        {!readOnly && <Button className="!min-h-9" busy={busy === 'open'} onClick={() => void run('open', () => api('/online-orders/open', { method: 'POST', body: { open: !data.open } }),
          t(data.open ? 'online.pausedToast' : 'online.openedToast'))}>{t(data.open ? 'online.pause' : 'online.resume')}</Button>}
        {data.orderUrl && <Button className="!min-h-9" kind="ghost" icon="copy" onClick={() => void navigator.clipboard?.writeText(data.orderUrl!).then(() => toast(t('online.copied')))}>{t('online.copyLink')}</Button>}
      </div>
      {silent && <div className="mb-3"><Note tone="warn">{t('online.pcSilentLong')}</Note></div>}

      {groups.map(([g, list]) => list.length > 0 && (
        <section key={g} className="mb-5">
          <h3 className="mb-2 text-sm font-bold uppercase tracking-wide text-muted">{t(`online.group.${g}`)} <span className="num">({list.length})</span></h3>
          <div className="grid gap-3 md:grid-cols-2">
            {list.map(o => (
              <article key={o.id} className={`rounded-2xl border-2 p-3.5 ${o.status === 'new' ? 'border-due bg-due-soft' : 'border-line bg-surface'}`}>
                <header className="flex items-start gap-2">
                  <div className="min-w-0 flex-1">
                    <b className="num text-lg">#{o.ref}</b> <span className="font-semibold">{o.name}</span>
                    <p className="num text-sm text-muted">{o.phone.slice(0, 5)} {o.phone.slice(5)} · {t('online.ago', { mins: ago(o.createdAt) })}</p>
                  </div>
                  <span className="rounded-full bg-surface px-2 py-0.5 text-xs font-bold ring-1 ring-line">{t(`online.status.${o.status}`)}</span>
                </header>
                <p className="mt-2 flex items-start gap-1.5 text-sm"><Icon name="building" size={15} className="mt-0.5" /><span>{[o.company, o.building, o.floor && t('online.floor', { floor: o.floor })].filter(Boolean).join(', ')}</span></p>
                <p className="flex items-center gap-1.5 text-sm"><Icon name="clock" size={15} />{o.wanted === 'asap' ? t('online.asap') : t('online.at', { time: o.wanted })}
                  {o.etaMin && o.decidedAt && o.status === 'accepted' ? ` · ${t('online.promised', { time: fmtTime(new Date(Date.parse(o.decidedAt) + o.etaMin * 60_000).toISOString(), i18n.language) })}` : ''}</p>
                <ul className="my-2 rounded-xl bg-surface p-2 text-sm">{o.items.map(l => <li key={l.itemId} className="flex justify-between gap-2"><span>{l.qty} × {lang === 'hi' && l.nameHi ? l.nameHi : l.name}</span><span className="num text-muted">{inr(l.qty * l.unitPaise)}</span></li>)}</ul>
                {o.note && <p className="mb-2 text-sm"><b>{t('online.note')}:</b> {o.note}</p>}
                <p className="mb-2 flex items-start justify-between gap-3 text-sm"><span className="min-w-0 text-muted">{t(`online.pay.${o.pay}`)}{o.deliveryPaise ? ` · ${t('online.withDelivery', { amount: inr(o.deliveryPaise) })}` : ''}</span><b className="num shrink-0">{inr(o.totalPaise)}</b></p>
                {o.reason && <p className="mb-2 text-sm text-muted">{o.reason}</p>}
                <div className="flex flex-wrap gap-2">
                  {o.status === 'new' && !readOnly && <>
                    <Button kind="primary" icon="check" onClick={() => setAccepting(o)}>{t('online.accept')}</Button>
                    <Button kind="ghost" icon="x" onClick={() => setRejecting(o)}>{t('online.reject')}</Button></>}
                  {o.status === 'accepted' && <>
                    <WaButton href={wa(o, 'accepted')}>{t('online.wa.accepted')}</WaButton>
                    {o.posOrderId && <Button className="!min-h-9" icon="receipt" onClick={() => onOpenOrder(o.posOrderId!)}>{t('online.openOrder')}</Button>}
                    {o.posOrderId && !readOnly && <Button className="!min-h-9" icon="arrow" busy={busy === o.id} onClick={() => void step(o, 'out')}>{t('online.out')}</Button>}</>}
                  {o.status === 'out' && <>
                    <WaButton href={wa(o, 'out')}>{t('online.wa.out')}</WaButton>
                    {o.posOrderId && !readOnly && <Button className="!min-h-9" icon="check" busy={busy === o.id} onClick={() => void step(o, 'delivered')}>{t('online.delivered')}</Button>}</>}
                  {o.status === 'delivered' && <WaButton href={wa(o, 'delivered')}>{t('online.wa.delivered')}</WaButton>}
                  {o.status === 'rejected' && <WaButton href={wa(o, 'rejected')}>{t('online.wa.rejected')}</WaButton>}
                </div>
              </article>))}
          </div>
        </section>))}
      {!data.orders.length && <p className="rounded-xl border border-dashed border-line p-8 text-center text-muted">{t('online.none')}</p>}

      {accepting && <AcceptDialog o={accepting} onClose={() => setAccepting(null)} onDone={id => { setAccepting(null); void refresh(); if (id) toast(t('online.accepted')); }} />}
      {rejecting && <RejectDialog o={rejecting} onClose={() => setRejecting(null)} onDone={() => { setRejecting(null); void refresh(); toast(t('online.rejected')); }} />}
    </Modal>
  );
}

const WaButton = ({ href, children }: { href: string; children: React.ReactNode }) =>
  <a href={href} target="_blank" rel="noreferrer" className="inline-flex min-h-9 items-center gap-1.5 rounded-lg bg-brand px-3 text-sm font-semibold text-white"><Icon name="chat" size={15} />{children}</a>;

function AcceptDialog({ o, onClose, onDone }: { o: OnlineOrderView; onClose: () => void; onDone: (posOrderId: string | null) => void }) {
  const { t } = useTranslation();
  const toast = useToast();
  const [eta, setEta] = useState<number>(30), [busy, setBusy] = useState(false);
  const go = async () => {
    setBusy(true);
    try {
      const r = await api<{ posOrderId: string }>(`/online-orders/${o.id}/accept`, { method: 'POST', body: { etaMin: eta } });
      // The kitchen gets it now (same as "Send KOT" on the order screen); if the printer is away, the order still shows "not sent".
      await api(`/pos/orders/${r.posOrderId}/kot`, { method: 'POST' }).catch(e => toast(`${t('online.kotLater')} ${errText(e)}`, 'error'));
      onDone(r.posOrderId);
    } catch (e) { toast(errText(e), 'error'); if (e instanceof ApiError && e.code === 'already_decided') onDone(null); } finally { setBusy(false); }
  };
  return (
    <Modal title={t('online.acceptTitle', { ref: o.ref })} sub={t('online.acceptSub')} onClose={onClose} footer={<>
      <Button onClick={onClose}>{t('common.cancel')}</Button><Button kind="primary" busy={busy} onClick={() => void go()}>{t('online.acceptGo', { mins: eta })}</Button></>}>
      <div className="flex flex-wrap gap-2">{ONLINE_ETAS.map(m => <Chip key={m} on={eta === m} onClick={() => setEta(m)}>{t('online.mins', { mins: m })}</Chip>)}</div>
      {o.wanted !== 'asap' && <p className="mt-3 text-sm text-muted">{t('online.wantedAt', { time: o.wanted })}</p>}
    </Modal>
  );
}

function RejectDialog({ o, onClose, onDone }: { o: OnlineOrderView; onClose: () => void; onDone: () => void }) {
  const { t } = useTranslation();
  const toast = useToast();
  const quick = [t('online.why.busy'), t('online.why.closing'), t('online.why.finished'), t('online.why.area')];
  const [reason, setReason] = useState(''), [busy, setBusy] = useState(false);
  const go = async () => {
    setBusy(true);
    try { await api(`/online-orders/${o.id}/reject`, { method: 'POST', body: { reason } }); onDone(); } catch (e) { toast(errText(e), 'error'); } finally { setBusy(false); }
  };
  return (
    <Modal title={t('online.rejectTitle', { ref: o.ref })} sub={t('online.rejectSub')} onClose={onClose} footer={<>
      <Button onClick={onClose}>{t('common.cancel')}</Button><Button kind="primary" busy={busy} disabled={reason.trim().length < 3} onClick={() => void go()}>{t('online.reject')}</Button></>}>
      <div className="mb-3 flex flex-wrap gap-2">{quick.map(q => <Chip key={q} on={reason === q} onClick={() => setReason(q)}>{q}</Chip>)}</div>
      <input aria-label={t('online.reason')} value={reason} maxLength={120} onChange={e => setReason(e.target.value)} placeholder={t('online.reasonPh')}
        className="min-h-11 w-full rounded-lg border border-line bg-surface px-3" />
    </Modal>
  );
}
