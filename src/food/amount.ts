import type { FoodLog } from '../db/db';

const FRACTIONS: Record<string, number> = { '¼': 0.25, '½': 0.5, '¾': 0.75 };
const LEAD = /^\s*(\d+(?:\.\d+)?(?:\s*\/\s*\d+)?|[¼½¾])\s*/;

export function leadingCount(amount: string): number | null {
  const m = LEAD.exec(amount);
  if (!m) return null;
  if (m[1] in FRACTIONS) return FRACTIONS[m[1]];
  const [a, b] = m[1].split('/').map(Number);
  const n = b ? a / b : a;
  return n > 0 ? n : null;
}

/** One press of − or + on an entry: one piece, half a katori, or a quarter of the weight, whichever fits the amount. */
export function nextCount(n: number, dir: 1 | -1): number {
  const step = n > 20 ? Math.max(5, Math.round((n * 0.25) / 5) * 5) : n < 1 || (n === 1 && dir < 0) || n % 1 !== 0 ? 0.5 : 1;
  return Math.max(n > 20 ? 5 : 0.5, Math.round((n + dir * step) * 100) / 100);
}

export function adjustLog(l: FoodLog, dir: 1 | -1): Partial<FoodLog> {
  const n = leadingCount(l.amount);
  const to = n != null ? nextCount(n, dir) : null;
  const f = to != null ? to / n! : dir > 0 ? 1.25 : 0.8;
  if (f === 1) return {};
  let amount: string;
  if (to != null) {
    let rest = l.amount.replace(LEAD, '');
    if (to <= 1) rest = rest.replace(/^[a-z]+/i, (w) => (/sses$/i.test(w) ? w.slice(0, -2) : /[^s]s$/i.test(w) && w.length > 3 ? w.slice(0, -1) : w));
    amount = `${+to.toFixed(2)} ${rest}`.trim();
  } else amount = `about ${Math.round(l.grams * f)} g`;
  return {
    amount: amount.replace(/\s*\((?:now )?~\d+ g\)$/, ''),
    grams: Math.round(l.grams * f),
    kcal: l.kcal * f,
    protein: l.protein * f,
    carbs: l.carbs * f,
    fat: l.fat * f,
    fibre: l.fibre == null ? null : l.fibre * f,
  };
}
