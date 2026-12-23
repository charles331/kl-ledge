import { useCallback, useLayoutEffect, useState, useSyncExternalStore, type RefObject } from 'react';
import { useTabPlace } from '../../workspace/tabPlace';

/** The tab is the one on show in its group, in a window that is not hidden: a hidden panel stays mounted. `ref`'s own window counts, since
 *  a tab can sit in a detached one while the main window is hidden; it is looked at again on each render. */
export function useOnScreen(ref: RefObject<HTMLElement | null>): boolean {
  const shown = useTabPlace()?.visible !== false;
  const [doc, setDoc] = useState(document);
  useLayoutEffect(() => { if (ref.current) setDoc(ref.current.ownerDocument); });
  const subscribe = useCallback((l: () => void) => { doc.addEventListener('visibilitychange', l); return () => doc.removeEventListener('visibilitychange', l); }, [doc]);
  return useSyncExternalStore(subscribe, () => doc.visibilityState !== 'hidden') && shown;
}
