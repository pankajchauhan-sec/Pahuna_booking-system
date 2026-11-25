import { describe, expect, it } from 'vitest';
import { LOYALTY_DEFAULTS, pointsFor, pointsToReverse, redeemProblem, renderOffer, whatsappLink } from '../src/index.js';

describe('loyalty points (D-121)', () => {
  it('earns whole points per ₹100, takes back in proportion, never more than earned', () => {
    expect(pointsFor(100_800, 2)).toBe(20);
    expect(pointsFor(9_999, 1)).toBe(0);
    expect(pointsFor(-500, 1)).toBe(0);
    expect(pointsToReverse(20, 25_200, 100_800)).toBe(5);
    expect(pointsToReverse(20, -200_000, 100_800)).toBe(20);
    expect(pointsToReverse(0, 100, 100)).toBe(0);
  });
  it('says plainly why points can’t pay', () => {
    const on = { ...LOYALTY_DEFAULTS, on: true, minRedeem: 50 };
    expect(redeemProblem(LOYALTY_DEFAULTS, 100, 10, 5_000)).toMatch(/off/);
    expect(redeemProblem(on, 40, 10, 5_000)).toMatch(/from 50 points/);
    expect(redeemProblem(on, 100, 101, 50_000)).toMatch(/Only 100/);
    expect(redeemProblem(on, 100, 60, 5_000)).toMatch(/more than the bill/);
    expect(redeemProblem(on, 100, 50, 5_000)).toBeNull();
  });
});

describe('offers on WhatsApp (D-121)', () => {
  it('fills in the first name, points and hotel, and always says how to stop', () => {
    expect(renderOffer('Namaste {name}, {hotel}: you have {points} points!', { name: 'Meera Bisht', points: 9, hotel: 'Pine Ridge' }))
      .toBe('Namaste Meera, Pine Ridge: you have 9 points!\n\nReply STOP to stop these messages.');
    expect(renderOffer('नमस्ते {name}, आज छूट है', { name: '', points: 0, hotel: 'X' })).toBe('नमस्ते, आज छूट है\n\nये संदेश बंद करने के लिए STOP लिखकर भेजें।');
    expect(whatsappLink('9876500001', 'Hi & bye')).toBe('https://wa.me/919876500001?text=Hi%20%26%20bye');
  });
});
