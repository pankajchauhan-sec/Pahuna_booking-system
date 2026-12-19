/**
 * The Help link: the staff guide for the screen in front of you, in your language. The guides are static pages in
 * public/help (made from docs/manual by scripts/build-help.mjs), so they ship inside the web build and open on the
 * offline PC without internet.
 */
import type { Area } from '@pahuna/domain';

/** Which guide explains each area of the menu. */
export const HELP_PAGE: Record<Area, string> = {
  desk: 'front-desk', bookings: 'bookings', hk: 'housekeeping', staffapp: 'housekeeping', guests: 'registers', registers: 'registers',
  pos: 'restaurant', kds: 'kitchen', stock: 'stock', billing: 'bills-gst', owner: 'night-audit', reports: 'figures', admin: 'setup', setup: 'setup',
};

/** Admin pages explained in another guide than setup. */
const BY_PATH: [prefix: string, page: string][] = [['/admin/privacy', 'registers'], ['/admin/controls', 'night-audit'], ['/admin/loyalty', 'loyalty'], ['/admin/online', 'online-orders']];

export function helpUrl(lang: string, area?: Area, path = ''): string {
  const page = BY_PATH.find(([p]) => path.startsWith(p))?.[1] ?? (area ? HELP_PAGE[area] : 'index');
  return `/help/${lang === 'hi' ? 'hi' : 'en'}/${page}.html`;
}
