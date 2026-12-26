import { useEffect, useRef } from 'react';

/** The phone's back button closes what is on top (a sheet, the camera) instead of leaving the app. */
export function useBackClose(open: boolean, onClose: () => void) {
  const cb = useRef(onClose);
  useEffect(() => {
    cb.current = onClose;
  });
  useEffect(() => {
    if (!open) return;
    let id = '';
    let gone = false;
    const push = () => {
      if (gone) return;
      id = Math.random().toString(36).slice(2);
      history.pushState({ ...history.state, layer: id }, '');
    };
    // Added on the next tick, so an open-close-open in development mode leaves no stray step behind.
    const t = setTimeout(push);
    const pop = () => {
      if (!id || history.state?.layer === id) return;
      id = '';
      cb.current();
      setTimeout(push, 60); // still open (it only went one step back inside)? then guard the next press too
    };
    window.addEventListener('popstate', pop);
    return () => {
      gone = true;
      clearTimeout(t);
      window.removeEventListener('popstate', pop);
      if (id && history.state?.layer === id) history.back();
    };
  }, [open]);
}
