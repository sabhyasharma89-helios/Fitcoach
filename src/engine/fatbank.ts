import type { FoodLog } from '../db/db';
import { addDaysKey, type DayKey } from '../lib/date';
import { isSweet } from '../food/parse';
import { mifflinStJeor, type Sex } from './nutrition';

/**
 * The 1-kg fat bank. About 7,700 kcal of energy deficit ≈ 1 kg of body fat (the classic rule of thumb;
 * real-world loss is a bit slower because the body adapts, so treat it as a motivating estimate).
 *
 * Daily deficit = burn − eaten, where
 *   burn = resting energy × 1.2 (desk-day baseline) + movement on top of that
 *   movement = watch "active calories" when Samsung Health provides them; otherwise an estimate from
 *              steps + FitOS workouts + 5-minute bursts.
 * Only days with food logged count — a day with nothing logged is unknown, not a free deficit.
 */

export const KCAL_PER_KG_FAT = 7700;
export const MIN_ITEMS_FOR_DAY = 2;

/** Compendium of Physical Activities METs. Net kcal = (MET − 1) × kg × hours, so resting burn isn't counted twice. */
export const BURSTS = [
  { id: 'squats', name: 'Bodyweight squats to a chair', met: 5.0, cue: '10–15 slow squats, rest 20 s, repeat' },
  { id: 'jacks', name: 'Jumping jacks / spot jog', met: 8.0, cue: '30 s on, 15 s off' },
  { id: 'stairs', name: 'Stair climbing', met: 8.8, cue: 'Up and down the building stairs at a steady pace' },
  { id: 'wallpush', name: 'Wall / table push-ups + plank', met: 3.8, cue: '10 push-ups, 20 s plank, repeat' },
  { id: 'walk', name: 'Brisk walk (even indoors)', met: 4.3, cue: 'Fast enough that talking is a little hard' },
  { id: 'mobility', name: 'Deep squat hold + floor sitting', met: 2.3, cue: 'Hold a door frame; then sit cross-legged' },
] as const;

export function burstKcal(met: number, kg: number, minutes: number): number {
  return Math.round(((met - 1) * kg * minutes) / 60);
}

export interface DayInputs {
  date: DayKey;
  eatenKcal: number;
  /** things eaten that day; cups of tea and coffee don't count, or two chais would pass for a full day of eating */
  foodItems: number;
  steps: number | null;
  watchActiveKcal: number | null;
  workoutMin: number; // FitOS strength/cardio sessions
  microKcal: number;
}

export interface DayDeficit {
  date: DayKey;
  counted: boolean;
  burn: number;
  eaten: number;
  deficit: number; // positive = toward fat loss
  movementSource: 'watch' | 'estimate';
}

export function dayDeficit(d: DayInputs, p: { sex: Sex; kg: number; heightCm: number; age: number }): DayDeficit {
  const base = mifflinStJeor(p.sex, p.kg, p.heightCm, p.age) * 1.2;
  let movement: number;
  let movementSource: 'watch' | 'estimate';
  if (d.watchActiveKcal != null && d.watchActiveKcal > 0) {
    movement = d.watchActiveKcal;
    movementSource = 'watch';
  } else {
    // walking ≈ 50 kcal per 1,000 steps at 100 kg; FitOS workouts at a net MET of 4
    movement = (d.steps ?? 0) * 0.0005 * p.kg + burstKcal(5, p.kg, d.workoutMin) + d.microKcal;
    movementSource = 'estimate';
  }
  const burn = Math.round(base + movement);
  const counted = d.foodItems >= MIN_ITEMS_FOR_DAY;
  return { date: d.date, counted, burn, eaten: Math.round(d.eatenKcal), deficit: counted ? Math.round(burn - d.eatenKcal) : 0, movementSource };
}

export interface FatBank {
  /** completed kilos so far */
  kilos: number;
  /** kcal banked toward the current kilo (0…7700) */
  current: number;
  total: number;
  countedDays: number;
  avgDeficit: number | null;
  /** days to finish the current kilo at the recent average pace */
  daysToNext: number | null;
}

/** Bank completed days (before today). A surplus day takes kcal back out. */
export function fatBank(days: DayDeficit[]): FatBank {
  const counted = days.filter((d) => d.counted);
  const total = counted.reduce((a, d) => a + d.deficit, 0);
  const kilos = total > 0 ? Math.floor(total / KCAL_PER_KG_FAT) : 0;
  const current = total > 0 ? total - kilos * KCAL_PER_KG_FAT : 0;
  const recent = counted.slice(-7);
  const avg = recent.length ? recent.reduce((a, d) => a + d.deficit, 0) / recent.length : null;
  return {
    kilos,
    current: Math.round(current),
    total: Math.round(total),
    countedDays: counted.length,
    avgDeficit: avg == null ? null : Math.round(avg),
    daysToNext: avg && avg > 50 ? Math.ceil((KCAL_PER_KG_FAT - current) / avg) : null,
  };
}

export interface Insight {
  id: string;
  title: string;
  body: string;
  savesPerDay: number;
}

const normName = (n: string) => n.toLowerCase().replace(/\(.*?\)/g, '').replace(/,.*$/, '').trim();
const HABIT_RE = /\b(tea|chai|coffee|latte|cappuccino|cola|coke|pepsi|soda|juice|biscuit|cookie|namkeen|bhujia|chips|samosa|pakora|pastry|cake|mithai|sweet|chocolate|ice cream|kachori|mathri|rusk)\b/i;

/** "Cut X from N to M a day → saves K kcal/day → 1 kg in D days" from the last 7 days of logs. */
export function swapInsights(logs: FoodLog[], today: DayKey, bankRemaining: number): Insight[] {
  const from = addDaysKey(today, -7);
  const week = logs.filter((l) => l.date >= from && l.date < today);
  const days = new Set(week.map((l) => l.date)).size;
  if (days < 2) return [];
  const groups = new Map<string, { name: string; kcal: number; count: number; sweet: boolean }>();
  for (const l of week) {
    const k = normName(l.name);
    const g = groups.get(k) ?? { name: l.name.replace(/\s*\(.*?\)/g, ''), kcal: 0, count: 0, sweet: false };
    g.kcal += l.kcal;
    g.count += 1;
    g.sweet ||= l.sweet ?? isSweet(l.name);
    groups.set(k, g);
  }
  const out: Insight[] = [];
  for (const [k, g] of groups) {
    if (!(g.sweet || HABIT_RE.test(g.name))) continue;
    const perDay = g.count / days;
    const kcalPerDay = g.kcal / days;
    if (kcalPerDay < 60) continue;
    const each = g.kcal / g.count;
    let save: number;
    let title: string;
    if (perDay >= 2) {
      const to = Math.max(1, Math.floor(perDay / 2));
      save = Math.round((perDay - to) * each);
      title = `${perDay.toFixed(perDay % 1 ? 1 : 0)} × ${g.name} a day → cut to ${to}`;
    } else {
      save = Math.round(kcalPerDay);
      title = `Drop ${g.name}`;
    }
    const daysToKilo = Math.ceil(KCAL_PER_KG_FAT / save);
    out.push({
      id: `swap-${k}`,
      savesPerDay: save,
      title,
      body: `Saves about ${save} kcal a day. That alone is 1 kg of fat every ${daysToKilo} days, and it finishes your current kilo ${Math.max(1, Math.ceil(bankRemaining / save))} days sooner.${
        /tea|chai|coffee/i.test(g.name) ? ' Ask for it without sugar, or switch the extra cups to green tea or lemon water.' : ''
      }`,
    });
  }
  return out.sort((a, b) => b.savesPerDay - a.savesPerDay).slice(0, 3);
}
