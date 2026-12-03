import { useEffect, useRef } from 'react';
import { parseShortcutTry, SHORTCUT_TRIED_KEY, SHORTCUT_TRY_KEY, SHORTCUTS_STATUS_KEY, type ShortcutTried } from '@ledge/ui/globalShortcuts';
import { registerGlobal } from './tauri/bridge';
import { createGlobalShortcuts, type GlobalShortcuts, type Register, type ShortcutHandlers } from './shortcuts';

const write = (key: string, value: unknown) => { try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* storage unavailable */ } };

/**
 * The island's shortcuts across Windows, for as long as it runs: Ctrl Alt N, Ctrl Alt T and `reopen` (the setting, applied as it
 * changes). What it holds goes to Ledge Desktop through the shared storage (`ledge.shortcuts`), and it answers Desktop's tries
 * (`desktop.shortcut.try` → `ledge.shortcut.tried`), which reach this window as `storage` events.
 */
export function useGlobalShortcuts(reopen: string, handlers: ShortcutHandlers, register: Register = registerGlobal): void {
  const live = useRef(handlers);
  live.current = handlers;
  const ctl = useRef<GlobalShortcuts | null>(null);
  const started = useRef<Promise<void> | null>(null);
  /** The previous controller's closing, while Windows has not let its keys go: React cannot await a cleanup, so the next controller
   *  (the effect run again, as StrictMode does) waits for it before asking for the same keys. */
  const closing = useRef<Promise<void> | null>(null);

  useEffect(() => {
    const c = createGlobalShortcuts(register, {
      reopen: () => live.current.reopen(), newSession: () => live.current.newSession(), theme: () => live.current.theme()
    }, s => write(SHORTCUTS_STATUS_KEY, s));
    ctl.current = c;
    const before = closing.current;
    // With nothing closing, the keys are asked of Windows in this very turn, as the island loads.
    started.current = before ? before.then(() => c.start(reopen)) : c.start(reopen);
    const onStorage = (e: StorageEvent) => {
      if (e.key !== SHORTCUT_TRY_KEY) return;
      const ask = parseShortcutTry(e.newValue);
      if (!ask) return;
      void (started.current ?? Promise.resolve()).then(() => c.tryReopen(ask.keys)).then(ok => {
        write(SHORTCUT_TRIED_KEY, { id: ask.id, keys: ask.keys, ok } satisfies ShortcutTried);
      });
    };
    window.addEventListener('storage', onStorage);
    return () => {
      window.removeEventListener('storage', onStorage);
      ctl.current = null;
      // This closing ends only once the one before it has too: a controller that never started still waits for it, so the chain
      // holds however many times the effect runs again before Windows answers.
      const closed: Promise<void> = Promise.all([before, c.dispose()]).then(() => { if (closing.current === closed) closing.current = null; });
      closing.current = closed;
    };
    // The controller lives as long as the island; the setting's changes go through setReopen below.
  }, [register]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const c = ctl.current;
    if (!c) return;
    void (started.current ?? Promise.resolve()).then(() => c.setReopen(reopen));
  }, [reopen]);
}
