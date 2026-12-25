import { useCallback, useEffect, useRef, useState } from 'react';
import type { DaemonClient } from '@ledge/fleet';
import type { Mockup } from '@ledge/protocol';

/** A list that has not come by then is said not to come (as a document does). */
export const MOCKUPS_TIMEOUT_MS = 10_000;

export interface MockupsState {
  /** The list read (session first, then the project's most recent, or all of them with `all`); empty until it comes. */
  items: readonly Mockup[];
  /** The project's mockups left out (« Voir toutes »). */
  more: number;
  /** A list has come since the last ask (or the first one). */
  ready: boolean;
  /** Reads the list again (« Voir toutes » with `all`, a preview that got a 404). Resolves with what came, `null` without an answer. */
  reload(all?: boolean): Promise<readonly Mockup[] | null>;
}

let sequence = 0;

/** A session's mockups (`mockups.list` → `mockups.listing`, contract §4.2), read when `on` (its daemon announces `mockups`), when the
 *  daemon connects again, and on `reload`. `rev` changing (the thread grew) reads it again. An error, a daemon too old or a machine
 *  offline is an empty list: no tab (card 6). */
export function useSessionMockups(client: DaemonClient, sessionId: string, on: boolean, rev = 0, wantAll = false): MockupsState {
  const [state, setState] = useState<{ key: string; items: readonly Mockup[]; more: number; ready: boolean }>({ key: '', items: [], more: 0, ready: false });
  const all = useRef(wantAll);
  const waiting = useRef(new Map<string, (items: readonly Mockup[] | null) => void>());
  const key = `${sessionId}\n${on}`;

  const ask = useCallback((): Promise<readonly Mockup[] | null> => {
    if (!on || client.status() !== 'open') return Promise.resolve(null);
    const requestId = `mockups-${Date.now()}-${++sequence}`;
    client.send({ type: 'mockups.list', requestId, id: sessionId, ...(all.current ? { all: true as const } : {}) });
    return new Promise(done => {
      waiting.current.set(requestId, done);
      setTimeout(() => { if (waiting.current.delete(requestId)) done(null); }, MOCKUPS_TIMEOUT_MS);
    });
  }, [client, sessionId, on]);

  useEffect(() => {
    if (!on) { setState({ key, items: [], more: 0, ready: true }); return; }
    const offMessage = client.onMessage(m => {
      if (m.type !== 'mockups.listing') return;
      const done = waiting.current.get(m.requestId);
      if (!done) return;
      waiting.current.delete(m.requestId);
      const items = m.error ? [] : m.items;
      setState({ key, items, more: m.error ? 0 : m.more, ready: true });
      done(items);
    });
    const offStatus = client.onStatus(s => { if (s === 'open') void ask(); });
    void ask();
    return () => { offMessage(); offStatus(); waiting.current.clear(); };
  }, [client, key, on, ask]);

  useEffect(() => { if (rev > 0) void ask(); }, [rev, ask]);

  const reload = useCallback((wantAll?: boolean) => { if (wantAll !== undefined) all.current = wantAll; return ask(); }, [ask]);
  const mine = state.key === key;
  return { items: mine ? state.items : [], more: mine ? state.more : 0, ready: mine && state.ready, reload };
}
