/**
 * Pahuna Admin, Cynatech's console at admin.<base domain> (D-25). Sign-in needs the password and the 6-digit code from
 * an authenticator app. S9: a left menu of sections (Overview, Clients, Renewals, Requests, Enquiries, Announcements,
 * Plans & pricing, System health, Console users, Audit log), each shown only to the roles that may use it.
 * English by default here, whatever the hotel app last used on this computer; Hindi is one click away.
 */
import { useQuery, useQueryClient, useMutation } from '@tanstack/react-query';
import { checkEmail, type ConsoleAction } from '@pahuna/domain';
import { lazy, Suspense, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Navigate, NavLink, Route, Routes, useLocation } from 'react-router';
import { api } from '../api';
import i18n from '../i18n';
import { applyTheme, currentTheme } from '../theme';
import { Icon, type IconName } from '../ui/Icon';
import { EmailInput, FormField, useForm } from '../ui/form';
import { Button, errText, Field, Input, Note, PasswordInput } from '../ui/kit';
import { useConsoleMe, type ConsoleMe } from './data';

const Overview = lazy(() => import('./Overview').then(m => ({ default: m.Overview })));
const Clients = lazy(() => import('./Clients').then(m => ({ default: m.Clients })));
const ClientPage = lazy(() => import('./ClientPage').then(m => ({ default: m.ClientPage })));
const NewClient = lazy(() => import('./NewClient').then(m => ({ default: m.NewClient })));
const Renewals = lazy(() => import('./Renewals').then(m => ({ default: m.Renewals })));
const Requests = lazy(() => import('./Requests').then(m => ({ default: m.Requests })));
const Enquiries = lazy(() => import('./Enquiries').then(m => ({ default: m.Enquiries })));
const Announcements = lazy(() => import('./Announcements').then(m => ({ default: m.Announcements })));
const Pricing = lazy(() => import('./Pricing').then(m => ({ default: m.Pricing })));
const Health = lazy(() => import('./Health').then(m => ({ default: m.Health })));
const Releases = lazy(() => import('./Releases').then(m => ({ default: m.Releases })));
const Users = lazy(() => import('./Users').then(m => ({ default: m.Users })));
const AuditLog = lazy(() => import('./AuditLog').then(m => ({ default: m.AuditLog })));

const LANG_KEY = 'pahuna-console-lang';
const consoleLang = () => { try { return localStorage.getItem(LANG_KEY) === 'hi' ? 'hi' : 'en'; } catch { return 'en'; } };

export function Console() {
  const { t } = useTranslation();
  useEffect(() => { if (i18n.language !== consoleLang()) void i18n.changeLanguage(consoleLang()); }, []);
  const me = useConsoleMe();
  if (me.isPending) return <div className="grid h-full place-items-center bg-side text-[#C9CCE6]">{t('common.loading')}</div>;
  return me.data ? <ConsoleApp me={me.data} /> : <ConsoleSignIn />;
}

function ConsoleSignIn() {
  const { t } = useTranslation();
  const [email, setEmail] = useState(''), [password, setPassword] = useState(''), [code, setCode] = useState(''), [err, setErr] = useState('');
  const qc = useQueryClient(), form = useForm();
  const go = useMutation({
    mutationFn: () => api('/platform/login', { method: 'POST', body: { email, password, code } }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['platform-me'] }), onError: e => { if (!form.fromServer(e)) setErr(errText(e)); setCode(''); },
  });
  return (
    <div className="grid h-full place-items-center bg-side p-4">
      <form className="w-full max-w-sm rounded-2xl bg-surface p-6 shadow-card" noValidate onSubmit={e => { e.preventDefault(); setErr(''); form.submit(() => go.mutate()); }}>
        <div className="mb-5 flex items-center gap-3"><img src="/mark.svg" alt="" className="size-10" /><div><b className="block text-lg">Pahuna Admin</b><small className="text-muted">Cynatech</small></div></div>
        <div className="flex flex-col gap-4">
          <FormField form={form} name="email" label={t('console.email')} check={checkEmail(email)}>{p => <EmailInput {...p} autoComplete="username" value={email} onValue={setEmail} autoFocus />}</FormField>
          <FormField form={form} name="password" label={t('console.password')} check={password ? null : { ok: false, code: 'required' }}>{p => <PasswordInput {...p} autoComplete="current-password" maxLength={128} value={password} onChange={e => setPassword(e.target.value)} />}</FormField>
          <Field label={t('console.code')} hint={t('console.codeHint')}>{(id, d) => <Input id={id} aria-describedby={d} inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={code}
            onChange={e => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))} className="num text-lg tracking-[0.4em]" placeholder="000000" />}</Field>
          {err && <Note tone="danger">{err}</Note>}
          <Button kind="primary" type="submit" busy={go.isPending} disabled={code.length !== 6}>{t('console.signIn')}</Button>
        </div>
      </form>
    </div>
  );
}

interface Overview { clients: number; offline: number; attention: number; trialsEnding: number; renewalsDue: number; newEnquiries: number | null; openRequests: number | null; openAlerts: number }
interface NavItem { to: string; key: string; icon: IconName; need?: ConsoleAction; badge?: (o: Overview) => number | null }
const NAV: NavItem[] = [
  { to: '/', key: 'overview', icon: 'chart' },
  { to: '/clients', key: 'clients', icon: 'building' },
  { to: '/renewals', key: 'renewals', icon: 'calendar', badge: o => o.renewalsDue + o.trialsEnding },
  { to: '/requests', key: 'requests', icon: 'edit', need: 'requests', badge: o => o.openRequests },
  { to: '/enquiries', key: 'enquiries', icon: 'phone', need: 'enquiries', badge: o => o.newEnquiries },
  { to: '/announcements', key: 'announcements', icon: 'chat', need: 'announcements' },
  { to: '/pricing', key: 'pricing', icon: 'rupee', need: 'prices' },
  { to: '/health', key: 'health', icon: 'shield', badge: o => o.openAlerts },
  { to: '/releases', key: 'releases', icon: 'download', need: 'releases' },
  { to: '/users', key: 'users', icon: 'users', need: 'users' },
  { to: '/audit', key: 'audit', icon: 'receipt', need: 'audit_log' },
];

function ConsoleApp({ me }: { me: ConsoleMe }) {
  const { t } = useTranslation();
  const qc = useQueryClient(), loc = useLocation();
  const [open, setOpen] = useState(false), [theme, setTheme] = useState(currentTheme());
  const overview = useQuery({ queryKey: ['console', 'overview'], queryFn: () => api<Overview>('/platform/overview'), refetchInterval: 60_000 });
  const items = NAV.filter(n => !n.need || me.can.includes(n.need));
  const signOut = async () => { await api('/platform/logout', { method: 'POST' }).catch(() => {}); qc.setQueryData(['platform-me'], null); };
  const setLang = (l: 'en' | 'hi') => { try { localStorage.setItem(LANG_KEY, l); } catch { /* this visit only */ } void i18n.changeLanguage(l); };
  useEffect(() => setOpen(false), [loc.pathname]);
  const can = (a: ConsoleAction) => me.can.includes(a);

  return (
    <div className="flex h-full flex-col bg-bg">
      <header className="flex items-center gap-3 bg-side px-4 py-2.5 text-[#C9CCE6]">
        <button type="button" className="grid size-10 place-items-center rounded-lg hover:bg-white/10 lg:hidden" onClick={() => setOpen(o => !o)} aria-label={t('shell.menu')}><Icon name="menu" /></button>
        <img src="/mark.svg" alt="" className="size-8" /><b className="text-white">Pahuna Admin</b><span className="hidden text-sm sm:inline">· Cynatech</span>
        <span className="flex-1" />
        <div className="flex rounded-lg bg-white/5 p-1" role="group" aria-label="Language">
          {(['en', 'hi'] as const).map(l => <button key={l} type="button" onClick={() => setLang(l)} aria-pressed={i18n.language === l}
            className={`min-h-8 rounded-md px-2.5 text-sm font-semibold ${i18n.language === l ? 'bg-white text-[#11142B]' : 'hover:bg-white/10'}`}>{l === 'en' ? 'EN' : 'हिंदी'}</button>)}
        </div>
        <button type="button" onClick={() => { const n = theme === 'dark' ? 'light' : 'dark'; applyTheme(n); setTheme(n); }} className="grid size-9 place-items-center rounded-lg hover:bg-white/10"
          aria-label={t(theme === 'dark' ? 'common.light' : 'common.dark')}><Icon name={theme === 'dark' ? 'sun' : 'moon'} size={18} /></button>
        <span className="hidden text-right text-sm leading-tight md:block"><span className="block text-white">{me.user.name}</span><span className="text-xs">{t(`cn.role.${me.user.role}`)}</span></span>
        <button type="button" onClick={() => void signOut()} className="flex items-center gap-1.5 rounded-lg px-2 py-1.5 text-sm hover:bg-white/10"><Icon name="logout" size={16} /><span className="hidden sm:inline">{t('common.signOut')}</span></button>
      </header>
      <div className="flex min-h-0 flex-1">
        {open && <div className="fixed inset-0 top-[60px] z-20 bg-black/40 lg:hidden" onClick={() => setOpen(false)} />}
        <nav aria-label={t('cn.sections')} className={`fixed bottom-0 left-0 top-[60px] z-30 w-[220px] overflow-y-auto border-r border-line bg-surface px-2.5 py-4 transition-transform lg:static lg:translate-x-0 ${open ? 'translate-x-0' : '-translate-x-full'}`}>
          {items.map(n => {
            const b = overview.data && n.badge ? n.badge(overview.data) : null;
            return (
              <NavLink key={n.to} to={n.to} end={n.to === '/'}
                className={({ isActive }) => `relative mb-0.5 flex min-h-10 items-center gap-3 rounded-lg px-2.5 text-[15px] font-medium ${isActive
                  ? 'bg-brand-soft text-ink before:absolute before:-left-2.5 before:h-5 before:w-1 before:rounded-r before:bg-brand' : 'text-muted hover:bg-surface-2 hover:text-ink'}`}>
                <Icon name={n.icon} size={18} /><span className="flex-1">{t(`cn.nav.${n.key}`)}</span>
                {!!b && <span className="num min-w-6 rounded-full bg-due-soft px-1.5 text-center text-xs font-bold text-due">{b}</span>}
              </NavLink>
            );
          })}
        </nav>
        <main className="min-w-0 flex-1 overflow-y-auto overscroll-contain px-4 py-5 sm:px-6">
          <div className="mx-auto max-w-7xl">
            <Suspense fallback={<p className="text-muted">{t('common.loading')}</p>}>
              <Routes>
                <Route path="/" element={<Overview me={me} />} />
                <Route path="/clients" element={<Clients me={me} />} />
                {can('create_client') && <Route path="/clients/new" element={<NewClient />} />}
                <Route path="/clients/:id" element={<ClientPage me={me} />} />
                <Route path="/renewals" element={<Renewals />} />
                {can('requests') && <Route path="/requests" element={<Requests />} />}
                {can('enquiries') && <Route path="/enquiries" element={<Enquiries me={me} />} />}
                {can('announcements') && <Route path="/announcements" element={<Announcements />} />}
                {can('prices') && <Route path="/pricing" element={<Pricing me={me} />} />}
                <Route path="/health" element={<Health me={me} />} />
                {can('releases') && <Route path="/releases" element={<Releases me={me} />} />}
                {can('users') && <Route path="/users" element={<Users me={me} />} />}
                {can('audit_log') && <Route path="/audit" element={<AuditLog />} />}
                <Route path="*" element={<Navigate to="/" replace />} />
              </Routes>
            </Suspense>
          </div>
        </main>
      </div>
    </div>
  );
}
