/**
 * Checkout (design D11, target ≤ 90 s): the bill if the guest leaves today, collect the balance (or give back an
 * excess advance), optionally bill a company with its GSTIN, then the invoice opens to print. No GST decisions for
 * staff: a GSTIN from another state still gets CGST + SGST, and the screen says why.
 */
import { checkGstin, checkText, gstinStateCode, PAY_MODES, STATE_NAMES, type PayMode } from '@pahuna/domain';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api, ApiError } from '../api';
import { fmtDay, inr, inr2 } from '../format';
import { CodeInput, FormField, TextInput, useForm } from '../ui/form';
import { Button, errText, Modal, Note, Seg } from '../ui/kit';
import { UpiBox } from './CheckIn';
import { SplitBill } from './SplitBill';
import type { Folio } from './types';

export function Checkout({ stayId, onClose, onDone }: { stayId: string; onClose: () => void; onDone: (documentId: string | null, room: string) => void }) {
  const { t, i18n } = useTranslation();
  const lang = i18n.language;
  const folio = useQuery({ queryKey: ['folio', stayId], queryFn: () => api<Folio>(`/desk/stays/${stayId}`), refetchOnMount: 'always' });
  const [mode, setMode] = useState<PayMode>('upi'), [company, setCompany] = useState(false), [account, setAccount] = useState('');
  const companies = useQuery({ queryKey: ['companies'], queryFn: () => api<{ companies: { id: string; name: string; gstin: string | null; active: boolean; owedPaise: number; creditLimitPaise: number }[] }>('/companies').catch(() => ({ companies: [] })) });
  const [gstin, setGstin] = useState(''), [cname, setCname] = useState(''), [addr, setAddr] = useState('');
  const [busy, setBusy] = useState(false), [err, setErr] = useState(''), [split, setSplit] = useState(false);

  const f = folio.data, s = f?.stay, c = f?.checkout;
  const form = useForm(), billing = company && !account;
  const gCheck = billing ? checkGstin(gstin) : null, gOk = !!gCheck?.ok, g = gCheck?.ok ? gCheck.value : '', gState = gOk ? gstinStateCode(g) : null;
  const nameCheck = billing ? checkText(cname, 100, 2) : null, addrCheck = billing ? checkText(addr, 200) : null;
  const due = c?.balancePaise ?? 0;

  const go = async () => {
    if (!f || !s) return;
    setBusy(true); setErr('');
    try {
      const r = await api<{ documentId: string | null }>(`/desk/stays/${stayId}/checkout`, { method: 'POST', body: {
        payments: due > 0 && !account ? [{ mode, amountPaise: due }] : [], refundMode: due < 0 ? mode : null, companyId: account || null,
        billTo: company && !account ? { name: cname.trim(), gstin: g, address: addr.trim() } : null } });
      onDone(r.documentId, s.roomNumber ?? '');
    } catch (e) {
      // The bill changed under us (someone added a charge): show the new numbers and let them try again.
      if (e instanceof ApiError && (e.code === 'balance_due' || e.code === 'refund_due')) void folio.refetch();
      if (!form.fromServer(e)) setErr(errText(e));
    } finally { setBusy(false); }
  };

  if (split && f) return <SplitBill f={f} onBack={() => setSplit(false)} onClose={onClose} onDone={onDone} />;
  const label = account && due > 0 ? t('checkout.toAccount', { amount: inr(due) }) : due > 0 ? t('checkout.collect', { amount: inr(due) }) : due < 0 ? t('checkout.refund', { amount: inr(-due) }) : t('checkout.go');
  return (
    <Modal wide onClose={onClose} title={s ? `${t('desk.checkOut')} · ${t('desk.room', { room: s.roomNumber })}` : t('desk.checkOut')}
      sub={s && `${s.guest.name} · ${fmtDay(s.arrival, lang)} → ${fmtDay(f!.today, lang)} · ${t('desk.nights', { count: c!.nights })}`}
      footer={<><Button onClick={onClose}>{t('common.cancel')}</Button>{f && f.checkout.lines.length > 1 && <Button icon="swap" onClick={() => setSplit(true)}>{t('split.button')}</Button>}<Button kind="primary" busy={busy} disabled={!f} onClick={() => form.submit(go)}>{label}</Button></>}>
      {folio.isPending && <p className="text-muted">{t('common.loading')}</p>}
      {folio.isError && <Note tone="danger">{errText(folio.error)}</Note>}
      {f && s && c && (
        <div className="flex flex-col gap-5">
          {s.groupName && s.masterOpen && s.route !== 'none' && <Note icon="users">{t(s.route === 'all' ? 'group.routedAll' : 'group.routedRoom', { name: s.groupName })}</Note>}
          {s.departure > f.today && <Note tone="warn">{t('checkout.early', { date: fmtDay(s.departure, lang) })}</Note>}
          <div className="text-[15px]">
            {c.lines.map((l, i) => <Row key={i} l={<>{l.description}{l.quantity > 1 && <span className="text-sm text-muted"> · {l.quantity} × {inr(l.unitPaise)}</span>}</>} v={inr2(l.taxablePaise)} />)}
            {f.regime === 'regular' && <Row l={<>{t('folio.gst')} <span className="text-sm text-muted">({t('checkout.cgstSgst')})</span></>} v={inr2(c.totals.cgstPaise + c.totals.sgstPaise + c.totals.igstPaise)} />}
            {c.totals.roundOffPaise !== 0 && <Row l={t('folio.roundOff')} v={inr2(c.totals.roundOffPaise)} />}
            <div className="my-1 border-t border-line" />
            <Row l={<b>{t('folio.total')}</b>} v={<b>{inr2(c.totals.grandTotalPaise)}</b>} />
            <Row l={t('checkout.alreadyPaid')} v={`− ${inr2(c.paidPaise)}`} />
            <div className="mt-1 border-t border-line pt-1"><Row l={<b>{due < 0 ? t('checkout.giveBack') : t('checkout.toCollect')}</b>} v={<b className={due > 0 ? 'text-red' : due < 0 ? 'text-due' : 'text-vac'}>{inr2(Math.abs(due))}</b>} /></div>
          </div>

          {(companies.data?.companies.filter(x => x.active).length ?? 0) > 0 && due > 0 && <div className="flex flex-col gap-2">
            <span className="text-sm font-semibold">{t('checkout.whoPays')}</span>
            <select value={account} onChange={e => setAccount(e.target.value)} aria-label={t('checkout.whoPays')} className="min-h-11 rounded-lg border border-line bg-surface px-3">
              <option value="">{t('checkout.guestPays')}</option>
              {companies.data!.companies.filter(x => x.active).map(x => <option key={x.id} value={x.id}>{t('checkout.onAccount', { name: x.name })}</option>)}
            </select>
            {account && <Note>{t('checkout.accountNote')}</Note>}
          </div>}
          {due !== 0 && !account && <div className="flex flex-col gap-2">
            <span className="text-sm font-semibold">{due > 0 ? t('checkout.collectBy') : t('checkout.refundBy')}</span>
            <Seg label={t('pay.mode')} value={mode} onChange={setMode} options={PAY_MODES.map(v => ({ v, label: t(`pay.${v}`) }))} />
            {due > 0 && mode === 'upi' && <UpiBox rack={f} amount={due} note={`Room ${s.roomNumber} checkout`} />}
          </div>}

          {!account && <div className="flex flex-col gap-3 rounded-xl border border-line p-4">
            <label className="flex cursor-pointer items-center gap-3 font-semibold"><input type="checkbox" data-autofocus checked={company} onChange={e => setCompany(e.target.checked)} className="size-5 accent-[var(--brand)]" />{t('checkout.company')}</label>
            {company && <>
              <FormField form={form} name="billTo.gstin" label="GSTIN" check={gCheck} hint={gOk ? <span className="font-semibold text-vac">{t('checkout.gstinOk', { state: STATE_NAMES[gState!] ?? gState })}</span> : t('checkout.gstinHint')}>
                {p => <CodeInput {...p} length={15} value={gstin} onValue={setGstin} className="tracking-wider" placeholder="07AAACR5055K1Z9" autoFocus />}
              </FormField>
              <FormField form={form} name="billTo.name" label={t('checkout.companyName')} check={nameCheck}>{p => <TextInput {...p} value={cname} onValue={setCname} max={100} autoComplete="organization" />}</FormField>
              <FormField form={form} name="billTo.address" label={t('checkout.address')} check={addrCheck}>{p => <TextInput {...p} value={addr} onValue={setAddr} max={200} autoComplete="street-address" />}</FormField>
              {gOk && gState !== '05' && f.regime === 'regular' && <Note>{t('checkout.otherState', { state: STATE_NAMES[gState!] ?? gState })}</Note>}
            </>}
          </div>}
          {err && <Note tone="danger">{err}</Note>}
        </div>
      )}
    </Modal>
  );
}
const Row = ({ l, v }: { l: React.ReactNode; v: React.ReactNode }) => <div className="flex justify-between gap-3 py-1"><span>{l}</span><span className="num whitespace-nowrap">{v}</span></div>;
