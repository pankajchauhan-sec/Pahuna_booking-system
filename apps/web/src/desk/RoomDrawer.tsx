/** The tapped room (design D3): who is in it, what they owe, and the one obvious next action for its state. */
import { checkText, PLAN_NAMES } from '@pahuna/domain';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api } from '../api';
import { fmtDay, inr } from '../format';
import { Icon } from '../ui/Icon';
import { FormField, TextInput, useForm } from '../ui/form';
import { Button, errText, Modal, Note } from '../ui/kit';
import { STATE_ICON, type DeskView } from './Desk';
import { useQuery } from '@tanstack/react-query';
import type { HkBoard } from '../hk/types';
import { typeName, type Rack, type RackRoom } from './types';

export function RoomDrawer({ rack, roomId, readOnly, onClose, onGo, onDone }: {
  rack: Rack; roomId: string; readOnly: boolean; onClose: () => void; onGo: (v: DeskView) => void; onDone: (msg?: string) => void;
}) {
  const { t, i18n } = useTranslation();
  const lang = i18n.language as 'en' | 'hi';
  const x = rack.rooms.find(r => r.id === roomId), type = rack.types.find(ty => ty.id === x?.typeId);
  const [ooo, setOoo] = useState(false), [reason, setReason] = useState(''), [err, setErr] = useState(''), [busy, setBusy] = useState(false);
  const oooForm = useForm(), reasonOk = checkText(reason, 120, 3);
  if (!x) return null;
  const s = x.stay, a = x.arriving;

  const post = async (url: string, body: unknown, msg: string) => {
    setBusy(true); setErr('');
    try { await api(url, { method: 'POST', body }); onDone(msg); onClose(); } catch (e) { setErr(errText(e)); } finally { setBusy(false); }
  };
  const nights = s ? Math.round((Date.parse(s.departure) - Date.parse(s.arrival)) / 86_400_000) : 0;

  let actions: React.ReactNode;
  if (readOnly) actions = s ? <Button kind="primary" icon="receipt" onClick={() => onGo({ kind: 'folio', stayId: s.id })}>{t('folio.open')}</Button> : null;
  else if (x.state === 'dueout') actions = <>
    <Button icon="receipt" onClick={() => onGo({ kind: 'folio', stayId: s!.id })}>{t('folio.open')}</Button>
    <Button kind="primary" icon="out" onClick={() => onGo({ kind: 'checkout', stayId: s!.id })}>{t('desk.checkOut')}{s!.balancePaise > 0 ? ` · ${inr(s!.balancePaise)}` : ''}</Button></>;
  else if (x.state === 'occ') actions = <>
    <Button icon="plus" onClick={() => onGo({ kind: 'folio', stayId: s!.id, addCharge: true })}>{t('folio.addCharge')}</Button>
    <Button icon="out" onClick={() => onGo({ kind: 'checkout', stayId: s!.id })}>{t('desk.checkOutEarly')}</Button>
    <Button kind="primary" icon="receipt" onClick={() => onGo({ kind: 'folio', stayId: s!.id })}>{t('folio.open')}</Button></>;
  else if (x.state === 'arr' && a) actions = <Button kind="primary" icon="key" onClick={() => onGo({ kind: 'checkin', roomId: x.id, arrival: a })}>{t('desk.checkIn')}</Button>;
  else if (x.state === 'vac' || x.state === 'dirty') actions = <>
    {x.state === 'dirty' && <Button icon="check" busy={busy} onClick={() => void post(`/desk/rooms/${x.id}/clean`, undefined, t('desk.cleaned', { room: x.number }))}>{t('desk.markClean')}</Button>}
    <Button icon="wrench" onClick={() => setOoo(true)}>{t('desk.outOfOrder')}</Button>
    <Button kind="primary" icon="user" onClick={() => onGo({ kind: 'checkin', roomId: x.id })}>{t('desk.walkIn')}</Button></>;
  else if (x.state === 'ooo') actions = <Button kind="primary" icon="check" busy={busy} onClick={() => void post(`/desk/rooms/${x.id}/out-of-order`, { reason: null }, t('desk.backInService', { room: x.number }))}>{t('desk.backInServiceBtn')}</Button>;

  return (
    <Modal title={t('desk.room', { room: x.number })} sub={`${type ? typeName(type, lang) : ''}${x.floor ? ` · ${/^\d+$/.test(x.floor) ? t('desk.floor', { floor: x.floor }) : x.floor}` : ''}`} onClose={onClose} footer={actions}>
      <div className="flex flex-col gap-5">
        <span className={`s-${x.state} state-tag inline-flex items-center gap-1.5 self-start rounded-full px-3 py-1 text-sm font-bold`}><Icon name={STATE_ICON[x.state]} size={15} />{t(`state.${x.state}`)}</span>
        {err && <Note tone="danger">{err}</Note>}
        {x.state === 'ooo' && <Note tone="warn" icon="wrench">{x.oooReason}</Note>}
        {x.state === 'dirty' && <p className="text-muted">{t('desk.dirtyBody')}</p>}
        {a && <div className="rounded-xl border border-line p-3.5">
          <p className="text-sm font-semibold text-muted">{t('desk.bookedFor', { ref: a.ref })}</p>
          <p className="text-lg font-bold">{a.guest.name}</p>
          <p className="text-sm">{fmtDay(a.arrival, lang)} → {fmtDay(a.departure, lang)} · {PLAN_NAMES[a.plan][lang]} · {t('desk.perNight', { amount: inr(a.ratePaise) })}</p>
          {a.paidPaise > 0 && <p className="text-sm text-vac">{t('desk.paidAmount', { amount: inr(a.paidPaise) })}</p>}
          {a.note && <p className="mt-1 text-sm text-muted">“{a.note}”</p>}
          {x.hk === 'dirty' && <div className="mt-2"><Note tone="warn">{t('checkin.dirty')}</Note></div>}
        </div>}
        {x.state === 'vac' && type && <p className="text-muted">{t('desk.readyBody')} {(['EP', 'CP', 'MAP'] as const).filter(p => type.rates[p] != null).map(p => `${PLAN_NAMES[p][lang]} ${inr(type.rates[p]!)}`).join(' · ')}</p>}

        {s && <>
          <dl className="grid grid-cols-[110px_1fr] gap-x-3 gap-y-2 text-[15px]">
            <dt className="text-muted">{t('desk.guest')}</dt><dd><b>{s.guest.name}</b>{s.guest.city && <span className="text-muted"> · {s.guest.city}</span>}</dd>
            {s.guest.phone && <><dt className="text-muted">{t('desk.phone')}</dt><dd className="num">{s.guest.phone.replace(/^(\d{5})/, '$1 ')}</dd></>}
            <dt className="text-muted">{t('desk.stay')}</dt><dd>{fmtDay(s.arrival, lang)} → {fmtDay(s.departure, lang)} · {t('desk.nights', { count: nights })}</dd>
            <dt className="text-muted">{t('desk.plan')}</dt><dd>{PLAN_NAMES[s.plan][lang]} · {t('desk.perNight', { amount: inr(s.ratePaise) })}</dd>
            <dt className="text-muted">{t('desk.guests')}</dt><dd>{t('desk.adults', { count: s.adults })}{s.children ? `, ${t('desk.children', { count: s.children })}` : ''}</dd>
            {s.guest.idMasked && <><dt className="text-muted">{t('desk.id')}</dt><dd className="num">{t(`id.${s.guest.idType}`)} {s.guest.idMasked}</dd></>}
          </dl>
          <div className="rounded-xl bg-surface-2 p-3.5">
            <div className="flex justify-between py-0.5"><span>{t('folio.total')}</span><b className="num">{inr(s.totalPaise)}</b></div>
            <div className="flex justify-between py-0.5"><span>{t('folio.paid')}</span><span className="num">{inr(s.paidPaise)}</span></div>
            <div className="flex justify-between border-t border-line pt-1.5"><span>{t('folio.balance')}</span><b className={`num ${s.balancePaise > 0 ? 'text-red' : 'text-vac'}`}>{inr(s.balancePaise)}</b></div>
          </div>
          {!readOnly && <div className="flex flex-wrap gap-2"><Button icon="plus" busy={busy} onClick={() => void post(`/desk/stays/${s.id}/extend`, { nights: 1 }, t('desk.extended', { room: x.number }))}>{t('desk.extend')}</Button>
            <Button icon="swap" onClick={() => onGo({ kind: 'folio', stayId: s.id, move: true })}>{t('move.button')}</Button></div>}
        </>}

        <HkSection room={x} readOnly={readOnly} onDone={onDone} />

        {ooo && (
          <div className="flex flex-col gap-3 rounded-xl border border-line p-3.5">
            <FormField form={oooForm} name="reason" label={t('desk.oooReason')} check={reasonOk}>{p => <TextInput {...p} value={reason} onValue={setReason} max={120} placeholder={t('desk.oooPlaceholder')} />}</FormField>
            <div className="flex justify-end gap-2"><Button onClick={() => setOoo(false)}>{t('common.cancel')}</Button>
              <Button kind="danger" busy={busy} onClick={() => oooForm.submit(() => post(`/desk/rooms/${x.id}/out-of-order`, { reason: reason.trim() }, t('desk.oooDone', { room: x.number })))}>{t('desk.outOfOrder')}</Button></div>
          </div>
        )}
      </div>
    </Modal>
  );
}

/** Housekeeping for this room: who has it, give it to someone, and any problem reported from the room. */
function HkSection({ room, readOnly, onDone }: { room: RackRoom; readOnly: boolean; onDone: (msg?: string) => void }) {
  const { t } = useTranslation();
  const board = useQuery({ queryKey: ['hk-board'], queryFn: () => api<HkBoard>('/hk/board'), staleTime: 15_000 });
  const [err, setErr] = useState('');
  const hk = board.data?.rooms.find(r => r.id === room.id);
  if (!hk || (hk.need === 'none' && !hk.assignee && !hk.issue)) return null;
  const post = async (path: string, body: unknown, msg: string) => {
    setErr('');
    try { await api(`/hk/rooms/${room.id}/${path}`, { method: 'POST', body }); void board.refetch(); onDone(msg); } catch (e) { setErr(errText(e)); }
  };
  return (
    <div className="flex flex-col gap-2 rounded-xl border border-line p-3.5">
      <p className="flex items-center gap-2 text-sm font-bold"><Icon name="sparkle" size={16} />{t('nav.hk')} · <span className="font-semibold text-muted">{t(`hk.need.${hk.need}`)}</span></p>
      {hk.startedAt && <p className="text-sm font-semibold text-vac">{t('hk.cleaningBy', { name: hk.assignee?.name, mins: Math.round((Date.now() - Date.parse(hk.startedAt)) / 60_000) })}</p>}
      {hk.need !== 'none' && <select aria-label={t('hk.giveTo', { room: room.number })} value={hk.assignee?.id ?? ''} disabled={readOnly}
        onChange={e => void post('assign', { userId: e.target.value || null }, e.target.value ? t('hk.given', { room: room.number, name: board.data!.staff.find(s => s.id === e.target.value)?.name }) : t('hk.taken', { room: room.number }))}
        className="min-h-10 rounded-lg border border-line bg-surface px-2 text-sm">
        <option value="">{t('hk.nobody')}</option>
        {board.data!.staff.map(s => <option key={s.id} value={s.id}>{s.name} ({s.open})</option>)}
      </select>}
      {hk.issue && <p className="flex flex-wrap items-center gap-2 text-sm font-semibold text-red"><Icon name="wrench" size={15} />{hk.issue}
        {!readOnly && <button type="button" className="text-xs font-semibold text-brand underline" onClick={() => void post('issue', { note: null }, t('hk.issueCleared', { room: room.number }))}>{t('hk.fixed')}</button>}</p>}
      {err && <Note tone="danger">{err}</Note>}
    </div>
  );
}
