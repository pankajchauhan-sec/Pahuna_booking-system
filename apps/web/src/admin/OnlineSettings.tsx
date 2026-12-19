/**
 * Admin → Online orders (add-on, D-124), for the owner.
 *   Taking orders: on or paused, the hours, which outlet's menu, delivery charge and minimum order, the buildings
 *   customers pick from (an IT park's towers, nearby offices), the restaurant's WhatsApp number and a short note.
 *   Menu: which dishes show online (sold out today is marked at the counter, as always, and greys out online too).
 *   The order link and a QR poster to print for building lobbies and office desks.
 *   Free WhatsApp Business setup: the steps that make the restaurant's own WhatsApp work for online orders.
 */
import { checkText, ONLINE_MAX_BUILDINGS, optional, checkMobile } from '@pahuna/domain';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { api, type Me } from '../api';
import { AdminTabs } from './AdminTabs';
import { inr, rupeesText, toPaise } from '../format';
import { FormField, MoneyInput, PhoneInput, useForm } from '../ui/form';
import { Icon } from '../ui/Icon';
import { Qr } from '../ui/Qr';
import { Button, errText, Field, Input, Note, useToast } from '../ui/kit';

interface Settings { open: boolean; outletId: string | null; minPaise: number; deliveryPaise: number; buildings: string[]; from: string; to: string; whatsapp: string; note: string }
interface Data {
  on: boolean; settings: Settings; orderUrl: string | null; maxBuildings: number; outlets: { id: string; nameEn: string }[];
  items: { id: string; nameEn: string; pricePaise: number; veg: boolean; available: boolean; online: boolean; category: string; outletId: string }[];
}
const box = 'rounded-2xl border border-line bg-surface p-4 shadow-card sm:p-5';

export function OnlineSettings({ me }: { me: Me }) {
  const { t } = useTranslation();
  const q = useQuery({ queryKey: ['online-settings'], queryFn: () => api<Data>('/online-orders/settings') });
  return (
    <div className="mx-auto max-w-5xl">
      <AdminTabs me={me} />
      {q.isPending ? <p className="text-muted">{t('common.loading')}</p> : q.isError ? <Note tone="danger">{errText(q.error)}</Note>
        : !q.data.on ? <div className={box}><h2 className="mb-2 text-lg font-bold">{t('online.set.title')}</h2><p className="mb-3">{t('online.set.what')}</p><Note>{t('online.set.addOn')}</Note></div>
        : <div className="flex flex-col gap-5">
            <SettingsForm d={q.data} readOnly={me.access.mode === 'read_only'} />
            <Poster d={q.data} shop={me.property.name} />
            <MenuOnline d={q.data} readOnly={me.access.mode === 'read_only'} />
            <WhatsAppGuide url={q.data.orderUrl} />
          </div>}
    </div>
  );
}

function SettingsForm({ d, readOnly }: { d: Data; readOnly: boolean }) {
  const { t } = useTranslation();
  const toast = useToast(), qc = useQueryClient(), f = useForm();
  const s = d.settings;
  const [open, setOpen] = useState(s.open), [outletId, setOutletId] = useState(s.outletId ?? d.outlets[0]?.id ?? null);
  const [from, setFrom] = useState(s.from), [to, setTo] = useState(s.to);
  const [delivery, setDelivery] = useState(s.deliveryPaise ? rupeesText(s.deliveryPaise) : ''), [min, setMin] = useState(s.minPaise ? rupeesText(s.minPaise) : '');
  const [whatsapp, setWhatsapp] = useState(s.whatsapp), [note, setNote] = useState(s.note), [buildings, setBuildings] = useState(s.buildings.join('\n'));
  const [busy, setBusy] = useState(false);
  const list = buildings.split('\n').map(b => b.trim()).filter(Boolean);
  const tooMany = list.length > ONLINE_MAX_BUILDINGS, badName = list.find(b => b.length < 2 || b.length > 60);

  const save = async () => {
    setBusy(true);
    try {
      await api('/online-orders/settings', { method: 'POST', body: { open, outletId, from, to, deliveryPaise: toPaise(delivery || '0') ?? 0, minPaise: toPaise(min || '0') ?? 0,
        whatsapp, note, buildings: list } });
      toast(t('online.set.saved'));
      await Promise.all([qc.invalidateQueries({ queryKey: ['online-settings'] }), qc.invalidateQueries({ queryKey: ['online-orders'] })]);
    } catch (e) { if (!f.fromServer(e)) toast(errText(e), 'error'); } finally { setBusy(false); }
  };

  return (
    <section className={box}>
      <h2 className="mb-1 text-lg font-bold">{t('online.set.title')}</h2>
      <p className="mb-4 text-sm text-muted">{t('online.set.sub')}</p>
      <label className="mb-4 flex cursor-pointer items-center gap-3 rounded-xl border border-line p-3">
        <input type="checkbox" checked={open} disabled={readOnly} onChange={e => setOpen(e.target.checked)} className="size-5 accent-[var(--color-brand)]" />
        <span><b className="block">{t('online.set.open')}</b><small className="text-muted">{t('online.set.openHint')}</small></span>
      </label>
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {d.outlets.length > 1 && <Field label={t('online.set.outlet')}>{id => <select id={id} value={outletId ?? ''} disabled={readOnly} onChange={e => setOutletId(e.target.value)}
          className="min-h-11 w-full rounded-lg border border-line bg-surface px-3">{d.outlets.map(o => <option key={o.id} value={o.id}>{o.nameEn}</option>)}</select>}</Field>}
        <Field label={t('online.set.from')}>{id => <Input id={id} type="time" value={from} disabled={readOnly} onChange={e => setFrom(e.target.value)} />}</Field>
        <Field label={t('online.set.to')} hint={t('online.set.toHint')}>{id => <Input id={id} type="time" value={to} disabled={readOnly} onChange={e => setTo(e.target.value)} />}</Field>
        <Field label={t('online.set.delivery')} hint={t('online.set.deliveryHint')}>{id => <MoneyInput id={id} value={delivery} disabled={readOnly} onValue={setDelivery} placeholder="0" />}</Field>
        <Field label={t('online.set.min')} hint={t('online.set.minHint')}>{id => <MoneyInput id={id} value={min} disabled={readOnly} onValue={setMin} placeholder="0" />}</Field>
        <FormField form={f} name="whatsapp" label={t('online.set.whatsapp')} hint={t('online.set.whatsappHint')} check={optional(checkMobile)(whatsapp)}>
          {p => <PhoneInput {...p} value={whatsapp} disabled={readOnly} onValue={setWhatsapp} />}</FormField>
      </div>
      <div className="mt-4 grid gap-4 lg:grid-cols-2">
        <Field label={t('online.set.buildings')} hint={t('online.set.buildingsHint', { max: ONLINE_MAX_BUILDINGS })} error={tooMany ? t('online.set.tooMany', { max: ONLINE_MAX_BUILDINGS }) : badName ? t('online.set.badBuilding') : null}>
          {id => <textarea id={id} rows={6} value={buildings} disabled={readOnly} onChange={e => setBuildings(e.target.value)} placeholder={t('online.set.buildingsPh')}
            className="w-full rounded-lg border border-line bg-surface p-3" />}</Field>
        <FormField form={f} name="note" label={t('online.set.note')} hint={t('online.set.noteHint')} check={checkText(note, 200)}>
          {p => <textarea {...p} rows={6} value={note} maxLength={200} disabled={readOnly} onChange={e => setNote(e.target.value)} placeholder={t('online.set.notePh')}
            className="w-full rounded-lg border border-line bg-surface p-3" />}</FormField>
      </div>
      {!readOnly && <Button kind="primary" className="mt-4" busy={busy} disabled={tooMany || !!badName} onClick={() => f.submit(save)}>{t('common.save')}</Button>}
    </section>
  );
}

function Poster({ d, shop }: { d: Data; shop: string }) {
  const { t } = useTranslation();
  const toast = useToast();
  const [printing, setPrinting] = useState(false);
  useEffect(() => {
    if (!printing) return;
    const done = () => setPrinting(false);
    window.addEventListener('afterprint', done);
    const id = setTimeout(() => window.print(), 50);
    return () => { clearTimeout(id); window.removeEventListener('afterprint', done); };
  }, [printing]);
  return (
    <section className={box}>
      <h2 className="mb-1 text-lg font-bold">{t('online.set.linkTitle')}</h2>
      {!d.orderUrl ? <Note tone="warn">{t('online.set.noLink')}</Note> : (
        <div className="flex flex-wrap items-center gap-5">
          <Qr text={d.orderUrl} size={150} label={t('online.set.qrLabel')} />
          <div className="min-w-0 flex-1">
            <p className="mb-2 text-sm text-muted">{t('online.set.linkSub')}</p>
            <code className="block break-all rounded-lg bg-surface-2 p-2.5 text-sm">{d.orderUrl}</code>
            <div className="mt-3 flex flex-wrap gap-2">
              <Button icon="copy" onClick={() => void navigator.clipboard?.writeText(d.orderUrl!).then(() => toast(t('online.copied')))}>{t('online.copyLink')}</Button>
              <Button icon="print" onClick={() => setPrinting(true)}>{t('online.set.printPoster')}</Button>
              <a className="inline-flex min-h-11 items-center gap-1.5 rounded-xl border border-line px-4 font-semibold" href={d.orderUrl} target="_blank" rel="noreferrer"><Icon name="eye" size={16} />{t('online.set.preview')}</a>
            </div>
          </div>
        </div>)}
      {printing && d.orderUrl && createPortal(
        <div className="paper mx-auto flex flex-col items-center p-10 text-center text-[#11142B]" style={{ width: '180mm' }}>
          <p className="text-2xl font-semibold">{t('online.poster.top')}</p>
          <h1 className="my-3 text-5xl font-extrabold">{shop}</h1>
          <p className="mb-6 text-xl">{t('online.poster.sub')}</p>
          <Qr text={d.orderUrl} size={420} label={t('online.set.qrLabel')} />
          <p className="mt-6 text-2xl font-bold">{t('online.poster.scan')}</p>
          <p className="mt-2 text-lg">{t('online.poster.steps')}</p>
          <p className="mt-4 break-all text-base">{d.orderUrl}</p>
          {d.settings.whatsapp && <p className="mt-2 text-lg">{t('online.poster.call', { phone: `${d.settings.whatsapp.slice(0, 5)} ${d.settings.whatsapp.slice(5)}` })}</p>}
        </div>, document.getElementById('print-root')!)}
    </section>
  );
}

function MenuOnline({ d, readOnly }: { d: Data; readOnly: boolean }) {
  const { t } = useTranslation();
  const toast = useToast(), qc = useQueryClient();
  const [busy, setBusy] = useState('');
  const outlet = d.settings.outletId ?? d.outlets[0]?.id;
  const items = d.items.filter(i => i.outletId === outlet);
  const cats = [...new Set(items.map(i => i.category))];
  const set = async (id: string, online: boolean) => {
    setBusy(id);
    try { await api(`/online-orders/items/${id}`, { method: 'POST', body: { online } }); await qc.invalidateQueries({ queryKey: ['online-settings'] }); }
    catch (e) { toast(errText(e), 'error'); } finally { setBusy(''); }
  };
  return (
    <section className={box}>
      <h2 className="mb-1 text-lg font-bold">{t('online.set.menuTitle')}</h2>
      <p className="mb-3 text-sm text-muted">{t('online.set.menuSub', { count: items.filter(i => i.online).length, total: items.length })}</p>
      {!items.length && <Note>{t('online.set.noItems')}</Note>}
      {cats.map(c => (
        <div key={c} className="mb-3">
          <h3 className="mb-1.5 text-sm font-bold text-muted">{c}</h3>
          <ul className="grid gap-1.5 sm:grid-cols-2 lg:grid-cols-3">{items.filter(i => i.category === c).map(i => (
            <li key={i.id}><label className={`flex cursor-pointer items-center gap-2 rounded-lg border border-line p-2.5 ${i.online ? '' : 'opacity-60'}`}>
              <input type="checkbox" checked={i.online} disabled={readOnly || busy === i.id} onChange={e => void set(i.id, e.target.checked)} className="size-4 accent-[var(--color-brand)]" />
              <span className="min-w-0 flex-1 truncate">{i.nameEn}</span>
              {!i.available && <small className="rounded bg-red-soft px-1.5 text-xs font-bold text-red">{t('online.set.soldOut')}</small>}
              <span className="num text-sm text-muted">{inr(i.pricePaise)}</span></label></li>))}</ul>
        </div>))}
    </section>
  );
}

/** The free WhatsApp Business app, set up for online orders (nothing here sends messages by itself). */
function WhatsAppGuide({ url }: { url: string | null }) {
  const { t } = useTranslation();
  const steps = ['app', 'profile', 'greeting', 'away', 'quick', 'labels', 'desktop'] as const;
  return (
    <section className={box}>
      <h2 className="mb-1 flex items-center gap-2 text-lg font-bold"><Icon name="chat" />{t('online.wa.title')}</h2>
      <p className="mb-3 text-sm text-muted">{t('online.wa.sub')}</p>
      <ol className="list-decimal space-y-2 pl-5">{steps.map(s => <li key={s}><b>{t(`online.wa.step.${s}.t`)}</b> {t(`online.wa.step.${s}.d`, { url: url ?? t('online.wa.yourLink') })}</li>)}</ol>
      <Note tone="warn">{t('online.wa.never')}</Note>
    </section>
  );
}
