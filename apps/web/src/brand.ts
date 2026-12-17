/**
 * White label (paid add-on, set by Cynatech): the client's own product name, colour and logo in place of Pahuna's.
 * One <style> overrides the colour tokens of styles.css for light and dark mode; the words "Pahuna" in the screens'
 * text become the client's name (i18n post-processor); the browser tab shows their name and logo.
 */
import { brandPalette, type Brand } from '@pahuna/domain';
import { useEffect } from 'react';
import i18n, { setBrandName } from './i18n';
import { useSite } from './session';

let current: Brand | null = null;
/** The client's own product name when white label is on, else null. */
export const brandName = (): string | null => current?.name ?? null;

const vars = (p: ReturnType<typeof brandPalette>['light']) =>
  `--brand:${p.brand};--brand-soft:${p.soft};--brand-strong:${p.strong};--grad:linear-gradient(100deg,${p.strong},${p.deep});` +
  `--aurora-1:${p.strong};--aurora-2:${p.deep};--side-tint:color-mix(in srgb,${p.strong} 24%,transparent);`;

export function applyBrand(b: Brand | null, logoUrl: string | null): void {
  if ((current?.name ?? null) === (b?.name ?? null) && (current?.color ?? null) === (b?.color ?? null)) return;
  current = b;
  document.getElementById('pahuna-brand')?.remove();
  if (b) {
    const p = brandPalette(b.color), el = document.createElement('style');
    el.id = 'pahuna-brand';
    // Doubled selectors outrank styles.css's :root and .dark, whichever loads last.
    el.textContent = `:root:root{${vars(p.light)}}.dark.dark{${vars(p.dark)}}`;
    document.head.appendChild(el);
  }
  document.title = b?.name ?? 'Pahuna';
  const icon = document.querySelector<HTMLLinkElement>('link[rel="icon"]');
  if (icon) { icon.dataset.pahuna ??= icon.href; icon.href = b && logoUrl ? logoUrl : icon.dataset.pahuna; }
  setBrandName(b?.name ?? null);
  void i18n.changeLanguage(i18n.language);   // re-render every translated text with the new name
}

/** Keeps the page in this web address's brand (from the sign-in facts, cached for a minute). */
export function useBrand(): void {
  const site = useSite();
  const b = site.data?.brand ?? null, logo = site.data?.logoUrl ?? null;
  useEffect(() => { if (site.data) applyBrand(b, logo); }, [site.data, b?.name, b?.color, logo]); // eslint-disable-line react-hooks/exhaustive-deps
}
