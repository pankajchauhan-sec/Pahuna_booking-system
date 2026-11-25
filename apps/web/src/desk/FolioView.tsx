/**
 * The folio (design D10): every charge and payment in order, the nights still to be posted, and the totals with GST.
 * Lines are never edited: one is undone with a reason (a manager approves with their PIN), and both lines stay visible.
 * A discount is its own line; a charge can move to another guest's room. Both need a reason, and above the limits, a PIN.
 */
import {
  CHARGE_NAMES, checkInt, checkPercent, checkRupees, checkText, EXTRA_CHARGES, isRoomCharge, MONEY_LINE_MAX_PAISE, PAY_MODES, PLAN_NAMES, QTY_MAX, typeRupees,
  type ChargeCode, type Check, type ExtraCharge, type PayMode,
} from '@pahuna/domain';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api } from '../api';
import { MemberPoints, useMember } from '../loyalty/Points';
import { fmtDay, inr, inr2 } from '../format';
import { Icon } from '../ui/Icon';
import { shown, useApproved } from '../ui/Approval';
import { FormField, IntInput, MoneyInput, TextInput, useForm, type Form } from '../ui/form';
import { Button, Chip, errText, Input, Modal, Note, Seg, useToast } from '../ui/kit';
import { UpiBox } from './CheckIn';
import { CompanionList, CompanionSheet, companionSub } from './Companions';
import { typeName, type Folio, type Line, type Rack } from './types';

type Panel = 'charge' | 'payment' | 'discount' | 'room' | { reverse: Line } | { move: Line } | null;

export function FolioView({ stayId, addCharge, move, readOnly, onClose, onCheckout }: { stayId: string; addCharge?: boolean; move?: boolean; readOnly: boolean; onClose: () => void; onCheckout: () => void }) {
  const { t, i18n } = useTranslation();
  const lang = i18n.language as 'en' | 'hi';
  const folio = useQuery({ queryKey: ['folio', stayId], queryFn: () => api<Folio>(`/desk/stays/${stayId}`) });
  const [panel, setPanel] = useState<Panel>(addCharge ? 'charge' : move ? 'room' : null);
  const qc = useQueryClient(), toast = useToast();
  const reload = () => { void qc.invalidateQueries({ queryKey: ['folio', stayId] }); void qc.invalidateQueries({ queryKey: ['rack'] }); };

  const f = folio.data, s = f?.stay;
  const open = s?.status === 'in_house' && !readOnly;
  const totals = f?.bill.totals, gst = f?.regime === 'regular';
  return (
    <Modal wide="xl" onClose={onClose}
      title={s ? `${t('folio.title')} · ${t('desk.room', { room: s.roomNumber })}` : t('folio.title')}
      sub={s && `${s.guest.name} · ${fmtDay(s.arrival, lang)} → ${fmtDay(s.departure, lang)} · ${typeName(s.roomType, lang)} · ${PLAN_NAMES[s.plan][lang]} ${inr(s.ratePaise)}`}
      footer={open ? <>
        <Button icon="plus" onClick={() => setPanel('charge')}>{t('folio.addCharge')}</Button>
        <Button icon="rupee" onClick={() => setPanel('payment')}>{t('folio.takePayment')}</Button>
        <Button icon="minus" onClick={() => setPanel('discount')}>{t('folio.discount')}</Button>
        <Button icon="swap" onClick={() => setPanel('room')}>{t('move.button')}</Button>
        <Button kind={panel ? 'secondary' : 'primary'} icon="out" onClick={onCheckout}>{t('desk.checkOut')}</Button></> : <Button onClick={onClose}>{t('common.close')}</Button>}>
      {folio.isPending && <p className="text-muted">{t('common.loading')}</p>}
      {folio.isError && <Note tone="danger">{errText(folio.error)}</Note>}
      {f && s && totals && (
        <div className="flex flex-col gap-4">
          {s.status !== 'in_house' && <Note>{t('folio.closed')}</Note>}
          {panel === 'charge' && <ChargeForm stayId={stayId} onCancel={() => setPanel(null)} onDone={msg => { toast(msg); setPanel(null); reload(); }} />}
          {panel === 'payment' && <PaymentForm f={f} onCancel={() => setPanel(null)} onDone={msg => { toast(msg); setPanel(null); reload(); }} />}
          {panel === 'room' && <MoveRoomForm f={f} onCancel={() => setPanel(null)} onDone={msg => { toast(msg); setPanel(null); reload(); }} />}
          {s.groupName && s.route && s.route !== 'none' && s.masterOpen && <Note icon="users">{t(s.route === 'all' ? 'group.routedAll' : 'group.routedRoom', { name: s.groupName })}</Note>}
          {panel === 'discount' && <DiscountForm f={f} onCancel={() => setPanel(null)} onDone={msg => { toast(msg); setPanel(null); reload(); }} />}
          {panel && typeof panel === 'object' && 'reverse' in panel && <ReverseForm line={panel.reverse} onCancel={() => setPanel(null)} onDone={msg => { toast(msg); setPanel(null); reload(); }} />}
          {panel && typeof panel === 'object' && 'move' in panel && <MoveForm line={panel.move} from={s.id} onCancel={() => setPanel(null)} onDone={msg => { toast(msg); setPanel(null); reload(); }} />}

          <People f={f} canAdd={open} onAdded={msg => { toast(msg); reload(); }} />

          <div className="overflow-x-auto rounded-xl border border-line">
            <table className="w-full text-left text-[15px]">
              <thead className="bg-surface-2 text-xs uppercase tracking-wide text-muted"><tr>
                <th className="px-3 py-2 font-semibold">{t('folio.date')}</th><th className="px-3 py-2 font-semibold">{t('folio.item')}</th>
                <th className="px-3 py-2 text-right font-semibold">{t('folio.amount')}</th><th className="w-10 px-2 py-2"><span className="sr-only">{t('folio.undo')}</span></th></tr></thead>
              <tbody>
                {f.lines.map(l => {
                  // What the line does to the balance: payments lower it, refunds and undone payments raise it.
                  const effect = l.kind === 'payment' || (l.kind === 'reversal' && l.payMode) ? -l.amountPaise : l.amountPaise;
                  return (
                    <tr key={l.id} className={`border-t border-line ${l.reversed ? 'text-muted line-through decoration-1' : ''}`}>
                      <td className="num whitespace-nowrap px-3 py-2 align-top text-sm">{fmtDay(l.businessDate, lang)}</td>
                      <td className="px-3 py-2 align-top">
                        <span className={l.kind === 'reversal' ? 'text-muted' : ''}>{lineText(l, t)}</span>
                        <span className="block text-xs text-muted no-underline">{(l.kind === 'reversal' || l.kind === 'discount') && l.reason ? `“${l.reason}” · ` : ''}{l.by}</span></td>
                      <td className={`num whitespace-nowrap px-3 py-2 text-right align-top ${effect < 0 ? 'text-vac' : ''}`}>{effect < 0 ? `− ${inr2(-effect)}` : inr2(effect)}</td>
                      <td className="whitespace-nowrap px-2 py-1 align-top">{open && f.canReverse && l.kind !== 'reversal' && !l.reversed && <span className="flex">
                        {l.kind === 'charge' && !isRoomCharge(l.chargeCode as ChargeCode) && <button type="button" onClick={() => setPanel({ move: l })} className="grid size-9 place-items-center rounded-lg text-muted hover:bg-surface-2 hover:text-brand" aria-label={`${t('folio.move')}: ${l.description}`} title={t('folio.move')}><Icon name="swap" size={16} /></button>}
                        <button type="button" onClick={() => setPanel({ reverse: l })} className="grid size-9 place-items-center rounded-lg text-muted hover:bg-surface-2 hover:text-red" aria-label={`${t('folio.undo')}: ${l.description}`} title={t('folio.undo')}><Icon name="undo" size={17} /></button></span>}</td>
                    </tr>);
                })}
                {f.pending.map(l => (
                  <tr key={`p-${l.businessDate}`} className="border-t border-dashed border-line text-muted">
                    <td className="num whitespace-nowrap px-3 py-2 text-sm">{fmtDay(l.businessDate, lang)}</td>
                    <td className="px-3 py-2 italic">{l.description} <span className="text-xs not-italic">· {t('folio.toPost')}</span></td>
                    <td className="num whitespace-nowrap px-3 py-2 text-right">{inr2(l.amountPaise)}</td><td />
                  </tr>))}
              </tbody>
            </table>
          </div>

          <div className="ml-auto w-full max-w-sm text-[15px]">
            <Row l={t('folio.charges')} v={inr2(totals.taxablePaise + totals.nonGstPaise)} />
            {gst && <Row l={t('folio.gst')} v={inr2(totals.cgstPaise + totals.sgstPaise + totals.igstPaise)} />}
            {totals.roundOffPaise !== 0 && <Row l={t('folio.roundOff')} v={inr2(totals.roundOffPaise)} />}
            <Row l={<b>{t('folio.totalPlanned')}</b>} v={<b>{inr2(totals.grandTotalPaise)}</b>} />
            <Row l={t('folio.paid')} v={`− ${inr2(s.paidPaise)}`} />
            <div className="mt-1 border-t border-line pt-1"><Row l={<b>{t('folio.balance')}</b>} v={<b className={s.balancePaise > 0 ? 'text-red' : 'text-vac'}>{inr2(s.balancePaise)}</b>} /></div>
            {f.pending.length > 0 && <p className="mt-2 text-xs text-muted">{t('folio.plannedNote', { date: fmtDay(s.departure, lang) })}</p>}
          </div>
        </div>
      )}
    </Modal>
  );
}

const Row = ({ l, v }: { l: React.ReactNode; v: React.ReactNode }) => <div className="flex justify-between gap-3 py-0.5"><span>{l}</span><span className="num">{v}</span></div>;
function lineText(l: Line, t: (k: string, o?: Record<string, unknown>) => string) {
  if (l.kind === 'payment') return `${l.source === 'check_in' || l.source === 'import' ? t('folio.advance') : t('folio.payment')} · ${t(`pay.${l.payMode}`)}`;
  if (l.kind === 'refund') return `${t('folio.refund')} · ${t(`pay.${l.payMode}`)}`;
  return l.quantity > 1 && l.kind === 'charge' ? `${l.description} (${l.quantity} × ${inr(l.unitPaise)})` : l.description;
}

function ChargeForm({ stayId, onCancel, onDone }: { stayId: string; onCancel: () => void; onDone: (msg: string) => void }) {
  const { t, i18n } = useTranslation();
  const lang = i18n.language as 'en' | 'hi';
  const [code, setCode] = useState<ExtraCharge>('LAUNDRY'), [what, setWhat] = useState(''), [qty, setQty] = useState('1'), [price, setPrice] = useState('');
  const [busy, setBusy] = useState(false), [err, setErr] = useState('');
  const form = useForm(), whatOk = checkText(what, 60), qtyOk = checkInt(qty, 1, QTY_MAX), unitOk = checkRupees(price);
  const q = qtyOk.ok ? qtyOk.value : 0, unit = unitOk.ok ? unitOk.value : 0, ok = !!q && !!unit;
  const go = async () => {
    setBusy(true); setErr('');
    try { await api(`/desk/stays/${stayId}/charges`, { method: 'POST', body: { chargeCode: code, description: what.trim(), quantity: q, unitPaise: unit } }); onDone(t('folio.chargeAdded', { amount: inr(q * unit) })); }
    catch (e) { if (!form.fromServer(e)) setErr(errText(e)); } finally { setBusy(false); }
  };
  return (
    <Panel form={form} title={t('folio.addCharge')} onCancel={onCancel} onGo={() => void go()} busy={busy} go={ok ? t('folio.addAmount', { amount: inr(q * unit) }) : t('folio.addCharge')} err={err}>
      <div className="flex flex-wrap gap-2">{EXTRA_CHARGES.map(c => <Chip key={c} on={code === c} onClick={() => setCode(c)}>{CHARGE_NAMES[c][lang]}</Chip>)}</div>
      <div className="grid gap-3 sm:grid-cols-[1fr_90px_140px]">
        <FormField form={form} name="description" label={t('folio.what')} check={whatOk}>{p => <TextInput {...p} value={what} onValue={setWhat} max={60} placeholder={t(`folio.whatHint.${code}`)} />}</FormField>
        <FormField form={form} name="quantity" label={t('folio.qty')} check={qtyOk}>{p => <IntInput {...p} digits={2} value={qty} onValue={setQty} />}</FormField>
        <FormField form={form} name="unitPaise" label={t('folio.price')} check={unitOk}>{p => <MoneyInput {...p} value={price} onValue={setPrice} autoFocus />}</FormField>
      </div>
      <p className="text-xs text-muted">{t('folio.noTaxChoice')}</p>
    </Panel>
  );
}

function PaymentForm({ f, onCancel, onDone }: { f: Folio; onCancel: () => void; onDone: (msg: string) => void }) {
  const { t } = useTranslation();
  const due = Math.max(0, f.stay.balancePaise);
  const [mode, setMode] = useState<PayMode>('upi'), [amount, setAmount] = useState(due ? String(due / 100) : ''), [busy, setBusy] = useState(false), [err, setErr] = useState('');
  const form = useForm(), amountOk = checkRupees(amount), p = amountOk.ok ? amountOk.value : null;
  const go = async () => {
    setBusy(true); setErr('');
    try { await api(`/desk/stays/${f.stay.id}/payments`, { method: 'POST', body: { mode, amountPaise: p } }); onDone(t('folio.paymentTaken', { amount: inr(p!), mode: t(`pay.${mode}`) })); }
    catch (e) { if (!form.fromServer(e)) setErr(errText(e)); } finally { setBusy(false); }
  };
  return (
    <Panel form={form} title={t('folio.takePayment')} onCancel={onCancel} onGo={() => void go()} busy={busy} go={p ? t('folio.received', { amount: inr(p) }) : t('folio.takePayment')} err={err}>
      <div className="flex flex-wrap items-end gap-3">
        <Seg label={t('pay.mode')} value={mode} onChange={setMode} options={PAY_MODES.map(v => ({ v, label: t(`pay.${v}`) }))} />
        <div className="w-40"><FormField form={form} name="amountPaise" label={t('folio.amount')} check={amountOk}>{q => <MoneyInput {...q} value={amount} onValue={setAmount} autoFocus />}</FormField></div>
      </div>
      {mode === 'upi' && p ? <UpiBox rack={f} amount={p} note={`Room ${f.stay.roomNumber}`} /> : null}
      <PointsPay f={f} onDone={onDone} />
    </Panel>
  );
}

/** D-121: the guest's loyalty points pay part of the room bill (never more than is still to pay; never cash back). */
function PointsPay({ f, onDone }: { f: Folio; onDone: (msg: string) => void }) {
  const { t } = useTranslation();
  const m = useMember(f.stay.guest.phone).data, [pts, setPts] = useState(''), [busy, setBusy] = useState(false), [err, setErr] = useState('');
  if (!m?.canRedeem) return f.stay.guest.phone ? <MemberPoints phone={f.stay.guest.phone} name={f.stay.guest.name} source="desk" canAsk /> : null;
  const n = Math.max(0, Math.floor(Number(pts) || 0)), max = Math.min(m.balance, Math.floor(Math.max(0, f.stay.balancePaise) / m.settings.pointPaise));
  const use = async () => {
    setBusy(true); setErr('');
    try { const r = await api<{ amountPaise: number }>(`/loyalty/stays/${f.stay.id}/redeem`, { method: 'POST', body: { points: n } }); onDone(t('loyalty.paidWithPoints', { count: n, amount: inr(r.amountPaise) })); }
    catch (e) { setErr(errText(e)); } finally { setBusy(false); }
  };
  return (
    <div className="mt-3 flex flex-wrap items-end gap-3 rounded-xl border border-brand/30 bg-brand-soft/50 p-3">
      <label className="flex flex-col gap-1 text-sm font-semibold">{t('loyalty.usePoints', { count: m.balance, amount: inr(m.valuePaise) })}
        <input type="number" inputMode="numeric" min={0} max={max} value={pts} onChange={e => setPts(e.target.value)} placeholder="0" aria-label={t('loyalty.pointsToUse')}
          className="num min-h-11 w-32 rounded-lg border border-line bg-surface px-3" /></label>
      <Button busy={busy} disabled={n < 1 || n > max} onClick={() => void use()}>{n ? t('loyalty.payPoints', { amount: inr(n * m.settings.pointPaise) }) : t('loyalty.pointsToUse')}</Button>
      {max > 0 && <button type="button" className="pb-2 text-sm font-semibold text-brand hover:underline" onClick={() => setPts(String(max))}>{t('loyalty.useMax', { count: max })}</button>}
      {err && <p className="w-full text-sm text-red">{err}</p>}
    </div>
  );
}

function ReverseForm({ line, onCancel, onDone }: { line: Line; onCancel: () => void; onDone: (msg: string) => void }) {
  const { t } = useTranslation();
  const approved = useApproved();
  const [reason, setReason] = useState(''), [busy, setBusy] = useState(false), [err, setErr] = useState('');
  const form = useForm(), reasonOk = checkText(reason, 200, 3);
  const go = async () => {
    setBusy(true); setErr('');
    try { await approved(`/desk/lines/${line.id}/reverse`, { reason: reason.trim() }); onDone(t('folio.undone')); }
    catch (e) { if (shown(e) && !form.fromServer(e)) setErr(errText(e)); } finally { setBusy(false); }
  };
  return (
    <Panel form={form} title={t('folio.undoTitle', { what: line.description, amount: inr(line.amountPaise) })} onCancel={onCancel} onGo={() => void go()} busy={busy} go={t('folio.undo')} danger err={err}>
      <p className="text-sm text-muted">{t(line.chargeCode && ['ROOM', 'ROOM_CP', 'ROOM_MAP'].includes(line.chargeCode) ? 'folio.undoNight' : 'folio.undoBody')}</p>
      <FormField form={form} name="reason" label={t('folio.reason')} check={reasonOk}>{p => <TextInput {...p} value={reason} onValue={setReason} max={200} autoFocus placeholder={t('folio.reasonHint')} />}</FormField>
    </Panel>
  );
}

/** A discount: what it is on, how much (₹ or %), and why. Above the hotel's limit a manager approves. */
function DiscountForm({ f, onCancel, onDone }: { f: Folio; onCancel: () => void; onDone: (msg: string) => void }) {
  const { t, i18n } = useTranslation();
  const lang = i18n.language as 'en' | 'hi';
  const approved = useApproved();
  const codes = [...new Set([...f.lines, ...f.pending].filter(l => l.kind === 'charge' && !('reversed' in l && l.reversed)).map(l => (isRoomCharge(l.chargeCode as ChargeCode) ? 'ROOM' : l.chargeCode!)))] as ChargeCode[];
  const [code, setCode] = useState<ChargeCode>(codes[0] ?? 'ROOM'), [how, setHow] = useState<'amount' | 'pct'>('amount'), [value, setValue] = useState(''), [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false), [err, setErr] = useState('');
  const base = [...f.lines, ...f.pending].filter(l => (l.kind === 'charge' && !('reversed' in l && l.reversed) || l.kind === 'discount') && (isRoomCharge(l.chargeCode as ChargeCode) ? 'ROOM' : l.chargeCode) === code).reduce((a, l) => a + l.amountPaise, 0);
  // ₹: at least ₹1 and no more than what it is on. %: 0 to 100, and it must come to at least ₹1.
  const pct = checkPercent(value, 0, 100);
  const amount = how === 'pct' ? (pct.ok ? Math.round((base * pct.value) / 10_000 / 100) * 100 : 0) : (checkRupees(value, { max: Math.max(100, Math.min(base, MONEY_LINE_MAX_PAISE)) }) as { value?: number }).value ?? 0;
  const valueOk: Check<unknown> = how === 'amount' ? checkRupees(value, { max: Math.max(100, Math.min(base, MONEY_LINE_MAX_PAISE)) })
    : !pct.ok ? pct : amount < 100 ? { ok: false, code: 'money_min', params: { min: 1 } } : pct;
  const form = useForm(), reasonOk = checkText(reason, 200, 3);
  const go = async () => {
    setBusy(true); setErr('');
    try { await approved(`/desk/stays/${f.stay.id}/discounts`, { chargeCode: code, amountPaise: amount, reason: reason.trim() }); onDone(t('folio.discounted', { amount: inr(amount) })); }
    catch (e) { if (shown(e) && !form.fromServer(e)) setErr(errText(e)); } finally { setBusy(false); }
  };
  return (
    <Panel form={form} title={t('folio.discount')} onCancel={onCancel} onGo={() => void go()} busy={busy} disabled={base < 100} go={amount ? t('folio.giveDiscount', { amount: inr(amount) }) : t('folio.discount')} err={err}>
      <div className="flex flex-wrap gap-2">{codes.map(c => <Chip key={c} on={code === c} onClick={() => setCode(c)}>{c === 'ROOM' ? t('folio.onRoom') : CHARGE_NAMES[c][lang]}</Chip>)}</div>
      <div className="flex flex-wrap items-end gap-3">
        <Seg label={t('folio.discountHow')} value={how} onChange={v => { setHow(v); setValue(''); }} options={[{ v: 'amount', label: '₹' }, { v: 'pct', label: '%' }]} />
        <div className="w-40"><FormField form={form} name="amountPaise" label={how === 'pct' ? '%' : t('folio.amount')} check={valueOk}>
          {p => how === 'pct' ? <Input {...p} value={value} onChange={e => setValue(typeRupees(e.target.value).slice(0, 6))} inputMode="decimal" maxLength={6} autoComplete="off" className="num" autoFocus />
            : <MoneyInput {...p} value={value} onValue={setValue} autoFocus />}</FormField></div>
        <p className="pb-2.5 text-sm text-muted">{t('folio.ofBase', { amount: inr(base) })}</p>
      </div>
      <FormField form={form} name="reason" label={t('folio.reason')} check={reasonOk}>{p => <TextInput {...p} value={reason} onValue={setReason} max={200} placeholder={t('folio.discountHint')} />}</FormField>
    </Panel>
  );
}

/** Move a charge to another guest's folio (they are paying for it). */
function MoveForm({ line, from, onCancel, onDone }: { line: Line; from: string; onCancel: () => void; onDone: (msg: string) => void }) {
  const { t } = useTranslation();
  const approved = useApproved();
  const rack = useQuery({ queryKey: ['rack'], queryFn: () => api<Rack>('/desk/rack') });
  const rooms = (rack.data?.rooms ?? []).filter(r => r.stay && r.stay.id !== from);
  const [to, setTo] = useState(''), [reason, setReason] = useState(''), [busy, setBusy] = useState(false), [err, setErr] = useState('');
  const form = useForm(), reasonOk = checkText(reason, 200, 3);
  const go = async () => {
    setBusy(true); setErr('');
    try { await approved(`/desk/lines/${line.id}/transfer`, { toStayId: to, reason: reason.trim() }); onDone(t('folio.moved', { room: rooms.find(r => r.stay!.id === to)?.number })); }
    catch (e) { if (shown(e) && !form.fromServer(e)) setErr(errText(e)); } finally { setBusy(false); }
  };
  return (
    <Panel form={form} title={t('folio.moveTitle', { what: line.description, amount: inr(line.amountPaise) })} onCancel={onCancel} onGo={() => void go()} busy={busy} disabled={!to} go={t('folio.move')} err={err}>
      <div className="flex flex-wrap gap-2">{rooms.map(r => <Chip key={r.id} on={to === r.stay!.id} onClick={() => setTo(r.stay!.id)}><b className="num">{r.number}</b> {r.stay!.guest.name}</Chip>)}</div>
      <FormField form={form} name="reason" label={t('folio.reason')} check={reasonOk}>{p => <TextInput {...p} value={reason} onValue={setReason} max={200} placeholder={t('folio.moveHint')} />}</FormField>
    </Panel>
  );
}

/**
 * Move the guest to another room (S16): the free, clean rooms for the rest of the stay. Same type: done. Another type:
 * keep the old price (an upgrade) or take the new type's price from tonight; a manager approves with their PIN.
 */
function MoveRoomForm({ f, onCancel, onDone }: { f: Folio; onCancel: () => void; onDone: (msg: string) => void }) {
  const { t, i18n } = useTranslation();
  const lang = i18n.language as 'en' | 'hi';
  const approved = useApproved();
  type Opt = { id: string; number: string; typeId: string; type: { en: string; hi: string }; sameType: boolean; typeRatePaise: number | null; needsApproval: boolean };
  const opts = useQuery({ queryKey: ['move-options', f.stay.id], queryFn: () => api<{ until: string; ratePaise: number; rooms: Opt[] }>(`/desk/stays/${f.stay.id}/move-options`) });
  const [to, setTo] = useState(''), [keep, setKeep] = useState(true), [reason, setReason] = useState(''), [busy, setBusy] = useState(false), [err, setErr] = useState('');
  const room = opts.data?.rooms.find(r => r.id === to);
  const form = useForm(), reasonOk = room && !room.sameType ? checkText(reason, 200, 3) : checkText(reason, 200);
  const rate = room && !room.sameType && !keep ? room.typeRatePaise : f.stay.ratePaise;
  const go = async () => {
    setBusy(true); setErr('');
    try { await approved(`/desk/stays/${f.stay.id}/move`, { toRoomId: to, keepRate: keep, reason: reason.trim() }); onDone(t('move.done', { room: room?.number })); }
    catch (e) { if (shown(e) && !form.fromServer(e)) setErr(errText(e)); } finally { setBusy(false); }
  };
  const types = [...new Map((opts.data?.rooms ?? []).map(r => [r.typeId, r])).values()];
  return (
    <Panel form={form} title={t('move.title', { room: f.stay.roomNumber })} onCancel={onCancel} onGo={() => void go()} busy={busy} disabled={!room || rate == null}
      go={room ? t('move.go', { room: room.number }) : t('move.button')} err={err}>
      <p className="text-sm text-muted">{t('move.sub', { date: fmtDay(f.today, lang) })}</p>
      {opts.isPending && <p className="text-muted">{t('common.loading')}</p>}
      {opts.data && opts.data.rooms.length === 0 && <Note tone="warn">{t('move.none')}</Note>}
      {types.map(ty => <div key={ty.typeId} className="flex flex-col gap-1.5">
        <span className="text-sm font-semibold">{typeName(ty.type, lang)}{ty.sameType ? ` · ${t('move.sameType')}` : ''}</span>
        <div className="flex flex-wrap gap-2">{opts.data!.rooms.filter(r => r.typeId === ty.typeId).map(r => <Chip key={r.id} on={to === r.id} onClick={() => setTo(r.id)}><b className="num">{r.number}</b></Chip>)}</div>
      </div>)}
      {room && !room.sameType && <div className="flex flex-col gap-2 rounded-lg border border-line p-3">
        <Seg label={t('move.price')} value={keep ? 'keep' : 'new'} onChange={v => setKeep(v === 'keep')} options={[
          { v: 'keep', label: t('move.keep', { amount: inr(f.stay.ratePaise) }) },
          { v: 'new', label: room.typeRatePaise == null ? t('move.noPrice') : t('move.newRate', { amount: inr(room.typeRatePaise) }) }]} />
        <p className="flex items-center gap-1.5 text-xs text-muted"><Icon name="key" size={14} />{t('move.needsManager')}</p>
      </div>}
      {room && <FormField form={form} name="reason" label={room.sameType ? t('move.reasonOptional') : t('folio.reason')} check={reasonOk}>{p => <TextInput {...p} value={reason} onValue={setReason} max={200} placeholder={t('move.reasonHint')} />}</FormField>}
      {room && rate != null && <p className="text-sm">{t('move.from', { amount: inr(rate) })}</p>}
    </Panel>
  );
}

/** A small form inside the folio. Submitting runs the checks first: nothing invalid is sent, focus goes to the first bad field. */
function Panel({ form, title, children, onCancel, onGo, go, busy, disabled = false, danger, err }: { form: Form; title: string; children: React.ReactNode; onCancel: () => void; onGo: () => void; go: string; busy: boolean; disabled?: boolean; danger?: boolean; err: string }) {
  const { t } = useTranslation();
  return (
    <form noValidate className="flex flex-col gap-3 rounded-xl border border-brand/40 bg-brand-soft/40 p-4" onSubmit={e => { e.preventDefault(); if (!disabled && !busy) form.submit(onGo); }}>
      <h3 className="font-bold">{title}</h3>
      {children}
      {err && <Note tone="danger">{err}</Note>}
      <div className="flex justify-end gap-2"><Button onClick={onCancel}>{t('common.cancel')}</Button>
        <Button kind={danger ? 'danger' : 'primary'} busy={busy} disabled={disabled} type="submit">{go}</Button></div>
    </form>
  );
}

/** Who is in the room (D-60): the main guest and everyone with them; add someone who arrived later. */
function People({ f, canAdd, onAdded }: { f: Folio; canAdd: boolean; onAdded: (msg: string) => void }) {
  const { t } = useTranslation();
  const [adding, setAdding] = useState(false), [busy, setBusy] = useState(false), [err, setErr] = useState('');
  const s = f.stay;
  const people = [
    { key: 'main', name: s.guest.name, sub: [t('companions.main'), s.guest.idType && s.guest.idMasked ? `${t(`id.${s.guest.idType}`)} ${s.guest.idMasked}` : null].filter(Boolean).join(' · ') },
    ...f.companions.map(c => ({ key: c.id, name: c.name, sub: companionSub({ relation: c.relation, ageGroup: c.ageGroup, age: c.age, idLabel: c.idProof ? `${t(`id.${c.idProof.type}`)} ${c.idProof.masked}` : null }, t),
      warn: c.formC === 'pending' ? t('companions.formCPending') : null })),
  ];
  return (
    <section className="rounded-xl border border-line p-3">
      <h3 className="mb-2 flex items-center gap-2 font-bold"><Icon name="users" size={17} className="text-brand" />{t('companions.inRoom', { count: people.length })}</h3>
      <CompanionList people={people} onAdd={canAdd ? () => { setErr(''); setAdding(true); } : undefined} />
      {adding && <CompanionSheet today={f.today} busy={busy} error={err} onClose={() => setAdding(false)} onSave={async (_d, body) => {
        setBusy(true); setErr('');
        try { await api(`/desk/stays/${s.id}/companions`, { method: 'POST', body: { companions: [body] } }); setAdding(false); onAdded(t('companions.added')); }
        catch (e) { setErr(errText(e)); } finally { setBusy(false); }
      }} />}
    </section>
  );
}
