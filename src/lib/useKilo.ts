import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '../db/db';
import { addDaysKey, todayKey } from './date';
import { TEA_BREAK } from './meals';
import { ageFrom } from '../engine/nutrition';
import { dayDeficit, fatBank, KCAL_PER_KG_FAT, swapInsights, type DayDeficit, type FatBank, type Insight } from '../engine/fatbank';

export interface Kilo {
  start: string;
  bank: FatBank;
  todaySoFar: number;
  todayHasFood: boolean;
  /** % of the current kilo done, and what it would be if today ended now */
  pct: number;
  projected: number;
  insights: Insight[];
  kg: number;
  bursts: { name: string; minutes: number; kcal: number }[];
}

/** The "1 kg at a time" bar: 7,700 kcal of deficit is one kilo. */
export function useKilo(): Kilo | null {
  const today = todayKey();
  const d = useLiveQuery(async () => {
    const s = await db.settings.get('me');
    if (!s) return null;
    const start = s.fatBankStart ?? today;
    const weekAgo = addDaysKey(today, -7);
    const [food, steps, active, sessions, micro, weights, external] = await Promise.all([
      db.foodLogs.where('date').between(start < weekAgo ? start : weekAgo, today, true, true).toArray(),
      db.steps.where('date').between(start, today, true, true).toArray(),
      db.activeEnergy.where('date').between(start, today, true, true).toArray(),
      db.sessions.where('date').between(start, today, true, true).toArray(),
      db.microWorkouts.where('date').between(start, today, true, true).toArray(),
      db.weights.orderBy('date').toArray(),
      // only the ones read from a photo: the watch's own sessions are already in its active calories
      db.externalWorkouts.filter((w) => w.sourceName === 'photo' && w.date >= start).toArray(),
    ]);
    return { s, start, food, steps, active, sessions, micro, weights, external };
  }, [today]);
  if (!d) return null;
  const { s } = d;
  const kgOn = (date: string) => [...d.weights].reverse().find((w) => w.date <= date)?.kg ?? s.calorieBasisKg ?? s.startWeightKg;
  const compute = (date: string): DayDeficit => {
    const f = d.food.filter((x) => x.date === date);
    return dayDeficit(
      {
        date,
        eatenKcal: f.reduce((a, x) => a + x.kcal, 0),
        foodItems: f.filter((x) => x.meal !== TEA_BREAK).length,
        steps: d.steps.find((x) => x.date === date)?.count ?? null,
        watchActiveKcal: d.active.find((x) => x.date === date)?.kcal ?? null,
        workoutMin: d.sessions.filter((x) => x.date === date).reduce((a, x) => a + (x.durationMin ?? 0), 0) + d.external.filter((x) => x.date === date && x.kcal == null).reduce((a, x) => a + x.durationMin, 0),
        microKcal: d.micro.filter((x) => x.date === date).reduce((a, x) => a + x.kcal, 0) + d.external.filter((x) => x.date === date).reduce((a, x) => a + (x.kcal ?? 0), 0),
      },
      { sex: s.sex, kg: kgOn(date), heightCm: s.heightCm, age: ageFrom(s.birthYear, date) },
    );
  };
  const past: DayDeficit[] = [];
  for (let k = d.start; k < today; k = addDaysKey(k, 1)) past.push(compute(k));
  const bank = fatBank(past);
  const eatenToday = d.food.filter((x) => x.date === today);
  const todaySoFar = Math.round(compute(today).burn - eatenToday.reduce((a, x) => a + x.kcal, 0));
  return {
    start: d.start,
    bank,
    todaySoFar,
    todayHasFood: eatenToday.some((x) => x.meal !== TEA_BREAK),
    pct: (bank.current / KCAL_PER_KG_FAT) * 100,
    projected: Math.max(0, Math.min(100, ((bank.current + Math.max(0, todaySoFar)) / KCAL_PER_KG_FAT) * 100)),
    insights: swapInsights(d.food, today, KCAL_PER_KG_FAT - bank.current),
    kg: kgOn(today),
    bursts: d.micro.filter((x) => x.date === today),
  };
}
