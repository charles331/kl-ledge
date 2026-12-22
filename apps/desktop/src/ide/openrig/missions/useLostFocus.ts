import { useLayoutEffect, useRef, type RefObject } from 'react';

/** Calls `refocus` when `box` goes away with the focus in it, so that the focus is never left nowhere. It is given the `data-f` name of
 *  the control that had it. Nothing is called when something else has taken the focus by then. */
export function useLostFocus(box: RefObject<HTMLElement | null>, refocus: (control: string | undefined) => void): void {
  const latest = useRef(refocus);
  latest.current = refocus;
  useLayoutEffect(() => {
    const el = box.current;
    return () => {
      // The nodes are still in place here: React takes them out right after.
      const at = document.activeElement;
      if (!el || !(at instanceof HTMLElement) || !el.contains(at)) return;
      const control = at.dataset.f;
      queueMicrotask(() => { if (!document.activeElement || document.activeElement === document.body) latest.current(control); });
    };
  }, [box]);
}
