/**
 * Admin → Restaurant: the outlet and its bill series, the menu (English + Hindi, veg mark, the station that makes it,
 * quick notes), tables, kitchen stations with their printers, and the Hub for cloud hotels.
 */
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api, type Me } from '../api';
import { inr } from '../format';
import type { PosItem, PosSetup } from '../pos/types';
import { Icon } from '../ui/Icon';
import { Button, Chip, errText, Field, Input, Modal, Note, Seg, useToast } from '../ui/kit';
import { AdminTabs } from './AdminTabs';

export interface AdminData {
  outlets: { id: string; nameEn: string; nameHi: string; prefix: string; billPrinterId: string | null; serviceChargeBp: number }[];
  stations: { id: string; nameEn: string; nameHi: string; printerId: string | null; kotLanguage: 'en' | 'hi' }[];
  printers: { id: string; name: string; kind: 'network' | 'hub' | 'browser'; address: string; width: 58 | 80; waiting: number; last_printed: string | null }[];
  hubs: { id: string; name: string; created_at: string; last_seen_at: string | null }[];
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
  const [tab, setTab] = useState<Tab>('menu');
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
      <form className="flex flex-wrap items-end gap-2 border-t border-line pt-4" onSubmit={async e => { e.preventDefault(); if (await save(`/pos/admin/outlets/${outletId}/categories`, { nameEn: cat, nameHi: catHi, sort: cats.length })) { setCat(''); setCatHi(''); } }}>
        <Field label={t('rest.newCategory')}>{id => <Input id={id} value={cat} onChange={e => setCat(e.target.value)} maxLength={60} />}</Field>
        <Field label={t('rest.inHindi')}>{id => <Input id={id} value={catHi} onChange={e => setCatHi(e.target.value)} maxLength={60} />}</Field>
        <Button type="submit" icon="plus" disabled={cat.trim().length < 2}>{t('rest.addCategory')}</Button>
      </form>
      {edit && <ItemForm item={edit} cats={cats} stations={a.stations} onClose={() => setEdit(null)} onSave={async b => { if (await save(edit.id ? `/pos/admin/items/${edit.id}` : '/pos/admin/items', b)) setEdit(null); }}
        onRemove={edit.id ? async () => { if (window.confirm(t('rest.removeConfirm'))) { if (await save(`/pos/admin/items/${edit.id}`, { active: false })) setEdit(null); } } : undefined} />}
    </Card>
  );
}

function ItemForm({ item, cats, stations, onClose, onSave, onRemove }: { item: Partial<PosItem>; cats: PosSetup['categories']; stations: AdminData['stations']; onClose: () => void; onSave: (b: unknown) => void; onRemove?: () => void }) {
  const { t } = useTranslation();
  const [v, setV] = useState({ nameEn: item.nameEn ?? '', nameHi: item.nameHi ?? '', price: item.pricePaise ? String(item.pricePaise / 100) : '', veg: item.veg ?? true,
    categoryId: item.categoryId ?? '', stationId: item.stationId ?? '', shortCode: item.shortCode ?? '',
    notes: (item.notes ?? []).map(n => `${n.en}${n.hi ? ` / ${n.hi}` : ''}${n.pricePaise ? ` +${n.pricePaise / 100}` : ''}`).join(', ') });
  const notes = v.notes.split(',').map(x => x.trim()).filter(Boolean).map(x => {
    const m = /^(.*?)(?:\s*\/\s*(.*?))?(?:\s*\+(\d+))?$/.exec(x)!;
    return { en: (m[1] ?? '').trim(), hi: (m[2] ?? '').trim(), pricePaise: m[3] ? Number(m[3]) * 100 : 0 };
  });
  const sel = 'min-h-11 w-full rounded-lg border border-line bg-surface px-3';
  return (
    <Modal wide title={item.id ? item.nameEn ?? '' : t('rest.addItem')} onClose={onClose} footer={<>
      {onRemove && <Button icon="trash" onClick={onRemove}>{t('rest.remove')}</Button>}<span className="flex-1" />
      <Button onClick={onClose}>{t('common.cancel')}</Button>
      <Button kind="primary" onClick={() => onSave({ nameEn: v.nameEn, nameHi: v.nameHi, pricePaise: Math.round(Number(v.price) * 100), veg: v.veg, categoryId: v.categoryId, stationId: v.stationId, shortCode: v.shortCode, notes })}>{t('common.save')}</Button></>}>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label={t('rest.nameEn')}>{id => <Input id={id} value={v.nameEn} onChange={e => setV({ ...v, nameEn: e.target.value })} maxLength={60} autoFocus />}</Field>
        <Field label={t('rest.nameHi')}>{id => <Input id={id} value={v.nameHi} onChange={e => setV({ ...v, nameHi: e.target.value })} maxLength={60} />}</Field>
        <Field label={t('rest.price')}>{id => <Input id={id} value={v.price} inputMode="decimal" onChange={e => setV({ ...v, price: e.target.value.replace(/[^\d.]/g, '') })} className="num" />}</Field>
        <Field label={t('rest.shortCode')} hint={t('rest.shortCodeHint')}>{(id, d) => <Input id={id} aria-describedby={d} value={v.shortCode} onChange={e => setV({ ...v, shortCode: e.target.value.toUpperCase().slice(0, 6) })} className="num uppercase" />}</Field>
        <Field label={t('rest.category')}>{id => <select id={id} className={sel} value={v.categoryId} onChange={e => setV({ ...v, categoryId: e.target.value })}>{cats.map(c => <option key={c.id} value={c.id}>{c.nameEn}</option>)}</select>}</Field>
        <Field label={t('rest.station')} hint={t('rest.stationHint')}>{(id, d) => <select id={id} aria-describedby={d} className={sel} value={v.stationId} onChange={e => setV({ ...v, stationId: e.target.value })}>{stations.map(c => <option key={c.id} value={c.id}>{c.nameEn}</option>)}</select>}</Field>
        <div className="flex items-center gap-2 sm:col-span-2"><Chip on={v.veg} onClick={() => setV({ ...v, veg: true })}>🟢 {t('pos.veg')}</Chip><Chip on={!v.veg} onClick={() => setV({ ...v, veg: false })}>🔴 {t('pos.nonVeg')}</Chip></div>
        <div className="sm:col-span-2"><Field label={t('rest.notes')} hint={t('rest.notesHint')}>{(id, d) => <Input id={id} aria-describedby={d} value={v.notes} onChange={e => setV({ ...v, notes: e.target.value })} />}</Field></div>
      </div>
    </Modal>
  );
}

export function TablesEditor({ s, outletId, save }: { s: PosSetup; outletId: string; save: Save }) {
  const { t } = useTranslation();
  const [name, setName] = useState(''), [area, setArea] = useState(''), [seats, setSeats] = useState('4');
  const tables = s.tables.filter(x => x.outletId === outletId);
  return (
    <Card title={t('rest.tables')} sub={t('rest.tablesSub', { count: tables.length })}>
      <div className="mb-4 flex flex-wrap gap-2">{tables.map(x => (
        <span key={x.id} className="flex items-center gap-1.5 rounded-xl border border-line px-3 py-2"><b className="num">{x.name}</b><small className="text-muted">{x.area} · {x.seats}</small>
          <button type="button" className="grid size-6 place-items-center rounded text-muted hover:text-red" aria-label={t('rest.remove')} onClick={() => void save(`/pos/admin/tables/${x.id}`, { active: false }, t('rest.removed'))}><Icon name="x" size={13} /></button></span>))}</div>
      <form className="flex flex-wrap items-end gap-2" onSubmit={async e => { e.preventDefault(); if (await save(`/pos/admin/outlets/${outletId}/tables`, { name, area, seats: Number(seats) || 4 })) setName(''); }}>
        <Field label={t('rest.tableName')}>{id => <Input id={id} value={name} onChange={e => setName(e.target.value)} maxLength={12} className="w-24" />}</Field>
        <Field label={t('rest.area')}>{id => <Input id={id} value={area} onChange={e => setArea(e.target.value)} maxLength={30} placeholder={t('rest.areaHint')} />}</Field>
        <Field label={t('rest.seats')}>{id => <Input id={id} value={seats} onChange={e => setSeats(e.target.value.replace(/\D/g, ''))} className="num w-20" />}</Field>
        <Button type="submit" icon="plus" disabled={!name.trim()}>{t('rest.addTable')}</Button>
      </form>
    </Card>
  );
}

export function PrintingEditor({ a, save }: { a: AdminData; save: Save }) {
  const { t } = useTranslation();
  const [p, setP] = useState({ name: '', kind: 'network' as 'network' | 'hub' | 'browser', address: '', width: 80 as 58 | 80 });
  const [hubName, setHubName] = useState('Counter PC'), [token, setToken] = useState<string | null>(null);
  const sel = 'min-h-10 rounded-lg border border-line bg-surface px-2';
  return (<>
    <StationsCard a={a} save={save} />
    <Card title={t('rest.printers')} sub={t('rest.printersSub')}>
      <ul className="mb-4 divide-y divide-line">{a.printers.map(x => (
        <li key={x.id} className="flex flex-wrap items-center gap-3 py-2.5">
          <Icon name="print" size={18} className="text-muted" />
          <span className="flex-1"><b>{x.name}</b><small className="block text-muted">{t(`rest.kind.${x.kind}`)}{x.address && ` · ${x.address}`} · {x.width} mm{x.waiting ? ` · ${t('rest.waiting', { count: x.waiting })}` : ''}</small></span>
          {x.kind !== 'browser' && <Button className="!min-h-9" onClick={() => void save(`/pos/admin/printers/${x.id}/test`, undefined, t('rest.testSent'))}>{t('rest.test')}</Button>}
        </li>))}</ul>
      <form className="flex flex-wrap items-end gap-2" onSubmit={async e => { e.preventDefault(); if (await save('/pos/admin/printers', p)) setP({ ...p, name: '', address: '' }); }}>
        <Field label={t('rest.printerName')}>{id => <Input id={id} value={p.name} onChange={e => setP({ ...p, name: e.target.value })} placeholder={t('rest.printerNameHint')} />}</Field>
        <Field label={t('rest.connected')}>{id => <select id={id} className="min-h-11 rounded-lg border border-line bg-surface px-3" value={p.kind} onChange={e => setP({ ...p, kind: e.target.value as typeof p.kind })}>
          {(['network', 'hub', 'browser'] as const).map(k => <option key={k} value={k}>{t(`rest.kind.${k}`)}</option>)}</select>}</Field>
        {p.kind !== 'browser' && <Field label={t('rest.address')}>{id => <Input id={id} value={p.address} onChange={e => setP({ ...p, address: e.target.value })} placeholder="192.168.1.50" className="num w-40" />}</Field>}
        <Seg label={t('rest.width')} value={String(p.width) as '58' | '80'} onChange={w => setP({ ...p, width: Number(w) as 58 | 80 })} options={[{ v: '58', label: '58 mm' }, { v: '80', label: '80 mm' }]} />
        <Button type="submit" icon="plus" disabled={p.name.trim().length < 2}>{t('rest.addPrinter')}</Button>
      </form>
    </Card>
    <Card title={t('rest.hub')} sub={t('rest.hubSub')}>
      {a.hubs.map(h => <p key={h.id} className="flex items-center gap-2 py-1 text-sm"><Icon name="monitor" size={16} /><b>{h.name}</b><span className="text-muted">{h.last_seen_at ? t('rest.lastSeen', { time: new Date(h.last_seen_at).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' }) }) : t('rest.neverSeen')}</span>
        <span className="flex-1" /><Button className="!min-h-8" onClick={() => void save(`/pos/admin/hubs/${h.id}/remove`, undefined, t('rest.removed'))}>{t('rest.remove')}</Button></p>)}
      {token ? <Note icon="key"><span className="block">{t('rest.hubToken')}</span><code className="mt-1 block break-all rounded bg-surface-2 p-2 text-xs">node hub.mjs --site {location.origin} --token {token}</code></Note> : (
        <form className="mt-2 flex flex-wrap items-end gap-2" onSubmit={async e => { e.preventDefault(); const r = await save('/pos/admin/hubs', { name: hubName }); if (r) setToken(r.token as string); }}>
          <Field label={t('rest.hubName')}>{id => <Input id={id} value={hubName} onChange={e => setHubName(e.target.value)} />}</Field>
          <Button type="submit" icon="plus">{t('rest.pairHub')}</Button>
        </form>)}
    </Card>
  </>);
}

/** Kitchen stations: where each dish's KOT goes, with its printer and KOT language; add one (S10: a new hotel has none). */
export function StationsCard({ a, save }: { a: AdminData; save: Save }) {
  const { t } = useTranslation();
  const [name, setName] = useState(''), [nameHi, setNameHi] = useState('');
  const sel = 'min-h-10 rounded-lg border border-line bg-surface px-2';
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
      <form className="mt-3 flex flex-wrap items-end gap-2 border-t border-line pt-3" onSubmit={async e => { e.preventDefault(); if (await save('/pos/admin/stations', { nameEn: name.trim(), nameHi: nameHi.trim() })) { setName(''); setNameHi(''); } }}>
        <Field label={t('rest.newStation')}>{id => <Input id={id} value={name} onChange={e => setName(e.target.value)} maxLength={60} placeholder={t('rest.newStationHint')} />}</Field>
        <Field label={t('rest.inHindi')}>{id => <Input id={id} value={nameHi} onChange={e => setNameHi(e.target.value)} maxLength={60} />}</Field>
        <Button type="submit" icon="plus" disabled={name.trim().length < 2}>{t('rest.addStation')}</Button>
      </form>
    </Card>
  );
}

export function OutletForm({ a, outlet, onSave }: { a: AdminData; outlet?: AdminData['outlets'][number]; onSave: (b: unknown) => void }) {
  const { t } = useTranslation();
  const [v, setV] = useState({ nameEn: outlet?.nameEn ?? '', nameHi: outlet?.nameHi ?? '', prefix: outlet?.prefix ?? '', billPrinterId: outlet?.billPrinterId ?? '' });
  const [sc, setSc] = useState(outlet?.serviceChargeBp ? String(outlet.serviceChargeBp / 100) : '0');
  const scBp = Math.round(Number(sc || 0) * 100), scBad = !/^\d{0,2}(\.\d{1,2})?$/.test(sc) || scBp > 1000;
  return (
    <Card title={t('rest.outlet')} sub={t('rest.outletSub')}>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label={t('rest.nameEn')}>{id => <Input id={id} value={v.nameEn} onChange={e => setV({ ...v, nameEn: e.target.value })} />}</Field>
        <Field label={t('rest.nameHi')}>{id => <Input id={id} value={v.nameHi} onChange={e => setV({ ...v, nameHi: e.target.value })} />}</Field>
        <Field label={t('rest.prefix')} hint={t('rest.prefixHint')}>{(id, d) => <Input id={id} aria-describedby={d} value={v.prefix} onChange={e => setV({ ...v, prefix: e.target.value.toUpperCase().replace(/[^A-Z]/g, '').slice(0, 5) })} className="num w-28 uppercase" />}</Field>
        <Field label={t('rest.billPrinter')}>{id => <select id={id} className="min-h-11 w-full rounded-lg border border-line bg-surface px-3" value={v.billPrinterId} onChange={e => setV({ ...v, billPrinterId: e.target.value })}>
          <option value="">{t('rest.screenOnly')}</option>{a.printers.map(x => <option key={x.id} value={x.id}>{x.name}</option>)}</select>}</Field>
      </div>
      <div className="mt-5 rounded-xl border border-line bg-surface-2 p-4">
        <div className="flex flex-wrap items-start gap-4">
          <div className="w-40"><Field label={t('rest.sc.label')} error={scBad ? t('rest.sc.bad') : null}>{(id, d) => (
            <div className="flex items-center gap-2"><Input id={id} aria-describedby={d} value={sc} onChange={e => setSc(e.target.value.replace(/[^\d.]/g, '').slice(0, 5))} inputMode="decimal" className="num w-24" invalid={scBad} /><b>%</b></div>)}</Field></div>
          <div className="flex flex-wrap gap-2 pt-7">{[0, 5, 7.5, 10].map(p => <Chip key={p} on={scBp === p * 100} onClick={() => setSc(String(p))}>{p === 0 ? t('rest.sc.off') : `${p}%`}</Chip>)}</div>
        </div>
        <p className="mt-2 text-sm text-muted">{t('rest.sc.hint')}</p>
      </div>
      <div className="mt-4"><Button kind="primary" disabled={scBad} onClick={() => onSave({ ...v, billPrinterId: v.billPrinterId || null, serviceChargeBp: scBp })}>{t('common.save')}</Button></div>
    </Card>
  );
}
