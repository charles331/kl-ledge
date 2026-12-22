import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { createElement, useRef, useState } from 'react';
import type { VoiceStatus } from '../src/voice/types';

const bridge = vi.hoisted(() => {
  const handlers = new Map<string, Set<(p: never) => void>>();
  return {
    handlers,
    voiceStatus: vi.fn(), voiceDownload: vi.fn(), voiceStart: vi.fn(), voiceStop: vi.fn(), voiceCancel: vi.fn(),
    onVoice: vi.fn((event: string, cb: (p: never) => void) => {
      const set = handlers.get(event) ?? new Set();
      handlers.set(event, set); set.add(cb);
      return () => { set.delete(cb); };
    }),
  };
});
vi.mock('../src/tauri/bridge', () => bridge);
import { useDictation, type Dictation } from '../src/voice/useDictation';
import { resetVoiceStoreForTests } from '../src/voice/store';
import { resetDictationPrefsForTests, setDictationPrefs } from '../src/voice/prefs';

const status = (over: Partial<VoiceStatus> = {}): VoiceStatus => ({
  available: true, models: { turbo: true, small: false }, loaded: 'turbo', accel: 'gpu', accelReason: null, download: null, ...over,
});
const emit = (event: string, payload: unknown) => act(() => { bridge.handlers.get(event)?.forEach(cb => cb(payload as never)); });
const flush = () => act(async () => { await Promise.resolve(); await Promise.resolve(); });

/** The latest dictation of each mounted field, by its label. */
const dict: Record<string, Dictation> = {};
const submits: Record<string, number> = {};

function Field({ label, initial = '' }: { label: string; initial?: string }) {
  const ref = useRef<HTMLTextAreaElement>(null);
  const [value, setValue] = useState(initial);
  const d = useDictation(ref, { value, setValue, onSubmit: () => { submits[label] = (submits[label] ?? 0) + 1; } });
  dict[label] = d;
  return createElement('textarea', {
    'aria-label': label, ref, value,
    onChange: (e: { target: HTMLTextAreaElement }) => setValue(e.target.value),
    onKeyDown: (e: React.KeyboardEvent<HTMLTextAreaElement>) => { d.onKeyDown(e); },
  });
}

async function mount(initial = '', label = 'reply') {
  render(createElement(Field, { label, initial }));
  await flush();
  const el = screen.getByRole('textbox', { name: label }) as HTMLTextAreaElement;
  el.focus();
  el.setSelectionRange(el.value.length, el.value.length);
  return el;
}

const ctrlSpace = (el: Element, over: Record<string, unknown> = {}) =>
  fireEvent.keyDown(el, { key: ' ', code: 'Space', ctrlKey: true, ...over });
const release = (key = ' ', code = 'Space') => fireEvent.keyUp(window, { key, code });

beforeEach(() => {
  vi.clearAllMocks(); bridge.handlers.clear(); localStorage.clear();
  resetVoiceStoreForTests(); resetDictationPrefsForTests();
  setDictationPrefs({ enabled: true });
  bridge.voiceStatus.mockResolvedValue(status());
  for (const k of Object.keys(dict)) delete dict[k];
  for (const k of Object.keys(submits)) delete submits[k];
});
afterEach(() => { cleanup(); });

describe('useDictation', () => {
  it('Ctrl+Space starts and release stops', async () => {
    const el = await mount('Bonjour');
    expect(dict.reply!.state).toBe('idle');
    expect(ctrlSpace(el)).toBe(false); // preventDefault: no space is typed
    expect(bridge.voiceStart).toHaveBeenCalledTimes(1);
    expect(dict.reply!.state).toBe('listening');
    release('Control', 'ControlLeft');
    expect(bridge.voiceStop).toHaveBeenCalledTimes(1);
  });

  it('key repeat is ignored', async () => {
    const el = await mount();
    ctrlSpace(el);
    expect(ctrlSpace(el, { repeat: true })).toBe(false);
    expect(bridge.voiceStart).toHaveBeenCalledTimes(1);
  });

  it('window blur while held acts as release', async () => {
    const el = await mount();
    ctrlSpace(el);
    fireEvent.blur(window);
    expect(bridge.voiceStop).toHaveBeenCalledTimes(1);
    release();
    expect(bridge.voiceStop).toHaveBeenCalledTimes(1);
  });

  it('partials fill the field and keep text typed before the range', async () => {
    const el = await mount('Bonjour');
    ctrlSpace(el);
    emit('state', { phase: 'listening' });
    emit('partial', { stable: 'relance', tail: ' le' });
    expect(el.value).toBe('Bonjour relance le');
    expect(dict.reply!).toMatchObject({ stable: 'relance', tail: ' le' });
    fireEvent.change(el, { target: { value: `Oh ${el.value}` } });
    emit('partial', { stable: 'relance le build', tail: '' });
    expect(el.value).toBe('Oh Bonjour relance le build');
  });

  it('Escape cancels and restores the value', async () => {
    const el = await mount('Bonjour');
    ctrlSpace(el);
    emit('partial', { stable: 'relance', tail: '' });
    expect(el.value).toBe('Bonjour relance');
    expect(fireEvent.keyDown(el, { key: 'Escape' })).toBe(false);
    expect(bridge.voiceCancel).toHaveBeenCalledTimes(1);
    expect(el.value).toBe('Bonjour');
    expect(dict.reply!.state).toBe('idle');
    emit('partial', { stable: 'trop tard', tail: '' });
    expect(el.value).toBe('Bonjour');
  });

  it('final falls back to setValue without execCommand', async () => {
    const el = await mount('Bonjour');
    ctrlSpace(el);
    emit('partial', { stable: 'relance', tail: '' });
    release();
    emit('state', { phase: 'transcribing' });
    emit('final', { text: ' relance le build' });
    emit('state', { phase: 'idle' });
    expect(el.value).toBe('Bonjour relance le build');
    expect(el.selectionStart).toBe(el.value.length);
    expect(dict.reply!.state).toBe('idle');
  });

  it('final goes through execCommand over the text before dictation, the replaced selection selected', async () => {
    const el = await mount('Relance le build stp');
    el.setSelectionRange(8, 16);
    const setValue = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!;
    const seen: { value: string; start: number; end: number }[] = [];
    const exec = vi.fn((_cmd: string, _ui: boolean, text: string) => {
      seen.push({ value: el.value, start: el.selectionStart, end: el.selectionEnd });
      setValue.call(el, el.value.slice(0, el.selectionStart) + text + el.value.slice(el.selectionEnd));
      fireEvent.input(el);
      return true;
    });
    Object.defineProperty(document, 'execCommand', { value: exec, configurable: true });
    try {
      ctrlSpace(el);
      emit('partial', { stable: 'les', tail: '' });
      release();
      emit('final', { text: 'les tests' });
      expect(exec).toHaveBeenCalledWith('insertText', false, 'les tests');
      expect(seen).toEqual([{ value: 'Relance le build stp', start: 8, end: 16 }]);
      expect(el.value).toBe('Relance les tests stp');
      await flush();
      expect(el.value).toBe('Relance les tests stp');
    } finally {
      delete (document as { execCommand?: unknown }).execCommand;
    }
  });

  it('an empty final drops the range and does not submit', async () => {
    setDictationPrefs({ sendOnRelease: true });
    const el = await mount('Bonjour');
    ctrlSpace(el);
    emit('partial', { stable: 'euh', tail: '' });
    release();
    emit('final', { text: '  ' });
    await flush();
    expect(el.value).toBe('Bonjour');
    expect(submits.reply).toBeUndefined();
  });

  it('send on release submits once when the final equals the last partial', async () => {
    setDictationPrefs({ sendOnRelease: true });
    const el = await mount();
    ctrlSpace(el);
    emit('partial', { stable: 'relance', tail: '' });
    release();
    emit('final', { text: 'relance' });
    await flush();
    expect(el.value).toBe('relance');
    expect(submits.reply).toBe(1);
    fireEvent.change(el, { target: { value: 'relance!' } });
    await flush();
    expect(submits.reply).toBe(1);
  });

  it('an idle after the first model load, once released, still waits for the final', async () => {
    const el = await mount('Bonjour');
    ctrlSpace(el);
    emit('state', { phase: 'loading' });
    release();
    emit('state', { phase: 'idle' });
    expect(dict.reply!.state).toBe('listening');
    emit('state', { phase: 'transcribing' });
    emit('final', { text: 'relance' });
    expect(el.value).toBe('Bonjour relance');
    expect(dict.reply!.state).toBe('idle');
  });

  it('a stopped session whose final pass ends with only idle restores the field and frees the mic', async () => {
    const a = await mount('Bonjour', 'reply');
    const b = await mount('B', 'launch');
    a.focus();
    ctrlSpace(a);
    emit('partial', { stable: 'relance', tail: '' });
    release();
    emit('state', { phase: 'transcribing' });
    emit('state', { phase: 'idle' });
    expect(a.value).toBe('Bonjour');
    expect(dict.reply!.state).toBe('idle');
    b.focus();
    ctrlSpace(b);
    expect(bridge.voiceStart).toHaveBeenCalledTimes(2);
  });

  it('turning dictation off while stopped and still loading restores the field', async () => {
    const el = await mount('Bonjour');
    ctrlSpace(el);
    emit('state', { phase: 'loading' });
    emit('partial', { stable: 'relance', tail: '' });
    release();
    act(() => setDictationPrefs({ enabled: false }));
    expect(el.value).toBe('Bonjour');
    expect(dict.reply!.state).toBe('off');
    act(() => setDictationPrefs({ enabled: true }));
    emit('state', { phase: 'idle' });
    ctrlSpace(el);
    expect(bridge.voiceStart).toHaveBeenCalledTimes(2);
  });

  it('an idle before any release ends the session and restores the field', async () => {
    const el = await mount('Bonjour');
    ctrlSpace(el);
    emit('partial', { stable: 'relance', tail: '' });
    emit('state', { phase: 'idle' });
    expect(el.value).toBe('Bonjour');
    expect(dict.reply!.state).toBe('idle');
  });

  it('an empty final keeps the selected text', async () => {
    const el = await mount('Relance le build stp');
    el.setSelectionRange(8, 16);
    ctrlSpace(el);
    emit('partial', { stable: 'euh', tail: '' });
    expect(el.value).toBe('Relance euh stp');
    release();
    emit('final', { text: '' });
    expect(el.value).toBe('Relance le build stp');
  });

  it('a repeated partial leaves no stale caret for the next edit', async () => {
    const el = await mount('Bonjour');
    ctrlSpace(el);
    emit('partial', { stable: 'relance', tail: '' });
    emit('partial', { stable: 'relance', tail: '' });
    expect(el.selectionStart).toBe('Bonjour relance'.length);
    fireEvent.change(el, { target: { value: `X${el.value}` } });
    expect(el.selectionStart).toBe('XBonjour relance'.length);
  });

  it('send on release submits after the final', async () => {
    setDictationPrefs({ sendOnRelease: true });
    const el = await mount();
    ctrlSpace(el);
    release();
    expect(submits.reply).toBeUndefined();
    emit('final', { text: 'relance' });
    await flush();
    expect(el.value).toBe('relance');
    expect(submits.reply).toBe(1);
  });

  it('nothing happens while preparing', async () => {
    bridge.voiceStatus.mockResolvedValue(status({ models: { turbo: false, small: false }, loaded: null, download: { model: 'turbo', done: 25, total: 100, bps: 1, state: 'running' } }));
    const el = await mount();
    expect(dict.reply!).toMatchObject({ state: 'preparing', progress: 0.25 });
    expect(ctrlSpace(el)).toBe(true);
    act(() => dict.reply!.micClick());
    expect(bridge.voiceStart).not.toHaveBeenCalled();
  });

  it('a download of the other model leaves dictation on the current one', async () => {
    bridge.voiceStatus.mockResolvedValue(status({ download: { model: 'small', done: 25, total: 100, bps: 1, state: 'running' } }));
    const el = await mount();
    expect(dict.reply!.state).toBe('idle');
    expect(dict.reply!.progress).toBeUndefined();
    ctrlSpace(el);
    expect(bridge.voiceStart).toHaveBeenCalledTimes(1);
  });

  it('is preparing while the configured model is missing', async () => {
    bridge.voiceStatus.mockResolvedValue(status({ models: { turbo: false, small: true }, loaded: 'small' }));
    const el = await mount();
    expect(dict.reply!.state).toBe('preparing');
    ctrlSpace(el);
    expect(bridge.voiceStart).not.toHaveBeenCalled();
  });

  it('is off when dictation is off or unavailable', async () => {
    setDictationPrefs({ enabled: false });
    const el = await mount();
    expect(dict.reply!.state).toBe('off');
    ctrlSpace(el);
    expect(bridge.voiceStart).not.toHaveBeenCalled();
  });

  it('Ctrl+Space in a password input or outside the field is untouched', async () => {
    await mount();
    render(createElement('input', { type: 'password', 'aria-label': 'pw' }));
    const pw = screen.getByLabelText('pw');
    expect(ctrlSpace(pw)).toBe(true);
    expect(ctrlSpace(document.body)).toBe(true);
    expect(bridge.voiceStart).not.toHaveBeenCalled();
  });

  it('the mic click toggles, or holds in hold mode', async () => {
    await mount();
    act(() => dict.reply!.micClick());
    expect(bridge.voiceStart).toHaveBeenCalledTimes(1);
    act(() => dict.reply!.micClick());
    expect(bridge.voiceStop).toHaveBeenCalledTimes(1);
    emit('final', { text: '' });
    act(() => setDictationPrefs({ clickMode: 'hold' }));
    act(() => dict.reply!.micClick());
    expect(bridge.voiceStart).toHaveBeenCalledTimes(1);
    act(() => dict.reply!.micDown());
    expect(bridge.voiceStart).toHaveBeenCalledTimes(2);
    act(() => dict.reply!.micUp());
    expect(bridge.voiceStop).toHaveBeenCalledTimes(2);
  });

  it('only the field that started the session takes its text', async () => {
    const a = await mount('A', 'reply');
    const b = await mount('B', 'launch');
    a.focus();
    ctrlSpace(a);
    emit('state', { phase: 'listening' });
    expect(dict.reply!.state).toBe('listening');
    expect(dict.launch!.state).toBe('idle');
    emit('partial', { stable: 'mot', tail: '' });
    release();
    emit('final', { text: 'mot' });
    emit('state', { phase: 'idle' });
    expect(a.value).toBe('A mot');
    expect(b.value).toBe('B');
  });

  it('a lost microphone drops the range and shows the error', async () => {
    const el = await mount('Bonjour');
    ctrlSpace(el);
    emit('partial', { stable: 'relance', tail: '' });
    emit('state', { phase: 'error', error: 'no-device' });
    expect(el.value).toBe('Bonjour');
    expect(dict.reply!).toMatchObject({ state: 'error', error: 'no-device' });
  });

  it('Escape during the final pass, then a new dictation: the cancelled text never lands in it', async () => {
    bridge.voiceStart.mockResolvedValueOnce(1).mockResolvedValueOnce(2);
    const el = await mount('Bonjour');
    ctrlSpace(el);
    await flush();
    emit('partial', { stable: 'ancien', tail: '', session: 1 });
    release();
    emit('state', { phase: 'transcribing', session: 1 });
    fireEvent.keyDown(el, { key: 'Escape' });
    expect(el.value).toBe('Bonjour');
    ctrlSpace(el);
    // The old pass's final may come before the shell answers the new start, or after.
    emit('final', { text: 'ancien texte', session: 1 });
    await flush();
    emit('final', { text: 'ancien texte', session: 1 });
    emit('state', { phase: 'idle', session: 1 });
    expect(el.value).toBe('Bonjour');
    expect(dict.reply!.state).toBe('listening');
    emit('partial', { stable: 'nouveau', tail: '', session: 2 });
    expect(el.value).toBe('Bonjour nouveau');
    release();
    emit('final', { text: 'nouveau', session: 2 });
    emit('state', { phase: 'idle', session: 2 });
    expect(el.value).toBe('Bonjour nouveau');
    expect(dict.reply!.state).toBe('idle');
  });

  it('a session the shell opens after the field let it go is cancelled, not left listening', async () => {
    let answer: (id: number) => void = () => {};
    bridge.voiceStart.mockReturnValueOnce(new Promise<number>(r => { answer = r; }));
    const el = await mount('Bonjour');
    ctrlSpace(el);
    fireEvent.keyDown(el, { key: 'Escape' });
    expect(bridge.voiceCancel).toHaveBeenCalledTimes(1);
    answer(7);
    await flush();
    expect(bridge.voiceCancel).toHaveBeenCalledTimes(2);
    emit('partial', { stable: 'fantôme', tail: '', session: 7 });
    expect(el.value).toBe('Bonjour');
  });

  it('a field in a detached window hears its release there and inserts the final through that document', async () => {
    const frame = document.createElement('iframe');
    document.body.appendChild(frame);
    const doc = frame.contentDocument!;
    const win = frame.contentWindow!;
    try {
      render(createElement(Field, { label: 'popout', initial: 'Bonjour' }), { container: doc.body.appendChild(doc.createElement('div')) });
      await flush();
      const el = doc.querySelector('textarea')!;
      el.focus();
      el.setSelectionRange(el.value.length, el.value.length);
      ctrlSpace(el);
      expect(bridge.voiceStart).toHaveBeenCalledTimes(1);
      fireEvent.keyUp(win, { key: 'Control', code: 'ControlLeft' });
      expect(bridge.voiceStop).toHaveBeenCalledTimes(1);
      const exec = vi.fn(() => true);
      Object.defineProperty(doc, 'execCommand', { value: exec, configurable: true });
      emit('final', { text: 'relance' });
      expect(exec).toHaveBeenCalledWith('insertText', false, ' relance');
    } finally {
      frame.remove();
    }
  });

  it('a field in a detached window ends a held dictation when that window loses the focus', async () => {
    const frame = document.createElement('iframe');
    document.body.appendChild(frame);
    const doc = frame.contentDocument!;
    try {
      render(createElement(Field, { label: 'popout' }), { container: doc.body.appendChild(doc.createElement('div')) });
      await flush();
      const el = doc.querySelector('textarea')!;
      el.focus();
      ctrlSpace(el);
      fireEvent.blur(frame.contentWindow!);
      expect(bridge.voiceStop).toHaveBeenCalledTimes(1);
    } finally {
      frame.remove();
    }
  });
});
