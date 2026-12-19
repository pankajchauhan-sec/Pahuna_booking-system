/** Routes. Signed-out people go to /login (and come back to where they were); everything else sits in the Shell. */
import { lazy, Suspense } from 'react';
import { Navigate, Route, Routes, useLocation } from 'react-router';
import { useTranslation } from 'react-i18next';
import { hasModule } from '@pahuna/domain';
import { ApiError, type Me } from './api';
import { AREAS, homePath, navFor } from './areas';
import { Locked, Soon } from './pages/AreaPage';
import { Invite } from './pages/Invite';
import { SupportLanding } from './pages/SupportLanding';
import { Pair } from './pages/Pair';
import { SignIn } from './pages/SignIn';
import { Staff } from './pages/Staff';
import { ProfilePage } from './pages/Profile';
import { useMe } from './session';
import { Shell } from './shell/Shell';
import { ApprovalProvider } from './ui/Approval';
import { Button, Toasts } from './ui/kit';
import { isConsoleHost } from './console/host';
import { brandName, useBrand } from './brand';

// Module screens load when first opened, so sign-in stays small on a slow hill-station connection.
const Desk = lazy(() => import('./desk/Desk').then(m => ({ default: m.Desk })));
const Billing = lazy(() => import('./billing/Billing').then(m => ({ default: m.Billing })));
const Bookings = lazy(() => import('./bookings/Bookings').then(m => ({ default: m.Bookings })));
const HkBoard = lazy(() => import('./hk/HkBoard').then(m => ({ default: m.HkBoard })));
const MyWork = lazy(() => import('./hk/MyWork').then(m => ({ default: m.MyWork })));
const Rooms = lazy(() => import('./admin/Rooms').then(m => ({ default: m.Rooms })));
const PrivacyPage = lazy(() => import('./admin/Privacy').then(m => ({ default: m.PrivacyPage })));
const Guests = lazy(() => import('./guests/Guests').then(m => ({ default: m.Guests })));
const Registers = lazy(() => import('./registers/Registers').then(m => ({ default: m.Registers })));
const OwnerView = lazy(() => import('./owner/OwnerView').then(m => ({ default: m.OwnerView })));
const Pos = lazy(() => import('./pos/Pos').then(m => ({ default: m.Pos })));
const Kds = lazy(() => import('./pos/Kds').then(m => ({ default: m.Kds })));
const Stock = lazy(() => import('./pos/Stock').then(m => ({ default: m.Stock })));
const ControlsPage = lazy(() => import('./admin/Controls').then(m => ({ default: m.ControlsPage })));
const RestaurantSetup = lazy(() => import('./admin/Restaurant').then(m => ({ default: m.RestaurantSetup })));
const Reports = lazy(() => import('./reports/Reports').then(m => ({ default: m.Reports })));
const BusinessDetails = lazy(() => import('./admin/BusinessDetails').then(m => ({ default: m.BusinessDetails })));
const LoyaltyPage = lazy(() => import('./loyalty/LoyaltyPage').then(m => ({ default: m.LoyaltyPage })));
const SetupWizard = lazy(() => import('./pages/SetupWizard').then(m => ({ default: m.SetupWizard })));
const Console = lazy(() => import('./console/Console').then(m => ({ default: m.Console })));
const OnlineSettings = lazy(() => import('./admin/OnlineSettings').then(m => ({ default: m.OnlineSettings })));
// The customer's order page (online orders add-on): no sign-in.
const OrderPage = lazy(() => import('./order/OrderPage').then(m => ({ default: m.OrderPage })));
const OrderStatus = lazy(() => import('./order/OrderStatus').then(m => ({ default: m.OrderStatus })));

export function App() {
  // admin.cynatech.in is Cynatech's own console, not a hotel.
  if (isConsoleHost()) return <Toasts><Suspense fallback={null}><Console /></Suspense></Toasts>;
  return <Hotel />;
}

function Hotel() {
  useBrand();
  return (
    <Toasts><ApprovalProvider>
      <Routes>
        <Route path="/login" element={<SignedOutOnly><SignIn /></SignedOutOnly>} />
        <Route path="/invite" element={<Invite />} />
        <Route path="/reset" element={<Invite mode="reset" />} />
        <Route path="/support" element={<SupportLanding />} />
        <Route path="/pair" element={<Pair />} />
        <Route path="/order" element={<Suspense fallback={null}><OrderPage /></Suspense>} />
        <Route path="/order/s/:token" element={<Suspense fallback={null}><OrderStatus /></Suspense>} />
        <Route path="*" element={<SignedIn />} />
      </Routes>
    </ApprovalProvider></Toasts>
  );
}

function Splash({ children }: { children?: React.ReactNode }) {
  return <div className="grid h-full place-items-center bg-side p-6 text-center text-[#C9CCE6]"><div>{!brandName() && <img src="/mark.svg" alt="Pahuna" className="mx-auto mb-4 size-12 animate-pulse" />}{children}</div></div>;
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
  return <Shell me={me.data}><Suspense fallback={<p className="text-muted">{t('common.loading')}</p>}><AreaRoutes me={me.data} /></Suspense></Shell>;
}

function AreaRoutes({ me }: { me: Me }) {
  const items = navFor(me), home = homePath(me);
  return (
    <Routes>
      <Route path="/" element={<Navigate to={home} replace />} />
      <Route path="/admin" element={<Navigate to="/admin/staff" replace />} />
      <Route path="/profile" element={<ProfilePage me={me} />} />
      {me.areas.includes('setup') && !me.cloudCopy && <Route path="/setup" element={<SetupWizard me={me} />} />}
      {me.areas.includes('admin') && <Route path="/admin/staff" element={<Staff me={me} />} />}
      {me.areas.includes('admin') && hasModule(me.property.plan, 'rooms') && <Route path="/admin/rooms" element={<Rooms me={me} />} />}
      {me.areas.includes('admin') && hasModule(me.property.plan, 'rooms') && <Route path="/admin/privacy" element={<PrivacyPage me={me} />} />}
      {me.areas.includes('admin') && <Route path="/admin/controls" element={<ControlsPage me={me} />} />}
      {me.areas.includes('admin') && <Route path="/admin/business" element={<BusinessDetails me={me} />} />}
      {me.areas.includes('admin') && <Route path="/admin/loyalty" element={<LoyaltyPage me={me} />} />}
      {me.areas.includes('admin') && hasModule(me.property.plan, 'rest') && <Route path="/admin/restaurant" element={<RestaurantSetup me={me} />} />}
      {me.areas.includes('admin') && hasModule(me.property.plan, 'rest') && !me.cloudCopy && <Route path="/admin/online" element={<OnlineSettings me={me} />} />}
      {AREAS.filter(a => a.area !== 'admin').map(a => {
        const item = items.find(i => i.area === a.area);
        const built = a.area === 'desk' ? <Desk me={me} /> : a.area === 'bookings' ? <Bookings me={me} /> : a.area === 'hk' ? <HkBoard me={me} /> : a.area === 'staffapp' ? <MyWork me={me} /> : a.area === 'billing' ? <Billing me={me} />
          : a.area === 'guests' ? <Guests me={me} /> : a.area === 'registers' ? <Registers me={me} /> : a.area === 'owner' ? <OwnerView me={me} /> : a.area === 'reports' ? <Reports me={me} />
          : a.area === 'pos' ? <Pos me={me} /> : a.area === 'kds' ? <Kds me={me} /> : a.area === 'stock' ? <Stock me={me} /> : <Soon item={item!} />;
        return item && <Route key={a.area} path={a.path} element={item.state === 'locked' ? <Locked item={item} /> : built} />;
      })}
      <Route path="*" element={<Navigate to={home} replace />} />
    </Routes>
  );
}
