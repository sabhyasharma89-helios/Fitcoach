import { useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { db, type FoodLog } from '../db/db';
import { submitText } from '../capture/runtime';
import { sumNutrients } from '../food/foodMath';
import { addDaysKey, todayKey } from '../lib/date';
import { fmtInt } from '../lib/format';
import { istHourNow, mealLabel, slotForHour, TEA_BREAK } from '../lib/meals';
import { toast } from '../lib/toast';
import { useDictation } from '../lib/useDictation';
import { AddFood } from './AddFood';
import { Button, Icon, ICONS, inputCls, Sheet } from './ui';

type Items = Omit<FoodLog, 'id' | 'date' | 'at'>[];

/** Without a photo: say it or type it, or have something again. */
export function WordsSheet({ open, onClose, onSent }: { open: boolean; onClose: () => void; onSent: () => void }) {
  const [text, setText] = useState('');
  const [mic, listening, micError] = useDictation(text, setText);
  const [find, setFind] = useState<'search' | 'scan' | null>(null);
  const today = todayKey();
  const meal = slotForHour(istHourNow());

  const again = useLiveQuery(async () => {
    if (!open) return [];
    const saved = await db.savedMeals.toArray();
    const logs = await db.foodLogs.where('date').between(addDaysKey(today, -14), today, true, true).toArray();
    const groups = new Map<string, FoodLog[]>();
    for (const l of logs) {
      if (l.meal === TEA_BREAK) continue;
      const k = l.captureId ? `c${l.captureId}` : `${l.date}|${l.meal}`;
      groups.set(k, [...(groups.get(k) ?? []), l]);
    }
    const seen = new Map<string, { name: string; items: Items; n: number; at: number; saved?: number }>();
    for (const s of saved) seen.set(`s${s.id}`, { name: s.name, items: s.items, n: 1000, at: s.id ?? 0, saved: s.id });
    for (const g of groups.values()) {
      const key = g.map((l) => l.name).sort().join('|');
      const old = seen.get(key);
      const at = Math.max(...g.map((l) => l.at));
      if (old) old.n++;
      if (!old || at > old.at) seen.set(key, { name: g.map((l) => l.name.replace(/\s*\(.*?\)/g, '')).join(', '), items: g.map(({ id: _i, date: _d, at: _a, captureId: _c, ...r }) => r), n: old?.n ?? 1, at });
    }
    return [...seen.values()].sort((a, b) => b.n - a.n || b.at - a.at).slice(0, 8);
  }, [open, today]);

  const close = () => {
    setFind(null);
    setText('');
    onClose();
  };

  return (
    <Sheet open={open} onClose={() => (find ? setFind(null) : close())} title={find ? `Add to ${mealLabel(meal)}` : 'Say it or type it'}>
      {find ? (
        <AddFood date={today} meal={meal} start={find} onDone={close} />
      ) : (
        <div className="space-y-5">
          <form
            className="space-y-2"
            onSubmit={async (e) => {
              e.preventDefault();
              if (!text.trim()) return;
              await submitText(text);
              setText('');
              onSent();
            }}
          >
            <div className="relative">
              <textarea
                aria-label="What did you have?"
                className={`${inputCls} min-h-28 resize-none py-3 pr-16`}
                placeholder="2 rotis, 1 katori dal and curd. Or: weight 98.4"
                value={text}
                onChange={(e) => setText(e.target.value)}
              />
              <button type="button" aria-label={listening ? 'Stop listening' : 'Speak'} onClick={mic} className={`press absolute bottom-3 right-3 flex h-12 w-12 items-center justify-center rounded-full ${listening ? 'mic-live bg-accent text-white' : 'bg-surface text-accent'}`}>
                <Icon d={ICONS.mic} />
              </button>
            </div>
            {micError && <p className="text-sm text-bad">{micError}</p>}
            <Button type="submit" variant="primary" big className="w-full" disabled={!text.trim() || listening}>
              Save
            </Button>
          </form>

          {!!again?.length && (
            <section>
              <h3 className="mb-2 font-bold">Have it again</h3>
              <ul className="space-y-2">
                {again.map((m) => (
                  <li key={`${m.saved ?? ''}${m.name}`} className="flex gap-2">
                    <button
                      className="press flex min-h-14 min-w-0 flex-1 items-center justify-between gap-3 rounded-2xl bg-surface-2 px-4 py-2 text-left"
                      onClick={async () => {
                        const at = Date.now();
                        const ids = await db.foodLogs.bulkAdd(m.items.map((i) => ({ ...i, meal, date: today, at })), { allKeys: true });
                        toast(`Added to ${mealLabel(meal)}`, { label: 'Undo', run: () => db.foodLogs.bulkDelete(ids as number[]) });
                        close();
                      }}
                    >
                      <span className="line-clamp-2 font-semibold leading-snug">{m.name}</span>
                      <span className="num shrink-0 text-sm text-muted">{fmtInt(sumNutrients(m.items).kcal)} kcal</span>
                    </button>
                    {m.saved && (
                      <button aria-label={`Forget ${m.name}`} className="press flex w-10 items-center justify-center text-muted" onClick={() => db.savedMeals.delete(m.saved!)}>
                        <Icon d={ICONS.close} size={18} />
                      </button>
                    )}
                  </li>
                ))}
              </ul>
            </section>
          )}

          <div className="grid grid-cols-2 gap-2">
            <Button onClick={() => setFind('search')}>
              <span className="flex items-center justify-center gap-2">
                <Icon d={ICONS.search} size={18} /> Food list
              </span>
            </Button>
            <Button onClick={() => setFind('scan')}>
              <span className="flex items-center justify-center gap-2">
                <Icon d={ICONS.barcode} size={18} /> Barcode
              </span>
            </Button>
          </div>
        </div>
      )}
    </Sheet>
  );
}
