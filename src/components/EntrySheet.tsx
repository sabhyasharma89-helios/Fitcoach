import { useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { db, type FoodLog, type Meal } from '../db/db';
import { kick } from '../capture/runtime';
import { correctCapture, logsOf } from '../capture/queue';
import { adjustLog } from '../food/amount';
import { sumNutrients } from '../food/foodMath';
import { fmtInt } from '../lib/format';
import { clock, mealLabel, MEAL_SLOTS, TEA_BREAK } from '../lib/meals';
import { toast } from '../lib/toast';
import { useDictation } from '../lib/useDictation';
import { removeWithUndo } from './CaptureCard';
import { Button, Icon, ICONS, inputCls, Sheet } from './ui';

/** One entry on Today: a photo's meal, or everything added by hand to one meal of a day. */
export type EntryRef = { captureId: number } | { date: string; meal: Meal };

export async function entryLogs(r: EntryRef): Promise<FoodLog[]> {
  if ('captureId' in r) return logsOf(db, r.captureId);
  return db.foodLogs
    .where('date')
    .equals(r.date)
    .filter((l) => l.meal === r.meal && !l.captureId)
    .toArray();
}

export function EntrySheet({ entry, onClose, onAdd }: { entry: EntryRef | null; onClose: () => void; onAdd: (e: EntryRef, meal: Meal, date: string) => void }) {
  return (
    <EntryLoader key={entry ? JSON.stringify(entry) : 'none'} entry={entry} onClose={onClose} onAdd={onAdd} />
  );
}

function EntryLoader({ entry, onClose, onAdd }: { entry: EntryRef | null; onClose: () => void; onAdd: (e: EntryRef, meal: Meal, date: string) => void }) {
  const d = useLiveQuery(async () => {
    if (!entry) return null;
    const cap = 'captureId' in entry ? await db.captures.get(entry.captureId) : undefined;
    return { cap, logs: await entryLogs(entry) };
  }, [entry]);
  const [said, setSaid] = useState('');
  const [mic, listening, micError] = useDictation(said, setSaid);
  const [moving, setMoving] = useState(false);
  const logs = d?.logs ?? [];
  const cap = d?.cap;
  const meal = logs[0]?.meal ?? cap?.meal ?? (entry && 'meal' in entry ? entry.meal : 'lunch');
  const tot = sumNutrients(logs);
  const busy = cap?.status === 'waiting' || cap?.status === 'reading';

  const drop = async (l: FoodLog) => {
    await db.foodLogs.delete(l.id!);
    toast(`${l.name} removed`, { label: 'Undo', run: () => db.foodLogs.put(l) });
    if (logs.length === 1 && !cap) onClose();
  };

  return (
    <Sheet open={!!entry} onClose={onClose} title={mealLabel(meal)}>
      {d && (
        <div className="space-y-4">
          {cap?.image && <img src={cap.image} alt="Your photo" className="max-h-64 w-full rounded-3xl object-cover" />}
          <div className="flex items-end justify-between">
            <div>
              <div className="num text-[34px] font-extrabold leading-none tracking-tight">
                {fmtInt(tot.kcal)} <span className="text-lg font-bold text-muted">kcal</span>
              </div>
              <div className="num mt-1.5 text-sm text-muted">
                Protein {fmtInt(tot.protein)} g · Carbs {fmtInt(tot.carbs)} g · Fat {fmtInt(tot.fat)} g
              </div>
            </div>
            <div className="text-sm font-semibold text-muted">{logs[0] ? clock(cap?.at ?? logs[0].at) : ''}</div>
          </div>

          <ul className="divide-y divide-line">
            {logs.map((l) => (
              <li key={l.id} className="flex items-center gap-2 py-2.5">
                <div className="min-w-0 flex-1">
                  <div className="font-bold leading-snug">
                    {l.name}
                    {l.sweet && <span className="ml-1.5 rounded-md bg-haldi/20 px-1.5 py-0.5 text-xs font-bold text-warn">Sweet</span>}
                  </div>
                  <div className="num text-sm text-muted">
                    {l.amount} · {fmtInt(l.kcal)} kcal{l.foodId.startsWith('ai-') ? ', estimate' : ''}
                  </div>
                </div>
                <Round label={`Less ${l.name}`} icon={ICONS.minus} onClick={() => db.foodLogs.update(l.id!, adjustLog(l, -1))} />
                <Round label={`More ${l.name}`} icon={ICONS.plus} onClick={() => db.foodLogs.update(l.id!, adjustLog(l, 1))} />
                <button aria-label={`Remove ${l.name}`} className="press flex h-12 w-10 items-center justify-center text-muted" onClick={() => drop(l)}>
                  <Icon d={ICONS.close} size={18} />
                </button>
              </li>
            ))}
          </ul>
          {cap?.note && <p className="rounded-2xl bg-surface-2 p-3 text-sm">{cap.note}</p>}

          {cap && (
            <form
              className="space-y-2"
              onSubmit={async (e) => {
                e.preventDefault();
                if (!said.trim()) return;
                await correctCapture(db, cap.id!, said);
                void kick();
                onClose();
              }}
            >
              <label className="block font-bold" htmlFor="fix">
                Something wrong? Just say it.
              </label>
              <div className="flex gap-2">
                <input id="fix" className={inputCls} placeholder="e.g. 3 rotis, and it was tofu" value={said} onChange={(e) => setSaid(e.target.value)} disabled={busy} />
                <button type="button" aria-label={listening ? 'Stop listening' : 'Speak'} onClick={mic} className={`press flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl ${listening ? 'mic-live bg-accent text-white' : 'bg-surface-2'}`}>
                  <Icon d={ICONS.mic} />
                </button>
              </div>
              {micError && <p className="text-sm text-bad">{micError}</p>}
              {said.trim() && (
                <Button type="submit" variant="primary" big className="w-full" disabled={listening}>
                  Correct it
                </Button>
              )}
            </form>
          )}

          {moving ? (
            <div className="grid grid-cols-2 gap-2">
              {[...MEAL_SLOTS.map((m) => m.id), TEA_BREAK].map((m) => (
                <Button
                  key={m}
                  variant={m === meal ? 'primary' : 'secondary'}
                  onClick={async () => {
                    await db.transaction('rw', db.foodLogs, db.captures, async () => {
                      for (const l of logs) await db.foodLogs.update(l.id!, { meal: m });
                      if (cap) await db.captures.update(cap.id!, { meal: m });
                    });
                    setMoving(false);
                    if (!cap) onClose();
                  }}
                >
                  {mealLabel(m)}
                </Button>
              ))}
            </div>
          ) : (
            <div className="grid grid-cols-2 gap-2">
              <Button onClick={() => onAdd(entry!, meal, logs[0]?.date ?? cap?.date ?? '')}>Add an item</Button>
              <Button onClick={() => setMoving(true)}>Change meal</Button>
              <Button
                disabled={!logs.length}
                onClick={async () => {
                  const name = cap?.title || logs.map((l) => l.name).slice(0, 3).join(', ');
                  await db.savedMeals.add({ name, items: logs.map(({ id: _i, date: _d, at: _a, captureId: _c, ...r }) => r) });
                  toast('Saved. It’s first in “Have it again”.');
                }}
              >
                Save as usual
              </Button>
              <Button
                variant="danger"
                onClick={async () => {
                  if (cap) await removeWithUndo(cap.id!, `${mealLabel(meal)} removed`);
                  else {
                    await db.foodLogs.bulkDelete(logs.map((l) => l.id!));
                    toast(`${mealLabel(meal)} removed`, { label: 'Undo', run: () => db.foodLogs.bulkPut(logs) });
                  }
                  onClose();
                }}
              >
                Delete
              </Button>
            </div>
          )}
        </div>
      )}
    </Sheet>
  );
}

function Round({ label, icon, onClick }: { label: string; icon: string; onClick: () => void }) {
  return (
    <button aria-label={label} onClick={onClick} className="press flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-surface-2">
      <Icon d={icon} size={18} />
    </button>
  );
}
