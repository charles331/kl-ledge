import type { BrowserAction } from './browserLive';
import { SPLIT_MAX } from './prefs';

/**
 * Taking the hand in the agent's browser (docs/mockups/ledge-browser-take-control.html): the pure part. Where a click on the
 * filmed image lands in the page, what a key becomes for CDP's `Input.dispatchKeyEvent`, which keys stay Ledge's, and whether
 * the agent acted while the person had the hand. Nothing here keeps or logs what is typed.
 */

/** The page's size in CSS px, as frames carry it while a front holds the hand. */
export interface PageSize { width: number; height: number }
export interface Box { left: number; top: number; width: number; height: number }

/**
 * The page point under (clientX, clientY), the image being drawn `object-fit: contain` in `box`: scaled to fit, centred.
 * Null outside the image (the bands beside it), or without a size to map onto.
 */
export function pagePoint(clientX: number, clientY: number, box: Box, page: PageSize | null): { x: number; y: number } | null {
  if (!page || page.width <= 0 || page.height <= 0 || box.width <= 0 || box.height <= 0) return null;
  const k = Math.min(box.width / page.width, box.height / page.height);
  const left = box.left + (box.width - page.width * k) / 2;
  const top = box.top + (box.height - page.height * k) / 2;
  const x = (clientX - left) / k, y = (clientY - top) / k;
  if (x < 0 || y < 0 || x > page.width || y > page.height) return null;
  return { x: Math.round(x * 100) / 100, y: Math.round(y * 100) / 100 };
}

/** What a mouse or key event says of its modifiers, as CDP's bit mask: Alt 1, Ctrl 2, Meta 4, Shift 8. */
export interface Mods { altKey: boolean; ctrlKey: boolean; metaKey: boolean; shiftKey: boolean }
export const modifiersOf = (e: Mods): number => (e.altKey ? 1 : 0) | (e.ctrlKey ? 2 : 0) | (e.metaKey ? 4 : 0) | (e.shiftKey ? 8 : 0);

export type MouseButton = 'none' | 'left' | 'middle' | 'right' | 'back' | 'forward';
/** A DOM `MouseEvent.button` as CDP names it. */
export const buttonOf = (b: number): MouseButton => (['left', 'middle', 'right', 'back', 'forward'] as const)[b] ?? 'none';
/** The buttons held (`MouseEvent.buttons`, same bits as CDP's `buttons`). */
export const buttonsOf = (b: number): number => b & 0b11111;

export type KeyInput = {
  kind: 'key'; type: 'keyDown' | 'keyUp' | 'rawKeyDown';
  key: string; code: string; text?: string; unmodifiedText?: string;
  modifiers: number; windowsVirtualKeyCode: number; location: number; autoRepeat: boolean;
};

/** The fields of a KeyboardEvent this file reads. */
export interface KeyLike extends Mods { key: string; code: string; keyCode: number; location: number; repeat: boolean; altGraph?: boolean; isComposing?: boolean }

/** What a key pressed while the image has the focus does: give the hand back, let the clipboard's paste happen, or go to the page. */
export type KeyAction = 'give' | 'paste' | 'page' | 'ignore';
export function keyAction(e: KeyLike): KeyAction {
  if (e.isComposing || e.key === 'Process' || e.key === 'Dead' || e.key === 'Unidentified') return 'ignore';
  // Maj Échap rend la main (the mockup's band): the one chord Ledge keeps; a lone Escape goes to the page.
  if (e.key === 'Escape' && e.shiftKey && !e.ctrlKey && !e.altKey && !e.metaKey) return 'give';
  // Ctrl V (or Shift Insert) pastes this machine's clipboard, read from the paste event: the agent's Chrome has its own.
  const mod = (e.ctrlKey || e.metaKey) && !e.altGraph;
  if ((mod &&!e.altKey && !e.shiftKey && e.key.toLowerCase() === 'v') || (e.shiftKey && e.key === 'Insert')) return 'paste';
  return 'page';
}

/** A character the key types: one code point, no Ctrl or Meta (AltGr, which some systems report as Ctrl Alt, does type). */
function typed(e: KeyLike): string | undefined {
  if (e.key === 'Enter') return '\r';
  if ([...e.key].length !== 1) return undefined;
  const chord = (e.ctrlKey || e.metaKey) && !e.altGraph && !(e.ctrlKey && e.altKey);
  return chord ? undefined : e.key;
}

/** A character typed through AltGr (« @ », « € », « { » on a Belgian or French keyboard), which Windows reports as Ctrl Alt. */
const viaAltGr = (e: KeyLike): boolean => [...e.key].length === 1 && !e.metaKey && (e.altGraph === true || (e.ctrlKey && e.altKey));

/** The CDP key event for a keydown or keyup: a typing key carries its text (Chrome then fires keypress and input). */
export function keyInput(type: 'keydown' | 'keyup', e: KeyLike): KeyInput {
  // Chrome on Linux inserts no character whose event says Ctrl, so AltGr's character goes without Ctrl and Alt (Shift stays).
  const modifiers = viaAltGr(e) ? modifiersOf(e) & ~3 : modifiersOf(e);
  const base = {
    kind: 'key' as const, key: e.key, code: e.code,
    modifiers, windowsVirtualKeyCode: e.keyCode, location: e.location, autoRepeat: e.repeat
  };
  if (type === 'keyup') return { ...base, type: 'keyUp' };
  const text = typed(e);
  return text === undefined ? { ...base, type: 'rawKeyDown' } : { ...base, type: 'keyDown', text, unmodifiedText: text };
}

/**
 * The agent's own browser action since the hand was taken, for the orange band: the session's last browser tool call when it
 * came at or after `since` (the moment the hand was taken). Null before, or without any.
 */
export function actedSince(action: BrowserAction | null, since: number | null): BrowserAction | null {
  if (!action || since === null) return null;
  const at = Date.parse(action.at);
  return Number.isFinite(at) && at >= since ? action : null;
}

/** The dialog's title: the page's host (« intranet.exemple.be demande »), or nothing for an address without one. */
export function hostOf(url: string | undefined): string | null {
  if (!url) return null;
  try { const h = new URL(url).host; return h || null; } catch { return null; }
}

/** The pane's share while the hand is held: the mockup's enlarged pane (74 %), as wide as the page lets it be. */
export const HAND_SPLIT = Math.min(0.74, SPLIT_MAX);
export const handSplit = (split: number): number => Math.max(split, HAND_SPLIT);
