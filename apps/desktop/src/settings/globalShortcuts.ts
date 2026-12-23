import { useSyncExternalStore } from 'react';
import {
  FIXED_SHORTCUTS, parseShortcutsStatus, parseShortcutTried, SHORTCUT_TRIED_KEY, SHORTCUT_TRY_KEY, SHORTCUTS_STATUS_KEY,
  type GlobalShortcut, type ShortcutsStatus
} from '@ledge/ui/globalShortcuts';
import type { Messages } from '../i18n/messages';

/** How long Settings waits for the island to answer a try before it says the island did not (mockup complement, state 7 bis). */
export const TRY_WAIT_MS = 3000;

let cache: { raw: string | null; status: ShortcutsStatus | null } = { raw: null, status: null };
const read = (): ShortcutsStatus | null => {
  let raw: string | null = null;
  try { raw = localStorage.getItem(SHORTCUTS_STATUS_KEY); } catch { /* storage unavailable */ }
  if (raw !== cache.raw) cache = { raw, status: parseShortcutsStatus(raw) };
  return cache.status;
};
const subscribe = (fn: () => void) => {
  const h = (e: StorageEvent) => { if (e.key === SHORTCUTS_STATUS_KEY || e.key === null) fn(); };
  window.addEventListener('storage', h);
  return () => window.removeEventListener('storage', h);
};

/** What the island holds across Windows, as it publishes it (null before it ever did: nothing is said not active). */
export function useShortcutsStatus(): ShortcutsStatus | null {
  return useSyncExternalStore(subscribe, read, read);
}

/** Whether `name` is said not active: the island published it refused, for the combination Settings shows (`keys`). */
export function inactive(status: ShortcutsStatus | null, name: GlobalShortcut, keys: string): boolean {
  const s = status?.[name];
  return !!s && s.keys === keys && !s.active;
}

export type TryOutcome = 'ok' | 'taken' | 'silent';
/**
 * Asks the island to try `keys` with Windows before Settings saves them: `ok` when Windows gave them (the island holds them beside
 * the old ones until the setting comes), `taken` when it refused, `silent` when the island did not answer within `waitMs`.
 */
export function tryShortcut(keys: string, waitMs = TRY_WAIT_MS): Promise<TryOutcome> {
  const id = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
  return new Promise(resolve => {
    const done = (o: TryOutcome) => { clearTimeout(timer); window.removeEventListener('storage', onAnswer); resolve(o); };
    const onAnswer = (e: StorageEvent) => {
      if (e.key !== SHORTCUT_TRIED_KEY) return;
      const a = parseShortcutTried(e.newValue);
      if (a?.id === id) done(a.ok ? 'ok' : 'taken');
    };
    const timer = setTimeout(() => done('silent'), waitMs);
    window.addEventListener('storage', onAnswer);
    try { localStorage.setItem(SHORTCUT_TRY_KEY, JSON.stringify({ id, keys })); } catch { done('silent'); }
  });
}

type Rows = Messages['shortcuts']['rows'];
/** Ledge Desktop's own key combinations, as Settings records a combination, by the row of « Raccourcis clavier » that shows them
 *  (`rows` or `ide`, at its index: the two catalogues keep the same order). */
const DESKTOP_KEYS: readonly [list: 'rows' | 'ide', index: number, combos: readonly string[]][] = [
  ['rows', 0, ['Ctrl K', 'Win K']],
  ['rows', 1, ['Ctrl ,']],
  ['rows', 2, ['1', '2', '3', '4', '5', '6', '7', '8', '9'].map(d => `Alt ${d}`)],
  ['rows', 3, ['Alt ArrowLeft', 'Alt ArrowRight']],
  ['rows', 7, ['Alt ArrowUp', 'Alt ArrowDown']],
  ['rows', 8, ['Alt Home']],
  ['rows', 11, ['Ctrl Shift E']],
  ['ide', 0, ['Ctrl W']],
  ['ide', 1, ['Ctrl Shift T']],
  ['ide', 2, ['Ctrl Tab', 'Ctrl Shift Tab']],
  ['ide', 3, ['Ctrl PageDown', 'Ctrl PageUp']],
  ['ide', 4, ['1', '2', '3', '4', '5', '6', '7', '8', '9'].map(d => `Ctrl ${d}`)],
  ['ide', 5, ['Ctrl Shift `']],
  ['ide', 6, ['Ctrl Alt ArrowLeft', 'Ctrl Alt ArrowRight']],
  ['ide', 7, ['Ctrl Alt ArrowUp', 'Ctrl Alt ArrowDown']],
  ['ide', 8, ['Ctrl \\']],
  ['ide', 9, ['Ctrl B']],
  ['ide', 10, ['Ctrl J']],
  ['ide', 11, ['Ctrl /']]
];

/** The label of the row that already uses `combo` in Ledge (a fixed global shortcut, or a key of Ledge Desktop), as « Raccourcis
 *  clavier » shows it; null when Ledge does not use it. */
export function takenByLedge(combo: string, t: Messages): string | null {
  const g = t.settings.shortcuts.globalRows;
  if (combo === FIXED_SHORTCUTS.newSession) return g.newSession;
  if (combo === FIXED_SHORTCUTS.theme) return g.theme;
  const hit = DESKTOP_KEYS.find(([, , combos]) => combos.includes(combo));
  if (!hit) return null;
  const rows: Rows = hit[0] === 'rows' ? t.shortcuts.rows : t.shortcuts.ide.rows;
  return rows[hit[1]]?.[1] ?? null;
}
/** For the test that holds the table to the catalogue: each entry's row key, as the catalogue shows it. */
export const desktopKeyRows = (t: Messages) => DESKTOP_KEYS.map(([list, i, combos]) => ({ combos, shown: (list === 'rows' ? t.shortcuts.rows : t.shortcuts.ide.rows)[i]?.[0] }));
