import type { Cup, FoodLog, Nutrients } from '../db/db';
import { sumNutrients, scale } from './foodMath';
import { BUNDLED_FOODS } from './foods';

/**
 * Tea and coffee, worked out from what goes in the cup. (The food table's own "tea with milk and sugar" is 34 kcal
 * a cup, which is a thin tea; home chai has far more milk, so a day of it would be badly under-counted.)
 */
const per100 = (id: string): Nutrients => BUNDLED_FOODS.find((f) => f.id === id)!.per100;
const MILK = 'ifct-L002'; // cow's milk, whole (IFCT 2017)
const SUGAR = 'uk-I502'; // white sugar (CoFID 2021)
export const CUP_ML = 150;
export const TSP_G = 5;

export type CupKind = 'chai' | 'coffee';

export function cupNutrients(c: Cup): Nutrients {
  return sumNutrients([scale(per100(MILK), c.milkMl), scale(per100(SUGAR), c.sugarTsp * TSP_G)]);
}

export function cupName(kind: CupKind, c: Cup): string {
  const base = kind === 'chai' ? (c.milkMl ? 'Chai' : 'Black tea') : c.milkMl ? 'Coffee with milk' : 'Black coffee';
  return `${base}${c.sugarTsp ? '' : ', no sugar'}`;
}

export function cupHow(c: Cup): string {
  const milk = c.milkMl ? `${c.milkMl} ml milk` : 'no milk';
  return `${milk}, ${c.sugarTsp ? `${c.sugarTsp} tsp sugar` : 'no sugar'}`;
}

export function cupLog(kind: CupKind, c: Cup, cups: number): Omit<FoodLog, 'id' | 'date' | 'meal' | 'at'> {
  const n = cupNutrients(c);
  const k = (v: number) => v * cups;
  return {
    foodId: `cup-${kind}`,
    name: cupName(kind, c),
    grams: Math.round(CUP_ML * cups),
    amount: `${+cups.toFixed(2)} ${cups === 1 ? 'cup' : 'cups'}`,
    kcal: k(n.kcal),
    protein: k(n.protein),
    carbs: k(n.carbs),
    fat: k(n.fat),
    fibre: 0,
    source: `Your usual cup: ${cupHow(c)} (IFCT 2017 milk, CoFID 2021 sugar)`,
    sweet: false,
  };
}

/** Is this item a plain hot tea or coffee (the kind his "usual cup" describes)? */
export function cupKind(name: string): CupKind | null {
  if (/\b(iced|ice|cold|frappe|frappé|cappuccino|latte|mocha|shake|black|unsweetened|no sugar|sugar[- ]?free|without|biscuit|cake|masala powder|green|lemon|herbal|kombucha)\b/i.test(name)) return null;
  if (/\b(chai|tea)\b/i.test(name)) return 'chai';
  if (/\bcoffee\b/i.test(name)) return 'coffee';
  return null;
}

export const isTeaOrCoffee = (name: string) => /\b(chai|tea|coffee|cappuccino|latte|espresso|americano|mocha|flat white)\b/i.test(name) && !/\b(cake|biscuit|tiramisu)\b/i.test(name);
