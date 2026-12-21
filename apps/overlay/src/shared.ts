/**
 * What the notch reads from Ledge Desktop. The two windows share one origin, so Desktop's choices are its localStorage
 * keys; a write in Desktop's window reaches this one as a `storage` event.
 */

/** Do not disturb, '1' / '0': Desktop's switch, which the notch's own toggles write too. */
export const DND_KEY = 'desktop.dnd';
/** The version Desktop found and has not installed yet; absent when there is none. */
export const UPDATE_KEY = 'desktop.update.available';

const read = (key: string): string | null => { try { return localStorage.getItem(key); } catch { return null; } };

export function loadDnd(): boolean { return read(DND_KEY) === '1'; }
/** D on an open card (mockup ledge-shortcuts): Do not disturb on, in Desktop's own switch, which Desktop follows by its `storage` event. */
export function saveDnd(on: boolean): void { try { localStorage.setItem(DND_KEY, on ? '1' : '0'); } catch { /* storage unavailable: this window's state still applies */ } }
/** Desktop's theme, 'dark' (default) or 'light': the island wears it and its Ctrl Alt T switches it, for both windows. */
export const THEME_KEY = 'desktop.theme';
export type Theme = 'dark' | 'light';
export function loadTheme(): Theme { return read(THEME_KEY) === 'light' ? 'light' : 'dark'; }
export function saveTheme(theme: Theme): void { try { localStorage.setItem(THEME_KEY, theme); } catch { /* storage unavailable: this window's state still applies */ } }
export function loadDesktopUpdate(): string | null { return read(UPDATE_KEY) || null; }

/** Calls `fn` with the new value whenever another window changes `key` (null: removed). Returns the unsubscribe. */
export function onStorageKey(key: string, fn: (value: string | null) => void): () => void {
  const h = (e: StorageEvent) => { if (e.key === key) fn(e.newValue); };
  window.addEventListener('storage', h);
  return () => window.removeEventListener('storage', h);
}
