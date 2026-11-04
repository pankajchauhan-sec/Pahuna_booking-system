/** The build fails if Hindi or English is missing a key, a placeholder, or carries markup other than <b> (architecture: i18n). */
import { describe, expect, it } from 'vitest';
import en from '../src/locales/en.json';
import hi from '../src/locales/hi.json';

const flat = (o: object, p = ''): Record<string, string> => Object.fromEntries(Object.entries(o).flatMap(([k, v]) =>
  typeof v === 'string' ? [[p + k, v]] : Object.entries(flat(v as object, `${p + k}.`))));
const E = flat(en), H = flat(hi);
const vars = (s: string) => [...s.matchAll(/{{(\w+)}}/g)].map(m => m[1]).sort();

describe('Hindi and English catalogues', () => {
  it('have exactly the same keys', () => expect(Object.keys(H).sort()).toEqual(Object.keys(E).sort()));
  it('use the same {{placeholders}} in every string', () => {
    for (const k of Object.keys(E)) expect([k, vars(H[k] ?? '')]).toEqual([k, vars(E[k]!)]);
  });
  it('carry no markup except <b>', () => {
    for (const [k, v] of [...Object.entries(E), ...Object.entries(H)]) expect([k, v.replace(/<\/?b>/g, '')]).not.toEqual([k, expect.stringMatching(/<[a-z/]/i)]);
  });
  it('never leave a string empty', () => {
    for (const [k, v] of [...Object.entries(E), ...Object.entries(H)]) expect([k, v.trim().length > 0]).toEqual([k, true]);
  });
});
