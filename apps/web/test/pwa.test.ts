/**
 * Installable app (S17): the service worker registers only in a production build and a secure context (so the offline
 * edition over plain http on the Wi-Fi is untouched), it never caches the API, and the install help fits the phone.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { linkTo } from '../src/owner/links';
import { installHelp, registerServiceWorker } from '../src/pwa';

const setSecure = (v: boolean) => Object.defineProperty(window, 'isSecureContext', { value: v, configurable: true });
afterEach(() => { vi.restoreAllMocks(); Reflect.deleteProperty(navigator, 'serviceWorker'); });

describe('service worker registration', () => {
  it('only in a production build, only over https or localhost, and silently', () => {
    const register = vi.fn(() => Promise.reject(new Error('no')));
    Object.defineProperty(navigator, 'serviceWorker', { value: { register }, configurable: true });
    setSecure(true);
    expect(registerServiceWorker({ prod: false })).toBe(false); // dev: never
    setSecure(false);
    expect(registerServiceWorker({ prod: true })).toBe(false); // the offline edition over http://192.168.x.x
    setSecure(true);
    expect(registerServiceWorker({ prod: true })).toBe(true);
    window.dispatchEvent(new Event('load'));
    expect(register).toHaveBeenCalledWith('/sw.js', { scope: '/' }); // and its failure is swallowed
  });
  it('a browser without service workers is left alone', () => {
    setSecure(true);
    expect(registerServiceWorker({ prod: true })).toBe(false);
  });
});

describe('the service worker itself', () => {
  const sw = readFileSync(resolve(process.cwd(), 'pwa/sw.js'), 'utf8') // tests run in apps/web;
  it('never caches the API (guest data) or other sites, and is versioned by the build', () => {
    expect(sw).toContain("url.pathname.startsWith('/api/')");
    expect(sw).toContain('url.origin !== self.location.origin');
    expect(sw).toContain("if (req.method !== 'GET') return;");
    expect(sw).toContain("const VERSION = '__PAHUNA_SW_VERSION__'");
    expect(sw).toMatch(/k\.startsWith\('pahuna-'\) && k !== CACHE/); // old versions are deleted
  });
  it('pages come from the network first', () => expect(sw).toMatch(/req\.mode === 'navigate'[\s\S]*?fetch\(req\)\.then[\s\S]*?\.catch\(\(\) => caches\.match\('\/'\)/));
});

describe('"Install Pahuna" help', () => {
  const android = 'Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 Chrome/131.0 Mobile Safari/537.36';
  const iphone = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 Version/18.1 Mobile/15E148 Safari/604.1';
  const ipad = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Version/18.1 Safari/605.1.15';
  const pc = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0 Safari/537.36';
  it('Android and iPhone/iPad get their own steps; a computer gets none', () => {
    expect(installHelp({ userAgent: android }, false, true)).toBe('android');
    expect(installHelp({ userAgent: iphone }, false, true)).toBe('ios');
    expect(installHelp({ userAgent: ipad, maxTouchPoints: 5 }, false, true)).toBe('ios');
    expect(installHelp({ userAgent: pc }, false, true)).toBeNull();
  });
  it('not inside the installed app, and not over plain http (it could not install there)', () => {
    expect(installHelp({ userAgent: android }, true, true)).toBeNull();
    expect(installHelp({ userAgent: iphone, standalone: true }, false, true)).toBeNull();
    expect(installHelp({ userAgent: android }, false, false)).toBeNull();
  });
});

describe('links from the leak report and the alerts', () => {
  const me = { areas: ['desk', 'pos', 'billing', 'hk', 'registers', 'owner'] as const };
  it('open the order, the folio or the screen; nothing for a screen this person lacks', () => {
    expect(linkTo({ kind: 'order', id: 'o1' }, { areas: [...me.areas] })).toBe('/pos?order=o1');
    expect(linkTo({ kind: 'stay', id: 's1' }, { areas: [...me.areas] })).toBe('/desk?stay=s1');
    expect(linkTo({ kind: 'leaks' }, { areas: [...me.areas] })).toBe('/billing?tab=leaks');
    expect(linkTo({ kind: 'order', id: 'o1' }, { areas: ['desk'] })).toBeNull(); // rooms-only plan: no restaurant screen
    expect(linkTo(null, { areas: [...me.areas] })).toBeNull();
  });
});
