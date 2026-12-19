/**
 * The frame around every module: left menu (deep navy, by group), top bar, the view-only banner, and the person
 * block at the bottom (language, PIN switch, sign out). Designed for 1366×768 desk laptops; the menu folds away on phones.
 */
import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { NavLink, useLocation, useNavigate } from 'react-router';
import { api, type Me } from '../api';
import { areaOfPath, navFor, type NavItem } from '../areas';
import { setLang } from '../i18n';
import { applyTheme, currentTheme } from '../theme';
import { Icon } from '../ui/Icon';
import { useToast } from '../ui/kit';
import { PinSwitch } from './PinSwitch';
import { Banners } from './Banners';
import { useLive } from '../live';
import { SetPinDialog } from '../pages/Profile';
import { useWizard } from '../pages/wizard-query';
import { helpUrl } from '../help';
import { useSite } from '../session';

const GROUPS = ['hotel', 'restaurant', 'money', 'settings'] as const;
const COUNTER = ['owner', 'manager', 'frontdesk', 'captain'];
export const initials = (name: string) => name.split(/\s+/).filter(w => !/^(mr|mrs|ms|dr)\.?$/i.test(w)).slice(0, 2).map(w => w[0]).join('').toUpperCase();

export function Shell({ me, children }: { me: Me; children: ReactNode }) {
  const { t, i18n } = useTranslation();
  const [open, setOpen] = useState(false), [switching, setSwitching] = useState(false), [theme, setTheme] = useState(currentTheme());
  const qc = useQueryClient(), nav = useNavigate(), toast = useToast(), loc = useLocation();
  const items = navFor(me), here = areaOfPath(loc.pathname), live = useLive(), site = useSite(), brand = site.data?.brand;
  const lang = i18n.language as 'en' | 'hi', local = me.property.mode === 'local' && !me.cloudCopy;
  const title = loc.pathname.startsWith('/profile') ? t('profile.title') : loc.pathname.startsWith('/setup') ? t('setup.title') : here ? t(`nav.${here.area}`) : '';
  const wizard = useWizard(me), setupDue = !!wizard.data?.needed && !wizard.data.closed && !loc.pathname.startsWith('/setup');
  // S10: the language this person chose follows them to any PC or phone.
  useEffect(() => { if (me.profile?.lang && me.profile.lang !== i18n.language) setLang(me.profile.lang); }, [me.user.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const chooseLang = (l: 'en' | 'hi') => { setLang(l); if (!me.support) void api('/profile/lang', { method: 'POST', body: { lang: l } }).catch(() => {}); };
  // S10 (D-41): first sign-in on a shared counter without a PIN: ask for one (once per visit; "Later" is fine).
  const [askPin, setAskPin] = useState(() => !!me.profile?.counter && !me.profile.hasPin && !me.support && !seen('pahuna-pin-later'));
  // A new hotel: open the setup wizard the first time the owner or a manager lands here in this visit.
  useEffect(() => {
    if (setupDue && !askPin && !seen('pahuna-setup-later') && !seen('pahuna-setup-shown')) { remember('pahuna-setup-shown'); void nav('/setup'); }
  }, [setupDue, askPin]); // eslint-disable-line react-hooks/exhaustive-deps

  const signOut = async () => {
    await api('/auth/logout', { method: 'POST' }).catch(() => {});
    qc.setQueryData(['me'], null); qc.removeQueries({ predicate: q => q.queryKey[0] !== 'me' && q.queryKey[0] !== 'site' });
    toast(t('common.signOut')); void nav('/login', { replace: true });
  };

  return (
    <div className="flex h-full overflow-hidden">
      {open && <div className="fixed inset-0 z-20 bg-black/40 lg:hidden" onClick={() => setOpen(false)} />}
      <aside className={`fixed inset-y-0 left-0 z-30 flex w-[232px] flex-col bg-side text-[#C9CCE6] transition-transform lg:static lg:translate-x-0 ${open ? 'translate-x-0' : '-translate-x-full'}`}
        style={{ backgroundImage: 'radial-gradient(500px 300px at 0% 0%, var(--side-tint), transparent 60%), radial-gradient(400px 300px at 100% 100%, rgba(8,145,178,.14), transparent 60%)' }} aria-label={t('shell.menu')}>
        <div className="flex items-center gap-3 px-4 pb-4 pt-5">
          {brand && site.data?.logoUrl
            ? <img src={site.data.logoUrl} alt="" className="size-10 shrink-0 rounded-xl bg-white object-contain p-0.5" />
            : <div className="grid size-10 place-items-center rounded-xl bg-[#E9E6FF] font-extrabold text-[#3B32B8]">{initials(me.property.name.replace(/^hotel\s+/i, ''))}</div>}
          <div className="min-w-0"><b className="block truncate text-[15px] text-white">{me.property.name}</b><small className="block truncate text-xs text-[#9DA2C4]">{me.property.city}</small></div>
        </div>
        <nav className="no-scrollbar flex-1 overflow-y-auto overscroll-contain px-2.5 pb-3">
          {GROUPS.map(g => {
            const list = items.filter(i => i.group === g);
            return list.length > 0 && <div key={g} className="mt-3">
              <p className="px-2.5 pb-1.5 text-[11px] font-bold uppercase tracking-wider text-[#7E84AA]">{t(`nav.${g}`)}</p>
              {list.map(i => <MenuLink key={i.area} item={i} onGo={() => setOpen(false)} />)}
            </div>;
          })}
        </nav>
        <div className="border-t border-white/10 p-3">
          <div className="mb-2.5 flex items-center gap-2 rounded-lg bg-white/5 px-2.5 py-2 text-xs" title={`${local ? `${t('shell.localHint')} · ` : ''}${t(`shell.live.${live}`)}`}>
            <Icon name={local ? 'monitor' : 'cloud'} size={16} />{t(local ? 'shell.local' : 'shell.cloud')}
            <span className={`ml-auto size-2 rounded-full ${live === 'live' ? 'bg-[#34D399]' : live === 'connecting' ? 'animate-pulse bg-[#F0A64A]' : 'bg-[#7E84AA]'}`} role="img" aria-label={t(`shell.live.${live}`)} />
          </div>
          <div className="mb-2.5 flex rounded-lg bg-white/5 p-1" role="group" aria-label="Language">
            {(['en', 'hi'] as const).map(l => <button key={l} type="button" onClick={() => chooseLang(l)} aria-pressed={lang === l}
              className={`min-h-8 flex-1 rounded-md text-sm font-semibold ${lang === l ? 'bg-white text-[#11142B]' : 'text-[#C9CCE6] hover:bg-white/10'}`}>{l === 'en' ? 'EN' : 'हिंदी'}</button>)}
          </div>
          <button type="button" disabled={!COUNTER.includes(me.user.role) || !!me.support} onClick={() => setSwitching(true)}
            className="flex w-full items-center gap-2.5 rounded-lg p-1.5 text-left hover:bg-white/5 disabled:cursor-default disabled:hover:bg-transparent">
            <span className="grid size-9 place-items-center rounded-full bg-[var(--brand-strong)] text-sm font-bold text-white">{initials(me.user.name)}</span>
            <span className="min-w-0"><b className="block truncate text-sm text-white">{me.user.name}</b>
              <small className="block truncate text-xs text-[#9DA2C4]">{COUNTER.includes(me.user.role) && !me.support ? t('shell.switchHint', { role: me.user.roleName[lang] }) : me.user.roleName[lang]}</small></span>
          </button>
          <NavLink to="/profile" onClick={() => setOpen(false)} className={({ isActive }) => `mt-1 flex min-h-10 w-full items-center gap-2.5 rounded-lg px-2.5 text-sm hover:bg-white/5 ${isActive ? 'bg-white/10 text-white' : ''}`}>
            <Icon name="user" size={18} />{t('profile.title')}</NavLink>
          <button type="button" onClick={() => void signOut()} className="flex min-h-10 w-full items-center gap-2.5 rounded-lg px-2.5 text-sm hover:bg-white/5"><Icon name="logout" size={18} />{t('common.signOut')}</button>
        </div>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex min-h-15 items-center gap-3 border-b border-line bg-surface px-4">
          <button type="button" className="grid size-10 place-items-center rounded-lg hover:bg-surface-2 lg:hidden" onClick={() => setOpen(true)} aria-label={t('shell.menu')}><Icon name="menu" /></button>
          <h1 className="flex-1 truncate text-xl font-bold">{title}</h1>
          {/* The guides live on Pahuna's website, so a white-labelled app leaves the link out. */}
          {!brand && <a href={helpUrl(lang, here?.area, loc.pathname)} target="_blank" rel="noopener" title={t('help.hint')}
            className="flex min-h-10 items-center gap-1.5 rounded-lg px-2.5 text-sm font-semibold text-muted hover:bg-surface-2 hover:text-ink"><Icon name="help" /><span className="max-sm:sr-only">{t('help.link')}</span></a>}
          <button type="button" onClick={() => { const n = theme === 'dark' ? 'light' : 'dark'; applyTheme(n); setTheme(n); }}
            className="grid size-10 place-items-center rounded-lg text-muted hover:bg-surface-2" aria-label={t(theme === 'dark' ? 'common.light' : 'common.dark')}>
            <Icon name={theme === 'dark' ? 'sun' : 'moon'} /></button>
        </header>
        {me.demo && (
          <div className="flex items-center gap-2.5 border-b border-due/30 bg-due-soft px-4 py-2.5 text-sm text-ink" role="status">
            <Icon name="alert" size={18} className="text-due" />{t('demo.banner')}
          </div>
        )}
        <Banners me={me} />
        {setupDue && (
          <div className="flex flex-wrap items-center gap-2.5 border-b border-brand/20 bg-brand-soft px-4 py-2.5 text-sm text-ink" role="status">
            <Icon name="wrench" size={18} className="text-brand" /><span className="flex-1">{t('setup.banner')}</span>
            <NavLink to="/setup" className="font-semibold text-brand underline-offset-2 hover:underline">{t('setup.continue')}</NavLink>
          </div>
        )}
        {me.access.mode === 'read_only' && (
          <div className="flex items-center gap-2.5 border-b border-due/30 bg-due-soft px-4 py-2.5 text-sm text-ink" role="status">
            <Icon name="lock" size={18} className="text-due" />{t(`readOnly.${me.access.reason}`)}
          </div>
        )}
        <main className="flex-1 overflow-y-auto overscroll-contain p-4 sm:p-6">{children}</main>
      </div>
      {switching && <PinSwitch me={me} onClose={() => setSwitching(false)} />}
      {askPin && <SetPinDialog hasPin={false} later onClose={() => { remember('pahuna-pin-later'); setAskPin(false); }}
        onDone={() => { setAskPin(false); void qc.invalidateQueries({ queryKey: ['me'] }); }} />}
    </div>
  );
}

const seen = (k: string) => { try { return sessionStorage.getItem(k) === '1'; } catch { return false; } };
const remember = (k: string) => { try { sessionStorage.setItem(k, '1'); } catch { /* private window */ } };

function MenuLink({ item, onGo }: { item: NavItem; onGo: () => void }) {
  const { t } = useTranslation();
  return (
    <NavLink to={item.path} onClick={onGo}
      className={({ isActive }) => `relative mb-0.5 flex min-h-10 items-center gap-3 rounded-lg px-2.5 text-[15px] font-medium transition ${isActive
        ? 'bg-white/10 text-white before:absolute before:-left-2.5 before:h-5 before:w-1 before:rounded-r before:bg-[#8F86FF]'
        : item.state === 'locked' ? 'text-[#7E84AA] hover:bg-white/5' : 'hover:bg-white/5 hover:text-white'}`}>
      <Icon name={item.icon} size={19} />
      <span className="flex-1">{t(`nav.${item.area}`)}</span>
      {item.state === 'locked' && <Icon name="lock" size={15} />}
    </NavLink>
  );
}
