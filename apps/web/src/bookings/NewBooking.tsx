/**
 * New booking or hold (design D7): dates → rooms by type (free count shown live, price from Rooms & rates) → guest →
 * source → hold or advance. A booking can be for several rooms (a family or a group): one booking, one room per line.
 */
import {
  addDays, BOOKING_SOURCES, billFor, checkDate, checkMobile, checkPersonName, checkRupees, checkStayDates, checkText, MEAL_PLANS, nightsOf, normaliseMobile, optional, PAY_MODES, PLAN_CHARGE, PLAN_NAMES, type BookingSource, type MealPlan, type PayMode, type Regime,
} from '@pahuna/domain';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api } from '../api';
import { UpiBox } from '../desk/CheckIn';
import { typeName, type RoomType } from '../desk/types';
import { fmtDayW, inr } from '../format';
import { Icon } from '../ui/Icon';
import { FormField, MoneyInput, PhoneInput, TextInput, useForm } from '../ui/form';
import { Button, Chip, errText, Field, Input, Modal, Note, Seg, Stepper } from '../ui/kit';

export interface NewBookingSeed { arrival?: string; typeId?: string; roomId?: string; roomNumber?: string }
type Line = { typeId: string; plan: MealPlan; count: number; adults: number; roomId: string | null; roomNumber: string | null };
type Keep = 'confirm' | '2' | '6' | '24';
const SOURCES = BOOKING_SOURCES.filter(s => s !== 'walk_in');

export function NewBooking({ seed, today, types, regime, onClose, onDone }: { seed: NewBookingSeed; today: string; types: RoomType[]; regime: Regime; onClose: () => void; onDone: (ref: number, bookingId: string) => void }) {
  const { t, i18n } = useTranslation();
  const lang = i18n.language as 'en' | 'hi';
  const firstType = types.find(x => x.id === seed.typeId) ?? types[0]!;
  const [arrival, setArrival] = useState(seed.arrival ?? today), [nights, setNights] = useState(1);
  const [lines, setLines] = useState<Line[]>([{ typeId: firstType.id, plan: firstType.rates.CP != null ? 'CP' : 'EP', count: 1, adults: 2, roomId: seed.roomId ?? null, roomNumber: seed.roomNumber ?? null }]);
  const [phone, setPhone] = useState(''), [name, setName] = useState(''), [city, setCity] = useState('');
  const [source, setSource] = useState<BookingSource>('phone'), [otaRef, setOtaRef] = useState(''), [note, setNote] = useState('');
  const [keep, setKeep] = useState<Keep>('confirm'), [advance, setAdvance] = useState(''), [mode, setMode] = useState<PayMode>('upi');
  const [busy, setBusy] = useState(false), [err, setErr] = useState('');

  const avail = useQuery({ queryKey: ['availability', arrival, nights], queryFn: () => api<{ free: Record<string, number> }>(`/bookings/availability?arrival=${arrival}&nights=${nights}`) });
  const mobile = normaliseMobile(phone);
  const returning = useQuery({ queryKey: ['guest', mobile], enabled: !!mobile, staleTime: 60_000,
    queryFn: () => api<{ name: string; city: string; stays: number } | null>(`/desk/guests?phone=${mobile}`) });
  const found = returning.data && !name ? returning.data : null;

  const set = (i: number, patch: Partial<Line>) => setLines(ls => ls.map((l, j) => (j === i ? { ...l, ...patch } : l)));
  const nightsList = nightsOf(arrival, addDays(arrival, nights));
  const totals = lines.map(l => {
    const ty = types.find(x => x.id === l.typeId)!, rate = ty.rates[l.plan] ?? 0;
    const one = billFor(nightsList.map(d => ({ kind: 'charge' as const, chargeCode: PLAN_CHARGE[l.plan], description: ty.nameEn, businessDate: d, quantity: 1, unitPaise: rate, amountPaise: rate,
      payMode: null, reversesId: null })), { stateCode: '05', regime, specifiedPremises: false }).tax.totals.grandTotalPaise;
    return one * l.count;
  });
  const f = useForm();
  const arrivalOk = checkDate(arrival), datesOk = arrivalOk.ok && arrival < today ? { ok: false as const, code: 'date_past' as const } : arrivalOk.ok ? checkStayDates(arrival, addDays(arrival, nights), 30) : arrivalOk;
  const phoneOk = checkMobile(phone), nameOk = checkPersonName(name), cityOk = checkText(city, 60);
  const otaOk = source === 'ota' ? checkText(otaRef, 40, 1) : null, noteOk = checkText(note, 300);
  const advOk = keep === 'confirm' ? optional(s => checkRupees(s))(advance) : null;
  const total = totals.reduce((a, b) => a + b, 0), advPaise = advOk?.ok && advOk.value ? advOk.value : null;
  const want = new Map<string, number>();
  for (const l of lines) want.set(l.typeId, (want.get(l.typeId) ?? 0) + l.count);
  const short = avail.data ? [...want].find(([ty, n]) => (avail.data.free[ty] ?? 0) < n) : undefined;
  const missing = [
    !nameOk.ok ? t('checkin.missing.name') : null,
    !phoneOk.ok ? t('checkin.missing.phone') : null,
    otaOk && !otaOk.ok ? t('booking.otaRef') : null,
    short ? t('booking.notFree') : null,
    advOk && !advOk.ok ? t('booking.advance') : null,
  ].filter(Boolean) as string[];

  const save = async () => {
    if (short || busy || !nameOk.ok || !phoneOk.ok) return;
    setBusy(true); setErr('');
    try {
      const r = await api<{ ref: number; bookingId: string }>('/bookings', { method: 'POST', body: {
        guest: { name: nameOk.value, phone: phoneOk.value, city: city.trim() }, arrival, nights, source, otaRef: otaRef.trim(), note: note.trim(),
        rooms: lines.map(l => ({ roomTypeId: l.typeId, plan: l.plan, count: l.count, adults: l.adults, roomId: l.roomId })),
        holdHours: keep === 'confirm' ? null : Number(keep), advance: advPaise ? { mode, amountPaise: advPaise } : null } });
      onDone(r.ref, r.bookingId);
    } catch (e) { if (!f.fromServer(e)) setErr(errText(e)); void avail.refetch(); } finally { setBusy(false); }
  };
  const submit = () => f.submit(save);

  return (
    <Modal wide="xl" title={t('tape.new')} onClose={onClose}
      footer={<><span className="mr-auto text-sm text-muted">{missing.length ? <>{t('checkin.stillNeeded')}: <b className="text-due">{missing.join(', ')}</b></> : <>{t('folio.total')}: <b className="num text-ink">{inr(total)}</b></>}</span>
        <Button onClick={onClose}>{t('common.cancel')}</Button>
        <Button kind="primary" busy={busy} disabled={!!short} onClick={() => submit()}>
          {keep === 'confirm' ? t('booking.book', { amount: inr(total) }) : t('booking.holdFor', { hours: keep })}</Button></>}>
      <div className="flex flex-col gap-5">
        <section className="flex flex-wrap items-end gap-4">
          <FormField form={f} name="arrival" label={t('booking.arrival')} check={datesOk}>{p => <Input {...p} type="date" min={today} max={addDays(today, 730)} value={arrival} onChange={e => e.target.value && setArrival(e.target.value)} className="w-44" />}</FormField>
          <div className="flex gap-1.5 pb-0.5">{[0, 1].map(n => <Chip key={n} on={arrival === addDays(today, n)} onClick={() => setArrival(addDays(today, n))}>{t(n ? 'booking.tomorrow' : 'billing.today')}</Chip>)}</div>
          <div className="flex flex-col gap-1.5"><span className="text-sm font-semibold">{t('checkin.nights')}</span><Stepper label={t('checkin.nights')} value={nights} min={1} max={30} onChange={setNights} /></div>
          <p className="pb-2.5 text-sm text-muted">{fmtDayW(arrival, lang)} → <b className="text-ink">{fmtDayW(addDays(arrival, nights), lang)}</b></p>
        </section>

        <section className="flex flex-col gap-3">
          <h3 className="font-bold">{t('booking.rooms')}</h3>
          {lines.map((l, i) => {
            const ty = types.find(x => x.id === l.typeId)!, free = avail.data?.free[l.typeId];
            return (
              <div key={i} className="flex flex-col gap-3 rounded-xl border border-line p-3.5">
                <div className="flex flex-wrap items-end gap-3">
                  <Field label={t('rooms.type')}>{id => (
                    <select id={id} value={l.typeId} disabled={!!l.roomId} onChange={e => { const nt = types.find(x => x.id === e.target.value)!; set(i, { typeId: nt.id, plan: nt.rates[l.plan] != null ? l.plan : 'EP' }); }}
                      className="min-h-11 rounded-lg border border-line bg-surface px-3">
                      {types.map(x => <option key={x.id} value={x.id}>{typeName(x, lang)} · {t('booking.freeCount', { count: avail.data?.free[x.id] ?? 0 })}</option>)}</select>)}</Field>
                  {l.roomId ? <span className="flex min-h-11 items-center gap-2 rounded-lg bg-surface-2 px-3 text-sm font-semibold">{t('desk.room', { room: l.roomNumber })}
                    <button type="button" className="grid size-7 place-items-center rounded-full hover:bg-surface-3" aria-label={t('booking.anyRoom')} onClick={() => set(i, { roomId: null, roomNumber: null })}><Icon name="x" size={14} /></button></span>
                    : <div className="flex flex-col gap-1.5"><span className="text-sm font-semibold">{t('booking.howMany')}</span><Stepper label={t('booking.howMany')} value={l.count} min={1} max={20} onChange={n => set(i, { count: n })} /></div>}
                  <div className="flex flex-col gap-1.5"><span className="text-sm font-semibold">{t('booking.adultsEach')}</span><Stepper label={t('booking.adultsEach')} value={l.adults} min={1} max={12} onChange={n => set(i, { adults: n })} /></div>
                  <span className={`pb-2.5 text-sm font-semibold ${free === undefined ? 'text-muted' : free >= l.count ? 'text-vac' : 'text-red'}`}>{free === undefined ? '…' : t('booking.freeCount', { count: free })}</span>
                  {lines.length > 1 && <button type="button" className="mb-1 ml-auto grid size-10 place-items-center rounded-lg text-muted hover:bg-surface-2 hover:text-red" aria-label={t('booking.removeLine')} onClick={() => setLines(ls => ls.filter((_, j) => j !== i))}><Icon name="trash" size={17} /></button>}
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {MEAL_PLANS.filter(p => ty.rates[p] != null).map(p => <Chip key={p} on={l.plan === p} onClick={() => set(i, { plan: p })}>{PLAN_NAMES[p][lang]} <small className="font-medium text-muted">{inr(ty.rates[p]!)}</small></Chip>)}
                  <span className="num ml-auto text-sm">{t('booking.lineTotal', { amount: inr(totals[i]!) })}</span>
                </div>
              </div>
            );
          })}
          {!seed.roomId && <Button icon="plus" className="self-start" onClick={() => setLines(ls => [...ls, { ...ls[ls.length - 1]!, count: 1, roomId: null, roomNumber: null }])}>{t('booking.addType')}</Button>}
          {short && <Note tone="warn">{t('booking.short', { type: typeName(types.find(x => x.id === short[0])!, lang), count: avail.data!.free[short[0]] ?? 0 })}</Note>}
        </section>

        <section className="flex flex-col gap-3">
          <h3 className="font-bold">{t('desk.guest')}</h3>
          <div className="grid gap-3 sm:grid-cols-3">
            <FormField form={f} name="guest.phone" label={t('checkin.phone')} check={phoneOk}>{p => <PhoneInput {...p} value={phone} onValue={setPhone} autoFocus autoComplete="off" />}</FormField>
            <FormField form={f} name="guest.name" label={t('checkin.name')} check={nameOk}>{p => <TextInput {...p} value={name} onValue={setName} max={80} autoComplete="off" />}</FormField>
            <FormField form={f} name="guest.city" label={t('checkin.city')} check={cityOk}>{p => <TextInput {...p} value={city} onValue={setCity} max={60} autoComplete="off" />}</FormField>
          </div>
          {found && <div className="flex flex-wrap items-center gap-3 rounded-xl bg-brand-soft px-3.5 py-2.5 text-sm">
            <Icon name="users" size={18} className="text-brand" /><span className="flex-1"><b>{t('checkin.returning')}</b> {found.name}{found.city && `, ${found.city}`}</span>
            <Button className="!min-h-9" onClick={() => { setName(found.name); setCity(found.city); }}>{t('checkin.useDetails')}</Button></div>}
          <div className="flex flex-wrap items-end gap-3">
            <div className="flex flex-col gap-1.5"><span className="text-sm font-semibold">{t('booking.source')}</span>
              <Seg label={t('booking.source')} value={source} onChange={setSource} options={SOURCES.map(v => ({ v, label: t(`booking.sources.${v}`) }))} /></div>
            {source === 'ota' && <div className="w-48"><FormField form={f} name="otaRef" label={t('booking.otaRef')} check={otaOk}>{p => <TextInput {...p} value={otaRef} onValue={setOtaRef} max={40} autoComplete="off" placeholder="BDC-123456" />}</FormField></div>}
          </div>
          <FormField form={f} name="note" label={t('booking.note')} check={noteOk}>{p => <TextInput {...p} value={note} onValue={setNote} max={300} autoComplete="off" placeholder={t('booking.notePlaceholder')} />}</FormField>
        </section>

        <section className="flex flex-col gap-3">
          <h3 className="font-bold">{t('booking.keepOrPay')}</h3>
          <Seg label={t('booking.keepOrPay')} value={keep} onChange={setKeep} options={[{ v: 'confirm', label: t('booking.confirmed') }, ...(['2', '6', '24'] as const).map(v => ({ v, label: t('booking.holdHours', { hours: v }) }))]} />
          {keep === 'confirm' ? <div className="flex flex-wrap items-end gap-3">
            <div className="w-40"><FormField form={f} name="advance.amountPaise" label={t('booking.advance')} check={advOk}>{p => <MoneyInput {...p} value={advance} onValue={setAdvance} />}</FormField></div>
            {advPaise ? <Seg label={t('pay.mode')} value={mode} onChange={setMode} options={PAY_MODES.map(v => ({ v, label: t(`pay.${v}`) }))} /> : null}
          </div> : <p className="text-sm text-muted">{t('booking.holdNote', { hours: keep })}</p>}
          {advPaise && mode === 'upi' ? <UpiRack amount={advPaise} /> : null}
        </section>
        {err && <Note tone="danger">{err}</Note>}
      </div>
    </Modal>
  );
}

/** The UPI QR needs the hotel's UPI ID, which the rack already has. */
function UpiRack({ amount }: { amount: number }) {
  const rack = useQuery({ queryKey: ['rack'], queryFn: () => api<{ upiVpa: string | null; payee: string }>('/desk/rack'), staleTime: 60_000 });
  return rack.data ? <UpiBox rack={rack.data} amount={amount} note="Booking advance" /> : null;
}
