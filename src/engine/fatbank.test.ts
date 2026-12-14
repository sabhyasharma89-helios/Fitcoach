import { describe, expect, it } from 'vitest';
import type { FoodLog } from '../db/db';
import { burstKcal, dayDeficit, fatBank, KCAL_PER_KG_FAT, swapInsights } from './fatbank';

const me = { sex: 'male' as const, kg: 100, heightCm: 183, age: 37 };
const day = (date: string, eaten: number, o = {}) => dayDeficit({ date, eatenKcal: eaten, foodItems: 3, steps: 6000, watchActiveKcal: null, workoutMin: 0, microKcal: 0, ...o }, me);

describe('fat bank', () => {
  it('burn = BMR × 1.2 + movement', () => {
    const d = day('2026-12-10', 2000);
    // Mifflin: 10*100 + 6.25*183 - 5*37 + 5 = 1963.75 → ×1.2 = 2356.5; steps 6000 × 0.05 = 300
    expect(d.burn).toBe(Math.round(2356.5 + 300));
    expect(d.deficit).toBe(d.burn - 2000);
  });

  it('uses watch active calories when present', () => {
    expect(day('2026-12-10', 2000, { watchActiveKcal: 450 }).movementSource).toBe('watch');
  });

  it('ignores days with almost nothing logged', () => {
    expect(day('2026-12-10', 300, { foodItems: 1 }).counted).toBe(false);
  });

  it('banks kilos of 7,700 kcal and lets surplus days take kcal back', () => {
    const days = Array.from({ length: 12 }, (_, i) => day(`2026-12-${String(i + 1).padStart(2, '0')}`, 1900));
    const b = fatBank(days);
    expect(b.total).toBe(days.reduce((a, d) => a + d.deficit, 0));
    expect(b.kilos).toBe(Math.floor(b.total / KCAL_PER_KG_FAT));
    expect(b.current).toBeLessThan(KCAL_PER_KG_FAT);
    const withBinge = fatBank([...days, day('2026-12-13', 5000)]);
    expect(withBinge.total).toBeLessThan(b.total);
  });

  it('5-minute burst kcal uses net METs', () => {
    expect(burstKcal(8, 100, 5)).toBe(58);
  });

  it('spots the many-cups-of-chai habit', () => {
    const logs: FoodLog[] = [];
    for (let d = 7; d <= 13; d++)
      for (let c = 0; c < 6; c++)
        logs.push({ date: `2026-12-${String(d).padStart(2, '0')}`, meal: 'snacks', foodId: 'x', name: 'Tea with milk and sugar (chai)', grams: 150, amount: '1 cup', kcal: 80, protein: 2, carbs: 10, fat: 3, fibre: 0, source: '', at: 0 });
    const ins = swapInsights(logs, '2026-12-14', 7700);
    expect(ins[0].title).toMatch(/6 × Tea with milk and sugar a day → cut to 3/);
    expect(ins[0].savesPerDay).toBe(240);
  });
});
