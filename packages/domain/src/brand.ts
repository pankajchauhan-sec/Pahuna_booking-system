/**
 * White label (paid add-on, set only by Cynatech in the console): a client's own product name, colour and logo in place of
 * Pahuna's. The colour is one hex value; everything else (the soft tint, the dark-mode shade) is worked out here, so the
 * console, the app and the tests use the same numbers.
 */
import { z } from 'zod';

export interface Brand { name: string; color: string }

const HEX = /^#[0-9A-F]{6}$/;
export const BrandInput = z.object({
  on: z.boolean(),
  name: z.string().trim().min(2, 'At least 2 characters').max(40),
  color: z.string().trim().toUpperCase().regex(HEX, 'A colour like #1F6FEB'),
}).strict();
export type BrandInput = z.infer<typeof BrandInput>;

type Rgb = [number, number, number];
const rgb = (hex: string): Rgb => [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16)) as Rgb;
const hex = (c: Rgb) => `#${c.map(v => Math.round(Math.min(255, Math.max(0, v))).toString(16).padStart(2, '0')).join('')}`.toUpperCase();
const mix = (a: string, b: string, t: number) => { const x = rgb(a), y = rgb(b); return hex([0, 1, 2].map(i => x[i]! + (y[i]! - x[i]!) * t) as Rgb); };
const lum = (h: string) => {
  const [r, g, b] = rgb(h).map(v => { const s = v / 255; return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; }) as Rgb;
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
/** WCAG contrast ratio, 1–21. */
export const contrast = (a: string, b: string) => { const x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };

const WHITE = '#FFFFFF', DARK_SURFACE = '#11142A';

/**
 * Why a colour can't be a brand colour, or null. It fills buttons with white text and colours links on white, so it needs
 * 4.5 : 1 against white; that also keeps it from being so pale that buttons wash out.
 */
export const brandColorProblem = (color: string): string | null =>
  !HEX.test(color) ? 'A colour like #1F6FEB' : contrast(color, WHITE) < 4.5 ? 'Too light: white text on it would be hard to read. Choose a darker shade.' : null;

/** The CSS colours for light and dark mode, from the one brand colour. */
export function brandPalette(color: string) {
  // Dark mode: lighten towards white until it reads on the dark surface (4.5 : 1), like Pahuna's own #A49DFF.
  let dark = color;
  for (let t = 0.1; contrast(dark, DARK_SURFACE) < 4.5 && t <= 1; t += 0.05) dark = mix(color, WHITE, t);
  return {
    light: { brand: color, soft: mix(color, WHITE, 0.9), deep: mix(color, '#000000', 0.25), strong: color },
    dark: { brand: dark, soft: mix(color, DARK_SURFACE, 0.72), deep: mix(dark, color, 0.5), strong: color },
  };
}
