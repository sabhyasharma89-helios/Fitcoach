import type { LoggedExercise, LoggedSet, PlannedExercise, PlannedSession } from '../engine/types';

/** The workout in progress. Kept outside the page, so a call or a closed app doesn't lose it. */
export interface Draft {
  date: string;
  startedAt: number;
  plan: PlannedSession;
  logged: LoggedExercise[];
  warmupDone: string[];
  cooldownDone: string[];
}

const draftKey = (d: string) => `fitos.workout-draft.${d}`;
export function loadDraft(date: string): Draft | null {
  try {
    const raw = localStorage.getItem(draftKey(date));
    return raw ? (JSON.parse(raw) as Draft) : null;
  } catch {
    return null;
  }
}
export function storeDraft(d: Draft | null, date: string) {
  try {
    if (d) localStorage.setItem(draftKey(date), JSON.stringify(d));
    else localStorage.removeItem(draftKey(date));
  } catch {
    /* storage unavailable: the workout still works in memory */
  }
}

export function initialSets(p: PlannedExercise): LoggedSet[] {
  return Array.from({ length: p.sets }, () => ({
    reps: p.unit === 'minutes' ? p.reps[1] : null,
    load: p.load,
    rpe: null,
    done: false,
  }));
}

export const newDraft = (plan: PlannedSession): Draft => ({
  date: plan.date,
  startedAt: Date.now(),
  plan,
  logged: plan.main.map((p) => ({ key: p.key, sets: initialSets(p) })),
  warmupDone: [],
  cooldownDone: [],
});

/** Start was pressed: go straight into the exercises (or back into the ones already begun). */
export function beginWorkout(plan: PlannedSession) {
  if (!loadDraft(plan.date)) storeDraft(newDraft(plan), plan.date);
}
