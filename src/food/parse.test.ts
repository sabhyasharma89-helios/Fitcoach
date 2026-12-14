import { describe, expect, it } from 'vitest';
import { BUNDLED_FOODS } from './foods';
import { isSweet, parseMealText, parsePhrase, splitItems } from './parse';

describe('meal text parser', () => {
  it('splits a spoken meal into items', () => {
    expect(splitItems('I had 2 roti, dal and rice with salad')).toEqual(['2 roti', 'dal', 'rice', 'salad']);
  });

  it('reads numbers, number words and household units', () => {
    expect(parsePhrase('2 roti')).toMatchObject({ qty: 2, unitG: null, words: 'roti' });
    expect(parsePhrase('one katori dal')).toMatchObject({ qty: 1, unitG: 150, words: 'dal' });
    expect(parsePhrase('half plate rice')).toMatchObject({ qty: 0.5, unitG: 300, words: 'rice' });
    expect(parsePhrase('200g paneer')).toMatchObject({ qty: 200, unitG: 1, words: 'paneer' });
  });

  it('matches foods from the sourced database and scales by serving', () => {
    const { items } = parseMealText('2 roti, 1 katori dal', BUNDLED_FOODS);
    expect(items).toHaveLength(2);
    const roti = items[0];
    expect(roti.name).toMatch(/chapati/i);
    expect(roti.grams).toBe(72);
    expect(Math.round(roti.nutrients.kcal)).toBe(Math.round(202.3 * 0.72));
    expect(items[1].grams).toBe(150);
  });

  it('flags sweets and sugary drinks', () => {
    expect(isSweet('Chocolate pastry')).toBe(true);
    expect(isSweet('Coca-Cola')).toBe(true);
    expect(isSweet('Diet Coke')).toBe(false);
    expect(isSweet('Coke can')).toBe(true);
    expect(isSweet('Gajar halwa', 'Sweets')).toBe(true);
    expect(isSweet('Lassi, salted', 'Drinks')).toBe(false);
    expect(isSweet('Dal tadka', 'Dals & legumes')).toBe(false);
  });
});

describe('food matching', () => {
  it('prefers whole-word, generic matches', async () => {
    const { bestMatch } = await import('./parse');
    expect(bestMatch('dal', BUNDLED_FOODS)?.name).not.toMatch(/daliya/i);
    expect(bestMatch('paneer sabzi', BUNDLED_FOODS)?.name).toMatch(/paneer curry/i);
    expect(bestMatch('roti', BUNDLED_FOODS)?.name).toMatch(/chapati/i);
    expect(bestMatch('chai', BUNDLED_FOODS)?.name).toMatch(/tea/i);
  });
  it('uses the food’s own cup size when the unit matches', () => {
    const { items } = parseMealText('3 cups chai', BUNDLED_FOODS);
    expect(items[0].amount).toMatch(/3 × 1 tea cup/);
  });
});
