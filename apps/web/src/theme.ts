/** Light or dark, per device. Follows Windows/Android until someone picks one. */
const KEY = 'pahuna-theme';
export type Theme = 'light' | 'dark';
export const currentTheme = (): Theme => document.documentElement.classList.contains('dark') ? 'dark' : 'light';
export function applyTheme(t?: Theme): void {
  let theme = t;
  if (theme) { try { localStorage.setItem(KEY, theme); } catch { /* private window */ } }
  else {
    try { const v = localStorage.getItem(KEY); if (v === 'dark' || v === 'light') theme = v; } catch { /* ignore */ }
    theme ??= matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  }
  document.documentElement.classList.toggle('dark', theme === 'dark');
}
