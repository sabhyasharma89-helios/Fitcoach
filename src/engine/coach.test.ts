import { describe, expect, it } from 'vitest';
import type { FoodLog } from '../db/db';
import { bmi, bmiBand, coachTips, type CoachInput } from './coach';

const food = (date: string, name: string, kcal: number, protein = 0, sweet?: boolean): FoodLog => ({
  date, meal: 'lunch', foodId: 'x', name, grams: 100, amount: '1', kcal, protein, carbs: 0, fat: 0, fibre: 0, source: 't', at: 0, sweet,
});

const base = (o: Partial<CoachInput> = {}): CoachInput => ({
  today: '2026-12-14', // Monday
  hour: 15,
  kcalTarget: 2000,
  proteinTarget: 136,
  foodToday: [],
  foodLast14: [],
  waterMl: 2000,
  waterTarget: 3000,
  steps: 3000,
  stepTarget: 6000,
  workoutPlanned: true,
  workoutDone: false,
  plannedTitle: 'Push',
  weights: [],
  bodyComp: [],
  heightCm: 183,
  ...o,
});

describe('coach', () => {
  it('flags sweets on a non-Sunday', () => {
    const t = coachTips(base({ foodToday: [food('2026-12-14', 'Chocolate pastry', 350)] }));
    expect(t[0].id).toBe('sweets-off-day');
  });

  it('allows sweets on Sunday up to the cap', () => {
    const sun = '2026-12-13';
    const two = [food(sun, 'Rasgulla', 150, 0, true), food(sun, 'Cake', 300)];
    expect(coachTips(base({ today: sun, foodToday: two })).some((x) => x.id.startsWith('sweets'))).toBe(false);
    const three = [...two, food(sun, 'Ice cream', 200)];
    expect(coachTips(base({ today: sun, foodToday: three })).some((x) => x.id === 'sweets-over-cap')).toBe(true);
  });

  it('warns about low protein in the afternoon and over-eating', () => {
    const t = coachTips(base({ foodToday: [food('2026-12-14', 'Rice', 2300, 20)] }));
    expect(t.map((x) => x.id)).toEqual(expect.arrayContaining(['kcal-over', 'protein-low']));
  });

  it('nudges logging, steps and a pending workout in the evening', () => {
    const t = coachTips(base({ hour: 19 }));
    expect(t.map((x) => x.id)).toEqual(expect.arrayContaining(['log-food', 'steps-low', 'workout-pending']));
  });

  it('BMI uses Asian cut-offs', () => {
    expect(bmi(100, 183)).toBeCloseTo(29.9, 1);
    expect(bmiBand(24)).toBe('Overweight');
    expect(bmiBand(22)).toBe('Normal');
  });
});
