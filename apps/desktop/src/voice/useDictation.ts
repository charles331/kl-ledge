import { useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type RefObject } from 'react';
import { onVoice, voiceCancel, voiceStart, voiceStop } from '../tauri/bridge';
import { useDictationPrefs } from './prefs';
import { cancelRange, fill, openRange, rebase, spaced, type DictRange } from './range';
import { useVoice } from './store';
import type { VoiceError } from './types';

export interface Dictation {
  state: 'off' | 'preparing' | 'idle' | 'listening' | 'error';
  /** The model download's share done (0 to 1), while `state` is `preparing` because of it. */
  progress?: number;
  error?: VoiceError;
  elapsedMs: number;
  level: number;
  /** The field's keydown handler; true when the key was dictation's and must go no further. */
  onKeyDown(e: KeyboardEvent<HTMLTextAreaElement>): boolean;
  micClick(): void;
  micDown(): void;
  micUp(): void;
  /** The latest partial result, split as the field shows it: confirmed words, then the still-revisable tail. */
  stable: string;
  tail: string;
}

export interface DictationOptions {
  value: string;
  setValue(v: string): void;
  onSubmit(): void;
  disabled?: boolean;
}

/**
 * The hook instance whose field the shell's one dictation session belongs to. Voice events reach every field of the
 * window, so each field takes partial and final text only for a session it started itself.
 */
let owner: object | null = null;

interface Combo { ctrl: boolean; alt: boolean; shift: boolean; meta: boolean; key: string }

const MODIFIERS: Record<string, keyof Omit<Combo, 'key'>> = { ctrl: 'ctrl', control: 'ctrl', alt: 'alt', shift: 'shift', meta: 'meta', win: 'meta', cmd: 'meta' };
const MODIFIER_KEY: Record<keyof Omit<Combo, 'key'>, string> = { ctrl: 'Control', alt: 'Alt', shift: 'Shift', meta: 'Meta' };

/** Reads a shortcut written as in Settings, such as `Ctrl+Space`. */
function parseCombo(text: string): Combo {
  const combo: Combo = { ctrl: false, alt: false, shift: false, meta: false, key: '' };
  for (const part of text.split('+').map(p => p.trim()).filter(Boolean)) {
    const mod = MODIFIERS[part.toLowerCase()];
    if (mod) combo[mod] = true;
    else combo.key = part;
  }
  return combo;
}

function isMainKey(combo: Combo, e: { key: string; code: string }): boolean {
  const k = combo.key.toLowerCase();
  if (!k) return false;
  if (k === 'space') return e.code === 'Space' || e.key === ' ';
  return e.key.toLowerCase() === k || e.code.toLowerCase() === k || e.code.toLowerCase() === `key${k}`;
}

function matches(combo: Combo, e: KeyboardEvent): boolean {
  return e.ctrlKey === combo.ctrl && e.altKey === combo.alt && e.shiftKey === combo.shift && e.metaKey === combo.meta && isMainKey(combo, e);
}

/** Whether a released key is one of the shortcut's, which ends a held dictation. */
function isComboKey(combo: Combo, e: globalThis.KeyboardEvent): boolean {
  if (isMainKey(combo, e)) return true;
  return (Object.keys(MODIFIER_KEY) as (keyof typeof MODIFIER_KEY)[]).some(m => combo[m] && e.key === MODIFIER_KEY[m]);
}

/** Sets a field's value as the browser would, so the `input` event that follows reaches React's onChange. */
function setNativeValue(el: HTMLTextAreaElement, value: string): void {
  Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')?.set?.call(el, value);
}

const BUSY_DOWNLOAD = new Set(['running', 'paused', 'verifying']);

/**
 * Dictation into one text field (spec §5.2, §5.3): the hold shortcut and the mic button start and stop a session, and
 * its partial and final text go into a range at the field's selection.
 *
 * Edits the user makes while listening are followed by comparing the field with what dictation last wrote: text typed
 * before or after the range is kept and moves the range with it, text typed inside the range is the dictation's own
 * and the next result overwrites it.
 */
export function useDictation(field: RefObject<HTMLTextAreaElement | null>, opts: DictationOptions): Dictation {
  const { prefs } = useDictationPrefs();
  const voice = useVoice();
  const me = useRef<object>({}).current;
  const [session, setSession] = useState(false);
  const [partial, setPartial] = useState({ stable: '', tail: '' });
  const [elapsedMs, setElapsedMs] = useState(0);
  const range = useRef<DictRange | null>(null);
  /** What the dictation last put in the field, to tell the user's own edits from it. */
  const written = useRef('');
  /** The field's value as this hook last knew it, ahead of the render that brings a value it just set. */
  const valueRef = useRef(opts.value);
  valueRef.current = opts.value;
  const latest = useRef(opts);
  latest.current = opts;
  const prefsRef = useRef(prefs);
  prefsRef.current = prefs;
  /** What holds the session open: the shortcut or the mic button held down; null in toggle mode or once stopped. */
  const held = useRef<'key' | 'mic' | null>(null);
  const stopped = useRef(false);
  const pendingCaret = useRef<number | null>(null);
  const pendingSubmit = useRef(false);
  const combo = useMemo(() => parseCombo(prefs.holdKey), [prefs.holdKey]);

  const download = voice.download && BUSY_DOWNLOAD.has(voice.download.state) ? voice.download : null;
  const state: Dictation['state'] = !prefs.enabled || !voice.status?.available ? 'off'
    : download || voice.phase === 'loading' ? 'preparing'
    : session ? 'listening'
    : voice.phase === 'error' ? 'error'
    : 'idle';
  const blocked = state === 'off' || state === 'preparing' || !!opts.disabled;
  const blockedRef = useRef(blocked);
  blockedRef.current = blocked;

  const write = (value: string, caret: number) => {
    valueRef.current = value;
    written.current = value;
    pendingCaret.current = caret;
    latest.current.setValue(value);
  };

  /** The range, moved by whatever the user typed around it since dictation last wrote. */
  const current = (): DictRange | null => {
    if (!range.current) return null;
    range.current = rebase(range.current, written.current, valueRef.current);
    written.current = valueRef.current;
    return range.current;
  };

  const drop = () => {
    range.current = null;
    if (owner === me) owner = null;
    held.current = null;
    stopped.current = false;
    setSession(false);
    setPartial({ stable: '', tail: '' });
  };

  /** Gives the field back as it was before dictation, the user's own edits kept. */
  const restore = () => {
    const r = current();
    if (r) write(cancelRange(r), r.selEnd);
    drop();
  };

  const begin = (): boolean => {
    if (owner && owner !== me) return false;
    const el = field.current;
    if (!el) return false;
    const value = valueRef.current;
    range.current = openRange(value, el.selectionStart, el.selectionEnd);
    written.current = value;
    owner = me;
    stopped.current = false;
    setPartial({ stable: '', tail: '' });
    setSession(true);
    voiceStart();
    return true;
  };

  /** Asks for the final text; the range stays until it comes. */
  const end = () => {
    held.current = null;
    if (owner !== me || stopped.current) return;
    stopped.current = true;
    voiceStop();
  };

  const cancel = () => {
    voiceCancel();
    restore();
  };

  const insertFinal = (text: string) => {
    const r = current();
    if (!r) return;
    if (!text.trim()) {
      write(r.before + r.after, r.before.length);
      drop();
      return;
    }
    const el = field.current;
    let inserted = false;
    // insertText makes the whole dictation one undo step; it needs the field to have the focus.
    if (el && document.activeElement === el && typeof document.execCommand === 'function') {
      setNativeValue(el, r.before + r.after);
      el.setSelectionRange(r.before.length, r.before.length);
      inserted = document.execCommand('insertText', false, spaced(r, text));
      if (inserted) valueRef.current = el.value;
    }
    if (!inserted) {
      const f = fill(r, text);
      write(f.value, f.caret);
    }
    if (prefsRef.current.sendOnRelease) pendingSubmit.current = true;
    drop();
  };

  const showPartial = (p: { stable: string; tail: string }) => {
    const r = current();
    if (!r) return;
    setPartial(p);
    const f = fill(r, p.stable + p.tail);
    write(f.value, f.caret);
  };

  // The shell's listeners are set once; they reach this render's handlers through the ref.
  const handlers = useRef({ showPartial, insertFinal, restore });
  handlers.current = { showPartial, insertFinal, restore };

  useEffect(() => {
    const offs = [
      onVoice('partial', p => { if (owner === me) handlers.current.showPartial(p); }),
      onVoice('final', f => { if (owner === me) handlers.current.insertFinal(f.text); }),
      onVoice('state', s => {
        // A session that ends with no final text (a lost microphone, dictation turned off) leaves the field as it was.
        if (owner === me && (s.phase === 'error' || s.phase === 'idle')) handlers.current.restore();
      }),
    ];
    return () => {
      offs.forEach(off => off());
      if (owner === me) { voiceCancel(); owner = null; }
    };
  }, [me]);

  useEffect(() => {
    const onKeyUp = (e: globalThis.KeyboardEvent) => { if (held.current === 'key' && isComboKey(combo, e)) end(); };
    const onBlur = () => { if (held.current) end(); };
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', onBlur);
    return () => { window.removeEventListener('keyup', onKeyUp); window.removeEventListener('blur', onBlur); };
  });

  useLayoutEffect(() => {
    const el = field.current;
    const caret = pendingCaret.current;
    if (caret === null || !el || el.value !== valueRef.current) return;
    pendingCaret.current = null;
    el.setSelectionRange(caret, caret);
  }, [opts.value, field]);

  useEffect(() => {
    if (!pendingSubmit.current) return;
    pendingSubmit.current = false;
    latest.current.onSubmit();
  }, [opts.value]);

  useEffect(() => {
    if (!session) { setElapsedMs(0); return; }
    const started = Date.now();
    const timer = setInterval(() => setElapsedMs(Date.now() - started), 200);
    return () => clearInterval(timer);
  }, [session]);

  const mine = () => owner === me && range.current !== null;

  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>): boolean => {
    if (e.key === 'Escape' && mine()) {
      // Handled here so the field keeps its focus (Reply blurs on Escape).
      e.preventDefault();
      e.stopPropagation();
      cancel();
      return true;
    }
    if (!matches(combo, e) || e.currentTarget !== field.current) return false;
    if (e.repeat || mine()) {
      if (!mine()) return false;
      e.preventDefault();
      return true;
    }
    if (blockedRef.current || !begin()) return false;
    held.current = 'key';
    e.preventDefault();
    return true;
  };

  const micClick = () => {
    if (prefsRef.current.clickMode !== 'toggle') return;
    if (mine()) end();
    else if (!blockedRef.current) begin();
  };
  const micDown = () => {
    if (prefsRef.current.clickMode !== 'hold' || mine() || blockedRef.current) return;
    if (begin()) held.current = 'mic';
  };
  const micUp = () => { if (held.current === 'mic') end(); };

  return {
    state,
    ...(state === 'preparing' && download && download.total > 0 ? { progress: download.done / download.total } : {}),
    ...(state === 'error' && voice.error ? { error: voice.error } : {}),
    elapsedMs,
    level: session ? voice.level : 0,
    onKeyDown, micClick, micDown, micUp,
    stable: partial.stable,
    tail: partial.tail,
  };
}
