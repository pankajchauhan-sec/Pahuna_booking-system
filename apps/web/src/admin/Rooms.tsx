/**
 * Admin → Rooms & rates (setup wizard steps "Rooms" and "Rates"; target: a 20-room hotel in under 30 minutes).
 * Room types with a price per meal plan (GST slab shown, never chosen), rooms added many at once ("101-108"),
 * and the desk's UPI ID and checkout time. Every change is in the audit log.
 */
import { HindiInput } from '../ui/HindiInput';
import { checkRupees, checkText, checkTime, checkUpi, DEFAULT_RULES, findRule, istDate, MEAL_PLANS, optional, parseRoomNumbers, PLAN_NAMES, ROOM_RATE_MAX_PAISE, UPI_VPA_RE, type Check, type MealPlan } from '@pahuna/domain';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api, type Me } from '../api';
import { inr, inr2, rupeesText } from '../format';
import { FormField, MoneyInput, TextInput, useForm } from '../ui/form';
import { Icon } from '../ui/Icon';
import { Button, errText, Field, Input, Note, Stepper, useToast } from '../ui/kit';

const rateCheck = (s: string) => checkRupees(s, { max: ROOM_RATE_MAX_PAISE });
const optionalRate = optional(rateCheck);
/** The desk's UPI ID: blank, or name@bank. */
import { AdminTabs } from './AdminTabs';

export interface SetupType { id: string; nameEn: string; nameHi: string; maxGuests: number; rooms: number; rates: Record<MealPlan, number | null> }
export interface SetupRoom { id: string; number: string; floor: string; typeId: string; oooReason: string | null; occupied: boolean }
export interface Setup { types: SetupType[]; rooms: SetupRoom[]; settings: { upiVpa: string | null; checkoutTime: string; hkInspect: boolean } }

const gstOn = (paise: number) => findRule(DEFAULT_RULES, 'accommodation', istDate(), paise, false).rateBp! / 100;

export function Rooms({ me }: { me: Me }) {
  const { t } = useTranslation();
  const setup = useQuery({ queryKey: ['setup-rooms'], queryFn: () => api<Setup>('/setup/rooms') });
  const qc = useQueryClient();
  const reload = () => { void qc.invalidateQueries({ queryKey: ['setup-rooms'] }); void qc.invalidateQueries({ queryKey: ['rack'] }); };
  const readOnly = me.access.mode === 'read_only';
  const d = setup.data;

  return (
    <div className="mx-auto max-w-6xl">
      <AdminTabs me={me} />
      <p className="mb-5 max-w-2xl text-muted">{t('rooms.sub')}</p>
      {setup.isPending && <p className="text-muted">{t('common.loading')}</p>}
      {setup.isError && <Note tone="danger">{errText(setup.error)}</Note>}
      {d && (
        <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,1fr)_320px]">
          <div className="flex flex-col gap-5">
            <Card n={1} title={t('rooms.typesTitle')} sub={t('rooms.typesSub')}>
              <div className="flex flex-col gap-3">
                {d.types.map(ty => <TypeRow key={ty.id} type={ty} readOnly={readOnly} onSaved={reload} />)}
                <TypeRow readOnly={readOnly} onSaved={reload} />
              </div>
            </Card>
            <Card n={2} title={t('rooms.roomsTitle')} sub={t('rooms.roomsSub')}>
              {d.types.length ? <AddRooms types={d.types} readOnly={readOnly} onAdded={reload} /> : <Note>{t('rooms.typeFirst')}</Note>}
              <div className="mt-5 flex flex-col gap-4">
                {d.types.map(ty => {
                  const list = d.rooms.filter(r => r.typeId === ty.id);
                  return <div key={ty.id}>
                    <p className="mb-2 font-semibold">{ty.nameEn} <span className="text-sm font-normal text-muted">· {t('rooms.count', { count: list.length })}</span></p>
                    <div className="flex flex-wrap gap-2">{list.length ? list.map(r => <RoomChip key={r.id} room={r} readOnly={readOnly} onRemoved={reload} />) : <span className="text-sm text-muted">—</span>}</div>
                  </div>;
                })}
              </div>
            </Card>
            <Card n={3} title={t('rooms.deskTitle')} sub={t('rooms.deskSub')}>
              <DeskSettings s={d.settings} readOnly={readOnly} onSaved={reload} />
            </Card>
          </div>
          <Preview types={d.types} />
        </div>
      )}
    </div>
  );
}

function Card({ n, title, sub, children }: { n: number; title: string; sub: string; children: React.ReactNode }) {
  return (
    <section className="rounded-2xl border border-line bg-surface p-5 shadow-card">
      <div className="mb-4 flex items-start gap-3"><span className="grid size-7 shrink-0 place-items-center rounded-full bg-brand-soft text-sm font-extrabold text-brand">{n}</span>
        <div><h2 className="text-lg font-bold">{title}</h2><p className="text-sm text-muted">{sub}</p></div></div>
      {children}
    </section>
  );
}

/** One room type: names, guests, three prices. Without `type` it is the "add a room type" row. */
export function TypeRow({ type, readOnly, onSaved }: { type?: SetupType; readOnly: boolean; onSaved: () => void }) {
  const { t, i18n } = useTranslation();
  const lang = i18n.language as 'en' | 'hi';
  const toText = (p: number | null | undefined) => (p == null ? '' : rupeesText(p));
  const [en, setEn] = useState(type?.nameEn ?? ''), [hi, setHi] = useState(type?.nameHi ?? ''), [max, setMax] = useState(type?.maxGuests ?? 2);
  const [rates, setRates] = useState<Record<MealPlan, string>>({ EP: toText(type?.rates.EP), CP: toText(type?.rates.CP), MAP: toText(type?.rates.MAP) });
  const [open, setOpen] = useState(!!type), [busy, setBusy] = useState(false), [err, setErr] = useState('');
  const toast = useToast();
  const f = useForm();
  const checks = { EP: rateCheck(rates.EP), CP: optionalRate(rates.CP), MAP: optionalRate(rates.MAP) } as Record<MealPlan, Check<number | ''>>;
  const paise = Object.fromEntries(MEAL_PLANS.map(p => { const c = checks[p]; return [p, c.ok && c.value !== '' ? c.value : null]; })) as Record<MealPlan, number | null>;
  const enOk = checkText(en, 40, 2), hiOk = checkText(hi, 40);
  const changed = !type || en !== type.nameEn || hi !== type.nameHi || max !== type.maxGuests || MEAL_PLANS.some(p => paise[p] !== type.rates[p]);

  const save = async () => {
    setBusy(true); setErr('');
    try {
      await api(type ? `/setup/room-types/${type.id}` : '/setup/room-types', { method: 'POST', body: { nameEn: en.trim(), nameHi: hi.trim(), maxGuests: max, rates: paise } });
      toast(t(type ? 'rooms.typeSaved' : 'rooms.typeAdded', { name: en.trim() }));
      if (!type) { setEn(''); setHi(''); setRates({ EP: '', CP: '', MAP: '' }); setOpen(false); }
      f.reset(); onSaved();
    } catch (e) { if (!f.fromServer(e)) setErr(errText(e)); } finally { setBusy(false); }
  };
  const remove = async () => {
    try { await api(`/setup/room-types/${type!.id}/remove`, { method: 'POST' }); toast(t('rooms.typeRemoved', { name: type!.nameEn })); onSaved(); }
    catch (e) { setErr(errText(e)); }
  };

  if (!open) return <Button icon="plus" className="self-start" disabled={readOnly} onClick={() => setOpen(true)}>{t('rooms.addType')}</Button>;
  return (
    <div className={`rounded-xl border p-4 ${type ? 'border-line' : 'border-dashed border-brand/50 bg-brand-soft/30'}`}>
      <div className="grid gap-3 md:grid-cols-[1fr_1fr_auto]">
        <FormField form={f} name="nameEn" label={t('rooms.nameEn')} check={enOk}>{p => <TextInput {...p} value={en} onValue={setEn} max={40} placeholder="Deluxe" autoComplete="off" disabled={readOnly} />}</FormField>
        <FormField form={f} name="nameHi" label={t('rooms.nameHi')} check={hiOk}>{p => <HindiInput {...p} from={en} value={hi} onValue={setHi} max={40} placeholder="डीलक्स" autoComplete="off" disabled={readOnly} />}</FormField>
        <div className="flex flex-col gap-1.5"><span className="text-sm font-semibold">{t('rooms.maxGuests')}</span><Stepper label={t('rooms.maxGuests')} value={max} min={1} max={12} onChange={setMax} /></div>
      </div>
      <div className="mt-3 grid gap-3 sm:grid-cols-3">
        {MEAL_PLANS.map(p => (
          <FormField key={p} form={f} name={`rates.${p}`} label={`${PLAN_NAMES[p][lang]}${p === 'EP' ? '' : ` (${t('rooms.optional')})`}`}
            hint={paise[p] ? <span className={gstOn(paise[p]!) > 5 ? 'font-semibold text-due' : ''}>GST {gstOn(paise[p]!)}%</span> : undefined} check={checks[p]}>
            {fp => <MoneyInput {...fp} value={rates[p]} onValue={v => setRates(r => ({ ...r, [p]: v }))} disabled={readOnly} />}
          </FormField>
        ))}
      </div>
      {MEAL_PLANS.some(p => paise[p] && gstOn(paise[p]!) > 5) && <div className="mt-3"><Note tone="warn">{t('rooms.highSlab')}</Note></div>}
      {err && <div className="mt-3"><Note tone="danger">{err}</Note></div>}
      {!readOnly && <div className="mt-3 flex flex-wrap items-center gap-2">
        {type && <span className="text-sm text-muted">{t('rooms.count', { count: type.rooms })}</span>}
        <span className="flex-1" />
        {type ? type.rooms === 0 && <Button kind="ghost" className="text-red" icon="trash" onClick={() => void remove()}>{t('rooms.removeType')}</Button>
          : <Button onClick={() => setOpen(false)}>{t('common.cancel')}</Button>}
        <Button kind={type ? 'secondary' : 'primary'} busy={busy} disabled={!changed} onClick={() => f.submit(save)}>{t(type ? 'rooms.save' : 'rooms.addTypeSubmit')}</Button>
      </div>}
      {type && changed && <p className="mt-2 text-xs text-muted">{t('rooms.priceNote')}</p>}
    </div>
  );
}

export function AddRooms({ types, readOnly, onAdded }: { types: SetupType[]; readOnly: boolean; onAdded: () => void }) {
  const { t } = useTranslation();
  const [numbers, setNumbers] = useState(''), [floor, setFloor] = useState(''), [typeId, setTypeId] = useState(types[0]!.id), [busy, setBusy] = useState(false), [err, setErr] = useState('');
  const toast = useToast();
  const f = useForm();
  const parsed = numbers.trim() ? parseRoomNumbers(numbers) : null;
  const numbersOk: Check = !parsed ? { ok: false, code: 'required' } : 'error' in parsed ? { ok: false, code: 'room_no' } : { ok: true, value: numbers };
  const floorOk = checkText(floor, 12);
  const go = async () => {
    setBusy(true); setErr('');
    try {
      const r = await api<{ added: string[] }>('/setup/rooms', { method: 'POST', body: { numbers, floor: floor.trim(), roomTypeId: typeId } });
      toast(t('rooms.added', { count: r.added.length })); setNumbers(''); f.reset(); onAdded();
    } catch (e) { if (!f.fromServer(e)) setErr(errText(e)); } finally { setBusy(false); }
  };
  const numbersErr = f.error('numbers', numbersOk);
  return (
    <form className="flex flex-col gap-3" noValidate onSubmit={e => { e.preventDefault(); f.submit(go); }}>
      <div className="grid gap-3 sm:grid-cols-[1fr_120px_1fr_auto] sm:items-start">
        {/* The parser's own words say exactly what is wrong ("101-99: the second number must be bigger"). */}
        <Field label={t('rooms.numbers')} error={parsed && 'error' in parsed ? parsed.error : numbersErr} hint={parsed && 'rooms' in parsed ? t('rooms.willAdd', { count: parsed.rooms.length, first: parsed.rooms[0], last: parsed.rooms.at(-1) }) : t('rooms.numbersHint')}>
          {(id, d) => <Input id={id} aria-describedby={d} {...f.bind('numbers')} value={numbers} onChange={e => setNumbers(e.target.value.slice(0, 400))} placeholder="101-108" autoComplete="off" autoCapitalize="characters" className="num" disabled={readOnly} />}</Field>
        <FormField form={f} name="floor" label={t('rooms.floor')} check={floorOk}>{p => <TextInput {...p} value={floor} onValue={setFloor} max={12} placeholder="1" autoComplete="off" disabled={readOnly} />}</FormField>
        <Field label={t('rooms.type')}>{id => <select id={id} value={typeId} onChange={e => setTypeId(e.target.value)} disabled={readOnly} className="min-h-11 rounded-lg border border-line bg-surface px-3">
          {types.map(ty => <option key={ty.id} value={ty.id}>{ty.nameEn}</option>)}</select>}</Field>
        <Button kind="primary" icon="plus" type="submit" className="sm:mt-7" busy={busy} disabled={readOnly}>{t('rooms.add')}</Button>
      </div>
      {err && <Note tone="danger">{err}</Note>}
    </form>
  );
}

export function RoomChip({ room, readOnly, onRemoved }: { room: SetupRoom; readOnly: boolean; onRemoved: () => void }) {
  const { t } = useTranslation();
  const toast = useToast();
  const remove = async () => {
    if (!window.confirm(t('rooms.removeRoomConfirm', { room: room.number }))) return;
    try { await api(`/setup/rooms/${room.id}`, { method: 'POST', body: { active: false } }); toast(t('rooms.roomRemoved', { room: room.number })); onRemoved(); }
    catch (e) { toast(errText(e), 'error'); }
  };
  return (
    <span className="num inline-flex items-center gap-1 rounded-full bg-surface-2 py-1 pl-3 pr-1 text-sm font-semibold" title={room.floor ? t('desk.floor', { floor: room.floor }) : undefined}>
      {room.number}
      {!readOnly && !room.occupied && <button type="button" onClick={() => void remove()} className="grid size-7 place-items-center rounded-full text-muted hover:bg-surface-3 hover:text-red" aria-label={t('rooms.removeRoom', { room: room.number })}><Icon name="x" size={14} /></button>}
      {room.occupied && <Icon name="user" size={14} className="mr-1.5 text-occ" />}
    </span>
  );
}

function DeskSettings({ s, readOnly, onSaved }: { s: Setup['settings']; readOnly: boolean; onSaved: () => void }) {
  const { t } = useTranslation();
  const [inspect, setInspect] = useState(s.hkInspect), [upi, setUpi] = useState(s.upiVpa ?? ''), [time, setTime] = useState(s.checkoutTime), [busy, setBusy] = useState(false), [err, setErr] = useState('');
  const toast = useToast();
  const f = useForm(), upiOk = optional(checkUpi)(upi), timeOk = checkTime(time);
  const go = async () => {
    setBusy(true); setErr('');
    try { await api('/setup/desk', { method: 'POST', body: { upiVpa: upi.trim() || null, checkoutTime: time, hkInspect: inspect } }); toast(t('rooms.deskSaved')); onSaved(); }
    catch (e) { if (!f.fromServer(e)) setErr(errText(e)); } finally { setBusy(false); }
  };
  return (
    <div className="flex flex-col gap-3">
      <div className="grid gap-3 sm:grid-cols-[1fr_160px]">
        <FormField form={f} name="upiVpa" label={t('rooms.upi')} hint={t('rooms.upiHint')} check={upiOk}>{p => <Input {...p} value={upi} onChange={e => setUpi(e.target.value.replace(/\s/g, '').slice(0, 120))} placeholder="hotelname@okaxis" autoComplete="off" autoCapitalize="none" spellCheck={false} disabled={readOnly} />}</FormField>
        <FormField form={f} name="checkoutTime" label={t('rooms.checkoutTime')} check={timeOk}>{p => <Input {...p} type="time" value={time} onChange={e => setTime(e.target.value)} disabled={readOnly} />}</FormField>
      </div>
      <label className="flex cursor-pointer items-start gap-3"><input type="checkbox" checked={inspect} disabled={readOnly} onChange={e => setInspect(e.target.checked)} className="mt-1 size-5 accent-[var(--brand)]" />
        <span><b>{t('rooms.inspect')}</b><span className="block text-sm text-muted">{t('rooms.inspectHint')}</span></span></label>
      {err && <Note tone="danger">{err}</Note>}
      {!readOnly && <Button className="self-end" busy={busy} disabled={(upi.trim() || null) === s.upiVpa && time === s.checkoutTime && inspect === s.hkInspect} onClick={() => f.submit(go)}>{t('rooms.save')}</Button>}
    </div>
  );
}

/** Live preview (design: every settings change shows its effect): what a guest pays for 2 nights. */
function Preview({ types }: { types: SetupType[] }) {
  const { t, i18n } = useTranslation();
  const lang = i18n.language as 'en' | 'hi';
  const [id, setId] = useState(types[0]?.id ?? ''), [plan, setPlan] = useState<MealPlan>('CP');
  const ty = types.find(x => x.id === id) ?? types[0];
  if (!ty) return null;
  const p = ty.rates[plan] != null ? plan : 'EP', rate = ty.rates[p]!, g = gstOn(rate), base = rate * 2, tax = Math.round(base * g / 100);
  return (
    <aside className="sticky top-0 flex flex-col gap-3 rounded-2xl border border-line bg-surface p-4 shadow-card">
      <p className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-muted"><Icon name="eye" size={14} />{t('rooms.preview')}</p>
      <select value={ty.id} onChange={e => setId(e.target.value)} aria-label={t('rooms.type')} className="min-h-10 rounded-lg border border-line bg-surface px-2">{types.map(x => <option key={x.id} value={x.id}>{x.nameEn}</option>)}</select>
      <select value={p} onChange={e => setPlan(e.target.value as MealPlan)} aria-label={t('checkin.plan')} className="min-h-10 rounded-lg border border-line bg-surface px-2">
        {MEAL_PLANS.filter(m => ty.rates[m] != null).map(m => <option key={m} value={m}>{PLAN_NAMES[m][lang]}</option>)}</select>
      <div className="text-[15px]">
        <div className="flex justify-between py-0.5"><span>2 × {inr(rate)}</span><span className="num">{inr(base)}</span></div>
        <div className="flex justify-between py-0.5"><span>GST {g}%</span><span className="num">{inr2(tax)}</span></div>
        <div className="mt-1 flex justify-between border-t border-line pt-1 font-bold"><span>{t('folio.total')}</span><span className="num">{inr(base + tax)}</span></div>
      </div>
      <p className="text-xs text-muted">{t('rooms.previewNote')}</p>
    </aside>
  );
}
