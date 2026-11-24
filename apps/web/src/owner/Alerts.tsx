/**
 * The owner's alerts (S17), at the top of the owner summary on the phone: what needs a look today. Tapping an alert
 * opens its detail (who, when, how much), each with a link to the screen where it can be acted on. Owners and managers.
 * Not shown on the cloud's copy of a hotel that runs on its own PC (its alerts are on the PC).
 */
import type { AlertKey } from '@pahuna/domain';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { api, ApiError, type Me } from '../api';
import { fmtDay, fmtTime, inr } from '../format';
import { Icon, type IconName } from '../ui/Icon';
import { linkTo, type ScreenLink } from './links';

interface AlertItem { id: string; at: string | null; what: string; by: string | null; amountPaise: number | null; count?: number; link: ScreenLink }
interface Alert { key: AlertKey; tone: 'danger' | 'warn'; count: number; amountPaise: number | null; items: AlertItem[] }
export interface Alerts { today: string; limitPaise: number; alerts: Alert[] }

const ICON: Record<AlertKey, IconName> = { nightAudit: 'moon', unbilledKots: 'chef', cashShort: 'cash', bigMoney: 'rupee', leaks: 'shield', formC: 'idcard', dirtyRooms: 'sparkle', lowStock: 'box' };
const LEAK_DAY_END = ['unbilledKots', 'zeroClosed', 'earlyCheckouts'];
/** Alerts with one screen to open for all their lines (the others link line by line). */
const OPENS: AlertKey[] = ['cashShort', 'leaks', 'formC', 'dirtyRooms', 'lowStock'];
const istDay = (iso: string) => new Date(Date.parse(iso) + 330 * 60_000).toISOString().slice(0, 10);

export function AlertsPanel({ me }: { me: Me }) {
  const { t, i18n } = useTranslation();
  const lang = i18n.language;
  const q = useQuery({ queryKey: ['owner-alerts'], queryFn: () => api<Alerts>('/owner/alerts'), refetchInterval: 60_000, retry: (n, e) => !(e instanceof ApiError && e.status < 500) && n < 2 });
  const [open, setOpen] = useState<AlertKey | null>(null);
  if (q.isPending || q.isError) return null; // the summary below still shows; a cloud copy has no alerts here
  const { alerts } = q.data;
  const when = (iso: string | null) => (iso ? `${istDay(iso) === q.data.today ? '' : `${fmtDay(istDay(iso), lang)} `}${fmtTime(iso, lang)}` : '');
  const itemText = (a: Alert, i: AlertItem) => a.key === 'leaks' ? t(`${LEAK_DAY_END.includes(i.what) ? 'leaksDayEnd' : 'leaks'}.${i.what}`) : a.key === 'nightAudit' ? fmtDay(i.what, lang) : i.what;
  const itemSub = (a: Alert, i: AlertItem) => [
    a.key === 'formC' && i.at ? t(Date.parse(i.at) < Date.now() ? 'alerts.overdueSince' : 'alerts.dueAt', { time: when(i.at) }) : a.key !== 'nightAudit' ? when(i.at) : '',
    i.count ? t('alerts.lines', { count: i.count }) : '', i.by ?? '',
  ].filter(Boolean).join(' · ');

  return (
    <section className="rounded-2xl border border-line bg-surface shadow-card" aria-labelledby="alerts-title">
      <header className="flex items-center gap-2 px-4 pb-2 pt-4">
        <Icon name="alert" size={18} className={alerts.length ? 'text-due' : 'text-vac'} />
        <h3 id="alerts-title" className="flex-1 font-bold">{t('alerts.title')}</h3>
        <span className={`rounded-full px-2.5 py-0.5 text-xs font-bold ${alerts.length ? 'bg-due-soft text-due' : 'bg-vac-soft text-vac'}`}>{alerts.length || t('alerts.clear')}</span>
      </header>
      {alerts.length === 0 ? <p className="px-4 pb-4 text-sm text-muted">{t('alerts.allClear')}</p> : (
        <ul className="divide-y divide-line border-t border-line">
          {alerts.map(a => {
            const shown = open === a.key, more = linkTo(a.items[0]?.link ?? null, me);
            return (
              <li key={a.key}>
                <button type="button" onClick={() => setOpen(shown ? null : a.key)} aria-expanded={shown}
                  className="flex min-h-14 w-full items-center gap-3 px-4 py-2.5 text-left hover:bg-surface-2">
                  <span className={`grid size-9 shrink-0 place-items-center rounded-full ${a.tone === 'danger' ? 'bg-red-soft text-red' : 'bg-due-soft text-due'}`}><Icon name={ICON[a.key]} size={18} /></span>
                  <span className="min-w-0 flex-1">
                    <b className="block">{t(`alerts.key.${a.key}`, { count: a.count })}</b>
                    <small className="block truncate text-muted">{t(`alerts.why.${a.key}`, { amount: inr(q.data.limitPaise) })}</small>
                  </span>
                  {a.amountPaise ? <b className="num shrink-0">{inr(a.amountPaise)}</b> : null}
                  <Icon name={shown ? 'minus' : 'plus'} size={16} className="shrink-0 text-muted" />
                </button>
                {shown && (
                  <div className="bg-surface-2 px-4 pb-3 pt-1">
                    <ul className="divide-y divide-line">
                      {a.items.slice(0, 20).map(i => {
                        const to = linkTo(i.link, me);
                        return (
                          <li key={i.id} className="flex items-start gap-2 py-2 text-sm">
                            <span className="min-w-0 flex-1">
                              {to ? <Link to={to} className="font-semibold text-brand underline-offset-2 hover:underline">{itemText(a, i)}</Link> : <b>{itemText(a, i)}</b>}
                              <small className="block text-muted">{itemSub(a, i)}</small>
                            </span>
                            {i.amountPaise ? <b className="num">{inr(Math.abs(i.amountPaise))}</b> : null}
                          </li>);
                      })}
                    </ul>
                    {a.items.length > 20 && <p className="pt-1 text-xs text-muted">{t('alerts.more', { count: a.items.length - 20 })}</p>}
                    {more && OPENS.includes(a.key) && <Link to={more} className="mt-1 inline-flex min-h-10 items-center gap-1 text-sm font-semibold text-brand">{t(`alerts.open.${a.key}`)}<Icon name="arrow" size={15} /></Link>}
                  </div>)}
              </li>);
          })}
        </ul>)}
    </section>
  );
}
