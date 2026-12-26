import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useLiveQuery } from 'dexie-react-hooks';
import { engineContext, planFor, saveWorkout } from '../db/repo';
import { swapPlanned } from '../engine/generate';
import type { LoggedExercise, LoggedSet, PlannedExercise } from '../engine/types';
import { todayKey } from '../lib/date';
import { fmtClock } from '../lib/format';
import { initialSets, loadDraft, newDraft, storeDraft, type Draft } from '../lib/workoutDraft';
import { resolveExercise } from '../data/exerciseDb';
import { ExerciseAnimation, ExerciseCard, targetText } from '../components/ExerciseCard';
import { Button, Card, H1, Icon, ICONS, Sheet } from '../components/ui';
import { burstKcal } from '../engine/fatbank';
import type { Location } from '../data/catalog';

export default function Workout() {
  const today = todayKey();
  const ctx = useLiveQuery(() => engineContext(), []);
  const [draft, setDraft] = useState<Draft | null>(() => loadDraft(today));
  const [summary, setSummary] = useState<{ status: string | null; changes: string[]; minutes?: number } | null>(null);
  const nav = useNavigate();

  useEffect(() => {
    storeDraft(draft, today);
  }, [draft, today]);

  const plan = useMemo(() => (ctx ? planFor(ctx, today) : null), [ctx, today]);
  if (!ctx || !plan) return null;

  if (summary) {
    return (
      <div className="space-y-4">
        <H1>{summary.status === 'completed' ? 'Session complete' : summary.status === 'partial' ? 'Session saved (partial)' : 'Nothing logged'}</H1>
        {summary.status && summary.minutes != null && (
          <section className="card p-5">
            <div className="text-sm font-semibold text-muted">Burned, about</div>
            <div className="num text-4xl font-extrabold">
              {burstKcal(5, ctx.settings.calorieBasisKg ?? ctx.settings.startWeightKg, summary.minutes)} kcal
            </div>
            <p className="mt-1 text-sm text-muted">
              {summary.minutes} min of training at your weight. It’s in your kilo bar already, unless your watch tracked it, and then the watch’s number counts.
            </p>
          </section>
        )}
        {summary.changes.length > 0 && (
          <Card>
            <h2 className="mb-2 font-semibold">Next time</h2>
            <ul className="list-disc space-y-1 pl-5 text-sm">
              {summary.changes.map((c) => (
                <li key={c}>{c}</li>
              ))}
            </ul>
          </Card>
        )}
        <Button variant="primary" big className="w-full" onClick={() => nav('/', { replace: true })}>
          Back to Today
        </Button>
      </div>
    );
  }

  if (plan.kind === 'rest') {
    return (
      <div className="space-y-4">
        <H1>Rest day</H1>
        <p className="text-muted">Nothing to log today. Tap Change on the Workout page if you want to train.</p>
        <Link to="/" className="text-accent">
          Back
        </Link>
      </div>
    );
  }

  if (!draft) {
    return (
      <div className="space-y-4">
        <H1>{plan.title}</H1>
        <p className="text-sm text-muted">~{plan.estimatedMin} min · {plan.main.length} exercises</p>
        <Button
          variant="primary"
          big
          className="w-full"
          onClick={() => setDraft(newDraft(plan))}
        >
          Start
        </Button>
        <Link to="/" className="block text-center text-accent">
          Back
        </Link>
      </div>
    );
  }

  return <Logger draft={draft} setDraft={setDraft} exerciseState={ctx.exerciseState} onFinish={setSummary} />;
}

function Logger({
  draft,
  setDraft,
  exerciseState,
  onFinish,
}: {
  draft: Draft;
  setDraft: (d: Draft | null) => void;
  exerciseState: Parameters<typeof swapPlanned>[2];
  onFinish: (s: { status: string | null; changes: string[]; minutes?: number }) => void;
}) {
  const [rest, setRest] = useState<{ endsAt: number; total: number } | null>(null);
  const [now, setNow] = useState(Date.now());
  const [open, setOpen] = useState<string | null>(draft.plan.main[0]?.key ?? null);
  const [skipFor, setSkipFor] = useState<string | null>(null);
  const [cardFor, setCardFor] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const firedRef = useRef(false);
  const plan = draft.plan;
  const location: Location = plan.location === 'gym' ? 'gym' : 'home';

  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(t);
  }, []);

  const remaining = rest ? Math.ceil((rest.endsAt - now) / 1000) : 0;
  useEffect(() => {
    if (rest && remaining <= 0 && !firedRef.current) {
      firedRef.current = true;
      restDone();
      setRest(null);
    }
  }, [rest, remaining]);

  const update = useCallback(
    (key: string, fn: (l: LoggedExercise) => LoggedExercise) => setDraft({ ...draft, logged: draft.logged.map((l) => (l.key === key ? fn(l) : l)) }),
    [draft, setDraft],
  );

  const tick = (p: PlannedExercise, i: number) => {
    const l = draft.logged.find((x) => x.key === p.key)!;
    const s = l.sets[i];
    const done = !s.done;
    const filled: LoggedSet = { ...s, done, reps: s.reps ?? (done ? (p.unit === 'minutes' ? p.reps[1] : p.reps[0]) : s.reps) };
    update(p.key, (x) => ({ ...x, sets: x.sets.map((y, j) => (j === i ? filled : y)) }));
    if (done && p.restSec > 0) {
      const lastOfGroup = !p.group || plan.main.filter((m) => m.group === p.group).slice(-1)[0]?.key === p.key;
      if (lastOfGroup || plan.format === 'straight') {
        firedRef.current = false;
        setRest({ endsAt: Date.now() + p.restSec * 1000, total: p.restSec });
      }
    }
  };

  const swap = (idx: number, newKey: string) => {
    const old = plan.main[idx];
    const np = swapPlanned(old, newKey, exerciseState);
    const main = plan.main.map((m, i) => (i === idx ? np : m));
    setDraft({
      ...draft,
      plan: { ...plan, main },
      logged: draft.logged.map((l) => (l.key === old.key ? { key: np.key, sets: initialSets(np) } : l)),
    });
    setOpen(np.key);
  };

  const finish = async () => {
    setSaving(true);
    const end = Date.now();
    const r = await saveWorkout(plan, draft.logged, draft.startedAt, end);
    setDraft(null);
    onFinish({ ...r, minutes: Math.max(1, Math.round((end - draft.startedAt) / 60000)) });
  };

  const elapsed = Math.floor((now - draft.startedAt) / 1000);
  const doneSets = draft.logged.reduce((n, l) => n + l.sets.filter((s) => s.done).length, 0);

  const totalSets = draft.logged.reduce((n, l) => n + (l.skipped ? 0 : l.sets.length), 0);

  return (
    <div className="space-y-4">
      <section className="sticky top-0 z-30 -mx-4 border-b border-line bg-bg px-4 pb-3 pt-[calc(0.5rem+var(--top))]">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <div className="text-sm font-semibold text-muted">
              {doneSets} of {totalSets} sets{plan.format === 'superset' ? ', in pairs' : plan.format === 'circuit' ? ', as a circuit' : ''}
            </div>
            <h1 className="text-xl font-extrabold leading-tight">{plan.title}</h1>
          </div>
          <div className="num rounded-2xl bg-surface px-3 py-1.5 text-2xl font-extrabold" aria-label="Session time">
            {fmtClock(elapsed)}
          </div>
        </div>
        <div className="mt-3 h-2 rounded-full bg-surface-2">
          <div className="h-2 bg-accent rounded-full transition-all" style={{ width: `${totalSets ? (doneSets / totalSets) * 100 : 0}%` }} />
        </div>
      </section>

      {plan.notes.map((n) => (
        <p key={n} className="text-sm text-muted">
          {n}
        </p>
      ))}

      <Card>
        <h2 className="mb-2 font-semibold">Warm-up · {plan.warmup.length} moves</h2>
        <ChecklistItems
          items={plan.warmup}
          done={draft.warmupDone}
          onToggle={(k) => setDraft({ ...draft, warmupDone: draft.warmupDone.includes(k) ? draft.warmupDone.filter((x) => x !== k) : [...draft.warmupDone, k] })}
          onInfo={setCardFor}
        />
      </Card>

      {plan.main.map((p, idx) => {
        const l = draft.logged.find((x) => x.key === p.key)!;
        const isOpen = open === p.key;
        const ex = resolveExercise(p.key);
        const allDone = l.sets.every((s) => s.done);
        return (
          <Card key={p.key} className={`${allDone ? 'ring-2 ring-good/60' : ''} ${l.skipped ? 'opacity-60' : ''} ${isOpen ? 'ring-1 ring-accent/40' : ''}`}>
            <button className="flex w-full items-center gap-3 text-left" onClick={() => setOpen(isOpen ? null : p.key)} aria-expanded={isOpen}>
              <span className="relative shrink-0">
                <img src={ex.imageUrls[0]} alt="" className="h-16 w-20 rounded-2xl bg-white object-contain" />
                <span className="absolute -left-1.5 -top-1.5 flex h-6 w-6 items-center justify-center rounded-full bg-ink text-xs font-extrabold text-bg">{idx + 1}</span>
              </span>
              <div className="min-w-0 flex-1">
                <div className="truncate text-[16px] font-bold">
                  {p.group && plan.format === 'superset' ? `${p.group}${plan.main.filter((m) => m.group === p.group).indexOf(p) + 1} · ` : ''}
                  {p.name}
                </div>
                <div className="num text-sm text-muted">{l.skipped ? `Skipped: ${l.skipped.reason}` : targetText(p)}</div>
              </div>
              <span className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full ${allDone ? 'bg-accent text-white' : 'bg-surface-2 text-muted'}`}>
                {allDone ? <Icon d={ICONS.check} size={16} /> : <span className="text-xs">{l.sets.filter((x) => x.done).length}/{l.sets.length}</span>}
              </span>
            </button>
            {isOpen && !l.skipped && (
              <div className="mt-3 space-y-3">
                <div className="overflow-hidden rounded-2xl bg-white">
                  <ExerciseAnimation urls={ex.imageUrls} alt={ex.name} compact />
                </div>
                {p.note && <p className="text-xs text-muted">{p.note}</p>}
                <div className="grid grid-cols-[2rem_1fr_1fr_1fr_3.5rem] items-center gap-2 text-xs text-muted">
                  <span>Set</span>
                  <span>{p.unit === 'reps' ? 'kg' + (p.perHand ? '/hand' : '') : ''}</span>
                  <span>{p.unit === 'reps' ? 'Reps' : p.unit === 'seconds' ? 'Seconds' : 'Minutes'}</span>
                  <span>Effort</span>
                  <span />
                </div>
                {l.sets.map((s, i) => (
                  <div key={i} className="grid grid-cols-[2rem_1fr_1fr_1fr_3.5rem] items-center gap-2">
                    <span className="num text-center text-muted">{i + 1}</span>
                    {p.unit === 'reps' && (p.load !== null || p.calibration) ? (
                      <NumInput
                        label={`Set ${i + 1} load`}
                        value={s.load}
                        step={0.5}
                        placeholder="kg"
                        onChange={(v) => update(p.key, (x) => ({ ...x, sets: x.sets.map((y, j) => (j === i ? { ...y, load: v } : y)) }))}
                      />
                    ) : (
                      <span className="text-center text-xs text-muted">{p.unit === 'reps' ? 'BW' : ''}</span>
                    )}
                    <NumInput
                      label={`Set ${i + 1} ${p.unit}`}
                      value={s.reps}
                      step={1}
                      placeholder={`${p.reps[0]}–${p.reps[1]}`}
                      onChange={(v) => update(p.key, (x) => ({ ...x, sets: x.sets.map((y, j) => (j === i ? { ...y, reps: v } : y)) }))}
                    />
                    <select
                      aria-label={`Set ${i + 1} RPE`}
                      value={s.rpe ?? ''}
                      onChange={(e) =>
                        update(p.key, (x) => ({ ...x, sets: x.sets.map((y, j) => (j === i ? { ...y, rpe: e.target.value ? Number(e.target.value) : null } : y)) }))
                      }
                      className="min-h-12 rounded-2xl bg-surface-2 px-1 text-center"
                    >
                      <option value="">–</option>
                      {[6, 7, 8, 9, 10].map((r) => (
                        <option key={r} value={r}>
                          {r}
                        </option>
                      ))}
                    </select>
                    <button
                      aria-label={`Set ${i + 1} done`}
                      aria-pressed={s.done}
                      onClick={() => tick(p, i)}
                      className={`min-h-12 rounded-2xl text-xl font-bold transition ${s.done ? 'bg-accent text-white' : 'bg-surface-2 text-muted'}`}
                    >
                      ✓
                    </button>
                  </div>
                ))}
                <p className="text-xs text-muted">Effort 8 means you could have done 2 more. The weight goes up once every set reaches the top number at effort 8 or below.</p>
                <div className="grid grid-cols-3 gap-2">
                  <Button onClick={() => update(p.key, (x) => ({ ...x, sets: [...x.sets, { ...x.sets[x.sets.length - 1], done: false, rpe: null }] }))}>+ Set</Button>
                  <Button onClick={() => setCardFor(p.key)}>How to</Button>
                  <Button variant="danger" onClick={() => setSkipFor(p.key)}>
                    Skip
                  </Button>
                </div>
                <SwapRow idx={idx} p={p} location={location} onSwap={swap} />
              </div>
            )}
            {l.skipped && (
              <Button variant="ghost" onClick={() => update(p.key, (x) => ({ ...x, skipped: undefined }))}>
                Undo skip
              </Button>
            )}
          </Card>
        );
      })}

      <Card>
        <h2 className="mb-2 font-semibold">Cool-down stretches</h2>
        <ChecklistItems
          items={plan.cooldown}
          done={draft.cooldownDone}
          onToggle={(k) => setDraft({ ...draft, cooldownDone: draft.cooldownDone.includes(k) ? draft.cooldownDone.filter((x) => x !== k) : [...draft.cooldownDone, k] })}
          onInfo={setCardFor}
        />
      </Card>

      <Button variant="primary" big className="w-full" disabled={saving} onClick={finish}>
        Finish & save
      </Button>
      <Button
        variant="ghost"
        className="w-full"
        onClick={() => {
          if (confirm('Discard this workout? Nothing will be saved.')) setDraft(null);
        }}
      >
        Discard workout
      </Button>

      {rest && remaining > 0 && (
        <div className="fixed inset-x-0 bottom-4 z-40 mx-auto max-w-lg px-4 pb-[var(--bottom)]">
          <div className="relative flex items-center justify-between overflow-hidden card p-3 shadow-xl" role="timer" aria-live="polite">
            <div className="absolute inset-y-0 left-0 bg-accent/20" style={{ width: `${(remaining / rest.total) * 100}%` }} />
            <div className="relative">
              <div className="text-sm font-semibold text-muted">Rest · next set</div>
              <div className="num text-4xl font-extrabold">{fmtClock(remaining)}</div>
            </div>
            <div className="relative flex gap-2">
              <Button onClick={() => setRest({ ...rest, endsAt: rest.endsAt + 30000 })}>+30 s</Button>
              <Button variant="primary" onClick={() => setRest(null)}>
                Skip
              </Button>
            </div>
          </div>
        </div>
      )}

      <Sheet open={!!skipFor} onClose={() => setSkipFor(null)} title="Why skip it?">
        <div className="grid grid-cols-2 gap-2">
          {['Equipment busy', 'Pain / discomfort', 'Out of time', 'Too tired', 'Other'].map((r) => (
            <Button
              key={r}
              onClick={() => {
                const reason = r === 'Other' ? prompt('Reason') || 'Other' : r;
                update(skipFor!, (x) => ({ ...x, skipped: { reason } }));
                setSkipFor(null);
              }}
            >
              {r}
            </Button>
          ))}
        </div>
      </Sheet>
      <Sheet open={!!cardFor} onClose={() => setCardFor(null)} title={cardFor ? resolveExercise(cardFor).name : ''}>
        {cardFor && <ExerciseCard exerciseKey={cardFor} planned={plan.main.find((m) => m.key === cardFor)} />}
      </Sheet>
    </div>
  );
}

function SwapRow({ idx, p, location, onSwap }: { idx: number; p: PlannedExercise; location: Location; onSwap: (i: number, k: string) => void }) {
  const [show, setShow] = useState(false);
  return (
    <>
      <Button className="w-full" onClick={() => setShow(true)}>
        Swap exercise
      </Button>
      <Sheet open={show} onClose={() => setShow(false)} title={`Swap ${p.name}`}>
        <ExerciseCard
          exerciseKey={p.key}
          planned={p}
          location={location}
          defaultOpen={false}
          onSwap={(k) => {
            onSwap(idx, k);
            setShow(false);
          }}
        />
      </Sheet>
    </>
  );
}

function ChecklistItems({
  items,
  done,
  onToggle,
  onInfo,
}: {
  items: { key: string; name: string; dose: string }[];
  done: string[];
  onToggle: (k: string) => void;
  onInfo: (k: string) => void;
}) {
  return (
    <ul className="space-y-2">
      {items.map((i) => (
        <li key={i.key} className="flex items-center gap-2">
          <button
            aria-pressed={done.includes(i.key)}
            aria-label={`${i.name} done`}
            onClick={() => onToggle(i.key)}
            className={`min-h-11 min-w-11 rounded-2xl text-lg ${done.includes(i.key) ? 'bg-accent text-white' : 'bg-surface-2 text-muted'}`}
          >
            ✓
          </button>
          <button className="flex-1 text-left text-sm" onClick={() => onInfo(i.key)}>
            {i.name} <span className="text-muted">· {i.dose}</span>
          </button>
        </li>
      ))}
    </ul>
  );
}

function NumInput({
  value,
  onChange,
  step,
  placeholder,
  label,
}: {
  value: number | null;
  onChange: (v: number | null) => void;
  step: number;
  placeholder?: string;
  label: string;
}) {
  return (
    <input
      aria-label={label}
      inputMode="decimal"
      type="number"
      step={step}
      min={0}
      value={value ?? ''}
      placeholder={placeholder}
      onChange={(e) => onChange(e.target.value === '' ? null : Number(e.target.value))}
      className="num min-h-12 w-full rounded-2xl bg-surface-2 px-2 text-center text-lg font-bold focus:outline focus:outline-accent"
    />
  );
}

/** End of rest: vibrate (Android) and a short beep. */
function restDone() {
  try {
    navigator.vibrate?.([400, 150, 400]);
  } catch {
    /* ignore */
  }
  try {
    const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    const ac = new AC();
    const o = ac.createOscillator();
    const g = ac.createGain();
    o.frequency.value = 880;
    g.gain.value = 0.15;
    o.connect(g).connect(ac.destination);
    o.start();
    o.stop(ac.currentTime + 0.35);
  } catch {
    /* audio not available */
  }
}

