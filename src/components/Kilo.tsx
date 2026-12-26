import { useState } from 'react';
import { db } from '../db/db';
import { formatDay, todayKey } from '../lib/date';
import { fmtInt } from '../lib/format';
import { BURSTS, burstKcal, KCAL_PER_KG_FAT } from '../engine/fatbank';
import { toast } from '../lib/toast';
import type { Kilo } from '../lib/useKilo';
import { Button, Icon, ICONS, Sheet } from './ui';

export function KiloBar({ k }: { k: Kilo }) {
  return (
    <div className="relative h-3 overflow-hidden rounded-full bg-surface-2">
      {k.todayHasFood && <div className="absolute inset-y-0 left-0 rounded-full bg-haldi/35 transition-[width] duration-700" style={{ width: `${k.projected}%` }} />}
      <div className="absolute inset-y-0 left-0 rounded-full bg-haldi transition-[width] duration-700" style={{ width: `${k.pct}%` }} />
    </div>
  );
}

export function kiloText(k: Kilo): string {
  const b = k.bank;
  if (!b.countedDays) return 'Fills up from tomorrow, one day at a time';
  return `${fmtInt(b.current)} of ${fmtInt(KCAL_PER_KG_FAT)} kcal${b.daysToNext ? `, about ${b.daysToNext} days to go` : ''}`;
}

export function KiloInfo({ k, open, onClose }: { k: Kilo; open: boolean; onClose: () => void }) {
  return (
    <Sheet open={open} onClose={onClose} title="One kilo at a time">
      <div className="space-y-3 text-[15px] leading-relaxed">
        <p>About 7,700 kcal less than you burn is roughly 1 kg of body fat. FitOS adds up the days and fills one kilo at a time.</p>
        <p>
          <b>Burn</b> is your resting energy × 1.2, plus movement from your watch. Without the watch, it uses steps and workouts.
        </p>
        <p>A day with fewer than two foods logged isn’t counted, and a heavy day takes some back out.</p>
        <p className="text-muted">
          It’s an estimate, and real fat loss runs a little slower. Your weight and waist are the real check. Counting since {formatDay(k.start, 'd MMM yyyy')}, {k.bank.countedDays} days counted.
        </p>
        <Button
          className="w-full"
          onClick={async () => {
            if (confirm('Start the kilo bar again from today?')) await db.settings.update('me', { fatBankStart: todayKey() });
            onClose();
          }}
        >
          Start again from today
        </Button>
      </div>
    </Sheet>
  );
}

/** Five minutes at home, no equipment. */
export function Bursts({ kg }: { kg: number }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button className="w-full" onClick={() => setOpen(true)}>
        <span className="flex items-center justify-center gap-2">
          <Icon d={ICONS.bolt} size={18} /> Only 5 minutes?
        </span>
      </Button>
      <Sheet open={open} onClose={() => setOpen(false)} title="5-minute burn">
        <ul className="space-y-2">
          {BURSTS.map((b) => (
            <li key={b.id} className="rounded-2xl bg-surface-2 p-3">
              <div className="font-bold">{b.name}</div>
              <div className="text-sm text-muted">{b.cue}</div>
              <div className="mt-2 grid grid-cols-2 gap-2">
                {[5, 10].map((m) => (
                  <Button
                    key={m}
                    className="bg-surface"
                    onClick={async () => {
                      const kcal = burstKcal(b.met, kg, m);
                      const id = await db.microWorkouts.add({ date: todayKey(), name: b.name, minutes: m, kcal, at: Date.now() });
                      setOpen(false);
                      toast(`${m} minutes done, about ${kcal} kcal`, { label: 'Undo', run: () => db.microWorkouts.delete(id as number) });
                    }}
                  >
                    Done {m} min · {burstKcal(b.met, kg, m)} kcal
                  </Button>
                ))}
              </div>
            </li>
          ))}
        </ul>
      </Sheet>
    </>
  );
}
