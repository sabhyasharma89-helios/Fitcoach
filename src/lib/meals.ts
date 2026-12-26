import type { Meal } from '../db/db';

/** Standard meal slots, in order through the day. Any number of extra slots can be added ("extra-1", "extra-2", …). */
export const MEAL_SLOTS: { id: Meal; label: string; from: number }[] = [
  { id: 'breakfast', label: 'Breakfast', from: 5 },
  { id: 'midmorning', label: 'Mid-morning', from: 10.5 },
  { id: 'lunch', label: 'Lunch', from: 12.5 },
  { id: 'snacks', label: 'Evening snack', from: 16 },
  { id: 'dinner', label: 'Dinner', from: 19.5 },
  { id: 'latenight', label: 'Late night', from: 22.5 },
];

/** Tea and coffee breaks: any number of cups through the day, kept apart from meals. */
export const TEA_BREAK: Meal = 'teabreak';

const ORDER = new Map<Meal, number>([...MEAL_SLOTS.map((m, i) => [m.id, i] as const), [TEA_BREAK, MEAL_SLOTS.length]]);

export function mealLabel(id: Meal): string {
  if (id === TEA_BREAK) return 'Tea and coffee';
  const std = MEAL_SLOTS.find((m) => m.id === id);
  if (std) return std.label;
  const n = /^extra-(\d+)$/.exec(id);
  if (n) return `Meal ${Number(n[1]) + MEAL_SLOTS.length}`;
  return id.charAt(0).toUpperCase() + id.slice(1);
}

export function sortMeals(ids: Meal[]): Meal[] {
  return [...new Set(ids)].sort((a, b) => (ORDER.get(a) ?? 100 + extraN(a)) - (ORDER.get(b) ?? 100 + extraN(b)));
}
const extraN = (id: string) => Number(/^extra-(\d+)$/.exec(id)?.[1] ?? 99);

/** Which slot a meal eaten at this IST hour belongs to. */
export function slotForHour(hour: number): Meal {
  let pick = MEAL_SLOTS[0].id;
  for (const m of MEAL_SLOTS) if (hour >= m.from) pick = m.id;
  if (hour < 5) pick = 'latenight';
  return pick;
}

/** IST clock time, e.g. "1:20 PM". */
export function clock(at: number): string {
  return new Date(at).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit', hour12: true, timeZone: 'Asia/Kolkata' }).replace(/\s?([ap])\.?m\.?/i, (_, x: string) => ` ${x.toUpperCase()}M`);
}

export function istHourNow(now = Date.now()): number {
  const d = new Date(now + 5.5 * 3600_000);
  return d.getUTCHours() + d.getUTCMinutes() / 60;
}

export function nextExtraId(existing: Meal[]): Meal {
  let n = 1;
  while (existing.includes(`extra-${n}`)) n++;
  return `extra-${n}`;
}
