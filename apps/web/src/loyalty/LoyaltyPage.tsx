/**
 * Admin → Loyalty & offers (D-121), for the owner.
 *   Points: on or off, how many per ₹100, what a point is worth, from how many they can be used; the members with
 *   the most points, and adding or taking off points by hand (with a reason, logged).
 *   Offers: a message for everyone who said yes to offers (by where and when they came, and their points), sent from
 *   the hotel's own WhatsApp one tap at a time. Each message says how to stop; anyone who says stop is held back.
 */
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api, type Me } from '../api';
import { AdminTabs } from '../admin/AdminTabs';
import { fmtDay, inr } from '../format';
import { Icon } from '../ui/Icon';
import { Button, errText, Note, Seg, useToast } from '../ui/kit';

interface Settings { on: boolean; per100: number; pointPaise: number; minRedeem: number }
interface MemberRow { phone: string; points: number; last: string; name: string }
interface CampaignRow { id: string; title: string; at: string; recipients: number; by: string; sent: number }
interface SendRow { phone: string; name: string; points: number; sentAt: string | null; stopped: boolean; text: string; link: string }

const box = 'rounded-2xl border border-line bg-surface p-4 shadow-card sm:p-5';
const input = 'min-h-11 rounded-lg border border-line bg-surface px-3';

export function LoyaltyPage({ me }: { me: Me }) {
  const { t } = useTranslation();
  const owner = me.user.role === 'owner';
  const [open, setOpen] = useState<string | null>(null);
  return (
    <div className="mx-auto max-w-5xl">
      <AdminTabs me={me} />
      {!owner && <Note>{t('loyalty.ownerOnly')}</Note>}
      {owner && (open ? <SendList id={open} onBack={() => setOpen(null)} /> : <div className="flex flex-col gap-5">
        <PointsSettings />
        <Offers onOpen={setOpen} />
        <Members />
      </div>)}
    </div>
  );
}

function PointsSettings() {
  const { t } = useTranslation();
  const q = useQuery({ queryKey: ['loyalty-settings'], queryFn: () => api<Settings>('/loyalty/settings') });
  const [s, setS] = useState<Settings | null>(null), [busy, setBusy] = useState(false), toast = useToast(), qc = useQueryClient();
  useEffect(() => { if (q.data && !s) setS(q.data); }, [q.data, s]);
  if (!s) return null;
  const save = async () => {
    setBusy(true);
    try { await api('/loyalty/settings', { method: 'POST', body: s }); toast(t('common.saved')); void qc.invalidateQueries({ queryKey: ['loyalty-settings'] }); void qc.invalidateQueries({ queryKey: ['member'] }); }
    catch (e) { toast(errText(e), 'error'); } finally { setBusy(false); }
  };
  const num = (k: keyof Settings, v: string) => setS({ ...s, [k]: Math.max(0, Math.floor(Number(v) || 0)) });
  const back = (s.per100 * s.pointPaise) / 100; // rupees back per ₹100
  return (
    <section className={box}>
      <div className="mb-3 flex flex-wrap items-center gap-3">
        <h2 className="flex-1 text-lg font-bold">{t('loyalty.pointsTitle')}</h2>
        <Seg label={t('loyalty.pointsTitle')} value={s.on ? 'on' : 'off'} onChange={v => setS({ ...s, on: v === 'on' })} options={[{ v: 'off', label: t('loyalty.off') }, { v: 'on', label: t('loyalty.on') }]} />
      </div>
      <p className="mb-3 text-sm text-muted">{t('loyalty.pointsSub')}</p>
      <div className="grid gap-3 sm:grid-cols-3">
        <label className="flex flex-col gap-1 text-sm font-semibold">{t('loyalty.per100')}<input type="number" min={1} max={20} value={s.per100} onChange={e => num('per100', e.target.value)} className={`num ${input}`} /></label>
        <label className="flex flex-col gap-1 text-sm font-semibold">{t('loyalty.pointWorth')}<input type="number" min={0.1} max={10} step={0.1} value={s.pointPaise / 100}
          onChange={e => setS({ ...s, pointPaise: Math.round((Number(e.target.value) || 0) * 100) })} className={`num ${input}`} /></label>
        <label className="flex flex-col gap-1 text-sm font-semibold">{t('loyalty.minRedeem')}<input type="number" min={0} value={s.minRedeem} onChange={e => num('minRedeem', e.target.value)} className={`num ${input}`} /></label>
      </div>
      <p className="mt-3 text-sm">{t('loyalty.example', { per100: s.per100, back: back.toFixed(2).replace(/\.00$/, ''), min: s.minRedeem })}</p>
      <p className="mt-1 text-xs text-muted">{t('loyalty.rules')}</p>
      <div className="mt-3 flex justify-end"><Button kind="primary" busy={busy} onClick={() => void save()}>{t('common.save')}</Button></div>
    </section>
  );
}

function Members() {
  const { t, i18n } = useTranslation();
  const [q, setQ] = useState(''), [term, setTerm] = useState('');
  useEffect(() => { const h = setTimeout(() => setTerm(q.trim()), 250); return () => clearTimeout(h); }, [q]);
  const list = useQuery({ queryKey: ['loyalty-members', term], queryFn: () => api<{ rows: MemberRow[]; totals: { members: number; points: number }; settings: Settings }>(`/loyalty/members?q=${encodeURIComponent(term)}`) });
  const [adj, setAdj] = useState<MemberRow | null>(null);
  const d = list.data;
  return (
    <section className={box}>
      <h2 className="mb-1 text-lg font-bold">{t('loyalty.membersTitle')}</h2>
      {d && <p className="mb-3 text-sm text-muted">{t('loyalty.membersSub', { count: d.totals.members, points: d.totals.points, amount: inr(d.totals.points * d.settings.pointPaise) })}</p>}
      <input value={q} onChange={e => setQ(e.target.value)} type="search" placeholder={t('loyalty.searchMember')} aria-label={t('loyalty.searchMember')} className={`mb-3 w-full ${input}`} />
      {list.isError && <Note tone="danger">{errText(list.error)}</Note>}
      {d && (d.rows.length === 0 ? <p className="text-sm text-muted">{t('loyalty.noMembers')}</p>
        : <ul className="divide-y divide-line rounded-xl border border-line">{d.rows.map(r => (
          <li key={r.phone} className="flex flex-wrap items-center gap-3 px-3 py-2">
            <div className="min-w-0 flex-1"><b className="block truncate">{r.name || '—'}</b><span className="num text-xs text-muted">XXXXXX{r.phone.slice(-4)} · {fmtDay(r.last.slice(0, 10), i18n.language)}</span></div>
            <span className="num font-bold">{t('loyalty.points', { count: r.points })}</span>
            <Button className="!min-h-9" onClick={() => setAdj(r)}>{t('loyalty.adjust')}</Button>
          </li>))}</ul>)}
      {adj && <Adjust m={adj} onClose={() => setAdj(null)} />}
    </section>
  );
}

function Adjust({ m, onClose }: { m: MemberRow; onClose: () => void }) {
  const { t } = useTranslation();
  const [n, setN] = useState(''), [note, setNote] = useState(''), [busy, setBusy] = useState(false), [err, setErr] = useState('');
  const qc = useQueryClient(), toast = useToast();
  const go = async () => {
    setBusy(true); setErr('');
    try { await api('/loyalty/adjust', { method: 'POST', body: { phone: m.phone, points: Math.trunc(Number(n)), note } }); toast(t('common.saved'));
      void qc.invalidateQueries({ queryKey: ['loyalty-members'] }); void qc.invalidateQueries({ queryKey: ['member', m.phone] }); onClose(); }
    catch (e) { setErr(errText(e)); } finally { setBusy(false); }
  };
  return (
    <div className="mt-3 flex flex-wrap items-end gap-3 rounded-xl border border-line bg-surface-2 p-3">
      <p className="w-full text-sm font-semibold">{t('loyalty.adjustFor', { name: m.name || `XXXXXX${m.phone.slice(-4)}`, count: m.points })}</p>
      <label className="flex flex-col gap-1 text-sm">{t('loyalty.adjustPoints')}<input type="number" value={n} onChange={e => setN(e.target.value)} placeholder="+50 / -20" className={`num w-32 ${input}`} /></label>
      <label className="flex flex-1 flex-col gap-1 text-sm">{t('loyalty.why')}<input value={note} onChange={e => setNote(e.target.value)} maxLength={120} className={input} /></label>
      <Button onClick={onClose}>{t('common.cancel')}</Button><Button kind="primary" busy={busy} disabled={!Number(n) || note.trim().length < 3} onClick={() => void go()}>{t('common.save')}</Button>
      {err && <p className="w-full text-sm text-red">{err}</p>}
    </div>
  );
}

function Offers({ onOpen }: { onOpen: (id: string) => void }) {
  const { t, i18n } = useTranslation();
  const list = useQuery({ queryKey: ['campaigns'], queryFn: () => api<CampaignRow[]>('/offers/campaigns') });
  const [who, setWho] = useState<'all' | 'rooms' | 'restaurant'>('all'), [visit, setVisit] = useState<'any' | 'within' | 'notSince'>('any'), [days, setDays] = useState('90'), [minPoints, setMinPoints] = useState('0');
  const [title, setTitle] = useState(''), [message, setMessage] = useState(t('loyalty.sample')), [busy, setBusy] = useState(false), [err, setErr] = useState('');
  const qs = `who=${who}${visit !== 'any' ? `&kind=${visit}&days=${Number(days) || 1}` : ''}&minPoints=${Number(minPoints) || 0}`;
  const count = useQuery({ queryKey: ['audience', qs], queryFn: () => api<{ count: number; everyone: number; max: number }>(`/offers/audience?${qs}`) });
  const qc = useQueryClient();
  const make = async () => {
    setBusy(true); setErr('');
    try {
      const r = await api<{ id: string }>('/offers/campaigns', { method: 'POST', body: { title, message, audience: { who, visited: visit === 'any' ? null : { kind: visit, days: Number(days) || 1 }, minPoints: Number(minPoints) || 0 } } });
      void qc.invalidateQueries({ queryKey: ['campaigns'] }); onOpen(r.id);
    } catch (e) { setErr(errText(e)); } finally { setBusy(false); }
  };
  const c = count.data;
  return (
    <section className={box}>
      <h2 className="mb-1 text-lg font-bold">{t('loyalty.offersTitle')}</h2>
      <p className="mb-3 text-sm text-muted">{t('loyalty.offersSub')}</p>
      {c && c.everyone === 0 && <Note>{t('loyalty.nobodyYet')}</Note>}
      <div className="grid gap-3 sm:grid-cols-2">
        <Seg label={t('loyalty.who')} value={who} onChange={setWho} options={(['all', 'rooms', 'restaurant'] as const).map(v => ({ v, label: t(`loyalty.who_${v}`) }))} />
        <Seg label={t('loyalty.visited')} value={visit} onChange={setVisit} options={(['any', 'within', 'notSince'] as const).map(v => ({ v, label: t(`loyalty.visit_${v}`) }))} />
        {visit !== 'any' && <label className="flex flex-col gap-1 text-sm font-semibold">{t('loyalty.days')}<input type="number" min={1} value={days} onChange={e => setDays(e.target.value)} className={`num w-32 ${input}`} /></label>}
        <label className="flex flex-col gap-1 text-sm font-semibold">{t('loyalty.minPoints')}<input type="number" min={0} value={minPoints} onChange={e => setMinPoints(e.target.value)} className={`num w-32 ${input}`} /></label>
      </div>
      <p className="mt-3 text-sm font-semibold">{c ? t('loyalty.matches', { count: c.count }) : t('common.loading')}</p>
      <label className="mt-3 flex flex-col gap-1 text-sm font-semibold">{t('loyalty.offerName')}<input value={title} onChange={e => setTitle(e.target.value)} maxLength={60} placeholder={t('loyalty.offerNameHint')} className={input} /></label>
      <label className="mt-3 flex flex-col gap-1 text-sm font-semibold">{t('loyalty.message')}
        <textarea value={message} onChange={e => setMessage(e.target.value)} maxLength={600} rows={4} className="rounded-lg border border-line bg-surface p-3 font-normal" /></label>
      <p className="mt-1 text-xs text-muted">{t('loyalty.messageHint')}</p>
      {err && <div className="mt-3"><Note tone="danger">{err}</Note></div>}
      <div className="mt-3 flex justify-end"><Button kind="primary" icon="chat" busy={busy} disabled={!c?.count || title.trim().length < 2 || message.trim().length < 10} onClick={() => void make()}>{t('loyalty.makeList', { count: c?.count ?? 0 })}</Button></div>
      {(list.data?.length ?? 0) > 0 && <ul className="mt-4 divide-y divide-line rounded-xl border border-line">{list.data!.map(x => (
        <li key={x.id}><button type="button" onClick={() => onOpen(x.id)} className="flex w-full flex-wrap items-center gap-3 px-3 py-2 text-left hover:bg-surface-2">
          <b className="flex-1">{x.title}</b><span className="text-sm text-muted">{fmtDay(x.at.slice(0, 10), i18n.language)} · {x.by}</span>
          <span className="num text-sm font-semibold">{t('loyalty.sentOf', { sent: x.sent, count: x.recipients })}</span></button></li>))}</ul>}
    </section>
  );
}

function SendList({ id, onBack }: { id: string; onBack: () => void }) {
  const { t } = useTranslation();
  const q = useQuery({ queryKey: ['campaign', id], queryFn: () => api<{ title: string; message: string; rows: SendRow[] }>(`/offers/campaigns/${id}`) });
  const qc = useQueryClient(), toast = useToast();
  const reload = () => { void qc.invalidateQueries({ queryKey: ['campaign', id] }); void qc.invalidateQueries({ queryKey: ['campaigns'] }); };
  const send = async (r: SendRow) => {
    window.open(r.link, '_blank', 'noopener');
    try { await api(`/offers/campaigns/${id}/sent`, { method: 'POST', body: { phone: r.phone } }); reload(); } catch (e) { toast(errText(e), 'error'); }
  };
  const stop = async (r: SendRow) => {
    try { await api('/offers/consent', { method: 'POST', body: { phone: r.phone, name: r.name, granted: false, source: 'stop' } }); toast(t('loyalty.offersNoDone')); reload(); }
    catch (e) { toast(errText(e), 'error'); }
  };
  const d = q.data, rows = d?.rows ?? [], sendable = rows.filter(r => !r.stopped), sent = sendable.filter(r => r.sentAt).length, next = sendable.find(r => !r.sentAt);
  return (
    <section className={box}>
      <button type="button" onClick={onBack} className="mb-3 inline-flex items-center gap-1 text-sm font-semibold text-brand hover:underline"><Icon name="arrow" size={14} className="rotate-180" />{t('loyalty.back')}</button>
      {q.isError && <Note tone="danger">{errText(q.error)}</Note>}
      {d && <>
        <h2 className="text-lg font-bold">{d.title}</h2>
        <p className="mb-3 text-sm text-muted">{t('loyalty.sendSub')}</p>
        <div className="mb-3 h-2 overflow-hidden rounded-full bg-surface-3" role="progressbar" aria-valuemin={0} aria-valuemax={sendable.length} aria-valuenow={sent}>
          <div className="h-full bg-brand" style={{ width: `${sendable.length ? (sent / sendable.length) * 100 : 0}%` }} /></div>
        <div className="mb-4 flex flex-wrap items-center gap-3">
          <b className="num">{t('loyalty.sentOf', { sent, count: sendable.length })}</b>
          <span className="flex-1" />
          {next ? <Button kind="primary" icon="chat" onClick={() => void send(next)}>{t('loyalty.sendNext', { name: next.name || `XXXXXX${next.phone.slice(-4)}` })}</Button> : <Note tone="info">{t('loyalty.allSent')}</Note>}
        </div>
        <ul className="divide-y divide-line rounded-xl border border-line">{rows.map(r => (
          <li key={r.phone} className={`flex flex-wrap items-center gap-3 px-3 py-2 ${r.stopped ? 'opacity-50' : ''}`}>
            <div className="min-w-0 flex-1"><b className="block truncate">{r.name || '—'}</b><span className="num text-xs text-muted">XXXXXX{r.phone.slice(-4)}{r.points ? ` · ${t('loyalty.points', { count: r.points })}` : ''}</span></div>
            {r.stopped ? <span className="text-sm text-muted">{t('loyalty.stopped')}</span>
              : <>{r.sentAt ? <span className="inline-flex items-center gap-1 text-sm text-vac"><Icon name="check" size={14} />{t('loyalty.sent')}</span>
                : <Button className="!min-h-9" icon="chat" onClick={() => void send(r)}>{t('loyalty.send')}</Button>}
              <button type="button" className="text-xs font-semibold text-muted hover:text-red" onClick={() => void stop(r)}>{t('loyalty.saidStop')}</button></>}
          </li>))}</ul>
        <details className="mt-3 text-sm"><summary className="cursor-pointer font-semibold">{t('loyalty.preview')}</summary>
          <p className="mt-2 whitespace-pre-wrap rounded-xl bg-surface-2 p-3">{rows[0]?.text ?? d.message}</p></details>
      </>}
    </section>
  );
}
