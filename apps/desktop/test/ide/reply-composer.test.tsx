import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { DaemonClient } from '@ledge/fleet';
import type { ClientMessage, ServerMessage, Session } from '@ledge/protocol';
import { fakeSession } from '@ledge/fleet/test/mockDaemon';
import { setCodecForTests } from '@ledge/ui/images';
import { LangProvider } from '../../src/i18n/lang';
import type { Decisions } from '../../src/fleet/decisions';
import { createSessionMemory } from '../../src/session/memory';
import { Reply } from '../../src/session/Reply';
import { Thread } from '../../src/session/Thread';
import { failAsking, resetAsidesForTests } from '../../src/session/asides';
import { resetVoiceStoreForTests } from '../../src/voice/store';
import { resetDictationPrefsForTests, setDictationPrefs } from '../../src/voice/prefs';
import type { VoiceStatus } from '../../src/voice/types';

/** The shell's voice side: commands are spies, and events are emitted by the test (`voice`). */
const bridge = vi.hoisted(() => {
  const handlers = new Map<string, Set<(p: never) => void>>();
  return {
    handlers,
    voiceStatus: vi.fn(), voiceDownload: vi.fn(), voiceStart: vi.fn(), voiceStop: vi.fn(), voiceCancel: vi.fn(), openMicPrivacy: vi.fn(),
    onVoice: vi.fn((event: string, cb: (p: never) => void) => {
      const set = handlers.get(event) ?? new Set();
      handlers.set(event, set); set.add(cb);
      return () => { set.delete(cb); };
    }),
  };
});
vi.mock('../../src/tauri/bridge', async importOriginal => ({ ...(await importOriginal<object>()), ...bridge }));
const voice = (event: string, payload: unknown) => act(() => { bridge.handlers.get(event)?.forEach(cb => cb(payload as never)); });
const flush = () => act(async () => { await Promise.resolve(); await Promise.resolve(); });
const ready = (over: Partial<VoiceStatus> = {}): VoiceStatus => ({
  available: true, models: { turbo: true, small: false }, loaded: 'turbo', accel: 'gpu', accelReason: null, download: null, ...over,
});

/** A client whose local daemon takes asides or not (DaemonInfo.aside). */
function fakeClient(aside: boolean) {
  const sent: ClientMessage[] = [];
  const fns = new Set<(m: ServerMessage) => void>();
  const machines = [{ id: 'local', daemon: { version: '1', install: 'npm', systemd: true, aside } }];
  const client = {
    send: (m: ClientMessage) => { sent.push(m); }, onMessage: (fn: (m: ServerMessage) => void) => { fns.add(fn); return () => { fns.delete(fn); }; },
    fleet: { machines: () => machines, subscribe: () => () => {}, contextNear: () => 0.8 }
  } as unknown as DaemonClient;
  return { client, sent, emit: (m: ServerMessage) => act(() => { fns.forEach(fn => fn(m)); }) };
}

/** The reply field of an IDE tab (with the session bar's stand-in in its bottom row) and, under `thread`, the thread with its asides. */
function shown(extra: Partial<Session> = {}, { aside = true, thread = false } = {}) {
  const env = fakeClient(aside);
  const session = fakeSession('otto', { name: 'Otto', cwd: '/w/ledge', state: 'idle', ...extra });
  const decisions = { busy: () => false, reply: vi.fn(() => true), decide: vi.fn(() => true), answer: vi.fn() } as unknown as Decisions;
  const keys = { current: null };
  dispatch.mockReset();
  render(
    <LangProvider lang="en">
      {thread && <Thread client={env.client} session={session} helper={null} items={[]} xs={[]} now={Date.now()} unread={null} since="" dispatch={() => {}} flash={null}
        onChange={() => {}} onDocument={() => {}} planOpen={null} onPlan={() => {}} convOpen={null} onTerminal={onTerminal} />}
      <Reply session={session} helper={null} asker="Otto" since="" decisions={decisions} memory={createSessionMemory()} memoKey="otto" notify={() => {}} dispatch={dispatch}
        focusOnArrival={false} keys={keys} onReadPlan={() => {}} client={env.client} modelChip={false} ide bar={<span className="test-bar">Sonnet 5.5 · feat/x</span>} />
    </LangProvider>
  );
  return { ...env, decisions, user: userEvent.setup() };
}
const onTerminal = vi.fn();
const dispatch = vi.fn();
const field = () => screen.getByRole('textbox', { name: 'Reply to the agent' });
const row = () => document.querySelector<HTMLElement>('.cw-tools')!;

beforeEach(() => {
  bridge.handlers.clear(); resetVoiceStoreForTests(); resetDictationPrefsForTests();
  for (const f of [bridge.voiceStart, bridge.voiceStop, bridge.voiceCancel, bridge.openMicPrivacy]) f.mockReset();
  bridge.voiceStatus.mockResolvedValue(ready());
});
afterEach(() => { cleanup(); localStorage.clear(); resetAsidesForTests(); onTerminal.mockReset(); });

describe('the reply field\'s bottom row (#41)', () => {
  it('carries the session bar, the voice and one round button that sends what is typed', async () => {
    const { user, decisions } = shown();
    expect(row().querySelector('.cw-bar-slot .test-bar')).toHaveTextContent('Sonnet 5.5 · feat/x');
    const send = screen.getByRole('button', { name: 'Send' });
    expect(send).toBeDisabled();
    await user.type(field(), 'Relis la PR');
    expect(send).toBeEnabled();
    await user.click(send);
    expect(decisions.reply).toHaveBeenCalledWith(expect.objectContaining({ id: 'otto' }), 'Relis la PR', expect.any(Function), expect.anything());
  });

  it('with nothing typed, the round button interrupts the agent at work; typed, it sends', async () => {
    const { user, sent } = shown({ state: 'working' });
    await user.click(screen.getByRole('button', { name: 'Interrupt Otto' }));
    expect(sent).toContainEqual({ type: 'session.interrupt', id: 'otto' });
    await user.type(field(), 'x');
    expect(screen.queryByRole('button', { name: 'Interrupt Otto' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Send' })).toBeEnabled();
  });

  it('OMP keeps its own stop, which gives its queue back, also while it waits; « stop requested » meanwhile', async () => {
    const { user, sent } = shown({ tool: 'omp', backend: 'omp-rpc', state: 'waiting_input' } as Partial<Session>);
    await user.click(screen.getByRole('button', { name: 'Stop Otto' }));
    expect(sent).toContainEqual({ type: 'session.interrupt', id: 'otto', restoreQueue: true });
    expect(screen.getByRole('button', { name: 'Stop requested…' })).toBeDisabled();
  });

  it('a field shut (a question with options on Codex: the digits only) disables send and voice and keeps its hint', () => {
    shown({ tool: 'codex', state: 'waiting_input', pending: { kind: 'question', text: 'Which one?', options: ['A', 'B'], source: 'pane' } } as Partial<Session>);
    expect(field()).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Send' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Dictate' })).toBeDisabled();
    expect(document.querySelector('.reply-hint')).toHaveTextContent('Choose one of the proposed answers (1–9).');
    // #44 (option A): no placeholder inviting a free answer in a field that takes none.
    expect(field()).toHaveAttribute('placeholder', '');
  });

  it('an open question field keeps its placeholder (#44 empties only a shut one)', () => {
    shown({ tool: 'claude', state: 'waiting_input', pending: { kind: 'question', text: 'Which one?', options: ['A', 'B'], source: 'hook' } } as Partial<Session>);
    expect(field()).not.toBeDisabled();
    expect(field().getAttribute('placeholder')).not.toBe('');
  });

  it('the voice button: off until dictation is turned on in Settings', async () => {
    shown();
    await flush();
    expect(screen.getByRole('button', { name: 'Dictation off' })).toBeEnabled();
  });
});

describe('a subagent\'s page (#41)', () => {
  it('no field: the note says replies go through the parent, beside the provider\'s flat logo, not the mascot', () => {
    const env = fakeClient(true);
    const session = fakeSession('otto', { name: 'Otto', cwd: '/w/ledge', state: 'working' });
    const decisions = { busy: () => false, reply: vi.fn(), decide: vi.fn(), answer: vi.fn() } as unknown as Decisions;
    render(
      <LangProvider lang="en">
        <Reply session={session} helper={{ id: 'h1', kind: 'Explore', task: 'Lire', state: 'working' }} asker="Explore" since="" decisions={decisions} memory={createSessionMemory()} memoKey="otto"
          notify={() => {}} dispatch={() => {}} focusOnArrival={false} keys={{ current: null }} onReadPlan={() => {}} client={env.client} modelChip={false} ide />
      </LangProvider>
    );
    const note = document.querySelector<HTMLElement>('.reply-note')!;
    expect(note).toHaveTextContent('Replies to Explore go through Otto, who started it.');
    expect(note.querySelector('.logo-bot')).not.toBeNull();
    expect(note.querySelector('.bot:not(.logo-bot)')).toBeNull();
    expect(screen.queryByRole('textbox', { name: 'Reply to the agent' })).toBeNull();
  });
});

describe('« /btw »: an aside (#41)', () => {
  it('on Claude Code, the frame says so; Enter asks the daemon; the answer shows under the thread, outside it', async () => {
    const { user, sent, emit } = shown({}, { thread: true });
    await user.type(field(), '/btw WebGL 1 or 2?');
    expect(row()).toHaveClass('btw');
    expect(row()).toHaveTextContent('btwAside: Otto answers without stopping, outside the thread');
    expect(row().querySelector('.cw-bar-slot')).toBeNull();
    await user.keyboard('{Enter}');
    const ask = sent.find(m => m.type === 'session.aside') as Extract<ClientMessage, { type: 'session.aside' }>;
    expect(ask).toMatchObject({ id: 'otto', question: 'WebGL 1 or 2?' });
    expect(field()).toHaveValue('');
    const card = () => document.querySelector<HTMLElement>('.cw-aside')!;
    expect(card()).toHaveTextContent('Aside · outside the thread, Otto keeps working');
    expect(card()).toHaveTextContent('Otto is answering aside…');
    // Meanwhile the daemon takes no other text: send waits.
    await user.type(field(), 'next');
    expect(screen.getByRole('button', { name: 'Send' })).toBeDisabled();
    const askedAt = new Date().toISOString();
    emit({ type: 'session.aside', id: 'otto', aside: { rid: 'someone-else', question: 'x', askedAt, state: 'answered', answer: 'not ours' } } as ServerMessage);
    expect(card()).not.toHaveTextContent('not ours');
    emit({ type: 'session.aside', id: 'otto', aside: { rid: ask.rid, question: 'WebGL 1 or 2?', askedAt, state: 'answered', answer: 'WebGL **2**.' } } as ServerMessage);
    expect(card().querySelector('.cw-aside-a')).toHaveTextContent('WebGL 2.');
    expect(screen.getByRole('button', { name: 'Send' })).toBeEnabled();
    await user.click(screen.getByRole('button', { name: 'Close the aside' }));
    expect(document.querySelector('.cw-aside')).toBeNull();
  });

  it('an aside Ledge could not read points to the Terminal view', async () => {
    const { user, sent, emit } = shown({}, { thread: true });
    await user.type(field(), '/btw why?{Enter}');
    const { rid } = sent.find(m => m.type === 'session.aside') as Extract<ClientMessage, { type: 'session.aside' }>;
    emit({ type: 'session.aside', id: 'otto', aside: { rid, question: 'why?', askedAt: new Date().toISOString(), state: 'failed', cause: 'unreadable' } } as ServerMessage);
    expect(document.querySelector('.cw-aside-failed')).toHaveTextContent('Ledge could not read the answer: it is in Otto’s terminal.');
    await user.click(screen.getByRole('button', { name: 'Open the Terminal view' }));
    expect(onTerminal).toHaveBeenCalledOnce();
  });

  it('is no aside on another harness, on a daemon that takes none, or while a request is open: no dashed frame', async () => {
    const codex = shown({ tool: 'codex' });
    await codex.user.type(field(), '/btw why?');
    expect(row()).not.toHaveClass('btw');
    cleanup();
    const old = shown({}, { aside: false });
    await old.user.type(field(), '/btw why?');
    expect(row()).not.toHaveClass('btw');
    cleanup();
    const asked = shown({ state: 'waiting_permission', pending: { kind: 'permission', text: 'npm test', tool: 'Bash', source: 'hook' } } as Partial<Session>);
    await asked.user.type(field(), '/btw why?');
    expect(row()).not.toHaveClass('btw');
    expect(asked.sent.some(m => m.type === 'session.aside')).toBe(false);
  });

  it('while an aside is answered, send waits and says why; stopping stays', async () => {
    const { user } = shown({ state: 'working' }, { thread: true });
    await user.type(field(), '/btw why?{Enter}');
    expect(document.querySelector('.reply-hint')).toHaveTextContent('Otto is answering aside: you can send once it has answered.');
    expect(screen.getByRole('button', { name: 'Interrupt Otto' })).toBeEnabled();
    await user.type(field(), 'next');
    expect(screen.getByRole('button', { name: 'Send' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Send' })).toHaveAttribute('title', 'Otto is answering aside: you can send once it has answered.');
  });

  it.each([
    ['not_empty', 'Unsent text is waiting in Otto’s terminal: the aside was not asked. Send or clear that text, then ask again.', true],
    ['busy', 'Otto cannot take an aside right now: ask again in a moment.', true],
    ['no_panel', 'Otto did not open the aside: nothing was answered. This Claude Code may not know /btw.', true],
    ['timeout', 'The answer took too long: it may be incomplete, in Otto’s terminal.', true],
    ['interrupted', 'The aside was cut off before the answer, by a request or by Otto stopping.', true],
    ['invalid', 'The aside did not go through.', true],
    ['read_only', 'The aside did not go through: Ledge cannot type /btw into this session.', false]
  ] as const)('a failed aside says why by its cause: %s', async (cause, text, link) => {
    const { user, sent, emit } = shown({}, { thread: true });
    await user.type(field(), '/btw why?{Enter}');
    const { rid } = sent.find(m => m.type === 'session.aside') as Extract<ClientMessage, { type: 'session.aside' }>;
    emit({ type: 'session.aside', id: 'otto', aside: { rid, question: 'why?', askedAt: new Date().toISOString(), state: 'failed', cause } } as ServerMessage);
    expect(document.querySelector('.cw-aside-failed')).toHaveTextContent(text);
    expect(screen.queryByRole('button', { name: 'Open the Terminal view' }) !== null).toBe(link);
  });

  it('an answer cut short says the rest is in the terminal', async () => {
    const { user, sent, emit } = shown({}, { thread: true });
    await user.type(field(), '/btw why?{Enter}');
    const { rid } = sent.find(m => m.type === 'session.aside') as Extract<ClientMessage, { type: 'session.aside' }>;
    emit({ type: 'session.aside', id: 'otto', aside: { rid, question: 'why?', askedAt: new Date().toISOString(), state: 'answered', answer: 'Because…', truncated: true } } as ServerMessage);
    expect(document.querySelector('.cw-aside-cut')).toHaveTextContent('Answer cut short: the rest is in Otto’s terminal.');
  });

  it('an aside still waiting when its machine goes offline fails, without the Terminal link', async () => {
    const { user } = shown({}, { thread: true });
    await user.type(field(), '/btw why?{Enter}');
    act(() => failAsking('otto'));
    expect(document.querySelector('.cw-aside-failed')).toHaveTextContent(/^The connection to .+ dropped before the answer: check Otto’s terminal once reconnected\.$/);
    expect(screen.queryByRole('button', { name: 'Open the Terminal view' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Send' })).not.toHaveAttribute('title');
  });
});

describe('« ! »: the harness\'s shell mode (docs/mockups/ledge-shell-mode.html)', () => {
  it('on Claude Code, from the « ! »: the frame says so, the round button runs the command, Enter sends the text as typed', async () => {
    const { user, decisions } = shown();
    await user.type(field(), 'git status');
    expect(row()).not.toHaveClass('shell');
    await user.clear(field());
    await user.type(field(), '!git status');
    expect(row()).toHaveClass('shell');
    expect(row()).toHaveTextContent('shellShell command: Otto runs it as typed, without the model; the output joins its context');
    expect(row().querySelector('.cw-bar-slot')).toBeNull();
    expect(screen.getByRole('button', { name: 'Run the command' })).toHaveAttribute('title', 'Run the command');
    await user.keyboard('{Enter}');
    expect(decisions.reply).toHaveBeenCalledWith(expect.objectContaining({ id: 'otto' }), '!git status', expect.anything(), expect.anything());
    expect(field()).toHaveValue('');
    expect(row()).not.toHaveClass('shell');
    expect(row().querySelector('.cw-bar-slot .test-bar')).not.toBeNull();
  });

  it('leaves the mode when the « ! » goes, and only a leading « ! » enters it', async () => {
    const { user } = shown();
    await user.type(field(), '!ls');
    expect(row()).toHaveClass('shell');
    await user.type(field(), '{Home}{Delete}');
    expect(field()).toHaveValue('ls');
    expect(row()).not.toHaveClass('shell');
    expect(screen.getByRole('button', { name: 'Send' })).toBeEnabled();
    await user.clear(field());
    await user.type(field(), 'say hi!');
    expect(row()).not.toHaveClass('shell');
  });

  it('on Codex too; on Cursor, OMP or agy a « ! » stays an ordinary instruction; never while a request is open', async () => {
    const codex = shown({ tool: 'codex' });
    await codex.user.type(field(), '!ls');
    expect(row()).toHaveClass('shell');
    cleanup();
    for (const tool of ['cursor', 'omp', 'agy'] as const) {
      const other = shown({ tool } as Partial<Session>);
      await other.user.type(field(), '!ls');
      expect(row(), tool).not.toHaveClass('shell');
      expect(screen.getByRole('button', { name: 'Send' })).toBeEnabled();
      cleanup();
    }
    const asked = shown({ state: 'waiting_permission', pending: { kind: 'permission', text: 'npm test', tool: 'Bash', source: 'hook' } } as Partial<Session>);
    await asked.user.type(field(), '!ls');
    expect(row()).not.toHaveClass('shell');
    expect(screen.queryByRole('button', { name: 'Run the command' })).toBeNull();
  });

  it('in French', async () => {
    const env = fakeClient(true);
    const session = fakeSession('otto', { name: 'Otto', cwd: '/w/ledge', state: 'idle' });
    const decisions = { busy: () => false, reply: vi.fn(() => true), decide: vi.fn(() => true), answer: vi.fn() } as unknown as Decisions;
    render(
      <LangProvider lang="fr">
        <Reply session={session} helper={null} asker="Otto" since="" decisions={decisions} memory={createSessionMemory()} memoKey="otto" notify={() => {}} dispatch={() => {}}
          focusOnArrival={false} keys={{ current: null }} onReadPlan={() => {}} client={env.client} modelChip={false} ide bar={<span className="test-bar" />} />
      </LangProvider>
    );
    await userEvent.setup().type(screen.getByRole('textbox'), '!ls');
    expect(row()).toHaveTextContent('shellCommande shell : Otto la lance telle quelle, sans le modèle ; le résultat rejoint son contexte');
    expect(screen.getByRole('button', { name: 'Lancer la commande' })).toBeInTheDocument();
  });
});

describe('« ! » with images attached before it (design-ux, row 1ebb69ac)', () => {
  const png = () => new File([new Uint8Array(8)], 'shot.png', { type: 'image/png' });
  const chips = () => [...document.querySelectorAll('[data-chip]')];
  beforeEach(() => {
    setCodecForTests({ async decode() { return { width: 800, height: 600, async draw() { return { async encode(mime: 'image/webp' | 'image/jpeg') { return new Blob([new Uint8Array(1000)], { type: mime }); } }; } }; } });
  });
  afterEach(() => { setCodecForTests(null); });

  it('the command goes alone; the chips stay for the next instruction, which takes them', async () => {
    const { user, decisions, sent, emit } = shown();
    fireEvent.paste(field(), { clipboardData: { files: [png()], items: [], types: ['Files'], getData: () => '' } });
    await waitFor(() => expect(sent.some(m => m.type === 'attachment.put')).toBe(true));
    const put = sent.find(m => m.type === 'attachment.put') as Extract<ClientMessage, { type: 'attachment.put' }>;
    emit({ type: 'attachment.stored', requestId: put.requestId, ref: { id: 'a'.repeat(64), mime: 'image/webp', width: 800, height: 600, bytes: 12_000, preview: true } } as ServerMessage);
    await waitFor(() => expect(chips()[0]).toHaveAttribute('data-chip', 'ready'));
    await user.type(field(), '!git status');
    expect(screen.getByRole('button', { name: 'Run the command' })).toBeEnabled();
    await user.keyboard('{Enter}');
    expect(decisions.reply).toHaveBeenLastCalledWith(expect.objectContaining({ id: 'otto' }), '!git status', expect.anything(), expect.objectContaining({ attachments: [] }));
    expect(chips()).toHaveLength(1);
    await user.type(field(), 'Look');
    await user.keyboard('{Enter}');
    expect(decisions.reply).toHaveBeenLastCalledWith(expect.objectContaining({ id: 'otto' }), 'Look', expect.anything(), expect.objectContaining({ attachments: ['a'.repeat(64)] }));
    expect(chips()).toHaveLength(0);
  });

  it('an image still uploading does not hold the command back', async () => {
    const { user, decisions } = shown();
    fireEvent.paste(field(), { clipboardData: { files: [png()], items: [], types: ['Files'], getData: () => '' } });
    await waitFor(() => expect(chips()).toHaveLength(1));
    await user.type(field(), '!ls');
    expect(screen.getByRole('button', { name: 'Run the command' })).toBeEnabled();
    await user.keyboard('{Enter}');
    expect(decisions.reply).toHaveBeenLastCalledWith(expect.objectContaining({ id: 'otto' }), '!ls', expect.anything(), expect.objectContaining({ attachments: [] }));
    expect(chips()).toHaveLength(1);
  });
});

describe('local dictation in the reply field (docs/mockups/voice-dictation, board 5)', () => {
  const mic = (name: string | RegExp) => screen.getByRole('button', { name });
  async function on(status: VoiceStatus = ready()) {
    setDictationPrefs({ enabled: true });
    bridge.voiceStatus.mockResolvedValue(status);
    const env = shown();
    await flush();
    return env;
  }

  it('idle mic shows the shortcut tooltip and keeps focus in the field', async () => {
    await on();
    const button = mic('Dictate');
    const tip = screen.getByRole('tooltip');
    expect(tip).toHaveTextContent('Dictate · hold Ctrl Space');
    expect(tip.querySelectorAll('kbd')).toHaveLength(2);
    expect(button).toHaveAttribute('aria-describedby', tip.id);
    field().focus();
    expect(fireEvent.mouseDown(button)).toBe(false);
    fireEvent.click(button);
    expect(field()).toHaveFocus();
    expect(bridge.voiceStart).toHaveBeenCalledTimes(1);
  });

  it('listening shows the timer, the waveform and the hint', async () => {
    await on();
    field().focus();
    fireEvent.keyDown(field(), { key: ' ', code: 'Space', ctrlKey: true });
    expect(bridge.voiceStart).toHaveBeenCalledTimes(1);
    const stop = mic('Stop dictation');
    expect(stop).toHaveClass('live');
    expect(stop).toHaveAttribute('aria-pressed', 'true');
    const listen = row().querySelector('.cw-listen')!;
    expect(listen.querySelector('.cw-listen-time')).toHaveTextContent('0:00');
    expect(listen.querySelectorAll('.cw-wave i')).toHaveLength(18);
    expect(listen).toHaveTextContent('Release to finish · Esc cancels');
    // The session bar gives the row up while listening, and comes back after.
    expect(row().querySelector('.test-bar')).toBeNull();
    expect(screen.queryByRole('tooltip')).toBeNull();
    fireEvent.keyDown(field(), { key: 'Escape' });
    expect(row().querySelector('.cw-listen')).toBeNull();
    expect(row().querySelector('.test-bar')).not.toBeNull();
    expect(field()).toHaveFocus();
  });

  it('revisable tail is rendered in secondary ink', async () => {
    await on();
    await userEvent.setup().type(field(), 'Bonjour');
    fireEvent.keyDown(field(), { key: ' ', code: 'Space', ctrlKey: true });
    voice('partial', { stable: 'relance', tail: ' les tests' });
    expect(field()).toHaveValue('Bonjour relance les tests');
    expect(field()).toHaveClass('cw-dictating');
    const mirror = document.querySelector('.cw-dict-mirror')!;
    expect(mirror.textContent).toBe('Bonjour relance les tests');
    expect(mirror.querySelector('.cw-tail')!.textContent).toBe(' les tests');
    voice('partial', { stable: 'relance les tests', tail: '' });
    expect(document.querySelector('.cw-tail')).toBeNull();
  });

  it('preparing shows the ring with the percent and is disabled', async () => {
    await on(ready({ models: { turbo: false, small: false }, loaded: null, download: { model: 'turbo', done: 42, total: 100, bps: 1, state: 'running' } }));
    const button = mic('Dictation: preparing, 42%');
    expect(button).toBeDisabled();
    expect(button.querySelector('.cw-mic-ring')).not.toBeNull();
    expect(screen.getByRole('tooltip')).toHaveTextContent('Dictation: preparing the model, 42%');
    fireEvent.keyDown(field(), { key: ' ', code: 'Space', ctrlKey: true });
    expect(bridge.voiceStart).not.toHaveBeenCalled();
  });

  it('a missing model with no download running says so, greyed, with the way to Settings', async () => {
    await on(ready({ models: { turbo: false, small: false }, loaded: null }));
    expect(screen.getByRole('tooltip')).toHaveTextContent('Model missing · download it in Settings');
    fireEvent.click(mic('Model missing'));
    expect(dispatch).toHaveBeenCalledWith({ type: 'settings', section: 'dictation' });
  });

  it('off mic opens Settings › Dictée', async () => {
    shown();
    await flush();
    const button = mic('Dictation off');
    expect(screen.getByRole('tooltip')).toHaveTextContent('Dictation off · turn it on in Settings');
    fireEvent.click(button);
    expect(dispatch).toHaveBeenCalledWith({ type: 'settings', section: 'dictation' });
    expect(bridge.voiceStart).not.toHaveBeenCalled();
    dispatch.mockReset();
    fireEvent.click(screen.getByRole('button', { name: 'turn it on in Settings' }));
    expect(dispatch).toHaveBeenCalledWith({ type: 'settings', section: 'dictation' });
  });

  it('blocked notice opens Windows settings', async () => {
    await on();
    expect(screen.queryByRole('status')).toBeNull();
    fireEvent.keyDown(field(), { key: ' ', code: 'Space', ctrlKey: true });
    voice('state', { phase: 'error', error: 'mic-blocked' });
    const notice = screen.getByRole('status');
    expect(notice).toHaveTextContent('Windows does not let desktop apps use the microphone.');
    // The mic is back to idle, to try again.
    expect(mic('Dictate')).toBeEnabled();
    fireEvent.click(screen.getByRole('button', { name: 'Open Windows settings' }));
    expect(bridge.openMicPrivacy).toHaveBeenCalledTimes(1);
    // Acted on, the notice goes.
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('a model that fails shows a notice with the way to Settings, never the engine\'s words', async () => {
    await on();
    fireEvent.keyDown(field(), { key: ' ', code: 'Space', ctrlKey: true });
    voice('state', { phase: 'error', error: 'engine', detail: 'failed to decode' });
    const notice = screen.getByRole('status');
    expect(notice).toHaveTextContent('Dictation failed: the model is not responding. If it happens again, delete it and download it again in Settings › Dictation.');
    expect(notice).not.toHaveTextContent('failed to decode');
    fireEvent.click(within(notice).getByRole('button', { name: 'Settings › Dictation' }));
    expect(dispatch).toHaveBeenCalledWith({ type: 'settings', section: 'dictation' });
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('a model file gone shows a notice with the way to Settings', async () => {
    await on();
    fireEvent.keyDown(field(), { key: ' ', code: 'Space', ctrlKey: true });
    voice('state', { phase: 'error', error: 'model-missing' });
    expect(screen.getByRole('status')).toHaveTextContent('The dictation model cannot be found. Download it again in Settings › Dictation.');
  });

  it('the notice belongs to the field that tried: an error of another field\'s dictation shows none here', async () => {
    await on();
    voice('state', { phase: 'error', error: 'mic-blocked' });
    expect(screen.queryByRole('status')).toBeNull();
    expect(mic('Dictate')).toBeEnabled();
  });

  it('a new dictation puts the last one\'s notice away', async () => {
    await on();
    fireEvent.keyDown(field(), { key: ' ', code: 'Space', ctrlKey: true });
    voice('state', { phase: 'error', error: 'no-device' });
    expect(screen.getByRole('status')).toBeInTheDocument();
    fireEvent.keyDown(field(), { key: ' ', code: 'Space', ctrlKey: true });
    expect(screen.queryByRole('status')).toBeNull();
    expect(row().querySelector('.cw-listen')).not.toBeNull();
  });

  it('dictating mid-draft greys the dictated tail, not the same word typed further on', async () => {
    await on();
    fireEvent.change(field(), { target: { value: 'le chat et le chien' } });
    field().focus();
    (field() as HTMLTextAreaElement).setSelectionRange(7, 7);
    fireEvent.keyDown(field(), { key: ' ', code: 'Space', ctrlKey: true });
    voice('partial', { stable: '', tail: 'le' });
    expect(field()).toHaveValue('le chat le et le chien');
    const tail = document.querySelector('.cw-dict-mirror .cw-tail')!;
    expect(tail.textContent).toBe('le');
    expect(tail.previousSibling?.textContent).toBe('le chat ');
    expect(tail.nextSibling?.textContent).toBe(' et le chien');
  });

  it('Enter while listening ends the dictation and sends the final text, not the partial', async () => {
    const { decisions } = await on();
    field().focus();
    fireEvent.keyDown(field(), { key: ' ', code: 'Space', ctrlKey: true });
    voice('partial', { stable: 'relance', tail: ' les' });
    expect(fireEvent.keyDown(field(), { key: 'Enter' })).toBe(false);
    expect(bridge.voiceStop).toHaveBeenCalledTimes(1);
    expect(decisions.reply).not.toHaveBeenCalled();
    expect(field()).toHaveValue('relance les');
    voice('state', { phase: 'transcribing' });
    voice('final', { text: 'relance les tests' });
    await flush();
    expect(decisions.reply).toHaveBeenCalledWith(expect.objectContaining({ id: 'otto' }), 'relance les tests', expect.any(Function), expect.anything());
  });

  it('Enter while listening with an empty final sends nothing', async () => {
    const { decisions } = await on();
    field().focus();
    fireEvent.keyDown(field(), { key: ' ', code: 'Space', ctrlKey: true });
    voice('partial', { stable: '', tail: 'euh' });
    fireEvent.keyDown(field(), { key: 'Enter' });
    voice('state', { phase: 'transcribing' });
    voice('final', { text: '  ' });
    await flush();
    expect(decisions.reply).not.toHaveBeenCalled();
    expect(field()).toHaveValue('');
  });

  it('the round send button while listening waits for the final text, sends it once, and leaves the field to it', async () => {
    const { decisions } = await on();
    fireEvent.click(mic('Dictate'));
    voice('partial', { stable: 'relance', tail: ' les' });
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    expect(bridge.voiceStop).toHaveBeenCalledTimes(1);
    expect(decisions.reply).not.toHaveBeenCalled();
    expect(field()).toHaveValue('relance les');
    // A second click while the final pass runs asks nothing more.
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    expect(bridge.voiceStop).toHaveBeenCalledTimes(1);
    voice('state', { phase: 'transcribing' });
    voice('final', { text: 'relance les tests' });
    voice('state', { phase: 'idle' });
    await flush();
    expect(decisions.reply).toHaveBeenCalledTimes(1);
    expect(decisions.reply).toHaveBeenCalledWith(expect.objectContaining({ id: 'otto' }), 'relance les tests', expect.any(Function), expect.anything());
    expect(field()).toHaveValue('');
  });

  it('the round send button while listening with an empty final sends nothing', async () => {
    const { decisions } = await on();
    fireEvent.click(mic('Dictate'));
    voice('partial', { stable: '', tail: 'euh' });
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    voice('final', { text: '' });
    await flush();
    expect(decisions.reply).not.toHaveBeenCalled();
    expect(field()).toHaveValue('');
  });

  it('after a mic click (toggle mode) the hint says to click again; after a hold, to release', async () => {
    await on();
    fireEvent.click(mic('Dictate'));
    expect(row().querySelector('.cw-listen')).toHaveTextContent('Click to finish · Esc cancels');
    fireEvent.keyDown(field(), { key: 'Escape' });
    fireEvent.keyDown(field(), { key: ' ', code: 'Space', ctrlKey: true });
    expect(row().querySelector('.cw-listen')).toHaveTextContent('Release to finish · Esc cancels');
  });

  it('no microphone: the notice says so and its link opens Settings › Dictée', async () => {
    await on();
    fireEvent.keyDown(field(), { key: ' ', code: 'Space', ctrlKey: true });
    voice('state', { phase: 'error', error: 'no-device' });
    expect(screen.getByRole('status')).toHaveTextContent('No microphone found. Plug one in or choose one in Settings › Dictation.');
    fireEvent.click(screen.getByRole('button', { name: 'Settings › Dictation' }));
    expect(dispatch).toHaveBeenCalledWith({ type: 'settings', section: 'dictation' });
  });

  it('in French: the shortcut\'s keys and the hint as the mockup writes them', async () => {
    setDictationPrefs({ enabled: true });
    const env = fakeClient(true);
    const session = fakeSession('otto', { name: 'Otto', cwd: '/w/ledge', state: 'idle' });
    const decisions = { busy: () => false, reply: vi.fn(() => true), decide: vi.fn(() => true), answer: vi.fn() } as unknown as Decisions;
    render(
      <LangProvider lang="fr">
        <Reply session={session} helper={null} asker="Otto" since="" decisions={decisions} memory={createSessionMemory()} memoKey="otto" notify={() => {}} dispatch={dispatch}
          focusOnArrival={false} keys={{ current: null }} onReadPlan={() => {}} client={env.client} modelChip={false} ide />
      </LangProvider>
    );
    await flush();
    expect(screen.getByRole('tooltip')).toHaveTextContent('Dicter · maintenir Ctrl Espace');
    const ta = screen.getByRole('textbox');
    ta.focus();
    fireEvent.keyDown(ta, { key: ' ', code: 'Space', ctrlKey: true });
    expect(row().querySelector('.cw-listen')).toHaveTextContent('Relâchez pour finir · Échap annule');
  });
});
