import { describe, it, expect } from 'vitest';
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { agyIsHelper, agyNested, agyPromptStarts, agyReply, mapAgyHook, runHook, INPUT_MAX } from '../src/cli/hook.js';
import { AGY_EVENTS, AGY_GROUP, guardedHook, mergeAgyHooks } from '../src/cli/setup.js';
import { removeAgyHooks } from '../src/cli/uninstall.js';
import { launchArgs, RESUME_ARGS, startServer } from '../src/daemon/server.js';
import { Store } from '../src/daemon/store.js';
import { AGY_PANE_VAR, agentModeArgs, dropAgySettings, spawnSession, withAgentMode } from '../src/spawn.js';
import { parseAgyModels } from '../src/daemon/models.js';
import { agyHookEdit } from '../src/daemon/files.js';

// Payloads as Antigravity CLI 1.5.17 sent them (probe of 2026-11-25), the folders shortened.
const PARENT = '98f332b7-46d8-463e-bffd-522c5e991e97';
const CHILD = 'be2569e0-0000-4000-8000-000000000000';
const transcript = (id: string) => `/home/dev/.gemini/antigravity-cli/brain/${id}/.system_generated/logs/transcript_full.jsonl`;
const common = (id: string, prompt: string) => ({
  artifactDirectoryPath: `/home/dev/.gemini/antigravity-cli/brain/${id}`, conversationId: id, cwd: '/home/dev/demo',
  lastUserInput: prompt, modelName: 'gemini-4-hydrogen-medium', transcriptPath: transcript(id), workspacePaths: ['/home/dev/demo']
});
const PROMPT = 'Add a function mul(a, b) to math.js.';
const main = (extra: Record<string, unknown>) => ({ ...common(PARENT, PROMPT), ...extra });
const child = (extra: Record<string, unknown>) => ({ ...common(CHILD, ''), ...extra });

// What the transcripts begin with: a person's prompt, or the message a parent sent its subagent.
const HEADS: Record<string, Array<Record<string, unknown>>> = {
  [transcript(PARENT)]: [{ step_index: 0, source: 'USER_EXPLICIT', type: 'USER_INPUT', content: `<USER_REQUEST>\n${PROMPT}\n</USER_REQUEST>` }],
  [transcript(CHILD)]: [{ step_index: 0, source: 'SYSTEM', type: 'SYSTEM_MESSAGE', content: `<SYSTEM_MESSAGE>\n[Message] timestamp=2026-11-25T20:45:13Z sender=${PARENT} priority=MESSAGE_PRIORITY_HIGH content=Read math.js and count its lines.\n</SYSTEM_MESSAGE>` }]
};
const TAIL = [
  { step_index: 0, type: 'USER_INPUT', content: PROMPT },
  { step_index: 1, type: 'PLANNER_RESPONSE', content: '', tool_calls: [{ name: 'edit_file' }] },
  { step_index: 2, type: 'GENERIC', content: 'Made 1 replacement' },
  { step_index: 3, type: 'PLANNER_RESPONSE', content: 'Added `mul(a, b)` to math.js.' }
];
const read = { head: (p: string) => (HEADS[p] ?? []) as never[], tail: () => TAIL as never[], nested: () => false };
const env = { LEDGE_SESSION: 'a1b2', [AGY_PANE_VAR]: 'a1b2' };
const at = '2026-11-25T20:14:32.000Z';
const map = (ev: string, p: unknown, e: NodeJS.ProcessEnv = env) => mapAgyHook(ev, p, at, e, read);

describe('agy hooks', () => {
  it('follow only a session Ledge launched, and ignore sessions carrying another harness LEDGE_TOOL', () => {
    expect(map('SessionStart', main({}), {})).toBeNull();
    expect(map('SessionStart', main({}), { ...env, LEDGE_TOOL: 'claude' })).toBeNull();
    expect(map('SessionStart', main({}), { ...env, LEDGE_TOOL: 'agy' })).not.toBeNull();
  });
  it('SessionStart starts the session and names the conversation a resume takes', () => {
    expect(map('SessionStart', main({}))).toEqual({ id: 'a1b2', agent: 'agy', cwd: '/home/dev/demo', event: { name: 'SessionStart', at, source: 'hook', transcriptPath: transcript(PARENT), agentSessionId: PARENT } });
  });
  it('the first model call after a prompt is the prompt; a later one, or a wake by a subagent\'s message, is not', () => {
    const first = map('PreInvocation', main({ invocationNum: 0, initialNumSteps: 1 }));
    expect(first?.event).toMatchObject({ name: 'UserPromptSubmit', text: PROMPT });
    expect(map('PreInvocation', main({ invocationNum: 1, initialNumSteps: 4 }))).toBeNull();
    expect(map('PreInvocation', main({ invocationNum: 0, initialNumSteps: 3 }))).toBeNull(); // step 2 is not a prompt
  });
  it('tool calls: the command or the file, the call id, the input; a failed one is a failure', () => {
    const run = { toolCall: { name: 'run_command', id: 'call_1', args: { CommandLine: 'date +%Y', WaitMsBeforeAsync: 5000 } }, stepIdx: 2 };
    expect(map('PreToolUse', main(run))?.event).toMatchObject({ name: 'PreToolUse', tool: 'run_command', text: 'date +%Y', toolUseId: 'call_1', toolInput: { CommandLine: 'date +%Y' } });
    expect(map('PostToolUse', main({ ...run, error: '' }))?.event).toMatchObject({ name: 'PostToolUse', tool: 'run_command', toolUseId: 'call_1' });
    expect(map('PostToolUse', main({ ...run, error: 'exit status 1' }))?.event).toMatchObject({ name: 'PostToolUseFailure', error: 'exit status 1' });
    const edit = { toolCall: { name: 'edit_file', id: 'call_2', args: { Path: '/home/dev/demo/math.js', Target: 'a', Replacement: 'b' } } };
    expect(map('PreToolUse', main(edit))?.event).toMatchObject({ text: '/home/dev/demo/math.js' });
  });
  it('the turn ends at each Stop of the session, its reply read from the transcript', () => {
    // fullyIdle false (a subagent still working) ends the turn too: agy may never send the final Stop (seen live).
    expect(map('Stop', main({ fullyIdle: false, terminationReason: 'NO_TOOL_CALL', error: '' }))?.event).toMatchObject({ name: 'Stop', text: 'Added `mul(a, b)` to math.js.' });
    expect(map('Stop', main({ fullyIdle: true, terminationReason: 'NO_TOOL_CALL', error: '' }))?.event).toEqual({ name: 'Stop', at, source: 'hook', text: 'Added `mul(a, b)` to math.js.', transcriptPath: transcript(PARENT), agentSessionId: PARENT });
    expect(map('Stop', main({ fullyIdle: true, terminationReason: 'ERROR', error: 'quota' }))?.event).toMatchObject({ name: 'StopFailure', text: 'quota' });
    expect(map('Stop', main({ fullyIdle: true, terminationReason: 'USER_CANCELED', error: '' }))?.event).toMatchObject({ name: 'PostToolUseFailure', interrupt: true });
  });
  it('a subagent is a helper of the session, named by its conversation, with the task its parent gave it', () => {
    expect(map('SessionStart', child({}))).toEqual({ id: 'a1b2', agent: 'agy', cwd: '/home/dev/demo', event: { name: 'SubagentStart', at, source: 'hook', helperId: CHILD, tool: 'subagent', text: 'Read math.js and count its lines.' } });
    expect(map('PreToolUse', child({ toolCall: { name: 'read_file', id: 'c', args: {} } }))?.event).toMatchObject({ name: 'PreToolUse', helperId: CHILD, tool: 'read_file' });
    expect(map('Stop', child({ fullyIdle: true, terminationReason: 'NO_TOOL_CALL' }))?.event).toEqual({ name: 'SubagentStop', at, source: 'hook', helperId: CHILD });
    expect(map('PreInvocation', child({ invocationNum: 0, initialNumSteps: 1 }))).toBeNull();
    // Its conversation is never taken for the session's own.
    expect(map('SessionStart', child({}))?.event).not.toHaveProperty('agentSessionId');
    expect(map('PreToolUse', child({ toolCall: { name: 'read_file' } }))?.event).not.toHaveProperty('transcriptPath');
    expect(map('PreToolUse', main({ toolCall: { name: 'read_file' } }))?.event).toHaveProperty('transcriptPath', transcript(PARENT));
  });
  it('tells a subagent by its transcript, else by its empty prompt', () => {
    expect(agyIsHelper(child({}), read.head)).toBe(true);
    expect(agyIsHelper(main({}), read.head)).toBe(false);
    expect(agyIsHelper(child({}), () => [])).toBe(true);
    expect(agyIsHelper(main({}), () => [])).toBe(false);
  });
  it('reads the reply since the prompt only', () => {
    expect(agyReply(TAIL as never[])).toBe('Added `mul(a, b)` to math.js.');
    expect(agyReply([{ type: 'USER_INPUT', content: 'x' }])).toBeUndefined();
    expect(agyPromptStarts(main({ invocationNum: 0 }), () => [])).toBe(true);
  });
});

describe('agy setup and uninstall', () => {
  const foreign = { mine: { PreToolUse: [{ matcher: '', hooks: [{ type: 'command', command: '/my/check.sh' }] }], Stop: null } };
  it('writes Ledge\'s own group, tool events with a matcher, the others as a plain list, guarded to print nothing', () => {
    const { settings, changed } = mergeAgyHooks(foreign);
    expect(changed).toBe(true);
    const s = settings as Record<string, Record<string, unknown>>;
    expect(s.mine).toEqual(foreign.mine);
    const cmd = (ev: string) => ({ type: 'command', command: guardedHook(`ledge hook agy ${ev}`, 'true'), timeout: 5 });
    expect(s[AGY_GROUP]!.PreToolUse).toEqual([{ matcher: '', hooks: [cmd('PreToolUse')] }]);
    expect(s[AGY_GROUP]!.Stop).toEqual([cmd('Stop')]);
    expect(Object.keys(s[AGY_GROUP]!)).toEqual([...AGY_EVENTS]);
    expect(mergeAgyHooks(settings)).toEqual({ settings, changed: false });
  });
  it('uninstall takes Ledge\'s group out and leaves the user\'s', () => {
    const { settings } = mergeAgyHooks(foreign);
    expect(removeAgyHooks(settings)).toEqual({ settings: foreign, removed: AGY_EVENTS.length });
    expect(removeAgyHooks(foreign)).toEqual({ settings: foreign, removed: 0 });
  });
});

describe('agy launch', () => {
  it('the first prompt goes with --prompt-interactive=<prompt> so leading dashes are never parsed as flags', () => {
    expect(launchArgs({ tool: 'agy', prompt: 'fix the build', model: 'gemini-4-neon-medium', effort: 'high', dirs: ['/a', '/b'] }))
      .toEqual(['--model', 'gemini-4-neon-medium', '--effort', 'high', '--add-dir', '/a', '--add-dir', '/b', '--prompt-interactive=fix the build']);
    expect(launchArgs({ tool: 'agy', prompt: '- fix tests\n- update docs' }))
      .toEqual(['--prompt-interactive=- fix tests\n- update docs']);
    expect(launchArgs({ tool: 'agy', continue: true })).toEqual(['--continue']);
    expect(RESUME_ARGS.agy('abc')).toEqual(['--conversation', 'abc']);
  });
  it('starts in the mode that asks, unless the arguments explicitly choose a mode', async () => {
    expect(agentModeArgs('agy', [])).toEqual(['--settings', '{"agentMode":""}']);
    expect(agentModeArgs('agy', ['--mode', 'auto'])).toEqual([]);
    expect(agentModeArgs('agy', ['--dangerously-skip-permissions'])).toEqual([]);
    expect(agentModeArgs('claude', [])).toEqual([]);
    // A value is not an option: a first prompt or a folder reading `--mode` picks no mode.
    expect(agentModeArgs('agy', ['-i', '--mode'])).toEqual(['--settings', '{"agentMode":""}']);
    expect(agentModeArgs('agy', ['--add-dir', '--dangerously-skip-permissions'])).toEqual(['--settings', '{"agentMode":""}']);
    expect(agentModeArgs('agy', launchArgs({ tool: 'agy', prompt: '--settings' }))).toEqual(['--settings', '{"agentMode":""}']);
    expect(agentModeArgs('agy', ['--mode=plan'])).toEqual([]);
    // Inline `--settings` without `agentMode` keeps the asking mode by merging `agentMode: ""` into it.
    expect(withAgentMode('agy', ['--settings', '{"model":"Gemini 4 Neon (High)"}']))
      .toEqual(['--settings', '{"agentMode":"","model":"Gemini 4 Neon (High)"}']);
    expect(withAgentMode('agy', ['--settings={"model":"Gemini 4 Neon (High)"}']))
      .toEqual(['--settings={"agentMode":"","model":"Gemini 4 Neon (High)"}']);
    // Inline `--settings` with `agentMode` is left untouched.
    expect(withAgentMode('agy', ['--settings', '{"agentMode":"auto"}']))
      .toEqual(['--settings', '{"agentMode":"auto"}']);
    // `--settings` pointing to a JSON file merges `agentMode: ""` unless the file already sets `agentMode`.
    const dir = mkdtempSync(join(tmpdir(), 'agy-settings-'));
    try {
      const noMode = join(dir, 'no-mode.json');
      const withMode = join(dir, 'with-mode.json');
      const badJson = join(dir, 'bad.json');
      writeFileSync(noMode, JSON.stringify({ model: 'Gemini 4 Neon (High)' }));
      writeFileSync(withMode, JSON.stringify({ agentMode: 'auto', model: 'Gemini 4 Neon (High)' }));
      writeFileSync(badJson, '{not-json');
      // A file's content never goes on the command line (`ps`, tmux's pane_start_command): the merged settings go to a
      // file only its owner reads, whose path is passed.
      const merged = '{"agentMode":"","model":"Gemini 4 Neon (High)"}';
      const privateFile = (arg: string) => {
        expect(arg).not.toContain('Gemini');
        expect(readFileSync(arg, 'utf8')).toBe(merged);
        expect(statSync(arg).mode & 0o777).toBe(0o600);
      };
      const spaced = withAgentMode('agy', ['--settings', noMode]);
      expect(spaced[0]).toBe('--settings'); privateFile(spaced[1]!);
      const joined = withAgentMode('agy', [`--settings=${noMode}`]);
      expect(joined[0]!.startsWith('--settings=')).toBe(true); privateFile(joined[0]!.slice('--settings='.length));
      privateFile(withAgentMode('agy', ['--settings', 'no-mode.json'], dir)[1]!);
      // `~/` is the home folder, as a shell would have expanded it.
      const prevHome = process.env.HOME; process.env.HOME = dir;
      try { privateFile(withAgentMode('agy', ['--settings', '~/no-mode.json'])[1]!); } finally { process.env.HOME = prevHome; }
      // One file per session, removed with it.
      const own = withAgentMode('agy', ['--settings', noMode], undefined, 'ab12')[1]!;
      privateFile(own);
      expect(own.endsWith('/agy-settings/ab12.json')).toBe(true);
      dropAgySettings('ab12');
      expect(() => statSync(own)).toThrow();
      // A launch whose tmux session could not be made leaves no copy behind: no session would ever remove it.
      let written = '';
      const failing = (live: boolean) => ({ async newSession(o: { command: string[] }) { written = o.command[o.command.indexOf('--settings') + 1]!; throw new Error('tmux: no server'); }, async hasSession() { return live; } }) as unknown as Parameters<typeof spawnSession>[0]['tmux'];
      await expect(spawnSession({ tool: 'agy', args: ['--settings', noMode], cwd: dir, tmux: failing(false), id: 'cd34', taken: { names: [], ids: [] } })).rejects.toThrow(/no server/);
      expect(written.endsWith('/agy-settings/cd34.json')).toBe(true);
      expect(() => statSync(written)).toThrow();
      // Refused because a live session of that id exists: the file is that session's, it stays.
      await expect(spawnSession({ tool: 'agy', args: ['--settings', noMode], cwd: dir, tmux: failing(true), id: 'cd34', taken: { names: [], ids: [] } })).rejects.toThrow(/no server/);
      expect(statSync(written).isFile()).toBe(true);
      dropAgySettings('cd34');
      expect(withAgentMode('agy', ['--settings', withMode]))
        .toEqual(['--settings', withMode]);
      // Invalid JSON, unreadable file, or non-object JSON: left untouched without adding a duplicate `--settings`.
      expect(withAgentMode('agy', ['--settings', badJson])).toEqual(['--settings', badJson]);
      expect(withAgentMode('agy', ['--settings', '123'])).toEqual(['--settings', '123']);
      expect(withAgentMode('agy', ['--settings', '"str"'])).toEqual(['--settings', '"str"']);
      expect(withAgentMode('agy', ['--settings', '[1]'])).toEqual(['--settings', '[1]']);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });
});

describe('agy hooks: a nested agy -p', () => {
  // /proc as recorded from real agy hooks (`fixtures/proc/agy-*.txt`: `pid ppid comm<TAB>args`, the hook first).
  const recorded = (name: string) => {
    const rows = readFileSync(new URL(`./fixtures/proc/agy-${name}.txt`, import.meta.url), 'utf8').split('\n').filter(l => l && !l.startsWith('#'))
      .map(l => { const [head, args = ''] = l.split('\t'); const [pid, ppid, ...comm] = head!.split(' '); return { pid: Number(pid), ppid: Number(ppid), comm: comm.join(' '), args }; });
    const byPid = new Map(rows.map(r => [r.pid, r]));
    const read = (path: string) => {
      const m = /^\/proc\/(\d+)\/(stat|comm|cmdline)$/.exec(path); const r = m ? byPid.get(Number(m[1])) : undefined;
      if (!m || !r) throw new Error('ENOENT');
      if (m[2] === 'comm') return `${r.comm}\n`;
      if (m[2] === 'cmdline') return `${r.args.split(' ').join('\0')}\0`;
      return `${r.pid} (${r.comm}) S ${r.ppid} 0 0`;
    };
    return { read, hook: rows[0]!.pid, rows };
  };
  const nestedIn = (name: string) => { const r = recorded(name); return agyNested(r.read, r.hook); };
  it('keeps the hooks of the pane\'s agy, recorded live: a main turn, a subagent (inside the same process), a `ledge agy` launch', () => {
    expect(nestedIn('pane')).toBe(false);
    expect(nestedIn('pane-subagent')).toBe(false);
    expect(nestedIn('ledge-cli')).toBe(false);
  });
  it('drops the hooks of an agy -p the pane\'s agent ran, recorded live: nested, its subagent, detached', () => {
    expect(nestedIn('nested')).toBe(true);
    expect(nestedIn('nested-subagent')).toBe(true);
    // `setsid -f`: adopted by WSL's init relay, it never reaches the tmux server.
    expect(nestedIn('setsid')).toBe(true);
    // A hook whose agy was killed under it (`timeout agy -p …`): no agy left above it, and no tmux server either.
    const { rows } = recorded('setsid');
    const orphan = rows.filter(r => r.comm !== 'agy').map(r => (r.comm === 'sh' ? { ...r, ppid: 499 } : r));
    const byPid = new Map(orphan.map(r => [r.pid, r]));
    const read = (path: string) => {
      const m = /^\/proc\/(\d+)\/(stat|comm)$/.exec(path); const r = m ? byPid.get(Number(m[1])) : undefined;
      if (!m || !r) throw new Error('ENOENT');
      return m[2] === 'comm' ? `${r.comm}\n` : `${r.pid} (${r.comm}) S ${r.ppid} 0 0`;
    };
    expect(agyNested(read, orphan[0]!.pid)).toBe(true);
    // Unreadable /proc (another OS, a process gone): judges nothing, the hook goes on.
    expect(agyNested(() => { throw new Error('EACCES'); }, 100)).toBe(false);
  });
  it('an agy in another window of the session\'s tmux session (recorded live): its tree is the pane\'s, the mark is not', () => {
    // `tmux new-window 'agy …'` sits right under the server like the pane's agy and inherits LEDGE_SESSION from the
    // tmux session; only the pane's own command carries the mark.
    expect(nestedIn('new-window')).toBe(false);
    const ok = { ...read, nested: () => false };
    expect(mapAgyHook('SessionStart', main({}), at, env, ok)?.event).toMatchObject({ name: 'SessionStart' });
    const { [AGY_PANE_VAR]: _mark, ...window } = env;
    expect(mapAgyHook('SessionStart', main({}), at, window, ok)).toBeNull();
    expect(mapAgyHook('SessionStart', main({}), at, { ...env, [AGY_PANE_VAR]: 'other' }, ok)).toBeNull();
  });
  it('launches agy with the mark on its own command, never through the tmux session\'s environment', async () => {
    let seen: { env: Record<string, string>; command: string[] } | undefined;
    const tmux = { async newSession(o: { env: Record<string, string>; command: string[] }) { seen = o; } } as unknown as Parameters<typeof spawnSession>[0]['tmux'];
    const s = await spawnSession({ tool: 'agy', args: [], cwd: '/tmp', tmux, id: 'ef56', taken: { names: [], ids: [] } });
    expect(seen!.command.slice(0, 3)).toEqual(['env', `${AGY_PANE_VAR}=ef56`, 'agy']);
    expect(seen!.env[AGY_PANE_VAR]).toBeUndefined();
    expect(s.id).toBe('ef56');
  });
  it('drops a nested agy\'s own turns, keeps a subagent\'s, and follows the session\'s own agy on a new conversation', () => {
    const nestedRead = { ...read, nested: () => true };
    expect(mapAgyHook('Stop', main({ fullyIdle: true, terminationReason: 'NO_TOOL_CALL' }), at, env, nestedRead)).toBeNull();
    // A subagent runs inside its agy: the pane's own is kept, a nested run's goes with that run.
    expect(mapAgyHook('SessionStart', child({}), at, env, read)?.event).toMatchObject({ name: 'SubagentStart', helperId: CHILD });
    expect(mapAgyHook('SessionStart', child({}), at, env, nestedRead)).toBeNull();
    // `/switch` in the pane: another conversation id from the pane's own agy is still the session's.
    const other = { ...main({}), conversationId: 'aaaaaaaa-0000-4000-8000-000000000000', transcriptPath: '/nowhere.jsonl' };
    expect(map('SessionStart', other)?.event).toMatchObject({ name: 'SessionStart', agentSessionId: 'aaaaaaaa-0000-4000-8000-000000000000' });
  });
});

describe('agy runHook identity guard', () => {
  it('injects identity only for a matching agy session, never for another tool, a nested agy -p, or an unreachable daemon', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'agy-hook-'));
    const prevSession = process.env.LEDGE_SESSION;
    const prevName = process.env.LEDGE_NAME;
    const prevTool = process.env.LEDGE_TOOL;
    const prevHome = process.env.LEDGE_HOME;
    const store = new Store({ journalPath: join(dir, 'journal.json') });
    const fakeTmux = {
      async hasSession() { return true; }, async capture() { return ''; }, async sendText() {}, async sendKeys() {},
      async newSession() {}, async killSession() {}, async setOption() {}, async env() { return {}; }
    } as never;
    process.env.LEDGE_HOME = dir;
    const srv = await startServer({ store, tmux: fakeTmux, port: 0 });
    try {
      const payload = JSON.stringify({ conversationId: PARENT, cwd: dir, lastUserInput: 'hi', transcriptPath: join(dir, 'missing.jsonl') });
      const nestedPayload = JSON.stringify({ conversationId: CHILD, cwd: dir, lastUserInput: 'nested', transcriptPath: join(dir, 'missing2.jsonl') });
      process.env.LEDGE_NAME = 'Pim';
      delete process.env.LEDGE_TOOL;

      // Claude session with inherited LEDGE_SESSION: never inject identity.
      store.upsert({ id: 'c1', name: 'Pim', tool: 'claude', cwd: dir, project: 'demo', title: 'Pim · demo', tmuxSession: 'ledge-c1', state: 'working', helpers: [], startedAt: at, lastActivityAt: at, source: 'launcher' });
      process.env.LEDGE_SESSION = 'c1';
      expect(await runHook('SessionStart', payload, { port: srv.port, tool: 'agy' })).toBeUndefined();

      // Matching fresh agy session: injects identity.
      store.upsert({ id: 'a1', name: 'Nova', tool: 'agy', cwd: dir, project: 'demo', title: 'Nova · demo', tmuxSession: 'ledge-a1', state: 'starting', helpers: [], startedAt: at, lastActivityAt: at, source: 'launcher' });
      process.env.LEDGE_SESSION = 'a1';
      process.env[AGY_PANE_VAR] = 'a1';
      const ok = await runHook('SessionStart', payload, { port: srv.port, tool: 'agy', agyNested: () => false });
      expect(ok).toBeDefined();
      expect(JSON.parse(ok!).injectSteps[0].systemMessage.systemMessage).toContain('Nova');

      // The session's own agy on another conversation (`/switch` in the pane): it gets its identity again. A nested
      // `agy -p` is told by its process ancestry, not by its conversation id (see 'a nested agy -p').
      store.upsert({ ...store.get('a1')!, agentSessionId: PARENT });
      const switched = await runHook('SessionStart', nestedPayload, { port: srv.port, tool: 'agy', agyNested: () => false });
      expect(JSON.parse(switched!).injectSteps[0].systemMessage.systemMessage).toContain('Nova');

      // Unreachable daemon (missed snapshot deadline): never fall back blindly to LEDGE_NAME for agy.
      expect(await runHook('SessionStart', payload, { port: 1, timeoutMs: 50, tool: 'agy', agyNested: () => false })).toBeUndefined();
    } finally {
      delete process.env[AGY_PANE_VAR];
      await srv.close();
      if (prevSession === undefined) delete process.env.LEDGE_SESSION; else process.env.LEDGE_SESSION = prevSession;
      if (prevName === undefined) delete process.env.LEDGE_NAME; else process.env.LEDGE_NAME = prevName;
      if (prevTool === undefined) delete process.env.LEDGE_TOOL; else process.env.LEDGE_TOOL = prevTool;
      if (prevHome === undefined) delete process.env.LEDGE_HOME; else process.env.LEDGE_HOME = prevHome;
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('agy hook edit', () => {
  it('builds the full diff under INPUT_MAX and refuses inputs that may have been truncated at INPUT_MAX', () => {
    expect(agyHookEdit('edit_file', { Path: '/a.js', Target: 'old', Replacement: 'new' }, INPUT_MAX))
      .toEqual({ path: '/a.js', body: '- old\n+ new' });
    expect(agyHookEdit('write_file', { Path: '/b.js', Content: 'line1\nline2' }, INPUT_MAX))
      .toEqual({ path: '/b.js', body: '+ line1\n+ line2' });
    expect(agyHookEdit('edit_file', { Path: '/a.js', Target: 'x'.repeat(INPUT_MAX), Replacement: 'new' }, INPUT_MAX)).toBeUndefined();
    expect(agyHookEdit('write_file', { Path: '/b.js', Content: 'x'.repeat(INPUT_MAX) }, INPUT_MAX)).toBeUndefined();
  });
});

describe('agy models', () => {
  // Captured verbatim from `agy models` (with its leading spinner frames).
  const text = `\r⠋ Fetching available models...\r⠙ Fetching available models...\rgemini-4-neon-high             Gemini 4 Neon (High)
gemini-4-neon-xhigh            Gemini 4 Neon (XHigh)
gemini-4-neon-medium           Gemini 4 Neon (Medium)
gemini-4-neon-low              Gemini 4 Neon (Low)
gemini-4-hydrogen-medium       Gemini 4 Hydrogen (Medium)
gemini-pro-orchestrator        Orchestrator (Carbon)
gemini-3.8-flash-high          Gemini 3.8 Flash (High)
claude-opus-5-5-high           Claude Opus 5.5 (High)
gpt-oss-120b-medium            GPT-OSS 120B (Medium)`;
  it('lists the models from `agy models`, marking the settings default by label or id', () => {
    const parsed = parseAgyModels(text, 'Gemini 4 Neon (High)');
    expect(parsed).toHaveLength(9);
    expect(parsed[0]).toEqual({ id: 'gemini-4-neon-high', label: 'Gemini 4 Neon (High)', isDefault: true });
    expect(parsed.at(-1)).toEqual({ id: 'gpt-oss-120b-medium', label: 'GPT-OSS 120B (Medium)' });
    expect(parseAgyModels(text, 'gemini-4-neon-medium').find(m => m.isDefault)?.id).toBe('gemini-4-neon-medium');
  });
  it('ignores headings, usage and error lines that happen to have two columns', () => {
    const noisy = `ID   Name\nUsage:  agy models\nError:  transient warning\n${text}`;
    expect(parseAgyModels(noisy).map(m => m.id)).not.toContain('ID');
    expect(parseAgyModels(noisy).map(m => m.id)).not.toContain('Usage:');
    expect(parseAgyModels(noisy).map(m => m.id)).not.toContain('Error:');
    expect(() => parseAgyModels('ID   Name\nUsage:  agy models\nError:  not logged in')).toThrow(/no model list/);
  });
});
