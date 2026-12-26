import { Capacitor } from '@capacitor/core';
import { db, type Capture } from '../db/db';
import { fmtInt } from '../lib/format';
import { mealLabel } from '../lib/meals';
import { readCapture } from '../ai/gemini';
import { CaptureQueue, addCapture, logsOf, resumeAfterStart, tidyPhotos, wakeAll } from './queue';
import { SEND_PX, SMALL_PX, shrink, split } from './photo';

type Conn = { effectiveType?: string; saveData?: boolean };
const slowLine = () => {
  const c = (navigator as unknown as { connection?: Conn }).connection;
  return !!c?.saveData || /2g/.test(c?.effectiveType ?? '');
};

const queue = new CaptureQueue({
  db,
  now: Date.now,
  online: () => navigator.onLine !== false,
  read: (i, c, k) => readCapture(i, c, k),
  prepare: async (img, attempts) => split(slowLine() || attempts >= 2 ? await shrink(img, 768, 0.68) : await shrink(img, SEND_PX, 0.8)),
  onSaved: (c) => void tellIfAway(c),
});

let timer: ReturnType<typeof setTimeout> | undefined;

/** Read whatever is due, then set an alarm for the next one. */
export async function kick() {
  clearTimeout(timer);
  try {
    const next = await queue.run();
    if (next != null) timer = setTimeout(kick, Math.min(next, 30 * 60_000));
  } catch {
    timer = setTimeout(kick, 60_000);
  }
}

export async function submitPhoto(image: string, at?: number, meal?: string) {
  const id = await addCapture({ image, at, meal }, { db, now: Date.now });
  void kick();
  return id;
}

export async function submitText(text: string, meal?: string) {
  const id = await addCapture({ text, meal }, { db, now: Date.now });
  void kick();
  return id;
}

let wired = false;
export async function startCaptures() {
  if (wired) return;
  wired = true;
  await resumeAfterStart(db);
  const wake = async () => {
    await wakeAll(db);
    void kick();
  };
  window.addEventListener('online', wake);
  document.addEventListener('visibilitychange', () => document.visibilityState === 'visible' && void wake());
  void wake();
  setTimeout(() => void tidyPhotos(db, Date.now(), (i) => shrink(i, SMALL_PX, 0.62)), 8000);
}

/** One line saying what was saved, e.g. "Dal and 2 rotis, 420 kcal". */
export async function captureLine(c: Capture): Promise<string> {
  const r = c.reading ?? {};
  switch (c.kind) {
    case 'meal': {
      const logs = await logsOf(db, c.id!, c.date);
      return `${c.title || logs.map((l) => l.name).join(', ')}, ${fmtInt(logs.reduce((a, l) => a + l.kcal, 0))}\u00a0kcal`;
    }
    case 'water':
      return `${fmtInt(r.waterMl)} ml water`;
    case 'weight':
      return `${r.weightKg?.toFixed(1)} kg`;
    case 'body':
      return [r.weightKg != null && `${r.weightKg.toFixed(1)} kg`, r.bodyFatPct != null && `${r.bodyFatPct.toFixed(1)}% body fat`, r.muscleKg != null && `${r.muscleKg.toFixed(1)} kg muscle`].filter(Boolean).join(', ');
    case 'waist':
      return `Waist ${r.waistCm?.toFixed(1)} cm`;
    case 'steps':
      return `${fmtInt(r.steps)} steps`;
    case 'workout':
      return `${r.activity || 'Workout'}, ${fmtInt(r.minutes)} min`;
    default:
      return '';
  }
}

export function savedTo(c: Capture): string {
  switch (c.kind) {
    case 'meal':
      return mealLabel(c.meal);
    case 'water':
      return 'Water';
    case 'weight':
      return 'Weight';
    case 'body':
      return 'Body composition';
    case 'waist':
      return 'Waist';
    case 'steps':
      return 'Steps';
    case 'workout':
      return 'Workouts';
    default:
      return 'Photo';
  }
}

/** If he has already put the phone away, a quiet notification says it is done. */
async function tellIfAway(c: Capture) {
  if (!Capacitor.isNativePlatform() || document.visibilityState === 'visible') return;
  try {
    const { LocalNotifications } = await import('@capacitor/local-notifications');
    if ((await LocalNotifications.checkPermissions()).display !== 'granted') return;
    await LocalNotifications.schedule({
      notifications: [{ id: 5000 + ((c.id ?? 0) % 1000), title: `${savedTo(c)} saved`, body: await captureLine(c), schedule: { at: new Date(Date.now() + 500) }, extra: { route: '/', done: true } }],
    });
  } catch {
    /* only a courtesy */
  }
}
