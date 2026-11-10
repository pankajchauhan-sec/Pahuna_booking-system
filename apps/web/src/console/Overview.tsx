/** Overview: the numbers that need Cynatech today, each one a link to its list; then who needs a call. */
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { api } from '../api';
import { Icon } from '../ui/Icon';
import { useClients, type ConsoleMe } from './data';
import { Empty, PageHead, Panel, StatusTag, Warnings } from './parts';

interface Ov { clients: number; offline: number; attention: number; trialsEnding: number; renewalsDue: number; newEnquiries: number | null; openRequests: number | null; openAlerts: number }

export function Overview({ me }: { me: ConsoleMe }) {
  const { t } = useTranslation();
  const o = useQuery({ queryKey: ['console', 'overview'], queryFn: () => api<Ov>('/platform/overview') });
  const clients = useClients();
  const d = o.data;
  const rows: { n: number | null | undefined; label: string; to: string; warn?: boolean }[] = [
    { n: d?.clients, label: t('cn.ov.clients'), to: '/clients' },
    { n: d?.offline, label: t('cn.ov.offline'), to: '/clients?edition=local' },
    { n: d?.attention, label: t('cn.ov.attention'), to: '/clients?show=attention', warn: true },
    { n: d?.trialsEnding, label: t('cn.ov.trials'), to: '/renewals?kind=trial', warn: true },
    { n: d?.renewalsDue, label: t('cn.ov.renewals'), to: '/renewals?kind=paid', warn: true },
    ...(d?.newEnquiries != null ? [{ n: d.newEnquiries, label: t('cn.ov.enquiries'), to: '/enquiries?status=new', warn: true }] : []),
    ...(d?.openRequests != null ? [{ n: d.openRequests, label: t('cn.ov.requests'), to: '/requests', warn: true }] : []),
    { n: d?.openAlerts, label: t('cn.ov.alerts'), to: '/health', warn: true },
  ];
  const attention = (clients.data?.clients ?? []).filter(c => c.warnings.length || c.renewal).slice(0, 10);

  return (
    <>
      <PageHead title={t('cn.nav.overview')} sub={t('cn.ov.hello', { name: me.user.name.split(' ')[0] })}>
        {me.can.includes('create_client') && <Link to="/clients/new" className="btn-primary inline-flex min-h-10 items-center gap-2 rounded-[10px] px-4 font-semibold"><Icon name="plus" size={18} />{t('cn.newClient')}</Link>}
      </PageHead>
      <div className="grid gap-5 lg:grid-cols-[minmax(280px,360px)_1fr]">
        <Panel title={t('cn.ov.today')} icon="chart">
          <ul className="-my-1 divide-y divide-line">
            {rows.map(r => (
              <li key={r.to}>
                <Link to={r.to} className="group flex items-center gap-3 py-2.5">
                  <span className={`num w-10 text-right text-xl font-extrabold ${r.warn && r.n ? 'text-due' : ''}`}>{r.n ?? '—'}</span>
                  <span className="flex-1 text-[15px]">{r.label}</span>
                  <Icon name="arrow" size={16} className="text-muted group-hover:text-brand" />
                </Link>
              </li>
            ))}
          </ul>
        </Panel>
        <Panel title={t('cn.ov.needsCall')} icon="phone">
          {attention.length === 0 ? <Empty>{t('console.allGood')}</Empty> : (
            <ul className="-my-1 divide-y divide-line">
              {attention.map(c => (
                <li key={c.id}>
                  <Link to={`/clients/${c.id}`} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2.5 hover:text-brand">
                    <span className="min-w-0 flex-1"><b className="block truncate">{c.name}</b><small className="text-muted">{c.city} · {t(c.mode === 'local' ? 'console.offlineEd' : 'console.cloudEd')}{c.owner?.mobile ? ` · ${c.owner.mobile}` : ''}</small></span>
                    <StatusTag c={c} />
                    <Warnings list={c.warnings} />
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </Panel>
      </div>
    </>
  );
}
