import Dexie from 'dexie';
import { beforeEach, describe, expect, it } from 'vitest';
import { FitDB, ensureSeeded, type Capture } from '../db/db';
import { exportBackup, importBackup } from '../db/backup';
import { ReadError, type ReadResult } from '../ai/gemini';
import { adjustLog } from '../food/amount';
import { addCapture, addCup, CaptureQueue, confirmCapture, correctCapture, logsOf, MAX_TRIES, removeCapture, resumeAfterStart, retryCapture, tidyPhotos, wakeAll, type Reader } from './queue';

const T0 = Date.parse('2026-12-26T13:20:00+05:30');
let db: FitDB;
let now: number;
let online: boolean;
let read: Reader;
let calls: Parameters<Reader>[0][];
const res = (o: Partial<ReadResult> = {}): ReadResult => ({ kind: 'meal', title: 'Dal and rotis', items: [], reading: {}, note: null, unsure: false, transcript: null, model: 'm', ...o });
const item = (name: string, kcal: number, o = {}) => ({ key: name, name, foodId: null, grams: 100, amount: '1 katori', nutrients: { kcal, protein: 5, carbs: 10, fat: 3, fibre: 1 }, source: 's', sweet: false, ...o });
const q = () => new CaptureQueue({ db, now: () => now, online: () => online, prepare: async (i) => ({ mime: 'image/jpeg', base64: i }), read: (i, c, k) => (calls.push(i), read(i, c, k)) });
const snap = (o = {}) => addCapture({ image: 'data:image/jpeg;base64,AAA', ...o }, { db, now: () => now });
const cap = (id: number) => db.captures.get(id) as Promise<Capture>;

beforeEach(async () => {
  db = new FitDB(`q-${Math.random()}`);
  await ensureSeeded(db, '2026-12-26');
  await db.settings.update('me', { aiKey: 'k' });
  now = T0;
  online = true;
  calls = [];
  read = async () => res({ items: [item('Mixed dal', 180), item('Roti', 145, { amount: '2 rotis' })] });
});

describe('photo to log', () => {
  it('one photo becomes a saved meal in the right slot with nothing else to press', async () => {
    const id = await snap();
    await q().run();
    expect(await cap(id)).toMatchObject({ status: 'saved', kind: 'meal', meal: 'lunch', date: '2026-12-26' });
    const logs = await logsOf(db, id);
    expect(logs.map((l) => l.name)).toEqual(['Mixed dal', 'Roti']);
    expect(logs[0]).toMatchObject({ date: '2026-12-26', meal: 'lunch', at: T0 });
  });

  it('a gallery photo goes to the day and meal when it was taken', async () => {
    const id = await snap({ at: Date.parse('2026-12-25T21:00:00+05:30') });
    await q().run();
    expect((await logsOf(db, id))[0]).toMatchObject({ date: '2026-12-25', meal: 'dinner' });
  });

  it('with no internet the photo waits, survives a restart, and finishes later', async () => {
    online = false;
    const id = await snap();
    await q().run();
    expect(await cap(id)).toMatchObject({ status: 'waiting', error: { code: 'offline' } });
    expect(calls).toHaveLength(0);
    const again = new FitDB(db.name); // the app is closed and opened again
    db.close();
    db = again;
    online = true;
    await wakeAll(db);
    await q().run();
    expect((await cap(id)).status).toBe('saved');
  });

  it('a photo that was being read when the app was killed is read again, and saved once', async () => {
    const id = await snap();
    await db.captures.update(id, { status: 'reading' });
    await q().run();
    expect(calls).toHaveLength(0);
    await resumeAfterStart(db);
    await Promise.all([q().run()]);
    expect(await logsOf(db, id)).toHaveLength(2);
  });

  it('keeps trying by itself with longer gaps, then says so and keeps the photo', async () => {
    read = async () => {
      throw new ReadError('slow', 'Google is taking too long.', 30_000);
    };
    const id = await snap();
    const gaps: number[] = [];
    for (let i = 0; i < MAX_TRIES; i++) {
      const next = await q().run();
      if (next) gaps.push(next);
      now += next ?? 0;
    }
    expect(gaps[0]).toBe(10_000);
    expect(gaps[4]).toBe(1800_000);
    expect(await cap(id)).toMatchObject({ status: 'failed', image: expect.stringContaining('data:') });
    read = async () => res({ items: [item('Poha', 200)] });
    await retryCapture(db, id);
    await q().run();
    expect((await cap(id)).status).toBe('saved');
  });

  it('one bad photo does not hold up the next', async () => {
    const a = await snap();
    now += 1;
    const b = await snap();
    let n = 0;
    read = async () => {
      if (!n++) throw new ReadError('busy', 'x', 60_000);
      return res({ items: [item('Poha', 200)] });
    };
    await q().run();
    expect([(await cap(a)).status, (await cap(b)).status]).toEqual(['waiting', 'saved']);
  });

  it('without a key the photo is kept until the reader is connected; typed food still works', async () => {
    await db.settings.update('me', { aiKey: null });
    const id = await snap();
    const t = await addCapture({ text: '2 roti, 1 katori dal' }, { db, now: () => now });
    await q().run();
    expect(await cap(id)).toMatchObject({ status: 'waiting', error: { code: 'nokey' } });
    expect(await logsOf(db, t)).toHaveLength(2);
    await db.settings.update('me', { aiKey: 'k' });
    await wakeAll(db);
    await q().run();
    expect((await cap(id)).status).toBe('saved');
  });

  it('a photo with nothing in it is not logged', async () => {
    read = async () => res({ kind: 'nothing' });
    const id = await snap();
    await q().run();
    expect(await cap(id)).toMatchObject({ status: 'failed', error: { code: 'nothing' } });
    expect(await db.foodLogs.count()).toBe(0);
  });
});

describe('tea, water and body numbers from the same button', () => {
  it('a cup of chai goes to tea breaks at his usual recipe', async () => {
    read = async () => res({ items: [item('Chai', 30, { grams: 300, amount: '2 cups' })] });
    const id = await snap();
    await q().run();
    const [l] = await logsOf(db, id);
    expect(l).toMatchObject({ meal: 'teabreak', amount: '2 cups', name: 'Chai' });
    expect(l.kcal).toBeGreaterThan(140); // 2 × (75 ml milk + 1 tsp sugar)
    expect(l.kcal).toBeLessThan(155);
    await addCup(db, 'chai', now);
    expect(await db.foodLogs.where('date').equals('2026-12-26').count()).toBe(2);
  });

  it('black coffee is not given milk', async () => {
    read = async () => res({ items: [item('Black coffee, no sugar', 2, { grams: 150 })] });
    const id = await snap();
    await q().run();
    expect((await logsOf(db, id))[0].kcal).toBe(2);
  });

  it('a scale photo saves the weight; undo puts the old one back', async () => {
    await db.weights.put({ date: '2026-12-26', kg: 99.1, source: 'healthconnect', at: 1 });
    read = async () => res({ kind: 'weight', reading: { weightKg: 98.6 } });
    const id = await snap();
    await q().run();
    expect(await db.weights.get('2026-12-26')).toMatchObject({ kg: 98.6 });
    const back = await removeCapture(db, id);
    expect(await db.weights.get('2026-12-26')).toMatchObject({ kg: 99.1, source: 'healthconnect' });
    await back();
    expect(await db.weights.get('2026-12-26')).toMatchObject({ kg: 98.6 });
  });

  it('asks before saving a weight far from the last one', async () => {
    await db.weights.put({ date: '2026-12-25', kg: 99.1, source: 'manual', at: 1 });
    read = async () => res({ kind: 'weight', reading: { weightKg: 89.1 } });
    const id = await snap();
    await q().run();
    expect((await cap(id)).status).toBe('confirm');
    expect(await db.weights.get('2026-12-26')).toBeUndefined();
    await confirmCapture(db, id, now, 99.1);
    expect(await db.weights.get('2026-12-26')).toMatchObject({ kg: 99.1 });
    expect((await cap(id)).status).toBe('saved');
  });

  it('water adds up, and undo takes back only its own', async () => {
    await db.water.put({ date: '2026-12-26', ml: 500 });
    read = async () => res({ kind: 'water', reading: { waterMl: 250 } });
    const id = await snap();
    await q().run();
    expect((await db.water.get('2026-12-26'))!.ml).toBe(750);
    await removeCapture(db, id);
    expect((await db.water.get('2026-12-26'))!.ml).toBe(500);
  });
});

describe('putting it right', () => {
  it('undo removes the whole meal, and can itself be undone', async () => {
    const id = await snap();
    await q().run();
    const back = await removeCapture(db, id);
    expect(await db.foodLogs.count()).toBe(0);
    await back();
    expect(await logsOf(db, id)).toHaveLength(2);
    expect((await cap(id)).status).toBe('saved');
  });

  it('a correction in words replaces the reading once and is remembered for next time', async () => {
    const id = await snap();
    await q().run();
    read = async () => res({ items: [item('Mixed dal', 180), item('Roti', 218, { amount: '3 rotis' })] });
    await correctCapture(db, id, 'I had 3 rotis');
    expect(await logsOf(db, id)).toHaveLength(2); // old entry stays while it is read again
    await q().run();
    expect(calls[1].fix).toMatchObject({ said: 'I had 3 rotis', previous: expect.stringContaining('2 rotis Roti') });
    expect((await logsOf(db, id)).map((l) => l.amount)).toEqual(['1 katori', '3 rotis']);
    expect((await db.settings.get('me'))!.corrections).toEqual(['"Dal and rotis": I had 3 rotis']);
  });

  it('a correction that cannot be read leaves the entry alone', async () => {
    const id = await snap();
    await q().run();
    read = async () => res({ kind: 'nothing' });
    await correctCapture(db, id, 'hmm');
    await q().run();
    expect(await logsOf(db, id)).toHaveLength(2);
    expect((await cap(id)).status).toBe('saved');
  });

  it('plus and minus change the count, words and calories together', () => {
    const l = { amount: '2 rotis', grams: 72, kcal: 146, protein: 4, carbs: 26, fat: 3, fibre: 5 } as never;
    expect(adjustLog(l, 1)).toMatchObject({ amount: '3 rotis', kcal: 219, grams: 108 });
    expect(adjustLog(l, -1)).toMatchObject({ amount: '1 roti', kcal: 73 });
    const one = { ...(l as object), amount: '1 katori' } as never;
    expect(adjustLog(one, -1)).toMatchObject({ amount: '0.5 katori', kcal: 73 });
    expect(adjustLog({ ...(l as object), amount: '0.5 katori' } as never, -1)).toEqual({});
    expect(adjustLog({ ...(l as object), amount: '2 glasses' } as never, -1).amount).toBe('1 glass');
    expect(adjustLog({ ...(l as object), amount: '100 g', grams: 100 } as never, 1)).toMatchObject({ amount: '125 g', grams: 125 });
    expect(adjustLog({ ...(l as object), amount: 'a bowl', grams: 100 } as never, 1)).toMatchObject({ amount: 'about 125 g' });
  });
});

describe('his existing data', () => {
  it('opening an old FitOS database adds photos and changes nothing else', async () => {
    const name = `old-${Math.random()}`;
    const old = new Dexie(name);
    // exactly what FitOS 1.0.6 (schema 2) has on the phone
    old.version(2).stores({ settings: 'id', checkIns: 'date', sessions: '++id, date, kind, [kind+date]', missed: 'date', exerciseState: 'key', ladderState: 'id', weights: 'date', waists: 'date', steps: 'date', foodLogs: '++id, date, foodId', customFoods: 'id, barcode, name', savedMeals: '++id, name', water: 'date', externalWorkouts: 'id, date', activeEnergy: 'date', bodyComp: 'date', microWorkouts: '++id, date' });
    await old.open();
    const rows: Record<string, object[]> = {
      settings: [{ id: 'me', sex: 'male', birthYear: 1989, heightCm: 183, startWeightKg: 100, goalWeightKg: 85, activity: 'light', calorieBasisKg: 100, waterTargetMl: 3000, programStart: '2026-11-10', schedule: { dayTypes: ['strength'], defaultLocation: ['home'], defaultMinutes: 30 }, aiKey: 'old-key', aiModel: 'gemini-3.6-flash', fatBankStart: '2026-12-14' }],
      foodLogs: [{ id: 7, date: '2026-12-15', meal: 'breakfast', foodId: 'indb-ASC096', name: 'Chapati / roti', grams: 72, amount: '2 × 1 chapati (36 g)', kcal: 146, protein: 4, carbs: 26, fat: 3, fibre: 5, source: 'x', at: 5 }],
      weights: [{ date: '2026-12-15', kg: 99.4, source: 'manual', at: 5 }],
      sessions: [{ id: 3, date: '2026-12-15', kind: 'strength', status: 'completed', plan: {}, exercises: [] }],
      water: [{ date: '2026-12-15', ml: 1250 }],
      savedMeals: [{ id: 1, name: 'My usual breakfast', items: [] }],
      microWorkouts: [{ id: 1, date: '2026-12-15', name: 'Squats', minutes: 5, kcal: 33, at: 1 }],
      bodyComp: [{ date: '2026-12-15', bodyFatPct: 31.2, source: 'healthconnect' }],
    };
    for (const [t, r] of Object.entries(rows)) await old.table(t).bulkAdd(r);
    old.close();

    const fresh = new FitDB(name);
    await ensureSeeded(fresh, '2026-12-26');
    for (const [t, r] of Object.entries(rows)) expect(await fresh.table(t).toArray(), t).toEqual(r);
    expect(await fresh.captures.count()).toBe(0);
    expect(fresh.verno).toBe(3);
  });

  it('a backup leaves out pictures and the AI key, and a restore keeps the key on the phone', async () => {
    const id = await snap();
    await q().run();
    const file = JSON.parse(JSON.stringify(await exportBackup(db)));
    expect(JSON.stringify(file)).not.toContain('data:image');
    expect(file.tables.settings[0].aiKey).toBeNull();
    await db.foodLogs.clear();
    await importBackup(db, file);
    expect(await logsOf(db, id)).toHaveLength(2);
    expect((await db.settings.get('me'))!.aiKey).toBe('k');
  });

  it('pictures shrink after 3 days and go after 60, entries stay', async () => {
    const id = await snap();
    await q().run();
    await tidyPhotos(db, now + 4 * 86400_000, async () => 'small');
    expect(await cap(id)).toMatchObject({ image: 'small', small: true });
    await tidyPhotos(db, now + 61 * 86400_000, async () => 'small');
    expect((await cap(id)).image).toBeNull();
    expect(await logsOf(db, id)).toHaveLength(2);
  });
});
