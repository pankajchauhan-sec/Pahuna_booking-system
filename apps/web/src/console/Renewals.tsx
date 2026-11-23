/** Renewals due: paid plans ending in the next 15 days or already lapsed, and trials ending or ended. */
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Link, useSearchParams } from 'react-router';
import { api } from '../api';
import { Icon } from '../ui/Icon';
import { Seg } from '../ui/kit';
import { daysTo, fmtDate, waLink, type Client } from './data';
import { Empty, PageHead, StatusTag } from './parts';

export function Renewals() {
  const { t, i18n } = useTranslation();
  const [sp, setSp] = useSearchParams();
  const kind = (sp.get('kind') ?? 'all') as 'all' | 'paid' | 'trial';
  const q = useQuery({ queryKey: ['console', 'renewals'], queryFn: () => api<{ days: number; clients: Client[] }>('/platform/renewals') });
  const list = (q.data?.clients ?? []).filter(c => kind === 'all' || (kind === 'trial' ? c.status === 'trial' : c.status !== 'trial'));
  return (
    <>
      <PageHead title={t('cn.nav.renewals')} sub={t('cn.ren.sub', { days: q.data?.days ?? 15 })}>
        <Seg label={t('cn.f.show')} value={kind} onChange={v => setSp(v === 'all' ? {} : { kind: v }, { replace: true })}
          options={[{ v: 'all', label: t('cn.f.everyone') }, { v: 'paid', label: t('cn.ren.paid') }, { v: 'trial', label: t('cn.ren.trials') }]} />
      </PageHead>
      {q.data && list.length === 0 ? <Empty>{t('cn.ren.none')}</Empty> : (
        <ul className="flex flex-col gap-2">
          {list.map(c => {
            const due = c.status === 'trial' ? c.trialEndsAt : c.validUntil, left = daysTo(due) ?? 0;
            return (
              <li key={c.id} className="flex flex-wrap items-center gap-3 rounded-xl border border-line bg-surface p-3.5 shadow-card">
                <div className={`num w-16 text-center ${left < 0 ? 'text-red' : 'text-due'}`}><b className="block text-2xl leading-none">{Math.abs(left)}</b><small>{t(left < 0 ? 'cn.ren.daysOver' : 'cn.ren.daysLeft', { count: Math.abs(left) })}</small></div>
                <div className="min-w-0 flex-1"><Link to={`/clients/${c.id}`} className="font-bold hover:text-brand">{c.name}</Link>
                  <small className="block text-muted">{t(`cn.plan.${c.plan}`)} · {t(c.mode === 'local' ? 'console.offlineEd' : 'console.cloudEd')} · {c.status === 'trial' ? t('cn.sub.trialEnds') : t('cn.sub.paidUntil')} {fmtDate(due, i18n.language)}</small></div>
                <StatusTag c={c} />
                {c.owner?.mobile && <a className="inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-line px-3 text-sm font-semibold hover:bg-surface-2" target="_blank" rel="noopener noreferrer"
                  href={waLink(c.owner.mobile, t(c.status === 'trial' ? 'cn.wa.trialEnding' : 'cn.wa.renewal', { name: c.owner.name, hotel: c.name, date: fmtDate(due, i18n.language) }))}><Icon name="chat" size={16} />{c.owner.mobile}</a>}
                <Link to={`/clients/${c.id}`} className="inline-flex min-h-9 items-center gap-1 rounded-lg px-3 text-sm font-semibold text-brand hover:bg-brand-soft">{t('cn.open')}<Icon name="arrow" size={16} /></Link>
              </li>
            );
          })}
        </ul>
      )}
    </>
  );
}
