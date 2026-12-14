import { useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '../db/db';
import { addDaysKey, formatDay, todayKey } from '../lib/date';
import { fmtInt } from '../lib/format';
import { ageFrom } from '../engine/nutrition';
import { BURSTS, burstKcal, dayDeficit, fatBank, KCAL_PER_KG_FAT, swapInsights, type DayDeficit } from '../engine/fatbank';
import { Button, Icon, ICONS, Sheet } from './ui';

/** Home-screen "1 kg at a time" fat bank, swap insights and 5-minute bursts. */
export function FatBankCard() {
  const today = todayKey();
  const [burstOpen, setBurstOpen] = useState(false);
  const [info, setInfo] = useState(false);
  const d = useLiveQuery(async () => {
    const s = (await db.settings.get('me'))!;
    const start = s.fatBankStart ?? today;
    const [food, steps, active, sessions, micro, weights] = await Promise.all([
      db.foodLogs.where('date').between(addDaysKey(start < addDaysKey(today, -7) ? start : addDaysKey(today, -7), 0), today, true, true).toArray(),
      db.steps.where('date').between(start, today, true, true).toArray(),
      db.activeEnergy.where('date').between(start, today, true, true).toArray(),
      db.sessions.where('date').between(start, today, true, true).toArray(),
      db.microWorkouts.where('date').between(start, today, true, true).toArray(),
      db.weights.orderBy('date').toArray(),
    ]);
    return { s, start, food, steps, active, sessions, micro, weights };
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
        foodItems: f.length,
        steps: d.steps.find((x) => x.date === date)?.count ?? null,
        watchActiveKcal: d.active.find((x) => x.date === date)?.kcal ?? null,
        workoutMin: d.sessions.filter((x) => x.date === date).reduce((a, x) => a + (x.durationMin ?? 0), 0),
        microKcal: d.micro.filter((x) => x.date === date).reduce((a, x) => a + x.kcal, 0),
      },
      { sex: s.sex, kg: kgOn(date), heightCm: s.heightCm, age: ageFrom(s.birthYear, date) },
    );
  };
  const past: DayDeficit[] = [];
  for (let k = d.start; k < today; k = addDaysKey(k, 1)) past.push(compute(k));
  const bank = fatBank(past);
  const todayD = compute(today);
  const todayEaten = d.food.filter((x) => x.date === today);
  const todaySoFar = Math.round(todayD.burn - todayEaten.reduce((a, x) => a + x.kcal, 0));
  const pct = (bank.current / KCAL_PER_KG_FAT) * 100;
  const projected = Math.max(0, Math.min(100, ((bank.current + Math.max(0, todaySoFar)) / KCAL_PER_KG_FAT) * 100));
  const remaining = KCAL_PER_KG_FAT - bank.current;
  const insights = swapInsights(d.food, today, remaining);
  const kg = kgOn(today);
  const microToday = d.micro.filter((x) => x.date === today);

  return (
    <section className="hero-glow rounded-[28px] p-5">
      <div className="flex items-start justify-between gap-3">
        <div>
          <div className="text-[11px] font-bold uppercase tracking-wider text-muted">
            Kilo #{bank.kilos + 1} of fat {bank.kilos > 0 && <span className="text-good">· {bank.kilos} done 🎉</span>}
          </div>
          <div className="num mt-1 text-[32px] font-extrabold leading-none">
            {fmtInt(bank.current)}
            <span className="text-base font-bold text-muted"> / {fmtInt(KCAL_PER_KG_FAT)} kcal</span>
          </div>
        </div>
        <button onClick={() => setInfo(true)} aria-label="How this works" className="min-h-9 min-w-9 rounded-full bg-black/25 text-sm font-bold text-muted">
          ?
        </button>
      </div>

      <div className="relative mt-4 h-4 overflow-hidden rounded-full bg-black/30">
        <div className="absolute inset-y-0 left-0 rounded-full bg-white/25" style={{ width: `${projected}%` }} />
        <div className="grad absolute inset-y-0 left-0 rounded-full" style={{ width: `${pct}%` }} />
        {[25, 50, 75].map((m) => (
          <div key={m} className="absolute inset-y-0 w-px bg-black/40" style={{ left: `${m}%` }} />
        ))}
      </div>
      <div className="mt-2 flex justify-between text-xs text-muted">
        <span>
          Today so far:{' '}
          <b className={todaySoFar >= 0 ? 'text-good' : 'text-bad'}>
            {todaySoFar >= 0 ? '+' : ''}
            {fmtInt(todaySoFar)} kcal
          </b>
          {!todayEaten.length && ' (log food to count)'}
        </span>
        <span>{bank.daysToNext ? `~${bank.daysToNext} days to go` : `${fmtInt(remaining)} to go`}</span>
      </div>

      <div className="mt-4 flex gap-2">
        <Button variant="primary" className="flex-1" onClick={() => setBurstOpen(true)}>
          <span className="flex items-center justify-center gap-2">
            <Icon d={ICONS.bolt} size={18} /> 5-min burn
          </span>
        </Button>
      </div>
      {microToday.length > 0 && (
        <p className="mt-2 text-xs text-muted">
          Bursts today: {microToday.map((m) => `${m.name.split(' ')[0]} ${m.minutes} min`).join(', ')} · +{fmtInt(microToday.reduce((a, m) => a + m.kcal, 0))} kcal
        </p>
      )}

      {insights.length > 0 && (
        <div className="mt-4 space-y-2">
          {insights.map((i) => (
            <div key={i.id} className="rounded-2xl bg-black/25 p-3">
              <div className="text-sm font-bold">{i.title}</div>
              <p className="mt-0.5 text-xs text-muted">{i.body}</p>
            </div>
          ))}
        </div>
      )}

      <Sheet open={burstOpen} onClose={() => setBurstOpen(false)} title="5-minute burn">
        <p className="mb-3 text-sm text-muted">No time to step out? Pick one, do it now, tap Done. Every burst goes into your kilo.</p>
        <ul className="space-y-2">
          {BURSTS.map((b) => {
            const k5 = burstKcal(b.met, kg, 5);
            return (
              <li key={b.id} className="flex items-center gap-3 rounded-2xl bg-surface-2 p-3">
                <div className="min-w-0 flex-1">
                  <div className="font-bold">{b.name}</div>
                  <div className="text-xs text-muted">{b.cue}</div>
                  <div className="mt-0.5 text-xs font-semibold text-accent-2">
                    ≈ {k5} kcal in 5 min · {((k5 / KCAL_PER_KG_FAT) * 100).toFixed(1)}% of a kilo
                  </div>
                </div>
                <div className="flex flex-col gap-1">
                  {[5, 10].map((m) => (
                    <button
                      key={m}
                      className="grad min-h-9 rounded-full px-3 text-xs font-bold text-white"
                      onClick={async () => {
                        await db.microWorkouts.add({ date: today, name: b.name, minutes: m, kcal: burstKcal(b.met, kg, m), at: Date.now() });
                        setBurstOpen(false);
                      }}
                    >
                      Done {m}′
                    </button>
                  ))}
                </div>
              </li>
            );
          })}
        </ul>
        <p className="mt-3 text-[11px] text-muted">kcal = (MET − 1) × your weight × time, METs from the Compendium of Physical Activities. If your watch logs active calories, FitOS uses the watch number instead.</p>
      </Sheet>

      <Sheet open={info} onClose={() => setInfo(false)} title="1 kg at a time">
        <div className="space-y-2 text-sm">
          <p>About 7,700 kcal of deficit ≈ 1 kg of body fat. FitOS banks your deficit day by day and fills one kilo at a time.</p>
          <p>
            <b>Burn</b> = your resting energy × 1.2 (desk day) + movement. Movement comes from your Galaxy Watch’s active calories when Samsung Health shares them, otherwise from steps,
            workouts and 5-minute bursts.
          </p>
          <p>
            <b>Deficit</b> = burn − what you logged. A day with less than 2 food items logged doesn’t count. A big-eating day takes kcal back out.
          </p>
          <p className="text-muted">
            It’s an estimate to keep you moving — real fat loss runs a bit slower than 7,700 kcal/kg as the body adapts. The scale and waist trend are the final judge. Counting since{' '}
            {formatDay(d.start, 'd MMM yyyy')} · {bank.countedDays} days counted.
          </p>
          <Button
            variant="ghost"
            onClick={async () => {
              if (confirm('Start the fat bank fresh from today?')) await db.settings.update('me', { fatBankStart: today });
              setInfo(false);
            }}
          >
            Restart from today
          </Button>
        </div>
      </Sheet>
    </section>
  );
}
