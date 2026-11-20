/**
 * Group booking with a master folio (S16), in the booking drawer: make a booking of several rooms a group (a name and
 * who pays), say per room what goes to the group bill (nothing, the room nights, or everything), see the group bill
 * and its balance, take money towards it, and settle it with its own invoice once every room has checked out.
 */
import { checkGstin, PAY_MODES, ROUTES, type PayMode, type Route } from '@pahuna/domain';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api } from '../api';
import { fmtDay, inr, inr2 } from '../format';
import { Icon } from '../ui/Icon';
import { Button, errText, Input, Note, Seg, useToast } from '../ui/kit';
import type { Booking } from './types';

export function GroupPanel({ b, readOnly, onChanged, onInvoice }: { b: Booking; readOnly: boolean; onChanged: () => void; onInvoice?: (documentId: string) => void }) {
  const { t, i18n } = useTranslation();
  const lang = i18n.language;
  const toast = useToast();
  const g = b.group;
  const rooms = b.stays.filter(s => s.status !== 'cancelled' && s.status !== 'no_show');
  const [editing, setEditing] = useState(false);
  const companies = useQuery({ queryKey: ['companies'], enabled: editing, queryFn: () => api<{ companies: { id: string; name: string; active: boolean }[] }>('/companies').catch(() => ({ companies: [] })) });
  const [name, setName] = useState(g?.name ?? ''), [payer, setPayer] = useState(g?.payer.companyId ?? 'other');
  const [pname, setPname] = useState(g && !g.payer.companyId ? g.payer.name ?? '' : rooms[0]?.guest.name ?? ''), [gstin, setGstin] = useState(g?.payer.gstin ?? ''), [addr, setAddr] = useState(g?.payer.address ?? '');
  const [routes, setRoutes] = useState<Record<string, Route>>(Object.fromEntries(rooms.map(s => [s.id, (g?.rooms.find(r => r.stayId === s.id)?.route ?? 'room') as Route])));
  const [amount, setAmount] = useState(''), [mode, setMode] = useState<PayMode>('upi'), [onAccount, setOnAccount] = useState(false), [busy, setBusy] = useState(false), [err, setErr] = useState('');

  const post = async (url: string, body: unknown, msg: string) => {
    setBusy(true); setErr('');
    try { const r = await api<{ documentId?: string | null }>(url, { method: 'POST', body }); toast(msg); onChanged(); return r; }
    catch (e) { setErr(errText(e)); return null; } finally { setBusy(false); }
  };
  if (!g && (rooms.length < 2 || readOnly)) return null;

  if (!g || editing) {
    if (!editing) return <Button icon="users" className="self-start" onClick={() => setEditing(true)}>{t('group.make')}</Button>;
    const gOk = !gstin.trim() || checkGstin(gstin).ok, ok = name.trim().length >= 2 && (payer !== 'other' || (pname.trim().length >= 2 && gOk));
    const save = async () => {
      const body = { name: name.trim(), payer: payer === 'other' ? { companyId: null, billTo: { name: pname.trim(), ...(gstin.trim() ? { gstin: gstin.trim() } : {}), address: addr.trim() } } : { companyId: payer, billTo: null },
        routes: rooms.map(s => ({ stayId: s.id, route: routes[s.id] ?? 'room' })) };
      if (await post(`/bookings/${b.id}/group`, body, t('group.saved', { name: name.trim() }))) setEditing(false);
    };
    return (
      <section className="flex flex-col gap-3 rounded-xl border border-brand/40 bg-brand-soft/40 p-4">
        <h3 className="font-bold">{t('group.title')}</h3>
        <Input aria-label={t('group.name')} placeholder={t('group.nameHint')} value={name} maxLength={80} onChange={e => setName(e.target.value)} autoFocus />
        <label className="flex flex-col gap-1 text-sm font-semibold">{t('group.payer')}
          <select value={payer} onChange={e => setPayer(e.target.value)} className="min-h-10 rounded-lg border border-line bg-surface px-2 font-normal">
            <option value="other">{t('group.payerPerson')}</option>
            {(companies.data?.companies ?? []).filter(c => c.active).map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select></label>
        {payer === 'other' && <div className="grid gap-2 sm:grid-cols-3">
          <Input aria-label={t('checkout.companyName')} placeholder={t('checkout.companyName')} value={pname} maxLength={100} onChange={e => setPname(e.target.value)} />
          <Input aria-label="GSTIN" placeholder={t('split.gstinOptional')} value={gstin} maxLength={15} invalid={!gOk} onChange={e => setGstin(e.target.value.toUpperCase())} />
          <Input aria-label={t('checkout.address')} placeholder={t('checkout.address')} value={addr} maxLength={200} onChange={e => setAddr(e.target.value)} />
        </div>}
        <div className="flex flex-col gap-2"><span className="text-sm font-semibold">{t('group.routesTitle')}</span>
          {rooms.map(s => <div key={s.id} className="flex flex-wrap items-center gap-3">
            <span className="min-w-24 num">{s.roomNumber ?? t('booking.anyRoom')}</span>
            <Seg label={t('group.routesTitle')} value={routes[s.id] ?? 'room'} onChange={v => setRoutes(x => ({ ...x, [s.id]: v }))} options={ROUTES.map(v => ({ v, label: t(`group.route.${v}`) }))} />
          </div>)}</div>
        {err && <Note tone="danger">{err}</Note>}
        <div className="flex justify-end gap-2"><Button onClick={() => setEditing(false)}>{t('common.cancel')}</Button>
          <Button kind="primary" busy={busy} disabled={!ok} onClick={() => void save()}>{t('rooms.save')}</Button></div>
      </section>);
  }

  const open = g.status === 'open', roomsOut = g.rooms.every(r => !['hold', 'confirmed', 'in_house'].includes(r.status));
  const amt = Math.round(Number(amount) * 100) || 0;
  return (
    <section className="flex flex-col gap-3 rounded-xl border border-line p-4">
      <div className="flex flex-wrap items-center gap-2">
        <Icon name="users" size={17} className="text-brand" /><b className="text-[15px]">{g.name}</b>
        <span className="text-sm text-muted">· {t('group.paidBy', { name: g.payer.name })}{g.payer.gstin ? ` · ${g.payer.gstin}` : ''}</span>
        {open && !readOnly && <button type="button" className="ml-auto text-sm font-semibold text-brand" onClick={() => setEditing(true)}>{t('group.edit')}</button>}
      </div>
      <p className="text-sm">{g.rooms.map(r => `${r.room ?? '—'}: ${t(`group.route.${r.route}`)}`).join(' · ')}</p>
      <div className="overflow-x-auto rounded-lg border border-line"><table className="w-full text-left text-sm"><tbody>
        {g.lines.length === 0 && <tr><td className="px-3 py-2 text-muted">{t('group.empty')}</td></tr>}
        {g.lines.map(l => <tr key={l.id} className={`border-t border-line first:border-t-0 ${l.reversed || l.kind === 'reversal' ? 'text-muted line-through decoration-1' : ''}`}>
          <td className="num whitespace-nowrap px-3 py-1.5">{fmtDay(l.businessDate, lang)}</td>
          <td className="px-3 py-1.5">{l.kind === 'payment' ? `${t('folio.payment')} · ${t(`pay.${l.payMode}`)}` : l.description}{l.room ? <span className="text-muted"> · {t('desk.room', { room: l.room })}</span> : null}</td>
          <td className={`num whitespace-nowrap px-3 py-1.5 text-right ${l.kind === 'payment' ? 'text-vac' : ''}`}>{l.kind === 'payment' ? `− ${inr2(l.amountPaise)}` : inr2(l.amountPaise)}</td></tr>)}
      </tbody></table></div>
      <div className="flex flex-wrap gap-x-5 gap-y-1 text-sm">
        <span>{t('group.planned')}: <b className="num">{inr(g.totals.grandTotalPaise)}</b>{g.pendingNights > 0 && <span className="text-muted"> ({t('group.nightsToCome', { count: g.pendingNights })})</span>}</span>
        <span>{t('folio.paid')}: <b className="num text-vac">{inr(g.paidPaise)}</b></span>
        <span>{t('folio.balance')}: <b className={`num ${g.balancePaise > 0 ? 'text-red' : ''}`}>{inr(g.balancePaise)}</b></span>
        {g.document && <button type="button" className="font-semibold text-brand" onClick={() => onInvoice?.(g.document!.id)}>{t('group.invoice', { number: g.document.number })}</button>}
      </div>
      {open && !readOnly && <div className="flex flex-wrap items-end gap-3 border-t border-line pt-3">
        <Seg label={t('pay.mode')} value={mode} onChange={setMode} options={PAY_MODES.map(v => ({ v, label: t(`pay.${v}`) }))} />
        <Input aria-label={t('folio.amount')} className="num w-32" inputMode="decimal" placeholder="₹" value={amount} onChange={e => setAmount(e.target.value.replace(/[^\d.]/g, '').slice(0, 9))} />
        <Button icon="rupee" busy={busy} disabled={amt < 100} onClick={() => void post(`/bookings/${b.id}/group/payments`, { mode, amountPaise: amt }, t('folio.paymentTaken', { amount: inr(amt), mode: t(`pay.${mode}`) })).then(r => r && setAmount(''))}>{t('folio.takePayment')}</Button>
        {g.payer.companyId && <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={onAccount} onChange={e => setOnAccount(e.target.checked)} className="size-4 accent-[var(--brand)]" />{t('group.onAccount')}</label>}
        <Button kind="primary" icon="receipt" busy={busy} disabled={!roomsOut} className="ml-auto"
          onClick={() => void post(`/bookings/${b.id}/group/checkout`, { payments: g.balancePaise > 0 && !onAccount ? [{ mode, amountPaise: g.balancePaise }] : [], onAccount, refundMode: g.balancePaise < 0 ? mode : null },
            t('group.settled', { name: g.name })).then(r => { if (r?.documentId) onInvoice?.(r.documentId); })}>
          {g.balancePaise > 0 && !onAccount ? t('group.settleCollect', { amount: inr(g.balancePaise) }) : t('group.settle')}</Button>
      </div>}
      {open && !roomsOut && <p className="text-xs text-muted">{t('group.settleLater')}</p>}
      {err && <Note tone="danger">{err}</Note>}
    </section>
  );
}
