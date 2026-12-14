import type { Nutrients } from '../db/db';
import { scale } from './foodMath';
import { searchFoods, type Food } from './foods';

/** One item in a meal that was described by photo, voice or text, before it is saved. */
export interface DraftItem {
  key: string;
  name: string;
  /** matched food from the sourced database, if any */
  foodId: string | null;
  grams: number;
  amount: string;
  nutrients: Nutrients;
  source: string;
  sweet: boolean;
}

const NUM_WORDS: Record<string, number> = {
  a: 1, an: 1, one: 1, ek: 1, two: 2, do: 2, three: 3, teen: 3, four: 4, char: 4, chaar: 4, five: 5, paanch: 5, six: 6, chhe: 6,
  half: 0.5, aadha: 0.5, adha: 0.5, quarter: 0.25, dedh: 1.5, dhai: 2.5, couple: 2, few: 3,
};

/** Rough household measures in grams (cooked food), used when a food has no serving size of its own. */
const UNIT_G: [RegExp, number][] = [
  [/^(g|gm|gms|gram|grams)$/, 1],
  [/^(kg)$/, 1000],
  [/^(ml)$/, 1],
  [/^(katori|katoris|katoras?|small bowl)$/, 150],
  [/^(bowl|bowls)$/, 200],
  [/^(cup|cups|mug|mugs)$/, 150],
  [/^(glass|glasses)$/, 250],
  [/^(plate|plates|thali)$/, 300],
  [/^(tbsp|tablespoons?|spoon|spoons|chammach)$/, 15],
  [/^(tsp|teaspoons?)$/, 5],
  [/^(slice|slices)$/, 30],
  [/^(scoop|scoops)$/, 30],
  [/^(handful|mutthi)$/, 30],
  [/^(piece|pieces|pcs|pc|nos?)$/, 0], // 0 = use the food's own serving
];

const SWEET_RE = /\b(cake|pastry|pastries|brownie|cookie|biscuit|chocolate|mithai|ladoo|laddu|halwa|barfi|burfi|jalebi|gulab|rasgulla|rasmalai|kheer|kulfi|ice ?cream|shrikhand|katli|sweet|dessert|donut|doughnut|muffin|cola|coke|pepsi|sprite|fanta|thums|soda|soft drink|aerated|energy drink|sugar|gur|jaggery|mishti|sandesh|peda|pedha|candy|toffee)\b/i;
const SWEET_CATS = new Set(['Sweets', 'Sugar & sweeteners']);

export function isSweet(name: string, category?: string): boolean {
  if (category && SWEET_CATS.has(category)) return true;
  if (/\b(salted|unsweetened|sugar[- ]?free|no sugar|diet)\b/i.test(name)) return false;
  return SWEET_RE.test(name);
}

/** Split "2 roti, dal 1 katori and rice + salad" into item phrases. */
export function splitItems(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/\b(i had|i ate|had|ate|for (breakfast|lunch|dinner|snack))\b/g, ' ')
    .split(/,|\n|;|\+|\band\b|\bwith\b|\baur\b|&/)
    .map((s) => s.trim())
    .filter((s) => s.length > 1);
}

/** Parse one phrase into quantity, unit grams and the food words. */
export function parsePhrase(p: string): { qty: number; unitG: number | null; unitWord: string | null; words: string } {
  let qty: number | null = null;
  let unitG: number | null = null;
  let unitWord: string | null = null;
  const rest: string[] = [];
  const toks = p.replace(/(\d)([a-z])/g, '$1 $2').split(/\s+/);
  for (let i = 0; i < toks.length; i++) {
    const t = toks[i];
    if (qty == null && /^\d+(\.\d+)?$/.test(t)) {
      qty = Number(t);
      continue;
    }
    if (qty == null && /^\d+\/\d+$/.test(t)) {
      const [a, b] = t.split('/').map(Number);
      qty = a / b;
      continue;
    }
    if (qty == null && t in NUM_WORDS) {
      qty = NUM_WORDS[t];
      continue;
    }
    const u = UNIT_G.find(([re]) => re.test(t));
    if (u && unitG == null) {
      unitG = u[1];
      unitWord = t;
      continue;
    }
    if (t === 'of') continue;
    rest.push(t);
  }
  return { qty: qty ?? 1, unitG, unitWord, words: rest.join(' ').trim() };
}

let seq = 0;
export const draftKey = () => `d${Date.now().toString(36)}${(seq++).toString(36)}`;

export function draftFromFood(food: Food, grams: number, amount: string, source = food.source): DraftItem {
  return {
    key: draftKey(),
    name: food.name,
    foodId: food.id,
    grams: Math.round(grams),
    amount,
    nutrients: scale(food.per100, grams),
    source,
    sweet: isSweet(food.name, food.category),
  };
}

/** Offline parser for typed or spoken meals, e.g. "2 roti, 1 katori dal, rice 1 plate, chaas". */
export function parseMealText(text: string, foods: Food[]): { items: DraftItem[]; unmatched: string[] } {
  const items: DraftItem[] = [];
  const unmatched: string[] = [];
  for (const phrase of splitItems(text)) {
    const { qty, unitG, unitWord, words } = parsePhrase(phrase);
    if (!words) continue;
    const food = bestMatch(words, foods);
    if (!food) {
      unmatched.push(phrase);
      continue;
    }
    let grams: number;
    let amount: string;
    const unitRoot = unitWord?.replace(/e?s$/, '');
    if (unitRoot && food.serving && food.serving.label.toLowerCase().includes(unitRoot)) {
      grams = qty * food.serving.grams;
      amount = `${qty} × ${food.serving.label}`;
    } else if (unitG && unitG > 0) {
      grams = qty * unitG;
      amount = unitG === 1 ? `${Math.round(grams)} ${unitWord === 'ml' ? 'ml' : 'g'}` : `${qty} ${unitWord} (~${Math.round(grams)} g)`;
    } else if (food.serving) {
      grams = qty * food.serving.grams;
      amount = `${qty} × ${food.serving.label}`;
    } else {
      grams = qty * 150;
      amount = `${qty} katori (~${Math.round(grams)} g)`;
    }
    items.push(draftFromFood(food, grams, amount));
  }
  return { items, unmatched };
}

const norm = (x: string) => x.toLowerCase().normalize('NFKD').replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim();
const GENERIC = new Set(['sabzi', 'sabji', 'subzi', 'curry', 'masala', 'fry', 'dry', 'gravy', 'wali', 'wala', 'ki', 'ka', 'ke', 'homemade', 'plain']);
const SYNONYMS: Record<string, string> = { sabzi: 'curry', sabji: 'curry', subzi: 'curry', roti: 'chapati', phulka: 'chapati', chawal: 'rice', dahi: 'curd', chaas: 'buttermilk', lassi: 'lassi', chai: 'tea', anda: 'egg', aloo: 'aloo', toor: 'arhar', tur: 'arhar' };

/** What a plain everyday word means at an Indian table. */
const DEFAULTS: Record<string, string> = {
  dal: 'Mixed dal',
  daal: 'Mixed dal',
  'dal tadka': 'Mixed dal',
  'dal fry': 'Mixed dal',
  'yellow dal': 'Mixed dal',
  rice: 'Rice, boiled (plain)',
  chawal: 'Rice, boiled (plain)',
  roti: 'Chapati / roti',
  chapati: 'Chapati / roti',
  phulka: 'Chapati / roti',
  curd: 'Curd / plain yogurt (whole milk)',
  dahi: 'Curd / plain yogurt (whole milk)',
  salad: 'Tossed salad',
  chai: 'Tea with milk and sugar (chai)',
  tea: 'Tea with milk and sugar (chai)',
  coffee: 'Coffee, filter/steeped, with milk',
  paneer: 'Paneer',
  chaas: 'Buttermilk (chaas), whole',
  banana: 'Banana, ripe (robusta)',
  kela: 'Banana, ripe (robusta)',
  egg: 'Egg, whole, boiled',
  eggs: 'Egg, whole, boiled',
  anda: 'Egg, whole, boiled',
};

/** Prefer foods whose name contains every word as a whole word; among those, the shortest (most generic) name. */
export function bestMatch(words: string, foods: Food[]): Food | undefined {
  const w = norm(words).split(' ').filter(Boolean);
  if (!w.length) return undefined;
  const def = DEFAULTS[w.join(' ')];
  if (def) {
    const f = foods.find((x) => x.name === def);
    if (f) return f;
  }
  const withSyn = w.map((x) => SYNONYMS[x] ?? x);
  const wholeWord = (ws: string[]) => {
    const hits = foods.filter((f) => {
      const n = ` ${norm(f.name)} `;
      return ws.every((x) => n.includes(` ${x} `) || n.includes(` ${x}s `));
    });
    const rank = (f: Food) =>
      (norm(f.name).startsWith(ws[0]) ? 0 : 2) + (/\b(raw|uncooked)\b/i.test(f.name) ? 3 : 0) + norm(f.name.replace(/\(.*?\)/g, '')).split(' ').length * 0.1;
    return hits.sort((a, b) => rank(a) - rank(b) || foods.indexOf(a) - foods.indexOf(b))[0];
  };
  const tries = [w, withSyn, w.filter((x) => !GENERIC.has(x)), withSyn.filter((x) => !GENERIC.has(x) || x === 'curry')];
  for (const t of tries) {
    if (!t.length) continue;
    const f = wholeWord(t);
    if (f) return f;
  }
  const s = searchFoods(withSyn.join(' '), foods, 1)[0];
  if (s) return s;
  const core = withSyn.filter((x) => !GENERIC.has(x)).sort((a, b) => b.length - a.length);
  for (const x of core) {
    const f = wholeWord([x]) ?? searchFoods(x, foods, 1)[0];
    if (f) return f;
  }
  return undefined;
}
