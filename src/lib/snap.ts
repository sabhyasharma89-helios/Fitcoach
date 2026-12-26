import { useSyncExternalStore } from 'react';

/** What is open on top of the pages: the camera, or the sheet for adding without a photo. */
export type Layer = { kind: 'camera' } | { kind: 'words'; captureId?: number } | null;
let layer: Layer = null;
const subs = new Set<() => void>();
export function open(l: Layer) {
  layer = l;
  subs.forEach((f) => f());
}
export const openCamera = () => open({ kind: 'camera' });
export const openWords = () => open({ kind: 'words' });
export const closeLayer = () => open(null);
export const useLayer = () =>
  useSyncExternalStore(
    (f) => {
      subs.add(f);
      return () => subs.delete(f);
    },
    () => layer,
  );
