import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { ClientMessageSchema, PendingSchema, ThreadItemSchema, offersAutoMode, type Pending, type Session, type SessionEvent } from '@ledge/protocol';
import { PhoneClientMessageSchema } from '@ledge/protocol';
import { claudeAdapter } from '../src/adapters/claude.js';
import { reduce } from '../src/daemon/state.js';
import { answerFor } from '../src/tui/model/pending.js';

// « Allow and switch to auto mode » (docs/mockups/ledge-claude-auto-mode.md, approved 1a 2a 3a): offered only where Claude
// Code's dialog on screen has that row, sent as an `accept` with the `toAuto` marker, typed as that row's digit.
const fx = (n: string) => readFileSync(new URL(`./fixtures/panes/${n}.txt`, import.meta.url), 'utf8');
const bash = fx('claude2-353-permission-bash');   // 1. Yes · 2. … always allow access … · 3. Yes, and switch to auto mode · 4. No
const write = fx('claude2-353-permission-write'); // 1. Yes · 2. … accept edits … for this session · 3. No
const perm: Pending = { kind: 'permission', text: 'touch zz-probe && ls', tool: 'Bash', source: 'hook' };
const diff: Pending = { kind: 'diff', text: 'Write notes.txt', tool: 'Write', source: 'hook' };

describe('Claude Code 2.1.353: the auto-mode row, read on the dialog (real captures)', () => {
  it('the Bash dialog offers it, the Write dialog does not', () => {
    expect(claudeAdapter.detectPrompt(bash)).toMatchObject({ kind: 'permission', autoMode: true });
    expect(claudeAdapter.detectPrompt(write)).not.toHaveProperty('autoMode');
    // A plan's « use auto mode » is not this offer: a plan is accepted as it was asked.
    expect(claudeAdapter.detectPrompt(fx('claude2-plan'))).not.toHaveProperty('autoMode');
  });

  it('accept with toAuto types the row read on screen; plain accept and always never pick it', () => {
    expect(claudeAdapter.keysFor('accept', perm, bash, undefined, true)).toEqual([{ text: '3' }]);
    expect(claudeAdapter.keysFor('accept', perm, bash)).toEqual([{ text: '1' }]);
    expect(claudeAdapter.keysFor('always', perm, bash)).toEqual([{ text: '2' }]);
    // The row moved (an older or newer layout): its digit is the one on screen.
    const moved = bash.replace('2. Yes, and always allow access to /home/dev/probe from this project\n', '')
      .replace('3. Yes, and switch to auto mode', '2. Yes, and switch to auto mode').replace('4. No', '3. No');
    expect(claudeAdapter.keysFor('accept', perm, moved, undefined, true)).toEqual([{ text: '2' }]);
  });

  it('« auto mode » elsewhere in an option is not the offer: a folder named so (review f6f4dd66)', () => {
    const folder = bash.replace('/home/dev/probe from this project', '/home/dev/auto mode from this project');
    expect(folder).toContain('always allow access to /home/dev/auto mode');
    // The real row is still the one typed; « always » is the folder's row.
    expect(claudeAdapter.detectPrompt(folder)).toMatchObject({ autoMode: true });
    expect(claudeAdapter.keysFor('accept', perm, folder, undefined, true)).toEqual([{ text: '3' }]);
    // Without the real row, nothing is offered and nothing typed, whatever the folder is called.
    const noRow = folder.replace(/ +3\. Yes, and switch to auto mode[^\n]*\n/, '').replace('4. No', '3. No');
    expect(claudeAdapter.detectPrompt(noRow)).not.toHaveProperty('autoMode');
    expect(() => claudeAdapter.keysFor('accept', perm, noRow, undefined, true)).toThrow('no "auto mode" option in this dialog, answer in the terminal');
    // Two rows that read as the switch cannot be told apart: neither is offered nor typed.
    const twice = bash.replace('2. Yes, and always allow access to /home/dev/probe from this project', '2. Yes, and switch to auto mode now');
    expect(claudeAdapter.detectPrompt(twice)).not.toHaveProperty('autoMode');
    expect(() => claudeAdapter.keysFor('accept', perm, twice, undefined, true)).toThrow('no "auto mode" option in this dialog, answer in the terminal');
  });

  it('refused where the dialog has no such row: the Write dialog, a question, a plan, nothing read', () => {
    const refused = 'no "auto mode" option in this dialog, answer in the terminal';
    expect(() => claudeAdapter.keysFor('accept', diff, write, undefined, true)).toThrow(refused);
    expect(() => claudeAdapter.keysFor('accept', { ...perm, autoMode: true }, bash.replace(/ +3\. Yes, and switch to auto mode[^\n]*\n/, '').replace('4. No', '3. No'), undefined, true)).toThrow(refused);
    expect(() => claudeAdapter.keysFor('accept', { kind: 'plan', text: '# Plan', source: 'hook' }, fx('claude2-plan'), undefined, true)).toThrow(refused);
    expect(() => claudeAdapter.keysFor('accept', perm, undefined, undefined, true)).toThrow(refused);
    // Only with accept: a refusal or « always » never switches the session.
    expect(() => claudeAdapter.keysFor('deny', perm, bash, undefined, true)).toThrow(refused);
    expect(() => claudeAdapter.keysFor('always', perm, bash, undefined, true)).toThrow(refused);
    // Another dialog than the request (a question): stale, before anything about auto mode.
    expect(() => claudeAdapter.keysFor('accept', perm, fx('claude2-question'), undefined, true)).toThrow('the request changed, look again');
  });
});

describe('the wire: an optional offer and an accept with a marker, read by older and newer parts', () => {
  const decide = { type: 'session.decide', id: 'a', decision: 'accept', toAuto: true, expect: { kind: 'permission', text: 'ls', key: 'k' } };
  it('a new daemon\'s offer and a new front\'s choice parse; an older front\'s message (no marker) still does', () => {
    expect(PendingSchema.parse({ ...perm, autoMode: true })).toMatchObject({ autoMode: true });
    expect(ClientMessageSchema.parse(decide)).toMatchObject({ decision: 'accept', toAuto: true });
    const { toAuto: _no, ...old } = decide;
    expect(ClientMessageSchema.parse(old)).not.toHaveProperty('toAuto');
    expect(PhoneClientMessageSchema.parse({ ...decide, op: '6f1c2a3e-0b1d-4c8e-9a7f-2d5e8b9c0a11', id: 'a' })).toMatchObject({ decision: 'accept', toAuto: true });
  });
  it('an older reader (its schema without the fields) reads an accept and a plain request: nothing refused', () => {
    // An older Desktop's schemas are these without the new optional keys: z.object drops a key it does not know.
    const oldPending = PendingSchema.omit({ autoMode: true });
    expect(oldPending.parse({ ...perm, autoMode: true })).toEqual(perm);
    const item = { kind: 'permission', id: 'p1', at: '2026-12-21T08:00:00.000Z', turn: 3, tool: 'Bash', text: 'ls', decision: 'accept', toAuto: true };
    expect(ThreadItemSchema.parse(item)).toMatchObject({ decision: 'accept', toAuto: true });
    // The decision stays one the enum of every version knows: never a new value an older front would refuse whole.
    expect((ThreadItemSchema.parse(item) as { decision?: string }).decision).toBe('accept');
  });
  it('offersAutoMode: a permission with the offer only', () => {
    expect(offersAutoMode({ ...perm, autoMode: true })).toBe(true);
    expect(offersAutoMode(perm)).toBe(false);
    expect(offersAutoMode({ ...diff, autoMode: true })).toBe(false);
    expect(offersAutoMode(undefined)).toBe(false);
  });
});

describe('the daemon: the offer read on screen follows the request the hook holds', () => {
  const T0 = '2026-12-21T08:00:00.000Z';
  const later = (ms: number) => new Date(Date.parse(T0) + ms).toISOString();
  const session = (extra: Partial<Session> = {}): Session => ({
    id: 'a', name: 'Rex', tool: 'claude', cwd: '/w/relay', project: 'relay', title: 'Rex · relay', tmuxSession: 'ledge-a',
    state: 'working', helpers: [], startedAt: T0, lastActivityAt: T0, source: 'launcher', ...extra
  });
  const pane = (autoMode: boolean): SessionEvent => ({ name: 'PanePrompt', at: later(9000), source: 'pane', kind: 'permission', text: 'touch zz-probe && ls', options: ['Yes', 'No'], ...(autoMode ? { autoMode: true } : {}) });
  const hook: SessionEvent = { name: 'PermissionRequest', at: later(1000), source: 'hook', tool: 'Bash', text: 'touch zz-probe && ls' };

  it('dialog first, then the hook: the hook\'s request keeps the offer', () => {
    const s = reduce(reduce(session(), { ...pane(true), at: later(500) }), hook);
    expect(s.pending).toMatchObject({ source: 'hook', text: 'touch zz-probe && ls', autoMode: true });
  });
  it('hook first, then the dialog: the offer is added, and taken back when a dialog without it is read', () => {
    const held = reduce(session(), hook);
    expect(held.pending).not.toHaveProperty('autoMode');
    const offered = reduce(held, pane(true));
    expect(offered.pending).toMatchObject({ source: 'hook', autoMode: true });
    expect(reduce(offered, pane(false)).pending).not.toHaveProperty('autoMode');
  });
  it('a dialog without the row offers nothing; a diff never takes it', () => {
    expect(reduce(session(), pane(false)).pending).not.toHaveProperty('autoMode');
    const edit = reduce(session(), { name: 'PermissionRequest', at: later(1000), source: 'hook', tool: 'Write', text: 'Write notes.txt' });
    expect(reduce(edit, pane(true)).pending).not.toHaveProperty('autoMode');
  });
});

describe('ledge tui: M allows and switches to auto mode where the dialog offers it', () => {
  const s = (pending?: Pending, extra: Partial<Session> = {}): Session => ({
    id: 'a', name: 'Rex', tool: 'claude', cwd: '/w', project: 'w', title: 'Rex', tmuxSession: 'ledge-a', state: 'waiting_permission',
    helpers: [], startedAt: '2026-12-21T08:00:00.000Z', lastActivityAt: '2026-12-21T08:00:00.000Z', source: 'launcher', ...(pending ? { pending } : {}), ...extra
  });
  it('offered: an accept with the marker; not offered: refused with its own reason', () => {
    expect(answerFor(s({ ...perm, autoMode: true }), 'M')).toEqual({ kind: 'decide', decision: 'accept', toAuto: true });
    expect(answerFor(s(perm), 'M')).toEqual({ kind: 'refused', why: 'noAutoMode' });
    expect(answerFor(s({ ...diff, autoMode: true }), 'M')).toEqual({ kind: 'refused', why: 'noAutoMode' });
    expect(answerFor(s({ kind: 'question', text: 'Which?', options: ['a'], source: 'pane' }), 'M')).toEqual({ kind: 'refused', why: 'noAutoMode' });
    expect(answerFor(s(undefined), 'M')).toEqual({ kind: 'refused', why: 'notNow' });
    expect(answerFor(s({ ...perm, autoMode: true }, { offline: true }), 'M')).toEqual({ kind: 'refused', why: 'offline' });
    // m (lowercase) stays the model's key.
    expect(answerFor(s({ ...perm, autoMode: true }), 'm')).toBeNull();
  });
});
