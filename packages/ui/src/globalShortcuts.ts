/**
 * The shortcuts the island registers across Windows, and how Ledge Desktop and the island speak of them (mockup
 * docs/mockups/ledge-shortcuts.md). The two windows share one origin, so they speak through localStorage: the island
 * publishes what it holds (`ledge.shortcuts`); before saving a new reopen combination, Ledge Desktop asks the island to try it
 * with Windows (`desktop.shortcut.try`) and the island answers (`ledge.shortcut.tried`). A shortcut is stored as Settings
 * records it: `Ctrl Win Alt Shift K`, the modifiers in that order, then the key.
 */

/** The two combinations that are not settings: Ledge Desktop's new session and the island's theme. */
export const FIXED_SHORTCUTS = { newSession: 'Ctrl Alt N', theme: 'Ctrl Alt T' } as const;
export type GlobalShortcut = 'reopen' | 'newSession' | 'theme';
/** What the island holds for one shortcut: its combination, and whether Windows let it register it. */
export interface ShortcutState { keys: string; active: boolean }
export type ShortcutsStatus = Record<GlobalShortcut, ShortcutState>;

export const SHORTCUTS_STATUS_KEY = 'ledge.shortcuts';
export const SHORTCUT_TRY_KEY = 'desktop.shortcut.try';
export const SHORTCUT_TRIED_KEY = 'ledge.shortcut.tried';
/** Ledge Desktop asks: can Windows give the island `keys`? `id` pairs the answer with its question. */
export interface ShortcutTry { id: string; keys: string }
/** The island answers: it holds `keys` now (`ok`), beside the old combination until the setting changes, or Windows refused. */
export interface ShortcutTried { id: string; keys: string; ok: boolean }

const MODIFIERS: Record<string, string> = { Ctrl: 'Ctrl', Win: 'Super', Alt: 'Alt', Shift: 'Shift' };
/** The keys the plugin's accelerator names (global-hotkey's parse_key), as Settings records them. */
const NAMED = new Set(['Space', 'Tab', 'Enter', 'Backspace', 'Delete', 'Insert', 'Home', 'End', 'PageUp', 'PageDown', 'Pause',
  'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight']);
const PUNCTUATION = new Set(['`', '\\', '[', ']', ',', '=', '-', '.', "'", ';', '/']);

/** Whether Windows can take `key` as a global shortcut's key: a letter, a digit, F1 to F24, a named key or plain punctuation. */
export function registrableKey(key: string): boolean {
  return /^[A-Z0-9]$/.test(key) || /^F([1-9]|1\d|2[0-4])$/.test(key) || NAMED.has(key) || PUNCTUATION.has(key);
}

/** A stored shortcut (`Ctrl Win Alt Shift K`) as the accelerator the plugin registers (`Ctrl+Super+Alt+Shift+K`); null when it has
 *  no modifier or Windows cannot take its key. */
export function toAccelerator(stored: string): string | null {
  const parts = stored.split(' ').filter(Boolean);
  const key = parts.at(-1);
  const mods = parts.slice(0, -1);
  if (!key || mods.length === 0 || !mods.every(m => m in MODIFIERS) || !registrableKey(key)) return null;
  return [...mods.map(m => MODIFIERS[m]!), key].join('+');
}

const parse = <T,>(raw: string | null, ok: (v: unknown) => v is T): T | null => {
  try { const v: unknown = JSON.parse(raw ?? 'null'); return ok(v) ? v : null; } catch { return null; }
};
const isState = (v: unknown): v is ShortcutState =>
  !!v && typeof v === 'object' && typeof (v as ShortcutState).keys === 'string' && typeof (v as ShortcutState).active === 'boolean';
const isStatus = (v: unknown): v is ShortcutsStatus =>
  !!v && typeof v === 'object' && (['reopen', 'newSession', 'theme'] as const).every(k => isState((v as ShortcutsStatus)[k]));
const isTry = (v: unknown): v is ShortcutTry => !!v && typeof v === 'object' && typeof (v as ShortcutTry).id === 'string' && typeof (v as ShortcutTry).keys === 'string';
const isTried = (v: unknown): v is ShortcutTried => isTry(v) && typeof (v as ShortcutTried).ok === 'boolean';

export const parseShortcutsStatus = (raw: string | null): ShortcutsStatus | null => parse(raw, isStatus);
export const parseShortcutTry = (raw: string | null): ShortcutTry | null => parse(raw, isTry);
export const parseShortcutTried = (raw: string | null): ShortcutTried | null => parse(raw, isTried);
