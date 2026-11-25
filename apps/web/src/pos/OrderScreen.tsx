/**
 * Taking and finishing an order (design R2/R3). Desktop: categories | items | the order.
 * Phone (captains): Menu and Order tabs. Tap an item to add it; quick notes ("no onion") under each new line; Send KOT
 * puts them in the kitchen (one slip per station). Then Bill (GST invoice from the outlet's series), Settle (split
 * across cash / UPI / card), or put it on a guest's room. Out-of-stock items are greyed out live.
 * S15: settle with the cash received and the change, the UPI QR for the amount, or on credit (a company's account or
 * the customer's due, with a manager's PIN); a delivery's address and status; the customer's mobile and visit history.
 */
import { changeDue, checkGstin, checkMobile, checkPercent, checkPersonName, checkRupees, checkText, hasModule, optional, quickTenders } from '@pahuna/domain';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api, type Me } from '../api';
import { MemberPoints, useMember } from '../loyalty/Points';
import { UpiBox } from '../desk/CheckIn';
import { InvoiceView } from '../docs/InvoiceView';
import { fmtDay, inr } from '../format';
import { Icon } from '../ui/Icon';
import { shown as worthShowing, useApproved } from '../ui/Approval';
import { CodeInput, FormField, MoneyInput, PhoneInput, TextInput, useForm } from '../ui/form';
import { Button, Chip, errText, Modal, Note, Seg, Stepper, useToast } from '../ui/kit';
import { kotPicture } from './kotPicture';
import { itemName, type CustomerHistory, type Order, type PosItem, type PosSetup } from './types';

interface Pending { key: number; itemId: string; qty: number; notes: string[]; text: string }
const KOT_TONE: Record<string, string> = { new: 'bg-surface-2 text-muted', preparing: 'bg-due-soft text-due', ready: 'bg-vac-soft text-vac', served: 'bg-surface-2 text-muted' };

export function OrderScreen({ id, setup, me, onClose }: { id: string; setup: PosSetup; me: Me; onClose: () => void }) {
  const { t, i18n } = useTranslation();
  const lang = i18n.language;
  const q = useQuery({ queryKey: ['pos-order', id], queryFn: () => api<Order>(`/pos/orders/${id}`) });
  const live = useQuery({ queryKey: ['pos-setup'], queryFn: () => api<PosSetup>('/pos/setup'), initialData: setup, staleTime: 30_000 });
  const qc = useQueryClient(), toast = useToast(), approved = useApproved();
  const [cat, setCat] = useState<string | null>(null), [search, setSearch] = useState(''), [pending, setPending] = useState<Pending[]>([]), [tab, setTab] = useState<'menu' | 'order'>('menu');
  const [busy, setBusy] = useState(''), [sheet, setSheet] = useState<null | 'settle' | 'room' | 'move' | 'merge' | 'bill' | 'discount' | 'refund' | 'covers' | 'customer'>(null), [splitting, setSplitting] = useState<string[] | null>(null);
  const [showDoc, setShowDoc] = useState<string | null>(null);
  const keyRef = useRef(1), searchRef = useRef<HTMLInputElement>(null);
  const o = q.data, readOnly = me.access.mode === 'read_only';

  const cats = live.data.categories.filter(c => c.outletId === o?.outletId);
  const itemsById = useMemo(() => new Map(live.data.items.map(i => [i.id, i])), [live.data.items]);
  const shown = live.data.items.filter(i => cats.some(c => c.id === i.categoryId)).filter(i => {
    const s = search.trim().toLowerCase();
    if (s) return i.nameEn.toLowerCase().includes(s) || i.nameHi.includes(search.trim()) || i.shortCode.toLowerCase() === s;
    return !cat || i.categoryId === cat;
  });

  const add = (i: PosItem) => {
    if (!i.available || o?.status !== 'open') return;
    setPending(p => {
      const same = p.find(x => x.itemId === i.id && !x.notes.length && !x.text);
      return same ? p.map(x => (x === same ? { ...x, qty: Math.min(99, x.qty + 1) } : x)) : [...p, { key: keyRef.current++, itemId: i.id, qty: 1, notes: [], text: '' }];
    });
  };
  const refresh = () => { void qc.invalidateQueries({ queryKey: ['pos-order', id] }); void qc.invalidateQueries({ queryKey: ['pos-floor'] }); };
  const act = async (key: string, url: string, body: unknown, msg?: string) => {
    setBusy(key);
    try { const r = await approved<Record<string, unknown>>(url, (body ?? {}) as Record<string, unknown>); if (msg) toast(msg); refresh(); return r; }
    catch (e) { if (worthShowing(e)) toast(errText(e), 'error'); return null; } finally { setBusy(''); }
  };
  const sendKot = async (key = 'kot') => {
    if (!pending.length) return true;
    const sending = pending;
    const r = await act(key, `/pos/orders/${id}/lines`, { lines: sending.map(p => ({ itemId: p.itemId, qty: p.qty, notes: p.notes, text: p.text })), sendKot: true });
    if (!r) return false;
    setPending([]);
    const kots = r.kots as { id: string; number: number; station: string; hindi: boolean }[];
    if (key === 'kot') toast(t('pos.kotSent', { count: kots.length })); // from Bill: the bill sheet opens instead
    // Stations that print in Hindi: draw each slip here (the browser has the fonts) and send it as a picture.
    for (const k of kots.filter(x => x.hindi)) {
      const st = live.data.stations.find(x => x.nameEn === k.station), pr = live.data.printers.find(x => x.id === st?.printerId);
      const lines = sending.filter(p => itemsById.get(p.itemId)?.stationId === st?.id).map(p => {
        const i = itemsById.get(p.itemId)!;
        return { qty: p.qty, name: i.nameHi || i.nameEn, notes: [...i.notes.filter(n => p.notes.includes(n.en)).map(n => n.hi || n.en), ...(p.text ? [p.text] : [])] };
      });
      const pic = kotPicture({ where: o!.where, title: `KOT ${k.number} · ${st?.nameHi || k.station}`, lines, footer: `${me.user.name} · ${new Date().toLocaleTimeString('hi-IN', { hour: '2-digit', minute: '2-digit' })}` }, pr?.width ?? 80);
      void api(`/pos/kots/${k.id}/raster`, { method: 'POST', body: pic }).catch(() => {}); // if this fails, the English slip prints by itself
    }
    return true;
  };
  /**
   * Bill or To room straight away, without Send KOT (a dhaba that only prints bills): the items are saved with no KOT,
   * so nothing prints in the kitchen or waits on its screen. Once the kitchen has part of this order, though, the new
   * items go to it first: nothing is billed that the kitchen never heard of (the API checks the same).
   */
  const thenOpen = async (key: string, next: 'bill' | 'room') => {
    const kitchenHasIt = !!o?.lines.some(l => l.kotId && !l.cancelled);
    if (!kitchenHasIt) {
      if (pending.length && !(await act(key, `/pos/orders/${id}/lines`, { lines: pending.map(p => ({ itemId: p.itemId, qty: p.qty, notes: p.notes, text: p.text })), sendKot: false }))) return;
      setPending([]);
    } else if (pending.length) { if (!(await sendKot(key))) return; }
    else if (o?.lines.some(l => !l.kotId && !l.cancelled) && !(await act(key, `/pos/orders/${id}/kot`, {}))) return;
    await q.refetch(); // the bill sheet shows the order as it is now
    setSheet(next);
  };

  if (!o) return <div className="fixed inset-0 z-40 grid place-items-center bg-bg">{q.isError ? <Note tone="danger">{errText(q.error)}</Note> : t('common.loading')}</div>;
  const sent = o.lines.filter(l => l.kotId && !l.cancelled), unsent = o.lines.filter(l => !l.kotId && !l.cancelled);
  const pendingTotal = pending.reduce((a, p) => { const i = itemsById.get(p.itemId); return a + (i ? p.qty * (i.pricePaise + i.notes.filter(n => p.notes.includes(n.en)).reduce((s, n) => s + n.pricePaise, 0)) : 0); }, 0);
  const open = o.status === 'open', billed = o.status === 'billed', settled = o.status === 'settled';
  const sc = o.serviceCharge;
  /** D-13: the guest asks, one tap. On a printed bill the server cancels it with a credit note and makes a new one. */
  const toggleSc = async (on: boolean) => {
    const r = await act('sc', `/pos/orders/${id}/service-charge`, { on });
    if (!r) return;
    const cn = r.creditNote as { number: string } | undefined;
    toast(on ? t('pos.sc.restored') : cn ? t('pos.sc.removedRebilled', { cn: cn.number, number: r.number as string }) : t('pos.sc.removed'));
  };
  const count = pending.reduce((a, p) => a + p.qty, 0);

  const menu = (
    <div className="flex min-h-0 flex-1 flex-col">
      <label className="mb-3 flex min-h-11 items-center gap-2 rounded-xl border border-line bg-surface px-3 focus-within:border-brand">
        <Icon name="search" size={18} className="text-muted" />
        <input ref={searchRef} value={search} onChange={e => setSearch(e.target.value)} placeholder={t('pos.search')} maxLength={40} type="search" autoComplete="off" aria-label={t('pos.search')} className="flex-1 bg-transparent outline-none"
          onKeyDown={e => { if (e.key === 'Enter' && shown[0]) { add(shown[0]); setSearch(''); } }} />
      </label>
      <div className="mb-3 flex gap-1.5 overflow-x-auto pb-1 lg:hidden">
        <Chip on={!cat} onClick={() => setCat(null)}>{t('pos.all')}</Chip>
        {cats.map(c => <Chip key={c.id} on={cat === c.id} onClick={() => { setCat(c.id); setSearch(''); }}>{lang === 'hi' && c.nameHi ? c.nameHi : c.nameEn}</Chip>)}
      </div>
      <div className="grid flex-1 auto-rows-min grid-cols-2 gap-2 overflow-y-auto sm:grid-cols-3 xl:grid-cols-4">
        {shown.map(i => (
          <button key={i.id} type="button" onClick={() => add(i)} disabled={!i.available || !open || readOnly}
            className={`relative flex min-h-[76px] flex-col justify-between rounded-xl border bg-surface p-2.5 text-left shadow-card transition ${i.available ? 'border-line hover:border-brand active:scale-[.98]' : 'cursor-not-allowed border-line opacity-45'}`}>
            <span className="flex items-start gap-1.5">
              <span className={`mt-1 grid size-3.5 shrink-0 place-items-center rounded-sm border-2 ${i.veg ? 'border-vac' : 'border-red'}`} aria-label={t(i.veg ? 'pos.veg' : 'pos.nonVeg')}><span className={`size-1.5 rounded-full ${i.veg ? 'bg-vac' : 'bg-red'}`} /></span>
              <span className="text-[15px] font-semibold leading-tight">{itemName(i, lang)}{lang === 'hi' && <small className="block font-normal text-muted">{i.nameEn}</small>}</span>
            </span>
            <span className="num mt-1 text-sm text-muted">{inr(i.pricePaise)}</span>
            {!i.available && <span className="absolute right-2 top-2 rounded bg-red px-1.5 text-[10px] font-bold uppercase text-white">{t('pos.outOfStock')}</span>}
            {pending.some(p => p.itemId === i.id) && <span className="num absolute bottom-2 right-2 grid size-6 place-items-center rounded-full bg-brand text-xs font-bold text-white">{pending.filter(p => p.itemId === i.id).reduce((a, p) => a + p.qty, 0)}</span>}
          </button>
        ))}
        {shown.length === 0 && <p className="col-span-full p-6 text-center text-muted">{t('pos.noItems')}</p>}
      </div>
    </div>
  );

  const deliveryStep = async (status: 'out' | 'delivered') => {
    const rider = status === 'out' ? window.prompt(t('pos.delivery.whoRides'), o.delivery?.rider ?? '') : undefined;
    if (rider === null) return;
    const r = await act('delivery', `/pos/orders/${id}/delivery`, { status, ...(rider !== undefined ? { rider: rider.trim().slice(0, 40) } : {}) }, t(`pos.delivery.toast.${status}`));
    if (r && status === 'delivered' && settled) onClose();
  };
  const orderPanel = (
    <div className="flex min-h-0 flex-1 flex-col">
      {o.delivery && <div className="mb-2 rounded-xl border border-line bg-surface-2 p-2.5 text-sm">
        <p className="leading-snug"><b>{t('pos.delivery.to')}</b> {o.delivery.address}{o.delivery.landmark && <span className="text-muted"> · {t('pos.delivery.near', { place: o.delivery.landmark })}</span>}</p>
        <p className="text-muted">{o.delivery.rider ? t('pos.delivery.riderIs', { name: o.delivery.rider }) : t('pos.delivery.noRider')} · {t(`pos.delivery.pay.${o.delivery.pay}`)}{o.delivery.chargePaise > 0 && <> · {t('pos.delivery.chargeIs', { amount: inr(o.delivery.chargePaise) })}</>}</p>
        {!readOnly && o.delivery.status !== 'delivered' && (billed || settled) && <div className="mt-2">
          {o.delivery.status === 'preparing'
            ? <Button className="!min-h-9 w-full" icon="arrow" busy={busy === 'delivery'} onClick={() => void deliveryStep('out')}>{t('pos.delivery.markOut')}</Button>
            : <Button className="!min-h-9 w-full" kind="primary" icon="check" busy={busy === 'delivery'} onClick={() => void deliveryStep('delivered')}>{t('pos.delivery.markDelivered')}</Button>}
        </div>}
        {o.delivery.status === 'preparing' && open && <p className="mt-1 text-xs text-muted">{t('pos.delivery.billFirst')}</p>}
      </div>}
      <CustomerLine order={o} canEdit={!readOnly && (open || billed)} onEdit={() => setSheet('customer')} />
      <div className="flex-1 overflow-y-auto">
        {pending.length > 0 && <section className="mb-3">
          <h4 className="mb-1.5 flex items-center gap-2 text-xs font-bold uppercase tracking-wide text-brand"><Icon name="plus" size={13} />{t('pos.new')}</h4>
          {pending.map(p => {
            const i = itemsById.get(p.itemId)!;
            return (
              <div key={p.key} className="mb-2 rounded-xl border border-brand/40 bg-brand-soft/40 p-2.5">
                <div className="flex items-center gap-2">
                  <b className="flex-1 leading-tight">{itemName(i, lang)}</b>
                  <Stepper label={itemName(i, lang)} value={p.qty} min={0} max={99} onChange={v => setPending(ps => v ? ps.map(x => (x.key === p.key ? { ...x, qty: v } : x)) : ps.filter(x => x.key !== p.key))} />
                </div>
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {i.notes.map(n => { const on = p.notes.includes(n.en); return (
                    <button key={n.en} type="button" onClick={() => setPending(ps => ps.map(x => (x.key === p.key ? { ...x, notes: on ? x.notes.filter(z => z !== n.en) : [...x.notes, n.en] } : x)))}
                      className={`rounded-full border px-2.5 py-1 text-xs font-semibold ${on ? 'border-red bg-red-soft text-red' : 'border-line bg-surface text-muted'}`}>
                      {lang === 'hi' && n.hi ? n.hi : n.en}{n.pricePaise ? ` +${inr(n.pricePaise)}` : ''}</button>); })}
                  <input value={p.text} onChange={e => setPending(ps => ps.map(x => (x.key === p.key ? { ...x, text: e.target.value.slice(0, 80) } : x)))} maxLength={80} autoComplete="off" placeholder={t('pos.noteForKitchen')} aria-label={t('pos.noteForKitchen')}
                    className="min-h-8 min-w-0 flex-1 rounded-full border border-line bg-surface px-3 text-xs outline-none focus:border-brand" />
                </div>
              </div>
            );
          })}
        </section>}

        {o.kots.map(k => (
          <section key={k.id} className="mb-2">
            <h4 className="mb-1 flex items-center gap-2 text-xs font-semibold text-muted">
              <span>KOT {k.number} · {k.station}</span><span className={`rounded-full px-2 py-0.5 text-[10px] font-bold uppercase ${KOT_TONE[k.status]}`}>{t(`kds.status.${k.status}`)}</span>
            </h4>
            {o.lines.filter(l => l.kotId === k.id).map(l => (
              <div key={l.id} className={`flex items-start gap-2 border-b border-line py-1.5 text-[15px] last:border-0 ${l.cancelled ? 'text-muted line-through' : ''}`}>
                {splitting && !l.cancelled && <input type="checkbox" className="mt-1 size-4 accent-[var(--brand)]" checked={splitting.includes(l.id)} onChange={e => setSplitting(s => (e.target.checked ? [...(s ?? []), l.id] : (s ?? []).filter(x => x !== l.id)))} aria-label={l.name.en} />}
                <span className="num w-6 font-semibold">{l.qty}×</span>
                <span className="flex-1">{itemName(l.name, lang)}{l.notes.length > 0 && <small className="block text-red">{l.notes.map(n => (lang === 'hi' && n.hi ? n.hi : n.en)).join(' · ')}</small>}</span>
                <span className="num">{inr(l.amountPaise)}</span>
                {open && !l.cancelled && !readOnly && !splitting && <button type="button" className="grid size-7 place-items-center rounded text-muted hover:bg-red-soft hover:text-red" aria-label={t('pos.cancelItem')}
                  onClick={() => { const reason = window.prompt(t('pos.whyCancel')); if (reason && reason.trim().length >= 3) void act(l.id, `/pos/lines/${l.id}/cancel`, { reason }, t('pos.cancelled')); }}><Icon name="x" size={14} /></button>}
              </div>
            ))}
          </section>
        ))}
        {unsent.length > 0 && <Note tone="warn">{t('pos.unsent', { count: unsent.length })}</Note>}
        {!pending.length && !sent.length && <p className="p-6 text-center text-sm text-muted">{t('pos.empty')}</p>}
      </div>

      <div className="border-t border-line pt-3">
        {o.totals.grandTotalPaise > 0 && <>
          {o.discountPaise > 0 && <Row l={<span className="text-vac">{t('pos.discount')} · {o.discountReason}</span>} v={<span className="text-vac">− {inr(o.discountPaise)}</span>} />}
          <Row l={t('pos.foodValue')} v={inr(o.totals.taxablePaise - sc.paise)} />
          {sc.outletBp > 0 && (sc.paise > 0 ? (
            <div className="flex items-center gap-2 py-0.5 text-[15px]">
              <span className="flex-1 leading-tight">{t('pos.sc.line', { pct: sc.bp / 100 })}<small className="block text-xs text-muted">{t('pos.sc.optional')}</small></span>
              {(open || billed) && !readOnly && <button type="button" onClick={() => void toggleSc(false)} disabled={busy === 'sc'}
                className="rounded-full border border-line px-2.5 py-0.5 text-xs font-semibold text-muted hover:border-red hover:text-red">{t('pos.sc.remove')}</button>}
              <span className="num">{inr(sc.paise)}</span>
            </div>
          ) : sc.removed && (
            <div className="flex items-center gap-2 py-0.5 text-sm text-muted">
              <span className="flex-1">{t('pos.sc.removedLine')}</span>
              {open && !readOnly && <button type="button" onClick={() => void toggleSc(true)} disabled={busy === 'sc'} className="text-xs font-semibold text-brand hover:underline">{t('pos.sc.addBack')}</button>}
            </div>
          ))}
          {o.totals.cgstPaise > 0 && <Row l={t('pos.gst')} v={inr(o.totals.cgstPaise + o.totals.sgstPaise)} />}
          <Row l={<b>{t('folio.total')}</b>} v={<b className="text-lg">{inr(o.totals.grandTotalPaise)}</b>} />
        </>}
        {pendingTotal > 0 && <p className="num pb-1 text-right text-sm font-semibold text-brand">+ {inr(pendingTotal)} {t('pos.notSent')}</p>}
        {o.payments.length > 0 && <p className="text-sm text-vac">{t('pos.paidBy', { modes: o.payments.map(p => `${p.mode === 'company' ? t('pos.credit.onAccount', { name: p.company }) : p.mode === 'due' ? t('pos.credit.dueOf', { name: o.due?.name ?? '' }) : t(`pay.${p.mode}`)} ${inr(p.amountPaise)}`).join(' + ') })}</p>}
        {o.payments.some(p => p.tenderedPaise != null) && <p className="text-xs text-muted">{o.payments.filter(p => p.tenderedPaise != null).map(p => t('pos.cash.gotChange', { got: inr(p.tenderedPaise!), change: inr(changeDue(p.amountPaise, p.tenderedPaise!)) })).join(' · ')}</p>}
        {o.due && <p className="text-sm text-due">{o.due.paidPaise >= o.due.amountPaise ? t('pos.dues.paidUp') : t('pos.dues.left', { amount: inr(o.due.amountPaise - o.due.paidPaise) })}</p>}
        {o.refunds.map(r => (
          <button key={r.id} type="button" onClick={() => setShowDoc(r.documentId)} className="flex w-full items-center gap-2 py-0.5 text-left text-sm text-red hover:underline">
            <Icon name="undo" size={14} /><span className="flex-1 truncate">{t('pos.refund.done', { number: r.number, mode: t(`pay.${r.mode}`) })}</span><span className="num">− {inr(r.amountPaise)}</span>
          </button>))}
        {!readOnly && (splitting ? (
          <div className="mt-2 grid grid-cols-2 gap-2">
            <Button onClick={() => setSplitting(null)}>{t('common.cancel')}</Button>
            <Button kind="primary" disabled={!splitting.length} busy={busy === 'split'} onClick={async () => { const r = await act('split', `/pos/orders/${id}/split`, { lineIds: splitting }, t('pos.splitDone')); if (r) setSplitting(null); }}>{t('pos.billThese')}</Button>
          </div>
        ) : open ? (
          <div className="mt-2 grid grid-cols-2 gap-2">
            <Button kind="primary" icon="chef" className="col-span-2 !min-h-12 text-base" disabled={!pending.length} busy={busy === 'kot'} onClick={() => void sendKot()}>{t('pos.sendKot')}{count ? ` (${count})` : ''}</Button>
            <Button icon="receipt" disabled={!sent.length && !unsent.length && !pending.length} busy={busy === 'bill'} onClick={() => void thenOpen('bill', 'bill')}>{t('pos.bill')}</Button>
            {o.kind !== 'delivery' && <Button icon="bed" disabled={(!sent.length && !unsent.length && !pending.length) || !setup.inHouse.length} busy={busy === 'room'} onClick={() => void thenOpen('room', 'room')}>{t('pos.toRoom')}</Button>}
          </div>
        ) : billed ? (
          <div className="mt-2 grid grid-cols-2 gap-2">
            <Button icon="print" onClick={() => setSheet('bill')}>{t('pos.printBill')}</Button>
            <Button kind="primary" icon="rupee" className="!min-h-12" onClick={() => setSheet('settle')}>{t('pos.settle')}</Button>
          </div>
        ) : settled && o.documentId ? (
          <div className="mt-2 grid grid-cols-2 gap-2">
            <Button kind="primary" icon="print" onClick={() => setSheet('bill')}>{t('pos.printBill')}</Button>
            <Button icon="undo" disabled={!o.lines.some(l => !l.cancelled && l.qty > l.refundedQty) || o.payments.some(p => p.mode === 'company' || p.mode === 'due')} onClick={() => setSheet('refund')}>{t('pos.refund.btn')}</Button>
          </div>
        ) : null)}
      </div>
    </div>
  );

  return (
    <div className="fixed inset-0 z-40 flex flex-col bg-bg" role="dialog" aria-modal="true" aria-label={o.where}
      onKeyDown={e => { if (e.key === 'Escape' && !sheet && !showDoc) onClose(); if (e.key === '/' && (e.target as HTMLElement).tagName !== 'INPUT') { e.preventDefault(); searchRef.current?.focus(); } }}>
      <header className="flex items-center gap-3 border-b border-line bg-surface px-4 py-2.5">
        <button type="button" onClick={onClose} className="grid size-10 place-items-center rounded-lg hover:bg-surface-2" aria-label={t('common.back')}><Icon name="x" /></button>
        <div className="flex-1"><h2 className="text-lg font-bold leading-tight">{o.where} <span className="text-sm font-medium text-muted">#{o.ref} · {o.outlet}</span></h2>
          <p className="text-xs text-muted">{o.kind === 'dine_in' && open && !readOnly
            ? <button type="button" onClick={() => setSheet('covers')} className="rounded font-semibold text-brand underline decoration-dotted underline-offset-2" title={t('pos.changeGuests')}>{t('pos.guests', { count: o.covers })}</button>
            : o.delivery ? <>{o.guestName} · <span className="num">{o.phone.length === 10 ? `${o.phone.slice(0, 5)} ${o.phone.slice(5)}` : o.phone}</span> · {t(`pos.delivery.status.${o.delivery.status}`)}</> : t('pos.guests', { count: o.covers })} · {o.captain}{o.status !== 'open' && <> · <b className={billed ? 'text-due' : 'text-vac'}>{t(`pos.status.${o.status}`)}</b></>}</p></div>
        {open && !readOnly && <div className="flex gap-1.5 max-sm:hidden">
          {o.kind === 'dine_in' && <Button className="!min-h-9" icon="swap" onClick={() => setSheet('move')}>{t('pos.move')}</Button>}
          {o.kind === 'dine_in' && <Button className="!min-h-9" icon="plus" onClick={() => setSheet('merge')}>{t('pos.merge')}</Button>}
          {sent.length > 0 && <Button className="!min-h-9" icon="minus" onClick={() => setSheet('discount')}>{t('pos.discount')}</Button>}
          {sent.length > 1 && <Button className="!min-h-9" icon="copy" onClick={() => setSplitting([])}>{t('pos.split')}</Button>}
          {!sent.length && <Button className="!min-h-9" icon="trash" onClick={async () => { if (window.confirm(t('pos.cancelOrderConfirm'))) { if (await act('cancel', `/pos/orders/${id}/cancel`, undefined, t('pos.orderCancelled'))) onClose(); } }}>{t('pos.cancelOrder')}</Button>}
        </div>}
      </header>

      <div className="flex min-h-0 flex-1 gap-4 p-3 lg:p-4">
        <nav className="hidden w-44 shrink-0 flex-col gap-1 overflow-y-auto lg:flex" aria-label={t('pos.categories')}>
          <CatButton on={!cat && !search} onClick={() => { setCat(null); setSearch(''); }}>{t('pos.all')}</CatButton>
          {cats.map(c => <CatButton key={c.id} on={cat === c.id && !search} onClick={() => { setCat(c.id); setSearch(''); }}>{lang === 'hi' && c.nameHi ? c.nameHi : c.nameEn}</CatButton>)}
        </nav>
        <div className={`min-h-0 flex-1 flex-col ${tab === 'menu' ? 'flex' : 'hidden'} md:flex`}>{menu}</div>
        <aside className={`min-h-0 w-full flex-col rounded-2xl border border-line bg-surface p-3 shadow-card md:flex md:w-[360px] md:shrink-0 ${tab === 'order' ? 'flex' : 'hidden'}`}>{orderPanel}</aside>
      </div>
      <div className="grid grid-cols-2 border-t border-line bg-surface md:hidden">
        <button type="button" onClick={() => setTab('menu')} className={`min-h-12 font-semibold ${tab === 'menu' ? 'text-brand' : 'text-muted'}`}>{t('pos.menu')}</button>
        <button type="button" onClick={() => setTab('order')} className={`min-h-12 font-semibold ${tab === 'order' ? 'text-brand' : 'text-muted'}`}>{t('pos.order')}{count ? ` · ${count} ${t('pos.new')}` : ''}</button>
      </div>

      {sheet === 'bill' && (o.documentId ? <InvoiceView id={o.documentId} orderId={o.id} initialFormat="r80" onClose={() => setSheet(null)} />
        : <BillSheet onClose={() => setSheet(null)} onBill={async customer => { const r = await act('bill', `/pos/orders/${id}/bill`, { customer }, t('pos.billed')); if (r) setSheet(null); }} busy={busy === 'bill'} />)}
      {sheet === 'settle' && <SettleSheet order={o} setup={live.data} rooms={hasModule(me.property.plan, 'rooms')} onClose={() => setSheet(null)} busy={busy === 'settle'}
        onSettle={async body => {
          const r = await act('settle', `/pos/orders/${id}/settle`, body);
          if (!r) return;
          const change = (r.changePaise as number | undefined) ?? 0;
          toast(change > 0 ? t('pos.cash.settledChange', { amount: inr(change) }) : t('pos.settled'));
          setSheet(null);
          if (!(o.delivery && o.delivery.status !== 'delivered')) onClose();
        }} />}
      {sheet === 'customer' && <CustomerSheet order={o} busy={busy === 'customer'} onClose={() => setSheet(null)}
        onSave={async body => { if (await act('customer', `/pos/orders/${id}/customer`, body, t('pos.customer.saved'))) setSheet(null); }} />}
      {sheet === 'room' && <PickSheet title={t('pos.toRoom')} options={setup.inHouse.map(s => ({ id: s.id, label: s.room, sub: s.guest }))} initial={o.stayId} onClose={() => setSheet(null)}
        onPick={async stayId => { const r = await act('room', `/pos/orders/${id}/post-to-room`, { stayId }); if (r) { toast(t('pos.postedToRoom', { room: r.room })); setSheet(null); onClose(); } }} />}
      {sheet === 'discount' && <DiscountSheet food={o.lines.filter(l => !l.cancelled).reduce((a, l) => a + l.amountPaise, 0)} current={o.discountPaise} onClose={() => setSheet(null)}
        onSave={async (amountPaise, reason) => { if (await act('discount', `/pos/orders/${id}/discount`, { amountPaise, reason }, t('pos.discountSaved'))) setSheet(null); }} />}
      {sheet === 'refund' && <RefundSheet order={o} busy={busy === 'refund'} onClose={() => setSheet(null)} onRefund={async body => {
        const r = await act('refund', `/pos/orders/${id}/refund`, body);
        if (r) { toast(t('pos.refund.toast', { amount: inr(r.amountPaise as number), number: r.number as string })); setSheet(null); setShowDoc(r.documentId as string); }
      }} />}
      {showDoc && <InvoiceView id={showDoc} orderId={o.id} initialFormat="r80" onClose={() => setShowDoc(null)} />}
      {sheet === 'covers' && <CoversSheet current={o.covers} busy={busy === 'covers'} onClose={() => setSheet(null)}
        onSave={async covers => { if (await act('covers', `/pos/orders/${id}/covers`, { covers })) setSheet(null); }} />}
      {sheet === 'move' && <MoveSheet setup={setup} order={o} onClose={() => setSheet(null)} onDone={() => { setSheet(null); refresh(); }} />}
      {sheet === 'merge' && <MergeSheet order={o} onClose={() => setSheet(null)} onDone={() => { setSheet(null); refresh(); }} />}
    </div>
  );
}

const CatButton = ({ on, onClick, children }: { on: boolean; onClick: () => void; children: React.ReactNode }) =>
  <button type="button" onClick={onClick} className={`min-h-11 rounded-lg px-3 text-left text-[15px] font-semibold ${on ? 'bg-brand text-white' : 'hover:bg-surface-2'}`}>{children}</button>;
const Row = ({ l, v }: { l: React.ReactNode; v: React.ReactNode }) => <div className="flex justify-between py-0.5 text-[15px]"><span>{l}</span><span className="num">{v}</span></div>;

/**
 * Refund of a paid bill (D-66): pick how many of each item go back, how the money is returned, and why. A manager
 * approves with their PIN on this screen; a credit note records it.
 */
function RefundSheet({ order, busy, onClose, onRefund }: { order: Order; busy: boolean; onClose: () => void;
  onRefund: (b: { items: { lineId: string; qty: number }[]; mode: string; reason: string }) => void }) {
  const { t, i18n } = useTranslation();
  const lines = order.lines.filter(l => !l.cancelled && l.qty > l.refundedQty);
  const [qty, setQty] = useState<Record<string, number>>({}), [mode, setMode] = useState(order.payments[0]?.mode ?? 'cash'), [reason, setReason] = useState('');
  const picked = lines.filter(l => (qty[l.id] ?? 0) > 0);
  const value = picked.reduce((a, l) => a + (l.amountPaise / l.qty) * qty[l.id]!, 0);
  const all = () => setQty(Object.fromEntries(lines.map(l => [l.id, l.qty - l.refundedQty])));
  const f = useForm(), reasonOk = checkText(reason, 200, 3);
  return (
    <Modal title={t('pos.refund.title')} sub={t('pos.refund.sub')} onClose={onClose} wide
      footer={<><Button onClick={onClose}>{t('common.cancel')}</Button>
        <Button kind="primary" icon="undo" busy={busy} disabled={!picked.length}
          onClick={() => f.submit(() => onRefund({ items: picked.map(l => ({ lineId: l.id, qty: Math.min(qty[l.id]!, l.qty - l.refundedQty) })), mode, reason: reason.trim() }))}>{t('pos.refund.go')}</Button></>}>
      <div className="mb-2 flex items-center justify-between"><span className="text-sm font-semibold">{t('pos.refund.items')}</span><Button className="!min-h-9" onClick={all}>{t('pos.refund.all')}</Button></div>
      <ul className="mb-4 divide-y divide-line rounded-xl border border-line">
        {lines.map(l => (
          <li key={l.id} className="flex items-center gap-3 px-3 py-2">
            <span className="min-w-0 flex-1"><b className="block truncate">{itemName(l.name, i18n.language)}</b>
              <small className="text-muted">{l.qty} × {inr(l.amountPaise / l.qty)}{l.refundedQty ? ` · ${t('pos.refund.already', { count: l.refundedQty })}` : ''}</small></span>
            <Stepper label={itemName(l.name, i18n.language)} value={qty[l.id] ?? 0} min={0} max={l.qty - l.refundedQty} onChange={v => setQty(q => ({ ...q, [l.id]: v }))} />
          </li>))}
      </ul>
      <div className="flex flex-col gap-3">
        <div className="flex flex-col gap-1.5"><span className="text-sm font-semibold">{t('pos.refund.how')}</span>
          <Seg label={t('pos.refund.how')} value={mode} onChange={setMode} options={['cash', 'upi', 'card'].map(v => ({ v, label: t(`pay.${v}`) }))} /></div>
        <FormField form={f} name="reason" label={t('folio.reason')} check={reasonOk}>{p => <TextInput {...p} value={reason} onValue={setReason} max={200} autoComplete="off" placeholder={t('pos.refund.why')} />}</FormField>
        {picked.length > 0 && <Note>{t('pos.refund.value', { amount: inr(value) })}</Note>}
      </div>
    </Modal>
  );
}

/** How many guests at the table: the table opened with 2, the captain corrects it here (per-cover sales). */
function CoversSheet({ current, busy, onClose, onSave }: { current: number; busy: boolean; onClose: () => void; onSave: (covers: number) => void }) {
  const { t } = useTranslation();
  const [n, setN] = useState(current);
  return (
    <Modal title={t('pos.changeGuests')} onClose={onClose}
      footer={<><Button onClick={onClose}>{t('common.cancel')}</Button><Button kind="primary" busy={busy} disabled={n === current} onClick={() => onSave(n)}>{t('common.save')}</Button></>}>
      <div className="flex items-center gap-4"><span className="font-semibold">{t('pos.covers')}</span><Stepper label={t('pos.covers')} value={n} min={1} max={60} onChange={setN} /></div>
    </Modal>
  );
}

function DiscountSheet({ food, current, onClose, onSave }: { food: number; current: number; onClose: () => void; onSave: (amountPaise: number, reason: string) => void }) {
  const { t } = useTranslation();
  const [pct, setPct] = useState(current ? String(Math.round((current / food) * 100)) : ''), [reason, setReason] = useState('');
  const f = useForm(), pctOk = checkPercent(pct, 0, 100);
  const amount = pctOk.ok ? Math.round((food * pctOk.value) / 10_000 / 100) * 100 : 0;
  const reasonOk = checkText(reason, 200, 3), amountOk = pctOk.ok && amount < 100 ? { ok: false as const, code: 'money_min' as const, params: { min: 1 } } : pctOk;
  return (
    <Modal title={t('pos.discount')} sub={t('pos.discountSub', { amount: inr(food) })} onClose={onClose}
      footer={<><Button onClick={onClose}>{t('common.cancel')}</Button>{current > 0 && <Button onClick={() => onSave(0, '')}>{t('pos.removeDiscount')}</Button>}
        <Button kind="primary" onClick={() => f.submit(() => onSave(amount, reason.trim()))}>{amount ? t('folio.giveDiscount', { amount: inr(amount) }) : t('pos.discount')}</Button></>}>
      <div className="mb-3 flex flex-wrap gap-2">{[5, 10, 15, 20].map(p => <Chip key={p} on={pct === String(p)} onClick={() => setPct(String(p))}>{p}%</Chip>)}</div>
      <div className="grid gap-3 sm:grid-cols-[120px_1fr]">
        <FormField form={f} name="amountPaise" label="%" check={amountOk}>{p => <TextInput {...p} value={pct} onValue={v => setPct(typePct(v))} max={6} inputMode="decimal" autoComplete="off" className="num" />}</FormField>
        <FormField form={f} name="reason" label={t('folio.reason')} check={reasonOk}>{p => <TextInput {...p} value={reason} onValue={setReason} max={200} autoComplete="off" placeholder={t('pos.discountHint')} autoFocus />}</FormField>
      </div>
    </Modal>
  );
}

/** A percentage as typed: digits and one point, at most 2 decimals and 3 digits before it. */
const typePct = (raw: string) => { const [w = '', ...d] = raw.replace(/[^\d.]/g, '').split('.'); return d.length ? `${w.slice(0, 3)}.${d.join('').slice(0, 2)}` : w.slice(0, 3); };

function BillSheet({ onClose, onBill, busy }: { onClose: () => void; onBill: (c: { name: string; gstin: string }) => void; busy: boolean }) {
  const { t } = useTranslation();
  const [name, setName] = useState(''), [gstin, setGstin] = useState('');
  const f = useForm(), nameOk = checkText(name, 60), gstinOk = optional(checkGstin)(gstin);
  return (
    <Modal title={t('pos.bill')} sub={t('pos.billSub')} onClose={onClose} footer={<><Button onClick={onClose}>{t('common.cancel')}</Button><Button kind="primary" icon="receipt" busy={busy} onClick={() => f.submit(() => onBill({ name: name.trim(), gstin }))}>{t('pos.makeBill')}</Button></>}>
      <div className="grid gap-3 sm:grid-cols-2">
        <FormField form={f} name="customer.name" label={t('pos.customerName')} check={nameOk}>{p => <TextInput {...p} value={name} onValue={setName} max={60} autoComplete="off" />}</FormField>
        <FormField form={f} name="customer.gstin" label="GSTIN" hint={t('pos.gstinHint')} check={gstinOk}>{p => <CodeInput {...p} value={gstin} onValue={setGstin} length={15} />}</FormField>
      </div>
    </Modal>
  );
}

type SettleMode = 'cash' | 'upi' | 'card' | 'credit' | 'split';
type SettleBody = { payments: { mode: string; amountPaise: number; tenderedPaise?: number }[]; companyId?: string; due?: { name: string; phone: string } };

/**
 * Settle (design: the demo's settle screen). Cash: type what the customer handed over (or tap a quick amount) and the
 * change shows. UPI: the hotel's QR with the amount filled in. Card. Credit (S15): on a company's account or on the
 * customer's name and mobile, a manager approves with their PIN. Split: two or more ways, with the QR for the UPI part.
 */
function SettleSheet({ order, setup, rooms, onClose, onSettle, busy }: { order: Order; setup: PosSetup; rooms: boolean; onClose: () => void; onSettle: (b: SettleBody) => void; busy: boolean }) {
  const { t } = useTranslation();
  const bill = order.totals.grandTotalPaise;
  const [mode, setMode] = useState<SettleMode>(order.delivery?.pay === 'upi' ? 'upi' : 'cash');
  // D-121: loyalty points pay part of the bill; `total` below is what is left to collect.
  const member = useMember(order.phone), m = member.data;
  const [pts, setPts] = useState('');
  const ptsMax = m?.canRedeem ? Math.min(m.balance, Math.floor(bill / m.settings.pointPaise)) : 0;
  const ptsN = Math.min(ptsMax, Math.max(0, Math.floor(Number(pts) || 0))), ptsPaise = m ? ptsN * m.settings.pointPaise : 0;
  const total = bill - ptsPaise;
  const withPts = (b: SettleBody): SettleBody => (ptsPaise > 0 ? { ...b, payments: [{ mode: 'points', amountPaise: ptsPaise }, ...b.payments.filter(p => p.amountPaise > 0)] } : b);
  const [tendered, setTendered] = useState(''), [amt, setAmt] = useState<Record<string, string>>({ cash: '', upi: '', card: '' });
  const [creditTo, setCreditTo] = useState<'company' | 'due'>('due'), [companyId, setCompanyId] = useState('');
  const [due, setDue] = useState({ name: order.guestName, phone: order.phone });
  const companies = useQuery({ queryKey: ['pos-companies'], enabled: mode === 'credit', queryFn: () => api<{ companies: { id: string; name: string; creditLimitPaise: number; owedPaise: number }[] }>('/pos/companies') });
  const f = useForm(), rule = optional(s => checkRupees(s, { allowZero: true }));
  const tend = optional(s => checkRupees(s, { min: total }))(tendered);
  const paise = (s: string) => { const c = rule(s); return c.ok && c.value ? c.value : 0; };
  const sum = Object.values(amt).reduce((a, v) => a + paise(v), 0);
  const upiPart = mode === 'upi' ? total : mode === 'split' ? paise(amt.upi ?? '') : 0;
  const dueOk = { name: checkPersonName(due.name, 60), phone: checkMobile(due.phone) };
  const qr = (amount: number) => <UpiBox rack={{ upiVpa: setup.upi.vpa, payee: setup.upi.payee }} amount={amount} note={`${order.where} #${order.ref}`} missing={t(rooms ? 'pos.upi.missingRooms' : 'pos.upi.missing')} />;
  const ready = total === 0 ? ptsPaise > 0 : mode === 'split' ? sum === total : mode === 'credit' ? (creditTo === 'company' ? !!companyId : true) : true;
  const go = () => {
    if (total === 0) onSettle(withPts({ payments: [] }));
    else if (mode === 'cash') onSettle(withPts({ payments: [{ mode: 'cash', amountPaise: total, ...(tend.ok && tend.value ? { tenderedPaise: tend.value } : {}) }] }));
    else if (mode === 'upi' || mode === 'card') onSettle(withPts({ payments: [{ mode, amountPaise: total }] }));
    else if (mode === 'credit') onSettle(withPts(creditTo === 'company' ? { payments: [{ mode: 'company', amountPaise: total }], companyId }
      : { payments: [{ mode: 'due', amountPaise: total }], due: { name: due.name.trim(), phone: due.phone } }));
    else onSettle(withPts({ payments: Object.entries(amt).filter(([, v]) => paise(v) > 0).map(([k, v]) => ({ mode: k, amountPaise: paise(v) })) }));
  };
  const MODES: { v: SettleMode; sub: string }[] = [{ v: 'cash', sub: t('pos.settleModes.cashSub') }, { v: 'upi', sub: t('pos.settleModes.upiSub') }, { v: 'card', sub: t('pos.settleModes.cardSub') },
    { v: 'credit', sub: t('pos.settleModes.creditSub') }, { v: 'split', sub: t('pos.settleModes.splitSub') }];
  return (
    <Modal title={`${t('pos.settle')} · ${order.where}`} sub={<span className="num text-lg font-bold text-ink">{inr(bill)}{ptsPaise > 0 && <span className="ml-2 text-sm font-semibold text-muted">{t('loyalty.leftToPay', { amount: inr(total) })}</span>}</span>} onClose={onClose} wide
      footer={<><Button onClick={onClose}>{t('common.cancel')}</Button><Button kind="primary" icon="check" busy={busy} disabled={!ready} onClick={() => f.submit(go)}>{t('pos.settleNow')}</Button></>}>
      {ptsMax > 0 && m && <div className="mb-4 flex flex-wrap items-end gap-3 rounded-xl border border-brand/30 bg-brand-soft/50 p-3">
        <label className="flex flex-col gap-1 text-sm font-semibold">{t('loyalty.usePoints', { count: m.balance, amount: inr(m.valuePaise) })}
          <input type="number" inputMode="numeric" min={0} max={ptsMax} step={1} value={pts} onChange={e => setPts(e.target.value)} placeholder="0" aria-label={t('loyalty.pointsToUse')}
            className="num min-h-11 w-36 rounded-lg border border-line bg-surface px-3 text-lg" /></label>
        <button type="button" className="min-h-11 rounded-lg border border-line bg-surface px-3 text-sm font-semibold text-brand hover:border-brand" onClick={() => setPts(String(ptsMax))}>{t('loyalty.useMax', { count: ptsMax })}</button>
        {ptsPaise > 0 && <p className="pb-2 text-sm"><b>{inr(ptsPaise)}</b> {t('loyalty.byPoints')}</p>}
      </div>}
      {total > 0 && <div className="mb-4 grid grid-cols-2 gap-2 sm:grid-cols-5" role="radiogroup" aria-label={t('pay.mode')}>
        {MODES.map(m => (
          <button key={m.v} type="button" role="radio" aria-checked={mode === m.v} onClick={() => setMode(m.v)}
            className={`flex flex-col rounded-xl border-2 p-2.5 text-left ${mode === m.v ? 'border-brand bg-brand-soft' : 'border-line hover:border-brand/50'}`}>
            <b>{t(`pos.settleModes.${m.v}`)}</b><small className="text-xs text-muted">{m.sub}</small></button>))}
      </div>}

      {total > 0 && mode === 'cash' && <div className="flex flex-col gap-3">
        <div className="flex flex-wrap items-end gap-3">
          <div className="w-48"><FormField form={f} name="payments" label={t('pos.cash.received')} check={tend}>{p => <MoneyInput {...p} value={tendered} onValue={setTendered} placeholder={String(total / 100)} className="text-lg" autoFocus />}</FormField></div>
          <div className="flex flex-wrap gap-1.5 pb-1">{quickTenders(total).map((v, i) => <Chip key={v} on={tend.ok && tend.value === v} onClick={() => setTendered(String(v / 100))}>{i === 0 ? t('pos.cash.exact') : inr(v)}</Chip>)}</div>
        </div>
        {tend.ok && tend.value ? <Note tone={changeDue(total, tend.value) > 0 ? 'warn' : undefined}><b>{t('pos.cash.change', { amount: inr(changeDue(total, tend.value)) })}</b></Note>
          : <p className="text-sm text-muted">{t('pos.cash.hint')}</p>}
      </div>}
      {total > 0 && mode === 'upi' && qr(total)}
      {total > 0 && mode === 'card' && <p className="text-sm text-muted">{t('pos.settleModes.cardHint')}</p>}
      {total > 0 && mode === 'credit' && <div className="flex flex-col gap-3">
        <Seg label={t('pos.credit.to')} value={creditTo} onChange={setCreditTo} options={[{ v: 'due', label: t('pos.credit.customer') }, { v: 'company', label: t('pos.credit.company') }]} />
        {creditTo === 'company' ? (companies.data && !companies.data.companies.length ? <Note>{t('pos.credit.noCompanies')}</Note> : (
          <div className="grid gap-2 sm:grid-cols-2">{companies.data?.companies.map(c => (
            <button key={c.id} type="button" onClick={() => setCompanyId(c.id)} className={`rounded-xl border-2 p-2.5 text-left ${companyId === c.id ? 'border-brand bg-brand-soft' : 'border-line hover:border-brand/50'}`}>
              <b className="block truncate">{c.name}</b><small className="text-muted">{t('pos.credit.owes', { amount: inr(c.owedPaise) })}{c.creditLimitPaise > 0 && ` · ${t('pos.credit.limit', { amount: inr(c.creditLimitPaise) })}`}</small></button>))}</div>))
          : <div className="grid gap-3 sm:grid-cols-2">
            <FormField form={f} name="due.name" label={t('pos.customer.name')} check={dueOk.name}>{p => <TextInput {...p} value={due.name} onValue={x => setDue(d => ({ ...d, name: x }))} max={60} autoComplete="off" />}</FormField>
            <FormField form={f} name="due.phone" label={t('pos.customer.mobile')} check={dueOk.phone}>{p => <PhoneInput {...p} value={due.phone} onValue={x => setDue(d => ({ ...d, phone: x }))} />}</FormField>
          </div>}
        <Note>{t('pos.credit.pin')}</Note>
      </div>}
      {total > 0 && mode === 'split' && <div className="flex flex-col gap-3">
        {(['cash', 'upi', 'card'] as const).map(m => (
          <div key={m} className="flex items-end gap-2">
            <div className="flex-1"><FormField form={f} name={`payments.${m}`} label={t(`pay.${m}`)} check={rule(amt[m] ?? '')}>{p => <MoneyInput {...p} value={amt[m] ?? ''} onValue={v => setAmt(a => ({ ...a, [m]: v }))} className="text-lg" />}</FormField></div>
            <Button className="!min-h-11" onClick={() => setAmt(a => ({ ...a, [m]: String(Math.max(0, total - Object.entries(a).filter(([k]) => k !== m).reduce((x, [, v]) => x + paise(v), 0)) / 100) }))}>{t('pos.rest')}</Button>
          </div>
        ))}
        <p className={`text-sm font-semibold ${sum === total ? 'text-vac' : 'text-due'}`}>{sum === total ? t('pos.matches') : t('pos.diff', { amount: inr(Math.abs(total - sum)), dir: t(sum < total ? 'pos.short' : 'pos.over') })}</p>
        {upiPart > 0 && qr(upiPart)}
      </div>}
    </Modal>
  );
}

/** S15: the customer on the order: their mobile shows their past visits here (this hotel only). */
function useHistory(phone: string, exclude: string) {
  const ok = checkMobile(phone);
  return useQuery({ queryKey: ['pos-customer', ok.ok ? ok.value : '', exclude], enabled: ok.ok, staleTime: 60_000,
    queryFn: () => api<CustomerHistory>(`/pos/customers?phone=${ok.ok ? ok.value : ''}&exclude=${exclude}`) });
}
function HistoryCard({ h }: { h: CustomerHistory }) {
  const { t, i18n } = useTranslation();
  if (!h.visits) return <p className="text-sm text-muted">{t('pos.customer.firstVisit')}</p>;
  return (
    <div className="text-sm">
      <p><b>{h.name || h.phone}</b> · {t('pos.customer.visits', { count: h.visits })}{h.lastVisit && ` · ${t('pos.customer.last', { date: fmtDay(h.lastVisit, i18n.language) })}`} · {t('pos.customer.spent', { amount: inr(h.spentPaise) })}</p>
      {h.top.length > 0 && <p className="text-muted">{t('pos.customer.usual', { items: h.top.map(x => itemName(x.name, i18n.language)).join(', ') })}</p>}
      {h.duePaise > 0 && <p className="font-semibold text-due">{t('pos.customer.owes', { amount: inr(h.duePaise) })}</p>}
    </div>
  );
}
function CustomerLine({ order, canEdit, onEdit }: { order: Order; canEdit: boolean; onEdit: () => void }) {
  const { t } = useTranslation();
  const h = useHistory(order.phone, order.id);
  if (!order.phone) return canEdit ? <button type="button" onClick={onEdit} className="mb-2 flex min-h-10 items-center gap-2 rounded-xl border border-dashed border-line px-3 text-left text-sm font-semibold text-brand hover:border-brand">
    <Icon name="phone" size={15} />{t('pos.customer.add')}</button> : null;
  return (
    <div className="mb-2 flex items-start gap-2 rounded-xl border border-line p-2.5">
      <Icon name="user" size={16} className="mt-0.5 text-muted" />
      <div className="min-w-0 flex-1">{h.data ? <HistoryCard h={{ ...h.data, name: order.guestName || h.data.name }} /> : <p className="num text-sm">{order.phone}</p>}
        <MemberPoints phone={order.phone} name={order.guestName || h.data?.name} source="pos" canAsk={canEdit} /></div>
      {canEdit && <button type="button" onClick={onEdit} className="text-xs font-semibold text-brand hover:underline">{t('pos.customer.change')}</button>}
    </div>
  );
}
function CustomerSheet({ order, busy, onClose, onSave }: { order: Order; busy: boolean; onClose: () => void; onSave: (b: { name: string; phone: string }) => void }) {
  const { t } = useTranslation();
  const [phone, setPhone] = useState(order.phone), [name, setName] = useState(order.guestName);
  const f = useForm(), phoneOk = order.kind === 'delivery' ? checkMobile(phone) : optional(checkMobile)(phone), nameOk = checkText(name, 60);
  const h = useHistory(phone, order.id);
  return (
    <Modal title={t('pos.customer.title')} sub={t('pos.customer.sub')} onClose={onClose}
      footer={<><Button onClick={onClose}>{t('common.cancel')}</Button><Button kind="primary" busy={busy} onClick={() => f.submit(() => onSave({ name: name.trim(), phone }))}>{t('common.save')}</Button></>}>
      <div className="grid gap-3 sm:grid-cols-2">
        <FormField form={f} name="phone" label={order.kind === 'delivery' ? t('pos.customer.mobile') : t('pos.customer.mobileOpt')} check={phoneOk}>{p => <PhoneInput {...p} value={phone} onValue={setPhone} autoFocus />}</FormField>
        <FormField form={f} name="name" label={t('pos.customer.nameOpt')} check={nameOk}>{p => <TextInput {...p} value={name} onValue={setName} max={60} autoComplete="off" placeholder={h.data?.name || undefined} />}</FormField>
      </div>
      {h.data && <div className="mt-3 rounded-xl bg-surface-2 p-3"><HistoryCard h={h.data} />
        {!name && h.data.name && <button type="button" className="mt-1 text-xs font-semibold text-brand hover:underline" onClick={() => setName(h.data!.name)}>{t('pos.customer.useName', { name: h.data.name })}</button>}</div>}
    </Modal>
  );
}

function PickSheet({ title, options, initial, onClose, onPick }: { title: string; options: { id: string; label: string; sub: string }[]; initial: string | null; onClose: () => void; onPick: (id: string) => void }) {
  const { t } = useTranslation();
  const [v, setV] = useState(initial ?? '');
  return (
    <Modal title={title} onClose={onClose} footer={<><Button onClick={onClose}>{t('common.cancel')}</Button><Button kind="primary" disabled={!v} onClick={() => onPick(v)}>{t('pos.confirm')}</Button></>}>
      <div className="grid grid-cols-3 gap-2 sm:grid-cols-4">{options.map(x => (
        <button key={x.id} type="button" onClick={() => setV(x.id)} className={`rounded-xl border-2 p-2.5 text-left ${v === x.id ? 'border-brand bg-brand-soft' : 'border-line'}`}>
          <b className="num block text-lg">{x.label}</b><small className="block truncate text-muted">{x.sub}</small></button>))}</div>
      <p className="mt-3 text-sm text-muted">{t('pos.toRoomHint')}</p>
    </Modal>
  );
}

function MoveSheet({ setup, order, onClose, onDone }: { setup: PosSetup; order: Order; onClose: () => void; onDone: () => void }) {
  const { t } = useTranslation();
  const floor = useQuery({ queryKey: ['pos-floor', order.outletId], queryFn: () => api<{ orders: { tableId: string | null; status: string }[] }>(`/pos/floor?outletId=${order.outletId}`) });
  const busyTables = new Set((floor.data?.orders ?? []).filter(o => o.status === 'open').map(o => o.tableId));
  const free = setup.tables.filter(x => x.outletId === order.outletId && !busyTables.has(x.id));
  const toast = useToast();
  return (
    <Modal title={t('pos.moveTo')} onClose={onClose} footer={<Button onClick={onClose}>{t('common.cancel')}</Button>}>
      <div className="grid grid-cols-4 gap-2 sm:grid-cols-6">{free.map(x => (
        <button key={x.id} type="button" className="num aspect-square rounded-xl border-2 border-line text-xl font-extrabold hover:border-brand"
          onClick={async () => { try { await api(`/pos/orders/${order.id}/move`, { method: 'POST', body: { tableId: x.id } }); toast(t('pos.moved', { name: x.name })); onDone(); } catch (e) { toast(errText(e), 'error'); } }}>{x.name}</button>))}</div>
    </Modal>
  );
}

function MergeSheet({ order, onClose, onDone }: { order: Order; onClose: () => void; onDone: () => void }) {
  const { t } = useTranslation();
  const floor = useQuery({ queryKey: ['pos-floor', order.outletId], queryFn: () => api<{ orders: { id: string; where: string; status: string; amountPaise: number }[] }>(`/pos/floor?outletId=${order.outletId}`) });
  const others = (floor.data?.orders ?? []).filter(o => o.id !== order.id && o.status === 'open');
  const toast = useToast();
  return (
    <Modal title={t('pos.mergeInto', { where: order.where })} onClose={onClose} footer={<Button onClick={onClose}>{t('common.cancel')}</Button>}>
      {others.length === 0 ? <p className="text-muted">{t('pos.nothingToMerge')}</p> : <div className="grid grid-cols-3 gap-2 sm:grid-cols-4">{others.map(x => (
        <button key={x.id} type="button" className="rounded-xl border-2 border-line p-2.5 text-left hover:border-brand"
          onClick={async () => { try { await api(`/pos/orders/${order.id}/merge`, { method: 'POST', body: { fromOrderId: x.id } }); toast(t('pos.merged', { where: x.where })); onDone(); } catch (e) { toast(errText(e), 'error'); } }}>
          <b className="block">{x.where}</b><small className="num text-muted">{inr(x.amountPaise)}</small></button>))}</div>}
    </Modal>
  );
}
