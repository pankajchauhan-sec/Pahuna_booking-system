/**
 * The owner's last 30 days (S7), from the night audit's daily numbers: occupancy (a line) and revenue (rooms and food
 * stacked, with a legend), each with a hover readout. One axis per chart; colours from the validated chart palette.
 */
import { daySummaryText } from '@pahuna/domain';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api, type Me } from '../api';
import { fmtDay, inr } from '../format';
import { Icon } from '../ui/Icon';
import { Button, errText, Note, useToast } from '../ui/kit';

interface Day { businessDate: string; roomsTotal: number; roomsOoo: number; roomsSold: number; roomRevenue: number; fnbRevenue: number; otherRevenue: number;
  collections: Record<string, number>; arrivals: number; departures: number; noShows: number; occupancyPct: number; adrPaise: number; revparPaise: number }
interface Trends { days: Day[]; totals: { roomRevenue: number; fnbRevenue: number; otherRevenue: number; roomsSold: number; occupancyPct: number; adrPaise: number; revparPaise: number } }
interface AuditStatus { auditHour: number; auditedThrough: string | null; due: string[]; notifications: { channel: string; to: string; status: string; error: string | null; at: string }[] }

const W = 640, H = 180, PAD = { l: 44, r: 8, t: 10, b: 22 };
const short = (p: number) => (p >= 10_000_000 ? `₹${(p / 10_000_000).toFixed(1)}L` : p >= 100_000 ? `₹${Math.round(p / 100_000)}k` : `₹${Math.round(p / 100)}`);

export function Trends({ me }: { me: Me }) {
  const { t, i18n } = useTranslation();
  const lang = i18n.language;
  const q = useQuery({ queryKey: ['owner-trends'], queryFn: () => api<Trends>('/owner/trends?days=30') });
  const status = useQuery({ queryKey: ['audit-status'], queryFn: () => api<AuditStatus>('/audit'), enabled: !me.cloudCopy });
  const [hover, setHover] = useState<number | null>(null), [busy, setBusy] = useState(false);
  const qc = useQueryClient(), toast = useToast();
  if (q.isError) return <Note tone="danger">{errText(q.error)}</Note>;
  const d = q.data;
  if (!d) return null;
  const days = d.days, last = days.at(-1);
  const runNow = async () => {
    setBusy(true);
    try { const r = await api<{ closed: { date: string }[] }>('/audit/run', { method: 'POST' }); toast(r.closed.length ? t('trends.closed', { count: r.closed.length }) : t('trends.nothingDue')); void qc.invalidateQueries(); }
    catch (e) { toast(errText(e), 'error'); } finally { setBusy(false); }
  };
  const x = (i: number) => PAD.l + (days.length <= 1 ? (W - PAD.l - PAD.r) / 2 : (i * (W - PAD.l - PAD.r)) / (days.length - 1));
  const bw = Math.max(4, Math.min(18, (W - PAD.l - PAD.r) / Math.max(1, days.length) - 4));
  const maxRev = Math.max(1, ...days.map(v => v.roomRevenue + v.fnbRevenue));
  const yRev = (p: number) => H - PAD.b - (p / maxRev) * (H - PAD.t - PAD.b);
  const yOcc = (p: number) => H - PAD.b - (p / 100) * (H - PAD.t - PAD.b);
  const h = hover != null ? days[hover] : null;
  const label = (i: number) => fmtDay(days[i]!.businessDate, lang);

  return (
    <section className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="flex-1 text-lg font-bold">{t('trends.title')}</h3>
        {last && <a className="inline-flex min-h-10 items-center gap-2 rounded-lg border border-line bg-surface px-3 text-sm font-semibold hover:bg-surface-2"
          href={`https://wa.me/?text=${encodeURIComponent(daySummaryText(me.property.name, last, lang === 'hi' ? 'hi' : 'en'))}`} target="_blank" rel="noreferrer"><Icon name="chat" size={16} />{t('trends.share')}</a>}
        {!me.cloudCopy && <Button className="!min-h-10" icon="clock" busy={busy} onClick={() => void runNow()}>{t('trends.closeNow')}</Button>}
      </div>
      {status.data && <p className="text-sm text-muted">{status.data.auditedThrough ? t('trends.auditedThrough', { date: fmtDay(status.data.auditedThrough, lang), hour: status.data.auditHour }) : t('trends.neverAudited')}
        {status.data.notifications[0] && <> · {t(`trends.note.${status.data.notifications[0].status}`, { to: status.data.notifications[0].to })}</>}</p>}
      {days.length === 0 ? <Note>{t('trends.empty')}</Note> : <>
        <div className="grid grid-cols-2 gap-2.5 md:grid-cols-4">
          <Kpi label={t('trends.occupancy')} value={`${d.totals.occupancyPct}%`} />
          <Kpi label="ADR" value={inr(Math.round(d.totals.adrPaise / 100) * 100)} hint={t('trends.adr')} />
          <Kpi label="RevPAR" value={inr(Math.round(d.totals.revparPaise / 100) * 100)} hint={t('trends.revpar')} />
          <Kpi label={t('trends.revenue')} value={inr(d.totals.roomRevenue + d.totals.fnbRevenue + d.totals.otherRevenue)} />
        </div>
        <div className="viz grid gap-4 lg:grid-cols-2" onMouseLeave={() => setHover(null)}>
          <figure className="rounded-2xl border border-line bg-surface p-4 shadow-card">
            <figcaption className="mb-1 flex items-baseline gap-2"><b>{t('trends.occupancy')}</b><span className="text-xs text-muted">{t('trends.perDay')}</span>
              {h && <span className="num ml-auto text-sm">{label(hover!)}: <b>{h.occupancyPct}%</b> ({h.roomsSold}/{h.roomsTotal - h.roomsOoo})</span>}</figcaption>
            <svg viewBox={`0 0 ${W} ${H}`} className="w-full" role="img" aria-label={days.map(v => `${v.businessDate}: ${v.occupancyPct}%`).join(', ')}>
              {[0, 50, 100].map(g => <g key={g}><line x1={PAD.l} x2={W - PAD.r} y1={yOcc(g)} y2={yOcc(g)} className="stroke-[var(--line)]" strokeWidth={1} /><text x={PAD.l - 6} y={yOcc(g) + 4} textAnchor="end" className="fill-[var(--muted)] text-[11px]">{g}%</text></g>)}
              <polyline fill="none" stroke="var(--series-1)" strokeWidth={2} strokeLinejoin="round" points={days.map((v, i) => `${x(i)},${yOcc(v.occupancyPct)}`).join(' ')} />
              {hover != null && <><line x1={x(hover)} x2={x(hover)} y1={PAD.t} y2={H - PAD.b} className="stroke-[var(--muted)]" strokeDasharray="3 3" /><circle cx={x(hover)} cy={yOcc(days[hover]!.occupancyPct)} r={5} fill="var(--series-1)" stroke="var(--surface)" strokeWidth={2} /></>}
              {days.map((_, i) => <rect key={i} x={x(i) - (W - PAD.l) / Math.max(1, days.length) / 2} y={0} width={(W - PAD.l) / Math.max(1, days.length)} height={H} fill="transparent" onMouseEnter={() => setHover(i)} />)}
              <text x={PAD.l} y={H - 4} className="fill-[var(--muted)] text-[11px]">{label(0)}</text><text x={W - PAD.r} y={H - 4} textAnchor="end" className="fill-[var(--muted)] text-[11px]">{label(days.length - 1)}</text>
            </svg>
          </figure>
          <figure className="rounded-2xl border border-line bg-surface p-4 shadow-card">
            <figcaption className="mb-1 flex flex-wrap items-baseline gap-x-3 gap-y-1"><b>{t('trends.revenue')}</b>
              <span className="flex items-center gap-1 text-xs text-muted"><i className="inline-block size-2.5 rounded-sm bg-[var(--series-1)]" />{t('trends.rooms')}</span>
              <span className="flex items-center gap-1 text-xs text-muted"><i className="inline-block size-2.5 rounded-sm bg-[var(--series-2)]" />{t('trends.food')}</span>
              {h && <span className="num ml-auto text-sm">{label(hover!)}: <b>{inr(h.roomRevenue)}</b> + <b>{inr(h.fnbRevenue)}</b></span>}</figcaption>
            <svg viewBox={`0 0 ${W} ${H}`} className="w-full" role="img" aria-label={days.map(v => `${v.businessDate}: rooms ${v.roomRevenue / 100}, food ${v.fnbRevenue / 100}`).join('; ')}>
              {[0, 0.5, 1].map(g => <g key={g}><line x1={PAD.l} x2={W - PAD.r} y1={yRev(maxRev * g)} y2={yRev(maxRev * g)} className="stroke-[var(--line)]" strokeWidth={1} /><text x={PAD.l - 6} y={yRev(maxRev * g) + 4} textAnchor="end" className="fill-[var(--muted)] text-[11px]">{short(maxRev * g)}</text></g>)}
              {days.map((v, i) => {
                const roomTop = yRev(v.roomRevenue), foodTop = yRev(v.roomRevenue + v.fnbRevenue);
                return <g key={i} opacity={hover == null || hover === i ? 1 : 0.55} onMouseEnter={() => setHover(i)}>
                  <rect x={x(i) - bw / 2} y={roomTop} width={bw} height={Math.max(0, H - PAD.b - roomTop)} fill="var(--series-1)" rx={v.fnbRevenue ? 0 : 3} />
                  {v.fnbRevenue > 0 && <rect x={x(i) - bw / 2} y={foodTop} width={bw} height={Math.max(0, roomTop - foodTop - 2)} fill="var(--series-2)" rx={3} />}
                  <rect x={x(i) - bw} y={0} width={bw * 2} height={H} fill="transparent" />
                </g>;
              })}
              <text x={PAD.l} y={H - 4} className="fill-[var(--muted)] text-[11px]">{label(0)}</text><text x={W - PAD.r} y={H - 4} textAnchor="end" className="fill-[var(--muted)] text-[11px]">{label(days.length - 1)}</text>
            </svg>
          </figure>
        </div>
        <details className="text-sm"><summary className="cursor-pointer text-muted">{t('trends.table')}</summary>
          <div className="mt-2 overflow-x-auto rounded-xl border border-line"><table className="w-full text-sm"><thead><tr className="bg-surface-2 text-left">
            {['date', 'sold', 'occ', 'adr', 'rooms', 'food', 'noShows'].map(c => <th key={c} className="px-3 py-2">{t(`trends.col.${c}`)}</th>)}</tr></thead>
            <tbody>{[...days].reverse().map(v => <tr key={v.businessDate} className="num border-t border-line"><td className="px-3 py-1.5">{fmtDay(v.businessDate, lang)}</td><td className="px-3">{v.roomsSold}</td>
              <td className="px-3">{v.occupancyPct}%</td><td className="px-3">{inr(v.adrPaise)}</td><td className="px-3">{inr(v.roomRevenue)}</td><td className="px-3">{inr(v.fnbRevenue)}</td><td className="px-3">{v.noShows}</td></tr>)}</tbody></table></div>
        </details>
      </>}
    </section>
  );
}

const Kpi = ({ label, value, hint }: { label: string; value: string; hint?: string }) => (
  <div className="rounded-2xl border border-line bg-surface p-3.5 shadow-card" title={hint}><p className="text-sm text-muted">{label}</p><p className="num mt-1 text-2xl font-extrabold">{value}</p>{hint && <p className="truncate text-xs text-muted">{hint}</p>}</div>
);
