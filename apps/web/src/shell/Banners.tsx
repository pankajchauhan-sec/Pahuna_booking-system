/**
 * Banners above every screen (S9): Cynatech's "Open as client" session (for the agent, and for the hotel's own staff
 * while it lasts), and Cynatech's announcements, which each person can dismiss on this device.
 */
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api, type Me, type Notice } from '../api';
import { fmtTime } from '../format';
import { Icon } from '../ui/Icon';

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
