import { useCallback, useEffect, useRef, useState } from 'react';
import type { Fleet } from '@ledge/fleet';
import type { Projects } from '@ledge/protocol';

/** `folder_required` / `last_folder` (issue #2): the daemon refused a project left without a folder (its `error` to `projects.set`). */
export type SaveRefusal = 'offline' | 'outdated' | 'invalid' | 'timeout' | 'folder_required' | 'last_folder';
export type SaveState = { status: 'idle' } | { status: 'saving' } | { status: 'refused'; reason: SaveRefusal };
type Listen = (fn: (m: { type: string; request?: string; code?: string }) => void) => () => void;

/** How long a sent state waits for the broadcast that holds it (as a filed agent does, atelier/filing.ts). */
export const UNCONFIRMED_MS = 8000;
const IDLE: SaveState = { status: 'idle' };
const SAVING: SaveState = { status: 'saving' };

/** The same save built again on a newer set (#185, two editors at once): only this editor's change applied onto `newer`. */
export type SaveAgain = (newer: Projects) => { next: Projects; confirm: (p: Projects) => boolean };

/** `timer` null once timed out: the broadcast is still listened for until `reset`. `again`: the save can be rebuilt; `from`, the set
 *  it was built on; `stale`, refused as built on an older set and waiting for the newer one; `retried`, rebuilt once already. */
interface Waiting {
  confirm: (p: Projects) => boolean; onDone: () => void; timer: ReturnType<typeof setTimeout> | null;
  again?: SaveAgain; from: Projects | null; stale: boolean; retried: boolean;
}

const refusalOf = (e: unknown): SaveRefusal => {
  const name = e instanceof Error ? e.name : '';
  return name === 'DaemonOffline' ? 'offline' : name === 'DaemonOutdated' ? 'outdated' : 'invalid';
};

/** Nothing optimistic: `send` calls `setProjects(next)`, then waits for a `projects` state that `confirm` accepts (the current one,
 *  checked at once, then each broadcast), and only then calls `onDone`. A refusal is named from the error (`DaemonOffline` → offline,
 *  `DaemonOutdated` → outdated, any other, zod's included → invalid), UNCONFIRMED_MS of silence is `timeout`. A confirmation that
 *  comes after the timeout still ends the save (the editor is still open). One send at a time while saving; a timed out one may be
 *  sent again, and the new send replaces it (also when it is refused at once). After `reset` (or unmounting), nothing that arrives
 *  counts. `confirming`: this render's `projects` holds what is being waited for (the wait ends in the effect right after).
 *  #185, two editors at once: a send given `again` names the set it was built on (`from`); the daemon refuses it with `stale` when
 *  its set changed since, and its newer set arrives first. The save is then built again once on that newer set and sent; a second
 *  `stale` is the « invalid » refusal (no loop). A send without `again` is sent as before, the last set winning. */
export function useProjectSave(fleet: Pick<Fleet, 'setProjects'>, projects: Projects | null, onMessage?: Listen): { state: SaveState; confirming: boolean; send(next: Projects, confirm: (p: Projects) => boolean, onDone: () => void, again?: SaveAgain): void; reset(): void } {
  const [state, setState] = useState<SaveState>(IDLE);
  // A synchronous mirror of the send in flight: two Ctrl ↵ in the same frame see the first one before React renders again.
  const waiting = useRef<Waiting | null>(null);
  const drop = () => {
    if (waiting.current?.timer) clearTimeout(waiting.current.timer);
    waiting.current = null;
  };
  // The state at the time of a send: the broadcast that holds the change may already be there.
  const current = useRef(projects);
  current.current = projects;
  useEffect(() => drop, []);

  const expire = (w: Waiting) => setTimeout(() => {
    if (waiting.current !== w) return;
    w.timer = null;
    setState({ status: 'refused', reason: 'timeout' });
  }, UNCONFIRMED_MS);

  // A stale save, once the newer set is here: built again on it and sent, its wait started over.
  const resend = (w: Waiting) => {
    const newer = current.current;
    if (!w.stale || !w.again || newer === null || newer === w.from) return;
    w.stale = false; w.retried = true; w.from = newer;
    const { next, confirm } = w.again(newer);
    w.confirm = confirm;
    try {
      fleet.setProjects(next, { from: newer });
    } catch (e) {
      drop();
      setState({ status: 'refused', reason: refusalOf(e) });
      return;
    }
    if (w.timer) clearTimeout(w.timer);
    w.timer = expire(w);
    if (confirm(newer)) { drop(); setState(IDLE); w.onDone(); }
  };

  const send = useCallback((next: Projects, confirm: (p: Projects) => boolean, onDone: () => void, again?: SaveAgain) => {
    if (waiting.current?.timer) return;
    const from = current.current;
    try {
      if (again) fleet.setProjects(next, { from });
      else fleet.setProjects(next);
    } catch (e) {
      drop();
      setState({ status: 'refused', reason: refusalOf(e) });
      return;
    }
    const w: Waiting = { confirm, onDone, timer: null, ...(again ? { again } : {}), from, stale: false, retried: false };
    w.timer = expire(w);
    drop();
    if (current.current !== null && confirm(current.current)) { clearTimeout(w.timer!); setState(IDLE); onDone(); return; }
    waiting.current = w;
    setState(SAVING);
  }, [fleet]);

  // Each broadcast: the one that holds what was sent ends the wait.
  useEffect(() => {
    const w = waiting.current;
    if (w?.stale) { resend(w); return; }
    if (!w || projects === null || !w.confirm(projects)) return;
    drop();
    setState(IDLE);
    w.onDone();
  }, [projects]);

  // The daemon's refusal of the send in flight (issue #2): it says so at once instead of waiting for the timeout. Only the projects'
  // own request counts (its `id`, the project, is qualified by the fleet as a session's: not compared).
  useEffect(() => onMessage?.(m => {
    if (m.type !== 'error' || m.request !== 'projects.set' || !waiting.current) return;
    const w = waiting.current;
    // Built on an older set: once again on the newer one, which came first on the same link (or comes with the next render).
    if (m.code === 'stale' && w.again && !w.retried) { w.stale = true; resend(w); return; }
    drop();
    setState({ status: 'refused', reason: m.code === 'folder_required' || m.code === 'last_folder' ? m.code : 'invalid' });
  }), [onMessage]);

  const reset = useCallback(() => {
    drop();
    setState(s => (s.status === 'idle' ? s : IDLE));
  }, []);

  const confirming = waiting.current !== null && projects !== null && waiting.current.confirm(projects);
  return { state, confirming, send, reset };
}
