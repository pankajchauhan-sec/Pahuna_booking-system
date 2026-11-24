/** The menu mirrors the server's access rules: plan × role. */
import { canOpen, ROLES, type Area, type Plan, type Role } from '@pahuna/domain';
import { describe, expect, it } from 'vitest';
import { homePath, navFor } from '../src/areas';

const ALL: Area[] = ['desk', 'bookings', 'hk', 'guests', 'registers', 'pos', 'kds', 'stock', 'billing', 'admin', 'staffapp'];
const me = (role: Role, plan: Plan) => ({ user: { id: 'x', name: 'X', role, roleName: { en: ROLES[role].en, hi: ROLES[role].hi } }, areas: ALL.filter(a => canOpen(plan, role, a)) });

describe('menu', () => {
  it('owner on the rooms plan: rooms areas open, restaurant shown locked, admin open', () => {
    const n = navFor(me('owner', 'rooms'));
    expect(n.filter(i => i.state === 'open').map(i => i.area)).toEqual(['desk', 'bookings', 'hk', 'guests', 'registers', 'billing', 'admin']);
    expect(n.filter(i => i.state === 'locked').map(i => [i.area, i.module])).toEqual([['pos', 'rest'], ['kds', 'rest'], ['stock', 'rest']]);
  });
  it('restaurant-only owner lands on the restaurant', () => expect(homePath(me('owner', 'rest'))).toBe('/pos'));
  it('a housekeeper sees only their own work, nothing locked', () => {
    expect(navFor(me('housekeeper', 'both')).map(i => [i.area, i.state])).toEqual([['staffapp', 'open']]);
  });
  it('nobody sees an area outside their role, locked or not', () => {
    const n = navFor(me('kitchen', 'rooms'));
    expect(n.every(i => i.area === 'kds' || i.area === 'stock' ? i.state === 'locked' : false)).toBe(true);
  });
});
