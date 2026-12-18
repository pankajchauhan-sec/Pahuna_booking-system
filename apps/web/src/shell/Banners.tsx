/**
 * Banners above every screen (S9): Cynatech's "Open as client" session (for the agent, and for the hotel's own staff
 * while it lasts), and Cynatech's announcements, which each person can dismiss on this device.
 */
import { useQuery } from '@tanstack/react-query';
import type { UpdateStatus } from '@pahuna/domain';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api, type Me, type Notice } from '../api';
import { fmtTime } from '../format';
import { Icon } from '../ui/Icon';
import { Button, errText, Modal, Note } from '../ui/kit';

const KEY = 'pahuna-notices-dismissed';
const dismissed = (): number[] => { try { return JSON.parse(localStorage.getItem(KEY) ?? '[]') as number[]; } catch { return []; } };

export function Banners({ me }: { me: Me }) {
  const { t, i18n } = useTranslation();
  const notices = useQuery({ queryKey: ['notices'], queryFn: () => api<Notice[]>('/auth/notices'), refetchInterval: 5 * 60_000, staleTime: 60_000 });
  const [hidden, setHidden] = useState(dismissed);
  const hide = (id: number) => { const n = [...hidden, id].slice(-50); setHidden(n); try { localStorage.setItem(KEY, JSON.stringify(n)); } catch { /* this visit only */ } };
  const lang = i18n.language;
  return (
    <>
      {me.property.mode === 'local' && <UpdateBanner me={me} />}
      {me.support ? (
        <div className="flex items-center gap-2.5 border-b border-brand/30 bg-brand-soft px-4 py-2.5 text-sm text-ink" role="status">
          <Icon name="eye" size={18} className="text-brand" />
          <span>{t(me.support.readOnly ? 'support.youReadOnly' : 'support.youWrite', { agent: me.support.agent, time: fmtTime(me.support.until, lang) })}</span>
        </div>
      ) : me.supportActive && (
        <div className="flex items-center gap-2.5 border-b border-brand/30 bg-brand-soft px-4 py-2.5 text-sm text-ink" role="status">
          <Icon name="eye" size={18} className="text-brand" />
          <span>{t('support.staff', { agent: me.supportActive.agent, time: fmtTime(me.supportActive.until, lang), reason: me.supportActive.reason })}</span>
        </div>
      )}
      {(notices.data ?? []).filter(n => !hidden.includes(n.id)).map(n => (
        <div key={n.id} className={`flex items-center gap-2.5 border-b px-4 py-2.5 text-sm text-ink ${n.tone === 'warn' ? 'border-due/30 bg-due-soft' : 'border-brand/30 bg-brand-soft'}`} role="status">
          <Icon name={n.tone === 'warn' ? 'alert' : 'chat'} size={18} className={n.tone === 'warn' ? 'text-due' : 'text-brand'} />
          <span className="flex-1"><b>{t('support.fromCynatech')}:</b> {lang === 'hi' && n.hi ? n.hi : n.en}</span>
          <button type="button" onClick={() => hide(n.id)} className="grid size-8 place-items-center rounded-lg hover:bg-black/5" aria-label={t('support.dismiss')}><Icon name="x" size={16} /></button>
        </div>
      ))}
    </>
  );
}

/**
 * 1.3.0, offline PC: Cynatech's newer build was downloaded and checked in the background. Nothing installs by itself
 * (the installer isn't code-signed yet, so Windows may ask a question nobody is there to answer); the owner clicks
 * Update now, everyone else sees that it is coming.
 */
function UpdateBanner({ me }: { me: Me }) {
  const { t, i18n } = useTranslation();
  const [asking, setAsking] = useState(false), [busy, setBusy] = useState(false), [err, setErr] = useState(''), [started, setStarted] = useState<string | null>(null);
  const q = useQuery({ queryKey: ['update-status'], queryFn: () => api<{ update: UpdateStatus | null }>('/auth/update-status'),
    refetchInterval: started ? 5_000 : 2 * 60_000, staleTime: 30_000, retry: !started });
  const u = q.data?.update;
  // After Update now: Pahuna stops, the installer runs, Pahuna starts again on the new version → reload into it.
  useEffect(() => {
    if (started && u && u.installed === started) window.location.reload();
  }, [started, u]);
  const canInstall = me.areas.includes('admin') && !me.support;
  if (started) return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-bg/95 p-6 text-center" role="alertdialog" aria-live="assertive" aria-labelledby="upd-title">
      <div className="max-w-md">
        <span className="mx-auto mb-4 block size-10 animate-spin rounded-full border-4 border-brand/20 border-t-brand" aria-hidden="true" />
        <h2 id="upd-title" className="text-xl font-bold">{t('update.installingTitle', { version: started })}</h2>
        <p className="mt-2 text-muted">{t('update.installingBody')}</p>
        {u?.state === 'failed' && <Note tone="danger">{u.error}</Note>}
      </div>
    </div>
  );
  if (!u || (u.state !== 'ready' && u.state !== 'failed' && u.state !== 'downloading')) return null;
  if (u.state === 'downloading' && !canInstall) return null;
  const whatsNew = i18n.language === 'hi' && u.whatsNewHi ? u.whatsNewHi : u.whatsNew;
  const go = async () => {
    setBusy(true); setErr('');
    try { await api('/admin/update/install', { method: 'POST' }); setAsking(false); setStarted(u.version ?? ''); }
    catch (e) { setErr(errText(e)); } finally { setBusy(false); }
  };
  const failed = u.state === 'failed';
  return (
    <>
      <div className={`flex flex-wrap items-center gap-x-3 gap-y-2 border-b px-4 py-2.5 text-sm text-ink ${failed ? 'border-due/30 bg-due-soft' : 'border-brand/30 bg-brand-soft'}`} role="status">
        <Icon name={failed ? 'alert' : 'download'} size={18} className={failed ? 'text-due' : 'text-brand'} />
        <span className="min-w-0 flex-1">
          {u.state === 'downloading' ? t('update.downloading', { version: u.version, progress: u.progress ?? 0 })
            : failed ? u.error
            : <><b>{t('update.ready', { version: u.version })}</b>{whatsNew ? ` ${whatsNew}` : ''}{!canInstall && <> {t('update.askOwner')}</>}</>}
        </span>
        {canInstall && u.version && (u.state === 'ready' || (failed && u.version)) && (
          <Button kind="primary" icon="download" onClick={() => setAsking(true)}>{failed ? t('update.tryAgain') : t('update.now')}</Button>
        )}
      </div>
      {asking && (
        <Modal title={t('update.confirmTitle', { version: u.version })} onClose={() => !busy && setAsking(false)}
          footer={<><Button onClick={() => setAsking(false)} disabled={busy}>{t('update.later')}</Button><Button kind="primary" icon="download" busy={busy} onClick={() => void go()}>{t('update.confirm')}</Button></>}>
          <div className="flex flex-col gap-3 text-sm">
            {whatsNew && <p><b>{t('update.whatsNew')}</b> {whatsNew}</p>}
            <ul className="list-disc space-y-1 pl-5">
              <li>{t('update.step1')}</li>
              <li>{t('update.step2')}</li>
              <li>{t('update.step3')}</li>
            </ul>
            {err && <Note tone="danger">{err}</Note>}
          </div>
        </Modal>
      )}
    </>
  );
}
