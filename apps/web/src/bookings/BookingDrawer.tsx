/**
 * One booking: the guest, each room (choose or change the room, new dates), and the booking's actions: confirm a
 * hold, check in (on the day, at the front desk), cancel or mark a no-show (any advance is given back and recorded).
 */
import { addDays, checkArrival, checkStayDates, checkText, daysBetween, latestArrival, PAY_MODES, PLAN_NAMES, type PayMode } from '@pahuna/domain';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router';
import { api } from '../api';
import { typeName, type StayFacts } from '../desk/types';
import { fmtDay, fmtTime, inr } from '../format';
import { Icon } from '../ui/Icon';
import { FormField, TextInput, useForm } from '../ui/form';
import { Button, errText, Field, Input, Modal, Note, Seg, Stepper, useToast } from '../ui/kit';
import { InvoiceView } from '../docs/InvoiceView';
import { GroupPanel } from './GroupPanel';
import type { Booking, Tape } from './types';

const STATUS_TAG: Record<string, string> = { hold: 's-dueout', confirmed: 's-arr', in_house: 's-occ', checked_out: 's-ooo', cancelled: 's-ooo', no_show: 's-ooo' };

export function BookingDrawer({ bookingId, stayId, tape, readOnly, onClose, onChanged }: { bookingId: string; stayId: string; tape: Tape; readOnly: boolean; onClose: () => void; onChanged: () => void }) {
  const { t, i18n } = useTranslation();
  const lang = i18n.language as 'en' | 'hi';
  const q = useQuery({ queryKey: ['booking', bookingId], queryFn: () => api<Booking>(`/bookings/${bookingId}`) });
  const [panel, setPanel] = useState<'cancel' | 'noshow' | null>(null), [invoice, setInvoice] = useState<string | null>(null);
  const qc = useQueryClient(), toast = useToast(), nav = useNavigate();
  const reload = () => { void qc.invalidateQueries({ queryKey: ['booking', bookingId] }); onChanged(); };
  const b = q.data, first = b?.stays[0];
  const open = b?.stays.filter(s => s.status === 'confirmed' || s.status === 'hold') ?? [];
  const hold = b?.stays.find(s => s.status === 'hold');
  const arrivingToday = open.some(s => s.status === 'confirmed' && s.arrival <= (b?.today ?? '') && s.departure > (b?.today ?? ''));

  const confirm = async () => {
    try { await api(`/bookings/${bookingId}/confirm`, { method: 'POST', body: {} }); toast(t('booking.confirmedToast', { ref: b!.ref })); reload(); }
    catch (e) { toast(errText(e), 'error'); }
  };

  return (
    <Modal wide="xl" onClose={onClose} title={b ? t('booking.title', { ref: b.ref }) : t('booking.titleLoading')}
      sub={first && <>{first.guest.name}{first.guest.phone && ` · ${first.guest.phone.replace(/^(\d{5})/, '$1 ')}`} · {t(`booking.sources.${first.source}`)}{first.otaRef && ` ${first.otaRef}`}{b && ` · ${t('booking.by', { name: b.createdBy })}`}</>}
      footer={!readOnly && open.length > 0 ? <>
        <Button kind="ghost" className="mr-auto text-red" onClick={() => setPanel('cancel')}>{t('booking.cancel')}</Button>
        {open.some(s => s.status === 'confirmed' && s.arrival <= b!.today) && <Button onClick={() => setPanel('noshow')}>{t('booking.noShow')}</Button>}
        {hold && <Button kind="primary" icon="check" onClick={() => void confirm()}>{t('booking.confirmHold')}</Button>}
        {!hold && arrivingToday && <Button kind="primary" icon="key" onClick={() => nav('/desk')}>{t('booking.checkInAtDesk')}</Button>}
      </> : <Button onClick={onClose}>{t('common.close')}</Button>}>
      {q.isPending && <p className="text-muted">{t('common.loading')}</p>}
      {q.isError && <Note tone="danger">{errText(q.error)}</Note>}
      {b && (
        <div className="flex flex-col gap-4">
          {hold && <Note tone="warn" icon="clock">{hold.holdExpiresAt && Date.parse(hold.holdExpiresAt) < Date.now()
            ? t('booking.holdExpired') : t('booking.holdUntil', { time: `${fmtDay(hold.holdExpiresAt!.slice(0, 10), lang)} ${fmtTime(hold.holdExpiresAt!, lang)}` })}</Note>}
          {first?.note && <p className="rounded-xl bg-surface-2 px-3.5 py-2.5 text-sm">“{first.note}”</p>}
          {panel && <CancelPanel booking={b} noShow={panel === 'noshow'} onCancel={() => setPanel(null)} onDone={msg => { toast(msg); setPanel(null); reload(); }} />}
          <GroupPanel b={b} readOnly={readOnly} onChanged={reload} onInvoice={setInvoice} />
          {invoice && <InvoiceView id={invoice} onClose={() => setInvoice(null)} />}
          {b.stays.map(s => <StayCard key={s.id} s={s} tape={tape} today={b.today} focus={s.id === stayId} readOnly={readOnly} onChanged={reload} />)}
        </div>
      )}
    </Modal>
  );
}

function StayCard({ s, tape, today, focus, readOnly, onChanged }: { s: StayFacts; tape: Tape; today: string; focus: boolean; readOnly: boolean; onChanged: () => void }) {
  const { t, i18n } = useTranslation();
  const lang = i18n.language as 'en' | 'hi';
  const toast = useToast();
  const nights = daysBetween(s.arrival, s.departure);
  const [editing, setEditing] = useState(false), [arrival, setArrival] = useState(s.arrival), [n, setN] = useState(nights), [busy, setBusy] = useState(false);
  const canChange = !readOnly && (s.status === 'confirmed' || s.status === 'hold');
  const rooms = tape.rooms.filter(r => r.typeId === s.typeId);
  const f = useForm(), arrivalOk = checkArrival(arrival, today), datesOk = !arrivalOk.ok ? arrivalOk : checkStayDates(arrival, addDays(arrival, n), 30);

  const post = async (url: string, body: unknown, msg: string) => {
    setBusy(true);
    try { await api(url, { method: 'POST', body }); toast(msg); setEditing(false); onChanged(); } catch (e) { toast(errText(e), 'error'); } finally { setBusy(false); }
  };
  return (
    <div className={`rounded-xl border p-4 ${focus ? 'border-brand ring-1 ring-brand' : 'border-line'}`}>
      <div className="flex flex-wrap items-center gap-2">
        <b className="text-[15px]">{typeName(s.roomType, lang)}</b>
        <span className="text-sm text-muted">· {PLAN_NAMES[s.plan][lang]} · {t('desk.perNight', { amount: inr(s.ratePaise) })} · {t('desk.adults', { count: s.adults })}</span>
        <span className={`${STATUS_TAG[s.status]} state-tag ml-auto rounded-full px-2.5 py-0.5 text-xs font-bold`}>{t(`booking.status.${s.status}`)}</span>
      </div>
      <div className="mt-3 flex flex-wrap items-end gap-3">
        <Field label={t('tape.room')}>{id => (
          <select id={id} value={s.roomId ?? ''} disabled={!canChange || busy || s.status === 'hold'}
            onChange={e => void post(`/bookings/stays/${s.id}/room`, { roomId: e.target.value || null }, e.target.value ? t('booking.roomSet', { room: rooms.find(r => r.id === e.target.value)?.number }) : t('booking.roomCleared'))}
            className="min-h-11 min-w-40 rounded-lg border border-line bg-surface px-3">
            <option value="">{t('booking.anyRoom')}</option>
            {rooms.map(r => <option key={r.id} value={r.id}>{r.number}{r.oooReason ? ` (${t('state.ooo')})` : ''}</option>)}
          </select>)}</Field>
        {!editing ? <p className="pb-2.5 text-[15px]">{fmtDay(s.arrival, lang)} → {fmtDay(s.departure, lang)} · {t('desk.nights', { count: nights })}
          {canChange && <button type="button" className="ml-2 font-semibold text-brand" onClick={() => setEditing(true)}>{t('booking.changeDates')}</button>}</p>
          : <>
            <FormField form={f} name="arrival" label={t('booking.arrival')} check={datesOk}>{p => <Input {...p} type="date" min={today} max={latestArrival(today)} value={arrival} onChange={e => e.target.value && setArrival(e.target.value)} className="w-44" />}</FormField>
            <div className="flex flex-col gap-1.5"><span className="text-sm font-semibold">{t('checkin.nights')}</span><Stepper label={t('checkin.nights')} value={n} min={1} max={30} onChange={setN} /></div>
            <span className="pb-2.5 text-sm text-muted">→ {fmtDay(addDays(arrival, n), lang)}</span>
            <Button onClick={() => { setEditing(false); setArrival(s.arrival); setN(nights); }}>{t('common.cancel')}</Button>
            <Button kind="primary" busy={busy} onClick={() => f.submit(() => post(`/bookings/stays/${s.id}/dates`, { arrival, nights: n }, t('booking.datesSet')))}>{t('rooms.save')}</Button>
          </>}
      </div>
      <div className="mt-3 flex flex-wrap gap-x-5 gap-y-1 border-t border-line pt-2.5 text-sm">
        <span>{t('folio.total')}: <b className="num">{inr(s.totalPaise)}</b></span>
        <span>{t('folio.paid')}: <b className="num text-vac">{inr(s.paidPaise)}</b></span>
        {s.status === 'in_house' && <span className="text-muted">{t('booking.inHouseNote')}</span>}
        {s.groupName && s.route && s.route !== 'none' && <span className="text-muted">{t(`group.route.${s.route}`)}</span>}
      </div>
    </div>
  );
}

function CancelPanel({ booking, noShow, onCancel, onDone }: { booking: Booking; noShow: boolean; onCancel: () => void; onDone: (msg: string) => void }) {
  const { t } = useTranslation();
  const open = booking.stays.filter(s => (s.status === 'confirmed' || s.status === 'hold') && (!noShow || s.arrival <= booking.today));
  const paid = open.reduce((a, s) => a + s.paidPaise, 0);
  const [reason, setReason] = useState(''), [mode, setMode] = useState<PayMode>('upi'), [busy, setBusy] = useState(false), [err, setErr] = useState('');
  const f = useForm(), reasonOk = checkText(reason, 200, 3);
  const go = async () => {
    setBusy(true); setErr('');
    try {
      await api(`/bookings/${booking.id}/cancel`, { method: 'POST', body: { reason: reason.trim(), noShow, refundMode: paid > 0 ? mode : null } });
      onDone(t(noShow ? 'booking.noShowDone' : 'booking.cancelled', { ref: booking.ref }));
    } catch (e) { if (!f.fromServer(e)) setErr(errText(e)); } finally { setBusy(false); }
  };
  return (
    <form className="flex flex-col gap-3 rounded-xl border border-red/40 bg-red-soft/40 p-4" noValidate onSubmit={e => { e.preventDefault(); f.submit(go); }}>
      <h3 className="font-bold">{t(noShow ? 'booking.noShowTitle' : 'booking.cancelTitle', { count: open.length })}</h3>
      <FormField form={f} name="reason" label={t('folio.reason')} check={reasonOk}>{p => <TextInput {...p} value={reason} onValue={setReason} max={200} autoFocus autoComplete="off" placeholder={t(noShow ? 'booking.noShowHint' : 'booking.cancelHint')} />}</FormField>
      {paid > 0 && <div className="flex flex-col gap-2"><span className="text-sm">{t('booking.refundAdvance', { amount: inr(paid) })}</span>
        <Seg label={t('checkout.refundBy')} value={mode} onChange={setMode} options={PAY_MODES.map(v => ({ v, label: t(`pay.${v}`) }))} /></div>}
      {paid > 0 && <p className="flex items-start gap-1.5 text-xs text-muted"><Icon name="alert" size={14} className="mt-0.5" />{t('booking.feeLater')}</p>}
      {err && <Note tone="danger">{err}</Note>}
      <div className="flex justify-end gap-2"><Button onClick={onCancel}>{t('common.back')}</Button>
        <Button kind="danger" type="submit" busy={busy}>{t(noShow ? 'booking.noShow' : 'booking.cancel')}</Button></div>
    </form>
  );
}
