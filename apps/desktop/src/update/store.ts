import { useSyncExternalStore } from 'react';
import { appVersion, nativeUpdates, type NativeUpdate, type UpdateBridge } from './bridge';
import { keepNotes } from './notes';

export type UpdatePhase =
  | { kind: 'idle' }
  | { kind: 'checking' }
  | { kind: 'current' }
  | { kind: 'available'; version: string; notes: string }
  | { kind: 'installing'; version: string; percent: number | null }
  | { kind: 'failed'; during: 'check' | 'install' };
export interface UpdateSnapshot { phase: UpdatePhase; auto: boolean; checkedAt: number | null; app: string | null; latest: string | null }
export interface UpdaterDeps {
  /** The native updater; `null` outside the app. */
  bridge?: () => Promise<UpdateBridge | null>;
  version?: () => Promise<string | null>;
}
export interface Updater {
  get(): UpdateSnapshot; subscribe(fn: () => void): () => void;
  start(): Promise<void>; check(): Promise<void>; install(): Promise<void>; setAuto(on: boolean): void; stop(): void;
}
/** The version waiting for the user while the phase is `available` or `installing`, absent otherwise: the notch reads it. */
export const UPDATE_AVAILABLE_KEY = 'desktop.update.available';

const get = (k: string) => { try { return localStorage.getItem(k); } catch { return null; } };
const set = (k: string, v: string | null) => { try { if (v === null) localStorage.removeItem(k); else localStorage.setItem(k, v); } catch { /* in-memory only */ } };
const loadCheckedAt = () => { const v = Number(get('desktop.update.checkedAt')); return Number.isFinite(v) && v > 0 ? v : null; };

/** Rust's state in the views' words. A download being verified reads as the check it belongs to: « available » is said
 *  only once the installer is downloaded and verified (kl-ledge/berth ADR 0014). */
export function phaseOf(n: NativeUpdate): UpdatePhase {
  switch (n.state) {
    case 'checking': case 'downloading': return { kind: 'checking' };
    case 'upToDate': return { kind: 'current' };
    case 'ready': return { kind: 'available', version: n.version, notes: n.notes };
    case 'installing': return { kind: 'installing', version: n.version, percent: null };
    case 'failed': return { kind: 'failed', during: n.during };
    default: return { kind: 'idle' };
  }
}
const latestOf = (n: NativeUpdate): string | null => ('version' in n ? n.version : null);

/**
 * Desktop's updater as the views see it. Rust drives it (src-tauri/src/update.rs): first check two minutes after start,
 * then every six hours, retries after 5 min / 30 min / 6 h, the newer installer downloaded and verified in the background,
 * and an install **only** on `install()`, i.e. the user's click. The automatic-check switch is kept here
 * (`desktop.update.auto`) and handed to Rust at start. Never throws.
 */
export function createUpdater(deps: UpdaterDeps = {}): Updater {
  let snap: UpdateSnapshot = { phase: { kind: 'idle' }, auto: get('desktop.update.auto') !== '0', checkedAt: loadCheckedAt(), app: null, latest: null };
  let native: UpdateBridge | null = null;
  let started = false;
  let unlisten = () => {};
  const listeners = new Set<() => void>();
  const put = (patch: Partial<UpdateSnapshot>) => {
    snap = { ...snap, ...patch };
    const p = snap.phase;
    set(UPDATE_AVAILABLE_KEY, p.kind === 'available' || p.kind === 'installing' ? p.version : null);
    for (const fn of [...listeners]) fn();
  };
  const take = (n: NativeUpdate) => {
    if (n.checkedAt !== null) set('desktop.update.checkedAt', String(n.checkedAt));
    put({ phase: phaseOf(n), latest: latestOf(n), checkedAt: n.checkedAt ?? snap.checkedAt });
  };

  return {
    get: () => snap,
    subscribe(fn) { listeners.add(fn); return () => { listeners.delete(fn); }; },
    async start() {
      if (started) return;
      started = true;
      set('desktop.update.attempted', null);   // lot 3's silent install marker: no longer used
      const app = await (deps.version ?? appVersion)().catch(() => null);
      put({ app });
      native = await (deps.bridge ?? nativeUpdates)().catch(() => null);
      if (!native) return;
      unlisten = await native.listen(take).catch(() => () => {});
      await native.setAuto(snap.auto).catch(() => {});
      const now = await native.state().catch(() => null);
      if (now) take(now);
    },
    async check() {
      // Outside the app there is no feed: say so as a check that found nothing.
      if (!native) { put({ phase: { kind: 'current' } }); return; }
      await native.check().catch(() => put({ phase: { kind: 'failed', during: 'check' } }));
    },
    async install() {
      const p = snap.phase;
      if (p.kind !== 'available' || !native) return;
      if (snap.app) set('desktop.update.from', snap.app);
      keepNotes(p.version, p.notes);
      await native.install().catch(() => put({ phase: { kind: 'failed', during: 'install' } }));
    },
    setAuto(on) {
      set('desktop.update.auto', on ? '1' : '0');
      put({ auto: on });
      void native?.setAuto(on).catch(() => {});
    },
    stop() { unlisten(); unlisten = () => {}; }
  };
}

/** The app's updater, started by `main.tsx`. */
export const updater = createUpdater();
export const useUpdate = (u: Updater = updater): UpdateSnapshot => useSyncExternalStore(u.subscribe, u.get, u.get);
/** The ⚙ button's pip: a newer Desktop waits for the user's click. */
export const updateReady = (s: UpdateSnapshot): boolean => s.phase.kind === 'available';
