import { useId, type ButtonHTMLAttributes, type ReactNode } from 'react';

export function Card({ children, className = '' }: { children: ReactNode; className?: string }) {
  return <section className={`rounded-3xl bg-surface p-4 ${className}`}>{children}</section>;
}

export function H1({ children }: { children: ReactNode }) {
  return <h1 className="text-[28px] font-extrabold leading-tight tracking-tight">{children}</h1>;
}

export function H2({ children, right }: { children: ReactNode; right?: ReactNode }) {
  return (
    <div className="mb-3 flex items-center justify-between gap-2">
      <h2 className="text-[17px] font-bold text-ink">{children}</h2>
      {right}
    </div>
  );
}

export function Eyebrow({ children, className = '' }: { children: ReactNode; className?: string }) {
  return <div className={`text-[11px] font-bold uppercase tracking-[0.12em] text-muted ${className}`}>{children}</div>;
}

type Variant = 'primary' | 'secondary' | 'ghost' | 'danger';
export function Button({
  variant = 'secondary',
  big,
  className = '',
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant; big?: boolean }) {
  const v = {
    primary: 'grad text-accent-ink font-bold shadow-[0_8px_24px_-8px_var(--color-accent)] active:scale-[0.98]',
    secondary: 'bg-surface-2 text-ink font-semibold active:bg-line',
    ghost: 'text-accent font-semibold active:opacity-70',
    danger: 'bg-bad/15 text-bad font-semibold',
  }[variant];
  return (
    <button
      {...rest}
      className={`${v} ${big ? 'min-h-14 px-6 text-[17px]' : 'min-h-11 px-4 text-[15px]'} rounded-full transition disabled:opacity-40 disabled:shadow-none ${className}`}
    />
  );
}

export function Segmented<T extends string | number>({
  options,
  value,
  onChange,
  name,
  cols,
}: {
  options: { value: T; label: ReactNode }[];
  value: T | null;
  onChange: (v: T) => void;
  name: string;
  cols?: number;
}) {
  return (
    <div role="radiogroup" aria-label={name} className="grid gap-2" style={{ gridTemplateColumns: `repeat(${cols ?? options.length}, minmax(0, 1fr))` }}>
      {options.map((o) => (
        <button
          key={String(o.value)}
          role="radio"
          aria-checked={value === o.value}
          onClick={() => onChange(o.value)}
          className={`min-h-12 rounded-2xl px-2 text-sm font-semibold transition ${
            value === o.value ? 'grad text-white shadow-[0_6px_18px_-8px_var(--color-accent)]' : 'bg-surface-2 text-ink'
          }`}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

/** Horizontal pill tabs (Cult-style). */
export function Pills<T extends string>({ options, value, onChange }: { options: { value: T; label: ReactNode }[]; value: T; onChange: (v: T) => void }) {
  return (
    <div className="no-scrollbar -mx-4 flex gap-2 overflow-x-auto px-4">
      {options.map((o) => (
        <button
          key={o.value}
          onClick={() => onChange(o.value)}
          className={`min-h-10 shrink-0 rounded-full px-4 text-sm font-semibold ${value === o.value ? 'bg-ink text-bg' : 'bg-surface-2 text-muted'}`}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

export function Stat({ label, value, sub }: { label: string; value: ReactNode; sub?: ReactNode }) {
  return (
    <div>
      <Eyebrow>{label}</Eyebrow>
      <div className="num text-xl font-extrabold">{value}</div>
      {sub && <div className="text-xs text-muted">{sub}</div>}
    </div>
  );
}

export function Field({ label, children, hint }: { label: string; children: ReactNode; hint?: ReactNode }) {
  return (
    <label className="block">
      <span className="mb-1 block text-sm font-medium text-muted">{label}</span>
      {children}
      {hint && <span className="mt-1 block text-xs text-muted">{hint}</span>}
    </label>
  );
}

export const inputCls =
  'w-full min-h-12 rounded-2xl border border-transparent bg-surface-2 px-4 text-ink placeholder:text-muted/60 focus:border-accent focus:outline-none';

export function Sheet({ open, onClose, title, children }: { open: boolean; onClose: () => void; title: string; children: ReactNode }) {
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/70 backdrop-blur-sm" onClick={onClose}>
      <div
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className="max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-t-[28px] bg-surface p-4 pb-[calc(1rem+env(safe-area-inset-bottom))]"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mx-auto mb-3 h-1 w-10 rounded-full bg-line" />
        <div className="mb-3 flex items-center justify-between">
          <h2 className="text-xl font-extrabold">{title}</h2>
          <button aria-label="Close" onClick={onClose} className="min-h-11 min-w-11 rounded-full bg-surface-2 text-xl text-muted">
            ×
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}

export function Ring({
  value,
  max,
  size = 96,
  stroke = 10,
  label,
  sub,
  color,
}: {
  value: number;
  max: number;
  size?: number;
  stroke?: number;
  label: ReactNode;
  sub?: ReactNode;
  color?: string;
}) {
  const id = useId().replace(/:/g, '');
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  const pct = max > 0 ? Math.min(1, value / max) : 0;
  return (
    <div className="relative" style={{ width: size, height: size }}>
      <svg width={size} height={size} className="-rotate-90" aria-hidden>
        <defs>
          <linearGradient id={`g${id}`} x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stopColor="var(--color-accent)" />
            <stop offset="100%" stopColor="var(--color-accent-2)" />
          </linearGradient>
        </defs>
        <circle cx={size / 2} cy={size / 2} r={r} stroke="var(--color-surface-2)" strokeWidth={stroke} fill="none" />
        <circle
          cx={size / 2}
          cy={size / 2}
          r={r}
          stroke={color ?? `url(#g${id})`}
          strokeWidth={stroke}
          fill="none"
          strokeDasharray={c}
          strokeDashoffset={c * (1 - pct)}
          strokeLinecap="round"
        />
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center text-center">
        <div className="num text-lg font-extrabold leading-tight">{label}</div>
        {sub && <div className="text-[11px] text-muted">{sub}</div>}
      </div>
    </div>
  );
}

export function Bar({ value, max, color }: { value: number; max: number; color?: string }) {
  const pct = max > 0 ? Math.min(100, (value / max) * 100) : 0;
  return (
    <div className="h-2 rounded-full bg-surface-2">
      <div className={`h-2 rounded-full ${color ?? 'grad'}`} style={{ width: `${pct}%` }} />
    </div>
  );
}

export function Notice({ tone = 'info', children }: { tone?: 'info' | 'warn' | 'bad' | 'good'; children: ReactNode }) {
  const c = { info: 'bg-partial/12 text-ink', warn: 'bg-warn/12 text-ink', bad: 'bg-bad/12 text-ink', good: 'bg-good/12 text-ink' }[tone];
  const dot = { info: 'bg-partial', warn: 'bg-warn', bad: 'bg-bad', good: 'bg-good' }[tone];
  return (
    <div className={`flex gap-3 rounded-2xl p-3 text-sm ${c}`}>
      <span className={`mt-1.5 h-2 w-2 shrink-0 rounded-full ${dot}`} />
      <div className="min-w-0 flex-1">{children}</div>
    </div>
  );
}

export function Icon({ d, size = 22, className = '' }: { d: string; size?: number; className?: string }) {
  return (
    <svg viewBox="0 0 24 24" width={size} height={size} fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden className={className}>
      <path d={d} />
    </svg>
  );
}

export const ICONS = {
  home: 'M3 11l9-8 9 8M5 9.5V21h5v-6h4v6h5V9.5',
  plan: 'M4 5h16v15H4zM4 9h16M9 3v4M15 3v4',
  plus: 'M12 5v14M5 12h14',
  chart: 'M4 19l5-6 4 3 7-9',
  more: 'M4 6h16M4 12h16M4 18h16',
  camera: 'M3 8h3l2-3h8l2 3h3v12H3zM12 17a4 4 0 100-8 4 4 0 000 8z',
  mic: 'M12 3a3 3 0 013 3v6a3 3 0 01-6 0V6a3 3 0 013-3zM5 11a7 7 0 0014 0M12 18v3',
  type: 'M4 7V5h16v2M9 19h6M12 5v14',
  scale: 'M5 21h14a2 2 0 002-2l-2-12H5L3 19a2 2 0 002 2zM12 11l3-3M8 7a4 4 0 018 0',
  drop: 'M12 3s7 7.5 7 12a7 7 0 01-14 0c0-4.5 7-12 7-12z',
  flame: 'M12 3s5 5 5 10a5 5 0 01-10 0c0-2 1-4 2-5 0 2 1 3 2 3 0-3-1-5 1-8z',
  bolt: 'M13 2L4 14h7l-1 8 9-12h-7z',
  check: 'M5 12l5 5L20 7',
  play: 'M7 4l13 8-13 8z',
  bell: 'M6 8a6 6 0 0112 0c0 7 3 8 3 8H3s3-1 3-8M10 20a2 2 0 004 0',
  sparkle: 'M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8zM19 16l.8 2.2L22 19l-2.2.8L19 22l-.8-2.2L16 19l2.2-.8z',
  steps: 'M8 4c2 0 3 2 3 4s-1 4-3 4-3-2-3-4 1-4 3-4zM16 10c2 0 3 2 3 4s-1 4-3 4-3-2-3-4 1-4 3-4zM6 15h4M14 21h4',
};
