import { Capacitor } from '@capacitor/core';
import { db, DEFAULT_REMINDERS, type Reminders } from '../db/db';
import { addDaysKey, todayKey, weekdayIndex, type DayKey } from '../lib/date';
import { mealLabel } from '../lib/meals';

/**
 * Reminders. Android app: real scheduled notifications (they fire even when FitOS is closed).
 * Web/PWA: best effort through the service worker's periodic sync (Chrome decides how often).
 * Re-planned every time the app opens or something is logged, so a reminder is skipped when the
 * thing is already done (meal logged, weight entered, workout finished).
 */

export interface PlannedReminder {
  id: number;
  at: Date;
  title: string;
  body: string;
  route: string;
}

const MEAL_TEXT: Record<string, string> = {
  breakfast: 'What did you have for breakfast? Snap it or say it.',
  midmorning: 'Mid-morning snack? Log it in a tap.',
  lunch: 'Lunch time — take a quick photo of your plate.',
  snacks: 'Evening snack check — chai, biscuits, namkeen? Log it.',
  dinner: 'Log dinner while you remember it.',
  latenight: 'Anything late at night? Log it honestly.',
};

function istDate(day: DayKey, hhmm: string): Date {
  return new Date(`${day}T${hhmm}:00+05:30`);
}

/** Pure planner (tested): which reminders to fire over the next `days` days. */
export function planReminders(args: {
  now: number;
  today: DayKey;
  r: Reminders;
  mealsLoggedToday: Set<string>;
  weighedToday: boolean;
  workoutDoneToday: boolean;
  trainingDay: (d: DayKey) => boolean;
  days?: number;
}): PlannedReminder[] {
  const { r } = args;
  if (!r.enabled) return [];
  const out: PlannedReminder[] = [];
  const days = args.days ?? 3;
  for (let i = 0; i < days; i++) {
    const day = addDaysKey(args.today, i);
    const isToday = i === 0;
    const base = 1000 + i * 100; // stable ids per day slot
    let n = 0;
    for (const [slot, time] of Object.entries(r.meals)) {
      n++;
      if (!time || (isToday && args.mealsLoggedToday.has(slot))) continue;
      out.push({ id: base + n, at: istDate(day, time), title: `${mealLabel(slot)} 🍽️`, body: MEAL_TEXT[slot] ?? 'Log your meal.', route: `/log?add=1&meal=${slot}` });
    }
    if (r.weighIn && !(isToday && args.weighedToday)) out.push({ id: base + 50, at: istDate(day, r.weighIn), title: 'Morning weigh-in ⚖️', body: 'Step on the scale (or the watch body scan) before breakfast.', route: '/log?tab=body' });
    if (r.workout && args.trainingDay(day) && !(isToday && args.workoutDoneToday))
      out.push({ id: base + 60, at: istDate(day, r.workout), title: 'Workout time 💪', body: 'Your session is ready. Even 20 minutes counts.', route: '/' });
  }
  return out.filter((x) => x.at.getTime() > args.now + 30_000);
}

async function currentPlan(): Promise<PlannedReminder[]> {
  const s = await db.settings.get('me');
  if (!s) return [];
  const today = todayKey();
  const [logs, w, sessions] = await Promise.all([db.foodLogs.where('date').equals(today).toArray(), db.weights.get(today), db.sessions.where('date').equals(today).toArray()]);
  return planReminders({
    now: Date.now(),
    today,
    r: s.reminders ?? DEFAULT_REMINDERS,
    mealsLoggedToday: new Set(logs.map((l) => l.meal)),
    weighedToday: !!w,
    workoutDoneToday: sessions.length > 0,
    trainingDay: (d) => s.schedule.dayTypes[weekdayIndex(d)] !== 'rest',
  });
}

let wired = false;

/** Ask for notification permission (call from a button tap). */
export async function enableNotifications(): Promise<boolean> {
  if (Capacitor.isNativePlatform()) {
    const { LocalNotifications } = await import('@capacitor/local-notifications');
    const p = await LocalNotifications.requestPermissions();
    return p.display === 'granted';
  }
  if (!('Notification' in window)) return false;
  return (await Notification.requestPermission()) === 'granted';
}

export async function rescheduleReminders(): Promise<void> {
  try {
    const plan = await currentPlan();
    if (Capacitor.isNativePlatform()) {
      const { LocalNotifications } = await import('@capacitor/local-notifications');
      if ((await LocalNotifications.checkPermissions()).display !== 'granted') return;
      if (!wired) {
        wired = true;
        await LocalNotifications.createChannel({ id: 'reminders', name: 'Reminders', description: 'Meal, weigh-in and workout reminders', importance: 4, vibration: true });
        LocalNotifications.addListener('localNotificationActionPerformed', (a) => {
          const route = (a.notification.extra as { route?: string } | undefined)?.route;
          if (route) window.location.hash = `#${route}`;
        });
      }
      const pending = await LocalNotifications.getPending();
      if (pending.notifications.length) await LocalNotifications.cancel({ notifications: pending.notifications.map((n) => ({ id: n.id })) });
      if (plan.length)
        await LocalNotifications.schedule({
          notifications: plan.map((p) => ({ id: p.id, title: p.title, body: p.body, schedule: { at: p.at, allowWhileIdle: true }, channelId: 'reminders', extra: { route: p.route } })),
        });
      return;
    }
    // Web: hand the plan to the service worker, which checks it on periodic sync.
    if ('caches' in window) {
      const c = await caches.open('fitos-reminders');
      await c.put('/__fitos_reminders.json', new Response(JSON.stringify(plan.map((p) => ({ ...p, at: p.at.getTime() })))));
    }
    const reg = await navigator.serviceWorker?.getRegistration?.();
    const ps = (reg as unknown as { periodicSync?: { register: (t: string, o: { minInterval: number }) => Promise<void> } })?.periodicSync;
    if (ps && Notification.permission === 'granted') await ps.register('fitos-reminders', { minInterval: 60 * 60 * 1000 }).catch(() => {});
  } catch {
    /* reminders are best effort; never break the app */
  }
}
