import { useMemo, useState, type ReactNode } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { Bar as Column, BarChart, ComposedChart, Line, ReferenceLine, ResponsiveContainer, Scatter, Tooltip, XAxis, YAxis } from 'recharts';
import { db } from '../db/db';
import { engineContext } from '../db/repo';
import { adherence28, currentStreak, weeklyVolume } from '../engine/adherence';
import { stepTarget } from '../engine/steps';
import { ageFrom, calorieTarget } from '../engine/nutrition';
import { movingAverage7, projectGoalDate, rapidLossWarning, trendAt, WAIST_RISK_CM_INDIAN_MALE, weeklyRate } from '../engine/weight';
import { bmi } from '../engine/coach';
import type { SessionRecord } from '../engine/types';
import { addDaysKey, formatDay, rangeKeys, todayKey } from '../lib/date';
import { fmtInt, fmtKg, round1 } from '../lib/format';
import { toast } from '../lib/toast';
import { useKilo } from '../lib/useKilo';
import { KiloBar, KiloInfo, kiloText } from '../components/Kilo';
import { Bar, Button, Card, H1, Icon, ICONS, inputCls, Notice, Sheet } from '../components/ui';

const axis = { stroke: 'none', fill: 'var(--color-muted)', fontSize: 12 };
const tip = { contentStyle: { background: 'var(--color-ink)', border: 0, borderRadius: 12, color: '#fff', fontSize: 14 }, itemStyle: { color: '#fff' }, labelStyle: { color: '#fff', fontWeight: 700 }, cursor: { fill: 'var(--color-surface-2)' } };
const day = (d: string) => formatDay(d, 'd MMM');

type Edit = 'weight' | 'body' | 'waist' | 'steps' | null;

export default function Progress() {
  const today = todayKey();
  const kilo = useKilo();
  const ctx = useLiveQuery(() => engineContext(), []);
  const d = useLiveQuery(
    async () => ({
      weights: await db.weights.orderBy('date').toArray(),
      waists: await db.waists.orderBy('date').toArray(),
      comp: await db.bodyComp.orderBy('date').toArray(),
      steps: await db.steps.where('date').between(addDaysKey(today, -44), today, true, true).toArray(),
      food: await db.foodLogs.where('date').between(addDaysKey(today, -13), today, true, true).toArray(),
      external: await db.externalWorkouts.toArray(),
    }),
    [today],
  );
  const [range, setRange] = useState<30 | 90 | 365>(90);
  const [edit, setEdit] = useState<Edit>(null);
  const [info, setInfo] = useState(false);
  const byDate = useMemo(() => {
    const m = new Map<string, SessionRecord[]>();
    for (const s of ctx?.sessions ?? []) m.set(s.date, [...(m.get(s.date) ?? []), s]);
    return m;
  }, [ctx]);
  if (!ctx || !d) return null;
  const s = ctx.settings;

  const pts = d.weights.map((w) => ({ date: w.date, value: w.kg }));
  const ma = movingAverage7(pts);
  const from = addDaysKey(today, -range);
  const chart = d.weights.filter((w) => w.date >= from).map((w) => ({ date: w.date, raw: w.kg, trend: round1(ma.find((m) => m.date === w.date)?.value ?? w.kg) }));
  const lastKg = d.weights[d.weights.length - 1]?.kg ?? null;
  const rate = weeklyRate(pts, today);
  const trendNow = trendAt(pts, today) ?? d.weights[d.weights.length - 1]?.kg ?? null;
  const goal = projectGoalDate(pts, today, s.goalWeightKg);
  const b = trendNow != null ? bmi(trendNow, s.heightCm) : null;

  const target = calorieTarget({ sex: s.sex, weightKg: s.calorieBasisKg ?? s.startWeightKg, heightCm: s.heightCm, age: ageFrom(s.birthYear, today), activity: s.activity });
  const foodDays = rangeKeys(addDaysKey(today, -13), today).map((date) => ({ date, kcal: Math.round(d.food.filter((l) => l.date === date).reduce((a, l) => a + l.kcal, 0)) }));
  const logged = foodDays.filter((x) => x.kcal > 0 && x.date !== today);
  const avg = logged.length ? logged.reduce((a, x) => a + x.kcal, 0) / logged.length : null;

  const comp = d.comp.filter((c) => c.bodyFatPct != null);
  const lastComp = comp[comp.length - 1];
  const waist = d.waists.map((w) => ({ date: w.date, cm: w.cm }));
  const stepsMap = new Map(d.steps.map((x) => [x.date, x.count]));
  const tgt = stepTarget(stepsMap, today);
  const stepDays = rangeKeys(addDaysKey(today, -29), today).map((date) => ({ date, steps: stepsMap.get(date) ?? 0 }));
  const args = { today, schedule: s.schedule, sessions: byDate, checkIns: ctx.checkIns, externalDates: new Set(d.external.map((w) => w.date)) };
  const streak = currentStreak(args);
  const adh = adherence28({ ...args, from: s.programStart });
  const vol = Object.entries(weeklyVolume(ctx.sessions, today)).filter(([, n]) => n > 0);

  return (
    <div className="space-y-4">
      <H1>Progress</H1>

      {kilo && (
        <button className="card press block w-full p-4 text-left" onClick={() => setInfo(true)}>
          <div className="mb-3 flex items-end justify-between">
            <div>
              <div className="text-sm font-semibold text-muted">Kilo {kilo.bank.kilos + 1}</div>
              <div className="num text-[30px] font-extrabold leading-none tracking-tight">{fmtInt(kilo.pct)}%</div>
            </div>
            {kilo.bank.kilos > 0 && <span className="rounded-full bg-haldi/20 px-3 py-1 text-sm font-bold text-warn">{kilo.bank.kilos} done</span>}
          </div>
          <KiloBar k={kilo} />
          <p className="num mt-2 text-sm text-muted">{kiloText(kilo)}</p>
        </button>
      )}
      {kilo?.insights.slice(0, 2).map((i) => (
        <div key={i.id} className="rounded-3xl bg-accent-wash p-4">
          <p className="font-bold">{i.title}</p>
          <p className="mt-1 text-[15px] leading-relaxed">{i.body}</p>
        </div>
      ))}

      <Card>
        <Top label="Weight" value={lastKg != null ? fmtKg(lastKg) : '—'} unit="kg" onAdd={() => setEdit('weight')} />
        <p className="num mt-1 text-sm text-muted">
          {[rate != null && (Math.abs(rate) < 0.05 ? 'Steady' : `${rate > 0 ? 'Up' : 'Down'} ${fmtKg(Math.abs(rate))} kg a week`), goal && `${fmtKg(s.goalWeightKg)} kg around ${formatDay(goal, 'MMMM yyyy')}`, b != null && `BMI ${b.toFixed(1)}`].filter(Boolean).join(' · ') ||
            'Take a photo of the scale each morning.'}
        </p>
        {rapidLossWarning(pts, today).warn && (
          <div className="mt-3">
            <Notice tone="warn">Losing more than 1% of your weight a week, two weeks running. Eat a little more to protect muscle.</Notice>
          </div>
        )}
        {chart.length > 1 && (
          <>
            <Chart h={210} label="Weight: dots are weigh-ins, the line is the 7-day average">
              <ComposedChart data={chart} margin={{ top: 12, right: 4, left: -10, bottom: 0 }}>
                <XAxis dataKey="date" tickFormatter={day} tick={axis} axisLine={false} tickLine={false} minTickGap={40} />
                <YAxis domain={[(m: number) => Math.floor(m - 1), (m: number) => Math.ceil(m + 1)]} tick={axis} axisLine={false} tickLine={false} width={48} allowDecimals={false} />
                <Tooltip {...tip} cursor={false} labelFormatter={(l) => formatDay(String(l))} formatter={(v, n) => [`${Number(v).toFixed(1)} kg`, n === 'raw' ? 'Weigh-in' : '7-day average']} />
                <Scatter dataKey="raw" fill="var(--color-line)" stroke="var(--color-muted)" strokeWidth={1} isAnimationActive={false} />
                <Line dataKey="trend" stroke="var(--color-accent)" strokeWidth={3} strokeLinecap="round" dot={false} isAnimationActive={false} />
              </ComposedChart>
            </Chart>
            <div className="mt-2 grid grid-cols-3 gap-2">
              {([30, 90, 365] as const).map((r) => (
                <button key={r} aria-pressed={range === r} onClick={() => setRange(r)} className={`press min-h-12 rounded-2xl text-sm font-semibold ${range === r ? 'bg-accent-wash text-accent' : 'text-muted'}`}>
                  {r === 365 ? '1 year' : `${r} days`}
                </button>
              ))}
            </div>
          </>
        )}
      </Card>

      <Card>
        <Top label="Food, last two weeks" value={avg != null ? fmtInt(avg) : '—'} unit="kcal a day" />
        <p className="num mt-1 text-sm text-muted">Target {fmtInt(target)} kcal. Days with nothing logged are left out.</p>
        {logged.length > 0 && (
          <Chart h={150} label={`Calories per day, target ${target}`}>
            <BarChart data={foodDays} margin={{ top: 12, right: 4, left: -10, bottom: 0 }}>
              <XAxis dataKey="date" tickFormatter={(x) => formatDay(x, 'd')} tick={axis} axisLine={false} tickLine={false} interval={1} />
              <YAxis tick={axis} axisLine={false} tickLine={false} width={48} tickFormatter={(v) => fmtInt(Number(v))} />
              <Tooltip {...tip} labelFormatter={(l) => formatDay(String(l))} formatter={(v) => [`${fmtInt(Number(v))} kcal`, 'Eaten']} />
              <Column dataKey="kcal" fill="var(--color-accent)" radius={[5, 5, 0, 0]} isAnimationActive={false} />
              <ReferenceLine y={target} stroke="var(--color-ink)" strokeDasharray="3 5" />
            </BarChart>
          </Chart>
        )}
      </Card>

      <Card>
        <Top label="Body fat" value={lastComp ? lastComp.bodyFatPct!.toFixed(1) : '—'} unit="%" onAdd={() => setEdit('body')} />
        <p className="num mt-1 text-sm text-muted">
          {lastComp
            ? [day(lastComp.date), lastComp.skeletalMuscleKg != null && `${fmtKg(lastComp.skeletalMuscleKg)} kg muscle`, lastComp.bmrKcal != null && `resting burn ${fmtInt(lastComp.bmrKcal)} kcal`, lastComp.restingHr != null && `resting pulse ${fmtInt(lastComp.restingHr)}`].filter(Boolean).join(' · ')
            : 'Comes from your watch’s body scan, or a photo of its screen.'}
        </p>
        {comp.length > 2 && (
          <Chart h={120} label="Body fat percentage">
            <ComposedChart data={comp.slice(-40)} margin={{ top: 12, right: 4, left: -10, bottom: 0 }}>
              <XAxis dataKey="date" tickFormatter={day} tick={axis} axisLine={false} tickLine={false} minTickGap={40} />
              <YAxis domain={[(m: number) => Math.floor(m - 1), (m: number) => Math.ceil(m + 1)]} tick={axis} axisLine={false} tickLine={false} width={48} />
              <Tooltip {...tip} cursor={false} labelFormatter={(l) => formatDay(String(l))} formatter={(v) => [`${Number(v).toFixed(1)}%`, 'Body fat']} />
              <Line dataKey="bodyFatPct" stroke="var(--color-accent)" strokeWidth={3} dot={false} isAnimationActive={false} />
            </ComposedChart>
          </Chart>
        )}
      </Card>

      <Card>
        <Top label="Waist" value={waist.length ? fmtKg(waist[waist.length - 1].cm) : '—'} unit="cm" onAdd={() => setEdit('waist')} />
        <p className="num mt-1 text-sm text-muted">
          {waist.length > 1
            ? `${waist[waist.length - 1].cm <= waist[0].cm ? 'Down' : 'Up'} ${fmtKg(Math.abs(waist[waist.length - 1].cm - waist[0].cm))} cm since ${day(waist[0].date)}. Aim for under 90 cm.`
            : 'Measure once a week at the belly button. Aim for under 90 cm.'}
        </p>
        {waist.length > 1 && (
          <Chart h={140} label="Waist, with the 90 cm line">
            <ComposedChart data={waist} margin={{ top: 12, right: 4, left: -10, bottom: 0 }}>
              <XAxis dataKey="date" tickFormatter={day} tick={axis} axisLine={false} tickLine={false} minTickGap={40} />
              <YAxis domain={[(m: number) => Math.min(m, WAIST_RISK_CM_INDIAN_MALE) - 2, 'dataMax + 2']} tick={axis} axisLine={false} tickLine={false} width={48} tickFormatter={(v) => fmtInt(Number(v))} />
              <Tooltip {...tip} cursor={false} labelFormatter={(l) => formatDay(String(l))} formatter={(v) => [`${Number(v).toFixed(1)} cm`, 'Waist']} />
              <ReferenceLine y={WAIST_RISK_CM_INDIAN_MALE} stroke="var(--color-ink)" strokeDasharray="3 5" />
              <Line dataKey="cm" stroke="var(--color-accent)" strokeWidth={3} dot={{ r: 4, fill: 'var(--color-accent)' }} isAnimationActive={false} />
            </ComposedChart>
          </Chart>
        )}
      </Card>

      <Card>
        <Top label="Steps today" value={fmtInt(stepsMap.get(today) ?? 0)} unit={`of ${fmtInt(tgt.target)}`} onAdd={() => setEdit('steps')} />
        {d.steps.length > 1 && (
          <Chart h={130} label={`Steps per day, target ${tgt.target}`}>
            <BarChart data={stepDays} margin={{ top: 12, right: 4, left: -10, bottom: 0 }}>
              <XAxis dataKey="date" tickFormatter={day} tick={axis} axisLine={false} tickLine={false} minTickGap={40} />
              <YAxis tick={axis} axisLine={false} tickLine={false} width={48} tickFormatter={(v) => (v ? `${Math.round(Number(v) / 1000)}k` : '0')} />
              <Tooltip {...tip} labelFormatter={(l) => formatDay(String(l))} formatter={(v) => [fmtInt(Number(v)), 'Steps']} />
              <Column dataKey="steps" fill="var(--color-partial)" radius={[4, 4, 0, 0]} isAnimationActive={false} />
              <ReferenceLine y={tgt.target} stroke="var(--color-ink)" strokeDasharray="3 5" />
            </BarChart>
          </Chart>
        )}
      </Card>

      <Card>
        <Top label="Workouts, last 4 weeks" value={adh.pct != null ? `${adh.pct}` : '—'} unit="% done" />
        <p className="num mt-1 text-sm text-muted">
          {adh.scheduled ? `${adh.done} of ${adh.scheduled} planned days${streak > 0 ? ` · ${streak} in a row` : ''}` : 'Shows up after your first planned day.'}
        </p>
        {vol.length > 0 && (
          <ul className="mt-3 space-y-2 text-sm">
            {vol.map(([g, n]) => (
              <li key={g} className="flex items-center gap-3">
                <span className="w-20 text-muted">{g}</span>
                <span className="flex-1">
                  <Bar value={n} max={15} />
                </span>
                <span className="num w-14 text-right">{n} sets</span>
              </li>
            ))}
          </ul>
        )}
      </Card>

      <NumberSheet edit={edit} onClose={() => setEdit(null)} />
      {kilo && <KiloInfo k={kilo} open={info} onClose={() => setInfo(false)} />}
    </div>
  );
}

function Top({ label, value, unit, onAdd }: { label: string; value: string; unit: string; onAdd?: () => void }) {
  return (
    <div className="flex items-center justify-between gap-3">
      <div>
        <div className="text-sm font-semibold text-muted">{label}</div>
        <div className="num text-[30px] font-extrabold leading-tight tracking-tight">
          {value} <span className="text-base font-bold text-muted">{unit}</span>
        </div>
      </div>
      {onAdd && (
        <button aria-label={`Add or fix ${label.toLowerCase()}`} onClick={onAdd} className="press flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-surface-2">
          <Icon d={ICONS.plus} />
        </button>
      )}
    </div>
  );
}

function Chart({ h, label, children }: { h: number; label: string; children: ReactNode }) {
  return (
    <div className="mt-2" style={{ height: h }} role="img" aria-label={label}>
      <ResponsiveContainer width="100%" height="100%">
        {children as never}
      </ResponsiveContainer>
    </div>
  );
}

const EDIT = {
  weight: { title: 'Weight', unit: 'kg', min: 30, max: 300, step: 0.1, tip: 'Or just take a photo of the scale.' },
  waist: { title: 'Waist', unit: 'cm', min: 40, max: 250, step: 0.1, tip: 'At the belly button, relaxed, after breathing out.' },
  steps: { title: 'Steps', unit: 'steps', min: 0, max: 100000, step: 1, tip: 'Steps come from Samsung Health by themselves once it is connected in Settings.' },
  body: { title: 'Body fat', unit: '%', min: 3, max: 70, step: 0.1, tip: 'Or take a photo of the watch or Samsung Health screen.' },
} as const;

/** Typing a number in, and fixing or removing an old one. */
function NumberSheet({ edit, onClose }: { edit: Edit; onClose: () => void }) {
  const today = todayKey();
  const [date, setDate] = useState(today);
  const [v, setV] = useState('');
  const rows = useLiveQuery(async () => {
    if (edit === 'weight') return (await db.weights.orderBy('date').reverse().limit(20).toArray()).map((r) => ({ date: r.date, text: `${fmtKg(r.kg)} kg`, row: r as object }));
    if (edit === 'waist') return (await db.waists.orderBy('date').reverse().limit(20).toArray()).map((r) => ({ date: r.date, text: `${fmtKg(r.cm)} cm`, row: r as object }));
    if (edit === 'steps') return (await db.steps.orderBy('date').reverse().limit(20).toArray()).map((r) => ({ date: r.date, text: fmtInt(r.count), row: r as object }));
    if (edit === 'body') return (await db.bodyComp.orderBy('date').reverse().limit(20).toArray()).map((r) => ({ date: r.date, text: [r.bodyFatPct != null && `${r.bodyFatPct.toFixed(1)}%`, r.skeletalMuscleKg != null && `${fmtKg(r.skeletalMuscleKg)} kg muscle`].filter(Boolean).join(', ') || '—', row: r as object }));
    return [];
  }, [edit]);
  const e = edit ? EDIT[edit] : null;
  const n = Number(v);
  const table = edit ? db.table({ weight: 'weights', waist: 'waists', steps: 'steps', body: 'bodyComp' }[edit]) : null;
  const ok = !!e && v !== '' && n >= e.min && n <= e.max;
  const close = () => {
    setV('');
    setDate(today);
    onClose();
  };
  return (
    <Sheet open={!!edit} onClose={close} title={e?.title ?? ''}>
      {e && (
        <div className="space-y-4">
          <form
            className="space-y-3"
            onSubmit={async (ev) => {
              ev.preventDefault();
              if (!ok) return;
              if (edit === 'weight') await db.weights.put({ date, kg: round1(n), source: 'manual', at: Date.now() });
              if (edit === 'waist') await db.waists.put({ date, cm: round1(n) });
              if (edit === 'steps') await db.steps.put({ date, count: Math.round(n), source: 'manual' });
              if (edit === 'body') await db.bodyComp.put({ ...(await db.bodyComp.get(date)), date, bodyFatPct: round1(n), source: 'manual' });
              toast(`${e.title} saved`);
              close();
            }}
          >
            <div className="grid grid-cols-[1fr_9.5rem] gap-2">
              <input autoFocus aria-label={`${e.title} in ${e.unit}`} className={`${inputCls} num text-2xl font-extrabold`} style={{ fontSize: 22 }} type="number" inputMode="decimal" step={e.step} placeholder={e.unit} value={v} onChange={(x) => setV(x.target.value)} />
              <input aria-label="Day" className={`${inputCls} px-3`} type="date" max={today} value={date} onChange={(x) => x.target.value && setDate(x.target.value)} />
            </div>
            <p className="text-sm text-muted">{e.tip}</p>
            <Button type="submit" variant="primary" big className="w-full" disabled={!ok}>
              Save
            </Button>
          </form>
          {!!rows?.length && (
            <ul className="divide-y divide-line">
              {rows.map((r) => (
                <li key={r.date} className="flex items-center justify-between">
                  <span className="text-muted">{formatDay(r.date)}</span>
                  <span className="num flex items-center font-semibold">
                    {r.text}
                    <button
                      aria-label={`Remove ${r.date}`}
                      className="press flex h-12 w-12 items-center justify-center text-muted"
                      onClick={async () => {
                        await table!.delete(r.date);
                        toast('Removed', { label: 'Undo', run: () => table!.put(r.row) });
                      }}
                    >
                      <Icon d={ICONS.close} size={18} />
                    </button>
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </Sheet>
  );
}

