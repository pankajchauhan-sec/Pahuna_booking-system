/**
 * Installable app (S17). The service worker (pwa/sw.js → dist/sw.js) registers only in a production build and only in
 * a secure context (https, or localhost on the hotel's PC). A phone opening the offline edition over plain http on the
 * Wi-Fi gets no service worker and the app works exactly as before. Any failure is silent.
 */

/** Chrome's install prompt, kept so "Install Pahuna" can show it on a tap. */
export interface InstallPrompt extends Event { prompt(): Promise<void>; userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }> }
let deferred: InstallPrompt | null = null;
const listeners = new Set<() => void>();

export const installPrompt = () => deferred;
export function onInstallPrompt(fn: () => void): () => void { listeners.add(fn); return () => listeners.delete(fn); }

export function registerServiceWorker(env: { prod: boolean } = { prod: import.meta.env.PROD }): boolean {
  try {
    if (!env.prod || typeof window === 'undefined' || !window.isSecureContext || !('serviceWorker' in navigator)) return false;
    window.addEventListener('beforeinstallprompt', e => { e.preventDefault(); deferred = e as InstallPrompt; listeners.forEach(f => f()); });
    window.addEventListener('appinstalled', () => { deferred = null; listeners.forEach(f => f()); });
    const go = () => { navigator.serviceWorker.register('/sw.js', { scope: '/' }).catch(() => {}); };
    if (document.readyState === 'complete') go(); else window.addEventListener('load', go, { once: true });
    return true;
  } catch { return false; }
}

/** Which install help fits this device: none on a computer, in the installed app, or where it can't be installed. */
export function installHelp(nav: { userAgent: string; maxTouchPoints?: number; standalone?: boolean } = navigator, standalone = matchesStandalone(), secure = typeof window !== 'undefined' && window.isSecureContext): 'android' | 'ios' | null {
  if (standalone || nav.standalone || !secure) return null;
  const ua = nav.userAgent;
  if (/iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && (nav.maxTouchPoints ?? 0) > 1)) return 'ios';
  if (/Android/.test(ua)) return 'android';
  return null;
}
function matchesStandalone(): boolean {
  try { return typeof window !== 'undefined' && window.matchMedia('(display-mode: standalone)').matches; } catch { return false; }
}
