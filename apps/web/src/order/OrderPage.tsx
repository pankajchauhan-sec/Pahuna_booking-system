/**
 * The customer's order page (online orders add-on, D-124): <slug>.cynatech.in/order, opened from the restaurant's link
 * or QR code. No app and no sign-in: the menu (sold-out dishes greyed out), a cart, where to deliver (company, building,
 * floor), when, and cash or UPI on delivery. Prices are always the menu's (the server works them out again).
 * The customer's details are remembered on this phone for the next order.
 */
import { checkMobile, checkPersonName, checkText, type Check } from '@pahuna/domain';
import { useQuery } from '@tanstack/react-query';
import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router';
import { api, ApiError } from '../api';
import { inr } from '../format';
import { setLang } from '../i18n';
import { FormField, PhoneInput, useForm } from '../ui/form';
import { Icon } from '../ui/Icon';
import { Button, errText, Field, Input, Modal, Note, Stepper } from '../ui/kit';

export interface OrderMenu {
  restaurant: { name: string; city: string | null; logoUrl: string | null; whatsapp: string | null };
  open: boolean; closed: string | null; closedWhy: string | null; hours: { from: string; to: string }; minPaise: number; deliveryPaise: number; buildings: string[]; note: string;
  categories: { id: string; nameEn: string; nameHi: string }[];
  items: { id: string; categoryId: string; nameEn: string; nameHi: string; pricePaise: number; veg: boolean; available: boolean }[];
}
const SAVED = 'pahuna-order-me', LAST = 'pahuna-order-last';
interface Me { name: string; phone: string; company: string; building: string; floor: string; pay: 'cash' | 'upi' }
const load = <T,>(k: string): T | null => { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) as T : null; } catch { return null; } };
const save = (k: string, v: unknown) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* private window */ } };

export function OrderFrame({ children, name, logoUrl, city }: { children: React.ReactNode; name?: string; logoUrl?: string | null; city?: string | null }) {
  const { i18n, t } = useTranslation();
  return (
    <div className="min-h-full bg-bg">
      <header className="sticky top-0 z-20 border-b border-line bg-surface/95 backdrop-blur">
        <div className="mx-auto flex max-w-2xl items-center gap-3 px-4 py-3">
          {logoUrl ? <img src={logoUrl} alt="" className="size-10 rounded-xl bg-white object-contain" /> : <span className="grid size-10 place-items-center rounded-xl bg-brand-soft text-brand"><Icon name="utensils" /></span>}
          <div className="min-w-0 flex-1"><b className="block truncate text-lg leading-tight">{name ?? '…'}</b>{city && <small className="text-muted">{city}</small>}</div>
          <button type="button" className="rounded-lg border border-line px-2.5 py-1.5 text-sm font-semibold" aria-label={t('order.lang')}
            onClick={() => setLang(i18n.language === 'hi' ? 'en' : 'hi')}>{i18n.language === 'hi' ? 'English' : 'हिंदी'}</button>
        </div>
      </header>
      <main className="mx-auto max-w-2xl px-4 pb-32 pt-4">{children}</main>
    </div>
  );
}

export function OrderPage() {
  const { t, i18n } = useTranslation();
  const hi = i18n.language === 'hi';
  const menu = useQuery({ queryKey: ['order-menu'], queryFn: () => api<OrderMenu>('/order/menu'), refetchInterval: 60_000, retry: 1 });
  const [cart, setCart] = useState<Record<string, number>>({}), [checkout, setCheckout] = useState(false), [q, setQ] = useState('');
  const last = load<{ token: string; ref: number; at: number }>(LAST);
  const m = menu.data;
  const name = (x: { nameEn: string; nameHi: string }) => (hi && x.nameHi ? x.nameHi : x.nameEn);
  const lines = useMemo(() => (m ? m.items.filter(i => cart[i.id]).map(i => ({ ...i, qty: cart[i.id]! })) : []), [m, cart]);
  const count = lines.reduce((a, l) => a + l.qty, 0), subtotal = lines.reduce((a, l) => a + l.qty * l.pricePaise, 0);
  const add = (id: string, n: number) => setCart(c => { const v = Math.max(0, Math.min(20, (c[id] ?? 0) + n)); const x = { ...c }; if (v) x[id] = v; else delete x[id]; return x; });

  if (menu.isPending) return <OrderFrame><p className="text-muted">{t('common.loading')}</p></OrderFrame>;
  if (menu.isError || !m) return <OrderFrame><Note tone="danger">{menu.error instanceof ApiError && menu.error.status === 404 ? t('order.notHere') : errText(menu.error)}</Note></OrderFrame>;
  const query = q.trim().toLowerCase();
  const shown = m.items.filter(i => !query || i.nameEn.toLowerCase().includes(query) || i.nameHi.includes(q.trim()));

  return (
    <OrderFrame name={m.restaurant.name} logoUrl={m.restaurant.logoUrl} city={m.restaurant.city}>
      {last && Date.now() - last.at < 6 * 3_600_000 && (
        <a href={`/order/s/${last.token}`} className="mb-3 flex items-center gap-2 rounded-xl border border-brand/40 bg-brand-soft p-3 text-sm font-semibold text-brand">
          <Icon name="receipt" size={16} />{t('order.lastOrder', { ref: last.ref })}<Icon name="chevR" size={16} className="ml-auto" /></a>)}
      {!m.open && <div className="mb-3"><Note tone="warn">{t(`order.closed.${m.closed}`, { defaultValue: m.closedWhy ?? '', from: m.hours.from, to: m.hours.to })}</Note></div>}
      <div className="mb-3 flex flex-wrap gap-x-4 gap-y-1 text-sm text-muted">
        <span className="inline-flex items-center gap-1"><Icon name="clock" size={14} />{m.hours.from === m.hours.to ? t('order.allDay') : t('order.hours', { from: m.hours.from, to: m.hours.to })}</span>
        <span className="inline-flex items-center gap-1"><Icon name="arrow" size={14} />{m.deliveryPaise ? t('order.deliveryFee', { amount: inr(m.deliveryPaise) }) : t('order.freeDelivery')}</span>
        {m.minPaise > 0 && <span className="inline-flex items-center gap-1"><Icon name="rupee" size={14} />{t('order.minimum', { amount: inr(m.minPaise) })}</span>}
      </div>
      {m.note && <p className="mb-3 rounded-xl bg-surface p-3 text-sm shadow-card">{m.note}</p>}

      <div className="sticky top-[65px] z-10 -mx-4 bg-bg/95 px-4 pb-2 pt-1 backdrop-blur">
        <div className="relative"><Icon name="search" size={16} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted" />
          <Input aria-label={t('order.search')} placeholder={t('order.search')} value={q} onChange={e => setQ(e.target.value)} className="pl-9" /></div>
        {!query && m.categories.length > 1 && <nav className="-mx-1 mt-2 flex gap-1.5 overflow-x-auto pb-1" aria-label={t('order.categories')}>
          {m.categories.filter(c => m.items.some(i => i.categoryId === c.id)).map(c => <a key={c.id} href={`#cat-${c.id}`}
            className="shrink-0 rounded-full border border-line bg-surface px-3 py-1 text-sm font-semibold">{name(c)}</a>)}</nav>}
      </div>

      {m.categories.map(c => {
        const items = shown.filter(i => i.categoryId === c.id);
        if (!items.length) return null;
        return (
          <section key={c.id} id={`cat-${c.id}`} className="mt-4 scroll-mt-32">
            <h2 className="mb-2 text-lg font-bold">{name(c)}</h2>
            <ul className="divide-y divide-line overflow-hidden rounded-2xl border border-line bg-surface">
              {items.map(i => (
                <li key={i.id} className={`flex items-center gap-3 p-3.5 ${i.available ? '' : 'opacity-55'}`}>
                  <VegMark veg={i.veg} />
                  <div className="min-w-0 flex-1"><b className="block">{name(i)}</b><span className="num text-sm text-muted">{inr(i.pricePaise)}</span></div>
                  {!i.available ? <span className="rounded-full bg-line px-2.5 py-1 text-xs font-bold text-muted">{t('order.soldOut')}</span>
                    : cart[i.id] ? <Stepper label={name(i)} value={cart[i.id]!} min={0} max={20} onChange={v => add(i.id, v - cart[i.id]!)} />
                    : <Button className="!min-h-9 px-4" disabled={!m.open} onClick={() => add(i.id, 1)}>{t('order.add')}</Button>}
                </li>))}
            </ul>
          </section>
        );
      })}
      {!shown.length && <p className="mt-6 text-center text-muted">{t('order.noMatch')}</p>}

      {count > 0 && (
        <div className="fixed inset-x-0 bottom-0 z-30 border-t border-line bg-surface/95 p-3 backdrop-blur">
          <div className="mx-auto max-w-2xl">
            <Button kind="primary" className="min-h-12 w-full text-base" disabled={!m.open} onClick={() => setCheckout(true)}>
              {t('order.viewCart', { count, amount: inr(subtotal) })}<Icon name="chevR" size={18} /></Button>
          </div>
        </div>)}
      {checkout && <Checkout m={m} lines={lines} subtotal={subtotal} name={name} add={add} onClose={() => setCheckout(false)} onStale={() => void menu.refetch()} />}
    </OrderFrame>
  );
}

export const VegMark = ({ veg }: { veg: boolean }) => {
  const { t } = useTranslation();
  return <span role="img" aria-label={veg ? t('order.veg') : t('order.nonVeg')} className={`grid size-4 shrink-0 place-items-center rounded-[3px] border-2 ${veg ? 'border-vac' : 'border-red'}`}>
    <i className={`size-2 rounded-full ${veg ? 'bg-vac' : 'bg-red'}`} /></span>;
};

/** Times the customer can ask for today: every 15 minutes from 30 minutes from now, inside the opening hours. */
function slots(from: string, to: string): string[] {
  const ist = new Date(Date.now() + 330 * 60_000), now = ist.getUTCHours() * 60 + ist.getUTCMinutes();
  const f = toMin(from), tt = toMin(to), end = tt <= f ? 24 * 60 : tt, out: string[] = [];
  for (let m = Math.max(f, Math.ceil((now + 30) / 15) * 15); m < end && out.length < 48; m += 15) out.push(`${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`);
  return out;
}
const toMin = (s: string) => Number(s.slice(0, 2)) * 60 + Number(s.slice(3, 5));

function Checkout({ m, lines, subtotal, name, add, onClose, onStale }: {
  m: OrderMenu; lines: (OrderMenu['items'][number] & { qty: number })[]; subtotal: number; name: (x: { nameEn: string; nameHi: string }) => string;
  add: (id: string, n: number) => void; onClose: () => void; onStale: () => void;
}) {
  const { t } = useTranslation();
  const nav = useNavigate(), f = useForm();
  const saved = load<Me>(SAVED);
  const [me, setMe] = useState<Me>({ name: saved?.name ?? '', phone: saved?.phone ?? '', company: saved?.company ?? '', building: saved?.building && (!m.buildings.length || m.buildings.includes(saved.building)) ? saved.building : '',
    floor: saved?.floor ?? '', pay: saved?.pay ?? 'cash' });
  const [wanted, setWanted] = useState('asap'), [note, setNote] = useState(''), [busy, setBusy] = useState(false), [err, setErr] = useState('');
  const set = (k: keyof Me) => (v: string) => setMe(x => ({ ...x, [k]: v }));
  const times = slots(m.hours.from, m.hours.to), short = subtotal < m.minPaise;
  const building: Check = me.building.trim().length >= 2 ? { ok: true, value: me.building } : { ok: false, code: 'required' };

  const place = async () => {
    setBusy(true); setErr('');
    try {
      const r = await api<{ token: string; ref: number }>('/order', { method: 'POST', body: { ...me, wanted, note, items: lines.map(l => ({ itemId: l.id, qty: l.qty })) } });
      save(SAVED, me); save(LAST, { token: r.token, ref: r.ref, at: Date.now() });
      void nav(`/order/s/${r.token}`);
    } catch (e) {
      if (!f.fromServer(e)) setErr(errText(e));
      if (e instanceof ApiError && ['out_of_stock', 'not_on_menu', 'closed'].includes(e.code)) onStale();
    } finally { setBusy(false); }
  };

  return (
    <Modal title={t('order.checkout')} onClose={onClose} footer={<>
      <Button onClick={onClose}>{t('order.back')}</Button>
      <Button kind="primary" busy={busy} disabled={!lines.length || short} onClick={() => f.submit(place)}>{t('order.place', { amount: inr(subtotal + m.deliveryPaise) })}</Button></>}>
      <ul className="mb-3 divide-y divide-line rounded-xl border border-line">
        {lines.map(l => <li key={l.id} className="flex items-center gap-2 p-2.5"><VegMark veg={l.veg} /><span className="min-w-0 flex-1 truncate">{name(l)}</span>
          <Stepper label={name(l)} value={l.qty} min={0} max={20} onChange={v => add(l.id, v - l.qty)} /><b className="num w-20 text-right">{inr(l.qty * l.pricePaise)}</b></li>)}
      </ul>
      <dl className="mb-4 grid grid-cols-[1fr_auto] gap-y-1 text-sm">
        <dt className="text-muted">{t('order.subtotal')}</dt><dd className="num text-right">{inr(subtotal)}</dd>
        <dt className="text-muted">{t('order.delivery')}</dt><dd className="num text-right">{m.deliveryPaise ? inr(m.deliveryPaise) : t('order.free')}</dd>
        <dt className="font-bold">{t('order.total')}</dt><dd className="num text-right font-bold">{inr(subtotal + m.deliveryPaise)}</dd>
      </dl>
      {short && <div className="mb-3"><Note tone="warn">{t('order.belowMin', { amount: inr(m.minPaise - subtotal) })}</Note></div>}
      {err && <div className="mb-3"><Note tone="danger">{err}</Note></div>}
      <div className="grid gap-3 sm:grid-cols-2">
        <FormField form={f} name="name" label={t('order.f.name')} check={checkPersonName(me.name, 60)}>{p => <Input {...p} value={me.name} maxLength={60} autoComplete="name" onChange={e => set('name')(e.target.value)} />}</FormField>
        <FormField form={f} name="phone" label={t('order.f.phone')} hint={t('order.f.phoneHint')} check={checkMobile(me.phone)}>{p => <PhoneInput {...p} value={me.phone} onValue={set('phone')} />}</FormField>
        <FormField form={f} name="company" label={t('order.f.company')} check={checkText(me.company, 80, 2)}>{p => <Input {...p} value={me.company} maxLength={80} autoComplete="organization" onChange={e => set('company')(e.target.value)} />}</FormField>
        <FormField form={f} name="building" label={t('order.f.building')} check={building}>{p => m.buildings.length
          ? <select {...p} value={me.building} onChange={e => set('building')(e.target.value)} className="min-h-11 w-full rounded-lg border border-line bg-surface px-3">
              <option value="">{t('order.f.pickBuilding')}</option>{m.buildings.map(b => <option key={b} value={b}>{b}</option>)}</select>
          : <Input {...p} value={me.building} maxLength={60} onChange={e => set('building')(e.target.value)} />}</FormField>
        <FormField form={f} name="floor" label={t('order.f.floor')} check={checkText(me.floor, 30)}>{p => <Input {...p} value={me.floor} maxLength={30} placeholder={t('order.f.floorPh')} onChange={e => set('floor')(e.target.value)} />}</FormField>
        <Field label={t('order.f.when')}>{id => <select id={id} value={wanted} onChange={e => setWanted(e.target.value)} className="min-h-11 w-full rounded-lg border border-line bg-surface px-3">
          <option value="asap">{t('order.f.asap')}</option>{times.map(x => <option key={x} value={x}>{x}</option>)}</select>}</Field>
      </div>
      <div className="mt-3"><FormField form={f} name="note" label={t('order.f.note')} check={checkText(note, 160)}>{p => <Input {...p} value={note} maxLength={160} placeholder={t('order.f.notePh')} onChange={e => setNote(e.target.value)} />}</FormField></div>
      <fieldset className="mt-3"><legend className="mb-1.5 text-sm font-semibold">{t('order.f.pay')}</legend>
        <div className="grid grid-cols-2 gap-2">{(['cash', 'upi'] as const).map(p => (
          <label key={p} className={`flex cursor-pointer items-center gap-2 rounded-xl border-2 p-3 font-semibold ${me.pay === p ? 'border-brand bg-brand-soft' : 'border-line'}`}>
            <input type="radio" name="pay" checked={me.pay === p} onChange={() => set('pay')(p)} className="accent-[var(--color-brand)]" />{t(`order.pay.${p}`)}</label>))}</div>
      </fieldset>
      <p className="mt-3 text-xs text-muted">{t('order.privacy')}</p>
    </Modal>
  );
}
