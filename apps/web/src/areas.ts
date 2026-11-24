/**
 * The menu: which areas this person sees, in which group, and which are locked because the plan lacks the module.
 * The server decides access (AccessGuard); this only mirrors it so people don't click into a "no".
 */
import { AREA_MODULE, roleCanOpen, type Area, type Module } from '@pahuna/domain';
import type { Me } from './api';
import type { IconName } from './ui/Icon';

export interface AreaInfo { area: Area; path: string; icon: IconName; group: 'hotel' | 'restaurant' | 'money' | 'settings' }
export const AREAS: AreaInfo[] = [
  { area: 'desk', path: '/desk', icon: 'bed', group: 'hotel' },
  { area: 'bookings', path: '/bookings', icon: 'calendar', group: 'hotel' },
  { area: 'hk', path: '/hk', icon: 'sparkle', group: 'hotel' },
  { area: 'guests', path: '/guests', icon: 'users', group: 'hotel' },
  { area: 'registers', path: '/registers', icon: 'idcard', group: 'hotel' },
  { area: 'staffapp', path: '/my-work', icon: 'phone', group: 'hotel' },
  { area: 'pos', path: '/pos', icon: 'utensils', group: 'restaurant' },
  { area: 'kds', path: '/kds', icon: 'chef', group: 'restaurant' },
  { area: 'stock', path: '/stock', icon: 'box', group: 'restaurant' },
  { area: 'billing', path: '/billing', icon: 'receipt', group: 'money' },
  { area: 'owner', path: '/owner', icon: 'chart', group: 'money' },
  { area: 'reports', path: '/reports', icon: 'report', group: 'money' },
  { area: 'admin', path: '/admin/staff', icon: 'gear', group: 'settings' },
];

export type NavItem = AreaInfo & { state: 'open' | 'locked'; module?: Module };

export function navFor(me: Pick<Me, 'areas' | 'user'> & { cloudCopy?: boolean }): NavItem[] {
  return AREAS.flatMap((a): NavItem[] => {
    if (me.areas.includes(a.area)) return [{ ...a, state: 'open' }];
    // The cloud's view of a hotel on the offline edition: the rest is on the hotel's PC, not missing from the plan.
    if (me.cloudCopy) return [];
    const module = AREA_MODULE[a.area];
    // In this person's role, but the property's plan doesn't have the module: show it with a lock (design: "ask Cynatech").
    if (module && a.area !== 'staffapp' && roleCanOpen(me.user.role, a.area)) return [{ ...a, state: 'locked', module }];
    return [];
  });
}

export const homePath = (me: Pick<Me, 'areas' | 'user'>) => navFor(me).find(n => n.state === 'open')?.path ?? '/admin/staff';
export const areaOfPath = (path: string) => AREAS.find(a => path === a.path || path.startsWith(`${a.path}/`) || (a.area === 'admin' && path.startsWith('/admin')));
