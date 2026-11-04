/**
 * The folio (design D10): every charge and payment in order, the nights still to be posted, and the totals with GST.
 * Lines are never edited: a manager undoes one with a reason, and both lines stay visible.
 */
import { CHARGE_NAMES, EXTRA_CHARGES, PAY_MODES, PLAN_NAMES, type ExtraCharge, type PayMode } from '@pahuna/domain';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api } from '../api';
import { fmtDay, inr, inr2, toPaise } from '../format';
import { Icon } from '../ui/Icon';
import { Button, Chip, errText, Field, Input, Modal, Note, Seg, useToast } from '../ui/kit';
import { UpiBox } from './CheckIn';
import { typeName, type Folio, type Line } from './types';

type Panel = 'charge' | 'payment' | { reverse: Line } | null;

export function FolioView({ stayId, addCharge, readOnly, onClose, onCheckout }: { stayId: string; addCharge?: boolean; readOnly: boolean; onClose: () => void; onCheckout: () => void }) {
  const { t, i18n } = useTranslation();
  const lang = i18n.language as 'en' | 'hi';
  const folio = useQuery({ queryKey: ['folio', stayId], queryFn: () => api<Folio>(`/desk/stays/${stayId}`) });
  const [panel, setPanel] = useState<Panel>(addCharge ? 'charge' : null);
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
        <Button kind={panel ? 'secondary' : 'primary'} icon="out" onClick={onCheckout}>{t('desk.checkOut')}</Button></> : <Button onClick={onClose}>{t('common.close')}</Button>}>
      {folio.isPending && <p className="text-muted">{t('common.loading')}</p>}
      {folio.isError && <Note tone="danger">{errText(folio.error)}</Note>}
      {f && s && totals && (
        <div className="flex flex-col gap-4">
          {s.status !== 'in_house' && <Note>{t('folio.closed')}</Note>}
          {panel === 'charge' && <ChargeForm stayId={stayId} onCancel={() => setPanel(null)} onDone={msg => { toast(msg); setPanel(null); reload(); }} />}
          {panel === 'payment' && <PaymentForm f={f} onCancel={() => setPanel(null)} onDone={msg => { toast(msg); setPanel(null); reload(); }} />}
          {panel && typeof panel === 'object' && <ReverseForm line={panel.reverse} onCancel={() => setPanel(null)} onDone={msg => { toast(msg); setPanel(null); reload(); }} />}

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
                        <span className="block text-xs text-muted no-underline">{l.kind === 'reversal' && l.reason ? `“${l.reason}” · ` : ''}{l.by}</span></td>
                      <td className={`num whitespace-nowrap px-3 py-2 text-right align-top ${effect < 0 ? 'text-vac' : ''}`}>{effect < 0 ? `− ${inr2(-effect)}` : inr2(effect)}</td>
                      <td className="px-2 py-1 align-top">{open && f.canReverse && l.kind !== 'reversal' && !l.reversed &&
                        <button type="button" onClick={() => setPanel({ reverse: l })} className="grid size-9 place-items-center rounded-lg text-muted hover:bg-surface-2 hover:text-red" aria-label={`${t('folio.undo')}: ${l.description}`} title={t('folio.undo')}><Icon name="undo" size={17} /></button>}</td>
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
  if (l.kind === 'payment') return `${l.source === 'check_in' ? t('folio.advance') : t('folio.payment')} · ${t(`pay.${l.payMode}`)}`;
  if (l.kind === 'refund') return `${t('folio.refund')} · ${t(`pay.${l.payMode}`)}`;
  return l.quantity > 1 && l.kind === 'charge' ? `${l.description} (${l.quantity} × ${inr(l.unitPaise)})` : l.description;
}

function ChargeForm({ stayId, onCancel, onDone }: { stayId: string; onCancel: () => void; onDone: (msg: string) => void }) {
  const { t, i18n } = useTranslation();
  const lang = i18n.language as 'en' | 'hi';
  const [code, setCode] = useState<ExtraCharge>('LAUNDRY'), [what, setWhat] = useState(''), [qty, setQty] = useState('1'), [price, setPrice] = useState('');
  const [busy, setBusy] = useState(false), [err, setErr] = useState('');
  const unit = toPaise(price), q = Number(qty);
  const ok = !!unit && Number.isInteger(q) && q >= 1 && q <= 99;
  const go = async () => {
    setBusy(true); setErr('');
    try { await api(`/desk/stays/${stayId}/charges`, { method: 'POST', body: { chargeCode: code, description: what.trim(), quantity: q, unitPaise: unit } }); onDone(t('folio.chargeAdded', { amount: inr(q * unit!) })); }
    catch (e) { setErr(errText(e)); } finally { setBusy(false); }
  };
  return (
    <Panel title={t('folio.addCharge')} onCancel={onCancel} onGo={() => void go()} busy={busy} disabled={!ok} go={ok ? t('folio.addAmount', { amount: inr(q * unit!) }) : t('folio.addCharge')} err={err}>
      <div className="flex flex-wrap gap-2">{EXTRA_CHARGES.map(c => <Chip key={c} on={code === c} onClick={() => setCode(c)}>{CHARGE_NAMES[c][lang]}</Chip>)}</div>
      <div className="grid gap-3 sm:grid-cols-[1fr_90px_140px]">
        <Field label={t('folio.what')}>{id => <Input id={id} value={what} onChange={e => setWhat(e.target.value)} maxLength={60} placeholder={t(`folio.whatHint.${code}`)} />}</Field>
        <Field label={t('folio.qty')}>{id => <Input id={id} value={qty} onChange={e => setQty(e.target.value.replace(/\D/g, ''))} inputMode="numeric" className="num" />}</Field>
        <Field label={t('folio.price')}>{id => <Input id={id} value={price} onChange={e => setPrice(e.target.value)} inputMode="decimal" className="num" autoFocus placeholder="₹" />}</Field>
      </div>
      <p className="text-xs text-muted">{t('folio.noTaxChoice')}</p>
    </Panel>
  );
}

function PaymentForm({ f, onCancel, onDone }: { f: Folio; onCancel: () => void; onDone: (msg: string) => void }) {
  const { t } = useTranslation();
  const due = Math.max(0, f.stay.balancePaise);
  const [mode, setMode] = useState<PayMode>('upi'), [amount, setAmount] = useState(due ? String(due / 100) : ''), [busy, setBusy] = useState(false), [err, setErr] = useState('');
  const p = toPaise(amount);
  const go = async () => {
    setBusy(true); setErr('');
    try { await api(`/desk/stays/${f.stay.id}/payments`, { method: 'POST', body: { mode, amountPaise: p } }); onDone(t('folio.paymentTaken', { amount: inr(p!), mode: t(`pay.${mode}`) })); }
    catch (e) { setErr(errText(e)); } finally { setBusy(false); }
  };
  return (
    <Panel title={t('folio.takePayment')} onCancel={onCancel} onGo={() => void go()} busy={busy} disabled={!p} go={p ? t('folio.received', { amount: inr(p) }) : t('folio.takePayment')} err={err}>
      <div className="flex flex-wrap items-end gap-3">
        <Seg label={t('pay.mode')} value={mode} onChange={setMode} options={PAY_MODES.map(v => ({ v, label: t(`pay.${v}`) }))} />
        <div className="w-40"><Field label={t('folio.amount')}>{id => <Input id={id} value={amount} onChange={e => setAmount(e.target.value)} inputMode="decimal" className="num" autoFocus />}</Field></div>
      </div>
      {mode === 'upi' && p ? <UpiBox rack={f} amount={p} note={`Room ${f.stay.roomNumber}`} /> : null}
    </Panel>
  );
}

function ReverseForm({ line, onCancel, onDone }: { line: Line; onCancel: () => void; onDone: (msg: string) => void }) {
  const { t } = useTranslation();
  const [reason, setReason] = useState(''), [busy, setBusy] = useState(false), [err, setErr] = useState('');
  const go = async () => {
    setBusy(true); setErr('');
    try { await api(`/desk/lines/${line.id}/reverse`, { method: 'POST', body: { reason: reason.trim() } }); onDone(t('folio.undone')); }
    catch (e) { setErr(errText(e)); } finally { setBusy(false); }
  };
  return (
    <Panel title={t('folio.undoTitle', { what: line.description, amount: inr(line.amountPaise) })} onCancel={onCancel} onGo={() => void go()} busy={busy} disabled={reason.trim().length < 3} go={t('folio.undo')} danger err={err}>
      <p className="text-sm text-muted">{t(line.chargeCode && ['ROOM', 'ROOM_CP', 'ROOM_MAP'].includes(line.chargeCode) ? 'folio.undoNight' : 'folio.undoBody')}</p>
      <Field label={t('folio.reason')}>{id => <Input id={id} value={reason} onChange={e => setReason(e.target.value)} maxLength={200} autoFocus placeholder={t('folio.reasonHint')} />}</Field>
    </Panel>
  );
}

function Panel({ title, children, onCancel, onGo, go, busy, disabled, danger, err }: { title: string; children: React.ReactNode; onCancel: () => void; onGo: () => void; go: string; busy: boolean; disabled: boolean; danger?: boolean; err: string }) {
  const { t } = useTranslation();
  return (
    <form className="flex flex-col gap-3 rounded-xl border border-brand/40 bg-brand-soft/40 p-4" onSubmit={e => { e.preventDefault(); if (!disabled) onGo(); }}>
      <h3 className="font-bold">{title}</h3>
      {children}
      {err && <Note tone="danger">{err}</Note>}
      <div className="flex justify-end gap-2"><Button onClick={onCancel}>{t('common.cancel')}</Button>
        <Button kind={danger ? 'danger' : 'primary'} busy={busy} disabled={disabled} type="submit">{go}</Button></div>
    </form>
  );
}
