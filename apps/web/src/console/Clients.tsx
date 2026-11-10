/** Clients: every hotel, cloud or offline, with search and filters. A row opens the client. */
import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { Icon } from '../ui/Icon';
import { errText, Input, Note } from '../ui/kit';
import { ago, daysTo, fmtDate, useClients, type Client, type ConsoleMe } from './data';
import { PageHead, Select, StatusTag, Warnings } from './parts';

export function Clients({ me }: { me: ConsoleMe }) {
  const { t, i18n } = useTranslation();
  const [sp, setSp] = useSearchParams(), nav = useNavigate();
  const q = sp.get('q') ?? '', edition = sp.get('edition') ?? 'all', plan = sp.get('plan') ?? 'all', status = sp.get('status') ?? 'all', show = sp.get('show') ?? 'all';
  const set = (k: string, v: string) => setSp(p => { const n = new URLSearchParams(p); if (!v || v === 'all') n.delete(k); else n.set(k, v); return n; }, { replace: true });
  const data = useClients();
  const list = useMemo(() => (data.data?.clients ?? []).filter((c: Client) => {
    const s = q.trim().toLowerCase();
    if (s && ![c.name, c.slug, c.city, c.legalName, c.gstin ?? '', c.owner?.name ?? '', c.owner?.mobile ?? '', c.device ?? ''].some(x => x.toLowerCase().includes(s))) return false;
    if (edition !== 'all' && c.mode !== edition) return false;
    if (plan !== 'all' && c.plan !== plan) return false;
    if (status !== 'all' && c.status !== status) return false;
    if (show === 'attention' && !c.warnings.length) return false;
    if (show === 'trial' && c.renewal !== 'trial_ending' && c.renewal !== 'trial_ended') return false;
    if (show === 'renewal' && c.renewal !== 'due' && c.renewal !== 'expired') return false;
    return true;
  }), [data.data, q, edition, plan, status, show]);

  return (
    <>
      <PageHead title={t('cn.nav.clients')} sub={data.data ? t('cn.clients.count', { shown: list.length, count: data.data.clients.length }) : undefined}>
        {me.can.includes('create_client') && <Link to="/clients/new" className="btn-primary inline-flex min-h-10 items-center gap-2 rounded-[10px] px-4 font-semibold"><Icon name="plus" size={18} />{t('cn.newClient')}</Link>}
      </PageHead>
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <div className="relative min-w-[220px] flex-1">
          <Icon name="search" size={18} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted" />
          <Input value={q} onChange={e => set('q', e.target.value)} placeholder={t('cn.clients.search')} aria-label={t('cn.clients.search')} className="pl-10" />
        </div>
        <Select label={t('cn.f.edition')} value={edition} onChange={v => set('edition', v)} options={[{ v: 'all', label: t('cn.f.anyEdition') }, { v: 'cloud', label: t('console.cloudEd') }, { v: 'local', label: t('console.offlineEd') }]} />
        <Select label={t('cn.f.plan')} value={plan} onChange={v => set('plan', v)} options={[{ v: 'all', label: t('cn.f.anyPlan') }, ...['rooms', 'rest', 'both'].map(p => ({ v: p, label: t(`cn.plan.${p}`) }))]} />
        <Select label={t('cn.f.status')} value={status} onChange={v => set('status', v)} options={[{ v: 'all', label: t('cn.f.anyStatus') }, ...['trial', 'active', 'suspended'].map(s => ({ v: s, label: t(`cn.status.${s}`) }))]} />
        <Select label={t('cn.f.show')} value={show} onChange={v => set('show', v)} options={[{ v: 'all', label: t('cn.f.everyone') }, { v: 'attention', label: t('console.needsCall') },
          { v: 'trial', label: t('cn.f.trialEnding') }, { v: 'renewal', label: t('cn.f.renewalDue') }]} />
      </div>
      {data.isError && <Note tone="danger">{errText(data.error)}</Note>}
      <div className="overflow-x-auto rounded-2xl border border-line bg-surface shadow-card">
        <table className="w-full min-w-[960px] text-sm">
          <thead><tr className="border-b border-line bg-surface-2 text-left">
            {['client', 'edition', 'plan', 'status', 'pc', 'owner', 'needs'].map(h => <th key={h} className="px-3 py-2.5 font-semibold">{t(`cn.col.${h}`)}</th>)}
          </tr></thead>
          <tbody>
            {list.map(c => {
              const due = c.status === 'trial' ? c.trialEndsAt : c.validUntil, left = daysTo(due);
              return (
                <tr key={c.id} className="cursor-pointer border-b border-line align-top last:border-0 hover:bg-surface-2" onClick={() => void nav(`/clients/${c.id}`)}>
                  <td className="px-3 py-2.5"><Link to={`/clients/${c.id}`} className="font-bold hover:text-brand" onClick={e => e.stopPropagation()}>{c.name}</Link><small className="block text-muted">{c.slug} · {c.city || '—'}</small></td>
                  <td className="px-3 py-2.5">{t(c.mode === 'local' ? 'console.offlineEd' : 'console.cloudEd')}{c.appVersion && <small className="block text-muted">v{c.appVersion}</small>}</td>
                  <td className="px-3 py-2.5">{t(`cn.plan.${c.plan}`)}</td>
                  <td className="px-3 py-2.5"><StatusTag c={c} />{due && <small className="mt-0.5 block text-muted">{fmtDate(due, i18n.language)}{left != null && left >= 0 && left <= 30 ? ` · ${t('cn.daysLeft', { count: left })}` : ''}</small>}</td>
                  <td className="px-3 py-2.5">{c.mode === 'local' ? <>{c.device ?? <span className="text-muted">{t('cn.notActivated')}</span>}<small className="block text-muted">{t('cn.synced')} {ago(c.syncedAt, t)}</small></> : <span className="text-muted">—</span>}</td>
                  <td className="px-3 py-2.5">{c.owner ? <>{c.owner.name}<small className="block text-muted">{c.owner.mobile ?? c.owner.email}{c.owner.status === 'invited' ? ` · ${t('cn.invited')}` : ''}</small></> : '—'}</td>
                  <td className="px-3 py-2.5"><Warnings list={c.warnings} />{c.openRequests > 0 && <small className="mt-1 block text-brand">{t('cn.openRequests', { count: c.openRequests })}</small>}</td>
                </tr>
              );
            })}
            {data.data && list.length === 0 && <tr><td colSpan={7} className="px-3 py-8 text-center text-muted">{t('cn.clients.none')}</td></tr>}
          </tbody>
        </table>
      </div>
    </>
  );
}
