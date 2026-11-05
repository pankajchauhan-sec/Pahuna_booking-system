/**
 * Walk-in check-in (design D4), one screen with a timer (target: under 60 s): phone → returning guest, ID proof,
 * stay, advance, consent. Aadhaar is checked (Verhoeff) here and masked at once: only "XXXX XXXX 1234" is kept in
 * memory and sent. The summary uses the same bill arithmetic as the server, so the total shown is the total charged.
 */
import {
  addDays, billFor, daysBetween, isValidAadhaar, maskIdNumber, MEAL_PLANS, nightsOf, normaliseMobile, PAY_MODES, PLAN_CHARGE, PLAN_NAMES, roomLineText, upiLink,
  type IdType, type MealPlan, type PayMode,
} from '@pahuna/domain';
import { useQuery } from '@tanstack/react-query';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api, ApiError } from '../api';
import { fmtDayW, inr, inr2 } from '../format';
import { Icon } from '../ui/Icon';
import { Button, Chip, errText, Field, Input, Note, Seg, Stepper } from '../ui/kit';
import { Qr } from '../ui/Qr';
import { typeName, type Rack, type StayFacts } from './types';

type Advance = 'full' | 'half' | 'none';
const ID_TYPES: IdType[] = ['aadhaar', 'passport', 'driving_licence', 'voter_id'];

/**
 * `arrival`: a guest who booked. Name, phone, nights, meal plan and price come from the booking and can't change here;
 * the room can be any free room of the booked type; what they paid with the booking counts towards the bill.
 */
export function CheckIn({ rack, roomId, arrival, onClose, onFolio }: { rack: Rack; roomId: string | null; arrival?: StayFacts | null; onClose: () => void; onFolio: (stayId: string) => void }) {
  const { t, i18n } = useTranslation();
  const lang = i18n.language as 'en' | 'hi';
  const free = rack.rooms.filter(r => arrival
    ? r.typeId === arrival.typeId && (r.state === 'vac' || r.state === 'dirty' || r.arriving?.id === arrival.id)
    : r.state === 'vac' || r.state === 'dirty');
  const [room, setRoom] = useState(arrival?.roomId ?? roomId ?? free[0]?.id ?? '');
  const x = rack.rooms.find(r => r.id === room), type = rack.types.find(ty => ty.id === x?.typeId);
  const plans = MEAL_PLANS.filter(p => type?.rates[p] != null);

  const [phone, setPhone] = useState(arrival?.guest.phone ?? ''), [name, setName] = useState(arrival?.guest.name ?? ''), [city, setCity] = useState(arrival?.guest.city ?? '');
  const [idType, setIdType] = useState<IdType>('aadhaar'), [idRaw, setIdRaw] = useState(''), [masked, setMasked] = useState(''), [idBad, setIdBad] = useState(false);
  const [nights, setNights] = useState(arrival ? Math.max(1, daysBetween(rack.today, arrival.departure)) : 1);
  const [adults, setAdults] = useState(arrival?.adults ?? 2), [children, setChildren] = useState(arrival?.children ?? 0);
  const [plan, setPlan] = useState<MealPlan>(arrival?.plan ?? (plans.includes('CP') ? 'CP' : 'EP'));
  const [advance, setAdvance] = useState<Advance>(arrival ? 'none' : 'half'), [mode, setMode] = useState<PayMode>('upi');
  const [consent, setConsent] = useState(false), [marketing, setMarketing] = useState(false);
  const [busy, setBusy] = useState(false), [err, setErr] = useState(''), [done, setDone] = useState<{ stayId: string; secs: number } | null>(null);
  const t0 = useRef(Date.now()), [now, setNow] = useState(Date.now());
  useEffect(() => { const i = setInterval(() => setNow(Date.now()), 500); return () => clearInterval(i); }, []);

  // A new room or plan brings its own price; the person can still change it.
  const listRate = arrival ? arrival.ratePaise : type?.rates[plan] ?? null;
  useEffect(() => { if (!arrival && type && type.rates[plan] == null) setPlan('EP'); }, [arrival, type, plan]);

  const mobile = normaliseMobile(phone);
  const returning = useQuery({ queryKey: ['guest', mobile], enabled: !!mobile, staleTime: 60_000,
    queryFn: () => api<{ name: string; city: string; stays: number; last_stay: string | null } | null>(`/desk/guests?phone=${mobile}`) });
  const found = returning.data && !name ? returning.data : null;

  // Aadhaar: as soon as 12 digits pass the checksum, keep only the masked form.
  const onId = (v: string) => {
    if (masked) { setMasked(''); }
    if (idType === 'aadhaar') {
      const d = v.replace(/\D/g, '').slice(0, 12);
      setIdRaw(d.replace(/(\d{4})(?=\d)/g, '$1 '));
      if (d.length === 12) { if (isValidAadhaar(d)) { setMasked(maskIdNumber('aadhaar', d)); setIdRaw(''); setIdBad(false); } else setIdBad(true); }
      else setIdBad(false);
    } else { setIdRaw(v.toUpperCase().slice(0, 20)); setIdBad(false); }
  };
  const otherIdOk = idType !== 'aadhaar' && /^[A-Z0-9]{5,20}$/.test(idRaw.replace(/[\s-]/g, ''));
  const idMasked = idType === 'aadhaar' ? masked : otherIdOk ? maskIdNumber(idType, idRaw) : '';

  const ratePaise = listRate;
  const today = rack.today, departure = addDays(today, nights);
  const bill = useMemo(() => {
    if (!x || !type || !ratePaise) return null;
    const stay = { roomNumber: x.number, roomTypeName: type.nameEn, plan };
    return billFor(nightsOf(today, departure).map(d => ({ kind: 'charge' as const, chargeCode: PLAN_CHARGE[plan], description: roomLineText(stay), businessDate: d,
      quantity: 1, unitPaise: ratePaise, amountPaise: ratePaise, payMode: null, reversesId: null })), { stateCode: '05', regime: rack.regime, specifiedPremises: false });
  }, [x, type, ratePaise, plan, today, departure, rack.regime]);
  const paidBefore = arrival?.paidPaise ?? 0;
  const total = bill?.tax.totals.grandTotalPaise ?? 0, due = Math.max(0, total - paidBefore);
  const advancePaise = advance === 'full' ? due : advance === 'half' ? Math.round(due / 2 / 100) * 100 : 0;
  const gstRate = bill?.lines[0]?.rateBp;

  const missing = [
    !name.trim() || !/\p{L}.*\p{L}/u.test(name) ? t('checkin.missing.name') : null,
    !mobile ? t('checkin.missing.phone') : null,
    !idMasked ? t('checkin.missing.id') : null,
    !consent ? t('checkin.missing.consent') : null,
  ].filter(Boolean) as string[];

  const submit = async () => {
    if (missing.length || !x || busy) return;
    setBusy(true); setErr('');
    try {
      const pay = advancePaise > 0 ? { mode, amountPaise: advancePaise } : null, consentBody = { registration: true, marketing };
      const r = arrival
        ? await api<{ stayId: string }>(`/desk/stays/${arrival.id}/check-in`, { method: 'POST', body: {
          roomId: x.id, guest: { name: name.trim(), city: city.trim() }, idProof: { type: idType, masked: idMasked }, adults, children, advance: pay, consent: consentBody } })
        : await api<{ stayId: string }>('/desk/walk-in', { method: 'POST', body: {
          roomId: x.id, guest: { name: name.trim(), phone: mobile, city: city.trim() }, idProof: { type: idType, masked: idMasked },
          nights, adults, children, plan, advance: pay, consent: consentBody } });
      setDone({ stayId: r.stayId, secs: Math.round((Date.now() - t0.current) / 1000) });
    } catch (e) { setErr(e instanceof ApiError ? e.message : errText(e)); } finally { setBusy(false); }
  };

  const secs = Math.round(((done ? t0.current + done.secs * 1000 : now) - t0.current) / 1000);
  const timer = <span className={`num inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-sm font-extrabold ${secs <= 60 ? 'bg-vac-soft text-vac' : secs <= 90 ? 'bg-due-soft text-due' : 'bg-red-soft text-red'}`}>
    <Icon name="clock" size={15} />{Math.floor(secs / 60)}:{String(secs % 60).padStart(2, '0')}</span>;

  return (
    <div className="fixed inset-0 z-40 flex flex-col bg-bg" role="dialog" aria-modal="true" aria-label={t('checkin.title')}
      onKeyDown={e => { if (e.key === 'Escape') onClose(); if (e.key === 'Enter' && !done && (e.target as HTMLElement).tagName !== 'BUTTON') { e.preventDefault(); void submit(); } }}>
      <div className="flex items-center gap-3 border-b border-line bg-surface px-4 py-3">
        <button type="button" onClick={onClose} className="grid size-10 place-items-center rounded-lg hover:bg-surface-2" aria-label={t('common.cancel')}><Icon name="x" /></button>
        <h2 className="flex-1 truncate text-lg font-bold">{arrival ? t('checkin.titleArrival', { ref: arrival.ref }) : t('checkin.title')}{x && <> · {t('desk.room', { room: x.number })} <span className="text-sm font-medium text-muted">{type && typeName(type, lang)}</span></>}</h2>
        <span className="text-sm text-muted max-sm:hidden">{t('checkin.target')}</span>{timer}
      </div>

      {done ? (
        <div className="grid flex-1 place-items-center p-6">
          <div className="max-w-md rounded-2xl border border-line bg-surface p-8 text-center shadow-card">
            <div className="mx-auto mb-4 grid size-16 place-items-center rounded-full bg-vac-soft text-vac"><Icon name="check" size={32} /></div>
            <h1 className="text-2xl font-bold">{t('checkin.done', { room: x?.number })}</h1>
            <p className="mt-1 text-muted">{name} · {t('desk.nights', { count: nights })}</p>
            <p className="my-4">{timer} <span className="ml-1 text-sm text-muted">{t('checkin.timeTaken')}</span></p>
            <div className="flex flex-wrap justify-center gap-2"><Button icon="receipt" onClick={() => onFolio(done.stayId)}>{t('folio.open')}</Button>
              <Button kind="primary" onClick={onClose}>{t('checkin.backToRooms')}</Button></div>
          </div>
        </div>
      ) : (
        <div className="flex-1 overflow-y-auto p-4">
          <div className="mx-auto grid max-w-6xl items-start gap-4 lg:grid-cols-[minmax(0,1fr)_340px]">
            <div className="flex flex-col gap-3">
              {x?.state === 'dirty' && <Note tone="warn">{t('checkin.dirty')}</Note>}

              <Section n={1} done={!!mobile && name.trim().length > 1} title={t('desk.guest')}>
                <div className="grid gap-4 sm:grid-cols-2">
                  <Field label={t('checkin.phone')} hint={t('checkin.phoneHint')}>{(id, d) => <Input id={id} autoFocus={!arrival} disabled={!!arrival} aria-describedby={d} value={phone} onChange={e => setPhone(e.target.value)} inputMode="tel" autoComplete="off" placeholder="98370 12345" className="num" />}</Field>
                  <Field label={t('checkin.name')}>{id => <Input id={id} value={name} onChange={e => setName(e.target.value)} autoComplete="off" maxLength={80} />}</Field>
                  <Field label={t('checkin.city')}>{id => <Input id={id} value={city} onChange={e => setCity(e.target.value)} autoComplete="off" maxLength={60} />}</Field>
                </div>
                {found && <div className="mt-3 flex flex-wrap items-center gap-3 rounded-xl bg-brand-soft px-3.5 py-2.5 text-sm">
                  <Icon name="users" size={18} className="text-brand" /><span className="flex-1"><b>{t('checkin.returning')}</b> {found.name}{found.city && `, ${found.city}`} · {t('checkin.stays', { count: found.stays })}</span>
                  <Button className="!min-h-9" onClick={() => { setName(found.name); setCity(found.city); }}>{t('checkin.useDetails')}</Button></div>}
              </Section>

              <Section n={2} done={!!idMasked} title={t('checkin.idProof')}>
                <Seg label={t('checkin.idProof')} value={idType} onChange={v => { setIdType(v); setIdRaw(''); setMasked(''); setIdBad(false); }} options={ID_TYPES.map(v => ({ v, label: t(`id.${v}`) }))} />
                <div className="mt-3 max-w-sm">
                  <Field label={t(idType === 'aadhaar' ? 'checkin.aadhaar' : 'checkin.idNumber')} error={idBad ? t('checkin.aadhaarBad') : null}
                    hint={idType === 'aadhaar' ? (masked ? <span className="flex items-center gap-1.5 font-semibold text-vac"><Icon name="check" size={15} />{t('checkin.aadhaarOk')}</span> : t('checkin.aadhaarHint')) : t('checkin.idHint')}>
                    {(id, d) => <Input id={id} aria-describedby={d} value={masked || idRaw} onChange={e => onId(e.target.value)} onFocus={() => { if (masked) { setMasked(''); setIdRaw(''); } }}
                      inputMode={idType === 'aadhaar' ? 'numeric' : 'text'} autoComplete="off" invalid={idBad} className={`num text-lg tracking-wider ${masked ? 'border-vac' : ''}`}
                      placeholder={idType === 'aadhaar' ? '0000 0000 0000' : ''} />}
                  </Field>
                </div>
                <p className="mt-2 flex items-center gap-1.5 text-xs text-muted"><Icon name="lock" size={14} />{t('checkin.neverStored')}</p>
              </Section>

              <Section n={3} done title={t('desk.stay')}>
                <div className="flex flex-wrap items-end gap-5">
                  {free.length > 1 && <Field label={t('checkin.room')}>{id => (
                    <select id={id} value={room} onChange={e => setRoom(e.target.value)} className="min-h-11 rounded-lg border border-line bg-surface px-3">
                      {free.map(r => { const ty = rack.types.find(z => z.id === r.typeId); return <option key={r.id} value={r.id}>{r.number} · {ty ? typeName(ty, lang) : ''}{r.state === 'dirty' ? ` (${t('state.dirty')})` : ''}</option>; })}
                    </select>)}</Field>}
                  {arrival ? <p className="pb-2.5 text-sm"><span className="text-muted">{t('checkin.nights')}:</span> <b>{nights}</b></p>
                    : <div className="flex flex-col gap-1.5"><span className="text-sm font-semibold">{t('checkin.nights')}</span><Stepper label={t('checkin.nights')} value={nights} min={1} max={30} onChange={setNights} /></div>}
                  <div className="flex flex-col gap-1.5"><span className="text-sm font-semibold">{t('checkin.adults')}</span><Stepper label={t('checkin.adults')} value={adults} min={1} max={12} onChange={setAdults} /></div>
                  <div className="flex flex-col gap-1.5"><span className="text-sm font-semibold">{t('checkin.children')}</span><Stepper label={t('checkin.children')} value={children} min={0} max={12} onChange={setChildren} /></div>
                  <p className="pb-2.5 text-sm text-muted">{t('checkin.checkout')}: <b className="text-ink">{fmtDayW(departure, lang)}</b></p>
                </div>
                {type && adults + children > type.maxGuests && <div className="mt-3"><Note tone="warn">{t('checkin.overCapacity', { max: type.maxGuests })}</Note></div>}
                {!arrival && <div className="mt-4 flex flex-col gap-1.5"><span className="text-sm font-semibold">{t('checkin.plan')}</span>
                  <div className="flex flex-wrap gap-2">{plans.map(p => <Chip key={p} on={plan === p} onClick={() => setPlan(p)}>{PLAN_NAMES[p][lang]} <small className="font-medium text-muted">{inr(type!.rates[p]!)}</small></Chip>)}</div></div>}
                {listRate != null && <p className="mt-4 flex items-center gap-2 text-sm text-muted"><Icon name="lock" size={15} />
                  <span>{arrival && <>{PLAN_NAMES[plan][lang]} · </>}{t('checkin.price')}: <b className="num text-ink">{inr(listRate)}</b> · {t(arrival ? 'checkin.asBooked' : 'checkin.priceFixed')}</span></p>}
              </Section>

              <Section n={4} done title={t('checkin.advance')}>
                <div className="flex flex-wrap gap-3">
                  <Seg label={t('checkin.advance')} value={advance} onChange={setAdvance} options={[{ v: 'full', label: t('checkin.advFull') }, { v: 'half', label: '50%' }, { v: 'none', label: t('checkin.advNone') }]} />
                  {advancePaise > 0 && <Seg label={t('pay.mode')} value={mode} onChange={setMode} options={PAY_MODES.map(v => ({ v, label: t(`pay.${v}`) }))} />}
                </div>
                {advancePaise > 0 && mode === 'upi' && <UpiBox rack={rack} amount={advancePaise} note={`Room ${x?.number ?? ''} advance`} />}
              </Section>

              <Section n={5} done={consent} title={t('checkin.consent')}>
                <label className="flex cursor-pointer items-start gap-3"><input type="checkbox" checked={consent} onChange={e => setConsent(e.target.checked)} className="mt-1 size-5 accent-[var(--brand)]" /><span>{t('checkin.consentText')}</span></label>
                <label className="mt-3 flex cursor-pointer items-start gap-3 text-muted"><input type="checkbox" checked={marketing} onChange={e => setMarketing(e.target.checked)} className="mt-1 size-5 accent-[var(--brand)]" /><span>{t('checkin.marketing')}</span></label>
              </Section>
            </div>

            <aside className="sticky top-0 rounded-2xl border border-line bg-surface p-4 shadow-card">
              <h3 className="mb-2 font-bold">{t('checkin.summary')}</h3>
              {bill && <>
                <Line l={`${t('desk.room', { room: x?.number })} · ${nights} × ${inr(ratePaise!)}`} v={inr(bill.tax.totals.taxablePaise)} />
                {rack.regime === 'regular' && gstRate != null && <Line l={<>GST {gstRate / 100}% <span className="text-xs text-muted">({t(gstRate <= 500 ? 'checkin.slabLow' : 'checkin.slabHigh')})</span></>} v={inr2(bill.tax.totals.cgstPaise + bill.tax.totals.sgstPaise)} />}
                {bill.tax.totals.roundOffPaise !== 0 && <Line l={t('folio.roundOff')} v={inr2(bill.tax.totals.roundOffPaise)} />}
                <div className="my-1.5 border-t border-line" />
                <Line l={<b>{t('folio.total')}</b>} v={<b>{inr(total)}</b>} />
                {paidBefore > 0 && <Line l={t('checkin.paidBefore')} v={`− ${inr(paidBefore)}`} />}
                <Line l={`${t('checkin.advanceNow')} · ${t(`pay.${mode}`)}`} v={inr(advancePaise)} />
                <Line l={t('checkin.stillToCollect')} v={<b className={due - advancePaise > 0 ? 'text-due' : 'text-vac'}>{inr(Math.max(0, due - advancePaise))}</b>} />
              </>}
              {err && <div className="mt-3"><Note tone="danger">{err}</Note></div>}
              <Button kind="primary" icon="key" className="mt-4 w-full !min-h-12 text-base" busy={busy} disabled={missing.length > 0} onClick={() => void submit()}>
                {t('checkin.submit')}{advancePaise ? ` · ${inr(advancePaise)}` : ''}</Button>
              <p className="mt-2 text-sm text-muted">{missing.length ? <>{t('checkin.stillNeeded')}: <b className="text-due">{missing.join(', ')}</b></> : t('checkin.allSet')}</p>
            </aside>
          </div>
        </div>
      )}
    </div>
  );
}

function Section({ n, done, title, children }: { n: number; done: boolean; title: string; children: React.ReactNode }) {
  return (
    <section className="rounded-2xl border border-line bg-surface p-4">
      <div className="mb-3 flex items-center gap-2.5">
        <span className={`grid size-7 place-items-center rounded-full border text-xs font-extrabold ${done ? 'border-vac bg-vac text-white' : 'border-line bg-surface-2'}`}>{done ? <Icon name="check" size={14} /> : n}</span>
        <h3 className="font-bold">{title}</h3>
      </div>
      {children}
    </section>
  );
}
const Line = ({ l, v }: { l: React.ReactNode; v: React.ReactNode }) => <div className="flex justify-between gap-3 py-1 text-[15px]"><span>{l}</span><span className="num">{v}</span></div>;

/** The UPI QR with the amount filled in. Staff confirm on their own phone that the money arrived (no gateway yet). */
export function UpiBox({ rack, amount, note }: { rack: { upiVpa: string | null; payee: string }; amount: number; note: string }) {
  const { t } = useTranslation();
  if (!rack.upiVpa) return <div className="mt-3"><Note tone="warn">{t('pay.noUpi')}</Note></div>;
  return (
    <div className="mt-3 flex items-center gap-4 rounded-xl bg-surface-2 p-3">
      <Qr text={upiLink(rack.upiVpa, rack.payee, amount, note)} size={112} label={t('pay.qrLabel', { amount: inr(amount) })} />
      <div><b className="num text-xl">{inr(amount)}</b><p className="text-sm text-muted">{t('pay.scan')}</p><p className="num text-xs text-muted">{rack.upiVpa}</p></div>
    </div>
  );
}
