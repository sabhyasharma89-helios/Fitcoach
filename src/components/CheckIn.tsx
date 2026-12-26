import { useState } from 'react';
import { BODY_PARTS, BODY_PART_LABEL, type BodyPart } from '../data/catalog';
import { saveCheckIn } from '../db/repo';
import type { CheckIn, CheckInLocation, Feeling, SlotMinutes } from '../engine/types';
import { Button, Segmented } from './ui';

const LOCATIONS: { value: CheckInLocation; label: string }[] = [
  { value: 'home', label: 'Home' },
  { value: 'gym', label: 'Gym' },
  { value: 'travel', label: 'Travelling' },
  { value: 'rest', label: 'Rest day' },
];
const MINUTES: { value: SlotMinutes; label: string }[] = [
  { value: 20, label: '20' },
  { value: 30, label: '30' },
  { value: 45, label: '45' },
  { value: 60, label: '60+' },
];
const FEELINGS: { value: Feeling; label: string }[] = [
  { value: 'fresh', label: 'Fresh' },
  { value: 'normal', label: 'Normal' },
  { value: 'tired', label: 'Tired' },
  { value: 'sore', label: 'Sore' },
  { value: 'pain', label: 'Pain' },
];

/** Only opened when he wants something other than the usual plan. */
export function CheckInForm({ initial, onDone }: { initial: CheckIn; onDone: () => void }) {
  const [ci, setCi] = useState<CheckIn>({ ...initial, auto: false });
  const key = ci.feeling === 'pain' ? 'painParts' : 'soreParts';
  const parts = ci[key];
  const toggle = (p: BodyPart) => setCi({ ...ci, [key]: parts.includes(p) ? parts.filter((x) => x !== p) : [...parts, p] });
  return (
    <div className="space-y-5">
      <Segmented name="Place" options={LOCATIONS} value={ci.location} onChange={(v) => setCi({ ...ci, location: v })} cols={2} />
      {ci.location !== 'rest' && (
        <>
          <section className="space-y-2">
            <h3 className="font-bold">Minutes</h3>
            <Segmented name="Minutes" options={MINUTES} value={ci.minutes} onChange={(v) => setCi({ ...ci, minutes: v })} />
          </section>
          <section className="space-y-2">
            <h3 className="font-bold">How you feel</h3>
            <Segmented name="Feeling" options={FEELINGS} value={ci.feeling} onChange={(v) => setCi({ ...ci, feeling: v })} cols={3} />
          </section>
          {(ci.feeling === 'sore' || ci.feeling === 'pain') && (
            <section className="space-y-2">
              <h3 className="font-bold">{ci.feeling === 'pain' ? 'Where is the pain?' : 'Where? (optional)'}</h3>
              <div className="flex flex-wrap gap-2">
                {BODY_PARTS.map((p) => (
                  <button key={p} aria-pressed={parts.includes(p)} onClick={() => toggle(p)} className={`press min-h-12 rounded-2xl px-4 text-sm font-semibold ${parts.includes(p) ? 'bg-accent text-white' : 'bg-surface-2'}`}>
                    {BODY_PART_LABEL[p]}
                  </button>
                ))}
              </div>
              {ci.feeling === 'pain' && <p className="text-sm text-muted">Exercises that load this area are swapped or left out.</p>}
            </section>
          )}
        </>
      )}
      <Button
        variant="primary"
        big
        className="w-full"
        disabled={ci.feeling === 'pain' && !ci.painParts.length && ci.location !== 'rest'}
        onClick={async () => {
          await saveCheckIn(ci);
          onDone();
        }}
      >
        {ci.location === 'rest' ? 'Rest today' : 'Update the workout'}
      </Button>
    </div>
  );
}
