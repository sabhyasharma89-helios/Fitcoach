import { useEffect, type ButtonHTMLAttributes, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { useNavigate } from 'react-router-dom';
import { useBackClose } from '../lib/useBackClose';
import { clearToast } from '../lib/toast';

export function Card({ children, className = '', onClick }: { children: ReactNode; className?: string; onClick?: () => void }) {
  return (
    <section className={`card p-4 ${className}`} onClick={onClick}>
      {children}
    </section>
  );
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
  return <div className={`text-[13px] font-semibold text-muted ${className}`}>{children}</div>;
}

type Variant = 'primary' | 'secondary' | 'ghost' | 'danger';
export function Button({
  variant = 'secondary',
  big,
  className = '',
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant; big?: boolean }) {
  const v = {
    primary: 'bg-accent text-accent-ink font-bold',
    secondary: 'bg-surface-2 text-ink font-semibold',
    ghost: 'text-accent font-semibold',
    danger: 'bg-bad/10 text-bad font-semibold',
  }[variant];
  return (
    <button
      type="button"
      {...rest}
      className={`press ${v} ${big ? 'min-h-15 px-6 text-[18px]' : 'min-h-12 px-4 text-[15px]'} rounded-2xl disabled:opacity-40 ${className}`}
    />
  );
}

/** Title, back arrow, one page. */
export function PageHead({ title, back = '/', right }: { title: string; back?: string; right?: ReactNode }) {
  const nav = useNavigate();
  return (
    <div className="flex items-center gap-2">
      <button aria-label="Back" onClick={() => (history.length > 1 ? nav(-1) : nav(back))} className="press card -ml-1 flex h-12 w-12 shrink-0 items-center justify-center rounded-full">
        <Icon d={ICONS.back} />
      </button>
      <div className="min-w-0 flex-1 pl-1">
        <H1>{title}</H1>
      </div>
      {right}
    </div>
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
          className={`press min-h-12 rounded-2xl px-2 text-sm font-semibold ${
            value === o.value ? 'bg-accent text-white' : 'bg-surface-2 text-ink'
          }`}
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
  useBackClose(open, onClose);
  useEffect(() => {
    if (open) clearToast(); // it would cover the sheet's buttons
  }, [open]);
  if (!open) return null;
  return createPortal(
    <div className="fade fixed inset-0 z-50 flex items-end justify-center bg-ink/45" onClick={onClose}>
      <div
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className="sheet-up max-h-[92vh] w-full max-w-lg overflow-y-auto overscroll-contain rounded-t-[28px] bg-surface px-4 pb-[calc(1.25rem+var(--bottom))]"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="sticky top-0 z-10 -mx-4 bg-surface px-4 pt-2">
          <div className="mx-auto mb-1 h-1 w-10 rounded-full bg-line" />
          <div className="mb-2 flex items-center justify-between gap-3">
            <h2 className="text-xl font-extrabold tracking-tight">{title}</h2>
            <button aria-label="Close" onClick={onClose} className="press flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-surface-2">
              <Icon d={ICONS.close} size={20} />
            </button>
          </div>
        </div>
        {children}
      </div>
    </div>,
    document.body,
  );
}

export function Bar({ value, max, color }: { value: number; max: number; color?: string }) {
  const pct = max > 0 ? Math.min(100, (value / max) * 100) : 0;
  return (
    <div className="h-2 rounded-full bg-surface-2">
      <div className={`h-2 rounded-full transition-[width] duration-700 ${color ?? 'bg-accent'}`} style={{ width: `${pct}%` }} />
    </div>
  );
}

export function Notice({ tone = 'info', children }: { tone?: 'info' | 'warn' | 'bad' | 'good'; children: ReactNode }) {
  const c = { info: 'bg-surface-2', warn: 'bg-haldi/15', bad: 'bg-bad/10', good: 'bg-accent-wash' }[tone];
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
  home: 'M4 11.5L12 4l8 7.5M6 10v9.5h12V10',
  chart: 'M5 19V11M12 19V5M19 19v-6',
  camera: 'M4 8.5h3.2L9 6h6l1.8 2.5H20a1 1 0 011 1V18a1 1 0 01-1 1H4a1 1 0 01-1-1V9.5a1 1 0 011-1zM12 16.8a3.4 3.4 0 100-6.8 3.4 3.4 0 000 6.8z',
  mic: 'M12 3a3 3 0 013 3v6a3 3 0 01-6 0V6a3 3 0 013-3zM5 11a7 7 0 0014 0M12 18v3',
  images: 'M4 7h12v12H4zM8 4h12v12M4 16l3.5-3.5L11 16l2-2 3 3',
  keyboard: 'M3 7h18v11H3zM7 11h.01M11 11h.01M15 11h.01M8 14.5h8',
  search: 'M10.5 17a6.5 6.5 0 100-13 6.5 6.5 0 000 13zM20 20l-4.8-4.8',
  barcode: 'M4 6v12M7.5 6v12M11 6v12M14 6v12M17 6v12M20 6v12',
  scale: 'M5 20h14a2 2 0 002-2l-1.5-11a2 2 0 00-2-2h-11a2 2 0 00-2 2L3 18a2 2 0 002 2zM12 12l2.5-3.5M8 10a4.5 4.5 0 018 0',
  tape: 'M12 8a4 4 0 100 8 4 4 0 000-8zM4 12a8 8 0 018-8 8 8 0 018 8v7H12a8 8 0 01-8-7zM16 19v-2.5M19 19v-2',
  drop: 'M12 3.5s6.5 7 6.5 11.2a6.5 6.5 0 01-13 0C5.500 10.500 12 3.500 12 3.500z',
  cup: 'M5 9h11v5.500a4.500 4.500 0 01-4.500 4.500h-2A4.500 4.500 0 015 14.500zM16 10.500h1.500a2.500 2.500 0 010 5H15.700M8 3.500c-.8 1 .8 1.700 0 3M12 3.500c-.8 1 .8 1.700 0 3',
  coffee: 'M6 8.500h11l-1 11H7zM5 5.500h13v3H5zM9 13h5',
  bolt: 'M13 3L5 13.500h6L10 21l8-10.500h-6z',
  run: 'M14 5.500a1.500 1.500 0 100-3 1.500 1.500 0 000 3zM7 11l3-3.500 4 1.500 1.500 3 3 .5M12.500 9L10.500 14l3.500 2.500V21M10.500 14L9 17.500 5.500 19',
  check: 'M5 12.500l4.500 4.500L19 7.500',
  play: 'M8 5l11 7-11 7z',
  bell: 'M6 9a6 6 0 0112 0c0 6 2.500 7 2.500 7h-17S6 15 6 9M10 19.500a2 2 0 004 0',
  heart: 'M12 20s-7.500-4.600-7.500-10.200A4.200 4.200 0 0112 7.300a4.200 4.200 0 017.500 2.500C19.500 15.400 12 20 12 20z',
  gear: 'M12 15.200a3.200 3.200 0 100-6.400 3.200 3.200 0 000 6.400zM19.400 13.500l1.600 1.200-1.800 3.100-1.900-.8a7.300 7.300 0 01-2.200 1.300L14.800 20.500h-3.600l-.3-2.200a7.300 7.300 0 01-2.200-1.300l-1.900.8L5 14.700l1.600-1.200a7.500 7.500 0 010-2.600L5 9.700l1.800-3.100 1.900.8a7.300 7.300 0 012.200-1.300L11.200 3.900h3.600l.3 2.200a7.300 7.300 0 012.200 1.300l1.900-.8L21 9.700l-1.600 1.200a7.500 7.500 0 010 2.600z',
  back: 'M15 5l-7 7 7 7',
  next: 'M9 5l7 7-7 7',
  close: 'M6 6l12 12M18 6L6 18',
  plus: 'M12 5v14M5 12h14',
  minus: 'M5 12h14',
  undo: 'M9 14L4 9l5-5M4 9h10a6 6 0 010 12h-3',
  trash: 'M5 7h14M10 7V4.500h4V7M7 7l1 13h8l1-13',
  flash: 'M13 3L5 13.500h6L10 21l8-10.500h-6z',
  calendar: 'M4 6h16v14H4zM4 10h16M8.500 3.500V7M15.500 3.500V7',
  save: 'M7 4h10v16l-5-3.500L7 20z',
  sun: 'M12 16a4 4 0 100-8 4 4 0 000 8zM12 3v2M12 19v2M3 12h2M19 12h2M5.600 5.600L7 7M17 17l1.400 1.400M18.400 5.600L17 7M7 17l-1.400 1.400',
  shield: 'M12 3l7.500 3v5.500c0 4.700-3.200 8-7.500 9.500-4.300-1.500-7.500-4.800-7.500-9.500V6z',
  info: 'M12 20.500a8.500 8.500 0 100-17 8.500 8.500 0 000 17zM12 11v5M12 8h.01',
  user: 'M12 11.500a4 4 0 100-8 4 4 0 000 8zM4.500 20.500a7.500 7.500 0 0115 0',
} as const;
