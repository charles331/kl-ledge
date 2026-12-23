import { describe, it, expect } from 'vitest';
import type { Session, SessionEvent, SessionState } from '@ledge/protocol';
import { backgroundOf, doingOf, pendingKey, RUNNING_MAX } from '@ledge/protocol';
import { reduce, answeredBy, doingLabel, HOOK_PRIORITY_MS, taskNotifications } from '../src/daemon/state.js';
import { INPUT_MAX, mapClaudeHook } from '../src/cli/hook.js';
import { riskOf } from '../src/mobile/risk.js';

const T0 = '2026-10-09T18:00:00.000Z';
const later = (ms: number) => new Date(Date.parse(T0) + ms).toISOString();

function session(state: SessionState, extra: Partial<Session> = {}): Session {
  return {
    id: '7f3a', name: 'Otto', tool: 'claude', cwd: '/w/harness-assistant', project: 'harness-assistant',
    title: 'Otto · harness-assistant', tmuxSession: 'ledge-7f3a', state, helpers: [],
    startedAt: T0, lastActivityAt: T0, source: 'launcher', ...extra
  };
}
const ev = (name: SessionEvent['name'], extra: Partial<SessionEvent> = {}): SessionEvent =>
  ({ name, at: later(5000), source: 'hook', ...extra });

const states: SessionState[] = ['starting', 'working', 'waiting_input', 'waiting_permission', 'idle', 'exited', 'error'];

describe('reduce: transition table', () => {
  it('dates a finished helper once and clears its finish date when it resumes', () => {
    const started = reduce(session('working'), ev('SubagentStart', { helperId: 'h' }));
    const stopped = reduce(started, ev('SubagentStop', { helperId: 'h', at: later(9000) }));
    expect(stopped.helpers[0]).toHaveProperty('finishedAt', later(9000));
    const repeated = reduce(stopped, ev('SubagentStop', { helperId: 'h', at: later(10000) }));
    expect(repeated.helpers[0]).toHaveProperty('finishedAt', later(9000));
    const resumed = reduce(repeated, ev('SubagentStart', { helperId: 'h', at: later(12000) }));
    expect(resumed.helpers[0]).not.toHaveProperty('finishedAt');
  });
  it('dates helpers when Cursor moves on or their parent exits', () => {
    for (const [tool, name] of [['cursor', 'Stop'], ['claude', 'SessionEnd'], ['codex', 'PaneGone']] as const) {
      const started = reduce(session('working', { tool }), ev('SubagentStart', { helperId: 'h' }));
      expect(reduce(started, ev(name, { at: later(9000) })).helpers[0]).toMatchObject({ state: 'exited', finishedAt: later(9000) });
    }
  });
  // [event, from-state] -> expected next state ('=' keeps the state)
  const table: Array<[SessionEvent, SessionState, SessionState | '=']> = [];
  for (const s of states) {
    const terminal = s === 'exited';
    // A launch, a /clear or a resume starts no turn (only a prompt does): the state stays, so nothing "finishes".
    table.push([ev('SessionStart'), s, '=']);
    table.push([ev('UserPromptSubmit'), s, terminal ? '=' : 'working']);
    table.push([ev('PreToolUse', { tool: 'Bash' }), s, terminal ? '=' : 'working']);
    table.push([ev('PreToolUse', { tool: 'AskUserQuestion', text: 'Which one?', options: ['a', 'b'] }), s, terminal ? '=' : 'waiting_input']);
    table.push([ev('PreToolUse', { tool: 'ExitPlanMode', text: 'plan' }), s, terminal ? '=' : 'waiting_permission']);
    table.push([ev('PermissionRequest', { tool: 'Bash', text: 'npm test' }), s, terminal ? '=' : 'waiting_permission']);
    table.push([ev('Notification', { kind: 'permission', text: 'Do you want to proceed?' }), s, terminal ? '=' : 'waiting_permission']);
    table.push([ev('Stop'), s, terminal ? '=' : 'idle']);
    table.push([ev('SessionEnd', { exitCode: 0 }), s, 'exited']);
    table.push([ev('PaneGone', { source: 'daemon' }), s, 'exited']);
    table.push([ev('InjectFailed', { source: 'daemon', text: 'prompt still visible' }), s, terminal ? '=' : 'error']);
    table.push([ev('Decided', { source: 'daemon' }), s, terminal ? '=' : 'working']);
    table.push([ev('PanePrompt', { source: 'pane', kind: 'permission', text: 'Do you want to proceed?' }), s, terminal ? '=' : 'waiting_permission']);
    table.push([ev('PaneChanged', { source: 'pane' }), s, '=']);
    // The pane shows Claude waiting for a prompt: a turn that ended with no Stop, or a request answered in the terminal.
    table.push([ev('PaneIdle', { source: 'pane' }), s, s === 'idle' || s === 'exited' || s === 'error' ? '=' : 'idle']);
    table.push([ev('Notification', { kind: 'question', text: 'Claude is waiting for your input' }), s, '=']);
    table.push([ev('PostToolUse', { tool: 'Bash' }), s, terminal ? '=' : 'working']);
    table.push([ev('PostToolUseFailure', { tool: 'Bash' }), s, terminal ? '=' : 'working']);
    table.push([ev('PostToolUseFailure', { tool: 'Bash', interrupt: true }), s, terminal ? '=' : 'idle']);
    // A failure after the turn already ended (Cursor Agent's stray one after an abort) leaves the rest alone.
    table.push([ev('StopFailure', { text: 'rate_limit' }), s, terminal || s === 'idle' ? '=' : 'error']);
    table.push([ev('SubagentStart', { helperId: 'a1', tool: 'Explore' }), s, '=']);
    table.push([ev('SubagentStop', { helperId: 'a1', tool: 'Explore' }), s, '=']);
    // Fired inside a subagent: the parent's state never moves, except a helper permission over no pending.
    table.push([ev('PreToolUse', { tool: 'Bash', helperId: 'a1' }), s, '=']);
    table.push([ev('PostToolUse', { tool: 'Bash', helperId: 'a1' }), s, '=']);
    table.push([ev('PostToolUseFailure', { tool: 'Bash', helperId: 'a1' }), s, '=']);
    table.push([ev('Notification', { kind: 'permission', text: 'Claude needs your permission', helperId: 'a1' }), s, '=']);
    table.push([ev('PermissionRequest', { tool: 'Bash', text: 'npm test', helperId: 'a1' }), s, terminal ? '=' : 'waiting_permission']);
  }
  it('a cleared conversation takes its last reply with it, a resumed or compacted one keeps it', () => {
    const s = session('idle', { lastReply: { text: 'Fini.', at: later(0) } });
    const cleared = reduce(s, ev('SessionStart', { cleared: true }));
    expect(cleared).not.toHaveProperty('lastReply');
    expect(cleared.state).toBe('idle');
    expect(reduce(s, ev('SessionStart')).lastReply).toEqual(s.lastReply);
  });
  it('SessionStart only moves the hook clocks: a launch stays starting, a /clear or resume stays idle', () => {
    for (const from of ['starting', 'idle'] as const) {
      const next = reduce(session(from), ev('SessionStart'));
      expect(next).toMatchObject({ state: from, lastHookAt: later(5000), lastActivityAt: later(5000) });
    }
  });
  for (const [event, from, to] of table) {
    it(`${event.name}${event.tool ? '(' + event.tool + ')' : ''} from ${from} -> ${to === '=' ? from : to}`, () => {
      const next = reduce(session(from), event);
      expect(next.state).toBe(to === '=' ? from : to);
    });
  }
});

describe('reduce: pending rules', () => {
  it('PermissionRequest sets a hook-sourced permission pending with the command text', () => {
    const next = reduce(session('working'), ev('PermissionRequest', { tool: 'Bash', text: 'npm test' }));
    expect(next.pending).toEqual({ kind: 'permission', text: 'npm test', tool: 'Bash', source: 'hook' });
  });
  it('AskUserQuestion sets a question pending with options', () => {
    const next = reduce(session('working'), ev('PreToolUse', { tool: 'AskUserQuestion', text: 'Which one?', options: ['Backfill', 'Shadow'] }));
    expect(next.pending).toEqual({ kind: 'question', text: 'Which one?', options: ['Backfill', 'Shadow'], source: 'hook' });
  });
  it('AskUserQuestion keeps its option descriptions; a pane prompt with new options drops the old ones', () => {
    const next = reduce(session('working'), ev('PreToolUse', { tool: 'AskUserQuestion', text: 'Which one?', options: ['Backfill', 'Shadow'], optionDetails: ['Copies the history.', ''] }));
    expect(next.pending).toEqual({ kind: 'question', text: 'Which one?', options: ['Backfill', 'Shadow'], optionDetails: ['Copies the history.', ''], source: 'hook' });
    const pane = reduce(session('working'), ev('PanePrompt', { source: 'pane', kind: 'question', text: 'Which one?', options: ['A', 'B'], optionDetails: ['', ''] }));
    expect(pane.pending).toEqual({ kind: 'question', text: 'Which one?', options: ['A', 'B'], source: 'pane' });
  });
  it('ExitPlanMode sets a plan pending', () => {
    const next = reduce(session('working'), ev('PreToolUse', { tool: 'ExitPlanMode', text: 'Fix three findings' }));
    expect(next.pending?.kind).toBe('plan');
  });
  it('ExitPlanMode carries the whole plan to review, its first line staying the summary', () => {
    const plan = '# Plan: add README.md\n\n## Steps\n\n1. Create README.md\n2. Read it back';
    const next = reduce(session('working'), ev('PreToolUse', { tool: 'ExitPlanMode', text: '# Plan: add README.md', toolInput: { plan } }));
    expect(next.pending).toEqual({ kind: 'plan', text: '# Plan: add README.md', body: plan, source: 'hook' });
    // Claude's PermissionRequest for the same call keeps the plan.
    expect(reduce(next, ev('PermissionRequest', { tool: 'ExitPlanMode', text: '# Plan: add README.md', toolInput: { plan } })).pending?.body).toBe(plan);
  });
  it('the transcript a hook names becomes the session transcript (it follows /clear and --resume), never a helper one', () => {
    const s = session('working', { transcriptPath: '/c/projects/-w/launch.jsonl' });
    expect(reduce(s, ev('UserPromptSubmit', { text: 'go', transcriptPath: '/c/projects/-w/after-clear.jsonl' })).transcriptPath).toBe('/c/projects/-w/after-clear.jsonl');
    expect(reduce(s, ev('SubagentStop', { helperId: 'h1', transcriptPath: '/c/projects/-w/launch/subagents/agent-h1.jsonl' })).transcriptPath).toBe('/c/projects/-w/launch.jsonl');
    expect(reduce(s, ev('PaneChanged', { source: 'pane' })).transcriptPath).toBe('/c/projects/-w/launch.jsonl');
  });
  it('a plan read in the terminal keeps its body (Cursor, Claude without hooks)', () => {
    const next = reduce(session('working', { tool: 'cursor' }), ev('PanePrompt', { source: 'pane', kind: 'plan', text: 'Add line d', body: 'Add line d\n\nAppend d.', options: ['Yes, build locally'] }));
    expect(next.pending).toMatchObject({ kind: 'plan', text: 'Add line d', body: 'Add line d\n\nAppend d.', source: 'pane' });
  });
  it('a Stop whose reply is a proposed plan keeps that mark on the reply; the next ordinary Stop drops it', () => {
    const planned = reduce(session('working', { tool: 'codex' }), ev('Stop', { kind: 'plan', text: '# Add README\n\n## Changes\n\n- Add README.md' }));
    expect(planned.lastReply).toMatchObject({ text: '# Add README\n\n## Changes\n\n- Add README.md', plan: true });
    expect(reduce({ ...planned, state: 'working' }, ev('Stop', { text: 'Done.' })).lastReply).toEqual({ text: 'Done.', at: later(5000) });
  });
  it('Codex: "Implement this plan?" reads the plan the agent just proposed, its last reply', () => {
    const reply = { text: '# Add Red Banner\n\n1. Create banner.html\n2. Check it renders red', at: later(4000) };
    const s = session('idle', { tool: 'codex', lastReply: reply });
    const next = reduce(s, ev('PanePrompt', { source: 'pane', kind: 'plan', text: 'Implement this plan?', options: ['Yes, implement this plan', 'No, stay in Plan mode'] }));
    expect(next.pending).toMatchObject({ kind: 'plan', text: 'Implement this plan?', body: reply.text, source: 'pane' });
    // No reply to read: the summary alone, nothing made up.
    expect(reduce(session('idle', { tool: 'codex' }), ev('PanePrompt', { source: 'pane', kind: 'plan', text: 'Implement this plan?' })).pending?.body).toBeUndefined();
  });
  it('Edit permission sets a diff pending', () => {
    const next = reduce(session('working'), ev('PermissionRequest', { tool: 'Edit', text: 'src/daemon/state.ts' }));
    expect(next.pending?.kind).toBe('diff');
  });
  it('a pane prompt never replaces a hook-sourced pending', () => {
    const s = reduce(session('working'), ev('PermissionRequest', { tool: 'Bash', text: 'npm test' }));
    const next = reduce(s, ev('PanePrompt', { source: 'pane', kind: 'permission', text: 'Do you want to proceed?', at: later(9000) }));
    expect(next).toBe(s);
  });
  it('a hook question gives way to the next question the pane shows, answered in the terminal (#31)', () => {
    const s = reduce(session('working'), ev('PreToolUse', { tool: 'AskUserQuestion', text: 'Quelle est la clé de la story ?', options: ['Hors story', 'Préciser la story'] }));
    // The same question on screen (wrapped, cut) keeps the hook's request.
    expect(reduce(s, ev('PanePrompt', { source: 'pane', kind: 'question', text: 'Quelle est la clé', at: later(9000) }))).toBe(s);
    // Inside the priority window too: no hook will report the next tab before the last one is sent.
    const next = reduce(s, ev('PanePrompt', { source: 'pane', kind: 'question', text: 'Quel est l objectif ?', options: ['Correction', 'Analyse', 'Type something.', 'Chat about this'], at: later(5500) }));
    expect(next).toMatchObject({ state: 'waiting_input', pending: { kind: 'question', text: 'Quel est l objectif ?', source: 'pane' } });
    const review = reduce(next, ev('PanePrompt', { source: 'pane', kind: 'question', text: 'Ready to submit your answers?', options: ['Submit answers', 'Cancel'], at: later(9500) }));
    expect(review.pending).toMatchObject({ text: 'Ready to submit your answers?', options: ['Submit answers', 'Cancel'], source: 'pane' });
  });
  describe('the form of a Claude Code AskUserQuestion (several questions, or one taking several answers)', () => {
    const questions = [
      { id: '1', question: 'Quelle taille ?', options: [{ label: 'S' }, { label: 'M' }] },
      { id: '2', question: 'Quels extras ?', multi: true, options: [{ label: 'Sucre' }, { label: 'Lait' }] },
      { id: '3', question: 'Quelle tasse ?', options: [{ label: 'Bol' }, { label: 'Mug' }] }
    ];
    const asked = () => reduce(session('working'), ev('PreToolUse', { tool: 'AskUserQuestion', text: 'Quelle taille ?', requestId: 'toolu_1', questions }));
    it('is the pending question, with its questions and its id', () => {
      expect(asked()).toMatchObject({ state: 'waiting_input', pending: { kind: 'question', text: 'Quelle taille ?', requestId: 'toolu_1', questions, source: 'hook' } });
    });
    it('keeps the questions the terminal has not answered when it moves to a later one; the review is the pane\'s', () => {
      const s = asked();
      expect(reduce(s, ev('PanePrompt', { source: 'pane', kind: 'question', text: 'Quelle taille ?', options: ['S', 'M', 'Type something else'], at: later(9000) }))).toBe(s);
      const next = reduce(s, ev('PanePrompt', { source: 'pane', kind: 'question', text: 'Quels extras ?', options: ['Sucre', 'Lait', 'Type something else'], at: later(9000) }));
      expect(next.pending).toMatchObject({ text: 'Quels extras ?', requestId: 'toolu_1', questions: questions.slice(1), source: 'hook' });
      expect(reduce(next, ev('PanePrompt', { source: 'pane', kind: 'question', text: 'Quels extras ?', at: later(9100) }))).toBe(next);
      const review = reduce(next, ev('PanePrompt', { source: 'pane', kind: 'question', text: 'Ready to submit your answers?', options: ['Submit answers', 'Cancel'], at: later(9500) }));
      expect(review.pending).toMatchObject({ text: 'Ready to submit your answers?', options: ['Submit answers', 'Cancel'], source: 'pane' });
      expect(review.pending?.questions).toBeUndefined();
    });
    it('is cleared by the PostToolUse of the whole call', () => {
      expect(reduce(asked(), ev('PostToolUse', { tool: 'AskUserQuestion', at: later(6000) })).pending).toBeUndefined();
    });
  });
  it('question 1 answered from Ledge: the Notification that follows gives way to the next question the pane shows', () => {
    const asked = reduce(session('working'), ev('PreToolUse', { tool: 'AskUserQuestion', text: 'Quelle est la clé de la story ?', options: ['Hors story', 'Autre clé'] }));
    const decided = reduce(asked, ev('Decided', { source: 'daemon', at: later(8000) }));
    const notified = reduce(decided, ev('Notification', { kind: 'permission', text: 'Claude needs your permission', at: later(9000) }));
    const next = reduce(notified, ev('PanePrompt', { source: 'pane', kind: 'question', text: 'Quel est l objectif ?', options: ['Correction', 'Analyse', 'Type something.', 'Chat about this'], at: later(9000 + HOOK_PRIORITY_MS + 1) }));
    expect(next).toMatchObject({ state: 'waiting_input', pending: { kind: 'question', text: 'Quel est l objectif ?', source: 'pane' } });
  });
  it('a pane prompt within HOOK_PRIORITY_MS of the last hook event is ignored', () => {
    const s = reduce(session('working'), ev('UserPromptSubmit', { at: later(5000) }));
    const next = reduce(s, ev('PanePrompt', { source: 'pane', kind: 'permission', text: 'Do you want to proceed?', at: later(5000 + HOOK_PRIORITY_MS - 1) }));
    expect(next).toBe(s);
  });
  it('a pane prompt after the window is accepted when nothing is pending', () => {
    const s = reduce(session('working'), ev('UserPromptSubmit', { at: later(5000) }));
    const next = reduce(s, ev('PanePrompt', { source: 'pane', kind: 'permission', text: 'Do you want to proceed?', at: later(5000 + HOOK_PRIORITY_MS + 1) }));
    expect(next.state).toBe('waiting_permission');
    expect(next.pending?.source).toBe('pane');
  });
  it('a Cursor Agent pane prompt right after a hook is taken at once: its hooks never report approvals', () => {
    const s = reduce(session('working', { tool: 'cursor' }), ev('PreToolUse', { tool: 'Shell', text: 'touch a', at: later(5000) }));
    const next = reduce(s, ev('PanePrompt', { source: 'pane', kind: 'permission', text: 'touch a', at: later(5200) }));
    expect(next).toMatchObject({ state: 'waiting_permission', pending: { kind: 'permission', text: 'touch a', source: 'pane' } });
  });
  it('Cursor Agent abort: Stop then the stray StopFailure leaves the session at rest, in either order the end is idle', () => {
    const working = session('working', { tool: 'cursor' });
    const aborted = reduce(working, ev('Stop', { at: later(5000) }));
    expect(reduce(aborted, ev('StopFailure', { at: later(5066) }))).toBe(aborted);
    const flipped = reduce(reduce(working, ev('StopFailure', { at: later(5066) })), ev('Stop', { at: later(5100) }));
    expect(flipped.state).toBe('idle');
  });
  it('a reply sent from Ledge is not ended by the pane still at rest before the agent redraws', () => {
    const decided = reduce(session('idle', { tool: 'cursor', lastHookAt: T0 }), ev('Decided', { source: 'daemon', at: later(5000) }));
    expect(reduce(decided, ev('PaneIdle', { source: 'pane', at: later(5300) }))).toBe(decided);
    expect(reduce(decided, ev('PaneIdle', { source: 'pane', at: later(5000 + HOOK_PRIORITY_MS + 1) })).state).toBe('idle');
  });
  it('Cursor Agent helpers: the Task names one, the subagent takes it over, the parent moving on ends it', () => {
    let s = reduce(session('working', { tool: 'cursor' }), ev('SubagentStart', { helperId: 'task:c1', tool: 'explore', text: 'Read notes' }));
    s = reduce(s, ev('SubagentStart', { helperId: 'b335' }));
    expect(s.helpers).toEqual([{ id: 'b335', kind: 'explore', task: 'Read notes', state: 'working', lastAt: later(5000) }]);
    expect(reduce(s, ev('SubagentStart', { helperId: 'task:c2', tool: 'explore', text: 'another' })).helpers[0]!.state).toBe('working');
    for (const e of [ev('PreToolUse', { tool: 'Shell' }), ev('PostToolUse', { tool: 'Read' }), ev('Stop'), ev('UserPromptSubmit')]) {
      expect(reduce(s, e).helpers[0]!.state).toBe('exited');
    }
    // A background helper comes back with its next tool run, under its name.
    const back = reduce(reduce(s, ev('Stop')), ev('PostToolUse', { helperId: 'b335', tool: 'Read' }));
    expect(back.helpers[0]).toMatchObject({ id: 'b335', state: 'working', task: 'Read notes' });
  });
  it('Cursor Agent parallel Tasks are taken over in launch order; a subagent with no Task left is a plain helper', () => {
    let s = session('working', { tool: 'cursor' });
    for (const [id, text] of [['task:1', 'first'], ['task:2', 'second']]) s = reduce(s, ev('SubagentStart', { helperId: id, tool: 'explore', text }));
    for (const id of ['s1', 's2', 's3']) s = reduce(s, ev('SubagentStart', { helperId: id }));
    expect(s.helpers.map(h => [h.id, h.task])).toEqual([['s1', 'first'], ['s2', 'second'], ['s3', '']]);
  });
  it('Claude Code helpers are not ended by the parent\'s own steps (it sends SubagentStop)', () => {
    const s = reduce(session('working'), ev('SubagentStart', { helperId: 'a1', tool: 'Explore' }));
    expect(reduce(s, ev('PreToolUse', { tool: 'Bash' })).helpers[0]!.state).toBe('working');
  });
  it('SessionEnd clears pending and records exit', () => {
    const s = reduce(session('working'), ev('PermissionRequest', { tool: 'Bash', text: 'npm test' }));
    const next = reduce(s, ev('SessionEnd', { exitCode: 1 }));
    expect(next.pending).toBeUndefined();
    expect(next.exitCode).toBe(1);
    expect(next.exitedAt).toBe(later(5000));
  });
  it('PaneGone clears pending with a null exit code', () => {
    const s = session('waiting_permission', { pending: { kind: 'permission', text: 'x', source: 'hook' } });
    const next = reduce(s, ev('PaneGone', { source: 'daemon' }));
    expect(next.pending).toBeUndefined();
    expect(next.exitCode).toBeNull();
  });
  it('exited is terminal even for a late hook', () => {
    const s = reduce(session('working'), ev('SessionEnd', { exitCode: 0 }));
    expect(reduce(s, ev('UserPromptSubmit', { at: later(9000) }))).toBe(s);
  });
  it('Decided clears pending and goes back to working', () => {
    const s = reduce(session('working'), ev('PermissionRequest', { tool: 'Bash', text: 'npm test' }));
    const next = reduce(s, ev('Decided', { source: 'daemon' }));
    expect(next.state).toBe('working');
    expect(next.pending).toBeUndefined();
  });
  it('Decided by someone records who answered the request, under its key; Decided by no one (the terminal, a close) does not', () => {
    const s = reduce(session('working'), ev('PermissionRequest', { tool: 'Bash', text: 'npm test' }));
    const by = { kind: 'device' as const, id: 'fp-ipad', name: 'iPad' };
    const next = reduce(s, ev('Decided', { source: 'daemon', decision: 'accept', by, at: later(1000) }));
    expect(next.lastAnswer).toEqual({ key: pendingKey(s.pending!), by, at: later(1000), decision: 'accept' });
    expect(reduce(s, ev('Decided', { source: 'daemon', byClose: true })).lastAnswer).toBeUndefined();
  });
  it('InjectFailed keeps pending and records the error', () => {
    const s = reduce(session('working'), ev('PermissionRequest', { tool: 'Bash', text: 'npm test' }));
    const next = reduce(s, ev('InjectFailed', { source: 'daemon', text: 'prompt still visible after 1' }));
    expect(next.pending).toEqual(s.pending);
    expect(next.lastError).toBe('prompt still visible after 1');
  });
  it('PaneChanged only bumps lastActivityAt', () => {
    const next = reduce(session('working'), ev('PaneChanged', { source: 'pane', at: later(7000) }));
    expect(next.state).toBe('working');
    expect(next.lastActivityAt).toBe(later(7000));
  });
  it('returns the same object when nothing changes', () => {
    // Already running that tool: the repeated hook changes nothing.
    const s = session('working', { running: [{ id: 'r', tool: 'Read', label: 'Read', since: T0 }] });
    expect(reduce(s, ev('PreToolUse', { tool: 'Read', toolUseId: 'r', at: s.lastActivityAt }))).toBe(s);
  });
});

describe('reduce: rulings', () => {
  const hookPerm = { kind: 'permission', text: 'x', source: 'hook' } as const;
  it('PanePrompt returns the same session when the pending is unchanged', () => {
    const s = reduce(session('working'), ev('PanePrompt', { source: 'pane', kind: 'permission', text: 'Proceed?', at: later(5000) }));
    const next = reduce(s, ev('PanePrompt', { source: 'pane', kind: 'permission', text: 'Proceed?', at: later(9000) }));
    expect(next).toBe(s);
  });
  describe('the last reply', () => {
    const reply = { text: '## Done\n\n- the tests pass', at: later(5000) };
    it('Stop with a text records it as the last reply', () => {
      const next = reduce(session('working'), ev('Stop', { text: reply.text }));
      expect(next.state).toBe('idle');
      expect(next.lastReply).toEqual(reply);
    });
    it('Stop without a text keeps the previous reply', () => {
      const next = reduce(session('working', { lastReply: reply }), ev('Stop', { at: later(9000) }));
      expect(next.lastReply).toEqual(reply);
    });
    it('the next prompt drops it; other activity keeps it', () => {
      const idle = session('idle', { lastReply: reply });
      const prompted = reduce(idle, ev('UserPromptSubmit', { at: later(9000) }));
      expect(prompted.state).toBe('working');
      expect(prompted.lastReply).toBeUndefined();
      expect('lastReply' in prompted).toBe(false);
      expect(reduce(idle, ev('PaneChanged', { source: 'pane', at: later(9000) })).lastReply).toEqual(reply);
      expect(reduce(idle, ev('PreToolUse', { tool: 'Bash', at: later(9000) })).lastReply).toEqual(reply);
    });
    it('survives the session ending', () => {
      expect(reduce(session('idle', { lastReply: reply }), ev('SessionEnd', { exitCode: 0 })).lastReply).toEqual(reply);
    });
    it('is recorded under a helper-routed request too', () => {
      const routedReply = reduce(session('working', { pending: { ...hookPerm, helperId: 'a1', parentState: 'working' } }), ev('Stop', { text: reply.text }));
      expect(routedReply.pending?.helperId).toBe('a1');
      expect(routedReply.lastReply).toEqual(reply);
    });
  });
  it('Stop clears pending', () => {
    const next = reduce(session('waiting_permission', { pending: hookPerm }), ev('Stop'));
    expect(next.state).toBe('idle');
    expect(next.pending).toBeUndefined();
  });
  it('a Notification over an existing hook pending only updates lastHookAt', () => {
    const pending = { kind: 'plan', text: 'the plan', source: 'hook' } as const;
    const s = session('waiting_permission', { pending });
    const next = reduce(s, ev('Notification', { kind: 'permission', text: 'Do you want to proceed?' }));
    expect(next.pending).toEqual(pending);
    expect(next.lastHookAt).toBe(later(5000));
    expect(next.state).toBe('waiting_permission');
  });
  it('a Notification over a pane pending (question 2 of an AskUserQuestion) leaves it as it is (#31)', () => {
    const pending = { kind: 'question' as const, text: 'Quel est l objectif ?', options: ['plan', 'analyse'], source: 'pane' as const };
    const s = session('waiting_input', { pending });
    const next = reduce(s, ev('Notification', { kind: 'permission', text: 'Claude needs your permission' }));
    expect(next.pending).toEqual(pending);
    expect(next.state).toBe('waiting_input');
    expect(next.lastHookAt).toBe(later(5000));
  });
  it('a PermissionRequest over a hook plan pending keeps kind plan', () => {
    const s = session('waiting_permission', { pending: { kind: 'plan', text: 'the plan', source: 'hook' } });
    const next = reduce(s, ev('PermissionRequest', { tool: 'Bash', text: 'npm test' }));
    expect(next.pending).toEqual({ kind: 'plan', text: 'the plan', source: 'hook' });
  });
  it('a PermissionRequest over a hook question pending keeps kind question', () => {
    const s = session('waiting_input', { pending: { kind: 'question', text: 'Which?', options: ['a'], source: 'hook' } });
    const next = reduce(s, ev('PermissionRequest', { tool: 'Bash', text: 'npm test' }));
    expect(next.pending).toEqual({ kind: 'question', text: 'Which?', options: ['a'], source: 'hook' });
    expect(next.state).toBe('waiting_input');
  });
  it('a late PaneGone after SessionEnd keeps exitCode and lastActivityAt', () => {
    const s = reduce(session('working'), ev('SessionEnd', { exitCode: 1 }));
    const next = reduce(s, ev('PaneGone', { source: 'daemon', at: later(9000) }));
    expect(next).toBe(s);
    expect(next.exitCode).toBe(1);
    expect(next.lastActivityAt).toBe(later(5000));
  });
});

describe('reduce: post-tool events', () => {
  const bashPerm = { kind: 'permission', text: 'npm test', tool: 'Bash', source: 'hook' } as const;
  it('PostToolUse of the pending tool clears a hook permission answered in the terminal', () => {
    const next = reduce(session('waiting_permission', { pending: bashPerm }), ev('PostToolUse', { tool: 'Bash' }));
    expect(next.state).toBe('working');
    expect(next.pending).toBeUndefined();
    expect(next.lastHookAt).toBe(later(5000));
  });
  it('PostToolUseFailure of the pending tool clears it too (denied or failed, the prompt is gone)', () => {
    const next = reduce(session('waiting_permission', { pending: bashPerm }), ev('PostToolUseFailure', { tool: 'Bash' }));
    expect(next.state).toBe('working');
    expect(next.pending).toBeUndefined();
  });
  it('PostToolUse of Edit clears a diff pending', () => {
    const s = reduce(session('working'), ev('PermissionRequest', { tool: 'Edit', text: 'a.ts' }));
    expect(reduce(s, ev('PostToolUse', { tool: 'Edit', at: later(6000) })).pending).toBeUndefined();
  });
  it('a call auto mode refused is activity: no request, no state of its own', () => {
    const next = reduce(session('working'), ev('PermissionDenied', { tool: 'Bash', text: 'rm -rf build', at: later(3000) }));
    expect(next).toMatchObject({ state: 'working', lastActivityAt: later(3000), lastHookAt: later(3000) });
    expect(next.pending).toBeUndefined();
  });
  describe('an MCP server\'s form or link (Elicitation, docs/mockups/ledge-claude-mcp-forms.html)', () => {
    // Captured from Claude Code 2.1.353 with a server asking for a token (required) and a space.
    const schema = { type: 'object', properties: { token: { type: 'string', title: 'Access token' }, space: { type: 'string', title: 'Space' }, raw: { type: 'string' } }, required: ['token'] };
    const form = (at = later(3000)) => ev('Elicitation', { tool: 'docs', text: 'Sign in so I can read the internal documentation.', toolInput: { mode: 'form', requested_schema: schema }, at });
    it('a form is a question of the session: the server, its message, its fields in order, the required ones marked', () => {
      const next = reduce(session('working'), form());
      expect(next.state).toBe('waiting_input');
      expect(next.pending).toEqual({ kind: 'question', text: 'Sign in so I can read the internal documentation.', tool: 'docs', source: 'hook',
        mcp: { server: 'docs', mode: 'form', fields: [{ name: 'token', title: 'Access token', required: true }, { name: 'space', title: 'Space' }, { name: 'raw' }] } });
    });
    it('a link keeps its whole address', () => {
      const url = 'https://docs.example.test/oauth/authorize?client=claude-code';
      const next = reduce(session('working'), ev('Elicitation', { tool: 'docs', text: 'Sign in.', toolInput: { mode: 'url', url }, at: later(3000) }));
      expect(next.pending?.mcp).toEqual({ server: 'docs', mode: 'url', url });
    });
    it('its answer in the terminal ends it (ElicitationResult, or the notice when that hook did not run), and the call goes on', () => {
      const asked = reduce(session('working'), form());
      for (const done of [ev('ElicitationResult', { tool: 'docs', text: 'accept', at: later(9000) }), ev('Notification', { text: 'Elicitation response for server "docs": accept', notice: 'elicitation_response', at: later(9000) }),
        ev('Notification', { text: 'done', notice: 'elicitation_complete', at: later(9000) })]) {
        const next = reduce(asked, done);
        expect(next.state).toBe('working');
        expect(next.pending).toBeUndefined();
      }
    });
    it('the notice that it waits and a dialog read on the pane leave the card', () => {
      const asked = reduce(session('working'), form());
      expect(reduce(asked, ev('Notification', { text: 'Claude Code needs your input', notice: 'elicitation_dialog', at: later(9000) })).pending).toEqual(asked.pending);
      expect(reduce(asked, ev('PanePrompt', { source: 'pane', kind: 'question', text: 'Sign in so I can read', options: ['Accept', 'Decline'], at: later(9000) })).pending).toEqual(asked.pending);
    });
    it('a hook\'s request already waiting keeps the card; one read from the pane gives way', () => {
      const perm = reduce(session('working'), ev('PermissionRequest', { tool: 'Bash', text: 'ls' }));
      expect(reduce(perm, form()).pending?.tool).toBe('Bash');
      const pane = reduce(session('working'), ev('PanePrompt', { source: 'pane', kind: 'question', text: 'Pick one', options: ['a', 'b'] }));
      expect(reduce(pane, form()).pending?.mcp?.server).toBe('docs');
    });
    it('the end of the turn or of the session ends it', () => {
      const asked = reduce(session('working'), form());
      expect(reduce(asked, ev('Stop', { at: later(9000) })).pending).toBeUndefined();
      expect(reduce(asked, ev('SessionEnd', { at: later(9000) })).pending).toBeUndefined();
    });
  });
  it('PostToolUse of AskUserQuestion clears a question pending', () => {
    const s = reduce(session('working'), ev('PreToolUse', { tool: 'AskUserQuestion', text: 'Which?', options: ['a'] }));
    const next = reduce(s, ev('PostToolUse', { tool: 'AskUserQuestion', at: later(6000) }));
    expect(next.state).toBe('working');
    expect(next.pending).toBeUndefined();
  });
  it('Codex: request_user_input is a question its own PostToolUse clears, another tool run keeps it', () => {
    const s = reduce(session('working', { tool: 'codex' }), ev('PreToolUse', { tool: 'request_user_input', text: 'Which color?', options: ['Blue', 'Red'] }));
    expect(s.state).toBe('waiting_input');
    expect(s.pending).toMatchObject({ kind: 'question', text: 'Which color?', options: ['Blue', 'Red'], source: 'hook' });
    expect(reduce(s, ev('PostToolUse', { tool: 'Bash', at: later(6000) })).pending).toBeDefined();
    expect(reduce(s, ev('PostToolUse', { tool: 'request_user_input', at: later(6000) })).pending).toBeUndefined();
  });
  describe('Codex: its asynchronous questions (request_user_input_async, 0.163 to 0.179) wait for the next prompt', () => {
    const questions = [{ id: '1', question: 'Choose a color', options: [{ label: 'Blue' }, { label: 'Green' }] }];
    const asked = reduce(session('working', { tool: 'codex' }), ev('PreToolUse', { tool: 'request_user_input_async', text: 'Choose a color', requestId: 'call_1', questions }));
    it('the form is the request', () => {
      expect(asked.state).toBe('waiting_input');
      expect(asked.pending).toMatchObject({ kind: 'question', tool: 'request_user_input_async', requestId: 'call_1', questions });
    });
    it('outlives its PostToolUse, the turn\'s end, the tools run meanwhile and the pane at rest (0.179 ends the turn, 0.163 sleeps)', () => {
      let s = reduce(asked, ev('PostToolUse', { tool: 'request_user_input_async', at: later(1000) }));
      s = reduce(s, ev('PreToolUse', { tool: 'clocksleep', at: later(2000) }));
      s = reduce(s, ev('PostToolUse', { tool: 'clocksleep', at: later(3000) }));
      s = reduce(s, ev('Stop', { text: 'Please choose a color above.', at: later(4000) }));
      expect(s).toMatchObject({ state: 'waiting_input', pending: { requestId: 'call_1' }, lastReply: { text: 'Please choose a color above.' } });
      expect(reduce(s, { name: 'PaneIdle', at: later(60_000), source: 'pane' }).pending).toBeDefined();
    });
    it('the next prompt ends it', () => {
      const s = reduce(reduce(asked, ev('Stop', { at: later(1000) })), ev('UserPromptSubmit', { text: 'Blue', at: later(5000) }));
      expect(s.pending).toBeUndefined();
      expect(s.state).toBe('working');
    });
    it('gives way to a request the agent makes after it, or to a dialog on screen', () => {
      expect(reduce(asked, ev('PreToolUse', { tool: 'ExitPlanMode', text: 'plan', at: later(1000) })).pending).toMatchObject({ kind: 'plan' });
      const shown = reduce(asked, { name: 'PanePrompt', at: later(9000), source: 'pane', kind: 'permission', text: 'curl -sI https://example.com', options: ['Yes, proceed'] });
      expect(shown.pending).toMatchObject({ kind: 'permission', source: 'pane' });
    });
  });
  it('#302 Codex: its main agent\'s PermissionRequest is no request until the terminal shows one (« Approve for me » settles it alone)', () => {
    const asked = reduce(session('working', { tool: 'codex' }), ev('PermissionRequest', { tool: 'Bash', text: 'touch /x' }));
    expect(asked.state).toBe('working');
    expect(asked.pending).toBeUndefined();
    // The automatic review approved: the tool ran.
    expect(reduce(asked, ev('PostToolUse', { tool: 'Bash', at: later(3000) }))).toMatchObject({ state: 'working' });
    // It refused: the turn ended, no PostToolUse.
    expect(reduce(asked, ev('Stop', { at: later(10000) }))).toMatchObject({ state: 'idle' });
  });
  const editDialog = (at: string): SessionEvent => ({ name: 'PanePrompt', at, source: 'pane', kind: 'diff', text: 'Edit /w/harness-assistant/README.md', options: ['Yes, proceed (y)', 'No (esc)'] });
  it('#302 Codex: a request its terminal shows waits as today, the hook\'s exact request, and the tool\'s run clears it', () => {
    const asked = reduce(session('working', { tool: 'codex' }), ev('PermissionRequest', { tool: 'apply_patch', text: '/w/harness-assistant/README.md' }));
    expect(asked.codexAsk).toMatchObject({ kind: 'diff', source: 'hook' });
    const shown = reduce(asked, editDialog(later(5500)));
    expect(shown.state).toBe('waiting_permission');
    expect(shown.pending).toEqual({ kind: 'diff', text: '/w/harness-assistant/README.md', tool: 'apply_patch', source: 'hook' });
    expect(shown.codexAsk).toBeUndefined();
    expect(reduce(shown, ev('PostToolUse', { tool: 'apply_patch', at: later(9000) })).pending).toBeUndefined();
  });
  it('#302 Codex: an MCP tool\'s approval on screen is the held request of that tool (0.179)', () => {
    const asked = reduce(session('working', { tool: 'codex' }), ev('PermissionRequest', { tool: 'mcp__docs__ping', text: '{}' }));
    const dialog = (text: string): SessionEvent => ({ name: 'PanePrompt', at: later(5500), source: 'pane', kind: 'permission', text, options: ['Allow', 'Allow for this session', 'Always allow', 'Cancel'] });
    expect(reduce(asked, dialog('Allow the docs MCP server to run tool "ping"?')).pending).toMatchObject({ tool: 'mcp__docs__ping', source: 'hook', text: 'Allow the docs MCP server to run tool "ping"?' });
    // Another tool's approval is the screen's own request.
    expect(reduce(asked, dialog('Allow the docs MCP server to run tool "login"?')).pending).toMatchObject({ source: 'pane' });
  });
  it('#302 Codex: the phone judges an edit inside the folder as before the fix (low, no passkey)', () => {
    const codex = session('working', { tool: 'codex' });
    // Before #302 the hook alone made this request.
    const before = { ...codex, state: 'waiting_permission' as const, pending: { kind: 'diff' as const, text: '/w/harness-assistant/README.md', tool: 'apply_patch', source: 'hook' as const } };
    const now = reduce(reduce(codex, ev('PermissionRequest', { tool: 'apply_patch', text: '/w/harness-assistant/README.md' })), editDialog(later(5500)));
    expect(riskOf(now)).toEqual(riskOf(before));
    expect(riskOf(now)).toEqual({ risk: 'low', reason: 'edit_inside_folder' });
  });
  it('#302 Codex: a dialog for another file or command is not the held request: the screen\'s own waits, judged high', () => {
    const codex = session('working', { tool: 'codex' });
    const outside: SessionEvent = { name: 'PanePrompt', at: later(5500), source: 'pane', kind: 'diff', text: 'Edit /etc/critical.conf', options: ['Yes, proceed (y)', 'No (esc)'] };
    const crossed = reduce(reduce(codex, ev('PermissionRequest', { tool: 'apply_patch', text: '/w/harness-assistant/safe.txt' })), outside);
    expect(crossed.pending).toMatchObject({ kind: 'diff', text: 'Edit /etc/critical.conf', source: 'pane' });
    expect(riskOf(crossed)?.risk).toBe('high');
    // Read before the hook, the same.
    const early = reduce(reduce(codex, outside), ev('PermissionRequest', { tool: 'apply_patch', text: '/w/harness-assistant/safe.txt' }));
    expect(early.pending).toMatchObject({ source: 'pane', text: 'Edit /etc/critical.conf' });
    // A relative path in the patch is under the folder the agent works in.
    const rel = reduce(reduce(codex, ev('PermissionRequest', { tool: 'apply_patch', text: 'README.md' })), editDialog(later(5500)));
    expect(rel.pending).toMatchObject({ source: 'hook', text: 'README.md' });
    // Another command: the screen's.
    const cmd = reduce(reduce(codex, ev('PermissionRequest', { tool: 'Bash', text: 'ls' })), { name: 'PanePrompt', at: later(5500), source: 'pane', kind: 'permission', text: 'rm -rf /w', options: ['Yes, proceed (y)', 'No (esc)'] });
    expect(cmd.pending).toMatchObject({ source: 'pane', text: 'rm -rf /w' });
    expect(riskOf(cmd)?.risk).toBe('high');
  });
  it('#302 Codex: a dialog read before its hook gives way to the hook\'s request; a held request ends with the turn', () => {
    const codex = session('working', { tool: 'codex' });
    const screenFirst = reduce(reduce(codex, editDialog(later(4000))), ev('PermissionRequest', { tool: 'apply_patch', text: '/w/harness-assistant/README.md' }));
    expect(screenFirst.pending).toMatchObject({ source: 'hook', tool: 'apply_patch' });
    expect(screenFirst.codexAsk).toBeUndefined();
    // Refused by the automatic review: Stop drops it, a later dialog is the screen's own.
    const ended = reduce(reduce(codex, ev('PermissionRequest', { tool: 'apply_patch', text: '/w/harness-assistant/README.md' })), ev('Stop', { at: later(9000) }));
    expect(ended.codexAsk).toBeUndefined();
    expect(reduce(ended, editDialog(later(12000))).pending).toMatchObject({ source: 'pane' });
    // A dialog of another kind is not that request.
    const other = reduce(reduce(codex, ev('PermissionRequest', { tool: 'Bash', text: 'touch /x' })), editDialog(later(5500)));
    expect(other.pending).toMatchObject({ kind: 'diff', source: 'pane' });
    expect(other.codexAsk).toBeUndefined();
  });
  it('#302 Codex: a terminal that cannot be captured falls back on the hook, as before; read again, the dialog decides again', () => {
    const codex = session('working', { tool: 'codex' });
    const held = reduce(codex, ev('PermissionRequest', { tool: 'Bash', text: 'touch /x' }));
    const lost = reduce(held, { name: 'PaneUnreadable', at: later(6000), source: 'daemon' });
    expect(lost).toMatchObject({ state: 'waiting_permission', paneUnreadable: true, pending: { kind: 'permission', tool: 'Bash', text: 'touch /x', source: 'hook' } });
    expect(lost.codexAsk).toBeUndefined();
    // Unreadable first: the hook's request waits at once.
    const blind = reduce(codex, { name: 'PaneUnreadable', at: later(1000), source: 'daemon' });
    expect(reduce(blind, ev('PermissionRequest', { tool: 'Bash', text: 'touch /y' })).state).toBe('waiting_permission');
    // Read again: a new request is held until its dialog.
    const back = reduce(blind, { name: 'PaneReadable', at: later(2000), source: 'daemon' });
    expect(back.paneUnreadable).toBeUndefined();
    expect(reduce(back, ev('PermissionRequest', { tool: 'Bash', text: 'touch /y' })).state).toBe('working');
  });
  it('#302 unchanged: Claude Code\'s PermissionRequest and a Codex helper\'s still wait', () => {
    expect(reduce(session('working'), ev('PermissionRequest', { tool: 'Bash', text: 'ls' })).state).toBe('waiting_permission');
    const helper = reduce(session('working', { tool: 'codex' }), ev('PermissionRequest', { tool: 'Bash', text: 'ls', helperId: 'h1' }));
    expect(helper.pending).toMatchObject({ helperId: 'h1' });
  });
  it('PostToolUse of ExitPlanMode clears a plan pending', () => {
    const s = reduce(session('working'), ev('PreToolUse', { tool: 'ExitPlanMode', text: 'plan' }));
    expect(reduce(s, ev('PostToolUse', { tool: 'ExitPlanMode', at: later(6000) })).pending).toBeUndefined();
  });
  it('PostToolUse of another tool keeps a hook pending (a parallel tool finished)', () => {
    const s = session('waiting_permission', { pending: bashPerm });
    const next = reduce(s, ev('PostToolUse', { tool: 'Read' }));
    expect(next.pending).toEqual(bashPerm);
    expect(next.state).toBe('waiting_permission');
    expect(next.lastHookAt).toBe(later(5000));
  });
  it('PostToolUse of AskUserQuestion does not clear a Bash permission', () => {
    const next = reduce(session('waiting_permission', { pending: bashPerm }), ev('PostToolUse', { tool: 'AskUserQuestion' }));
    expect(next.pending).toEqual(bashPerm);
  });
  it('PostToolUse clears a pane-sourced pending whatever the tool (the tool ran, the prompt is gone)', () => {
    const s = session('waiting_permission', { pending: { kind: 'permission', text: 'Do you want to proceed?', source: 'pane' } });
    const next = reduce(s, ev('PostToolUse', { tool: 'Read' }));
    expect(next.state).toBe('working');
    expect(next.pending).toBeUndefined();
  });
  it('PostToolUse clears a tool-less hook permission from a Notification', () => {
    const s = reduce(session('working'), ev('Notification', { kind: 'permission', text: 'Claude needs your permission' }));
    expect(reduce(s, ev('PostToolUse', { tool: 'Bash', at: later(6000) })).pending).toBeUndefined();
  });
  it('PostToolUse from idle with nothing pending goes back to working', () => {
    expect(reduce(session('idle'), ev('PostToolUse', { tool: 'Bash' })).state).toBe('working');
  });
});

describe('reduce: StopFailure', () => {
  it('goes to error with the reason and clears pending', () => {
    const s = session('waiting_permission', { pending: { kind: 'permission', text: 'x', source: 'hook' } });
    const next = reduce(s, ev('StopFailure', { text: 'rate_limit: 429 Too Many Requests' }));
    expect(next.state).toBe('error');
    expect(next.lastError).toBe('rate_limit: 429 Too Many Requests');
    expect(next.pending).toBeUndefined();
  });
  it('falls back to a generic reason', () => {
    expect(reduce(session('working'), ev('StopFailure')).lastError).toBe('the turn stopped on an error');
  });
  it('a later UserPromptSubmit or PreToolUse returns to working', () => {
    const s = reduce(session('working'), ev('StopFailure', { text: 'overloaded' }));
    expect(reduce(s, ev('UserPromptSubmit', { at: later(9000) })).state).toBe('working');
    expect(reduce(s, ev('PreToolUse', { tool: 'Bash', at: later(9000) })).state).toBe('working');
  });
});

describe('reduce: helpers (subagents)', () => {
  const start = (id = 'a1', extra: Partial<SessionEvent> = {}) => ev('SubagentStart', { helperId: id, tool: 'Explore', text: 'Find the hook mapper', ...extra });
  it('SubagentStart adds a working helper with its type and task', () => {
    const next = reduce(session('working'), start());
    expect(next.helpers).toEqual([{ id: 'a1', kind: 'Explore', task: 'Find the hook mapper', state: 'working', lastAt: later(5000) }]);
    expect(next.state).toBe('working');
  });
  it('SubagentStart without a type or task uses subagent and an empty task', () => {
    const next = reduce(session('working'), ev('SubagentStart', { helperId: 'a1' }));
    expect(next.helpers).toEqual([{ id: 'a1', kind: 'subagent', task: '', state: 'working', lastAt: later(5000) }]);
  });
  it('SubagentStart again for the same id updates in place (stable id, no duplicate)', () => {
    const s = reduce(reduce(session('working'), start('a1')), start('a2'));
    const next = reduce(s, start('a1', { tool: 'Plan', text: '', at: later(9000) }));
    expect(next.helpers.map(h => h.id)).toEqual(['a1', 'a2']);
    expect(next.helpers[0]).toEqual({ id: 'a1', kind: 'Plan', task: 'Find the hook mapper', state: 'working', lastAt: later(9000) });
  });
  it('SubagentStop marks the helper exited and keeps it', () => {
    const s = reduce(reduce(session('working'), start('a1')), start('a2'));
    const next = reduce(s, ev('SubagentStop', { helperId: 'a1', at: later(9000) }));
    expect(next.helpers.map(h => [h.id, h.state])).toEqual([['a1', 'exited'], ['a2', 'working']]);
    expect(next.state).toBe('working');
  });
  it('SubagentStop for an unknown helper records it as exited (not Claude Code: see below)', () => {
    const next = reduce(session('working', { tool: 'codex' }), ev('SubagentStop', { helperId: 'zz', tool: 'Explore' }));
    expect(next.helpers).toEqual([{ id: 'zz', kind: 'Explore', task: '', state: 'exited', finishedAt: later(5000) }]);
  });
  it('a helper event without helperId is ignored', () => {
    const s = session('working');
    expect(reduce(s, ev('SubagentStart'))).toBe(s);
  });
  // Claude Code's internal agents (delegated observation) fire tool hooks with an agent_id but never SubagentStart,
  // and not always SubagentStop: tracked from their tool runs, they would stay working forever.
  it('Claude Code: tool runs of a helper never started are not tracked', () => {
    for (const name of ['PreToolUse', 'PostToolUse', 'PostToolUseFailure'] as const) {
      expect(reduce(session('working'), ev(name, { tool: 'Read', helperId: 'zz' })).helpers).toEqual([]);
    }
  });
  it('Claude Code: SubagentStop of a helper never started is not tracked', () => {
    expect(reduce(session('working'), ev('SubagentStop', { helperId: 'zz' })).helpers).toEqual([]);
  });
  it('Claude Code: a helper never started still routes its permission to the parent, untracked', () => {
    const next = reduce(session('working'), ev('PermissionRequest', { tool: 'Bash', text: 'npm test', helperId: 'zz' }));
    expect(next.pending).toMatchObject({ helperId: 'zz', text: 'npm test' });
    expect(next.helpers).toEqual([]);
    const done = reduce(next, ev('PostToolUse', { tool: 'Bash', helperId: 'zz', at: later(6000) }));
    expect(done.pending).toBeUndefined();
    expect(done.state).toBe('working');
    expect(done.helpers).toEqual([]);
  });
  it('Claude Code: a started helper is still tracked through its tool runs', () => {
    const s = reduce(session('working'), start());
    expect(reduce(s, ev('PostToolUseFailure', { tool: 'Bash', helperId: 'a1', interrupt: true })).helpers[0]!.state).toBe('idle');
  });
  it('a helper event with a task names a helper that has none, never renames one', () => {
    const s = reduce(session('working'), ev('SubagentStart', { helperId: 'a1', tool: 'general-purpose' }));
    const named = reduce(s, ev('PreToolUse', { tool: 'Read', helperId: 'a1', task: 'Review task 3' }));
    expect(named.helpers[0]).toMatchObject({ task: 'Review task 3', state: 'working' });
    expect(reduce(named, ev('PostToolUse', { tool: 'Read', helperId: 'a1', task: 'other' })).helpers[0]!.task).toBe('Review task 3');
    expect(reduce(s, ev('SubagentStop', { helperId: 'a1', task: 'Review task 3' })).helpers[0]).toMatchObject({ task: 'Review task 3', state: 'exited' });
  });
  it('Codex: tool runs of a helper never started are still tracked', () => {
    expect(reduce(session('working', { tool: 'codex' }), ev('PreToolUse', { tool: 'Bash', helperId: 'zz' })).helpers)
      .toEqual([{ id: 'zz', kind: 'subagent', task: '', state: 'working', lastAt: later(5000) }]);
  });
});

describe('reduce: subagent isolation', () => {
  const parentPerm = { kind: 'permission', text: 'npm test', tool: 'Bash', source: 'hook' } as const;
  it('a helper PreToolUse does not clear the parent pending nor flip it to working', () => {
    const s = session('waiting_permission', { pending: parentPerm });
    const next = reduce(s, ev('PreToolUse', { tool: 'Read', helperId: 'a1' }));
    expect(next.pending).toEqual(parentPerm);
    expect(next.state).toBe('waiting_permission');
  });
  it('a helper PostToolUse of the same tool does not clear the parent pending', () => {
    const s = session('waiting_permission', { pending: parentPerm });
    const next = reduce(s, ev('PostToolUse', { tool: 'Bash', helperId: 'a1' }));
    expect(next.pending).toEqual(parentPerm);
    expect(next.state).toBe('waiting_permission');
  });
  it('a helper PreToolUse does not flip an idle parent to working', () => {
    expect(reduce(session('idle'), ev('PreToolUse', { tool: 'Bash', helperId: 'a1' })).state).toBe('idle');
  });
  it('a helper AskUserQuestion does not set a parent question', () => {
    const next = reduce(session('working'), ev('PreToolUse', { tool: 'AskUserQuestion', text: 'Which?', helperId: 'a1' }));
    expect(next.pending).toBeUndefined();
  });
  it('a helper PermissionRequest sets the parent pending with helperId when nothing is pending', () => {
    const s = reduce(session('working'), ev('SubagentStart', { helperId: 'a1', tool: 'Explore' }));
    const next = reduce(s, ev('PermissionRequest', { tool: 'Bash', text: 'rm -rf dist', helperId: 'a1', at: later(6000) }));
    expect(next.state).toBe('waiting_permission');
    expect(next.pending).toEqual({ kind: 'permission', text: 'rm -rf dist', tool: 'Bash', source: 'hook', helperId: 'a1', parentState: 'working' });
    expect(next.helpers[0]!.state).toBe('waiting_permission');
  });
  it('a helper PermissionRequest is ignored when the parent already has a hook pending', () => {
    const s = session('waiting_permission', { pending: parentPerm });
    const next = reduce(s, ev('PermissionRequest', { tool: 'Edit', text: 'a.ts', helperId: 'a1' }));
    expect(next.pending).toEqual(parentPerm);
  });
  it('a second helper cannot replace the first helper pending', () => {
    const s = reduce(session('working'), ev('PermissionRequest', { tool: 'Bash', text: 'one', helperId: 'a1' }));
    const next = reduce(s, ev('PermissionRequest', { tool: 'Bash', text: 'two', helperId: 'a2', at: later(6000) }));
    expect(next.pending?.helperId).toBe('a1');
    expect(next.pending?.text).toBe('one');
  });
  it('a helper PermissionRequest replaces a pane-sourced pending (hook wins over pane)', () => {
    const s = session('waiting_permission', { pending: { kind: 'permission', text: 'Do you want to proceed?', source: 'pane' } });
    const next = reduce(s, ev('PermissionRequest', { tool: 'Bash', text: 'npm test', helperId: 'a1' }));
    expect(next.pending).toEqual({ kind: 'permission', text: 'npm test', tool: 'Bash', source: 'hook', helperId: 'a1', parentState: 'working' });
  });
  it('the helper own PostToolUse clears its routed pending and the parent goes back to working', () => {
    const s = reduce(reduce(session('working'), ev('SubagentStart', { helperId: 'a1', tool: 'Explore' })), ev('PermissionRequest', { tool: 'Bash', text: 'npm test', helperId: 'a1' }));
    const next = reduce(s, ev('PostToolUse', { tool: 'Bash', helperId: 'a1', at: later(6000) }));
    expect(next.pending).toBeUndefined();
    expect(next.state).toBe('working');
    expect(next.helpers[0]!.state).toBe('working');
  });
  it('the main agent PostToolUse does not clear a helper-routed pending', () => {
    const s = reduce(session('working'), ev('PermissionRequest', { tool: 'Bash', text: 'npm test', helperId: 'a1' }));
    const next = reduce(s, ev('PostToolUse', { tool: 'Bash', at: later(6000) }));
    expect(next.pending?.helperId).toBe('a1');
    expect(next.state).toBe('waiting_permission');
  });
  it('the main agent PreToolUse does not clear a helper-routed pending (background helper)', () => {
    const s = reduce(session('working'), ev('PermissionRequest', { tool: 'Bash', text: 'npm test', helperId: 'a1' }));
    const next = reduce(s, ev('PreToolUse', { tool: 'Read', at: later(6000) }));
    expect(next.pending?.helperId).toBe('a1');
    expect(next.state).toBe('waiting_permission');
  });
  it('a main agent PermissionRequest does not merge into a helper-routed pending', () => {
    const s = reduce(session('working'), ev('PermissionRequest', { tool: 'Bash', text: 'one', helperId: 'a1' }));
    const next = reduce(s, ev('PermissionRequest', { tool: 'Edit', text: 'a.ts', at: later(6000) }));
    expect(next.pending).toEqual(s.pending);
  });
  it('SubagentStop clears that helper routed pending', () => {
    const s = reduce(reduce(session('working'), ev('SubagentStart', { helperId: 'a1', tool: 'Explore' })), ev('PermissionRequest', { tool: 'Bash', text: 'npm test', helperId: 'a1' }));
    const next = reduce(s, ev('SubagentStop', { helperId: 'a1', at: later(6000) }));
    expect(next.pending).toBeUndefined();
    expect(next.state).toBe('working');
    expect(next.helpers[0]!.state).toBe('exited');
  });
  it('a helper Notification only moves lastHookAt', () => {
    const s = session('working');
    const next = reduce(s, ev('Notification', { kind: 'permission', text: 'Claude needs your permission', helperId: 'a1' }));
    expect(next.pending).toBeUndefined();
    expect(next.state).toBe('working');
    expect(next.lastHookAt).toBe(later(5000));
  });
});

describe('reduce: interrupted tool (Esc)', () => {
  it('an interrupted PostToolUseFailure goes idle and clears the pending, like Stop', () => {
    const s = session('waiting_permission', { pending: { kind: 'permission', text: 'npm test', tool: 'Bash', source: 'hook' } });
    const next = reduce(s, ev('PostToolUseFailure', { tool: 'Read', interrupt: true }));
    expect(next.state).toBe('idle');
    expect(next.pending).toBeUndefined();
  });
  it('an interrupted helper tool sets the helper idle and clears its routed pending', () => {
    const s = reduce(reduce(session('working'), ev('SubagentStart', { helperId: 'a1', tool: 'Explore' })), ev('PermissionRequest', { tool: 'Bash', text: 'npm test', helperId: 'a1' }));
    const next = reduce(s, ev('PostToolUseFailure', { tool: 'Bash', helperId: 'a1', interrupt: true, at: later(6000) }));
    expect(next.pending).toBeUndefined();
    expect(next.helpers[0]!.state).toBe('idle');
  });
});

describe('reduce: background helpers keep the parent resting state', () => {
  const routed = (from: Session) => reduce(from, ev('PermissionRequest', { tool: 'Bash', text: 'npm test', helperId: 'a1' }));
  it('idle parent + background helper permission answered in the terminal -> idle', () => {
    const s = routed(session('idle'));
    expect(s.state).toBe('waiting_permission');
    expect(reduce(s, ev('PostToolUse', { tool: 'Bash', helperId: 'a1', at: later(6000) })).state).toBe('idle');
  });
  it('idle parent + background helper permission answered from Ledge (Decided) -> idle, helper back to working', () => {
    const s = reduce(reduce(session('idle'), ev('SubagentStart', { helperId: 'a1' })), ev('PermissionRequest', { tool: 'Bash', text: 'x', helperId: 'a1', at: later(5500) }));
    const next = reduce(s, ev('Decided', { source: 'daemon', at: later(6000) }));
    expect(next.state).toBe('idle');
    expect(next.pending).toBeUndefined();
    expect(next.helpers[0]!.state).toBe('working');
  });
  it('idle parent + background helper stopping with its request open -> idle', () => {
    const next = reduce(routed(session('idle')), ev('SubagentStop', { helperId: 'a1', at: later(6000) }));
    expect(next.state).toBe('idle');
  });
  it('Stop while a helper permission is pending keeps it, then clearing it -> idle', () => {
    const s = reduce(routed(session('working')), ev('Stop', { at: later(6000) }));
    expect(s.state).toBe('waiting_permission');
    expect(s.pending?.helperId).toBe('a1');
    expect(s.pending?.parentState).toBe('idle');
    expect(reduce(s, ev('PostToolUse', { tool: 'Bash', helperId: 'a1', at: later(7000) })).state).toBe('idle');
  });
  it('StopFailure while a helper permission is pending keeps it, then clearing it -> error with the reason', () => {
    const s = reduce(routed(session('working')), ev('StopFailure', { text: 'overloaded', at: later(6000) }));
    expect(s.state).toBe('waiting_permission');
    expect(s.pending?.helperId).toBe('a1');
    expect(s.lastError).toBe('overloaded');
    const next = reduce(s, ev('Decided', { source: 'daemon', at: later(7000) }));
    expect(next.state).toBe('error');
    expect(next.lastError).toBe('overloaded');
  });
  it('the main thread resuming under a helper pending makes the resting state working again', () => {
    const s = reduce(reduce(routed(session('working')), ev('Stop', { at: later(6000) })), ev('UserPromptSubmit', { at: later(7000) }));
    expect(s.pending?.parentState).toBe('working');
    expect(reduce(s, ev('PostToolUse', { tool: 'Bash', helperId: 'a1', at: later(8000) })).state).toBe('working');
  });
  it('a main-thread interrupt under a helper pending rests idle', () => {
    const s = reduce(routed(session('working')), ev('PostToolUseFailure', { tool: 'Agent', interrupt: true, at: later(6000) }));
    expect(s.pending?.helperId).toBe('a1');
    expect(s.pending?.parentState).toBe('idle');
  });
  it('a pending without parentState (older journal) settles to working', () => {
    const s = session('waiting_permission', { pending: { kind: 'permission', text: 'x', tool: 'Bash', source: 'hook', helperId: 'a1' } });
    expect(reduce(s, ev('PostToolUse', { tool: 'Bash', helperId: 'a1' })).state).toBe('working');
  });
});

describe('reduce: PaneIdle (the pane is at rest)', () => {
  const idle = (ms = 5000) => ev('PaneIdle', { source: 'pane', at: later(ms) });
  it('ends a turn that stopped without a Stop hook (a denial, an Esc)', () => {
    const next = reduce(session('working', { lastHookAt: T0 }), idle());
    expect(next.state).toBe('idle');
  });
  it('clears a request answered or dismissed in the terminal', () => {
    const pending = { kind: 'plan' as const, text: '# Plan', source: 'hook' as const };
    const next = reduce(session('waiting_permission', { pending, lastHookAt: T0 }), idle());
    expect(next.state).toBe('idle');
    expect(next.pending).toBeUndefined();
  });
  it('after a failed answer, drops a request read from the pane that the pane no longer shows (it would block every reply)', () => {
    const pending = { kind: 'permission' as const, text: 'research: Bash(date +%M)', source: 'pane' as const };
    const next = reduce(session('error', { pending, lastHookAt: T0 }), idle());
    expect(next.state).toBe('idle');
    expect(next.pending).toBeUndefined();
    // A hook's request, or an error with nothing pending, stays as it was.
    const hookAsk = session('error', { pending: { ...pending, source: 'hook' }, lastHookAt: T0 });
    expect(reduce(hookAsk, idle())).toBe(hookAsk);
    const plain = session('error', { lastHookAt: T0 });
    expect(reduce(plain, idle())).toBe(plain);
  });
  it('waits for the hook priority window: a hook just fired describes the turn better', () => {
    const s = session('working', { lastHookAt: later(4000) });
    expect(reduce(s, idle(4000 + HOOK_PRIORITY_MS - 1))).toBe(s);
    expect(reduce(s, idle(4000 + HOOK_PRIORITY_MS)).state).toBe('idle');
  });
  it('leaves a helper-routed request alone: the helper may still be waiting', () => {
    const pending = { kind: 'permission' as const, text: 'npm test', source: 'hook' as const, helperId: 'a1', parentState: 'working' as const };
    const s = session('waiting_permission', { pending, lastHookAt: T0 });
    expect(reduce(s, idle())).toBe(s);
  });
  it('is a no-op when already idle', () => {
    const s = session('idle');
    expect(reduce(s, idle())).toBe(s);
  });
});

describe('topics', () => {
  const at = '2026-10-11T10:00:00.000Z';
  const mk = (_id: string) => session('idle');
  it('takes the first prompt as topic, never a later one', () => {
    let s = reduce(mk('a'), { name: 'UserPromptSubmit', at, source: 'hook', text: 'Ajoute un README\nIl manque.' });
    expect(s.topic).toBe('Ajoute un README'); expect(s.topicSource).toBe('prompt'); expect(s.title).toBe('Otto · Ajoute un README');
    s = reduce(s, { name: 'UserPromptSubmit', at, source: 'hook', text: 'Autre chose' });
    expect(s.topic).toBe('Ajoute un README');
  });
  it('a prompt with a paste: the typed words are the topic, else the paste\'s first line; never its tag', () => {
    const paste = '<pasted_content id="p1">\n\nRésumé de la réunion produit : priorités de janvier\n- point un\n</pasted_content id="p1">';
    expect(reduce(mk('a'), { name: 'UserPromptSubmit', at, source: 'hook', text: paste }).topic).toBe('Résumé de la réunion produit : priorités de janvier');
    expect(reduce(mk('a'), { name: 'UserPromptSubmit', at, source: 'hook', text: `${paste}\nRésume-moi ça` }).topic).toBe('Résume-moi ça');
  });
  it('a message from another agent is not the session\'s topic', () => {
    const s = reduce(mk('a'), { name: 'UserPromptSubmit', at, source: 'hook', text: '<cross-session-message from="x" from-name="a-2d">\nHello' });
    expect(s.topic).toBeUndefined(); expect(s.state).toBe('working');
  });
  it('a cross-session notice is neither the topic nor the user answering the last reply', () => {
    const idle = '[Cross-session idle notice] "a-2d", which you asked to be notified about, is idle now — it finished a turn at 09:17.';
    const s = reduce(mk('a'), { name: 'UserPromptSubmit', at, source: 'hook', text: idle });
    expect(s.topic).toBeUndefined(); expect(s.state).toBe('working');
    const replied = reduce(mk('a'), { name: 'Stop', at, source: 'hook', text: 'Fini, à toi.' });
    expect(reduce(replied, { name: 'UserPromptSubmit', at, source: 'hook', text: idle }).lastReply?.text).toBe('Fini, à toi.');
  });
  it('a pane title replaces a prompt topic, not a user one', () => {
    let s = reduce(mk('a'), { name: 'UserPromptSubmit', at, source: 'hook', text: 'premier prompt' });
    s = reduce(s, { name: 'PaneTitle', at, source: 'pane', text: 'add-readme-file' });
    expect(s.topic).toBe('add-readme-file'); expect(s.topicSource).toBe('pane');
    s = reduce(s, { name: 'Renamed', at, source: 'daemon', text: 'Mon sujet' });
    s = reduce(s, { name: 'PaneTitle', at, source: 'pane', text: 'other-title' });
    expect(s.topic).toBe('Mon sujet'); expect(s.topicSource).toBe('user'); expect(s.title).toBe('Otto · Mon sujet');
  });
  it('a pane title that is the session name is no topic; « <name> - <topic> » gives the topic', () => {
    let s = reduce(mk('a'), { name: 'UserPromptSubmit', at, source: 'hook', text: 'premier prompt' });
    expect(reduce(s, { name: 'PaneTitle', at, source: 'pane', text: 'Otto' })).toBe(s);
    s = reduce(s, { name: 'PaneTitle', at, source: 'pane', text: 'Otto - Refonte des noms' });
    expect(s.topic).toBe('Refonte des noms'); expect(s.topicSource).toBe('pane');
    expect(reduce(s, { name: 'PaneTitle', at, source: 'pane', text: 'Ottoman - x' }).topic).toBe('Ottoman - x');
  });
  it('a topic an earlier launch stored as the name is cleared by that title, so a prompt sets one', () => {
    let s = reduce({ ...mk('a'), topic: 'Otto', topicSource: 'pane', title: 'Otto · Otto' }, { name: 'PaneTitle', at, source: 'pane', text: 'Otto' });
    expect(s.topic).toBeUndefined(); expect(s.topicSource).toBeUndefined(); expect(s.title).toBe('Otto · harness-assistant');
    s = reduce(s, { name: 'UserPromptSubmit', at, source: 'hook', text: 'premier prompt' });
    expect(s.topic).toBe('premier prompt');
  });
  it('« <name> - » with an empty rest is the bare name', () => {
    const s = reduce(mk('a'), { name: 'UserPromptSubmit', at, source: 'hook', text: 'premier prompt' });
    expect(reduce(s, { name: 'PaneTitle', at, source: 'pane', text: 'Otto - ' })).toBe(s);
    expect(reduce(s, { name: 'PaneTitle', at, source: 'pane', text: 'Otto -  ' })).toBe(s);
  });
  it('a conversation continued under another Ledge name: its old name is no topic', () => {
    const s = reduce(mk('a'), { name: 'UserPromptSubmit', at, source: 'hook', text: 'premier prompt' });
    expect(reduce(s, { name: 'PaneTitle', at, source: 'pane', text: 'Pim - Refonte' }).topic).toBe('Refonte');
    expect(reduce(s, { name: 'PaneTitle', at, source: 'pane', text: 'Pim' })).toBe(s);
    expect(reduce(s, { name: 'PaneTitle', at, source: 'pane', text: 'Max - x' }).topic).toBe('x');
    expect(reduce(s, { name: 'PaneTitle', at, source: 'pane', text: 'mon projet - x' }).topic).toBe('mon projet - x');
  });
  it('an empty rename hands back to the automatic sources', () => {
    let s = reduce(mk('a'), { name: 'Renamed', at, source: 'daemon', text: 'Mon sujet' });
    s = reduce(s, { name: 'Renamed', at, source: 'daemon', text: '  ' });
    expect(s.topic).toBeUndefined(); expect(s.topicSource).toBeUndefined(); expect(s.title).toBe('Otto · harness-assistant');
    s = reduce(s, { name: 'PaneTitle', at, source: 'pane', text: 'again' });
    expect(s.topic).toBe('again');
  });
  it('titles touch neither activity nor the hook clock, and an unchanged title is a no-op', () => {
    const base = mk('a');
    const s = reduce(base, { name: 'PaneTitle', at, source: 'pane', text: 'x' });
    expect(s.lastActivityAt).toBe(base.lastActivityAt); expect(s.lastHookAt).toBe(base.lastHookAt);
    expect(reduce(s, { name: 'PaneTitle', at, source: 'pane', text: 'x' })).toBe(s);
  });
});

describe('the agent conversation id', () => {
  it('the latest agent session id wins, a helper event changes nothing', () => {
    let s = reduce(session('working'), ev('Stop', { agentSessionId: 'a' }));
    expect(s.agentSessionId).toBe('a');
    s = reduce(s, ev('Stop', { agentSessionId: 'b' }));
    expect(s.agentSessionId).toBe('b');
    s = reduce(s, ev('PostToolUse', { helperId: 'h1', agentSessionId: 'x' }));
    expect(s.agentSessionId).toBe('b');
  });
  it('an exited session still takes a late agent session id, and stays exited', () => {
    const s = reduce(session('exited'), ev('SessionEnd', { agentSessionId: 'late' }));
    expect(s.agentSessionId).toBe('late');
    expect(s.state).toBe('exited');
  });
});

describe('answeredBy: the hook that confirms a reply typed from Ledge (#35)', () => {
  const question = { kind: 'question' as const, text: 'Quel est l objectif ?', source: 'hook' as const };
  const bash = { kind: 'permission' as const, text: 'mkdir x', tool: 'Bash', source: 'hook' as const };
  it('the PostToolUse of the pending tool, success or failure', () => {
    expect(answeredBy(question, ev('PostToolUse', { tool: 'AskUserQuestion' }))).toBe(true);
    expect(answeredBy(bash, ev('PostToolUse', { tool: 'Bash' }))).toBe(true);
    expect(answeredBy(bash, ev('PostToolUseFailure', { tool: 'Bash' }))).toBe(true);
    expect(answeredBy({ kind: 'plan', text: 'p', source: 'hook' }, ev('PostToolUse', { tool: 'ExitPlanMode' }))).toBe(true);
  });
  it('not another tool, another event, an interrupt or another requester', () => {
    expect(answeredBy(bash, ev('PostToolUse', { tool: 'Read' }))).toBe(false);
    expect(answeredBy(bash, ev('PreToolUse', { tool: 'Bash' }))).toBe(false);
    expect(answeredBy(bash, ev('PostToolUseFailure', { interrupt: true }))).toBe(false);
    expect(answeredBy(bash, ev('PostToolUse', { tool: 'Bash', helperId: 'h1' }))).toBe(false);
    expect(answeredBy({ ...bash, helperId: 'h1' }, ev('PostToolUse', { tool: 'Bash', helperId: 'h1' }))).toBe(true);
  });
  it('nothing for a request no tool is tied to: the pane\'s, or a Notification\'s', () => {
    expect(answeredBy({ ...question, source: 'pane' }, ev('PostToolUse', { tool: 'AskUserQuestion' }))).toBe(false);
    expect(answeredBy({ kind: 'permission', text: 'Claude needs your permission', source: 'hook' }, ev('PostToolUse', { tool: 'Bash' }))).toBe(false);
  });
});

describe('reduce: the tools the agent is running (running, doingOf)', () => {
  const pre = (tool: string, text: string, extra: Partial<SessionEvent> = {}) => ev('PreToolUse', { tool, text, ...extra });
  const post = (tool: string, extra: Partial<SessionEvent> = {}) => ev('PostToolUse', { tool, ...extra });
  const run = (s: Session, ...events: SessionEvent[]) => events.reduce(reduce, s);

  it('its own PreToolUse is what it does: the tool, its label and when', () => {
    const s = reduce(session('working'), pre('Bash', 'pnpm --filter desktop test', { toolUseId: 't1' }));
    expect(s.running).toEqual([{ id: 't1', tool: 'Bash', label: 'pnpm --filter desktop test', since: later(5000) }]);
    expect(doingOf(s)).toEqual({ tool: 'Bash', label: 'pnpm --filter desktop test', since: later(5000) });
  });

  it('starts working from rest on a tool; the newest call shows, and the one before comes back when it ends', () => {
    const a = reduce(session('idle'), pre('Read', 'Read e2e/workspace.spec.ts', { toolUseId: 'r' }));
    expect(a.state).toBe('working');
    const b = reduce(a, pre('Edit', 'Edit apps/desktop/src/App.tsx', { toolUseId: 'e', at: later(6000) }));
    expect(doingOf(b)).toMatchObject({ tool: 'Edit' });
    expect(doingOf(reduce(b, post('Edit', { toolUseId: 'e' })))).toMatchObject({ tool: 'Read' });
    expect(reduce(b, ev('PostToolUseFailure', { tool: 'Read', toolUseId: 'r', error: 'x' })).running!.map(c => c.id)).toEqual(['e']);
  });

  it('parallel calls of the same tool end in any order: each end removes its own call', () => {
    const s = run(session('working'), pre('Bash', 'npm test', { toolUseId: 'a' }), pre('Bash', 'npm run lint', { toolUseId: 'b', at: later(6000) }));
    const first = reduce(s, post('Bash', { toolUseId: 'a' }));
    expect(doingOf(first)).toMatchObject({ label: 'npm run lint' });
    const second = reduce(s, post('Bash', { toolUseId: 'b' }));
    expect(doingOf(second)).toMatchObject({ label: 'npm test' });
    expect(reduce(first, post('Bash', { toolUseId: 'b' }))).not.toHaveProperty('running');
  });

  it('without ids, two identical calls are two: each end removes the oldest of that tool', () => {
    const s = run(session('working'), pre('shell', 'ls'), pre('shell', 'ls', { at: later(6000) }));
    expect(s.running).toHaveLength(2);
    const one = reduce(s, post('shell'));
    expect(one.running).toEqual([{ tool: 'shell', label: 'ls', since: later(6000) }]);
    expect(reduce(one, post('shell'))).not.toHaveProperty('running');
  });

  it('the same call announced twice (same id) stays one call', () => {
    const s = run(session('working'), pre('Bash', 'npm test', { toolUseId: 'a' }), pre('Bash', 'npm test', { toolUseId: 'a', at: later(7000) }));
    expect(s.running).toEqual([{ id: 'a', tool: 'Bash', label: 'npm test', since: later(5000) }]);
  });

  it('a request hides it; accepted from Ledge, the call shows again until its own end', () => {
    const asked = run(session('working'), pre('Bash', 'npm test', { toolUseId: 'a' }), ev('PermissionRequest', { tool: 'Bash', text: 'npm test' }));
    expect(asked.state).toBe('waiting_permission');
    expect(doingOf(asked)).toBeUndefined();
    const accepted = reduce(asked, ev('Decided', { decision: 'accept', source: 'daemon' }));
    expect(doingOf(accepted)).toEqual({ tool: 'Bash', label: 'npm test', since: later(5000) });
    expect(reduce(accepted, post('Bash', { toolUseId: 'a' }))).not.toHaveProperty('running');
    expect(doingOf(reduce(asked, ev('Decided', { decision: 'always', source: 'daemon' })))).toMatchObject({ tool: 'Bash' });
  });

  it('refused from Ledge, the call that asked is gone, and an older call shows again', () => {
    const s = run(session('working'), pre('Read', 'Read a.ts', { toolUseId: 'r' }), pre('Bash', 'rm -rf dist', { toolUseId: 'b', at: later(6000) }),
      ev('PermissionRequest', { tool: 'Bash', text: 'rm -rf dist' }));
    const denied = reduce(s, ev('Decided', { decision: 'deny', source: 'daemon' }));
    expect(denied.running!.map(c => c.id)).toEqual(['r']);
    expect(doingOf(denied)).toMatchObject({ tool: 'Read' });
    // Its failure, reported after, finds nothing more to remove.
    expect(reduce(denied, ev('PostToolUseFailure', { tool: 'Bash', toolUseId: 'b', error: 'denied' })).running!.map(c => c.id)).toEqual(['r']);
  });

  it('refused from Ledge, the call whose request it was goes by its id, even when a later call of that tool runs', () => {
    // A starts, B starts, then A's request arrives: the refusal is A's, B runs on.
    const s = run(session('working'), pre('Bash', 'npm test', { toolUseId: 'A' }), pre('Bash', 'npm run lint', { toolUseId: 'B', at: later(6000) }),
      ev('PermissionRequest', { tool: 'Bash', text: 'npm test', toolUseId: 'A' }));
    expect(s.running!.find(c => c.id === 'A')).toMatchObject({ asks: true });
    const denied = reduce(s, ev('Decided', { decision: 'deny', source: 'daemon' }));
    expect(denied.running).toEqual([{ id: 'B', tool: 'Bash', label: 'npm run lint', since: later(6000) }]);
    expect(doingOf(denied)).toMatchObject({ label: 'npm run lint' });
    expect(reduce(denied, post('Bash', { toolUseId: 'B' }))).not.toHaveProperty('running');
    // Accepted: both run on, and none is marked as asking any more.
    const accepted = reduce(s, ev('Decided', { decision: 'accept', source: 'daemon' }));
    expect(accepted.running!.map(c => c.id)).toEqual(['A', 'B']);
    expect(accepted.running!.some(c => c.asks)).toBe(false);
  });

  it('a request whose id matches no call marks none, and its refusal removes nothing', () => {
    const s = run(session('working'), pre('Bash', 'npm test', { toolUseId: 'A' }), ev('PermissionRequest', { tool: 'Bash', text: 'x', toolUseId: 'Z' }));
    expect(s.running!.some(c => c.asks)).toBe(false);
    expect(reduce(s, ev('Decided', { decision: 'deny', source: 'daemon' })).running!.map(c => c.id)).toEqual(['A']);
  });

  it('the end of the turn drops them all: rest, error, a new prompt, the end', () => {
    const s = run(session('working'), pre('Bash', 'npm test', { toolUseId: 'a' }), pre('Read', 'Read x', { toolUseId: 'b' }));
    for (const e of [ev('Stop'), ev('StopFailure', { text: 'boom' }), ev('UserPromptSubmit', { text: 'autre chose' }), ev('SessionEnd'),
      ev('PaneGone', { source: 'pane' }), post('Bash', { interrupt: true, toolUseId: 'a' })]) {
      expect(reduce(s, e), e.name).not.toHaveProperty('running');
    }
  });

  it('a question or a plan is a request, not something it runs', () => {
    const q = reduce(session('working'), pre('AskUserQuestion', 'Which?', { options: ['A', 'B'] }));
    expect(q.state).toBe('waiting_input');
    expect(q).not.toHaveProperty('running');
    expect(reduce(session('working'), pre('ExitPlanMode', 'Plan'))).not.toHaveProperty('running');
  });

  it('a subagent\'s tools neither add nor remove a call', () => {
    const s = run(session('working'), ev('SubagentStart', { helperId: 'h' }), pre('Bash', 'npm test'));
    expect(reduce(s, pre('Grep', 'Grep tabs', { helperId: 'h' })).running).toHaveLength(1);
    expect(reduce(s, post('Bash', { helperId: 'h' })).running).toHaveLength(1);
    expect(reduce(session('working'), pre('Grep', 'Grep tabs', { helperId: 'h' }))).not.toHaveProperty('running');
  });

  it('keeps RUNNING_MAX calls, the newest', () => {
    let s = session('working');
    for (let i = 0; i < RUNNING_MAX + 5; i++) s = reduce(s, pre('Read', `Read f${i}`, { toolUseId: `t${i}` }));
    expect(s.running).toHaveLength(RUNNING_MAX);
    expect(s.running!.at(-1)!.id).toBe(`t${RUNNING_MAX + 4}`);
  });

  it('keeps one short line: the first line, spaces collapsed, cut with « … »; the tool when there is no label', () => {
    expect(reduce(session('working'), pre('Bash', `\n  pnpm   test\n--watch`)).running![0]!.label).toBe('pnpm test');
    const cut = reduce(session('working'), pre('Bash', `cd /w && ${'x'.repeat(200)}`)).running![0]!.label;
    expect(cut).toHaveLength(120);
    expect(cut.endsWith('…')).toBe(true);
    expect(reduce(session('working'), pre('Task', '')).running![0]!.label).toBe('Task');
    expect(doingLabel(`${'a'.repeat(118)}😀b`)).toBe(`${'a'.repeat(118)}…`);
  });
});

describe('background work (issue #1)', () => {
  const note = (callId: string, taskId = 'b1x') => `<task-notification>\n<task-id>${taskId}</task-id>\n<tool-use-id>${callId}</tool-use-id>\n<output-file>/tmp/x/${taskId}.output</output-file>\n<status>completed</status>\n<summary>Background command "x" completed (exit code 0)</summary>\n</task-notification>`;
  const bg = (s: Session, id: string, input: Record<string, unknown>, at = later(1000)) => [
    ev('PreToolUse', { tool: 'Bash', toolUseId: id, text: String(input.command ?? ''), toolInput: input, at }),
    ev('PostToolUse', { tool: 'Bash', toolUseId: id, toolInput: input, output: '', at })
  ].reduce(reduce, s);

  it('keeps a Bash left in the background past the turn, with its description, until its notification', () => {
    let s = bg(session('working'), 'toolu_1', { command: 'pnpm install --frozen-lockfile', description: 'Install dependencies', run_in_background: true });
    expect(s.background).toEqual([{ id: 'toolu_1', label: 'Install dependencies', since: later(1000) }]);
    expect(s.running).toBeUndefined();
    s = reduce(s, ev('Stop', { at: later(2000) }));
    expect(s.state).toBe('idle');
    expect(backgroundOf(s)).toEqual({ subagents: 0, commands: [{ id: 'toolu_1', label: 'Install dependencies', since: later(1000) }] });
    s = reduce(s, ev('UserPromptSubmit', { text: note('toolu_1'), at: later(3000) }));
    expect(s).not.toHaveProperty('background');
    expect(backgroundOf(s)).toBeUndefined();
  });

  it('labels one without a description by its command, ignores a foreground Bash, a helper\'s, another tool\'s', () => {
    let s = bg(session('working'), 'toolu_2', { command: 'npm run dev\n# second line', run_in_background: true });
    expect(s.background!.map(c => c.label)).toEqual(['npm run dev']);
    s = bg(s, 'toolu_3', { command: 'ls' });
    s = reduce(s, ev('PostToolUse', { tool: 'Bash', toolUseId: 'toolu_4', helperId: 'h', toolInput: { command: 'sleep 9', run_in_background: true } }));
    s = reduce(s, ev('PostToolUse', { tool: 'Agent', toolUseId: 'toolu_5', toolInput: { prompt: 'x', run_in_background: true } }));
    expect(s.background!.map(c => c.id)).toEqual(['toolu_2']);
  });

  it('a notification for a background agent ends its helper, even with its SubagentStop lost; several notifications in one prompt', () => {
    let s = reduce(session('working'), ev('SubagentStart', { helperId: 'a4978', at: later(1000) }));
    s = bg(s, 'toolu_6', { command: 'sleep 60', run_in_background: true });
    s = reduce(s, ev('Stop', { at: later(2000) }));
    expect(backgroundOf(s)).toMatchObject({ subagents: 1, commands: [{ id: 'toolu_6' }] });
    s = reduce(s, ev('UserPromptSubmit', { text: `${note('toolu_9', 'a4978')}\n${note('toolu_6')}`, at: later(3000) }));
    expect(s.helpers[0]).toMatchObject({ state: 'exited', finishedAt: later(3000) });
    expect(backgroundOf(s)).toBeUndefined();
  });

  it('the session\'s end drops its background commands; an exited session has no background', () => {
    const s = bg(session('working'), 'toolu_7', { command: 'sleep 60', run_in_background: true });
    const ended = reduce(s, ev('SessionEnd', { at: later(2000) }));
    expect(ended).not.toHaveProperty('background');
    expect(backgroundOf({ ...s, state: 'exited' })).toBeUndefined();
  });

  it('dates a helper by its own events (lastAt), and counts helpers at work while the parent rests', () => {
    let s = reduce(session('working'), ev('SubagentStart', { helperId: 'h', at: later(1000) }));
    s = reduce(s, ev('PreToolUse', { helperId: 'h', tool: 'Read', at: later(4000) }));
    expect(s.helpers[0]!.lastAt).toBe(later(4000));
    s = reduce(s, ev('Stop', { at: later(5000) }));
    expect(s.state).toBe('idle');
    expect(backgroundOf(s)).toEqual({ subagents: 1, commands: [] });
    s = reduce(s, ev('SubagentStop', { helperId: 'h', at: later(6000) }));
    expect(s.helpers[0]!.lastAt).toBe(later(4000));
    expect(backgroundOf(s)).toBeUndefined();
  });

  it('reads the ids of each <task-notification> a prompt carries, and nothing from plain text', () => {
    expect(taskNotifications(`${note('toolu_1', 'b1')} and ${note('toolu_2', 'b2')}`)).toEqual([{ taskId: 'b1', toolUseId: 'toolu_1' }, { taskId: 'b2', toolUseId: 'toolu_2' }]);
    expect(taskNotifications('<task-notification> arrives when the workflow completes')).toEqual([]);
  });
});

describe('background work from Claude Code\'s own hook payloads (issue #1)', () => {
  it('maps the PostToolUse of a background Bash and its <task-notification> prompt (shapes from a real session, 2026-11-17)', async () => {
    const { mapClaudeHook } = await import('../src/cli/hook.js');
    const common = { session_id: 'ae48', transcript_path: '/tmp/t.jsonl', cwd: '/w' };
    const input = { command: 'pnpm install --frozen-lockfile 2>&1 | tail -2', description: 'Install dependencies in the #1 worktree', run_in_background: true };
    const pre = mapClaudeHook('PreToolUse', { ...common, hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: input, tool_use_id: 'toolu_012Bj' }, later(1000))!;
    const post = mapClaudeHook('PostToolUse', { ...common, hook_event_name: 'PostToolUse', tool_name: 'Bash', tool_input: input, tool_use_id: 'toolu_012Bj',
      tool_response: { stdout: '', stderr: '', interrupted: false, isImage: false, noOutputExpected: false, backgroundTaskId: 'bcmjbe4t1' } }, later(1100))!;
    const prompt = '<task-notification>\n<task-id>bcmjbe4t1</task-id>\n<tool-use-id>toolu_012Bj</tool-use-id>\n<output-file>/tmp/claude-1000/x/tasks/bcmjbe4t1.output</output-file>\n<status>completed</status>\n<summary>Background command "Install dependencies in the #1 worktree" completed (exit code 0)</summary>\n</task-notification>';
    const done = mapClaudeHook('UserPromptSubmit', { ...common, hook_event_name: 'UserPromptSubmit', prompt }, later(5000))!;
    let s = [pre.event, post.event, ev('Stop', { at: later(1200) })].reduce(reduce, session('working'));
    expect(backgroundOf(s)?.commands).toEqual([{ id: 'toolu_012Bj', label: 'Install dependencies in the #1 worktree', since: later(1100), taskId: 'bcmjbe4t1' }]);
    s = reduce(s, done.event);
    expect(backgroundOf(s)).toBeUndefined();
  });

  it('a TaskStop of the agent ends its background command, which gets no notification (shapes from a real session, review M1)', async () => {
    const { mapClaudeHook } = await import('../src/cli/hook.js');
    const common = { session_id: 'ae48', transcript_path: '/tmp/t.jsonl', cwd: '/w' };
    const input = { command: 'sleep 300', run_in_background: true };
    const post = mapClaudeHook('PostToolUse', { ...common, hook_event_name: 'PostToolUse', tool_name: 'Bash', tool_input: input, tool_use_id: 'toolu_bg',
      tool_response: { stdout: '', stderr: '', interrupted: false, isImage: false, noOutputExpected: false, backgroundTaskId: 'b6i6663lr' } }, later(1000))!;
    const stop = mapClaudeHook('PostToolUse', { ...common, hook_event_name: 'PostToolUse', tool_name: 'TaskStop', tool_input: { task_id: 'b6i6663lr' }, tool_use_id: 'toolu_stop',
      tool_response: { message: 'Successfully stopped task: b6i6663lr (sleep 300)', task_id: 'b6i6663lr', task_type: 'local_bash', command: 'sleep 300' } }, later(2000))!;
    let s = reduce(session('working'), post.event);
    expect(s.background).toEqual([{ id: 'toolu_bg', label: 'sleep 300', since: later(1000), taskId: 'b6i6663lr' }]);
    s = reduce(s, stop.event);
    expect(s).not.toHaveProperty('background');
  });

  it('a TaskStop (or KillShell) naming a background agent ends its helper; one naming nothing known changes nothing', () => {
    let s = reduce(session('working'), ev('SubagentStart', { helperId: 'a4978', at: later(1000) }));
    s = reduce(s, ev('PostToolUse', { tool: 'Bash', toolUseId: 't1', toolInput: { command: 'npm run dev', run_in_background: true }, backgroundTaskId: 'bdev' }));
    const same = reduce(s, ev('PostToolUse', { tool: 'TaskStop', toolInput: { task_id: 'unknown' } }));
    expect(backgroundOf(same)).toMatchObject({ subagents: 1, commands: [{ id: 't1' }] });
    s = reduce(s, ev('PostToolUse', { tool: 'TaskStop', toolInput: { task_id: 'a4978' }, at: later(7000) }));
    expect(s.helpers[0]).toMatchObject({ state: 'exited', finishedAt: later(7000) });
    s = reduce(s, ev('PostToolUse', { tool: 'KillShell', toolInput: { shell_id: 'bdev' } }));
    expect(backgroundOf(s)).toBeUndefined();
  });
});

describe('a request known whole: only then can a screen without the terminal offer to allow it (#217)', () => {
  const asked = (tool: string, input: Record<string, unknown>) => {
    const { event } = mapClaudeHook('PermissionRequest', { session_id: 'x', tool_name: tool, tool_input: input }, later(5000))!;
    return reduce(session('working'), event).pending!;
  };
  it('a shell command is, on several lines too', () => {
    expect(asked('Bash', { command: 'git push origin fix/a \\\n  --force', description: 'Push' })).toMatchObject({ text: 'git push origin fix/a \\\n  --force', whole: true });
  });
  it('a command that would run outside the sandbox is not: its text alone does not say so', () => {
    expect(asked('Bash', { command: 'ls', dangerouslyDisableSandbox: true })).not.toHaveProperty('whole');
    expect(asked('Bash', { command: 'ls', dangerouslyDisableSandbox: false })).toMatchObject({ whole: true });
  });
  it('a command longer than what the hook sends of its input is not', () => {
    expect(asked('Bash', { command: 'x'.repeat(INPUT_MAX + 1) })).not.toHaveProperty('whole');
    expect(asked('Bash', {})).not.toHaveProperty('whole');
  });
  it.each([['Write', { file_path: '/w/a.ts', content: 'rm' }], ['Edit', { file_path: '/w/a.ts', old_string: 'a', new_string: 'b' }], ['mcp__db__run', { description: 'Lists rows', sql: 'drop table' }],
    ['mcp__db__run', { sql: 'x'.repeat(500) }], ['apply_patch', { command: '*** Begin Patch\n*** Update File: a.ts\n@@\n-a\n+b\n*** End Patch' }]])('%s, told by a path, a description or a cut text, is not', (tool, input) => {
    expect(asked(tool, input)).not.toHaveProperty('whole');
  });
  it('Claude Code\'s bare notification is not, nor a command read off the screen; an edit read there with its lines is', () => {
    expect(reduce(session('working'), ev('Notification', { kind: 'permission', text: 'Claude needs your permission to use Bash' })).pending).not.toHaveProperty('whole');
    const pane = (x: Partial<SessionEvent>) => reduce(session('working'), ev('PanePrompt', { source: 'pane', options: ['Yes', 'No'], ...x })).pending;
    expect(pane({ kind: 'permission', text: 'git push' })).not.toHaveProperty('whole');
    expect(pane({ kind: 'diff', text: 'Edit a.ts' })).not.toHaveProperty('whole');
    expect(pane({ kind: 'diff', text: 'Edit a.ts', body: '- a\n+ b' })).toMatchObject({ whole: true });
  });
  it('a later request that replaces the text replaces what is known of it', () => {
    const first = reduce(session('working'), ev('PermissionRequest', { tool: 'Bash', text: 'ls', toolInput: { command: 'ls' } }));
    expect(first.pending?.whole).toBe(true);
    expect(reduce(first, ev('PermissionRequest', { tool: 'Write', text: '/w/a.ts', toolInput: { file_path: '/w/a.ts' } })).pending).not.toHaveProperty('whole');
  });
});
