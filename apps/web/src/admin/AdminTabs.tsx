/** The admin panel's sections. Rooms & rates appear only when the plan has rooms. */
import { hasModule } from '@pahuna/domain';
import { useTranslation } from 'react-i18next';
import { NavLink } from 'react-router';
import type { Me } from '../api';

export function AdminTabs({ me }: { me: Me }) {
  const { t } = useTranslation();
  const tabs = [{ to: '/admin/staff', label: t('nav.staff') }, ...(hasModule(me.property.plan, 'rooms') ? [{ to: '/admin/rooms', label: t('rooms.title') }, { to: '/admin/privacy', label: t('privacy.title') }] : []),
    ...(hasModule(me.property.plan, 'rest') ? [{ to: '/admin/restaurant', label: t('rest.title') }, ...(me.cloudCopy ? [] : [{ to: '/admin/online', label: t('online.tab') }])] : []), { to: '/admin/controls', label: t('controls.tab') }, { to: '/admin/loyalty', label: t('loyalty.tab') }, { to: '/admin/business', label: t('business.tab') }];
  return (
    <nav className="mb-5 flex gap-1 overflow-x-auto border-b border-line" aria-label={t('nav.admin')}>
      {tabs.map(tab => (
        <NavLink key={tab.to} to={tab.to} className={({ isActive }) => `-mb-px min-h-11 shrink-0 whitespace-nowrap border-b-2 px-4 pt-2.5 text-[15px] font-semibold ${isActive ? 'border-brand text-ink' : 'border-transparent text-muted hover:text-ink'}`}>{tab.label}</NavLink>
      ))}
    </nav>
  );
}
