/** System health: licence alerts (key reuse, revoked key, tampering, wrong clock) and offline PCs that have gone quiet. */
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { api } from '../api';
import { Button, errText, Seg, useToast } from '../ui/kit';
import { ago, fmtWhen, useClients, type ConsoleMe } from './data';
import { Empty, PageHead, Panel, Tag, Warnings } from './parts';

interface Alert { id: number; at: string; kind: string; property: string | null; slug: string | null; detail: Record<string, unknown>; seenBy: string | null; seenAt: string | null }
const SERIOUS = ['reuse_attempt', 'revoked_key_used', 'renewal_rejected', 'tamper_reported'];

export function Health({ me }: { me: ConsoleMe }) {
  const { t, i18n } = useTranslation();
  const [all, setAll] = useState<'open' | 'all'>('open');
  const alerts = useQuery({ queryKey: ['console', 'alerts', all], queryFn: () => api<{ alerts: Alert[] }>(`/platform/alerts${all === 'all' ? '?all=1' : ''}`) });
  const clients = useClients(), qc = useQueryClient(), toast = useToast();
  const pcs = (clients.data?.clients ?? []).filter(c => c.mode === 'local');
  const ack = async (id: number) => { try { await api(`/platform/alerts/${id}/ack`, { method: 'POST' }); await qc.invalidateQueries({ queryKey: ['console'] }); } catch (e) { toast(errText(e), 'error'); } };
  return (
    <>
      <PageHead title={t('cn.nav.health')} sub={t('cn.health.sub')} />
      <div className="grid gap-5 xl:grid-cols-[1fr_1fr]">
        <Panel title={t('console.alerts')} icon="shield" actions={<Seg label={t('cn.f.show')} value={all} onChange={setAll} options={[{ v: 'open', label: t('cn.health.open') }, { v: 'all', label: t('cn.f.everyone') }]} />}>
          {alerts.data && alerts.data.alerts.length === 0 ? <Empty>{t('console.noAlerts')}</Empty> : (
            <ul className="-my-1 divide-y divide-line">{(alerts.data?.alerts ?? []).map(a => (
              <li key={a.id} className="flex flex-wrap items-center gap-2 py-2.5 text-sm">
                <Tag tone={a.seenAt ? 'muted' : SERIOUS.includes(a.kind) ? 'bad' : 'warn'}>{t(`console.alert.${a.kind}`)}</Tag>
                <b>{a.property ?? t('console.unknownKey')}</b><span className="text-muted">{fmtWhen(a.at, i18n.language)}</span>
                {typeof a.detail.rule === 'string' && <span className="w-full text-xs">{t(`console.reuseRule.${a.detail.rule}`)}</span>}
                {a.kind === 'unknown_build' && <span className="w-full text-xs">{t('console.unknownBuildNote')}</span>}
                <span className="w-full truncate text-xs text-muted">{Object.entries(a.detail).map(([k, v]) => `${k}: ${String(v)}`).join(' · ')}</span>
                {a.seenAt ? <small className="text-muted">{t('cn.health.handledBy', { who: a.seenBy })}</small>
                  : me.can.includes('ack_alert') && <Button className="!min-h-8 !px-3 text-sm" icon="check" onClick={() => void ack(a.id)}>{t('console.handled')}</Button>}
              </li>))}</ul>
          )}
        </Panel>
        <Panel title={t('cn.health.pcs')} icon="monitor">
          {pcs.length === 0 ? <Empty>{t('cn.health.noPcs')}</Empty> : (
            <ul className="-my-1 divide-y divide-line">{pcs.map(c => (
              <li key={c.id} className="flex flex-wrap items-center gap-2 py-2.5 text-sm">
                <span className="min-w-0 flex-1"><Link to={`/clients/${c.id}`} className="font-bold hover:text-brand">{c.name}</Link>
                  <small className="block text-muted">{c.device ?? t('cn.notActivated')}{c.appVersion ? ` · v${c.appVersion}` : ''} · {t('cn.synced')} {ago(c.syncedAt, t)} · {t('cn.pc.backup')} {ago(c.backupAt, t)}</small></span>
                <Warnings list={c.warnings} />
              </li>))}</ul>
          )}
        </Panel>
      </div>
    </>
  );
}
