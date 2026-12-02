import { FIXED_SHORTCUTS, toAccelerator, type ShortcutsStatus } from '@ledge/ui/globalShortcuts';

/** Registers an accelerator across Windows; resolves with its release, rejects when Windows refused it (bridge.ts registerGlobal). */
export type Register = (accel: string, fn: () => void) => Promise<() => void>;
export interface ShortcutHandlers { reopen(): void; newSession(): void; theme(): void }

/** How long a combination Ledge Desktop had the island try stays held while its setting does not come (then it is released). */
export const TRY_HOLD_MS = 15_000;

/**
 * The island's shortcuts across Windows (mockup docs/mockups/ledge-shortcuts.md): Ctrl Alt N and Ctrl Alt T, fixed, and the reopen
 * shortcut Settings sets. A new reopen combination is registered before the old one is released, so one of them always works;
 * Ledge Desktop has it tried first (`tryReopen`), and the setting that follows only swaps it in. Every change is published
 * (`publish`), for Settings to say which shortcut is not active.
 */
export function createGlobalShortcuts(register: Register, handlers: ShortcutHandlers, publish: (s: ShortcutsStatus) => void, holdMs = TRY_HOLD_MS) {
  const status: ShortcutsStatus = {
    reopen: { keys: '', active: false },
    newSession: { keys: FIXED_SHORTCUTS.newSession, active: false },
    theme: { keys: FIXED_SHORTCUTS.theme, active: false }
  };
  /** Reopen combinations held now, by stored keys: the current one, and one being tried. */
  const held = new Map<string, () => void>();
  const tried = new Map<string, ReturnType<typeof setTimeout>>();
  const fixed: (() => void)[] = [];
  let disposed = false;
  /** The reopen combination held and in effect (null until Windows gave one), and the setting's (`wanted`), which differs while
   *  Windows refuses it: the held one keeps working, and is the one released when a later setting is given. */
  let current: string | null = null;
  let wanted = '';
  /** Every change to the reopen registrations, a setting or a try, runs in turn: two never overlap, so the last setting wins. With
   *  none running, a change starts at once (the shortcut is asked of Windows in the same turn as the island's start). */
  let tail: Promise<unknown> | null = null;
  const inTurn = <T,>(job: () => Promise<T>): Promise<T> => {
    const run = tail ? tail.then(job, job) : job();
    const settled = run.catch(() => {});
    tail = settled;
    void settled.then(() => { if (tail === settled) tail = null; });
    return run;
  };
  const say = () => { if (!disposed) publish({ reopen: { ...status.reopen }, newSession: { ...status.newSession }, theme: { ...status.theme } }); };

  /** Registers `keys` for reopening; true when Windows gave them (or they were held already). */
  async function hold(keys: string): Promise<boolean> {
    if (held.has(keys)) return true;
    const accel = toAccelerator(keys);
    if (!accel) return false;
    try {
      const release = await register(accel, () => handlers.reopen());
      if (disposed) { release(); return false; }
      held.set(keys, release);
      return true;
    } catch { return false; }
  }
  function release(keys: string): void {
    held.get(keys)?.();
    held.delete(keys);
    const t = tried.get(keys);
    if (t) { clearTimeout(t); tried.delete(keys); }
  }
  /** Releases `keys` unless they are in effect, the setting's, or a try still waiting for its setting. */
  const drop = (keys: string) => { if (keys !== current && keys !== wanted && !tried.has(keys)) release(keys); };

  return {
    /** Ctrl Alt N, Ctrl Alt T and the reopen shortcut at startup; one Windows refuses is published as not active. */
    async start(reopen: string): Promise<void> {
      // All three are asked for at once: a key pressed right after the island loads already finds them.
      const fixedDone = ([['newSession', () => handlers.newSession()], ['theme', () => handlers.theme()]] as const).map(async ([name, fn]) => {
        try {
          const off = await register(toAccelerator(status[name].keys)!, fn);
          if (disposed) off(); else { fixed.push(off); status[name].active = true; }
        } catch { status[name].active = false; }
      });
      await Promise.all([...fixedDone, this.setReopen(reopen)]);
      say();
    },
    /** The setting's combination: registered (or kept, if it was tried), then the one in effect is released. Refused, the one in
     *  effect stays held and the setting's is published as not active. A setting overtaken by a newer one while Windows answered is
     *  dropped, its keys released. */
    setReopen(keys: string): Promise<void> {
      wanted = keys;
      return inTurn(async () => {
        if (disposed || keys !== wanted) return;
        const ok = keys === current || await hold(keys);
        if (disposed) return;
        const t = tried.get(keys);
        if (t) { clearTimeout(t); tried.delete(keys); }
        if (keys !== wanted) { drop(keys); return; }
        if (ok && current !== keys) { const old = current; current = keys; if (old) release(old); }
        status.reopen = { keys, active: ok };
        say();
      });
    },
    /** Ledge Desktop's question before it saves `keys`: can Windows give them? Given, they stay held beside the one in effect until the
     *  setting comes, or `holdMs` without it. */
    tryReopen(keys: string): Promise<boolean> {
      return inTurn(async () => {
        if (keys === current) return true;
        const wasHeld = held.has(keys);
        const ok = await hold(keys);
        if (ok && !wasHeld && keys !== wanted) tried.set(keys, setTimeout(() => { tried.delete(keys); drop(keys); }, holdMs));
        return ok;
      });
    },
    status: (): ShortcutsStatus => ({ reopen: { ...status.reopen }, newSession: { ...status.newSession }, theme: { ...status.theme } }),
    dispose(): void {
      disposed = true;
      for (const k of [...held.keys()]) release(k);
      fixed.splice(0).forEach(off => off());
    }
  };
}
export type GlobalShortcuts = ReturnType<typeof createGlobalShortcuts>;
