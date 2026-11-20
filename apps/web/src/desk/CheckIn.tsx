/**
 * Walk-in check-in (design D4), one screen with a timer (target: under 60 s): phone → returning guest, ID proof
 * (Aadhaar QR scan, passport MRZ, or typed), register details and Form C, stay, advance, consent. Only masked ID
 * numbers are kept in memory, except a passport's (stored encrypted for Form C). ID photos upload after check-in.
 * The summary uses the same bill arithmetic as the server, so the total shown is the total charged.
 */
import {
  addDays, billFor, checkMobile, checkPersonName, checkText, daysBetween, MEAL_PLANS, nightsOf, normaliseMobile, PAY_MODES, PLAN_CHARGE, PLAN_NAMES, roomLineText, upiLink,
  type MealPlan, type PayMode,
} from '@pahuna/domain';
import { useQuery } from '@tanstack/react-query';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api, ApiError } from '../api';
import { fmtDayW, inr, inr2 } from '../format';
import { Icon } from '../ui/Icon';
import { FormField, PhoneInput, TextInput, useForm } from '../ui/form';
import { Button, Chip, errText, Field, Note, Seg, Stepper, useToast } from '../ui/kit';
import { Qr } from '../ui/Qr';
import { emptyId, IdCapture, type IdFill, type IdValue } from './IdCapture';
import { emptyFormC, emptyReg, RegisterDetails, registrationBody, type FormCDraft, type RegDraft } from './Registration';
import { CompanionList, CompanionSheet, companionSub, type CompanionDraft } from './Companions';
import { typeName, type Rack, type StayFacts } from './types';

type Advance = 'full' | 'half' | 'none';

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
  const [idv, setIdv] = useState<IdValue>(emptyId()), [reg, setReg] = useState<RegDraft>(emptyReg()), [formC, setFormC] = useState<FormCDraft>(emptyFormC());
  const toast = useToast();
  const [nights, setNights] = useState(arrival ? Math.max(1, daysBetween(rack.today, arrival.departure)) : 1);
  const [adults, setAdults] = useState(arrival?.adults ?? 2), [children, setChildren] = useState(arrival?.children ?? 0);
  const [plan, setPlan] = useState<MealPlan>(arrival?.plan ?? (plans.includes('CP') ? 'CP' : 'EP'));
  const [advance, setAdvance] = useState<Advance>(arrival ? 'none' : 'half'), [mode, setMode] = useState<PayMode>('upi');
  const [consent, setConsent] = useState(false), [marketing, setMarketing] = useState(false);
  // D-60: everyone else in the room, each with their own details (sent with the check-in, one transaction).
  const [people, setPeople] = useState<{ draft: CompanionDraft; body: unknown }[]>([]), [editing, setEditing] = useState<CompanionDraft | 'new' | null>(null);
  const [busy, setBusy] = useState(false), [err, setErr] = useState(''), [done, setDone] = useState<{ stayId: string; secs: number } | null>(null);
  const t0 = useRef(Date.now()), [now, setNow] = useState(Date.now());
  useEffect(() => { const i = setInterval(() => setNow(Date.now()), 500); return () => clearInterval(i); }, []);

  // A new room or plan brings its own price; the person can still change it.
  const listRate = arrival ? arrival.ratePaise : type?.rates[plan] ?? null;
  useEffect(() => { if (!arrival && type && type.rates[plan] == null) setPlan('EP'); }, [arrival, type, plan]);

  const mobile = normaliseMobile(phone);
  const f = useForm(), nameOk = checkPersonName(name), phoneOk = arrival ? null : checkMobile(phone), cityOk = checkText(city, 60);
  const returning = useQuery({ queryKey: ['guest', mobile], enabled: !!mobile, staleTime: 60_000,
    queryFn: () => api<{ name: string; city: string; stays: number; last_stay: string | null } | null>(`/desk/guests?phone=${mobile}`) });
  const found = returning.data && !name ? returning.data : null;

  const idMasked = idv.masked;
  /** A scanned Aadhaar QR or passport fills what is still empty (a booked guest's name stays as booked). */
  const onFill = (f: IdFill) => {
    if (f.name && !arrival && !name.trim()) setName(f.name);
    if (f.city && !city.trim()) setCity(f.city);
    setReg(r => ({ ...r, gender: f.gender ?? r.gender, birthYear: f.birthYear ? String(f.birthYear) : f.birthDate ? f.birthDate.slice(0, 4) : r.birthYear, careOf: f.careOf || r.careOf, address: f.address || r.address,
      nationality: f.nationality ?? r.nationality }));
    if (f.birthDate) setFormC(c => ({ ...c, birthDate: f.birthDate! }));
  };
  const regOut = registrationBody({ ...reg, comingFrom: reg.comingFrom || city.trim() }, formC);
  const foreignNeedsPassport = reg.nationality !== 'IND' && idv.type !== 'passport';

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
    !nameOk.ok ? t('checkin.missing.name') : null,
    phoneOk && !phoneOk.ok ? t('checkin.missing.phone') : null,
    !idMasked ? t('checkin.missing.id') : null,
    foreignNeedsPassport ? t('checkin.missing.passport') : regOut.problem ? t('checkin.missing.formC') : null,
    !consent ? t('checkin.missing.consent') : null,
  ].filter(Boolean) as string[];

  /** The checked fields first (focus goes to the first bad one), then what's still missing elsewhere on the screen. */
  const submit = () => { if (!busy) f.submit(() => (missing.length ? setErr(`${t('checkin.stillNeeded')}: ${missing.join(', ')}`) : save())); };
  const save = async () => {
    if (missing.length || !x || busy) return;
    setBusy(true); setErr('');
    try {
      const pay = advancePaise > 0 ? { mode, amountPaise: advancePaise } : null, consentBody = { registration: true, marketing };
      const idProof = { type: idv.type, masked: idMasked, ...(idv.qrToken ? { qrToken: idv.qrToken } : {}), ...(idv.passport ? { passport: idv.passport } : {}) };
      const r = arrival
        ? await api<{ stayId: string }>(`/desk/stays/${arrival.id}/check-in`, { method: 'POST', body: {
          roomId: x.id, guest: { name: nameOk.ok ? nameOk.value : name.trim(), city: city.trim() }, idProof, registration: regOut.body, adults, children, advance: pay, consent: consentBody, companions: people.map(p => p.body) } })
        : await api<{ stayId: string }>('/desk/walk-in', { method: 'POST', body: {
          roomId: x.id, guest: { name: nameOk.ok ? nameOk.value : name.trim(), phone: mobile, city: city.trim() }, idProof, registration: regOut.body,
          nights, adults, children, plan, advance: pay, consent: consentBody, companions: people.map(p => p.body) } });
      setDone({ stayId: r.stayId, secs: Math.round((Date.now() - t0.current) / 1000) });
      // ID photos go up after the guest is in: the check-in never waits for a slow upload.
      for (const p of idv.photos) {
        await api(`/guests/stays/${r.stayId}/id-image`, { method: 'POST', body: { side: p.side, jpegBase64: p.photo.jpegBase64 } })
          .catch(e => toast(`${t('checkin.photo.failed')}: ${errText(e)}`, 'error'));
      }
    } catch (e) { if (!f.fromServer(e)) setErr(e instanceof ApiError ? e.message : errText(e)); } finally { setBusy(false); }
  };

  const secs = Math.round(((done ? t0.current + done.secs * 1000 : now) - t0.current) / 1000);
  const timer = <span className={`num inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-sm font-extrabold ${secs <= 60 ? 'bg-vac-soft text-vac' : secs <= 90 ? 'bg-due-soft text-due' : 'bg-red-soft text-red'}`}>
    <Icon name="clock" size={15} />{Math.floor(secs / 60)}:{String(secs % 60).padStart(2, '0')}</span>;

  return (
    <div className="fixed inset-0 z-40 flex flex-col bg-bg" role="dialog" aria-modal="true" aria-label={t('checkin.title')}
      onKeyDown={e => { if ((e.target as HTMLElement).closest('[role=dialog]') !== e.currentTarget) return; // a sheet on top handles its own keys
        if (e.key === 'Escape') onClose(); if (e.key === 'Enter' && !done && (e.target as HTMLElement).tagName !== 'BUTTON') { e.preventDefault(); void submit(); } }}>
      <div className="flex items-center gap-3 border-b border-line bg-surface px-4 py-3">
        <button type="button" onClick={onClose} className="grid size-10 place-items-center rounded-lg hover:bg-surface-2" aria-label={t('common.cancel')}><Icon name="x" /></button>
        <h2 className="flex-1 truncate text-lg font-bold">{arrival ? t('checkin.titleArrival', { ref: arrival.ref }) : t('checkin.title')}{x && <> · {t('desk.room', { room: x.number })} <span className="text-sm font-medium text-muted">{type && typeName(type, lang)}</span></>}</h2>
        <span className="text-sm text-muted max-sm:hidden">{t('checkin.target')}</span>{timer}
      </div>

      {editing && <CompanionSheet initial={editing === 'new' ? undefined : editing} today={rack.today} onClose={() => setEditing(null)}
        onSave={(d, body) => { setPeople(ps => (ps.some(p => p.draft.key === d.key) ? ps.map(p => (p.draft.key === d.key ? { draft: d, body } : p)) : [...ps, { draft: d, body }])); setEditing(null); }} />}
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
                  <FormField form={f} name="guest.phone" label={t('checkin.phone')} hint={t('checkin.phoneHint')} check={phoneOk}>{p => <PhoneInput {...p} autoFocus={!arrival} disabled={!!arrival} value={phone} onValue={setPhone} autoComplete="off" />}</FormField>
                  <FormField form={f} name="guest.name" label={t('checkin.name')} check={nameOk}>{p => <TextInput {...p} value={name} onValue={setName} autoComplete="off" max={80} />}</FormField>
                  <FormField form={f} name="guest.city" label={t('checkin.city')} check={cityOk}>{p => <TextInput {...p} value={city} onValue={setCity} autoComplete="off" max={60} />}</FormField>
                </div>
                {found && <div className="mt-3 flex flex-wrap items-center gap-3 rounded-xl bg-brand-soft px-3.5 py-2.5 text-sm">
                  <Icon name="users" size={18} className="text-brand" /><span className="flex-1"><b>{t('checkin.returning')}</b> {found.name}{found.city && `, ${found.city}`} · {t('checkin.stays', { count: found.stays })}</span>
                  <Button className="!min-h-9" onClick={() => { setName(found.name); setCity(found.city); }}>{t('checkin.useDetails')}</Button></div>}
              </Section>

              <Section n={2} done={!!idMasked && !foreignNeedsPassport} title={t('checkin.idProof')}>
                <IdCapture value={idv} onChange={setIdv} onFill={onFill} today={rack.today} form={f} />
              </Section>

              <Section n={3} done={!regOut.problem && !foreignNeedsPassport} title={t('checkin.register')}>
                <RegisterDetails reg={reg} onReg={setReg} formC={formC} onFormC={setFormC} cityHint={city.trim()} form={f} today={rack.today} />
              </Section>

              <Section n={4} done={people.length > 0} title={t('companions.title')}>
                <p className="mb-3 text-sm text-muted">{t('companions.why')}</p>
                <CompanionList people={people.map(p => ({ key: p.draft.key, name: p.draft.name, sub: companionSub({ relation: p.draft.relation, ageGroup: p.draft.ageGroup, age: p.draft.age,
                    idLabel: p.draft.id.masked ? `${t(`id.${p.draft.id.type}`)} ${p.draft.id.masked}` : null }, t), warn: p.draft.nationality !== 'IND' ? t('companions.formCToo') : null }))}
                  onAdd={() => setEditing('new')} onRemove={k => setPeople(ps => ps.filter(p => p.draft.key !== k))} onEdit={k => setEditing(people.find(p => p.draft.key === k)!.draft)} />
                {adults + children < people.length + 1 && <div className="mt-3"><Note>{t('companions.countGrows', { count: people.length + 1 })}</Note></div>}
              </Section>

              <Section n={5} done title={t('desk.stay')}>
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

              <Section n={6} done title={t('checkin.advance')}>
                <div className="flex flex-wrap gap-3">
                  <Seg label={t('checkin.advance')} value={advance} onChange={setAdvance} options={[{ v: 'full', label: t('checkin.advFull') }, { v: 'half', label: '50%' }, { v: 'none', label: t('checkin.advNone') }]} />
                  {advancePaise > 0 && <Seg label={t('pay.mode')} value={mode} onChange={setMode} options={PAY_MODES.map(v => ({ v, label: t(`pay.${v}`) }))} />}
                </div>
                {advancePaise > 0 && mode === 'upi' && <UpiBox rack={rack} amount={advancePaise} note={`Room ${x?.number ?? ''} advance`} />}
              </Section>

              <Section n={7} done={consent} title={t('checkin.consent')}>
                <label className="flex cursor-pointer items-start gap-3"><input type="checkbox" checked={consent} onChange={e => setConsent(e.target.checked)} className="mt-1 size-5 accent-[var(--brand)]" /><span>{t(people.length ? 'checkin.consentTextAll' : 'checkin.consentText')}</span></label>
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
              <Button kind="primary" icon="key" className="mt-4 w-full !min-h-12 text-base" busy={busy} onClick={submit}>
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
export function UpiBox({ rack, amount, note, missing }: { rack: { upiVpa: string | null; payee: string }; amount: number; note: string; missing?: string }) {
  const { t } = useTranslation();
  if (!rack.upiVpa) return <div className="mt-3"><Note tone="warn">{missing ?? t('pay.noUpi')}</Note></div>;
  return (
    <div className="mt-3 flex items-center gap-4 rounded-xl bg-surface-2 p-3">
      <Qr text={upiLink(rack.upiVpa, rack.payee, amount, note)} size={112} label={t('pay.qrLabel', { amount: inr(amount) })} />
      <div><b className="num text-xl">{inr(amount)}</b><p className="text-sm text-muted">{t('pay.scan')}</p><p className="num text-xs text-muted">{rack.upiVpa}</p></div>
    </div>
  );
}
