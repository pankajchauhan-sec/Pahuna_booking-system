/**
 * Restaurant → Stock (point 7): what is on the shelf, what each dish uses, and what came in, was used or wasted.
 *   Stock    every item with what is left; "Bought", "Wasted" and "Count" for everyone here (the kitchen too);
 *            adding and changing items for the owner and managers.
 *   Recipes  what one portion of each dish uses (owner and managers). Sending a dish's KOT takes it off the shelf.
 *   History  per item for 7 or 30 days (bought, what it cost, used, wasted, count differences), then every move.
 */
import { HindiInput } from '../ui/HindiInput';
import { checkQty, checkRupees, checkText, isLow, parseQty, showQty, STOCK_EDITORS, STOCK_UNIT_LABEL, STOCK_UNITS, type Check, type StockUnit } from '@pahuna/domain';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ImportPanel } from '../admin/ImportPanel';
import { api, type Me } from '../api';
import { fmtDay, fmtTime, inr } from '../format';
import { FormField, MoneyInput, TextInput, useForm } from '../ui/form';
import { Icon } from '../ui/Icon';
import { Button, errText, Field, Input, Modal, Note, Seg, useToast } from '../ui/kit';
import { itemName, type PosSetup } from './types';

interface StockItem { id: string; nameEn: string; nameHi: string; unit: StockUnit; lowAtMilli: number; onHandMilli: number; unitCostPaise: number | null; dishes: number }
interface RecipeRow { menuItemId: string; stockItemId: string; qtyMilli: number }
interface StockData { items: StockItem[]; recipes: RecipeRow[] }
interface Move { id: string; at: string; day: string; kind: 'purchase' | 'waste' | 'count' | 'use'; qtyMilli: number; costPaise: number | null; note: string; stockItemId: string; nameEn: string; nameHi: string; unit: StockUnit; by: string | null; dish: string | null; dishQty: number | null }
interface SumRow { id: string; nameEn: string; nameHi: string; unit: StockUnit; boughtMilli: number; boughtPaise: number; usedMilli: number; wastedMilli: number; countedMilli: number }

type Tab = 'stock' | 'recipes' | 'history';
const unitOf = (u: StockUnit, lang: string) => STOCK_UNIT_LABEL[u][lang === 'hi' ? 'hi' : 'en'];
export function Stock({ me }: { me: Me }) {
  const { t } = useTranslation();
  const editor = (STOCK_EDITORS as readonly string[]).includes(me.user.role);
  const tabs: Tab[] = editor ? ['stock', 'recipes', 'history'] : ['stock', 'history'];
  const [tab, setTab] = useState<Tab>('stock');
  const q = useQuery({ queryKey: ['stock'], queryFn: () => api<StockData>('/stock') });
  return (
    <div className="mx-auto max-w-6xl">
      <nav className="mb-4 flex gap-1 border-b border-line" aria-label={t('nav.stock')}>
        {tabs.map(k => <button key={k} type="button" onClick={() => setTab(k)} aria-current={tab === k ? 'page' : undefined}
          className={`-mb-px min-h-11 border-b-2 px-4 pt-1 text-[15px] font-semibold ${tab === k ? 'border-brand text-ink' : 'border-transparent text-muted hover:text-ink'}`}>{t(`stock.tab.${k}`)}</button>)}
      </nav>
      {q.isError ? <Note tone="danger">{errText(q.error)}</Note> : !q.data ? <p className="text-muted">{t('common.loading')}</p>
        : tab === 'stock' ? <StockList data={q.data} editor={editor} /> : tab === 'recipes' ? <Recipes data={q.data} /> : <History items={q.data.items} />}
    </div>
  );
}

/* ---------------------------------------------------------------- the shelf */
function StockList({ data, editor }: { data: StockData; editor: boolean }) {
  const { t, i18n } = useTranslation();
  const lang = i18n.language;
  const [move, setMove] = useState<{ item: StockItem; kind: 'purchase' | 'waste' | 'count' } | null>(null);
  const [edit, setEdit] = useState<StockItem | 'new' | null>(null);
  const [onlyLow, setOnlyLow] = useState(false), [importing, setImporting] = useState(false);
  const low = data.items.filter(i => isLow(i.onHandMilli, i.lowAtMilli));
  const shown = onlyLow ? low : data.items;
  return (
    <>
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <div className="min-w-60 flex-1">
          <h2 className="text-xl font-bold">{t('stock.title')}</h2>
          <p className="text-sm text-muted">{t('stock.sub')}</p>
        </div>
        {low.length > 0 && <Button kind={onlyLow ? 'primary' : 'secondary'} icon="alert" onClick={() => setOnlyLow(!onlyLow)}>{t('stock.lowCount', { count: low.length })}</Button>}
        {editor && <Button icon="download" onClick={() => setImporting(!importing)}>{t('imp.open')}</Button>}
        {editor && <Button kind="primary" icon="plus" onClick={() => setEdit('new')}>{t('stock.add')}</Button>}
      </div>
      {importing && <div className="mb-4"><ImportPanel kind="stock" onImported={() => setImporting(false)} /></div>}
      {data.items.length === 0 ? (
        <div className="rounded-2xl border border-line bg-surface p-8 text-center shadow-card">
          <Icon name="box" size={28} className="mx-auto text-muted" />
          <p className="mt-2 font-semibold">{t('stock.empty')}</p>
          <p className="mx-auto mt-1 max-w-md text-sm text-muted">{t(editor ? 'stock.emptyHint' : 'stock.emptyAsk')}</p>
        </div>
      ) : (
        <>
        {/* Phones: one card per item, the buttons under it. */}
        <ul className="flex flex-col gap-2 md:hidden">{shown.map(i => {
          const isL = isLow(i.onHandMilli, i.lowAtMilli), u = unitOf(i.unit, lang);
          return (
            <li key={i.id} className="rounded-2xl border border-line bg-surface p-3 shadow-card">
              <div className="flex items-start gap-2">
                <span className="min-w-0 flex-1"><b>{itemName(i, lang)}</b><small className="block text-muted">{t('stock.inDishes', { count: i.dishes })}{i.lowAtMilli ? ` · ${t('stock.col.lowAt')} ${showQty(i.lowAtMilli)} ${u}` : ''}</small></span>
                <span className="text-right"><b className={`num block ${i.onHandMilli < 0 ? 'text-red' : ''}`}>{showQty(i.onHandMilli)} {u}</b>
                  {isL && <span className="rounded-full bg-due-soft px-2 py-0.5 text-xs font-bold text-due">{t('stock.low')}</span>}</span>
              </div>
              <div className="mt-2 flex flex-wrap gap-1.5">
                <Button className="!min-h-9 flex-1" icon="plus" onClick={() => setMove({ item: i, kind: 'purchase' })}>{t('stock.bought')}</Button>
                <Button className="!min-h-9 flex-1" onClick={() => setMove({ item: i, kind: 'waste' })}>{t('stock.wasted')}</Button>
                <Button className="!min-h-9 flex-1" onClick={() => setMove({ item: i, kind: 'count' })}>{t('stock.count')}</Button>
                {editor && <Button className="!min-h-9" kind="ghost" icon="edit" aria-label={t('stock.editItem', { name: i.nameEn })} onClick={() => setEdit(i)} />}
              </div>
            </li>
          );
        })}</ul>
        <div className="hidden overflow-x-auto rounded-2xl border border-line bg-surface shadow-card md:block">
          <table className="w-full min-w-[640px] text-sm">
            <thead><tr className="border-b border-line text-left text-xs uppercase tracking-wide text-muted">
              <th className="px-4 py-3">{t('stock.col.item')}</th><th className="px-4 py-3 text-right">{t('stock.col.left')}</th>
              <th className="px-4 py-3 text-right">{t('stock.col.lowAt')}</th><th className="px-4 py-3 text-right">{t('stock.col.price')}</th><th className="px-4 py-3" />
            </tr></thead>
            <tbody>{shown.map(i => {
              const isL = isLow(i.onHandMilli, i.lowAtMilli), u = unitOf(i.unit, lang);
              return (
                <tr key={i.id} className="border-b border-line last:border-0">
                  <td className="px-4 py-3"><b>{itemName(i, lang)}</b>{lang !== 'hi' && i.nameHi && <small className="ml-2 text-muted">{i.nameHi}</small>}
                    <small className="block text-muted">{t('stock.inDishes', { count: i.dishes })}</small></td>
                  <td className="px-4 py-3 text-right"><span className={`num font-bold ${i.onHandMilli < 0 ? 'text-red' : ''}`}>{showQty(i.onHandMilli)} {u}</span>
                    {isL && <span className="ml-2 rounded-full bg-due-soft px-2 py-0.5 text-xs font-bold text-due">{t('stock.low')}</span>}</td>
                  <td className="num px-4 py-3 text-right text-muted">{i.lowAtMilli ? `${showQty(i.lowAtMilli)} ${u}` : '—'}</td>
                  <td className="num px-4 py-3 text-right text-muted">{i.unitCostPaise != null ? t('stock.perUnit', { price: inr(i.unitCostPaise), unit: u }) : '—'}</td>
                  <td className="px-4 py-2"><div className="flex flex-wrap justify-end gap-1.5">
                    <Button className="!min-h-9" icon="plus" onClick={() => setMove({ item: i, kind: 'purchase' })}>{t('stock.bought')}</Button>
                    <Button className="!min-h-9" kind="ghost" onClick={() => setMove({ item: i, kind: 'waste' })}>{t('stock.wasted')}</Button>
                    <Button className="!min-h-9" kind="ghost" onClick={() => setMove({ item: i, kind: 'count' })}>{t('stock.count')}</Button>
                    {editor && <Button className="!min-h-9" kind="ghost" icon="edit" aria-label={t('stock.editItem', { name: i.nameEn })} onClick={() => setEdit(i)} />}
                  </div></td>
                </tr>
              );
            })}</tbody>
          </table>
        </div>
        </>
      )}
      <p className="mt-3 text-xs text-muted">{t('stock.howUse')}</p>
      {move && <MoveDialog {...move} onClose={() => setMove(null)} />}
      {edit && <ItemDialog item={edit === 'new' ? null : edit} onClose={() => setEdit(null)} />}
    </>
  );
}

function useSaved() {
  const qc = useQueryClient(), toast = useToast();
  return async (msg: string) => { await qc.invalidateQueries({ queryKey: ['stock'] }); await qc.invalidateQueries({ queryKey: ['owner-alerts'] }); toast(msg); };
}

function MoveDialog({ item, kind, onClose }: { item: StockItem; kind: 'purchase' | 'waste' | 'count'; onClose: () => void }) {
  const { t, i18n } = useTranslation();
  const lang = i18n.language, u = unitOf(item.unit, lang);
  const [qty, setQty] = useState(''), [cost, setCost] = useState(''), [note, setNote] = useState(''), [busy, setBusy] = useState(false), [err, setErr] = useState<string | null>(null);
  const f = useForm(), saved = useSaved();
  const qtyOk = checkQty(qty, { positive: kind !== 'count' });
  const c = { qty: qtyOk,
    cost: kind === 'purchase' ? (cost.trim() ? checkRupees(cost, { min: 0, max: 100_000_000 }) : { ok: true, value: 0 } as Check<number>) : null,
    note: kind === 'waste' ? checkText(note, 120, 2) : checkText(note, 120) };
  const after = qtyOk.ok ? (kind === 'purchase' ? item.onHandMilli + qtyOk.value : kind === 'waste' ? item.onHandMilli - qtyOk.value : qtyOk.value) : null;
  const go = async () => {
    setBusy(true); setErr(null);
    try {
      const base = { stockItemId: item.id, note: note.trim() };
      const body = kind === 'purchase' ? { kind, ...base, qtyMilli: qtyOk.ok ? qtyOk.value : 0, costPaise: c.cost?.ok ? c.cost.value : 0 }
        : kind === 'waste' ? { kind, ...base, qtyMilli: qtyOk.ok ? qtyOk.value : 0 } : { kind, ...base, countedMilli: qtyOk.ok ? qtyOk.value : 0 };
      const r = await api<{ differenceMilli: number }>('/stock/moves', { method: 'POST', body });
      await saved(kind === 'count' ? t('stock.counted', { diff: `${r.differenceMilli > 0 ? '+' : ''}${showQty(r.differenceMilli)} ${u}` }) : t(`stock.saved.${kind}`));
      onClose();
    } catch (e) { if (!f.fromServer(e)) setErr(errText(e)); } finally { setBusy(false); }
  };
  return (
    <Modal title={t(`stock.move.${kind}`, { name: itemName(item, lang) })} sub={t('stock.nowLeft', { qty: `${showQty(item.onHandMilli)} ${u}` })} onClose={onClose}
      footer={<><Button onClick={onClose}>{t('common.cancel')}</Button><Button kind="primary" busy={busy} onClick={() => f.submit(go)}>{t('common.save')}</Button></>}>
      <form className="flex flex-col gap-3" noValidate onSubmit={e => { e.preventDefault(); f.submit(go); }}>
        <FormField form={f} name="qty" label={t(kind === 'count' ? 'stock.countedQty' : 'stock.qty', { unit: u })} check={c.qty}>
          {p => <Input {...p} value={qty} onChange={e => setQty(e.target.value.replace(/[^\d.,]/g, '').slice(0, 12))} inputMode="decimal" autoComplete="off" className="num" placeholder={item.unit === 'pcs' ? '12' : '1.5'} />}</FormField>
        {kind === 'purchase' && <FormField form={f} name="costPaise" label={t('stock.cost')} hint={t('stock.costHint')} check={c.cost}>{p => <MoneyInput {...p} value={cost} onValue={setCost} />}</FormField>}
        <FormField form={f} name="note" label={t(kind === 'waste' ? 'stock.why' : 'stock.note')} check={c.note}>
          {p => <TextInput {...p} value={note} onValue={setNote} max={120} autoComplete="off" placeholder={t(kind === 'waste' ? 'stock.whyHint' : kind === 'purchase' ? 'stock.noteHint' : 'stock.countHint')} />}</FormField>
        {after !== null && <p className="text-sm text-muted">{t('stock.after', { qty: `${showQty(after)} ${u}` })}</p>}
        {err && <Note tone="danger">{err}</Note>}
      </form>
    </Modal>
  );
}

function ItemDialog({ item, onClose }: { item: StockItem | null; onClose: () => void }) {
  const { t, i18n } = useTranslation();
  const lang = i18n.language;
  const [v, setV] = useState({ nameEn: item?.nameEn ?? '', nameHi: item?.nameHi ?? '', unit: item?.unit ?? 'kg' as StockUnit, low: item?.lowAtMilli ? showQty(item.lowAtMilli).replace(/,/g, '') : '' });
  const [busy, setBusy] = useState(false), [err, setErr] = useState<string | null>(null);
  const f = useForm(), saved = useSaved();
  const c = { nameEn: checkText(v.nameEn, 60, 2), nameHi: checkText(v.nameHi, 60), low: checkQty(v.low, { blankIsZero: true }) };
  const go = async () => {
    setBusy(true); setErr(null);
    try {
      await api(item ? `/stock/items/${item.id}` : '/stock/items', { method: 'POST', body: { nameEn: v.nameEn.trim(), nameHi: v.nameHi.trim(), unit: v.unit, lowAtMilli: c.low.ok ? c.low.value : 0 } });
      await saved(t('common.saved')); onClose();
    } catch (e) { if (!f.fromServer(e)) setErr(errText(e)); } finally { setBusy(false); }
  };
  const remove = async () => {
    if (!item || !confirm(t('stock.removeAsk', { name: item.nameEn }))) return;
    try { await api(`/stock/items/${item.id}/remove`, { method: 'POST' }); await saved(t('stock.removed')); onClose(); } catch (e) { setErr(errText(e)); }
  };
  return (
    <Modal title={item ? t('stock.editTitle') : t('stock.add')} onClose={onClose}
      footer={<>{item && <Button kind="ghost" icon="trash" className="mr-auto" onClick={() => void remove()}>{t('stock.remove')}</Button>}
        <Button onClick={onClose}>{t('common.cancel')}</Button><Button kind="primary" busy={busy} onClick={() => f.submit(go)}>{t('common.save')}</Button></>}>
      <form className="grid gap-3 sm:grid-cols-2" noValidate onSubmit={e => { e.preventDefault(); f.submit(go); }}>
        <FormField form={f} name="nameEn" label={t('stock.nameEn')} check={c.nameEn}>{p => <TextInput {...p} value={v.nameEn} onValue={x => setV({ ...v, nameEn: x })} max={60} autoComplete="off" placeholder="Paneer" />}</FormField>
        <FormField form={f} name="nameHi" label={t('stock.nameHi')} check={c.nameHi}>{p => <HindiInput {...p} from={v.nameEn} value={v.nameHi} onValue={x => setV(o => ({ ...o, nameHi: x }))} max={60} autoComplete="off" placeholder="पनीर" />}</FormField>
        <Field label={t('stock.unit')}>{id => <select id={id} className="min-h-11 w-full rounded-lg border border-line bg-surface px-3" value={v.unit} onChange={e => setV({ ...v, unit: e.target.value as StockUnit })}>
          {STOCK_UNITS.map(u => <option key={u} value={u}>{unitOf(u, lang)}</option>)}</select>}</Field>
        <FormField form={f} name="lowAtMilli" label={t('stock.lowAt', { unit: unitOf(v.unit, lang) })} hint={t('stock.lowAtHint')} check={c.low}>
          {p => <Input {...p} value={v.low} onChange={e => setV({ ...v, low: e.target.value.replace(/[^\d.]/g, '').slice(0, 11) })} inputMode="decimal" autoComplete="off" className="num" placeholder="2" />}</FormField>
        {item && item.unit !== v.unit && <div className="sm:col-span-2"><Note tone="warn">{t('stock.unitChange')}</Note></div>}
        {err && <div className="sm:col-span-2"><Note tone="danger">{err}</Note></div>}
      </form>
    </Modal>
  );
}

/* ---------------------------------------------------------------- recipes */
function Recipes({ data }: { data: StockData }) {
  const { t, i18n } = useTranslation();
  const lang = i18n.language;
  const menu = useQuery({ queryKey: ['pos-setup'], queryFn: () => api<PosSetup>('/pos/setup') });
  const [open, setOpen] = useState<string | null>(null), [search, setSearch] = useState(''), [onlyEmpty, setOnlyEmpty] = useState(false);
  const byDish = useMemo(() => { const m = new Map<string, RecipeRow[]>(); for (const r of data.recipes) m.set(r.menuItemId, [...(m.get(r.menuItemId) ?? []), r]); return m; }, [data.recipes]);
  const items = new Map(data.items.map(i => [i.id, i]));
  if (menu.isError) return <Note tone="danger">{errText(menu.error)}</Note>;
  if (!menu.data) return <p className="text-muted">{t('common.loading')}</p>;
  const s = search.trim().toLowerCase();
  const dishes = menu.data.items.filter(d => (!s || d.nameEn.toLowerCase().includes(s) || d.nameHi.includes(search.trim()) || d.shortCode.toLowerCase() === s) && (!onlyEmpty || !byDish.has(d.id)));
  const done = menu.data.items.filter(d => byDish.has(d.id)).length;
  const dish = open ? menu.data.items.find(d => d.id === open) : null;
  return (
    <>
      <div className="mb-4 flex flex-wrap items-end gap-3">
        <div className="min-w-60 flex-1"><h2 className="text-xl font-bold">{t('stock.recipesTitle')}</h2><p className="text-sm text-muted">{t('stock.recipesSub', { done, count: menu.data.items.length })}</p></div>
        <Input aria-label={t('stock.searchDish')} placeholder={t('stock.searchDish')} value={search} onChange={e => setSearch(e.target.value)} className="!w-56" />
        <Seg label={t('stock.show')} value={onlyEmpty ? 'empty' : 'all'} onChange={v => setOnlyEmpty(v === 'empty')} options={[{ v: 'all', label: t('stock.allDishes') }, { v: 'empty', label: t('stock.noRecipe') }]} />
      </div>
      {data.items.length === 0 && <div className="mb-4"><Note>{t('stock.recipesNeedItems')}</Note></div>}
      <ul className="divide-y divide-line rounded-2xl border border-line bg-surface shadow-card">
        {dishes.map(d => {
          const lines = byDish.get(d.id) ?? [];
          return (
            <li key={d.id} className="flex flex-wrap items-center gap-3 px-4 py-3">
              <span className="min-w-48 flex-1"><b>{itemName(d, lang)}</b>
                <small className="block text-muted">{lines.length ? lines.map(l => { const i = items.get(l.stockItemId); return i ? `${itemName(i, lang)} ${showQty(l.qtyMilli)} ${unitOf(i.unit, lang)}` : ''; }).filter(Boolean).join(' · ') : t('stock.noRecipeYet')}</small></span>
              <Button className="!min-h-9" icon={lines.length ? 'edit' : 'plus'} disabled={data.items.length === 0} onClick={() => setOpen(d.id)}>{t(lines.length ? 'stock.editRecipe' : 'stock.addRecipe')}</Button>
            </li>
          );
        })}
      </ul>
      {dish && <RecipeDialog dish={dish} lines={byDish.get(dish.id) ?? []} items={data.items} onClose={() => setOpen(null)} />}
    </>
  );
}

function RecipeDialog({ dish, lines, items, onClose }: { dish: { id: string; nameEn: string; nameHi: string }; lines: RecipeRow[]; items: StockItem[]; onClose: () => void }) {
  const { t, i18n } = useTranslation();
  const lang = i18n.language;
  const [rows, setRows] = useState(lines.length ? lines.map(l => ({ stockItemId: l.stockItemId, qty: showQty(l.qtyMilli).replace(/,/g, '') })) : [{ stockItemId: '', qty: '' }]);
  const [busy, setBusy] = useState(false), [err, setErr] = useState<string | null>(null);
  const saved = useSaved();
  const checks = rows.map(r => ({ item: !!r.stockItemId, qty: checkQty(r.qty, { positive: true }) }));
  const filled = rows.filter(r => r.stockItemId || r.qty);
  const bad = rows.some((r, n) => (r.stockItemId || r.qty) && (!checks[n]!.item || !checks[n]!.qty.ok));
  const dup = new Set(filled.map(r => r.stockItemId)).size !== filled.length;
  const go = async () => {
    if (bad || dup) return;
    setBusy(true); setErr(null);
    try {
      await api(`/stock/recipes/${dish.id}`, { method: 'POST', body: { lines: filled.map(r => ({ stockItemId: r.stockItemId, qtyMilli: parseQty(r.qty)! })) } });
      await saved(t('stock.recipeSaved')); onClose();
    } catch (e) { setErr(errText(e)); } finally { setBusy(false); }
  };
  const set = (n: number, p: Partial<(typeof rows)[number]>) => setRows(rows.map((r, i) => (i === n ? { ...r, ...p } : r)));
  return (
    <Modal title={t('stock.recipeFor', { name: itemName(dish, lang) })} sub={t('stock.recipeHint')} onClose={onClose}
      footer={<><Button onClick={onClose}>{t('common.cancel')}</Button><Button kind="primary" busy={busy} disabled={bad || dup} onClick={() => void go()}>{t('common.save')}</Button></>}>
      <div className="flex flex-col gap-2">
        {rows.map((r, n) => {
          const it = items.find(i => i.id === r.stockItemId);
          return (
            <div key={n} className="flex items-center gap-2">
              <select aria-label={t('stock.col.item')} className="min-h-11 flex-1 rounded-lg border border-line bg-surface px-3" value={r.stockItemId} onChange={e => set(n, { stockItemId: e.target.value })}>
                <option value="">{t('stock.pickItem')}</option>{items.map(i => <option key={i.id} value={i.id}>{itemName(i, lang)}</option>)}</select>
              <Input aria-label={t('stock.qtyPortion')} value={r.qty} onChange={e => set(n, { qty: e.target.value.replace(/[^\d.]/g, '').slice(0, 10) })} inputMode="decimal" className="num !w-24" placeholder="0.15"
                invalid={!!r.qty && !checks[n]!.qty.ok} />
              <span className="w-14 text-sm text-muted">{it ? unitOf(it.unit, lang) : ''}</span>
              <Button kind="ghost" icon="x" aria-label={t('stock.removeLine')} onClick={() => setRows(rows.length > 1 ? rows.filter((_, i) => i !== n) : [{ stockItemId: '', qty: '' }])} />
            </div>
          );
        })}
        <Button kind="ghost" icon="plus" className="self-start" onClick={() => setRows([...rows, { stockItemId: '', qty: '' }])}>{t('stock.addLine')}</Button>
        {dup && <Note tone="warn">{t('stock.dupLine')}</Note>}
        {filled.length === 0 && lines.length > 0 && <Note>{t('stock.clearRecipe')}</Note>}
        {err && <Note tone="danger">{err}</Note>}
      </div>
    </Modal>
  );
}

/* ---------------------------------------------------------------- history */
function History({ items }: { items: StockItem[] }) {
  const { t, i18n } = useTranslation();
  const lang = i18n.language;
  const [days, setDays] = useState<'7' | '30'>('7'), [item, setItem] = useState('');
  const range = (to: string) => ({ from: new Date(Date.parse(to) - (Number(days) - 1) * 86_400_000).toISOString().slice(0, 10), to });
  const sum = useQuery({ queryKey: ['stock', 'summary', days], queryFn: async () => {
    const first = await api<{ from: string; to: string; rows: SumRow[] }>('/stock/summary');
    if (days === '7') return first;
    const r = range(first.to);
    return api<{ from: string; to: string; rows: SumRow[] }>(`/stock/summary?from=${r.from}&to=${r.to}`);
  } });
  const moves = useQuery({ enabled: !!sum.data, queryKey: ['stock', 'moves', days, item, sum.data?.to], queryFn: () => {
    const r = range(sum.data!.to);
    return api<{ moves: Move[] }>(`/stock/moves?from=${r.from}&to=${r.to}${item ? `&item=${item}` : ''}`);
  } });
  const u = (unit: StockUnit) => unitOf(unit, lang);
  const spent = (sum.data?.rows ?? []).reduce((a, r) => a + r.boughtPaise, 0);
  return (
    <>
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <h2 className="flex-1 text-xl font-bold">{t('stock.historyTitle')}</h2>
        <Seg label={t('stock.period')} value={days} onChange={setDays} options={[{ v: '7', label: t('stock.days7') }, { v: '30', label: t('stock.days30') }]} />
      </div>
      {sum.isError ? <Note tone="danger">{errText(sum.error)}</Note> : sum.data && (
        <div className="mb-6 overflow-x-auto rounded-2xl border border-line bg-surface shadow-card">
          <table className="w-full min-w-[640px] text-sm">
            <thead><tr className="border-b border-line text-left text-xs uppercase tracking-wide text-muted">
              <th className="px-4 py-3">{t('stock.col.item')}</th><th className="px-4 py-3 text-right">{t('stock.col.bought')}</th><th className="px-4 py-3 text-right">{t('stock.col.spent')}</th>
              <th className="px-4 py-3 text-right">{t('stock.col.used')}</th><th className="px-4 py-3 text-right">{t('stock.col.wasted')}</th><th className="px-4 py-3 text-right">{t('stock.col.countDiff')}</th>
            </tr></thead>
            <tbody>{sum.data.rows.map(r => (
              <tr key={r.id} className="border-b border-line last:border-0">
                <td className="px-4 py-2.5 font-semibold">{itemName(r, lang)}</td>
                <td className="num px-4 py-2.5 text-right">{r.boughtMilli ? `${showQty(r.boughtMilli)} ${u(r.unit)}` : '—'}</td>
                <td className="num px-4 py-2.5 text-right">{r.boughtPaise ? inr(r.boughtPaise) : '—'}</td>
                <td className="num px-4 py-2.5 text-right">{r.usedMilli ? `${showQty(r.usedMilli)} ${u(r.unit)}` : '—'}</td>
                <td className={`num px-4 py-2.5 text-right ${r.wastedMilli ? 'text-due' : ''}`}>{r.wastedMilli ? `${showQty(r.wastedMilli)} ${u(r.unit)}` : '—'}</td>
                <td className={`num px-4 py-2.5 text-right ${r.countedMilli < 0 ? 'text-red' : ''}`}>{r.countedMilli ? `${r.countedMilli > 0 ? '+' : ''}${showQty(r.countedMilli)} ${u(r.unit)}` : '—'}</td>
              </tr>))}
              <tr className="bg-surface-2 font-bold"><td className="px-4 py-2.5">{t('stock.totalSpent', { from: fmtDay(sum.data.from, lang), to: fmtDay(sum.data.to, lang) })}</td><td /><td className="num px-4 py-2.5 text-right">{inr(spent)}</td><td colSpan={3} /></tr>
            </tbody>
          </table>
        </div>
      )}
      <div className="mb-3 flex flex-wrap items-center gap-3">
        <h3 className="flex-1 font-bold">{t('stock.movesTitle')}</h3>
        <select aria-label={t('stock.col.item')} className="min-h-11 rounded-lg border border-line bg-surface px-3" value={item} onChange={e => setItem(e.target.value)}>
          <option value="">{t('stock.allItems')}</option>{items.map(i => <option key={i.id} value={i.id}>{itemName(i, lang)}</option>)}</select>
      </div>
      {moves.data && (moves.data.moves.length === 0 ? <p className="text-sm text-muted">{t('stock.noMoves')}</p> : (
        <ul className="divide-y divide-line rounded-2xl border border-line bg-surface shadow-card">
          {moves.data.moves.map(m => (
            <li key={m.id} className="flex flex-wrap items-center gap-3 px-4 py-2.5 text-sm">
              <span className="w-36 shrink-0 whitespace-nowrap text-muted">{fmtDay(m.day, lang)}, {fmtTime(m.at, lang)}</span>
              <span className="min-w-40 flex-1"><b>{itemName(m, lang)}</b> · {t(`stock.kind.${m.kind}`)}
                <small className="block text-muted">{[m.kind === 'use' && m.dish ? `${m.dishQty} × ${m.dish}` : '', m.note, m.by].filter(Boolean).join(' · ')}</small></span>
              <span className={`num font-bold ${m.qtyMilli < 0 ? 'text-red' : 'text-vac'}`}>{m.qtyMilli > 0 ? '+' : ''}{showQty(m.qtyMilli)} {u(m.unit)}</span>
              {m.costPaise ? <span className="num w-24 text-right text-muted">{inr(m.costPaise)}</span> : <span className="w-24" />}
            </li>))}
        </ul>
      ))}
    </>
  );
}
