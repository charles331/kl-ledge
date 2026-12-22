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
  /** Why this field's own last dictation failed, until the next one begins or `dismiss` is called. */
  error?: VoiceError;
  /** Forgets `error`: the person acted on the notice. */
  dismiss(): void;
  /** How the current session ends: `release` when a key or the mic is held, `click` for a mic click in toggle mode. */
  ends: 'release' | 'click';
  elapsedMs: number;
  level: number;
  /** The field's keydown handler; true when the key was dictation's and must go no further. */
  onKeyDown(e: KeyboardEvent<HTMLTextAreaElement>): boolean;
  micClick(): void;
  micDown(): void;
  micUp(): void;
  /**
   * The form's send while this field dictates: ends the dictation and submits once the final text is in (nothing when it
   * is empty), never the partial with its revisable tail. False when the field is not dictating: the caller sends at once.
   */
  submit(): boolean;
  /** The latest partial result, split as the field shows it: confirmed words, then the still-revisable tail. */
  stable: string;
  tail: string;
  /** Where the revisable tail sits in the field's value, while one shows. */
  tailAt?: { start: number; end: number };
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

/**
 * Sessions a field let go of (cancelled, or ended) whose late events must reach no field: the shell may still send the
 * final of a pass that ran when Escape was pressed, after the next dictation began.
 */
const abandoned = new Set<number>();

export interface Combo { ctrl: boolean; alt: boolean; shift: boolean; meta: boolean; key: string }

const MODIFIERS: Record<string, keyof Omit<Combo, 'key'>> = { ctrl: 'ctrl', control: 'ctrl', alt: 'alt', shift: 'shift', meta: 'meta', win: 'meta', cmd: 'meta' };
const MODIFIER_KEY: Record<keyof Omit<Combo, 'key'>, string> = { ctrl: 'Control', alt: 'Alt', shift: 'Shift', meta: 'Meta' };

/** Reads a shortcut written as in Settings, such as `Ctrl+Space`. */
export function parseCombo(text: string): Combo {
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
  // The field's own window's setter: a detached IDE window's field belongs to that window.
  const proto = (el.ownerDocument.defaultView?.HTMLTextAreaElement ?? HTMLTextAreaElement).prototype;
  Object.getOwnPropertyDescriptor(proto, 'value')?.set?.call(el, value);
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
  /** The final pass of this session began: an idle after it with no final means the session ended without text. */
  const transcribing = useRef(false);
  const pendingCaret = useRef<number | null>(null);
  /** Counts the finals that ask for a submit; the submit runs once the render carrying the final text is committed. */
  const [submits, setSubmits] = useState(0);
  /** Enter was pressed while listening: the final text, once in, is submitted (as with « Envoyer en relâchant »). */
  const submitAfter = useRef(false);
  const [failed, setFailed] = useState<VoiceError | undefined>(undefined);
  const [ends, setEnds] = useState<'release' | 'click'>('release');
  /** The shell's id for this field's session: undefined until `voice_start` answers, null when it refused. */
  const sid = useRef<number | null | undefined>(undefined);
  /** Bumped at each begin and drop, so a `voice_start` answer that comes after its session ended is recognised. */
  const attempt = useRef(0);
  const combo = useMemo(() => parseCombo(prefs.holdKey), [prefs.holdKey]);

  // Only the configured model matters: a download of the other one (a switch) leaves dictation on the current model.
  const download = voice.download && voice.download.model === prefs.model && BUSY_DOWNLOAD.has(voice.download.state) ? voice.download : null;
  const state: Dictation['state'] = !prefs.enabled || !voice.status?.available ? 'off'
    : !voice.status.models[prefs.model] || voice.phase === 'loading' ? 'preparing'
    : session ? 'listening'
    : failed ? 'error'
    : 'idle';
  const blocked = state === 'off' || state === 'preparing' || !!opts.disabled;
  const blockedRef = useRef(blocked);
  blockedRef.current = blocked;

  const write = (value: string, caret: number) => {
    valueRef.current = value;
    written.current = value;
    const el = field.current;
    // A value the field already holds brings no render to place the caret after, so it is placed now.
    if (el && el.value === value) { pendingCaret.current = null; el.setSelectionRange(caret, caret); }
    else pendingCaret.current = caret;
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
    if (typeof sid.current === 'number') abandoned.add(sid.current);
    sid.current = undefined;
    attempt.current++;
    range.current = null;
    if (owner === me) owner = null;
    held.current = null;
    stopped.current = false;
    transcribing.current = false;
    submitAfter.current = false;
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
    transcribing.current = false;
    submitAfter.current = false;
    setFailed(undefined);
    setPartial({ stable: '', tail: '' });
    setSession(true);
    const ticket = ++attempt.current;
    sid.current = undefined;
    void Promise.resolve(voiceStart()).then(id => {
      if (typeof id !== 'number') { if (attempt.current === ticket) sid.current = null; return; }
      if (attempt.current === ticket) { sid.current = id; return; }
      // The field let this session go before the shell opened it (Escape while it waited for the previous final pass):
      // its microphone would stay open with no one listening.
      abandoned.add(id);
      if (owner === null) voiceCancel();
    });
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
      write(cancelRange(r), r.selEnd);
      drop();
      return;
    }
    const el = field.current;
    // A detached IDE window draws this field into its own document: the focus and the undo stack are that document's.
    const doc = el?.ownerDocument;
    let inserted = false;
    // The field goes back to its text before dictation, with the replaced selection selected, so insertText makes
    // the whole dictation one undo step that gives that text back (spec §5.3). It needs the field to have the focus.
    if (el && doc && doc.activeElement === el && typeof doc.execCommand === 'function') {
      setNativeValue(el, cancelRange(r));
      el.setSelectionRange(r.selStart, r.selEnd);
      inserted = doc.execCommand('insertText', false, spaced(r, text));
      if (inserted) valueRef.current = el.value;
    }
    if (!inserted) {
      const f = fill(r, text);
      write(f.value, f.caret);
    }
    if (prefsRef.current.sendOnRelease || submitAfter.current) setSubmits(n => n + 1);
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
  /**
   * A session that ends with no final text (a lost microphone, dictation turned off) leaves the field as it was. Once
   * stopped, an idle ends it only after the final pass began (the shell sends the final before that idle): the first
   * model load also reports idle when the key was released before it finished, and the final pass still follows.
   */
  const onState = (phase: string, error?: VoiceError) => {
    if (phase === 'transcribing') transcribing.current = true;
    else if (phase === 'error') { setFailed(error ?? 'engine'); restore(); }
    else if (phase === 'idle' && (!stopped.current || transcribing.current)) restore();
  };

  const handlers = useRef({ showPartial, insertFinal, onState });
  handlers.current = { showPartial, insertFinal, onState };

  useEffect(() => {
    // An event marked with a session is this field's only when that session is the one it waits on (or the shell has
    // not answered `voice_start` yet) and was not let go; unmarked events are the engine's and reach the owner.
    const ours = (session?: number) => owner === me && (session === undefined
      || (!abandoned.has(session) && (typeof sid.current !== 'number' || sid.current === session)));
    const offs = [
      onVoice('partial', p => { if (ours(p.session)) handlers.current.showPartial(p); }),
      onVoice('final', f => { if (ours(f.session)) handlers.current.insertFinal(f.text); }),
      onVoice('state', s => { if (ours(s.session)) handlers.current.onState(s.phase, s.error); }),
    ];
    return () => {
      offs.forEach(off => off());
      if (owner === me) { voiceCancel(); owner = null; }
    };
  }, [me]);

  // Dictation turned off (or gone) ends this field's session whatever stage it was at, as no event may follow.
  useEffect(() => {
    if (state !== 'off' || owner !== me || !range.current) return;
    voiceCancel();
    restore();
  });

  // The release is heard in the field's own window: a detached IDE window is another window than the page's.
  useEffect(() => {
    const win = field.current?.ownerDocument.defaultView ?? window;
    const onKeyUp = (e: globalThis.KeyboardEvent) => { if (held.current === 'key' && isComboKey(combo, e)) end(); };
    const onBlur = () => { if (held.current) end(); };
    win.addEventListener('keyup', onKeyUp);
    win.addEventListener('blur', onBlur);
    return () => { win.removeEventListener('keyup', onKeyUp); win.removeEventListener('blur', onBlur); };
  });

  useLayoutEffect(() => {
    const el = field.current;
    const caret = pendingCaret.current;
    if (caret === null || !el || el.value !== valueRef.current) return;
    pendingCaret.current = null;
    el.setSelectionRange(caret, caret);
  }, [opts.value, field]);

  useEffect(() => {
    if (submits > 0) latest.current.onSubmit();
  }, [submits]);

  useEffect(() => {
    if (!session) { setElapsedMs(0); return; }
    const started = Date.now();
    const timer = setInterval(() => setElapsedMs(Date.now() - started), 200);
    return () => clearInterval(timer);
  }, [session]);

  const mine = () => owner === me && range.current !== null;

  const submit = (): boolean => {
    if (!mine()) return false;
    submitAfter.current = true;
    end();
    return true;
  };

  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>): boolean => {
    if (e.key === 'Enter' && !e.shiftKey && mine()) {
      // Enter ends the dictation and sends once the final text is in, never the partial with its revisable tail.
      e.preventDefault();
      submit();
      return true;
    }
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
    setEnds('release');
    e.preventDefault();
    return true;
  };

  const micClick = () => {
    if (prefsRef.current.clickMode !== 'toggle') return;
    if (mine()) end();
    else if (!blockedRef.current && begin()) setEnds('click');
  };
  const micDown = () => {
    if (prefsRef.current.clickMode !== 'hold' || mine() || blockedRef.current) return;
    if (begin()) { held.current = 'mic'; setEnds('release'); }
  };
  const micUp = () => { if (held.current === 'mic') end(); };

  // The tail's place, from the range moved by the user's edits since dictation last wrote (rebase is pure).
  let tailAt: { start: number; end: number } | undefined;
  const words = (partial.stable + partial.tail).trim();
  const shown = Math.min(words.length, partial.tail.trimEnd().length);
  if (session && range.current && shown > 0) {
    const r = rebase(range.current, written.current, opts.value);
    const tailEnd = r.before.length + spaced(r, words).length;
    const tailStart = tailEnd - shown;
    if (opts.value.slice(tailStart, tailEnd) === words.slice(words.length - shown)) tailAt = { start: tailStart, end: tailEnd };
  }

  return {
    state,
    ...(state === 'preparing' && download && download.total > 0 ? { progress: download.done / download.total } : {}),
    ...(state === 'error' && failed ? { error: failed } : {}),
    dismiss: () => setFailed(undefined),
    ends,
    elapsedMs,
    level: session ? voice.level : 0,
    onKeyDown, micClick, micDown, micUp, submit,
    stable: partial.stable,
    tail: partial.tail,
    ...(tailAt ? { tailAt } : {}),
  };
}
