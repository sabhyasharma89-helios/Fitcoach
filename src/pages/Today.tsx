import { useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useLiveQuery } from 'dexie-react-hooks';
import { LineChart, Line, ResponsiveContainer, YAxis } from 'recharts';
import { BODY_PARTS, BODY_PART_LABEL, type BodyPart } from '../data/catalog';
import { db } from '../db/db';
import { engineContext, planFor, previewFor, saveCheckIn } from '../db/repo';
import { backupDue } from '../db/backup';
import { defaultCheckIn } from '../engine/generate';
import { currentStreak } from '../engine/adherence';
import { calorieTarget, ageFrom, proteinTarget } from '../engine/nutrition';
import { stepTarget } from '../engine/steps';
import { movingAverage7, rapidLossWarning } from '../engine/weight';
import type { CheckIn, CheckInLocation, Feeling, PlannedSession, SessionRecord, SlotMinutes } from '../engine/types';
import { addDaysKey, formatDay, todayKey } from '../lib/date';
import { fmtInt, fmtKg } from '../lib/format';
import { Button, Card, Eyebrow, H1, H2, Icon, ICONS, Notice, Ring, Segmented } from '../components/ui';
import { resolveExercise } from '../data/exerciseDb';
import { FatBankCard } from '../components/FatBankCard';
import { bmi, bmiBand, coachTips } from '../engine/coach';
import { istHourNow } from '../lib/meals';
import { targetText } from '../components/ExerciseCard';
import { sumNutrients } from '../food/foodMath';

export default function Today() {
  const today = todayKey();
  const ctx = useLiveQuery(() => engineContext(), []);
  const [editing, setEditing] = useState(false);
  if (!ctx) return null;
  const checkIn = ctx.checkIns.get(today);
  const doneToday = ctx.sessions.filter((s) => s.date === today);

  if ((!checkIn && !doneToday.length) || editing) {
    return <CheckInForm initial={checkIn ?? defaultCheckIn(ctx.settings.schedule, today)} onDone={() => setEditing(false)} />;
  }
  return <Dashboard ctx={ctx} onEditCheckIn={() => setEditing(true)} doneToday={doneToday} />;
}

const LOCATIONS: { value: CheckInLocation; label: string }[] = [
  { value: 'gym', label: 'Gym' },
  { value: 'home', label: 'Home' },
  { value: 'travel', label: 'Travelling' },
  { value: 'rest', label: 'Rest day' },
];
const MINUTES: { value: SlotMinutes; label: string }[] = [
  { value: 20, label: '20' },
  { value: 30, label: '30' },
  { value: 45, label: '45' },
  { value: 60, label: '60+' },
];
const FEELINGS: { value: Feeling; label: string }[] = [
  { value: 'fresh', label: 'Fresh' },
  { value: 'normal', label: 'Normal' },
  { value: 'tired', label: 'Tired' },
  { value: 'sore', label: 'Sore' },
  { value: 'pain', label: 'Pain' },
];

export function CheckInForm({ initial, onDone }: { initial: CheckIn; onDone?: () => void }) {
  const [ci, setCi] = useState<CheckIn>({ ...initial, auto: false });
  const parts = ci.feeling === 'pain' ? ci.painParts : ci.soreParts;
  const toggle = (p: BodyPart) => {
    const key = ci.feeling === 'pain' ? 'painParts' : 'soreParts';
    const cur = ci[key];
    setCi({ ...ci, [key]: cur.includes(p) ? cur.filter((x) => x !== p) : [...cur, p] });
  };
  const invalid = ci.feeling === 'pain' && ci.painParts.length === 0;
  return (
    <div className="space-y-5">
      <div>
        <p className="text-sm text-muted">{formatDay(ci.date, 'EEEE d MMMM')}</p>
        <H1>Daily check-in</H1>
      </div>
      <section aria-labelledby="q-where" className="space-y-2">
        <h2 id="q-where" className="font-medium">
          Where are you training today?
        </h2>
        <Segmented name="Location" options={LOCATIONS} value={ci.location} onChange={(v) => setCi({ ...ci, location: v })} cols={2} />
      </section>
      {ci.location !== 'rest' && (
        <>
          <section className="space-y-2">
            <h2 className="font-medium">Time available (minutes)</h2>
            <Segmented name="Time available" options={MINUTES} value={ci.minutes} onChange={(v) => setCi({ ...ci, minutes: v })} />
          </section>
          <section className="space-y-2">
            <h2 className="font-medium">How do you feel?</h2>
            <Segmented name="Feeling" options={FEELINGS} value={ci.feeling} onChange={(v) => setCi({ ...ci, feeling: v })} cols={5} />
          </section>
          {(ci.feeling === 'sore' || ci.feeling === 'pain') && (
            <section className="space-y-2">
              <h2 className="font-medium">{ci.feeling === 'pain' ? 'Where is the pain?' : 'Where are you sore? (optional)'}</h2>
              <div className="flex flex-wrap gap-2">
                {BODY_PARTS.map((p) => (
                  <button
                    key={p}
                    aria-pressed={parts.includes(p)}
                    onClick={() => toggle(p)}
                    className={`min-h-11 rounded-full px-4 text-sm font-semibold ${parts.includes(p) ? 'grad text-white' : 'bg-surface-2'}`}
                  >
                    {BODY_PART_LABEL[p]}
                  </button>
                ))}
              </div>
              {ci.feeling === 'pain' && (
                <p className="text-xs text-muted">Exercises that load this area are removed and replaced with safe alternatives.</p>
              )}
            </section>
          )}
        </>
      )}
      <Button
        variant="primary"
        big
        className="w-full"
        disabled={invalid}
        onClick={async () => {
          await saveCheckIn(ci);
          onDone?.();
        }}
      >
        {ci.location === 'rest' ? 'Log rest day' : 'Build today’s session'}
      </Button>
    </div>
  );
}

function Dashboard({
  ctx,
  onEditCheckIn,
  doneToday,
}: {
  ctx: Awaited<ReturnType<typeof engineContext>>;
  onEditCheckIn: () => void;
  doneToday: SessionRecord[];
}) {
  const today = todayKey();
  const nav = useNavigate();
  const plan = useMemo(() => planFor(ctx, today), [ctx, today]);
  const [kg, setKg] = useState('');
  const data = useLiveQuery(async () => {
    const [weights, steps, food, food14, missedNoReason, external, active, water, comp] = await Promise.all([
      db.weights.orderBy('date').toArray(),
      db.steps.where('date').between(addDaysKey(today, -21), today, true, true).toArray(),
      db.foodLogs.where('date').equals(today).toArray(),
      db.foodLogs.where('date').between(addDaysKey(today, -14), today, true, false).toArray(),
      db.missed.filter((m) => !m.reason).count(),
      db.externalWorkouts.where('date').equals(today).toArray(),
      db.activeEnergy.get(today),
      db.water.get(today),
      db.bodyComp.orderBy('date').reverse().limit(60).toArray(),
    ]);
    return { weights, steps, food, food14, missedNoReason, external, active, water: water?.ml ?? 0, comp };
  }, [today]);
  if (!data) return null;
  const s = ctx.settings;
  const pts = data.weights.map((w) => ({ date: w.date, value: w.kg }));
  const ma = movingAverage7(pts).slice(-30);
  const latest = data.weights[data.weights.length - 1];
  const kcalTarget = calorieTarget({ sex: s.sex, weightKg: s.calorieBasisKg ?? s.startWeightKg, heightCm: s.heightCm, age: ageFrom(s.birthYear, today), activity: s.activity });
  const protein = proteinTarget(s.goalWeightKg);
  const eaten = sumNutrients(data.food);
  const stepsMap = new Map(data.steps.map((x) => [x.date, x.count]));
  const st = stepTarget(stepsMap, today);
  const todaySteps = stepsMap.get(today) ?? 0;
  const sessionsByDate = new Map<string, SessionRecord[]>();
  for (const r of ctx.sessions) sessionsByDate.set(r.date, [...(sessionsByDate.get(r.date) ?? []), r]);
  const streak = currentStreak({ today, schedule: s.schedule, sessions: sessionsByDate, checkIns: ctx.checkIns });
  const warn = rapidLossWarning(pts, today);
  const next = nextSession(ctx, today);
  const hour = istHourNow();
  const tips = coachTips({
    today,
    hour,
    kcalTarget,
    proteinTarget: protein,
    foodToday: data.food,
    foodLast14: data.food14,
    waterMl: data.water,
    waterTarget: s.waterTargetMl,
    steps: todaySteps,
    stepTarget: st.target,
    workoutPlanned: plan.kind !== 'rest',
    workoutDone: doneToday.length > 0,
    plannedTitle: plan.kind !== 'rest' ? plan.title : null,
    weights: data.weights,
    bodyComp: data.comp,
    heightCm: s.heightCm,
    sweetsDay: s.sweetsDay,
    sweetsCap: s.sweetsCap,
  });
  const weighedToday = latest?.date === today;
  const b = latest ? bmi(latest.kg, s.heightCm) : null;
  const greet = hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening';

  return (
    <div className="space-y-4">
      <div className="flex items-end justify-between">
        <div>
          <p className="text-sm font-medium text-muted">{formatDay(today, 'EEEE, d MMMM')}</p>
          <H1>
            {greet}, <span className="grad-text">Sabhya</span>
          </H1>
        </div>
        {streak > 0 && (
          <div className="flex items-center gap-1 rounded-full bg-surface px-3 py-1.5 text-sm font-bold">
            <Icon d={ICONS.flame} size={16} className="text-accent-2" />
            {streak}
          </div>
        )}
      </div>

      {backupDue(s.lastBackupAt) && (
        <Notice>
          It’s been a while since your last backup. <Link className="font-semibold text-accent underline" to="/more">Back up now</Link> — your data lives only on this
          device.
        </Notice>
      )}
      {warn.warn && (
        <Notice tone="warn">
          You’ve lost more than 1 % of body weight per week for 2 weeks running. Faster isn’t better — eat a little more (aim for your calorie target) to
          protect muscle.
        </Notice>
      )}

      <FatBankCard />

      <SessionCard plan={plan} done={doneToday} onStart={() => nav('/workout')} onEdit={onEditCheckIn} />

      <div className="grid grid-cols-3 gap-2">
        <QuickAction icon={ICONS.camera} label="Snap meal" to="/log?add=1" />
        <QuickAction icon={ICONS.mic} label="Say meal" to="/log?add=1" />
        <QuickAction icon={ICONS.drop} label="+250 ml" onClick={() => db.water.put({ date: today, ml: data.water + 250 })} sub={`${fmtInt(data.water)} ml`} />
      </div>

      {!weighedToday && (
        <Card>
          <div className="flex items-center gap-3">
            <span className="grad flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-white">
              <Icon d={ICONS.scale} size={20} />
            </span>
            <div className="min-w-0 flex-1">
              <div className="font-bold">Today’s weight</div>
              <div className="text-xs text-muted">{latest ? `Last ${fmtKg(latest.kg)} kg on ${formatDay(latest.date, 'd MMM')}` : 'Morning, before food'}</div>
            </div>
            <input
              aria-label="Weight in kg"
              className="num min-h-11 w-20 rounded-2xl bg-surface-2 px-2 text-center font-bold"
              type="number"
              inputMode="decimal"
              step={0.1}
              placeholder="kg"
              value={kg}
              onChange={(e) => setKg(e.target.value)}
            />
            <Button
              variant="primary"
              disabled={!(Number(kg) >= 30 && Number(kg) <= 300)}
              onClick={async () => {
                await db.weights.put({ date: today, kg: Math.round(Number(kg) * 10) / 10, source: 'manual', at: Date.now() });
                setKg('');
              }}
            >
              Save
            </Button>
          </div>
        </Card>
      )}

      {tips.length > 0 && (
        <section>
          <div className="mb-2 flex items-center gap-2">
            <Icon d={ICONS.sparkle} size={18} className="text-accent" />
            <h2 className="text-[17px] font-bold">Coach</h2>
          </div>
          <div className="no-scrollbar -mx-4 flex snap-x gap-3 overflow-x-auto px-4 pb-1">
            {tips.slice(0, 6).map((t) => (
              <div
                key={t.id}
                className={`w-[78%] shrink-0 snap-start rounded-3xl p-4 ${t.tone === 'warn' ? 'bg-warn/12' : t.tone === 'good' ? 'bg-good/12' : 'bg-surface'}`}
              >
                <div className={`text-[11px] font-bold uppercase tracking-wider ${t.tone === 'warn' ? 'text-warn' : t.tone === 'good' ? 'text-good' : 'text-partial'}`}>
                  {t.tone === 'warn' ? 'Heads up' : t.tone === 'good' ? 'Nice' : 'Tip'}
                </div>
                <div className="mt-1 font-bold leading-snug">{t.title}</div>
                <p className="mt-1 text-sm text-muted">{t.body}</p>
                {t.action && (
                  <Link to={t.action.to} className="mt-2 inline-block text-sm font-bold text-accent">
                    {t.action.label} →
                  </Link>
                )}
              </div>
            ))}
          </div>
        </section>
      )}

      <Card>
        <div className="grid grid-cols-3 items-center gap-2 text-center">
          <div className="flex flex-col items-center gap-1">
            <Ring value={todaySteps} max={st.target} size={88} label={fmtInt(todaySteps)} sub={`/${fmtInt(st.target)}`} />
            <span className="text-xs font-semibold text-muted">Steps</span>
          </div>
          <div className="flex flex-col items-center gap-1">
            <Ring value={eaten.kcal} max={kcalTarget} size={88} label={fmtInt(Math.max(0, kcalTarget - eaten.kcal))} sub="kcal left" color={eaten.kcal > kcalTarget ? 'var(--color-bad)' : undefined} />
            <span className="text-xs font-semibold text-muted">Calories</span>
          </div>
          <div className="flex flex-col items-center gap-1">
            <Ring value={eaten.protein} max={protein} size={88} label={`${fmtInt(eaten.protein)}g`} sub={`/${protein} g`} color="var(--color-good)" />
            <span className="text-xs font-semibold text-muted">Protein</span>
          </div>
        </div>
        {data.active && <p className="mt-2 text-center text-xs text-muted">{fmtInt(data.active.kcal)} active kcal from your watch</p>}
      </Card>

      {data.external.length > 0 && (
        <Card>
          <H2>From your watch</H2>
          {data.external.map((w) => (
            <p key={w.id} className="text-sm">
              {w.type} · {w.durationMin} min{w.kcal ? ` · ${fmtInt(w.kcal)} kcal` : ''}
            </p>
          ))}
        </Card>
      )}

      <div className="grid grid-cols-2 gap-3">
        <Link to="/progress">
          <Card className="h-full">
            <Eyebrow>Weight trend</Eyebrow>
            <div className="num text-2xl font-extrabold">{ma.length ? `${fmtKg(ma[ma.length - 1].value)}` : '—'}<span className="text-sm text-muted"> kg</span></div>
            <div className="text-xs text-muted">{b ? `BMI ${b.toFixed(1)} · ${bmiBand(b)}` : 'No weigh-ins yet'}</div>
            {ma.length > 1 && (
              <div className="mt-2 h-12" aria-hidden>
                <ResponsiveContainer width="100%" height="100%">
                  <LineChart data={ma}>
                    <YAxis domain={['dataMin - 0.5', 'dataMax + 0.5']} hide />
                    <Line type="monotone" dataKey="value" stroke="var(--color-accent)" strokeWidth={2.5} dot={false} isAnimationActive={false} />
                  </LineChart>
                </ResponsiveContainer>
              </div>
            )}
          </Card>
        </Link>
        <Card>
          <Eyebrow>Next session</Eyebrow>
          <div className="mt-1 font-bold leading-snug">{next ? next.title : '—'}</div>
          <div className="text-xs text-muted">{next ? formatDay(next.date, 'EEEE') : ''}</div>
          {data.missedNoReason > 0 && (
            <Link className="mt-3 block text-xs font-semibold text-accent" to="/progress#missed">
              {data.missedNoReason} missed day{data.missedNoReason > 1 ? 's' : ''} — add a reason
            </Link>
          )}
        </Card>
      </div>
    </div>
  );
}

function QuickAction({ icon, label, to, onClick, sub }: { icon: string; label: string; to?: string; onClick?: () => void; sub?: string }) {
  const inner = (
    <div className="flex min-h-24 flex-col items-center justify-center gap-1.5 rounded-3xl bg-surface p-2 active:scale-[0.98]">
      <span className="grad flex h-10 w-10 items-center justify-center rounded-full text-white">
        <Icon d={icon} size={20} />
      </span>
      <span className="text-xs font-bold">{label}</span>
      {sub && <span className="num -mt-1 text-[10px] text-muted">{sub}</span>}
    </div>
  );
  return to ? (
    <Link to={to}>{inner}</Link>
  ) : (
    <button className="w-full" onClick={onClick}>
      {inner}
    </button>
  );
}

function nextSession(ctx: Awaited<ReturnType<typeof engineContext>>, today: string): PlannedSession | null {
  const dates = Array.from({ length: 7 }, (_, i) => addDaysKey(today, i + 1));
  const prev = previewFor(ctx, dates);
  for (const d of dates) {
    const p = prev.get(d);
    if (p && p.kind !== 'rest') return p;
  }
  return null;
}

function SessionCard({ plan, done, onStart, onEdit }: { plan: PlannedSession; done: SessionRecord[]; onStart: () => void; onEdit: () => void }) {
  if (done.length) {
    const last = done[done.length - 1];
    return (
      <Card className="hero-glow">
        <div className="flex items-center gap-2 text-[11px] font-bold uppercase tracking-wider text-good">
          <Icon d={ICONS.check} size={14} /> {last.status === 'completed' ? 'Workout done' : 'Partly done'}
        </div>
        <h2 className="mt-1 text-2xl font-extrabold">{last.plan.title}</h2>
        <p className="text-sm text-muted">
          {done.reduce((a, x) => a + x.durationMin, 0)} min · {done.length > 1 ? `${done.length} sessions · ` : ''}
          {done.reduce((n, x) => n + x.exercises.reduce((m, e) => m + e.sets.filter((s) => s.done).length, 0), 0)} sets logged
        </p>
        <div className="mt-3 flex gap-2">
          <Button variant="primary" onClick={onStart}>
            Another round
          </Button>
          <Button onClick={onEdit}>Change plan</Button>
        </div>
      </Card>
    );
  }
  if (plan.kind === 'rest') {
    return (
      <Card className="hero-glow">
        <Eyebrow>Rest day</Eyebrow>
        <h2 className="mt-1 text-2xl font-extrabold">Recover & walk</h2>
        <p className="mt-1 text-sm text-muted">{plan.notes[0]}</p>
        <Button className="mt-3" onClick={onEdit}>
          Train anyway
        </Button>
      </Card>
    );
  }
  const img = plan.main[0] ? resolveExercise(plan.main[0].key).imageUrls[0] : null;
  return (
    <section className="relative overflow-hidden rounded-[28px] bg-surface">
      {img && <img src={img} alt="" className="absolute inset-0 h-full w-full object-cover opacity-35" />}
      <div className="absolute inset-0 bg-gradient-to-t from-black via-black/75 to-black/20" />
      <div className="relative p-5 pt-16 text-white">
        <div className="flex flex-wrap gap-2 text-[11px] font-bold uppercase tracking-wider">
          <span className="grad rounded-full px-2.5 py-1">Today</span>
          <span className="rounded-full bg-white/15 px-2.5 py-1">{plan.location === 'travel' ? 'Hotel room' : plan.location === 'gym' ? 'Gym' : 'Home'}</span>
          <span className="rounded-full bg-white/15 px-2.5 py-1">~{plan.estimatedMin} min</span>
          {plan.deload && <span className="rounded-full bg-white/15 px-2.5 py-1">Deload</span>}
        </div>
        <h2 className="mt-2 text-[26px] font-extrabold leading-tight">{plan.title}</h2>
        <p className="mt-1 text-sm text-white/70">
          {plan.main.length} exercises · {plan.main.slice(0, 3).map((e) => e.name).join(', ')}
          {plan.main.length > 3 ? '…' : ''}
        </p>
        <div className="mt-4 flex gap-2">
          <Button variant="primary" big className="flex-1" onClick={onStart}>
            <span className="flex items-center justify-center gap-2">
              <Icon d={ICONS.play} size={18} /> Start workout
            </span>
          </Button>
          <button onClick={onEdit} className="min-h-14 rounded-full bg-white/15 px-4 text-sm font-semibold">
            Change
          </button>
        </div>
      </div>
      <details className="relative border-t border-white/10 px-5 py-3 text-white">
        <summary className="cursor-pointer text-sm font-semibold text-white/80">See all exercises</summary>
        <ul className="mt-2 space-y-1.5 text-sm">
          {plan.main.map((e) => (
            <li key={e.key} className="flex justify-between gap-2">
              <span>
                {e.group && plan.format !== 'straight' ? `${e.group === 'circuit' ? '•' : e.group} ` : ''}
                {e.name}
              </span>
              <span className="num shrink-0 text-white/60">{targetText(e)}</span>
            </li>
          ))}
        </ul>
        {plan.notes.length > 0 && (
          <ul className="mt-2 space-y-1 text-xs text-white/60">
            {plan.notes.map((n) => (
              <li key={n}>• {n}</li>
            ))}
          </ul>
        )}
      </details>
    </section>
  );
}
