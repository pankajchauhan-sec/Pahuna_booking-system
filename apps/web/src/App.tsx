/** Routes. Signed-out people go to /login (and come back to where they were); everything else sits in the Shell. */
import { Navigate, Route, Routes, useLocation } from 'react-router';
import { useTranslation } from 'react-i18next';
import { ApiError, type Me } from './api';
import { AREAS, homePath, navFor } from './areas';
import { Locked, Soon } from './pages/AreaPage';
import { Invite } from './pages/Invite';
import { SignIn } from './pages/SignIn';
import { Staff } from './pages/Staff';
import { useMe } from './session';
import { Shell } from './shell/Shell';
import { Button, Toasts } from './ui/kit';

export function App() {
  return (
    <Toasts>
      <Routes>
        <Route path="/login" element={<SignedOutOnly><SignIn /></SignedOutOnly>} />
        <Route path="/invite" element={<Invite />} />
        <Route path="*" element={<SignedIn />} />
      </Routes>
    </Toasts>
  );
}

function Splash({ children }: { children?: React.ReactNode }) {
  return <div className="grid h-full place-items-center bg-side p-6 text-center text-[#C9CCE6]"><div><img src="/mark.svg" alt="Pahuna" className="mx-auto mb-4 size-12 animate-pulse" />{children}</div></div>;
}

function SignedOutOnly({ children }: { children: React.ReactNode }) {
  const me = useMe();
  if (me.isPending) return <Splash />;
  return me.data ? <Navigate to={homePath(me.data)} replace /> : <>{children}</>;
}

function SignedIn() {
  const me = useMe(), loc = useLocation(), { t } = useTranslation();
  if (me.isPending) return <Splash />;
  if (me.isError) {
    const off = me.error instanceof ApiError && me.error.code === 'offline';
    return <Splash><p className="mx-auto mb-4 max-w-sm">{off ? t('auth.unreachable') : me.error.message}</p><Button onClick={() => void me.refetch()}>{t('common.retry')}</Button></Splash>;
  }
  if (!me.data) return <Navigate to="/login" replace state={{ from: loc.pathname }} />;
  return <Shell me={me.data}><AreaRoutes me={me.data} /></Shell>;
}

function AreaRoutes({ me }: { me: Me }) {
  const items = navFor(me), home = homePath(me);
  return (
    <Routes>
      <Route path="/" element={<Navigate to={home} replace />} />
      <Route path="/admin" element={<Navigate to="/admin/staff" replace />} />
      {me.areas.includes('admin') && <Route path="/admin/staff" element={<Staff me={me} />} />}
      {AREAS.filter(a => a.area !== 'admin').map(a => {
        const item = items.find(i => i.area === a.area);
        return item && <Route key={a.area} path={a.path} element={item.state === 'locked' ? <Locked item={item} /> : <Soon item={item} />} />;
      })}
      <Route path="*" element={<Navigate to={home} replace />} />
    </Routes>
  );
}
