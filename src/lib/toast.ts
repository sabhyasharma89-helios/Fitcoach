import { useSyncExternalStore } from 'react';

export interface Toast {
  id: number;
  text: string;
  action?: { label: string; run: () => unknown };
}
let current: Toast | null = null;
let timer: ReturnType<typeof setTimeout> | undefined;
let n = 0;
const subs = new Set<() => void>();
const emit = () => subs.forEach((f) => f());

export function toast(text: string, action?: Toast['action'], ms = 5000) {
  current = { id: ++n, text, action };
  clearTimeout(timer);
  timer = setTimeout(clearToast, ms);
  emit();
}
export function clearToast() {
  current = null;
  emit();
}
export const useToast = () =>
  useSyncExternalStore(
    (f) => {
      subs.add(f);
      return () => subs.delete(f);
    },
    () => current,
  );
