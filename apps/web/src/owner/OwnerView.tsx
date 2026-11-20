/**
 * The owner's day at a glance (phone first). For a hotel on the offline edition, opened on the cloud, this is the
 * copy the hotel's PC last synced, with the time of that sync ("as of 10:42") and a warning when it is old (D-16).
 */
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { api, type Me } from '../api';
import { fmtDay, fmtTime, inr } from '../format';
import { Icon } from '../ui/Icon';
import { errText, Note } from '../ui/kit';
import { AlertsPanel } from './Alerts';
import { AuditLog } from './AuditLog';
import { Trends } from './Trends';

interface OwnerDay {
  today: string; source: 'live' | 'synced_copy'; asOf: string | null; stale: boolean; appVersion: string | null; backupAt: string | null;
  rooms: { total: number; outOfOrder: number; occupied: number; occupancyPct: number };
  arrivals: { expected: number; arrived: number }; departures: { expected: number; left: number };
  sales: { invoices: number; totalPaise: number; taxPaise: number }; collected: { totalPaise: number; byMode: Record<string, number> };
  inHouse: { room: string; guest: string; departure: string; nights: number }[];
  recentInvoices: { number: string; date: string; guest: string; totalPaise: number }[];
  next7: { date: string; occupied: number }[];
}

export function OwnerView({ me }: { me: Me }) {
  const { t, i18n } = useTranslation();
  const lang = i18n.language;
  const q = useQuery({ queryKey: ['owner-today'], queryFn: () => api<OwnerDay>('/owner/today'), refetchInterval: 60_000 });
  if (q.isPending) return <p className="text-muted">{t('common.loading')}</p>;
  if (q.isError) return <Note tone="danger">{errText(q.error)}</Note>;
  const d = q.data, copy = d.source === 'synced_copy';
  const mins = d.asOf ? Math.round((Date.now() - Date.parse(d.asOf)) / 60_000) : null;
  const peak = Math.max(1, d.rooms.total - d.rooms.outOfOrder);
  return (
    <div className="mx-auto flex max-w-5xl flex-col gap-4">
      {copy && (d.asOf
        ? <div className={`flex flex-wrap items-center gap-2 rounded-xl px-4 py-3 text-sm ${d.stale ? 'bg-due-soft text-due' : 'bg-brand-soft text-ink'}`}>
          <Icon name={d.stale ? 'alert' : 'monitor'} size={18} />
          <b>{t('owner.asOf', { time: `${fmtDay(new Date(Date.parse(d.asOf) + 330 * 60_000).toISOString().slice(0, 10), lang)} ${fmtTime(d.asOf, lang)}` })}</b>
          <span className="text-muted">{mins != null && mins < 120 ? t('owner.minsAgo', { count: mins }) : ''} · {t(d.stale ? 'owner.staleHint' : 'owner.copyHint', { name: me.property.name })}</span>
        </div>
        : <Note tone="warn">{t('owner.neverSynced')}</Note>)}
      {!copy && <AlertsPanel me={me} />}

      <div className="grid grid-cols-2 gap-2.5 md:grid-cols-4">
        <Tile icon="bed" label={t('owner.occupied')} value={`${d.rooms.occupied}/${peak}`} sub={`${d.rooms.occupancyPct}%${d.rooms.outOfOrder ? ` · ${t('owner.ooo', { count: d.rooms.outOfOrder })}` : ''}`} />
        <Tile icon="in" label={t('owner.arrivals')} value={`${d.arrivals.arrived}`} sub={t('owner.stillComing', { count: d.arrivals.expected })} />
        <Tile icon="out" label={t('owner.departures')} value={`${d.departures.left}`} sub={t('owner.stillToLeave', { count: d.departures.expected })} />
        <Tile icon="rupee" label={t('owner.collected')} value={inr(d.collected.totalPaise)} sub={Object.entries(d.collected.byMode).filter(([, v]) => v).map(([m, v]) => `${t(`pay.${m}`)} ${inr(v)}`).join(' · ') || '—'} />
      </div>

      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
        <section className="rounded-2xl border border-line bg-surface p-4 shadow-card">
          <h3 className="mb-3 font-bold">{t('owner.next7')}</h3>
          <div className="flex h-36 items-end gap-2" role="img" aria-label={d.next7.map(n => `${n.date}: ${n.occupied}`).join(', ')}>
            {d.next7.map(n => (
              <div key={n.date} className="flex flex-1 flex-col items-center gap-1">
                <span className="num text-xs font-semibold">{n.occupied}</span>
                <div className="w-full rounded-t-md bg-brand/80" style={{ height: `${Math.max(4, (n.occupied / peak) * 100)}px` }} />
                <span className="text-[11px] text-muted">{fmtDay(n.date, lang).split(' ')[0]}</span>
              </div>
            ))}
          </div>
        </section>
        <section className="rounded-2xl border border-line bg-surface p-4 shadow-card">
          <h3 className="mb-1 font-bold">{t('owner.salesToday')}</h3>
          <p className="num text-3xl font-extrabold">{inr(d.sales.totalPaise)}</p>
          <p className="text-sm text-muted">{t('owner.invoices', { count: d.sales.invoices })} · GST {inr(d.sales.taxPaise)}</p>
          <ul className="mt-3 divide-y divide-line text-sm">
            {d.recentInvoices.slice(0, 5).map(i => <li key={i.number} className="flex justify-between gap-2 py-1.5"><span className="num text-muted">{i.number}</span><span className="flex-1 truncate">{i.guest}</span><b className="num">{inr(i.totalPaise)}</b></li>)}
          </ul>
        </section>
      </div>

      <section className="rounded-2xl border border-line bg-surface shadow-card">
        <h3 className="px-4 pb-2 pt-4 font-bold">{t('owner.inHouse', { count: d.inHouse.length })}</h3>
        {d.inHouse.length === 0 ? <p className="px-4 pb-4 text-sm text-muted">—</p> : (
          <ul className="divide-y divide-line">
            {d.inHouse.map(s => <li key={`${s.room}-${s.guest}`} className="flex items-center gap-3 px-4 py-2.5 text-sm">
              <b className="num w-12 text-base">{s.room}</b><span className="flex-1 truncate">{s.guest}</span>
              <span className={s.departure <= d.today ? 'font-semibold text-due' : 'text-muted'}>{s.departure <= d.today ? t('owner.leavingToday') : t('owner.until', { date: fmtDay(s.departure, lang) })}</span>
            </li>)}
          </ul>)}
      </section>
      <Trends me={me} />
      {!copy && <AuditLog />}
      {copy && d.backupAt && <p className="text-center text-xs text-muted">{t('owner.backup', { time: fmtDay(new Date(Date.parse(d.backupAt) + 330 * 60_000).toISOString().slice(0, 10), lang) })}{d.appVersion ? ` · Pahuna ${d.appVersion}` : ''}</p>}
    </div>
  );
}

function Tile({ icon, label, value, sub }: { icon: Parameters<typeof Icon>[0]['name']; label: string; value: string; sub: string }) {
  return (
    <div className="rounded-2xl border border-line bg-surface p-3.5 shadow-card">
      <p className="flex items-center gap-1.5 text-sm text-muted"><Icon name={icon} size={16} />{label}</p>
      <p className="num mt-1 text-2xl font-extrabold">{value}</p>
      <p className="truncate text-xs text-muted">{sub}</p>
    </div>
  );
}
