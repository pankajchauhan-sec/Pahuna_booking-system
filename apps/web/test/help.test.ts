import { describe, expect, it } from 'vitest';
import { HELP_PAGE, helpUrl } from '../src/help';

// The staff manual the help pages are built from (scripts/build-help.mjs copies it into public/help at build time).
const guides = import.meta.glob('../../../docs/manual/*/*.md', { query: '?raw', import: 'default', eager: true }) as Record<string, string>;
const guide = (lang: string, page: string) => guides[`../../../docs/manual/${lang}/${page}.md`];

describe('Help link', () => {
  it('opens the guide for the screen, in the person’s language', () => {
    expect(helpUrl('en', 'desk', '/desk')).toBe('/help/en/front-desk.html');
    expect(helpUrl('hi', 'pos', '/pos')).toBe('/help/hi/restaurant.html');
    expect(helpUrl('hi', 'kds')).toBe('/help/hi/kitchen.html');
    expect(helpUrl('en', 'admin', '/admin/privacy')).toBe('/help/en/registers.html');
    expect(helpUrl('en', 'admin', '/admin/controls')).toBe('/help/en/night-audit.html');
    expect(helpUrl('en')).toBe('/help/en/index.html');
    expect(helpUrl('fr', 'billing')).toBe('/help/en/bills-gst.html');
  });
  it('every guide it can open exists in English and Hindi', () => {
    for (const page of new Set([...Object.values(HELP_PAGE), 'index', 'cash-shift', 'backups', 'troubleshooting'])) for (const lang of ['en', 'hi'])
      expect(guide(lang, page), `${lang}/${page}.md`).toMatch(/^# /);
  });
  it('English and Hindi guides have the same pages, steps and links', () => {
    const shape = (md: string) => ({ heads: md.match(/^#{1,3} /gm)?.length ?? 0, links: [...md.matchAll(/\]\(([^)]+)\)/g)].map(m => m[1]) });
    const en = Object.keys(guides).filter(k => k.includes('/en/'));
    expect(en.length).toBeGreaterThanOrEqual(14);
    for (const k of en) {
      const hi = guides[k.replace('/en/', '/hi/')];
      expect(hi, k).toBeDefined();
      expect(shape(hi!), k).toEqual(shape(guides[k]!));
    }
  });
  it('links only to other guides, the cards and the screenshots, so they work offline', () => {
    for (const [k, md] of Object.entries(guides)) for (const [, target] of md.matchAll(/\]\(([^)]+)\)/g))
      expect(target, k).toMatch(/^([a-z-]+\.md(#[\w-]+)?|\.\.\/cards\/[a-z-]+\.html|\.\.\/img\/[\w-]+\.png)$/);
  });
});
