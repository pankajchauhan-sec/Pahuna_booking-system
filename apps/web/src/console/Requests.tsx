/** Requests: identity changes clients asked for (Admin → Business details). Apply opens the client's identity editor. */
import { shownValue } from '../ui/LogoField';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { api } from '../api';
import { Button, errText, Seg, useToast } from '../ui/kit';
import { useAct } from './ClientPage';
import { fmtWhen, type IdRequest } from './data';
import { Empty, PageHead, Tag } from './parts';

const LABEL: Record<string, string> = { ownerReset: 'cn.req.ownerReset', name: 'cn.id.name', legalName: 'cn.id.legalName', address: 'cn.id.address', city: 'cn.id.city', gstin: 'cn.id.gstin', invoicePrefix: 'cn.id.prefix', logoUrl: 'cn.id.logo' };

export function Requests() {
  const { t, i18n } = useTranslation();
  const [status, setStatus] = useState<'open' | 'all'>('open');
  const q = useQuery({ queryKey: ['console', 'requests', status], queryFn: () => api<{ requests: IdRequest[] }>(`/platform/requests?status=${status}`) });
  const act = useAct(), toast = useToast();
  return (
    <>
      <PageHead title={t('cn.nav.requests')} sub={t('cn.req.sub')}>
        <Seg label={t('cn.f.show')} value={status} onChange={setStatus} options={[{ v: 'open', label: t('cn.req.open') }, { v: 'all', label: t('cn.f.everyone') }]} />
      </PageHead>
      {q.data && q.data.requests.length === 0 ? <Empty>{t('cn.req.none')}</Empty> : (
        <ul className="flex flex-col gap-3">
          {(q.data?.requests ?? []).map(r => (
            <li key={r.id} className="rounded-2xl border border-line bg-surface p-4 shadow-card">
              <div className="mb-2 flex flex-wrap items-center gap-2">
                <Link to={`/clients/${r.propertyId}`} className="font-bold hover:text-brand">{r.property}</Link>
                <span className="text-sm text-muted">{t('cn.req.asked', { who: r.by, when: fmtWhen(r.at, i18n.language) })}</span>
                <span className="flex-1" /><Tag tone={r.status === 'open' ? 'warn' : r.status === 'done' ? 'ok' : 'muted'}>{t(`cn.req.status.${r.status}`)}</Tag>
              </div>
              <table className="w-full text-sm"><tbody>
                {Object.entries(r.changes).map(([k, v]) => k === 'ownerReset'
                  ? <tr key={k} className="border-t border-line"><td className="w-40 py-1.5 font-semibold text-due">{t(LABEL[k]!)}</td><td className="py-1.5 font-semibold" colSpan={2}>{v}</td></tr>
                  : <tr key={k} className="border-t border-line"><td className="w-40 py-1.5 text-muted">{t(LABEL[k] ?? k)}</td>
                  <td className="py-1.5"><s className="text-muted">{shownValue(r.current?.[k])}</s></td><td className="py-1.5 font-semibold">→ {shownValue(v)}</td></tr>)}
              </tbody></table>
              {r.note && <p className="mt-2 text-sm text-muted">“{r.note}”</p>}
              {r.reply && <p className="mt-2 text-sm">{t('cn.req.replied', { who: r.handledBy })}: {r.reply}</p>}
              {r.status === 'open' && <div className="mt-3 flex flex-wrap gap-2">
                <Link to={`/clients/${r.propertyId}`} className="btn-primary inline-flex min-h-9 items-center rounded-[10px] px-4 text-sm font-semibold">{t('cn.req.review')}</Link>
                {'ownerReset' in r.changes && <Button className="!min-h-9" onClick={() => void act(`/platform/requests/${r.id}`, { status: 'done', reply: t('cn.req.resetSentReply') }, t('cn.req.markedDone')).catch(e => toast(errText(e), 'error'))}>{t('cn.req.markDone')}</Button>}
                <Button className="!min-h-9" kind="ghost" onClick={() => void act(`/platform/requests/${r.id}`, { status: 'declined', reply: t('cn.req.declinedReply') }, t('cn.req.declined')).catch(e => toast(errText(e), 'error'))}>{t('cn.req.decline')}</Button>
              </div>}
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
