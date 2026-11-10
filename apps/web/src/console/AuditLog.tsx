/** Console audit log (admins): every console action, who did it, when, for which client, with before and after. Append-only. */
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { api } from '../api';
import { Input } from '../ui/kit';
import { AuditData } from './ClientPage';
import { fmtWhen, type AuditEntry } from './data';
import { Empty, PageHead } from './parts';

export function AuditLog() {
  const { t, i18n } = useTranslation();
  const q = useQuery({ queryKey: ['console', 'audit'], queryFn: () => api<{ entries: AuditEntry[] }>('/platform/audit') });
  const [s, setS] = useState('');
  const list = (q.data?.entries ?? []).filter(e => !s || [e.who, e.property ?? '', t(`cn.action.${e.action}`, { defaultValue: e.action })].some(x => x.toLowerCase().includes(s.toLowerCase())));
  return (
    <>
      <PageHead title={t('cn.nav.audit')} sub={t('cn.audit.sub')}>
        <Input value={s} onChange={e => setS(e.target.value)} placeholder={t('cn.audit.search')} aria-label={t('cn.audit.search')} className="!w-64" />
      </PageHead>
      {q.data && list.length === 0 ? <Empty>{t('cn.audit.none')}</Empty> : (
        <div className="overflow-x-auto rounded-2xl border border-line bg-surface shadow-card">
          <table className="w-full min-w-[820px] text-sm">
            <thead><tr className="border-b border-line bg-surface-2 text-left">{['when', 'who', 'what', 'client', 'details'].map(h => <th key={h} className="px-3 py-2.5 font-semibold">{t(`cn.audit.${h}`)}</th>)}</tr></thead>
            <tbody>{list.map(e => (
              <tr key={e.id} className="border-b border-line align-top last:border-0">
                <td className="num whitespace-nowrap px-3 py-2.5 text-muted">{fmtWhen(e.at, i18n.language)}</td>
                <td className="px-3 py-2.5">{e.who}</td>
                <td className="px-3 py-2.5 font-semibold">{t(`cn.action.${e.action}`, { defaultValue: e.action })}</td>
                <td className="px-3 py-2.5">{e.propertyId ? <Link to={`/clients/${e.propertyId}`} className="hover:text-brand">{e.property}</Link> : '—'}</td>
                <td className="px-3 py-2.5"><AuditData data={e.data} /></td>
              </tr>))}</tbody>
          </table>
        </div>
      )}
    </>
  );
}
