/**
 * The customer's status page (/order/s/<secret>): received → confirmed (with the time promised) → out for delivery →
 * delivered, or why the restaurant couldn't take it. Refreshes by itself. "Send order on WhatsApp" opens the customer's
 * own WhatsApp with the order written out to the restaurant's number: it lands in the restaurant's WhatsApp Business
 * chats, and because the customer wrote first, the restaurant's replies cost nothing.
 */
import { onlineOrderMessage, whatsappLink, type OnlineItemLine, type OnlineStatus } from '@pahuna/domain';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { useParams } from 'react-router';
import { api, ApiError } from '../api';
import { fmtTime, inr } from '../format';
import { Icon, type IconName } from '../ui/Icon';
import { errText, Note } from '../ui/kit';
import { OrderFrame, VegMark } from './OrderPage';

interface Status {
  ref: number; status: OnlineStatus; name: string; company: string; building: string; floor: string; wanted: string; note: string; pay: 'cash' | 'upi';
  items: OnlineItemLine[]; subtotalPaise: number; deliveryPaise: number; totalPaise: number; etaMin: number | null; reason: string | null;
  createdAt: string; decidedAt: string | null; outAt: string | null; deliveredAt: string | null; unanswered: boolean;
  restaurant: { name: string; logoUrl: string | null; whatsapp: string | null };
}
const STEPS: { s: OnlineStatus; icon: IconName }[] = [{ s: 'new', icon: 'receipt' }, { s: 'accepted', icon: 'chef' }, { s: 'out', icon: 'arrow' }, { s: 'delivered', icon: 'check' }];
const FINAL: OnlineStatus[] = ['delivered', 'rejected', 'cancelled'];

export function OrderStatus() {
  const { t, i18n } = useTranslation();
  const { token = '' } = useParams(), lang = i18n.language;
  const q = useQuery({ queryKey: ['order-status', token], queryFn: () => api<Status>(`/order/status/${token}`), retry: 1,
    refetchInterval: x => (x.state.data && FINAL.includes(x.state.data.status) ? false : 15_000) });
  const o = q.data;
  if (q.isPending) return <OrderFrame><p className="text-muted">{t('common.loading')}</p></OrderFrame>;
  if (q.isError || !o) return <OrderFrame><Note tone="danger">{q.error instanceof ApiError && q.error.status === 404 ? t('order.st.notFound') : errText(q.error)}</Note></OrderFrame>;
  const at = STEPS.findIndex(x => x.s === o.status), stopped = o.status === 'rejected' || o.status === 'cancelled';
  const wa = o.restaurant.whatsapp, link = location.href;
  const when = (iso: string | null) => (iso ? fmtTime(iso, lang) : '');
  const ready = o.decidedAt && o.etaMin ? fmtTime(new Date(Date.parse(o.decidedAt) + o.etaMin * 60_000).toISOString(), lang) : null;

  return (
    <OrderFrame name={o.restaurant.name} logoUrl={o.restaurant.logoUrl}>
      <section className="rounded-2xl border border-line bg-surface p-5 shadow-card">
        <p className="text-sm text-muted">{t('order.st.order', { ref: o.ref })} · {when(o.createdAt)}</p>
        <h1 className="mt-1 text-2xl font-extrabold">{t(`order.st.title.${o.status}`)}</h1>
        {o.status === 'accepted' && ready && <p className="mt-1 text-lg">{t('order.st.eta', { mins: o.etaMin, time: ready })}</p>}
        {o.status === 'out' && <p className="mt-1 text-lg">{t('order.st.keepReady', { amount: inr(o.totalPaise), pay: t(`order.pay.${o.pay}`) })}</p>}
        {stopped && o.reason && <div className="mt-2"><Note tone="warn">{o.reason}</Note></div>}
        {!stopped && <ol className="mt-5 grid grid-cols-4 gap-1" aria-label={t('order.st.progress')}>
          {STEPS.map((x, i) => {
            const done = i <= at;
            return <li key={x.s} className="flex flex-col items-center gap-1.5 text-center" aria-current={i === at ? 'step' : undefined}>
              <span className={`grid size-10 place-items-center rounded-full ${done ? 'bg-brand text-white' : 'bg-surface-2 text-muted'} ${i === at && !FINAL.includes(o.status) ? 'ring-4 ring-brand/25' : ''}`}><Icon name={x.icon} size={18} /></span>
              <small className={`text-xs leading-tight ${done ? 'font-semibold' : 'text-muted'}`}>{t(`order.st.step.${x.s}`)}</small>
              <small className="num text-[11px] text-muted">{when(x.s === 'new' ? o.createdAt : x.s === 'accepted' ? o.decidedAt : x.s === 'out' ? o.outAt : o.deliveredAt)}</small>
            </li>;
          })}
        </ol>}
        {o.status === 'new' && <p className="mt-4 text-sm text-muted">{o.unanswered ? t('order.st.slow') : t('order.st.waiting')}</p>}
      </section>

      {wa && !FINAL.includes(o.status) && (
        <div className="mt-3 grid gap-2 sm:grid-cols-2">
          <a href={whatsappLink(wa, onlineOrderMessage(o, link))} target="_blank" rel="noreferrer"
            className="flex min-h-12 items-center justify-center gap-2 rounded-xl bg-brand px-4 font-semibold text-white"><Icon name="chat" size={18} />{t('order.st.sendWa')}</a>
          <a href={`tel:+91${wa}`} className="flex min-h-12 items-center justify-center gap-2 rounded-xl border border-line bg-surface px-4 font-semibold"><Icon name="phone" size={18} />{t('order.st.call')}</a>
          {o.status === 'new' && <p className="text-xs text-muted sm:col-span-2">{t('order.st.waHint')}</p>}
        </div>)}

      <section className="mt-4 rounded-2xl border border-line bg-surface p-4">
        <h2 className="mb-2 font-bold">{t('order.st.items')}</h2>
        <ul className="divide-y divide-line">{o.items.map(l => <li key={l.itemId} className="flex items-center gap-2 py-2"><VegMark veg={l.veg} />
          <span className="min-w-0 flex-1">{l.qty} × {lang === 'hi' && l.nameHi ? l.nameHi : l.name}</span><span className="num">{inr(l.qty * l.unitPaise)}</span></li>)}</ul>
        <dl className="mt-2 grid grid-cols-[1fr_auto] gap-y-1 border-t border-line pt-2 text-sm">
          <dt className="text-muted">{t('order.delivery')}</dt><dd className="num text-right">{o.deliveryPaise ? inr(o.deliveryPaise) : t('order.free')}</dd>
          <dt className="font-bold">{t('order.total')}</dt><dd className="num text-right font-bold">{inr(o.totalPaise)} · {t(`order.pay.${o.pay}`)}</dd>
        </dl>
        <p className="mt-3 text-sm"><Icon name="building" size={14} className="mr-1 inline" />{[o.company, o.building, o.floor].filter(Boolean).join(', ')}</p>
        <p className="text-sm text-muted"><Icon name="clock" size={14} className="mr-1 inline" />{o.wanted === 'asap' ? t('order.f.asap') : o.wanted}{o.note ? ` · ${o.note}` : ''}</p>
      </section>
      <a href="/order" className="mt-4 block text-center font-semibold text-brand">{t('order.st.again')}</a>
    </OrderFrame>
  );
}
