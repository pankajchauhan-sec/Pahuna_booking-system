/**
 * Split bill at checkout (S16): one folio into 2 to 4 invoices. The usual case: the company pays the room and its tax,
 * the guest pays the extras. Whole kinds of charges (room, food, bar, laundry) or single lines go to bill A, B, …; each
 * bill has its own bill-to (the guest, a company account, or another name with a GSTIN) and the cashier puts each
 * advance on the bill it pays. The server works out the GST of each bill; the screen only shows it.
 */
import { categoryOf, checkGstin, isRoomCharge, PAY_MODES, SPLIT_CATEGORIES, type ChargeCode, type InvoiceLine, type PayMode, type SplitCategory, type TaxResult } from '@pahuna/domain';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api, ApiError } from '../api';
import { fmtDay, inr, inr2 } from '../format';
import { Button, errText, Input, Modal, Note, Seg } from '../ui/kit';
import type { Folio } from './types';

type Who = { kind: 'guest' } | { kind: 'account'; companyId: string } | { kind: 'other'; name: string; gstin: string; address: string };
interface Preview { bills: { recipient: { name: string; gstin?: string }; toAccount: { id: string; name: string } | null; document: string; lines: InvoiceLine[];
  totals: TaxResult['totals']; paidPaise: number; balancePaise: number; lineIds: string[] }[]; nights: number }
const letter = (i: number) => String.fromCharCode(65 + i);

export function SplitBill({ f, onBack, onClose, onDone }: { f: Folio; onBack: () => void; onClose: () => void; onDone: (documentId: string, room: string) => void }) {
  const { t, i18n } = useTranslation();
  const lang = i18n.language;
  const companies = useQuery({ queryKey: ['companies'], queryFn: () => api<{ companies: { id: string; name: string; gstin: string | null; active: boolean }[] }>('/companies').catch(() => ({ companies: [] })) });
  const [who, setWho] = useState<Who[]>([{ kind: 'other', name: '', gstin: '', address: '' }, { kind: 'guest' }]);
  const present = [...new Set([...f.lines.filter(l => l.kind === 'charge' && !l.reversed), ...f.pending].map(l => categoryOf(l.chargeCode as ChargeCode)))] as SplitCategory[];
  // Start with the usual case: the room on bill A, everything else on bill B.
  const [cats, setCats] = useState<Partial<Record<SplitCategory, number>>>(Object.fromEntries(SPLIT_CATEGORIES.map(c => [c, c === 'room' ? 0 : 1])));
  const [lines, setLines] = useState<Record<string, number>>({});
  const [mode, setMode] = useState<PayMode>('upi'), [busy, setBusy] = useState(false), [err, setErr] = useState('');
  const n = who.length;

  const billTo = (w: Who) => w.kind === 'other' ? { name: w.name.trim(), ...(w.gstin.trim() ? { gstin: w.gstin.trim().toUpperCase() } : {}), address: w.address.trim() } : null;
  const ready = who.every(w => w.kind !== 'other' || (w.name.trim().length >= 2 && (!w.gstin.trim() || checkGstin(w.gstin).ok)));
  const plan = { bills: who.map(w => ({ billTo: billTo(w), companyId: w.kind === 'account' ? w.companyId : null })), categories: Object.fromEntries(Object.entries(cats).filter(([, b]) => b! < n)), lines: Object.fromEntries(Object.entries(lines).filter(([, b]) => b < n)) };
  const pv = useQuery({ queryKey: ['split', f.stay.id, plan], enabled: ready, placeholderData: keepPreviousData, retry: false,
    queryFn: () => api<Preview>(`/desk/stays/${f.stay.id}/checkout/split/preview`, { method: 'POST', body: plan }) });

  const go = async () => {
    const p = pv.data;
    if (!p) return;
    setBusy(true); setErr('');
    try {
      const payments = p.bills.flatMap((b, i) => (b.balancePaise > 0 && !b.toAccount ? [{ mode, amountPaise: b.balancePaise, bill: i }] : []));
      const body = { ...plan, bills: plan.bills.map((b, i) => ({ ...b, refundMode: p.bills[i]!.balancePaise < 0 ? mode : null })), payments };
      const r = await api<{ documentId: string }>(`/desk/stays/${f.stay.id}/checkout/split`, { method: 'POST', body });
      onDone(r.documentId, f.stay.roomNumber ?? '');
    } catch (e) {
      if (e instanceof ApiError && (e.code === 'balance_due' || e.code === 'refund_due')) void pv.refetch();
      setErr(errText(e));
    } finally { setBusy(false); }
  };

  const pick = (value: number, onChange: (b: number) => void, label: string) => (
    <select value={value} onChange={e => onChange(Number(e.target.value))} aria-label={label} className="min-h-10 rounded-lg border border-line bg-surface px-2 font-semibold">
      {who.map((_, i) => <option key={i} value={i}>{t('split.bill', { letter: letter(i) })}</option>)}
    </select>);
  const due = pv.data?.bills.filter(b => !b.toAccount).reduce((a, b) => a + b.balancePaise, 0) ?? 0;
  const money = f.lines.filter(l => (l.kind === 'payment' || l.kind === 'refund') && !l.reversed);
  const extras = f.lines.filter(l => (l.kind === 'charge' || l.kind === 'discount') && !l.reversed && !isRoomCharge(l.chargeCode as ChargeCode));

  return (
    <Modal wide="xl" onClose={onClose} title={`${t('split.title')} · ${t('desk.room', { room: f.stay.roomNumber })}`}
      sub={`${f.stay.guest.name} · ${fmtDay(f.stay.arrival, lang)} → ${fmtDay(f.today, lang)}`}
      footer={<><Button onClick={onBack}>{t('split.oneBill')}</Button>
        <Button kind="primary" busy={busy} disabled={!pv.data || pv.isError || !ready} onClick={() => void go()}>
          {due > 0 ? t('split.collect', { amount: inr(due), n }) : due < 0 ? t('split.refund', { amount: inr(-due), n }) : t('split.go', { n })}</Button></>}>
      <div className="flex flex-col gap-5">
        <section className="flex flex-col gap-2">
          <h3 className="font-bold">{t('split.what')}</h3>
          {present.map(c => <div key={c} className="flex items-center gap-3"><span className="min-w-36">{t(`split.cat.${c}`)}</span>{pick(cats[c] ?? 0, b => setCats(x => ({ ...x, [c]: b })), t(`split.cat.${c}`))}</div>)}
          {(extras.length > 0 || money.length > 0) && <details className="rounded-lg border border-line p-3">
            <summary className="cursor-pointer text-sm font-semibold">{t('split.byLine')}</summary>
            <div className="mt-2 flex flex-col gap-1.5">{[...extras, ...money].map(l => (
              <div key={l.id} className="flex items-center gap-3 text-sm">
                <span className="flex-1">{l.kind === 'payment' ? `${t('folio.advance')} · ${t(`pay.${l.payMode}`)}` : l.description} <span className="num text-muted">{inr2(Math.abs(l.amountPaise))}</span></span>
                {pick(lines[l.id] ?? (l.kind === 'payment' || l.kind === 'refund' ? 0 : cats[categoryOf(l.chargeCode as ChargeCode)] ?? 0), b => setLines(x => ({ ...x, [l.id]: b })), l.description)}
              </div>))}</div>
          </details>}
        </section>

        <div className="grid gap-3 lg:grid-cols-2">{who.map((w, i) => {
          const b = pv.data?.bills[i];
          const set = (v: Who) => setWho(x => x.map((y, j) => (j === i ? v : y)));
          return (
            <section key={i} className="flex flex-col gap-2 rounded-xl border border-line p-3">
              <div className="flex items-center gap-2"><b className="text-[15px]">{t('split.bill', { letter: letter(i) })}</b>
                {n > 2 && i === n - 1 && <button type="button" className="ml-auto text-sm text-red" onClick={() => setWho(x => x.slice(0, -1))}>{t('split.remove')}</button>}</div>
              <select value={w.kind === 'account' ? w.companyId : w.kind} aria-label={t('split.billTo')} className="min-h-10 rounded-lg border border-line bg-surface px-2"
                onChange={e => set(e.target.value === 'guest' ? { kind: 'guest' } : e.target.value === 'other' ? { kind: 'other', name: '', gstin: '', address: '' } : { kind: 'account', companyId: e.target.value })}>
                <option value="guest">{t('split.toGuest', { name: f.stay.guest.name })}</option>
                <option value="other">{t('split.toOther')}</option>
                {(companies.data?.companies ?? []).filter(c => c.active).map(c => <option key={c.id} value={c.id}>{t('checkout.onAccount', { name: c.name })}</option>)}
              </select>
              {w.kind === 'other' && <>
                <Input aria-label={t('checkout.companyName')} placeholder={t('checkout.companyName')} value={w.name} maxLength={100} onChange={e => set({ ...w, name: e.target.value })} />
                <Input aria-label="GSTIN" placeholder={t('split.gstinOptional')} value={w.gstin} maxLength={15} className="tracking-wider" invalid={!!w.gstin.trim() && !checkGstin(w.gstin).ok} onChange={e => set({ ...w, gstin: e.target.value.toUpperCase() })} />
                <Input aria-label={t('checkout.address')} placeholder={t('checkout.address')} value={w.address} maxLength={200} onChange={e => set({ ...w, address: e.target.value })} />
              </>}
              {b && <div className="text-sm">
                {b.lines.map((l, k) => <Row key={k} l={l.description} v={inr2(l.taxablePaise)} />)}
                {f.regime === 'regular' && <Row l={t('folio.gst')} v={inr2(b.totals.cgstPaise + b.totals.sgstPaise + b.totals.igstPaise)} />}
                <Row l={<b>{t('folio.total')}</b>} v={<b>{inr2(b.totals.grandTotalPaise)}</b>} />
                {b.paidPaise !== 0 && <Row l={t('checkout.alreadyPaid')} v={`− ${inr2(b.paidPaise)}`} />}
                <Row l={<b>{b.toAccount ? t('split.toAccount') : b.balancePaise < 0 ? t('checkout.giveBack') : t('checkout.toCollect')}</b>}
                  v={<b className={b.balancePaise > 0 && !b.toAccount ? 'text-red' : ''}>{inr2(Math.abs(b.balancePaise))}</b>} />
              </div>}
            </section>);
        })}</div>
        {n < 4 && <Button className="self-start" icon="plus" onClick={() => setWho(x => [...x, { kind: 'guest' }])}>{t('split.add')}</Button>}

        {due !== 0 && <div className="flex flex-col gap-2"><span className="text-sm font-semibold">{due > 0 ? t('checkout.collectBy') : t('checkout.refundBy')}</span>
          <Seg label={t('pay.mode')} value={mode} onChange={setMode} options={PAY_MODES.map(v => ({ v, label: t(`pay.${v}`) }))} /></div>}
        <p className="text-xs text-muted">{t('split.note')}</p>
        {pv.isError && <Note tone="warn">{errText(pv.error)}</Note>}
        {err && <Note tone="danger">{err}</Note>}
      </div>
    </Modal>
  );
}
const Row = ({ l, v }: { l: React.ReactNode; v: React.ReactNode }) => <div className="flex justify-between gap-3 py-0.5"><span>{l}</span><span className="num whitespace-nowrap">{v}</span></div>;
