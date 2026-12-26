import { useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useLiveQuery } from 'dexie-react-hooks';
import { db, DEFAULT_CUPS, type Capture, type FoodLog } from '../db/db';
import { engineContext, planFor } from '../db/repo';
import { backupDue } from '../db/backup';
import { ageFrom, calorieTarget, proteinTarget } from '../engine/nutrition';
import { stepTarget } from '../engine/steps';
import { coachTips } from '../engine/coach';
import { rapidLossWarning } from '../engine/weight';
import { sumNutrients } from '../food/foodMath';
import { cupHow, cupNutrients } from '../food/cups';
import { addCup } from '../capture/queue';
import { addDaysKey, formatDay, todayKey } from '../lib/date';
import { fmtInt } from '../lib/format';
import { clock, istHourNow, mealLabel, TEA_BREAK } from '../lib/meals';
import { toast } from '../lib/toast';
import { beginWorkout } from '../lib/workoutDraft';
import { useKilo } from '../lib/useKilo';
import { PlateRing } from '../components/PlateRing';
import { CaptureCard, Thumb } from '../components/CaptureCard';
import { EntrySheet, type EntryRef } from '../components/EntrySheet';
import { AddFood } from '../components/AddFood';
import { KiloBar, KiloInfo, kiloText } from '../components/Kilo';
import { Bar, Button, Card, Icon, ICONS, Sheet } from '../components/ui';

interface Entry {
  key: string;
  ref: EntryRef;
  cap: Capture | null;
  meal: string;
  at: number;
  logs: FoodLog[];
}

/** Photos stand alone; what was added by hand is one entry per meal; single cups of tea are one entry for the day. */
export function groupEntries(logs: FoodLog[], caps: Capture[]): Entry[] {
  const byId = new Map(caps.map((c) => [c.id!, c]));
  const m = new Map<string, Entry>();
  for (const l of logs) {
    const key = l.captureId ? `c${l.captureId}` : l.meal;
    const e = m.get(key);
    if (e) {
      e.logs.push(l);
      if (!l.captureId) e.at = Math.max(e.at, l.at);
    } else
      m.set(key, { key, ref: l.captureId ? { captureId: l.captureId } : { date: l.date, meal: l.meal }, cap: l.captureId ? (byId.get(l.captureId) ?? null) : null, meal: l.meal, at: l.at, logs: [l] });
  }
  return [...m.values()].sort((a, b) => b.at - a.at);
}

export default function Today() {
  const today = todayKey();
  const nav = useNavigate();
  const [date, setDate] = useState(today);
  const [openEntry, setOpenEntry] = useState<EntryRef | null>(null);
  const [adding, setAdding] = useState<{ date: string; meal: string; captureId?: number } | null>(null);
  const [info, setInfo] = useState(false);
  const [mountedAt] = useState(() => Date.now());
  const isToday = date === today;
  const ctx = useLiveQuery(() => engineContext(), []);
  const kilo = useKilo();
  const d = useLiveQuery(async () => {
    const [food, caps, open, water, steps, food14, weights, comp, sessions, external] = await Promise.all([
      db.foodLogs.where('date').equals(date).toArray(),
      db.captures.where('date').equals(date).toArray(),
      db.captures.where('status').anyOf('waiting', 'reading', 'confirm', 'failed').toArray(),
      db.water.get(date),
      db.steps.where('date').between(addDaysKey(today, -21), today, true, true).toArray(),
      db.foodLogs.where('date').between(addDaysKey(today, -14), today, true, false).toArray(),
      db.weights.orderBy('date').toArray(),
      db.bodyComp.orderBy('date').reverse().limit(60).toArray(),
      db.sessions.where('date').equals(date).toArray(),
      db.externalWorkouts.where('date').equals(date).toArray(),
    ]);
    return { food, caps, open, water: water?.ml ?? 0, steps, food14, weights, comp, sessions, external };
  }, [date, today]);
  const plan = useMemo(() => (ctx ? planFor(ctx, today) : null), [ctx, today]);
  if (!ctx || !d || !plan) return null;

  const s = ctx.settings;
  const target = calorieTarget({ sex: s.sex, weightKg: s.calorieBasisKg ?? s.startWeightKg, heightCm: s.heightCm, age: ageFrom(s.birthYear, date), activity: s.activity });
  const protT = proteinTarget(s.goalWeightKg);
  const tot = sumNutrients(d.food);
  const entries = groupEntries(d.food, d.caps);
  const stepsMap = new Map(d.steps.map((x) => [x.date, x.count]));
  const st = stepTarget(stepsMap, today);
  const steps = stepsMap.get(date) ?? 0;
  const cups = s.cups ?? DEFAULT_CUPS;
  const cupsOf = (k: 'chai' | 'coffee') => d.food.filter((l) => l.foodId === `cup-${k}`).reduce((a, l) => a + (parseFloat(l.amount) || 1), 0);

  // The newest photo that has just been saved stays on top for a moment, with Change and Undo.
  const justSaved = d.caps.filter((c) => c.status === 'saved' && (c.savedAt ?? 0) > Math.max(mountedAt - 60_000, Date.now() - 10 * 60_000)).sort((a, b) => b.savedAt! - a.savedAt!)[0];
  const cards = isToday ? [...d.open.sort((a, b) => b.createdAt - a.createdAt), ...(justSaved ? [justSaved] : [])] : [];

  const tip = isToday
    ? coachTips({
        today,
        hour: istHourNow(),
        kcalTarget: target,
        proteinTarget: protT,
        foodToday: d.food,
        foodLast14: d.food14,
        waterMl: d.water,
        waterTarget: s.waterTargetMl,
        steps,
        stepTarget: st.target,
        workoutPlanned: false, // the workout card already says it
        workoutDone: d.sessions.length > 0,
        plannedTitle: null,
        weights: d.weights,
        bodyComp: d.comp,
        heightCm: s.heightCm,
        sweetsDay: s.sweetsDay,
        sweetsCap: s.sweetsCap,
      })[0]
    : undefined;
  const fast = rapidLossWarning(d.weights.map((w) => ({ date: w.date, value: w.kg })), today).warn;

  const drink = async (k: 'chai' | 'coffee') => {
    const id = await addCup(db, k, Date.now());
    toast(`${k === 'chai' ? 'Chai' : 'Coffee'} added, ${fmtInt(cupNutrients(cups[k]).kcal)} kcal`, { label: 'Undo', run: () => db.foodLogs.delete(id) });
  };
  const water = async () => {
    await db.water.put({ date, ml: d.water + 250 });
    toast('Water added, 250 ml', { label: 'Undo', run: async () => db.water.put({ date, ml: Math.max(0, ((await db.water.get(date))?.ml ?? 250) - 250) }) });
  };

  return (
    <div className="space-y-4">
      <header className="flex items-center justify-between">
        <div className="flex items-center">
          <button aria-label="Previous day" className="press -ml-3 flex h-12 w-10 items-center justify-center text-muted" onClick={() => setDate(addDaysKey(date, -1))}>
            <Icon d={ICONS.back} size={20} />
          </button>
          <div>
            <h1 className="text-[28px] font-extrabold leading-none tracking-tight">{isToday ? 'Today' : formatDay(date, 'EEE d MMM')}</h1>
            <p className="mt-1 text-sm text-muted">{isToday ? formatDay(date, 'EEEE, d MMMM') : 'Tap › to come back'}</p>
          </div>
          {!isToday && (
            <button aria-label="Next day" className="press flex h-12 w-12 items-center justify-center" onClick={() => setDate(addDaysKey(date, 1))}>
              <Icon d={ICONS.next} size={20} />
            </button>
          )}
        </div>
        <Link to="/settings" aria-label="Settings" className="press card flex h-12 w-12 items-center justify-center rounded-full">
          <Icon d={ICONS.gear} />
        </Link>
      </header>

      {cards.map((c) => (
        <CaptureCard key={c.id} c={c} onOpen={(id) => setOpenEntry({ captureId: id })} />
      ))}

      <Card className="rise">
        <div className="flex items-center gap-[min(1.25rem,4vw)]">
          <PlateRing target={target} slices={[...entries].reverse().map((e) => ({ id: e.key, kcal: e.logs.reduce((a, l) => a + l.kcal, 0) }))} />
          <dl className="min-w-0 flex-1 space-y-4 whitespace-nowrap">
            <Meter label="Protein" value={`${fmtInt(tot.protein)} g`} of={`of ${protT} g`} v={tot.protein} max={protT} />
            <Meter label="Steps" value={fmtInt(steps)} of={`of ${fmtInt(st.target)}`} v={steps} max={st.target} color="bg-partial" />
          </dl>
        </div>
      </Card>

      {isToday && (
        <div className="grid grid-cols-3 gap-2.5">
          <Tile icon={ICONS.cup} label="Chai" n={cupsOf('chai')} onClick={() => drink('chai')} hint={cupHow(cups.chai)} />
          <Tile icon={ICONS.coffee} label="Coffee" n={cupsOf('coffee')} onClick={() => drink('coffee')} hint={cupHow(cups.coffee)} />
          <Tile icon={ICONS.drop} label="Water" n={Math.round(d.water / 250)} onClick={water} hint={`${fmtInt(d.water)} of ${fmtInt(s.waterTargetMl)} ml`} />
        </div>
      )}

      <section>
        <h2 className="mb-2 px-1 text-[17px] font-bold">{isToday ? 'Eaten today' : 'Eaten'}</h2>
        {entries.length ? (
          <ul className="card divide-y divide-line overflow-hidden">
            {entries.map((e) => (
              <li key={e.key}>
                <button className="flex w-full items-center gap-3 p-3 text-left active:bg-surface-2" onClick={() => setOpenEntry(e.ref)}>
                  {e.cap?.image ? <Thumb c={e.cap} size={60} /> : <EntryIcon meal={e.meal} />}
                  <span className="min-w-0 flex-1">
                    <span className="flex items-baseline gap-2">
                      <span className="font-bold">{mealLabel(e.meal)}</span>
                      <span className="text-sm text-muted">{clock(e.at)}</span>
                    </span>
                    <span className="line-clamp-2 text-sm leading-snug text-muted">{describe(e)}</span>
                    {e.cap?.unsure && <span className="mt-0.5 block text-sm font-semibold text-warn">Not sure about this one. Tap to check.</span>}
                  </span>
                  <span className="num shrink-0 text-right text-[17px] font-extrabold">{fmtInt(e.logs.reduce((a, l) => a + l.kcal, 0))}</span>
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <p className="rounded-3xl border-2 border-dashed border-line px-6 py-8 text-center text-muted">{isToday ? 'Nothing yet. Tap the green camera, take a photo and press Upload.' : 'Nothing was logged this day.'}</p>
        )}
      </section>

      {isToday && (
        <Card onClick={() => nav('/move')} className="cursor-pointer">
          <div className="flex items-center gap-3">
            <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-accent-wash text-accent">
              <Icon d={d.sessions.length ? ICONS.check : ICONS.run} />
            </span>
            <div className="min-w-0 flex-1">
              <div className="font-bold leading-snug">{d.sessions.length ? 'Workout done' : plan.kind === 'rest' ? 'Rest day' : plan.title}</div>
              <div className="text-sm text-muted">
                {d.sessions.length
                  ? `${d.sessions.reduce((a, x) => a + x.durationMin, 0)} minutes`
                  : plan.kind === 'rest'
                    ? 'An easy walk is enough'
                    : `${plan.location === 'gym' ? 'Gym' : plan.location === 'travel' ? 'Hotel room' : 'Home'}, about ${plan.estimatedMin} min`}
              </div>
            </div>
            {!d.sessions.length && plan.kind !== 'rest' && (
              <Button
                variant="primary"
                onClick={(e) => {
                  e.stopPropagation();
                  beginWorkout(plan);
                  nav('/workout');
                }}
              >
                Start
              </Button>
            )}
          </div>
        </Card>
      )}

      {d.external.map((w) => (
        <p key={w.id} className="px-1 text-sm text-muted">
          {w.sourceName === 'photo' ? 'From your photo' : 'From your watch'}: {w.type}, {w.durationMin} min{w.kcal ? `, ${fmtInt(w.kcal)} kcal` : ''}
        </p>
      ))}

      {isToday && kilo && (
        <button className="card press block w-full p-4 text-left" onClick={() => setInfo(true)}>
          <div className="mb-2 flex items-baseline justify-between">
            <span className="font-bold">Kilo {kilo.bank.kilos + 1}</span>
            <span className="num text-sm text-muted">{kilo.bank.kilos ? `${kilo.bank.kilos} done` : ''}</span>
          </div>
          <KiloBar k={kilo} />
          <p className="num mt-2 text-sm text-muted">{kiloText(kilo)}</p>
        </button>
      )}

      {fast && <p className="rounded-2xl bg-haldi/15 p-4 text-[15px]">You’ve lost more than 1% of your weight a week for two weeks. Eat closer to your target to protect muscle.</p>}
      {tip && (
        <div className={`rounded-3xl p-4 ${tip.tone === 'warn' ? 'bg-haldi/15' : 'bg-accent-wash'}`}>
          <p className="font-bold leading-snug">{tip.title}</p>
          <p className="mt-1 text-[15px] leading-relaxed text-ink/80">{tip.body}</p>
        </div>
      )}
      {isToday && backupDue(s.lastBackupAt) && d.food14.length > 0 && (
        <Link to="/settings/backup" className="block px-1 text-sm font-semibold text-accent">
          Your data is only on this phone. Save a backup ›
        </Link>
      )}

      <EntrySheet
        entry={openEntry}
        onClose={() => setOpenEntry(null)}
        onAdd={(e, meal, day) => {
          setOpenEntry(null);
          setAdding({ date: day || date, meal, captureId: 'captureId' in e ? e.captureId : undefined });
        }}
      />
      <Sheet open={!!adding} onClose={() => setAdding(null)} title={adding ? `Add to ${mealLabel(adding.meal)}` : ''}>
        {adding && <AddFood date={adding.date} meal={adding.meal} captureId={adding.captureId} onDone={() => setAdding(null)} />}
      </Sheet>
      {kilo && <KiloInfo k={kilo} open={info} onClose={() => setInfo(false)} />}
    </div>
  );
}

function describe(e: Entry): string {
  if (e.meal === TEA_BREAK) {
    const m = new Map<string, number>();
    for (const l of e.logs) m.set(l.name, (m.get(l.name) ?? 0) + (parseFloat(l.amount) || 1));
    return [...m].map(([n, c]) => `${c} ${n}`).join(', ');
  }
  return e.logs.map((l) => (/^\d+(\.\d+)?\s(?!g\b|ml\b|×|x\b)/.test(l.amount) && l.amount.length < 14 ? `${l.name}, ${l.amount}` : l.name)).join(' · ');
}

function EntryIcon({ meal }: { meal: string }) {
  return (
    <span className="flex h-15 w-15 shrink-0 items-center justify-center rounded-2xl bg-surface-2 text-muted">
      <Icon d={meal === TEA_BREAK ? ICONS.cup : ICONS.keyboard} />
    </span>
  );
}

function Meter({ label, value, of, v, max, color }: { label: string; value: string; of: string; v: number; max: number; color?: string }) {
  return (
    <div>
      <dt className="text-sm font-semibold text-muted">{label}</dt>
      <dd>
        <span className="num text-xl font-extrabold tracking-tight">{value}</span> <span className="num text-sm text-muted">{of}</span>
        <div className="mt-1.5">
          <Bar value={v} max={max} color={color} />
        </div>
      </dd>
    </div>
  );
}

function Tile({ icon, label, n, hint, onClick }: { icon: string; label: string; n: number; hint: string; onClick: () => void }) {
  return (
    <button aria-label={`Add ${label}. ${n} today. ${hint}`} onClick={onClick} className="card press relative flex min-h-24 flex-col items-center justify-center gap-1.5">
      <Icon d={icon} size={28} className="text-accent" />
      <span className="text-[15px] font-bold">{label}</span>
      {n > 0 && (
        <span key={n} className="pop num absolute right-2 top-2 flex h-7 min-w-7 items-center justify-center rounded-full bg-accent px-1.5 text-sm font-extrabold text-white">
          {+n.toFixed(1)}
        </span>
      )}
    </button>
  );
}
