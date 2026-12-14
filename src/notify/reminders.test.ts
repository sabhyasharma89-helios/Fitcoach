import { describe, expect, it } from 'vitest';
import { DEFAULT_REMINDERS } from '../db/db';
import { planReminders } from './reminders';

describe('reminder planner', () => {
  const now = new Date('2026-12-14T13:00:00+05:30').getTime();
  const args = {
    now,
    today: '2026-12-14',
    r: DEFAULT_REMINDERS,
    mealsLoggedToday: new Set<string>(),
    weighedToday: false,
    workoutDoneToday: false,
    trainingDay: (d: string) => d !== '2026-12-15',
  };

  it('skips times already past and meals already logged', () => {
    const p = planReminders({ ...args, mealsLoggedToday: new Set(['lunch']), days: 1 });
    const titles = p.map((x) => x.title);
    expect(titles.some((t) => t.startsWith('Breakfast'))).toBe(false); // 10:00 has passed
    expect(titles.some((t) => t.startsWith('Lunch'))).toBe(false); // already logged
    expect(titles.some((t) => t.startsWith('Dinner'))).toBe(true);
    expect(titles.some((t) => t.startsWith('Workout'))).toBe(true);
  });

  it('plans three days, without workout reminders on rest days, with unique ids', () => {
    const p = planReminders(args);
    expect(new Set(p.map((x) => x.id)).size).toBe(p.length);
    const tue = p.filter((x) => x.at.toISOString().startsWith('2026-12-15'));
    expect(tue.some((x) => x.title.startsWith('Workout'))).toBe(false);
  });

  it('plans nothing when switched off', () => {
    expect(planReminders({ ...args, r: { ...DEFAULT_REMINDERS, enabled: false } })).toEqual([]);
  });
});
