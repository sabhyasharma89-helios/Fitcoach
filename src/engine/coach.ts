import type { BodyComp, FoodLog, WeightEntry } from '../db/db';
import { isSweet } from '../food/parse';
import { addDaysKey, weekdayIndex, type DayKey } from '../lib/date';
import { weeklyRate } from './weight';

export interface Tip {
  id: string;
  tone: 'good' | 'warn' | 'info';
  title: string;
  body: string;
  action?: { label: string; to: string };
  priority: number; // lower = more important
}

export interface CoachInput {
  today: DayKey;
  hour: number; // IST, fractional
  kcalTarget: number;
  proteinTarget: number;
  foodToday: FoodLog[];
  foodLast14: FoodLog[];
  waterMl: number;
  waterTarget: number;
  steps: number;
  stepTarget: number;
  workoutPlanned: boolean;
  workoutDone: boolean;
  plannedTitle: string | null;
  weights: WeightEntry[];
  bodyComp: BodyComp[];
  heightCm: number;
  sweetsDay?: number;
  sweetsCap?: number;
}

const DAY = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
const sweetLog = (l: FoodLog) => l.sweet ?? isSweet(l.name);
const r = Math.round;

/** Rule-based daily coaching from what's logged. Every number shown comes from the user's own data. */
export function coachTips(c: CoachInput): Tip[] {
  const tips: Tip[] = [];
  const sDay = c.sweetsDay ?? 6;
  const cap = c.sweetsCap ?? 2;
  const kcal = c.foodToday.reduce((a, l) => a + l.kcal, 0);
  const protein = c.foodToday.reduce((a, l) => a + l.protein, 0);
  const isSweetDay = weekdayIndex(c.today) === sDay;
  const sweetsToday = c.foodToday.filter(sweetLog);

  // 1. Sweets rule
  if (sweetsToday.length && !isSweetDay) {
    tips.push({
      id: 'sweets-off-day',
      tone: 'warn',
      priority: 0,
      title: `Sweets are for ${DAY[sDay]}`,
      body: `You've logged ${sweetsToday.map((s) => s.name).slice(0, 3).join(', ')} today (${r(sweetsToday.reduce((a, l) => a + l.kcal, 0))} kcal). Hold the rest for ${DAY[sDay]} — keep the house and desk sweet-free so it's easy.`,
    });
  } else if (isSweetDay && sweetsToday.length > cap) {
    tips.push({
      id: 'sweets-over-cap',
      tone: 'warn',
      priority: 1,
      title: `${sweetsToday.length} sweet servings today`,
      body: `Your ${DAY[sDay]} cap is ${cap}. Stop here — a long walk after this helps your body handle the sugar.`,
    });
  } else if (!sweetsToday.length && !isSweetDay) {
    let clean = 0;
    for (let i = 1; i <= 13; i++) {
      const d = addDaysKey(c.today, -i);
      if (weekdayIndex(d) === sDay) continue;
      if (c.foodLast14.some((l) => l.date === d && sweetLog(l))) break;
      if (!c.foodLast14.some((l) => l.date === d)) break; // unlogged day — don't claim it
      clean++;
    }
    if (clean >= 2) tips.push({ id: 'sweets-streak', tone: 'good', priority: 8, title: `${clean + 1} sweet-free days`, body: `Including today. ${DAY[sDay]} is your treat day — keep going.` });
  }

  // 2. Logging nudge
  if (!c.foodToday.length && c.hour >= 11) {
    tips.push({ id: 'log-food', tone: 'info', priority: 2, title: 'Nothing logged yet today', body: 'Snap a photo or say what you ate — it takes 10 seconds.', action: { label: 'Log a meal', to: '/log?add=1' } });
  }

  // 3. Calories
  if (kcal > c.kcalTarget) {
    const over = r(kcal - c.kcalTarget);
    tips.push({
      id: 'kcal-over',
      tone: 'warn',
      priority: 1,
      title: `${over} kcal over today`,
      body: `Keep anything else light (salad, chaas, dal without rice). A 30-minute brisk walk burns roughly 150–200 kcal at your weight — it helps, but it can't fully cancel a big day.`,
    });
  } else if (c.hour >= 20 && c.kcalTarget - kcal > 700 && c.foodToday.length) {
    tips.push({ id: 'kcal-under', tone: 'info', priority: 4, title: `${r(c.kcalTarget - kcal)} kcal still left`, body: 'Don’t skip dinner — very low days lead to binges. Have a proper plate with dal or paneer.' });
  }

  // 4. Protein
  const protPct = protein / c.proteinTarget;
  if (c.hour >= 14 && protPct < 0.4) {
    tips.push({
      id: 'protein-low',
      tone: 'warn',
      priority: 2,
      title: `Protein ${r(protein)} of ${c.proteinTarget} g`,
      body: 'Behind for the day. Easy vegetarian fixes: 100 g paneer ≈ 18 g, 50 g dry soya chunks ≈ 25 g, a bowl (200 g) of curd ≈ 6 g, 100 g moong sprouts ≈ 7 g. Protein also cuts evening sugar cravings.',
    });
  } else if (protPct >= 0.9) {
    tips.push({ id: 'protein-good', tone: 'good', priority: 9, title: 'Protein target nearly hit', body: `${r(protein)} g so far — this protects muscle while you lose fat.` });
  }

  // 5. Steps
  if (c.hour >= 17 && c.steps < c.stepTarget * 0.6) {
    const short = r(c.stepTarget - c.steps);
    tips.push({ id: 'steps-low', tone: 'info', priority: 3, title: `${short.toLocaleString('en-IN')} steps to go`, body: `A 20-minute brisk walk after dinner is about 2,000 steps${short > 2500 ? '; do two of them, or take calls on your feet' : ''}.` });
  } else if (c.steps >= c.stepTarget) {
    tips.push({ id: 'steps-done', tone: 'good', priority: 9, title: 'Step target done', body: `${c.steps.toLocaleString('en-IN')} steps today.` });
  }

  // 6. Workout
  if (c.workoutPlanned && !c.workoutDone && c.hour >= 18) {
    tips.push({ id: 'workout-pending', tone: 'warn', priority: 2, title: `${c.plannedTitle ?? 'Today’s workout'} isn’t done`, body: 'Even 20 minutes counts — change the check-in to 20 min and FitOS will shorten it.', action: { label: 'Start now', to: '/workout' } });
  }

  // 7. Weigh-in
  const todayW = c.weights.find((w) => w.date === c.today);
  if (!todayW && c.hour < 12) tips.push({ id: 'weigh', tone: 'info', priority: 3, title: 'Morning weigh-in', body: 'After the toilet, before food or water. One number a day keeps the trend honest.' });

  // 8. Weight trend
  const pts = c.weights.map((w) => ({ date: w.date, value: w.kg }));
  const rate = weeklyRate(pts, c.today);
  if (rate != null) {
    if (rate <= -0.2 && rate >= -1.0) tips.push({ id: 'trend-good', tone: 'good', priority: 6, title: `Down ${Math.abs(rate).toFixed(1)} kg this week`, body: 'That’s a healthy, sustainable pace. Keep the routine exactly as it is.' });
    else if (rate > 0.2) tips.push({ id: 'trend-up', tone: 'warn', priority: 3, title: `Trend up ${rate.toFixed(1)} kg this week`, body: 'Check the last 7 days: sweets, cold drinks and late-night eating are the usual culprits. Log everything for 3 days straight.' });
  }

  // 9. Water
  if (c.hour >= 16 && c.waterMl < c.waterTarget * 0.5) tips.push({ id: 'water', tone: 'info', priority: 5, title: `Water ${r(c.waterMl)} of ${c.waterTarget} ml`, body: 'Thirst often feels like a sweet craving. Have two glasses now.' });

  // 10. Body composition from the watch
  const bc = [...c.bodyComp].filter((b) => b.bodyFatPct != null).sort((a, b) => (a.date < b.date ? -1 : 1));
  if (bc.length >= 2) {
    const last = bc[bc.length - 1];
    const prev = bc.find((b) => b.date >= addDaysKey(last.date, -30)) ?? bc[0];
    if (prev !== last) {
      const d = last.bodyFatPct! - prev.bodyFatPct!;
      if (Math.abs(d) >= 0.5) tips.push({ id: 'bodyfat', tone: d < 0 ? 'good' : 'info', priority: 7, title: `Body fat ${d < 0 ? 'down' : 'up'} ${Math.abs(d).toFixed(1)} points`, body: `Watch readings: ${prev.bodyFatPct!.toFixed(1)}% → ${last.bodyFatPct!.toFixed(1)}%. Single readings jump around — trust the monthly direction.` });
    }
  }

  // 11. Daily mobility (squat & sitting cross-legged)
  tips.push({ id: 'mobility', tone: 'info', priority: 10, title: 'Daily 5-minute mobility', body: 'Hold a deep squat holding a door frame 3 × 30 s, then sit cross-legged against a wall for 2–3 minutes. Do it every day — this is what brings floor-sitting back.' });

  return tips.sort((a, b) => a.priority - b.priority);
}

export function bmi(kg: number, heightCm: number): number {
  return kg / (heightCm / 100) ** 2;
}

/** WHO Asian cut-offs (used for Indian adults). */
export function bmiBand(v: number): string {
  if (v < 18.5) return 'Underweight';
  if (v < 23) return 'Normal';
  if (v < 25) return 'Overweight';
  return 'Obese range';
}
