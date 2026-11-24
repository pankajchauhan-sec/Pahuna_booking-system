/**
 * Where a leak line or an owner's alert opens (S17): the restaurant order, the guest's folio, or the screen to act on.
 * Null when this person's plan or role doesn't have that screen (the line is then shown without a link).
 */
import type { Me } from '../api';

export type ScreenLink = { kind: 'order' | 'stay' | 'leaks' | 'shift' | 'hk' | 'registers' | 'owner' | 'audit' | 'stock'; id?: string } | null;

export function linkTo(l: ScreenLink, me: Pick<Me, 'areas'>): string | null {
  if (!l) return null;
  const has = (a: Me['areas'][number]) => me.areas.includes(a);
  switch (l.kind) {
    case 'order': return has('pos') && l.id ? `/pos?order=${encodeURIComponent(l.id)}` : null;
    case 'stay': return has('desk') && l.id ? `/desk?stay=${encodeURIComponent(l.id)}` : null;
    case 'leaks': return has('billing') ? '/billing?tab=leaks' : null;
    case 'shift': return has('billing') ? '/billing?tab=shift' : null;
    case 'hk': return has('hk') ? '/hk' : null;
    case 'registers': return has('registers') ? '/registers' : null;
    case 'owner': return has('owner') ? '/owner' : null;
    case 'stock': return has('stock') ? '/stock' : null;
    default: return null;
  }
}
