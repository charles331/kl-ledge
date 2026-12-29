import { useSyncExternalStore } from 'react';
import { isArchived, type BrowserDialog, type BrowserHand, type BrowserLive, type DaemonInfo, type Recent, type ServerMessage, type Session, type ThreadItem } from '@ledge/protocol';
import type { DaemonClient, DaemonStatus } from './client';

/** A daemon `error` reply; `seq` tells two identical messages apart. */
export interface DaemonError { id?: string; message: string; seq: number; /** Le type du message refusé, quand le daemon le dit. */ request?: string; /** NOTE_NOT_TYPED… */ code?: string }
/** How many errors the store remembers. */
export const ERRORS_KEPT = 20;
/** The daemon's last `session.launched` answer (to this client's `session.launch`); `seq` tells two apart. */
export interface Launched { id: string; seq: number }
export interface DaemonState {
  /** The live sessions (archived ones excluded). */
  sessions: Session[];
  /** The archived sessions, most recently archived first. */
  archived: Session[]; byId: Map<string, Session>; status: DaemonStatus; previews: Map<string, string[]>; lastError: DaemonError | null;
  /** Les ERRORS_KEPT derniers `error`, du plus ancien au plus récent; `lastError` est le dernier. */
  errors: readonly DaemonError[];
  /** Native tracking: the threads received so far, by session (asked for when a session opens). */
  threads: Map<string, ThreadItem[]>;
  /** The agent's browser by session (browser.live), the ones whose state is not `none`. */
  browsers: Map<string, BrowserLive>;
  /** Who has the hand on a session's page (browser.hand): `you` or `other`, the sessions whose hand is held; none: absent. */
  hands: Map<string, BrowserHand>;
  /** The page's open dialog (browser.dialog), only while this front has the hand. */
  dialogs: Map<string, BrowserDialog>;
  /** The folders of past sessions, most recent first (the launch form's suggestions). */
  recents: Recent[];
  /** The command that runs `ledge` inside WSL, from the snapshot; null until known. */
  launcher: string[] | null;
  lastLaunched: Launched | null;
  lastListing: FolderListing | null;
  /** The daemon's version and install mode, from the last snapshot; null when it does not report them. */
  daemon: DaemonInfo | null;
  /** How many snapshots arrived (one per connection), so a reconnect after a restart is detectable. */
  snapshotSeq: number;
  /** The daemon's last update.progress / update.failed message; `seq` tells two identical ones apart. */
  lastUpdate: { msg: Extract<ServerMessage, { type: 'update.progress' | 'update.failed' }>; seq: number } | null;
}
/** The daemon's last `folder.listing` answer (to this client's `folder.list` or `folder.create`); `seq` tells two apart. */
export type FolderListing = Omit<Extract<ServerMessage, { type: 'folder.listing' }>, 'type'> & { seq: number };
const empty = (): DaemonState => ({ sessions: [], archived: [], byId: new Map(), status: 'connecting', previews: new Map(), threads: new Map(), browsers: new Map(), hands: new Map(), dialogs: new Map(), lastError: null, errors: [], recents: [], launcher: null, lastLaunched: null, lastListing: null, daemon: null, snapshotSeq: 0, lastUpdate: null });
const archivedOf = (m: Map<string, Session>) => [...m.values()].filter(isArchived).sort((a, b) => (b.archivedAt ?? '').localeCompare(a.archivedAt ?? '') || a.id.localeCompare(b.id));
let state: DaemonState = empty();
const subs = new Set<() => void>();
const emit = () => subs.forEach(f => f());
const sorted = (m: Map<string, Session>) => [...m.values()].filter(s => !isArchived(s)).sort((a, b) => a.startedAt.localeCompare(b.startedAt) || a.id.localeCompare(b.id));
/** The session lists that follow a new `byId`. */
const sessionsOf = (byId: Map<string, Session>) => ({ byId, sessions: sorted(byId), archived: archivedOf(byId) });
/** The most items a thread keeps, the daemon's own cap (packages/ledge history.ts MAX_ITEMS): a session followed all day no longer
 *  grows past what reopening it would show, which made a long thread heavy to draw and to update (#126). */
export const THREAD_MAX = 400;

/** The map without `id`, the same one when it does not hold it. */
const without = <V>(m: Map<string, V>, id: string): Map<string, V> => { if (!m.has(id)) return m; const next = new Map(m); next.delete(id); return next; };

export const daemonStore = {
  getState: () => state,
  subscribe(fn: () => void) { subs.add(fn); return () => { subs.delete(fn); }; },
  setStatus(status: DaemonStatus) { state = { ...state, status }; emit(); },
  reset() { state = empty(); emit(); },
  apply(m: ServerMessage) {
    // The browser's frames (up to ≈ 11 a second) and the answer to « Activer le direct » go to whoever listens for them, never through the state.
    if (m.type === 'browser.frame' || m.type === 'browser.enabled') return;
    if (m.type === 'error') {
      const e: DaemonError = { id: m.id, message: m.message, seq: (state.lastError?.seq ?? 0) + 1, ...(m.request ? { request: m.request } : {}), ...(m.code ? { code: m.code } : {}) };
      state = { ...state, lastError: e, errors: [...state.errors, e].slice(-ERRORS_KEPT) }; emit(); return;
    }
    if (m.type === 'session.launched') { state = { ...state, lastLaunched: { id: m.id, seq: (state.lastLaunched?.seq ?? 0) + 1 } }; emit(); return; }
    if (m.type === 'folder.listing') { const { type: _, ...l } = m; state = { ...state, lastListing: { ...l, seq: (state.lastListing?.seq ?? 0) + 1 } }; emit(); return; }
    if (m.type === 'update.progress' || m.type === 'update.failed') { state = { ...state, lastUpdate: { msg: m, seq: (state.lastUpdate?.seq ?? 0) + 1 } }; emit(); return; }
    if (m.type === 'recents') { state = { ...state, recents: m.recents }; emit(); return; }
    // Only what the message touches gets a new identity (#126): a preview, a thread item or a browser leaves `sessions`,
    // `archived` and the other maps as they were, so whoever reads only those (the shell, its memos) is left alone.
    switch (m.type) {
      case 'snapshot': {
        const byId = new Map<string, Session>(); for (const s of m.sessions) byId.set(s.id, s);
        const previews = new Map(state.previews); for (const id of previews.keys()) if (!byId.has(id)) previews.delete(id);
        // A session frozen by keepStale (spec 2026-10-14 §6) keeps the thread already received: its machine cannot be
        // asked again, and Desktop reads it while it is offline. Every other thread is asked again after a snapshot.
        const threads = new Map(state.threads); for (const id of [...threads.keys()]) if (!byId.get(id)?.offline) threads.delete(id);
        // The daemon (and the fleet after each snapshot it publishes) sends again every browser that is not `none`.
        state = { ...state, ...sessionsOf(byId), previews, threads, browsers: new Map(), hands: new Map(), dialogs: new Map(), recents: m.recents ?? [], launcher: m.launcher ?? null, daemon: m.daemon ?? null, snapshotSeq: state.snapshotSeq + 1 };
        break;
      }
      case 'session.updated': { const byId = new Map(state.byId); byId.set(m.session.id, m.session); state = { ...state, ...sessionsOf(byId) }; break; }
      case 'session.removed': {
        const byId = new Map(state.byId); byId.delete(m.id);
        state = { ...state, ...sessionsOf(byId), previews: without(state.previews, m.id), threads: without(state.threads, m.id), browsers: without(state.browsers, m.id), hands: without(state.hands, m.id), dialogs: without(state.dialogs, m.id) };
        break;
      }
      case 'browser.live': {
        const browsers = new Map(state.browsers);
        if (m.state === 'none') browsers.delete(m.id); else browsers.set(m.id, m);
        state = { ...state, browsers };
        break;
      }
      // The daemon (and the fleet after each snapshot it publishes) sends again every hand held and the holder's dialog.
      case 'browser.hand': {
        const hands = new Map(state.hands);
        if (m.holder === 'none') hands.delete(m.id); else hands.set(m.id, m);
        state = { ...state, hands, ...(m.holder !== 'you' ? { dialogs: without(state.dialogs, m.id) } : {}) };
        break;
      }
      case 'browser.dialog': state = { ...state, dialogs: m.closed ? without(state.dialogs, m.id) : new Map(state.dialogs).set(m.id, m) }; break;
      case 'session.preview': state = { ...state, previews: new Map(state.previews).set(m.id, m.lines) }; break;
      case 'session.thread': state = { ...state, threads: new Map(state.threads).set(m.id, m.items) }; break;
      case 'session.thread.item': {
        const cur = state.threads.get(m.id);
        if (!cur) return;
        const at = cur.findIndex(i => i.id === m.item.id);
        const next = at >= 0 ? cur.map((i, k) => (k === at ? m.item : i)) : [...cur, m.item];
        state = { ...state, threads: new Map(state.threads).set(m.id, next.length > THREAD_MAX ? next.slice(next.length - THREAD_MAX) : next) };
        break;
      }
      // Every other message (machines, projects, usage…) is read elsewhere: the state has nothing new to tell.
      default: state = { ...state }; break;
    }
    emit();
  }
};

export function attachClient(client: DaemonClient): () => void {
  const a = client.onMessage(m => daemonStore.apply(m));
  const b = client.onStatus(s => daemonStore.setStatus(s));
  return () => { a(); b(); };
}
export const useDaemon = (): DaemonState => useSyncExternalStore(daemonStore.subscribe, daemonStore.getState, daemonStore.getState);
/** One part of the daemon's state, the component rendered again only when that part changes (#126): `select` returns
 *  something the store already holds (a map, an entry of one, a primitive), never a new object. */
export function useDaemonSelector<T>(select: (s: DaemonState) => T): T {
  const get = () => select(daemonStore.getState());
  return useSyncExternalStore(daemonStore.subscribe, get, get);
}
