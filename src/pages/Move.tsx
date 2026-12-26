import { useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useLiveQuery } from 'dexie-react-hooks';
import { engineContext, planFor, previewFor } from '../db/repo';
import { defaultCheckIn } from '../engine/generate';
import { addDaysKey, formatDay, todayKey } from '../lib/date';
import { resolveExercise } from '../data/exerciseDb';
import { beginWorkout } from '../lib/workoutDraft';
import { targetText } from '../components/ExerciseCard';
import { CheckInForm } from '../components/CheckIn';
import { Bursts } from '../components/Kilo';
import { useKilo } from '../lib/useKilo';
import { Button, Card, Icon, ICONS, PageHead, Sheet } from '../components/ui';

export default function Move() {
  const today = todayKey();
  const nav = useNavigate();
  const ctx = useLiveQuery(() => engineContext(), []);
  const kilo = useKilo();
  const [editing, setEditing] = useState(false);
  const plan = useMemo(() => (ctx ? planFor(ctx, today) : null), [ctx, today]);
  const week = useMemo(() => (ctx ? previewFor(ctx, Array.from({ length: 6 }, (_, i) => addDaysKey(today, i + 1))) : null), [ctx, today]);
  if (!ctx || !plan || !week) return null;
  const done = ctx.sessions.filter((s) => s.date === today);

  return (
    <div className="space-y-4">
      <PageHead title="Workout" />
      <Card>
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2 className="text-xl font-extrabold leading-tight tracking-tight">{done.length ? `${done[done.length - 1].plan.title}, done` : plan.kind === 'rest' ? 'Rest day' : plan.title}</h2>
            <p className="mt-1 text-[15px] text-muted">
              {plan.kind === 'rest'
                ? 'An easy walk is enough today.'
                : `${plan.location === 'gym' ? 'Gym' : plan.location === 'travel' ? 'Hotel room, no equipment' : 'Home, only a mat'} · about ${plan.estimatedMin} min${plan.deload ? ' · lighter week' : ''}`}
            </p>
          </div>
          <Button className="shrink-0" onClick={() => setEditing(true)}>
            Change
          </Button>
        </div>
        {plan.kind !== 'rest' && (
          <>
            <ul className="mt-3 divide-y divide-line">
              {plan.main.map((e) => (
                <li key={e.key}>
                  <Link to={`/exercise/${e.key}`} className="flex items-center gap-3 py-2">
                    <img src={resolveExercise(e.key).imageUrls[0]} alt="" className="h-14 w-16 rounded-xl bg-white object-contain" />
                    <span className="min-w-0 flex-1">
                      <span className="block font-semibold leading-snug">{e.name}</span>
                      <span className="num block text-sm text-muted">{targetText(e)}</span>
                    </span>
                    
                  </Link>
                </li>
              ))}
            </ul>
            {plan.notes.map((n) => (
              <p key={n} className="mt-1 text-sm text-muted">
                {n}
              </p>
            ))}
            <Button variant="primary" big className="mt-4 w-full" onClick={() => {
                beginWorkout(plan);
                nav('/workout');
              }}>
              {done.length ? 'Do another round' : 'Start'}
            </Button>
          </>
        )}
        {plan.kind === 'rest' && (
          <Button className="mt-4 w-full" onClick={() => setEditing(true)}>
            Train anyway
          </Button>
        )}
      </Card>

      {kilo && <Bursts kg={kilo.kg} />}

      <Card>
        <h2 className="mb-1 text-[17px] font-bold">Next days</h2>
        <ul className="divide-y divide-line">
          {[...week].map(([d, p]) => (
            <li key={d} className="flex gap-3 py-2.5 text-[15px]">
              <span className="w-16 shrink-0 text-muted">{formatDay(d, 'EEE d')}</span>
              <span className={p.kind === 'rest' ? 'text-muted' : 'font-semibold'}>{p.kind === 'rest' ? 'Rest, easy walk' : p.title}</span>
            </li>
          ))}
        </ul>
        <p className="mt-2 text-sm text-muted">Miss a day and nothing piles up. You just do the next one.</p>
      </Card>

      <div className="grid grid-cols-2 gap-2">
        <Button onClick={() => nav('/plan')}>
          <span className="flex items-center justify-center gap-2">
            <Icon d={ICONS.calendar} size={18} /> Calendar
          </span>
        </Button>
        <Button onClick={() => nav('/library')}>All exercises</Button>
      </div>

      <Sheet open={editing} onClose={() => setEditing(false)} title="Change today’s workout">
        <CheckInForm initial={ctx.checkIns.get(today) ?? defaultCheckIn(ctx.settings.schedule, today)} onDone={() => setEditing(false)} />
      </Sheet>
    </div>
  );
}
