/**
 * "Install Pahuna" (S17): on a phone, in the browser, a small card in My profile says how to put Pahuna on the home
 * screen (Android: the Install button, or Chrome's menu; iPhone: Safari's Share → Add to Home Screen). It can be
 * closed for good on this phone. Not shown on a computer, in the installed app, or over plain http (offline Wi-Fi).
 */
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { installHelp, installPrompt, onInstallPrompt } from '../pwa';
import { Icon } from '../ui/Icon';
import { Button } from '../ui/kit';

const KEY = 'pahuna.installHint.closed';
const closedBefore = () => { try { return localStorage.getItem(KEY) === '1'; } catch { return false; } };

export function InstallHint() {
  const { t } = useTranslation();
  const [kind] = useState(() => installHelp());
  const [closed, setClosed] = useState(closedBefore);
  const [, redraw] = useState(0);
  useEffect(() => onInstallPrompt(() => redraw(n => n + 1)), []);
  if (!kind || closed) return null;
  const prompt = installPrompt();
  const close = () => { setClosed(true); try { localStorage.setItem(KEY, '1'); } catch { /* private mode: closes for now */ } };
  const install = async () => { try { await prompt?.prompt(); if ((await prompt?.userChoice)?.outcome === 'accepted') close(); } catch { /* the browser said no */ } };
  return (
    <section className="flex items-start gap-3 rounded-2xl border border-line bg-brand-soft p-4 text-sm" aria-labelledby="install-title">
      <img src="/icons/icon-192.png" alt="" className="size-10 shrink-0 rounded-xl" />
      <div className="min-w-0 flex-1">
        <h2 id="install-title" className="font-bold">{t('pwa.title')}</h2>
        <p className="text-muted">{t(kind === 'ios' ? 'pwa.ios' : prompt ? 'pwa.androidButton' : 'pwa.android')}</p>
        {kind === 'android' && prompt && <Button kind="primary" className="mt-2" onClick={() => void install()}>{t('pwa.install')}</Button>}
      </div>
      <button type="button" onClick={close} aria-label={t('pwa.close')} className="grid size-10 shrink-0 place-items-center rounded-full text-muted hover:bg-surface"><Icon name="x" size={18} /></button>
    </section>
  );
}
