import { DEFAULT_CUPS, type Capture, type FitDB, type FoodLog } from '../db/db';
import { dayKey } from '../lib/date';
import { istHourNow, slotForHour, TEA_BREAK } from '../lib/meals';
import { BUNDLED_FOODS, customToFood, type Food } from '../food/foods';
import { parseMealText, type DraftItem } from '../food/parse';
import { cupKind, cupLog, isTeaOrCoffee, CUP_ML } from '../food/cups';
import { ReadError, type ReadContext, type ReadInput, type ReadResult } from '../ai/gemini';

/**
 * The one path into the log: a photo or a note is written to the phone first, then read, then saved.
 * If anything goes wrong in between (no internet, app closed, Google busy) the capture is still there and is
 * picked up again by itself.
 */

export type Reader = (input: ReadInput, ctx: ReadContext, key: string) => Promise<ReadResult>;

export interface QueueDeps {
  db: FitDB;
  read: Reader;
  now: () => number;
  online: () => boolean;
  /** make the picture ready to send (smaller on a poor connection) */
  prepare: (image: string, attempts: number) => Promise<{ mime: string; base64: string }>;
  onSaved?: (c: Capture) => void;
}

export const MAX_TRIES = 12;
const BACKOFF = [10_000, 30_000, 120_000, 600_000, 1800_000];

export const slotAt = (at: number) => slotForHour(istHourNow(at));

export async function addCapture(c: { image?: string | null; text?: string | null; at?: number; meal?: string }, d: Pick<QueueDeps, 'db' | 'now'>): Promise<number> {
  const now = d.now();
  const at = c.at ?? now;
  return (await d.db.captures.add({
    date: dayKey(at),
    at,
    createdAt: now,
    meal: c.meal ?? slotAt(at),
    image: c.image ?? null,
    text: c.text?.trim() || null,
    status: 'waiting',
    attempts: 0,
    nextTryAt: 0,
  })) as number;
}

/** A reading can't have survived a restart, so anything left "reading" goes back in line. */
export async function resumeAfterStart(database: FitDB) {
  await database.captures.where('status').equals('reading').modify({ status: 'waiting', nextTryAt: 0 });
}

/** Try the waiting ones again straight away (internet is back, or the key was just set). */
export async function wakeAll(database: FitDB) {
  await database.captures.where('status').equals('waiting').modify({ nextTryAt: 0 });
}

export async function allFoods(database: FitDB): Promise<Food[]> {
  return [...(await database.customFoods.toArray()).map(customToFood), ...BUNDLED_FOODS];
}

export class CaptureQueue {
  private running = false;
  private again = false;
  constructor(private d: QueueDeps) {}

  /** Work through everything that is due. Returns when the next one is due (ms from now), or null. */
  async run(): Promise<number | null> {
    if (this.running) {
      this.again = true;
      return null;
    }
    this.running = true;
    try {
      for (;;) {
        this.again = false;
        const waiting = await this.d.db.captures.where('status').equals('waiting').sortBy('createdAt');
        const due = waiting.find((c) => c.nextTryAt <= this.d.now());
        if (!due) {
          if (this.again) continue;
          return waiting.length ? Math.max(1000, Math.min(...waiting.map((c) => c.nextTryAt)) - this.d.now()) : null;
        }
        const go = await this.one(due);
        if (!go) return null; // no key or no internet: nothing else can be read either
      }
    } finally {
      this.running = false;
    }
  }

  private async one(c: Capture): Promise<boolean> {
    const { db } = this.d;
    const id = c.id!;
    const s = await db.settings.get('me');
    const foods = await allFoods(db);

    if (!s?.aiKey) {
      // Typed or spoken words can still be matched on the phone against the food table.
      if (!c.image && c.text) {
        const r = parseMealText(c.text, foods);
        if (r.items.length) {
          await saveResult(db, id, offlineResult(r.items, r.unmatched), this.d.now());
          return true;
        }
      }
      await db.captures.update(id, { error: { code: 'nokey', message: 'Connect the photo reader once in Settings.' }, nextTryAt: this.d.now() + 3600_000 });
      return true;
    }
    if (!this.d.online()) {
      await db.captures.update(id, { error: { code: 'offline', message: 'Waiting for internet.' } });
      return false;
    }

    await db.captures.update(id, { status: 'reading', error: null });
    try {
      const image = c.image ? await this.d.prepare(c.image, c.attempts) : null;
      const previous = c.fix ? await describe(db, id) : null;
      const r = await this.d.read(
        { image, text: c.text, fix: c.fix ? { said: c.fix, previous: previous ?? '' } : null },
        { foods, diet: s.diet ?? 'veg', corrections: s.corrections ?? [] },
        s.aiKey,
      );
      if (!(await db.captures.get(id))) return true; // removed while it was being read
      await saveResult(db, id, r, this.d.now());
      const saved = await db.captures.get(id);
      if (saved) this.d.onSaved?.(saved);
    } catch (e) {
      const err = e instanceof ReadError ? e : new ReadError('busy', (e as Error).message || 'Something went wrong.', 60_000);
      const attempts = c.attempts + 1;
      const giveUp = err.code === 'refused' || attempts >= MAX_TRIES;
      const wait = err.retryMs == null ? 3600_000 : Math.max(err.code === 'limit' ? err.retryMs : 0, BACKOFF[Math.min(attempts - 1, BACKOFF.length - 1)]);
      if (await db.captures.get(id)) {
        await db.captures.update(
          id,
          giveUp && c.savedAt
            ? { status: 'saved', fix: null, error: null, note: 'Your change could not be read, so the entry is as it was.' }
            : { status: giveUp ? 'failed' : 'waiting', attempts, nextTryAt: this.d.now() + wait, error: { code: err.code, message: err.message } },
        );
      }
      if (err.code === 'key' || err.code === 'offline') return false;
    }
    return true;
  }
}

function offlineResult(items: DraftItem[], unmatched: string[]): ReadResult {
  return {
    kind: 'meal',
    title: null,
    items,
    reading: {},
    note: unmatched.length ? `Not found, so not counted: ${unmatched.join(', ')}.` : null,
    unsure: unmatched.length > 0,
    transcript: null,
    model: 'phone',
  };
}

async function describe(database: FitDB, captureId: number): Promise<string> {
  const c = await database.captures.get(captureId);
  const logs = await logsOf(database, captureId, c?.date);
  if (logs.length) return logs.map((l) => `${l.amount} ${l.name} (${Math.round(l.grams)} g, ${Math.round(l.kcal)} kcal)`).join('; ');
  return c?.reading ? JSON.stringify(c.reading) : 'nothing found';
}

/** Entries of one capture. The date narrows it down; captureId has no index because entries are few per day. */
export async function logsOf(database: FitDB, captureId: number, date?: string): Promise<FoodLog[]> {
  const q = date ? database.foodLogs.where('date').equals(date) : database.foodLogs.toCollection();
  return q.filter((l) => l.captureId === captureId).toArray();
}

const r1 = (n: number) => Math.round(n * 10) / 10;

/** Weight that is more than this far from the last one is asked about instead of saved (a misread digit is far off). */
export const MAX_WEIGHT_JUMP_KG = 3;

/** Put a reading into the log. All or nothing, and safe to repeat: it first takes out what this capture added before. */
export async function saveResult(database: FitDB, id: number, r: ReadResult, now: number, confirmed = false): Promise<void> {
  const t = database;
  await t.transaction('rw', [t.captures, t.foodLogs, t.water, t.weights, t.waists, t.bodyComp, t.steps, t.externalWorkouts, t.settings], async () => {
    const c = await t.captures.get(id);
    if (!c) return;
    const s = await t.settings.get('me');
    const base: Partial<Capture> = {
      kind: r.kind,
      title: r.title,
      note: r.note,
      unsure: r.unsure,
      reading: r.reading,
      model: r.model,
      error: null,
      ...(r.transcript && !c.text ? { text: r.transcript } : {}),
    };

    if (r.kind === 'nothing') {
      // A correction that finds nothing must not wipe what was there.
      const had = !!c.savedAt;
      await t.captures.update(id, had ? { status: 'saved', fix: null, note: 'That change could not be worked out, so nothing was changed.' } : { ...base, status: 'failed', fix: null, error: { code: 'nothing', message: 'No food or reading found in this one.' } });
      return;
    }

    // Is a body number believable next to the last one?
    if (!confirmed && r.reading.weightKg != null && (r.kind === 'weight' || r.kind === 'body')) {
      const last = await t.weights.where('date').belowOrEqual(c.date).last();
      if (last && Math.abs(last.kg - r.reading.weightKg) > MAX_WEIGHT_JUMP_KG) {
        await t.captures.update(id, { ...base, status: 'confirm', note: `Your last weight was ${last.kg.toFixed(1)} kg.` });
        return;
      }
    }

    await takeOut(t, c);
    const before: NonNullable<Capture['before']> = [];
    const put = async (table: 'water' | 'weights' | 'waists' | 'bodyComp' | 'steps' | 'externalWorkouts', key: string, row: Record<string, unknown>) => {
      before.push({ table, key, row: (await t.table(table).get(key)) ?? null });
      await t.table(table).put(row);
    };
    const g = r.reading;
    let meal = c.meal;

    if (r.kind === 'meal') {
      const cups = s?.cups ?? DEFAULT_CUPS;
      if (r.items.length && r.items.every((i) => isTeaOrCoffee(i.name)) && c.meal !== TEA_BREAK) meal = TEA_BREAK;
      await t.foodLogs.bulkAdd(
        r.items.map<FoodLog>((i) => {
          const kind = i.foodId ? null : cupKind(i.name);
          const own = kind ? cupLog(kind, cups[kind], Math.max(0.5, Math.round((i.grams / CUP_ML) * 2) / 2)) : null;
          return {
            ...(own ?? {
              foodId: i.foodId ?? `ai-${i.key}`,
              name: i.name,
              grams: i.grams,
              amount: i.amount,
              ...i.nutrients,
              source: i.source,
              sweet: i.sweet,
            }),
            date: c.date,
            meal,
            at: c.at,
            captureId: id,
          };
        }),
      );
    } else if (r.kind === 'water') {
      const had = (await t.water.get(c.date))?.ml ?? 0;
      await t.water.put({ date: c.date, ml: had + g.waterMl! });
    } else if (r.kind === 'weight' || r.kind === 'body') {
      if (g.weightKg != null) await put('weights', c.date, { date: c.date, kg: r1(g.weightKg), source: 'manual', at: c.at });
      if (r.kind === 'body' && (g.bodyFatPct != null || g.muscleKg != null)) {
        const ex = await t.bodyComp.get(c.date);
        await put('bodyComp', c.date, {
          ...ex,
          date: c.date,
          bodyFatPct: g.bodyFatPct != null ? r1(g.bodyFatPct) : (ex?.bodyFatPct ?? null),
          skeletalMuscleKg: g.muscleKg != null ? r1(g.muscleKg) : (ex?.skeletalMuscleKg ?? null),
          source: 'manual',
        });
      }
    } else if (r.kind === 'waist') {
      await put('waists', c.date, { date: c.date, cm: r1(g.waistCm!) });
    } else if (r.kind === 'steps') {
      await put('steps', c.date, { date: c.date, count: Math.round(g.steps!), source: 'healthconnect' });
    } else if (r.kind === 'workout') {
      await put('externalWorkouts', `photo-${id}`, { id: `photo-${id}`, date: c.date, type: g.activity || 'Workout', durationMin: Math.round(g.minutes!), kcal: g.activityKcal ?? null, sourceName: 'photo' });
    }

    // Learn from a correction that worked.
    if (c.fix && s) {
      const line = `"${c.title ?? 'meal'}": ${c.fix}`.slice(0, 200);
      await t.settings.update('me', { corrections: [...(s.corrections ?? []).filter((x) => x !== line), line].slice(-8) });
    }
    await t.captures.update(id, { ...base, status: 'saved', savedAt: now, meal, before, fix: null, attempts: 0 });
  });
}

/** Remove everything a capture added, and put back what it replaced. */
async function takeOut(t: FitDB, c: Capture): Promise<void> {
  const logs = await logsOf(t, c.id!, c.date);
  if (logs.length) await t.foodLogs.bulkDelete(logs.map((l) => l.id!));
  if (c.kind === 'water' && c.savedAt && c.reading?.waterMl) {
    const had = (await t.water.get(c.date))?.ml ?? 0;
    await t.water.put({ date: c.date, ml: Math.max(0, had - c.reading.waterMl) });
  }
  for (const b of c.before ?? []) {
    if (b.row) await t.table(b.table).put(b.row);
    else await t.table(b.table).delete(b.key);
  }
}

/** Undo / delete: the entry and its photo go, and anything it replaced comes back. Returns a function that brings it all back. */
export async function removeCapture(database: FitDB, id: number): Promise<() => Promise<void>> {
  const t = database;
  const c = await t.captures.get(id);
  if (!c) return async () => {};
  const tables = [t.captures, t.foodLogs, t.water, t.weights, t.waists, t.bodyComp, t.steps, t.externalWorkouts];
  const logs = await logsOf(t, id, c.date);
  const now: { table: string; key: string | number; row: unknown }[] = [];
  for (const b of c.before ?? []) now.push({ table: b.table, key: b.key, row: await t.table(b.table).get(b.key) });
  await t.transaction('rw', tables, async () => {
    await takeOut(t, c);
    await t.captures.delete(id);
  });
  return async () => {
    await t.transaction('rw', tables, async () => {
      await t.captures.put(c);
      if (logs.length) await t.foodLogs.bulkPut(logs);
      if (c.savedAt && c.kind === 'water' && c.reading?.waterMl) {
        const had = (await t.water.get(c.date))?.ml ?? 0;
        await t.water.put({ date: c.date, ml: had + c.reading.waterMl });
      }
      for (const n of now) if (n.row) await t.table(n.table).put(n.row);
    });
  };
}

/** "That was tofu, and 3 rotis": read it again with his words. The old entry stays until the new one is ready. */
export async function correctCapture(database: FitDB, id: number, said: string) {
  await database.captures.update(id, { fix: said.trim(), status: 'waiting', attempts: 0, nextTryAt: 0, error: null });
}

export async function retryCapture(database: FitDB, id: number) {
  await database.captures.update(id, { status: 'waiting', attempts: 0, nextTryAt: 0, error: null });
}

/** He tapped Yes on an unlikely number. */
export async function confirmCapture(database: FitDB, id: number, now: number, weightKg?: number) {
  const c = await database.captures.get(id);
  if (!c?.reading || !c.kind) return;
  await saveResult(
    database,
    id,
    { kind: c.kind, title: c.title ?? null, items: [], reading: { ...c.reading, ...(weightKg ? { weightKg } : {}) }, note: null, unsure: false, transcript: null, model: c.model ?? '' },
    now,
    true,
  );
}

/** Keep the phone's storage small: big pictures become small ones after 3 days, and go after 60. */
export async function tidyPhotos(database: FitDB, now: number, shrink: (img: string) => Promise<string>) {
  const old = await database.captures.where('status').equals('saved').toArray();
  for (const c of old) {
    if (!c.image) continue;
    const age = now - c.createdAt;
    if (age > 60 * 86400_000) await database.captures.update(c.id!, { image: null });
    else if (age > 3 * 86400_000 && !c.small) {
      try {
        await database.captures.update(c.id!, { image: await shrink(c.image), small: true });
      } catch {
        /* leave it as it is */
      }
    }
  }
}

/** One tap on the tea, coffee or water tile. */
export async function addCup(database: FitDB, kind: 'chai' | 'coffee', now: number): Promise<number> {
  const s = await database.settings.get('me');
  const cup = (s?.cups ?? DEFAULT_CUPS)[kind];
  return (await database.foodLogs.add({ ...cupLog(kind, cup, 1), date: dayKey(now), meal: TEA_BREAK, at: now })) as number;
}
