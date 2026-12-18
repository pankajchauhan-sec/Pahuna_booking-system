import { describe, expect, it } from 'vitest';
import { toHindi } from '../src/hindi.js';

describe('Hindi draft from the English name', () => {
  it('uses the common words hotels and menus use', () => {
    expect(toHindi('Paneer Butter Masala')).toBe('पनीर बटर मसाला');
    expect(toHindi('Deluxe Room')).toBe('डीलक्स रूम');
    expect(toHindi('Jeera Rice')).toBe('जीरा राइस');
    expect(toHindi('Masala Tea (Half)')).toBe('मसाला चाय (हाफ़)');
  });
  it('spells other words by sound', () => {
    expect(toHindi('Paneer Tikka')).toBe('पनीर टिक्का');
    expect(toHindi('Pahadi')).toBe('पहडी');
    expect(toHindi('Kaju Katli')).toBe('काजू कतली');
    expect(toHindi('Gobi Manchurian Dry')).toBe('गोभी मंचूरियन ड्राई');
    expect(toHindi('Mussoorie')).toMatch(/^म/);
    expect(toHindi('Kumaoni Raita')).toBe('कुमओनी रायता');
  });
  it('keeps numbers and says abbreviations by letter', () => {
    expect(toHindi('Room 101')).toBe('रूम 101');
    expect(toHindi('VIP Suite')).toBe('वीआईपी सुइट');
    expect(toHindi('')).toBe('');
  });
});
