/**
 * Pahuna Admin, Cynatech's console at admin.<base domain> (design: Overview / fleet). Sign-in needs the password and
 * the 6-digit code from an authenticator app. The fleet: every hotel, cloud or offline, with what needs a call today
 * (no sync for 3 days, old backups, no second backup copy, revoked keys, tampering alerts).
 */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { TFunction } from 'i18next';
import { api, ApiError } from '../api';
import { Icon } from '../ui/Icon';
import { Button, errText, Field, Input, Note, Seg, useToast } from '../ui/kit';

interface Hotel {
  id: string; slug: string; name: string; city: string; mode: 'cloud' | 'local'; plan: string; status: string; trialEndsAt: string | null; validUntil: string | null;
  device: string | null; activatedAt: string | null; renewedAt: string | null; syncedAt: string | null; appVersion: string | null; backupAt: string | null; backupCopyAt: string | null;
  openAlerts: number; seriousAlerts: number; warnings: string[];
}
interface Alert { id: number; at: string; kind: string; property: string | null; slug: string | null; detail: Record<string, unknown>; seenBy: string | null; seenAt: string | null }

const ago = (iso: string | null, t: TFunction) => {
  if (!iso) return t('console.never');
  const h = (Date.now() - Date.parse(iso)) / 3_600_000;
  return h < 1 ? t('console.minsAgo', { count: Math.max(1, Math.round(h * 60)) }) : h < 48 ? t('console.hoursAgo', { count: Math.round(h) }) : t('console.daysAgo', { count: Math.round(h / 24) });
};

export function Console() {
  const { t } = useTranslation();
  const me = useQuery({ queryKey: ['platform-me'], queryFn: () => api<{ user: { name: string; email: string } }>('/platform/me').catch(e => (e instanceof ApiError && e.status === 401 ? null : Promise.reject(e))) });
  if (me.isPending) return <div className="grid h-full place-items-center bg-side text-[#C9CCE6]">{t('common.loading')}</div>;
  return me.data ? <Fleet user={me.data.user} /> : <ConsoleSignIn />;
}

function ConsoleSignIn() {
  const { t } = useTranslation();
  const [email, setEmail] = useState(''), [password, setPassword] = useState(''), [code, setCode] = useState(''), [err, setErr] = useState('');
  const qc = useQueryClient();
  const go = useMutation({
    mutationFn: () => api('/platform/login', { method: 'POST', body: { email, password, code } }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['platform-me'] }), onError: e => { setErr(errText(e)); setCode(''); },
  });
  return (
    <div className="grid h-full place-items-center bg-side p-4">
      <form className="w-full max-w-sm rounded-2xl bg-surface p-6 shadow-card" onSubmit={e => { e.preventDefault(); setErr(''); go.mutate(); }}>
        <div className="mb-5 flex items-center gap-3"><img src="/mark.svg" alt="" className="size-10" /><div><b className="block text-lg">Pahuna Admin</b><small className="text-muted">Cynatech</small></div></div>
        <div className="flex flex-col gap-4">
          <Field label={t('console.email')}>{id => <Input id={id} type="email" autoComplete="username" value={email} onChange={e => setEmail(e.target.value)} autoFocus />}</Field>
          <Field label={t('console.password')}>{id => <Input id={id} type="password" autoComplete="current-password" value={password} onChange={e => setPassword(e.target.value)} />}</Field>
          <Field label={t('console.code')} hint={t('console.codeHint')}>{(id, d) => <Input id={id} aria-describedby={d} inputMode="numeric" autoComplete="one-time-code" value={code}
            onChange={e => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))} className="num text-lg tracking-[0.4em]" placeholder="000000" />}</Field>
          {err && <Note tone="danger">{err}</Note>}
          <Button kind="primary" type="submit" busy={go.isPending} disabled={!email || !password || code.length !== 6}>{t('console.signIn')}</Button>
        </div>
      </form>
    </div>
  );
}

function Fleet({ user }: { user: { name: string } }) {
  const { t } = useTranslation();
  const [tab, setTab] = useState<'fleet' | 'alerts'>('fleet'), [filter, setFilter] = useState<'all' | 'attention' | 'local'>('attention');
  const fleet = useQuery({ queryKey: ['fleet'], queryFn: () => api<{ hotels: Hotel[]; staleHours: number }>('/platform/fleet'), refetchInterval: 60_000 });
  const alerts = useQuery({ queryKey: ['platform-alerts'], queryFn: () => api<{ alerts: Alert[] }>('/platform/alerts') });
  const qc = useQueryClient(), toast = useToast();
  const signOut = async () => { await api('/platform/logout', { method: 'POST' }).catch(() => {}); qc.setQueryData(['platform-me'], null); };
  const ack = async (id: number) => { try { await api(`/platform/alerts/${id}/ack`, { method: 'POST' }); void qc.invalidateQueries({ queryKey: ['platform-alerts'] }); void qc.invalidateQueries({ queryKey: ['fleet'] }); } catch (e) { toast(errText(e), 'error'); } };
  const hotels = (fleet.data?.hotels ?? []).filter(h => filter === 'all' || (filter === 'local' ? h.mode === 'local' : h.warnings.length > 0));
  const attention = fleet.data?.hotels.filter(h => h.warnings.length).length ?? 0;

  return (
    <div className="min-h-full bg-bg">
      <header className="flex items-center gap-3 bg-side px-5 py-3 text-[#C9CCE6]">
        <img src="/mark.svg" alt="" className="size-8" /><b className="text-white">Pahuna Admin</b><span className="text-sm">· Cynatech</span>
        <span className="flex-1" /><span className="text-sm">{user.name}</span>
        <button type="button" onClick={() => void signOut()} className="flex items-center gap-1.5 rounded-lg px-2 py-1 text-sm hover:bg-white/10"><Icon name="logout" size={16} />{t('common.signOut')}</button>
      </header>
      <main className="mx-auto max-w-7xl p-5">
        <div className="mb-4 grid grid-cols-2 gap-2.5 md:grid-cols-4">
          <Stat label={t('console.hotels')} value={fleet.data?.hotels.length ?? '—'} />
          <Stat label={t('console.offline')} value={fleet.data?.hotels.filter(h => h.mode === 'local').length ?? '—'} />
          <Stat label={t('console.attention')} value={attention} warn={attention > 0} />
          <Stat label={t('console.openAlerts')} value={alerts.data?.alerts.length ?? '—'} warn={!!alerts.data?.alerts.length} />
        </div>
        <div className="mb-3 flex flex-wrap items-center gap-3">
          <Seg label={t('console.view')} value={tab} onChange={setTab} options={[{ v: 'fleet', label: t('console.fleet') }, { v: 'alerts', label: `${t('console.alerts')}${alerts.data?.alerts.length ? ` (${alerts.data.alerts.length})` : ''}` }]} />
          {tab === 'fleet' && <Seg label={t('console.show')} value={filter} onChange={setFilter} options={[{ v: 'attention', label: t('console.needsCall') }, { v: 'local', label: t('console.offlineOnly') }, { v: 'all', label: t('console.all') }]} />}
        </div>
        {fleet.isError && <Note tone="danger">{errText(fleet.error)}</Note>}
        {tab === 'fleet' ? (
          <div className="overflow-x-auto rounded-2xl border border-line bg-surface shadow-card">
            <table className="w-full min-w-[980px] text-sm">
              <thead><tr className="border-b border-line bg-surface-2 text-left">
                {['hotel', 'edition', 'plan', 'pc', 'licence', 'sync', 'backup', 'needs'].map(h => <th key={h} className="px-3 py-2.5 font-semibold">{t(`console.col.${h}`)}</th>)}
              </tr></thead>
              <tbody>{hotels.map(h => (
                <tr key={h.id} className="border-b border-line align-top last:border-0">
                  <td className="px-3 py-2.5"><b>{h.name}</b><small className="block text-muted">{h.slug} · {h.city}</small></td>
                  <td className="px-3 py-2.5">{t(h.mode === 'local' ? 'console.offlineEd' : 'console.cloudEd')}{h.appVersion && <small className="block text-muted">v{h.appVersion}</small>}</td>
                  <td className="px-3 py-2.5">{h.plan}<small className="block text-muted">{h.status}{h.trialEndsAt ? ` · ${h.trialEndsAt.slice(0, 10)}` : ''}</small></td>
                  <td className="px-3 py-2.5">{h.mode === 'local' ? (h.device ?? <span className="text-muted">—</span>) : <span className="text-muted">—</span>}</td>
                  <td className="px-3 py-2.5">{h.mode === 'local' ? ago(h.renewedAt ?? h.activatedAt, t) : '—'}</td>
                  <td className="px-3 py-2.5">{h.mode === 'local' ? ago(h.syncedAt, t) : t('console.live')}</td>
                  <td className="px-3 py-2.5">{h.mode === 'local' ? <>{ago(h.backupAt, t)}<small className="block text-muted">{h.backupCopyAt ? t('console.copyOk') : t('console.noCopy')}</small></> : t('console.serverBackups')}</td>
                  <td className="px-3 py-2.5"><div className="flex flex-wrap gap-1">{h.warnings.length === 0 ? <span className="flex items-center gap-1 text-vac"><Icon name="check" size={14} />OK</span>
                    : h.warnings.map(w => <span key={w} className={`rounded-full px-2 py-0.5 text-xs font-bold ${['serious_alerts', 'key_revoked', 'sync_stale'].includes(w) ? 'bg-red-soft text-red' : 'bg-due-soft text-due'}`}>{t(`console.warn.${w}`)}</span>)}</div></td>
                </tr>))}
                {hotels.length === 0 && <tr><td colSpan={8} className="px-3 py-8 text-center text-muted">{t('console.allGood')}</td></tr>}
              </tbody>
            </table>
          </div>
        ) : (
          <ul className="flex flex-col gap-2">
            {(alerts.data?.alerts ?? []).map(a => (
              <li key={a.id} className="flex flex-wrap items-center gap-3 rounded-xl border border-line bg-surface p-3.5 shadow-card">
                <span className={`rounded-full px-2.5 py-1 text-xs font-bold ${['reuse_attempt', 'revoked_key_used', 'renewal_rejected', 'tamper_reported'].includes(a.kind) ? 'bg-red-soft text-red' : 'bg-due-soft text-due'}`}>{t(`console.alert.${a.kind}`)}</span>
                <b>{a.property ?? t('console.unknownKey')}</b><span className="num text-sm text-muted">{new Date(a.at).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })}</span>
                <code className="flex-1 truncate text-xs text-muted">{JSON.stringify(a.detail)}</code>
                <Button className="!min-h-9" icon="check" onClick={() => void ack(a.id)}>{t('console.handled')}</Button>
              </li>))}
            {alerts.data?.alerts.length === 0 && <li className="rounded-xl border border-line bg-surface p-8 text-center text-muted">{t('console.noAlerts')}</li>}
          </ul>
        )}
      </main>
    </div>
  );
}
const Stat = ({ label, value, warn }: { label: string; value: number | string; warn?: boolean }) => (
  <div className="rounded-2xl border border-line bg-surface p-3.5 shadow-card"><p className="text-sm text-muted">{label}</p><p className={`num text-2xl font-extrabold ${warn ? 'text-due' : ''}`}>{value}</p></div>
);
