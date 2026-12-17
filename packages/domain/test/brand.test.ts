import { describe, expect, it } from 'vitest';
import { BrandInput, brandColorProblem, brandPalette, contrast } from '../src/brand.js';

describe('white label colours', () => {
  it('accepts a colour white text reads on, and refuses a pale one', () => {
    expect(brandColorProblem('#5046E4')).toBeNull();
    expect(brandColorProblem('#1F6FEB')).toBeNull();
    expect(brandColorProblem('#F5C518')).toMatch(/Too light/);
    expect(brandColorProblem('blue')).toMatch(/colour like/);
  });
  it('works out a dark-mode shade that reads on the dark surface', () => {
    for (const c of ['#5046E4', '#0B3D2E', '#7A1F1F', '#000000']) {
      const p = brandPalette(c);
      expect(p.light.brand).toBe(c);
      expect(contrast(p.dark.brand, '#11142A')).toBeGreaterThanOrEqual(4.5);
      expect(contrast(p.light.soft, '#FFFFFF')).toBeLessThan(1.3);
    }
  });
  it('upper-cases the colour and keeps names short', () => {
    expect(BrandInput.parse({ on: true, name: ' Royal Stay ', color: '#1f6feb' })).toEqual({ on: true, name: 'Royal Stay', color: '#1F6FEB' });
    expect(BrandInput.safeParse({ on: true, name: 'x', color: '#1F6FEB' }).success).toBe(false);
  });
});
