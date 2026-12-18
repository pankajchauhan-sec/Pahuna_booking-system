/**
 * Admin → Restaurant: the outlet and its bill series, the menu (English + Hindi, veg mark, the station that makes it,
 * quick notes), tables, kitchen stations with their printers, and the Hub for cloud hotels.
 */
import { HindiInput } from '../ui/HindiInput';
import {
  checkInt, checkInvoicePrefix, checkLabel, checkPercent, checkPrinterAddress, checkRupees, checkText, checkUpi, MENU_PRICE_MAX_PAISE, optional, SERVICE_CHARGE_MAX_PCT, type Check,
} from '@pahuna/domain';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api, type Me } from '../api';
import { inr, rupeesText } from '../format';
import type { PosItem, PosSetup } from '../pos/types';
import { CodeInput, FormField, IntInput, MoneyInput, TextInput, useForm } from '../ui/form';
import { Icon } from '../ui/Icon';
import { Button, Chip, errText, Field, Input, Modal, Note, Seg, useToast } from '../ui/kit';

/** A name on the menu, a category or a station (pos.ts Name: 2 to 60 characters); its Hindi name is optional. */
const nameCheck = (s: string) => checkText(s, 60, 2);
const hiCheck = (s: string) => checkText(s, 60);
/** A choice from a list: something must be picked. */
const picked = (v: string): Check => (v ? { ok: true, value: v } : { ok: false, code: 'required' });
/**
 * Quick notes typed as "Less spicy / कम तीखा +20, Extra cheese +30": at most 12, each 1–30 characters in English,
 * up to 30 in Hindi, an extra price up to ₹10,000 (pos.ts QuickNote).
 */
function checkNotes(notes: { en: string; hi: string; pricePaise: number }[]): Check<typeof notes> {
  if (notes.length > 12) return { ok: false, code: 'int_range', params: { min: 0, max: 12 } };
  for (const n of notes) {
    if (!n.en || n.en.length > 30 || n.hi.length > 30) return { ok: false, code: 'short_label', params: { max: 30 } };
    if (n.pricePaise > 1_000_000) return { ok: false, code: 'money_max', params: { max: '10,000' } };
  }
  return { ok: true, value: notes };
}
import { AdminTabs } from './AdminTabs';

export interface AdminData {
  outlets: { id: string; nameEn: string; nameHi: string; prefix: string; billPrinterId: string | null; serviceChargeBp: number }[];
  stations: { id: string; nameEn: string; nameHi: string; printerId: string | null; kotLanguage: 'en' | 'hi' }[];
  printers: { id: string; name: string; kind: 'network' | 'hub' | 'browser' | 'windows'; address: string; device: string; width: 58 | 80; waiting: number; last_printed: string | null }[];
  hubs: { id: string; name: string; created_at: string; last_seen_at: string | null; printers?: string[] }[];
  /** S15: the hotel's UPI ID (the QR at settle). */
  upiVpa: string | null;
}
type Tab = 'menu' | 'tables' | 'printing' | 'outlet';

/** The restaurant's setup data and a save that refreshes it (Admin → Restaurant and the setup wizard, S10). */
export function useRestaurantAdmin() {
  const { t } = useTranslation();
  const admin = useQuery({ queryKey: ['pos-admin'], queryFn: () => api<AdminData>('/pos/admin') });
  const setup = useQuery({ queryKey: ['pos-setup'], queryFn: () => api<PosSetup>('/pos/setup') });
  const qc = useQueryClient(), toast = useToast();
  const save: Save = async (url, body, msg = t('common.saved')) => {
    try { const r = await api<Record<string, unknown>>(url, { method: 'POST', body }); toast(msg); void qc.invalidateQueries({ queryKey: ['pos-admin'] }); void qc.invalidateQueries({ queryKey: ['pos-setup'] }); void qc.invalidateQueries({ queryKey: ['wizard'] }); return r; }
    catch (e) { toast(errText(e), 'error'); return null; }
  };
  return { admin, setup, save, a: admin.data, s: setup.data, outlet: admin.data?.outlets[0] };
}

export function RestaurantSetup({ me }: { me: Me }) {
  const { t } = useTranslation();
  // ?tab=tables opens a section directly (the POS links here when there are no tables yet).
  const [tab, setTab] = useState<Tab>(() => {
    const q = new URLSearchParams(location.search).get('tab');
    return q === 'tables' || q === 'printing' || q === 'outlet' ? q : 'menu';
  });
  const { admin, setup, save, a, s, outlet } = useRestaurantAdmin();
  return (
    <div className="mx-auto max-w-6xl">
      <AdminTabs me={me} />
      <div className="mb-4"><Seg label={t('rest.section')} value={tab} onChange={setTab} options={(['menu', 'tables', 'printing', 'outlet'] as Tab[]).map(v => ({ v, label: t(`rest.tab.${v}`) }))} /></div>
      {(admin.isError || setup.isError) && <Note tone="danger">{errText(admin.error ?? setup.error)}</Note>}
      {a && s && !outlet && <OutletForm a={a} onSave={b => save('/pos/admin/outlets', b)} />}
      {a && s && outlet && tab === 'menu' && <MenuEditor s={s} a={a} outletId={outlet.id} save={save} />}
      {a && s && outlet && tab === 'tables' && <TablesEditor s={s} outletId={outlet.id} save={save} />}
      {a && s && outlet && tab === 'printing' && <PrintingEditor a={a} save={save} />}
      {a && s && outlet && tab === 'outlet' && <OutletForm a={a} outlet={outlet} onSave={b => save(`/pos/admin/outlets/${outlet.id}`, b)} />}
      {a && s && outlet && tab === 'outlet' && <UpiCard key={a.upiVpa ?? ''} current={a.upiVpa} save={save} />}
    </div>
  );
}

export type Save = (url: string, body: unknown, msg?: string) => Promise<Record<string, unknown> | null>;
export const Card = ({ title, sub, children, action }: { title: string; sub?: string; children: React.ReactNode; action?: React.ReactNode }) => (
  <section className="mb-4 rounded-2xl border border-line bg-surface p-5 shadow-card">
    <div className="mb-3 flex flex-wrap items-start gap-3"><div className="flex-1"><h2 className="text-lg font-bold">{title}</h2>{sub && <p className="text-sm text-muted">{sub}</p>}</div>{action}</div>
    {children}
  </section>
);

export function MenuEditor({ s, a, outletId, save }: { s: PosSetup; a: AdminData; outletId: string; save: Save }) {
  const { t } = useTranslation();
  const [edit, setEdit] = useState<Partial<PosItem> | null>(null), [cat, setCat] = useState(''), [catHi, setCatHi] = useState('');
  const cats = s.categories.filter(c => c.outletId === outletId);
  const f = useForm(), catOk = nameCheck(cat), catHiOk = hiCheck(catHi);
  const addCategory = async () => { if (await save(`/pos/admin/outlets/${outletId}/categories`, { nameEn: cat.trim(), nameHi: catHi.trim(), sort: cats.length })) { setCat(''); setCatHi(''); f.reset(); } };
  return (
    <Card title={t('rest.menu')} sub={t('rest.menuSub', { count: s.items.length })} action={<Button kind="primary" icon="plus" onClick={() => setEdit({ veg: true, notes: [], categoryId: cats[0]?.id, stationId: a.stations[0]?.id })}>{t('rest.addItem')}</Button>}>
      {cats.map(c => (
        <div key={c.id} className="mb-4">
          <h3 className="mb-1.5 flex items-center gap-2 text-sm font-bold uppercase tracking-wide text-muted">{c.nameEn}{c.nameHi && <span className="normal-case">· {c.nameHi}</span>}</h3>
          <ul className="divide-y divide-line rounded-xl border border-line">
            {s.items.filter(i => i.categoryId === c.id).map(i => (
              <li key={i.id}><button type="button" onClick={() => setEdit(i)} className="flex w-full items-center gap-3 px-3 py-2 text-left hover:bg-surface-2">
                <span className={`grid size-3.5 place-items-center rounded-sm border-2 ${i.veg ? 'border-vac' : 'border-red'}`}><span className={`size-1.5 rounded-full ${i.veg ? 'bg-vac' : 'bg-red'}`} /></span>
                <span className="flex-1"><b>{i.nameEn}</b> <span className="text-muted">{i.nameHi}</span>{!i.available && <span className="ml-2 text-xs font-bold text-red">{t('pos.outOfStock')}</span>}</span>
                <span className="text-sm text-muted">{a.stations.find(x => x.id === i.stationId)?.nameEn}</span>
                <b className="num w-20 text-right">{inr(i.pricePaise)}</b>
              </button></li>))}
          </ul>
        </div>
      ))}
      <form className="flex flex-wrap items-start gap-2 border-t border-line pt-4" noValidate onSubmit={e => { e.preventDefault(); f.submit(addCategory); }}>
        <FormField form={f} name="nameEn" label={t('rest.newCategory')} check={catOk}>{p => <TextInput {...p} value={cat} onValue={setCat} max={60} autoComplete="off" />}</FormField>
        <FormField form={f} name="nameHi" label={t('rest.inHindi')} check={catHiOk}>{p => <HindiInput {...p} from={cat} value={catHi} onValue={setCatHi} max={60} autoComplete="off" />}</FormField>
        <Button type="submit" icon="plus" className="mt-7">{t('rest.addCategory')}</Button>
      </form>
      {edit && <ItemForm item={edit} cats={cats} stations={a.stations} onClose={() => setEdit(null)} onSave={async b => { if (await save(edit.id ? `/pos/admin/items/${edit.id}` : '/pos/admin/items', b)) setEdit(null); }}
        onRemove={edit.id ? async () => { if (window.confirm(t('rest.removeConfirm'))) { if (await save(`/pos/admin/items/${edit.id}`, { active: false })) setEdit(null); } } : undefined} />}
    </Card>
  );
}

function ItemForm({ item, cats, stations, onClose, onSave, onRemove }: { item: Partial<PosItem>; cats: PosSetup['categories']; stations: AdminData['stations']; onClose: () => void; onSave: (b: unknown) => void; onRemove?: () => void }) {
  const { t } = useTranslation();
  const [v, setV] = useState({ nameEn: item.nameEn ?? '', nameHi: item.nameHi ?? '', price: item.pricePaise ? rupeesText(item.pricePaise) : '', veg: item.veg ?? true,
    categoryId: item.categoryId ?? '', stationId: item.stationId ?? '', shortCode: item.shortCode ?? '',
    notes: (item.notes ?? []).map(n => `${n.en}${n.hi ? ` / ${n.hi}` : ''}${n.pricePaise ? ` +${n.pricePaise / 100}` : ''}`).join(', ') });
  const notes = v.notes.split(',').map(x => x.trim()).filter(Boolean).map(x => {
    const m = /^(.*?)(?:\s*\/\s*(.*?))?(?:\s*\+(\d+))?$/.exec(x)!;
    return { en: (m[1] ?? '').trim(), hi: (m[2] ?? '').trim(), pricePaise: m[3] ? Number(m[3]) * 100 : 0 };
  });
  const sel = 'min-h-11 w-full rounded-lg border border-line bg-surface px-3';
  const f = useForm();
  const c = { nameEn: nameCheck(v.nameEn), nameHi: hiCheck(v.nameHi), price: checkRupees(v.price, { max: MENU_PRICE_MAX_PAISE }), notes: checkNotes(notes),
    categoryId: picked(v.categoryId), stationId: picked(v.stationId) };
  const save = () => onSave({ nameEn: v.nameEn.trim(), nameHi: v.nameHi.trim(), pricePaise: c.price.ok ? c.price.value : 0, veg: v.veg, categoryId: v.categoryId, stationId: v.stationId, shortCode: v.shortCode, notes });
  return (
    <Modal wide title={item.id ? item.nameEn ?? '' : t('rest.addItem')} onClose={onClose} footer={<>
      {onRemove && <Button icon="trash" onClick={onRemove}>{t('rest.remove')}</Button>}<span className="flex-1" />
      <Button onClick={onClose}>{t('common.cancel')}</Button>
      <Button kind="primary" onClick={() => f.submit(save)}>{t('common.save')}</Button></>}>
      <div className="grid gap-3 sm:grid-cols-2">
        <FormField form={f} name="nameEn" label={t('rest.nameEn')} check={c.nameEn}>{p => <TextInput {...p} value={v.nameEn} onValue={x => setV({ ...v, nameEn: x })} max={60} autoComplete="off" autoFocus />}</FormField>
        <FormField form={f} name="nameHi" label={t('rest.nameHi')} check={c.nameHi}>{p => <HindiInput {...p} from={v.nameEn} value={v.nameHi} onValue={x => setV(o => ({ ...o, nameHi: x }))} max={60} autoComplete="off" />}</FormField>
        <FormField form={f} name="pricePaise" label={t('rest.price')} check={c.price}>{p => <MoneyInput {...p} value={v.price} onValue={x => setV({ ...v, price: x })} />}</FormField>
        <FormField form={f} name="shortCode" label={t('rest.shortCode')} hint={t('rest.shortCodeHint')}>{p => <CodeInput {...p} length={6} value={v.shortCode} onValue={x => setV({ ...v, shortCode: x })} />}</FormField>
        <FormField form={f} name="categoryId" label={t('rest.category')} check={c.categoryId}>{p => <select {...p} className={sel} value={v.categoryId} onChange={e => setV({ ...v, categoryId: e.target.value })}>{!v.categoryId && <option value="" />}{cats.map(x => <option key={x.id} value={x.id}>{x.nameEn}</option>)}</select>}</FormField>
        <FormField form={f} name="stationId" label={t('rest.station')} hint={t('rest.stationHint')} check={c.stationId}>{p => <select {...p} className={sel} value={v.stationId} onChange={e => setV({ ...v, stationId: e.target.value })}>{!v.stationId && <option value="" />}{stations.map(x => <option key={x.id} value={x.id}>{x.nameEn}</option>)}</select>}</FormField>
        <div className="flex items-center gap-2 sm:col-span-2"><Chip on={v.veg} onClick={() => setV({ ...v, veg: true })}>🟢 {t('pos.veg')}</Chip><Chip on={!v.veg} onClick={() => setV({ ...v, veg: false })}>🔴 {t('pos.nonVeg')}</Chip></div>
        <div className="sm:col-span-2"><FormField form={f} name="notes" label={t('rest.notes')} hint={t('rest.notesHint')} check={c.notes}>{p => <TextInput {...p} value={v.notes} onValue={x => setV({ ...v, notes: x })} max={600} autoComplete="off" />}</FormField></div>
      </div>
    </Modal>
  );
}

export function TablesEditor({ s, outletId, save }: { s: PosSetup; outletId: string; save: Save }) {
  const { t } = useTranslation();
  const [name, setName] = useState(''), [area, setArea] = useState(''), [seats, setSeats] = useState('4');
  const tables = s.tables.filter(x => x.outletId === outletId);
  const f = useForm(), nameOk = checkLabel(name, 12), areaOk = checkText(area, 30), seatsOk = checkInt(seats, 1, 30);
  const add = async () => { if (await save(`/pos/admin/outlets/${outletId}/tables`, { name: nameOk.ok ? nameOk.value : name, area: area.trim(), seats: seatsOk.ok ? seatsOk.value : 4 })) { setName(''); f.reset(); } };
  return (
    <Card title={t('rest.tables')} sub={t('rest.tablesSub', { count: tables.length })}>
      <div className="mb-4 flex flex-wrap gap-2">{tables.map(x => (
        <span key={x.id} className="flex items-center gap-1.5 rounded-xl border border-line px-3 py-2"><b className="num">{x.name}</b><small className="text-muted">{x.area} · {x.seats}</small>
          <button type="button" className="grid size-6 place-items-center rounded text-muted hover:text-red" aria-label={t('rest.remove')} onClick={() => void save(`/pos/admin/tables/${x.id}`, { active: false }, t('rest.removed'))}><Icon name="x" size={13} /></button></span>))}</div>
      <form className="flex flex-wrap items-start gap-2" noValidate onSubmit={e => { e.preventDefault(); f.submit(add); }}>
        <div className="w-28"><FormField form={f} name="name" label={t('rest.tableName')} check={nameOk}>{p => <TextInput {...p} value={name} onValue={setName} max={12} autoComplete="off" />}</FormField></div>
        <FormField form={f} name="area" label={t('rest.area')} check={areaOk}>{p => <TextInput {...p} value={area} onValue={setArea} max={30} autoComplete="off" placeholder={t('rest.areaHint')} />}</FormField>
        <div className="w-24"><FormField form={f} name="seats" label={t('rest.seats')} check={seatsOk}>{p => <IntInput {...p} value={seats} onValue={setSeats} digits={2} />}</FormField></div>
        <Button type="submit" icon="plus" className="mt-7">{t('rest.addTable')}</Button>
      </form>
    </Card>
  );
}

type PrinterKind = 'network' | 'windows' | 'hub' | 'browser';
export function PrintingEditor({ a, save }: { a: AdminData; save: Save }) {
  const { t } = useTranslation();
  const [p, setP] = useState({ name: '', kind: 'network' as PrinterKind, address: '', device: '', viaHub: 'address' as 'address' | 'device', width: 80 as 58 | 80 });
  const [hubName, setHubName] = useState('Counter PC'), [token, setToken] = useState<string | null>(null);
  const f = useForm(), hub = useForm();
  // Printers installed in Windows on this computer: only the offline edition on a Windows PC has any (USB, Bluetooth).
  const win = useQuery({ queryKey: ['pos-admin', 'windows-printers'], queryFn: () => api<{ supported: boolean; printers: string[] }>('/pos/admin/windows-printers'), staleTime: 60_000, retry: false });
  const hubPrinters = [...new Set(a.hubs.flatMap(h => h.printers ?? []))].sort();
  const usesDevice = p.kind === 'windows' || (p.kind === 'hub' && p.viaHub === 'device');
  const usesAddress = p.kind === 'network' || (p.kind === 'hub' && p.viaHub === 'address');
  const c = { name: nameCheck(p.name), address: usesAddress ? checkPrinterAddress(p.address) : null, device: usesDevice ? picked(p.device) : null };
  const hubOk = nameCheck(hubName);
  const kinds: PrinterKind[] = win.data?.supported ? ['windows', 'network', 'browser'] : ['network', 'hub', 'browser'];
  const addPrinter = async () => {
    const body = { name: p.name.trim(), kind: p.kind, width: p.width, address: usesAddress ? p.address.trim() : '', device: usesDevice ? p.device : '' };
    if (await save('/pos/admin/printers', body)) { setP({ ...p, name: '', address: '', device: '' }); f.reset(); }
  };
  const pairHub = async () => { const r = await save('/pos/admin/hubs', { name: hubName.trim() }); if (r) setToken(r.token as string); };
  const deviceList = p.kind === 'windows' ? win.data?.printers ?? [] : hubPrinters;
  return (<>
    <StationsCard a={a} save={save} />
    <Card title={t('rest.printers')} sub={t(win.data?.supported ? 'rest.printersSubWin' : 'rest.printersSub')}>
      <ul className="mb-4 divide-y divide-line">{a.printers.map(x => (
        <li key={x.id} className="flex flex-wrap items-center gap-3 py-2.5">
          <Icon name="print" size={18} className="text-muted" />
          <span className="flex-1"><b>{x.name}</b><small className="block text-muted">{t(`rest.kind.${x.kind}`)}{(x.device || x.address) && ` · ${x.device || x.address}`} · {x.width} mm{x.waiting ? ` · ${t('rest.waiting', { count: x.waiting })}` : ''}</small></span>
          {x.kind !== 'browser' && <Button className="!min-h-9" onClick={() => void save(`/pos/admin/printers/${x.id}/test`, undefined, t('rest.testSent'))}>{t('rest.test')}</Button>}
        </li>))}</ul>
      <form className="flex flex-wrap items-start gap-2" noValidate onSubmit={e => { e.preventDefault(); f.submit(addPrinter); }}>
        <FormField form={f} name="name" label={t('rest.printerName')} check={c.name}>{fp => <TextInput {...fp} value={p.name} onValue={x => setP({ ...p, name: x })} max={60} autoComplete="off" placeholder={t('rest.printerNameHint')} />}</FormField>
        <Field label={t('rest.connected')}>{id => <select id={id} className="min-h-11 rounded-lg border border-line bg-surface px-3" value={p.kind} onChange={e => setP({ ...p, kind: e.target.value as PrinterKind, device: '' })}>
          {kinds.map(k => <option key={k} value={k}>{t(`rest.kind.${k}`)}</option>)}</select>}</Field>
        {p.kind === 'hub' && <div className="mt-7"><Seg label={t('rest.hubTarget')} value={p.viaHub} onChange={v => setP({ ...p, viaHub: v, device: '' })}
          options={[{ v: 'address', label: t('rest.hubAddress') }, { v: 'device', label: t('rest.hubDevice') }]} /></div>}
        {usesAddress && <div className="w-52"><FormField form={f} name="address" label={t('rest.address')} check={c.address}>{fp => <Input {...fp} value={p.address}
          onChange={e => setP({ ...p, address: e.target.value.replace(/[^\d.:]/g, '').slice(0, 21) })} inputMode="decimal" autoComplete="off" maxLength={21} placeholder="192.168.1.50:9100" className="num" />}</FormField></div>}
        {usesDevice && <div className="w-72"><FormField form={f} name="device" label={t('rest.device')} check={c.device}
          hint={deviceList.length ? t(p.kind === 'windows' ? 'rest.deviceHint' : 'rest.deviceHubHint') : t(p.kind === 'windows' ? (win.isLoading ? 'rest.deviceLoading' : 'rest.deviceNone') : 'rest.deviceHubNone')}>
          {fp => <select {...fp} className="min-h-11 w-full rounded-lg border border-line bg-surface px-3" value={p.device} onChange={e => setP({ ...p, device: e.target.value })}>
            <option value="">{t('rest.devicePick')}</option>{deviceList.map(n => <option key={n} value={n}>{n}</option>)}</select>}</FormField></div>}
        <div className="mt-7"><Seg label={t('rest.width')} value={String(p.width) as '58' | '80'} onChange={w => setP({ ...p, width: Number(w) as 58 | 80 })} options={[{ v: '58', label: '58 mm' }, { v: '80', label: '80 mm' }]} /></div>
        <Button type="submit" icon="plus" className="mt-7">{t('rest.addPrinter')}</Button>
      </form>
      {p.kind === 'windows' && <div className="mt-3"><Note>{t('rest.windowsNote')}</Note></div>}
    </Card>
    <Card title={t('rest.hub')} sub={t('rest.hubSub')}>
      {a.hubs.map(h => <p key={h.id} className="flex items-center gap-2 py-1 text-sm"><Icon name="monitor" size={16} /><b>{h.name}</b><span className="text-muted">{h.last_seen_at ? t('rest.lastSeen', { time: new Date(h.last_seen_at).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' }) }) : t('rest.neverSeen')}</span>
        <span className="flex-1" /><Button className="!min-h-8" onClick={() => void save(`/pos/admin/hubs/${h.id}/remove`, undefined, t('rest.removed'))}>{t('rest.remove')}</Button></p>)}
      {token ? <Note icon="key"><span className="block">{t('rest.hubToken')}</span><code className="mt-1 block break-all rounded bg-surface-2 p-2 text-xs">node hub.mjs --site {location.origin} --token {token}</code></Note> : (
        <form className="mt-2 flex flex-wrap items-start gap-2" noValidate onSubmit={e => { e.preventDefault(); hub.submit(pairHub); }}>
          <FormField form={hub} name="name" label={t('rest.hubName')} check={hubOk}>{fp => <TextInput {...fp} value={hubName} onValue={setHubName} max={60} autoComplete="off" />}</FormField>
          <Button type="submit" icon="plus" className="mt-7">{t('rest.pairHub')}</Button>
        </form>)}
    </Card>
  </>);
}

/** Kitchen stations: where each dish's KOT goes, with its printer and KOT language; add one (S10: a new hotel has none). */
export function StationsCard({ a, save }: { a: AdminData; save: Save }) {
  const { t } = useTranslation();
  const [name, setName] = useState(''), [nameHi, setNameHi] = useState('');
  const sel = 'min-h-10 rounded-lg border border-line bg-surface px-2';
  const f = useForm(), nameOk = nameCheck(name), hiOk = hiCheck(nameHi);
  const add = async () => { if (await save('/pos/admin/stations', { nameEn: name.trim(), nameHi: nameHi.trim() })) { setName(''); setNameHi(''); f.reset(); } };
  return (
    <Card title={t('rest.stations')} sub={t('rest.stationsSub')}>
      {a.stations.length === 0 && <p className="mb-2 text-sm text-muted">{t('rest.noStations')}</p>}
      <ul className="divide-y divide-line">{a.stations.map(st => (
        <li key={st.id} className="flex flex-wrap items-center gap-3 py-2.5">
          <b className="flex-1">{st.nameEn} <span className="font-normal text-muted">{st.nameHi}</span></b>
          <select aria-label={t('rest.printerFor', { name: st.nameEn })} className={sel} value={st.printerId ?? ''} onChange={e => void save(`/pos/admin/stations/${st.id}`, { ...st, printerId: e.target.value || null })}>
            <option value="">{t('rest.screenOnly')}</option>{a.printers.map(x => <option key={x.id} value={x.id}>{x.name}</option>)}</select>
          <select aria-label={t('rest.kotLanguage')} className={sel} value={st.kotLanguage} onChange={e => void save(`/pos/admin/stations/${st.id}`, { ...st, kotLanguage: e.target.value })}>
            <option value="en">KOT: English</option><option value="hi">KOT: हिन्दी</option></select>
        </li>))}</ul>
      <form className="mt-3 flex flex-wrap items-start gap-2 border-t border-line pt-3" noValidate onSubmit={e => { e.preventDefault(); f.submit(add); }}>
        <FormField form={f} name="nameEn" label={t('rest.newStation')} check={nameOk}>{p => <TextInput {...p} value={name} onValue={setName} max={60} autoComplete="off" placeholder={t('rest.newStationHint')} />}</FormField>
        <FormField form={f} name="nameHi" label={t('rest.inHindi')} check={hiOk}>{p => <HindiInput {...p} from={name} value={nameHi} onValue={setNameHi} max={60} autoComplete="off" />}</FormField>
        <Button type="submit" icon="plus" className="mt-7">{t('rest.addStation')}</Button>
      </form>
    </Card>
  );
}

export function OutletForm({ a, outlet, onSave }: { a: AdminData; outlet?: AdminData['outlets'][number]; onSave: (b: unknown) => void }) {
  const { t } = useTranslation();
  const [v, setV] = useState({ nameEn: outlet?.nameEn ?? '', nameHi: outlet?.nameHi ?? '', prefix: outlet?.prefix ?? '', billPrinterId: outlet?.billPrinterId ?? '' });
  const [sc, setSc] = useState(outlet?.serviceChargeBp ? String(outlet.serviceChargeBp / 100) : '0');
  const f = useForm();
  const scOk = checkPercent(sc || '0', 0, SERVICE_CHARGE_MAX_PCT), scBp = scOk.ok ? scOk.value : 0;
  const c = { nameEn: nameCheck(v.nameEn), nameHi: hiCheck(v.nameHi), prefix: checkInvoicePrefix(v.prefix) };
  const save = () => onSave({ ...v, nameEn: v.nameEn.trim(), nameHi: v.nameHi.trim(), billPrinterId: v.billPrinterId || null, serviceChargeBp: scBp });
  return (
    <Card title={t('rest.outlet')} sub={t('rest.outletSub')}>
      <div className="grid gap-3 sm:grid-cols-2">
        <FormField form={f} name="nameEn" label={t('rest.nameEn')} check={c.nameEn}>{p => <TextInput {...p} value={v.nameEn} onValue={x => setV({ ...v, nameEn: x })} max={60} autoComplete="off" />}</FormField>
        <FormField form={f} name="nameHi" label={t('rest.nameHi')} check={c.nameHi}>{p => <TextInput {...p} value={v.nameHi} onValue={x => setV({ ...v, nameHi: x })} max={60} autoComplete="off" />}</FormField>
        <FormField form={f} name="prefix" label={t('rest.prefix')} hint={t('rest.prefixHint')} check={c.prefix}>{p => <Input {...p} value={v.prefix} onChange={e => setV({ ...v, prefix: e.target.value.toUpperCase().replace(/[^A-Z]/g, '').slice(0, 5) })} maxLength={5} autoComplete="off" autoCapitalize="characters" className="num w-28 uppercase" />}</FormField>
        <Field label={t('rest.billPrinter')}>{id => <select id={id} className="min-h-11 w-full rounded-lg border border-line bg-surface px-3" value={v.billPrinterId} onChange={e => setV({ ...v, billPrinterId: e.target.value })}>
          <option value="">{t('rest.screenOnly')}</option>{a.printers.map(x => <option key={x.id} value={x.id}>{x.name}</option>)}</select>}</Field>
      </div>
      <div className="mt-5 rounded-xl border border-line bg-surface-2 p-4">
        <div className="flex flex-wrap items-start gap-4">
          <div className="w-40"><FormField form={f} name="serviceChargeBp" label={t('rest.sc.label')} check={scOk}>{p => (
            <div className="flex items-center gap-2"><Input {...p} value={sc} onChange={e => setSc(e.target.value.replace(/[^\d.]/g, '').slice(0, 5))} inputMode="decimal" autoComplete="off" maxLength={5} className="num w-24" /><b>%</b></div>)}</FormField></div>
          <div className="flex flex-wrap gap-2 pt-7">{[0, 5, 7.5, 10].map(p => <Chip key={p} on={scBp === p * 100} onClick={() => setSc(String(p))}>{p === 0 ? t('rest.sc.off') : `${p}%`}</Chip>)}</div>
        </div>
        <p className="mt-2 text-sm text-muted">{t('rest.sc.hint')}</p>
      </div>
      <div className="mt-4"><Button kind="primary" onClick={() => f.submit(save)}>{t('common.save')}</Button></div>
    </Card>
  );
}

/** S15: the UPI ID for the QR at settle (the same setting as Admin → Rooms & rates; restaurant-only hotels set it here). */
function UpiCard({ current, save }: { current: string | null; save: Save }) {
  const { t } = useTranslation();
  const [upi, setUpi] = useState(current ?? '');
  const f = useForm(), ok = optional(checkUpi)(upi);
  return (
    <Card title={t('rest.upi.title')} sub={t('rest.upi.sub')}>
      <div className="flex flex-wrap items-end gap-3">
        <div className="min-w-[16rem] flex-1"><FormField form={f} name="upiVpa" label={t('rooms.upi')} check={ok}>{p => <Input {...p} value={upi} onChange={e => setUpi(e.target.value.replace(/\s/g, '').slice(0, 120))} placeholder="hotelname@okaxis" autoComplete="off" autoCapitalize="none" spellCheck={false} />}</FormField></div>
        <Button kind="primary" disabled={(upi.trim() || null) === current} onClick={() => f.submit(() => void save('/pos/admin/upi', { upiVpa: upi.trim() || null }))}>{t('common.save')}</Button>
      </div>
    </Card>
  );
}
