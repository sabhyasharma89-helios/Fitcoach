import { fmtInt } from '../lib/format';

export interface Slice {
  id: string;
  kcal: number;
}

/**
 * The day as a plate: each meal is a piece of the rim, as long as its share of the day's calories.
 * The space still empty is what is left to eat.
 */
export function PlateRing({ slices, target, size = 176 }: { slices: Slice[]; target: number; size?: number }) {
  const stroke = 18;
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  const eaten = slices.reduce((a, s) => a + s.kcal, 0);
  const left = Math.round(target - eaten);
  const scale = Math.max(target, eaten);
  const over = left < 0;
  const gap = slices.length > 1 || !over ? 5 : 0;
  let at = 0;
  return (
    <div className="relative aspect-square shrink-0" style={{ width: `min(${size}px, 44vw)` }} role="img" aria-label={`${fmtInt(eaten)} of ${fmtInt(target)} kcal eaten in ${slices.length} meals`}>
      <svg viewBox={`0 0 ${size} ${size}`} className="h-full w-full -rotate-90" aria-hidden>
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="var(--color-surface-2)" strokeWidth={stroke} />
        <circle cx={size / 2} cy={size / 2} r={r - stroke / 2 - 5} fill="none" stroke="var(--color-line)" strokeWidth={1} />
        {slices.map((s, i) => {
          const len = (s.kcal / scale) * c;
          const start = at;
          at += len;
          return (
            <circle
              key={s.id}
              cx={size / 2}
              cy={size / 2}
              r={r}
              fill="none"
              stroke={over ? 'var(--color-bad)' : 'var(--color-accent)'}
              strokeOpacity={i % 2 ? 0.72 : 1}
              strokeWidth={stroke}
              strokeDasharray={`${Math.max(2, len - gap)} ${c}`}
              strokeDashoffset={-start}
              style={{ transition: 'stroke-dasharray .7s var(--ease), stroke-dashoffset .7s var(--ease)' }}
            />
          );
        })}
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center">
        <div className="num text-[length:min(34px,8.4vw)] font-extrabold leading-none tracking-tight">{fmtInt(Math.abs(left))}</div>
        <div className={`mt-1 text-sm font-semibold ${over ? 'text-bad' : 'text-muted'}`}>{over ? 'kcal over' : 'kcal left'}</div>
      </div>
    </div>
  );
}
