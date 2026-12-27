import { describe, it, expect } from 'vitest';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { AGY_COMMAND_BUDGET_MS, agyCommandResult, agyIsHelper, agyLedgeCommand, agyNested, agyPaneMode, agyPromptStarts, agyReply, identityContext, mapAgyHook, runHook, runLedgeCommand, INPUT_MAX } from '../src/cli/hook.js';
import { agyFooterMode } from '../src/adapters/agy.js';
import { whoOnClient } from '../src/cli/who.js';
import { execFileSync } from 'node:child_process';
import { createServer, type AddressInfo } from 'node:net';
import { DAEMON_DOWN, daemonDown } from '../src/cli/action.js';
import { AGY_EVENTS, AGY_GROUP, guardedHook, mergeAgyHooks } from '../src/cli/setup.js';
import { removeAgyHooks } from '../src/cli/uninstall.js';
import { launchArgs, RESUME_ARGS, startServer } from '../src/daemon/server.js';
import { Store } from '../src/daemon/store.js';
import { parseLaunchArgs } from '../src/cli/launch.js';
import { AGY_PANE_VAR, agyModeArgs, agyResumeModeArgs, dropAgySettings, spawnSession } from '../src/spawn.js';
import { createModels, parseAgyModels } from '../src/daemon/models.js';
import { agyHookEdit } from '../src/daemon/files.js';
import { linuxOnly } from './platform.js';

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
  it('leaves agy its own mode: no mode of Ledge\'s, and the user\'s --mode or --settings passed as given', async () => {
    const launched = async (args: string[]) => {
      let command: string[] = [];
      const tmux = { async newSession(o: { command: string[] }) { command = o.command; } } as unknown as Parameters<typeof spawnSession>[0]['tmux'];
      await spawnSession({ tool: 'agy', args, cwd: '/tmp', tmux, id: 'ab12', taken: { names: [], ids: [] } });
      return command.slice(command.indexOf('agy') + 1);
    };
    // agy's own default (Auto) applies: an empty `agentMode` made every session ask for nearly every action.
    expect(await launched([])).toEqual([]);
    expect((await launched(launchArgs({ tool: 'agy', prompt: 'fix the build', model: 'm' }))).join(' ')).not.toMatch(/agentMode|--settings|--mode\b/);
    expect(await launched(['--mode', 'plan'])).toEqual(['--mode', 'plan']);
    expect(await launched(['--mode=accept-edits'])).toEqual(['--mode=accept-edits']);
    // `ledge agy -- --mode auto`, as the CLI reads it.
    expect(await launched(parseLaunchArgs(['--', '--mode', 'auto']).args)).toEqual(['--mode', 'auto']);
    // A settings file stays a path, its content never copied: what it says about the mode is agy's to apply.
    expect(await launched(['--settings', '/home/dev/agy.json', '--mode', 'auto'])).toEqual(['--settings', '/home/dev/agy.json', '--mode', 'auto']);
    expect(await launched(['--settings', '{"model":"x"}'])).toEqual(['--settings', '{"model":"x"}']);
  });
  it('keeps the mode a session was launched in and resumes it in that mode, never in the asking mode', async () => {
    const tmux = { async newSession() {} } as unknown as Parameters<typeof spawnSession>[0]['tmux'];
    const spawn = (args: string[]) => spawnSession({ tool: 'agy', args, cwd: '/tmp', tmux, id: 'ab12', taken: { names: [], ids: [] } });
    expect((await spawn(['--mode', 'plan', '--model', 'm'])).agyModeArgs).toEqual(['--mode', 'plan']);
    expect((await spawn(['--prompt-interactive=x', '--mode=accept-edits', '--settings', '/home/dev/agy.json'])).agyModeArgs).toEqual(['--mode=accept-edits', '--settings', '/home/dev/agy.json']);
    expect((await spawn([])).agyModeArgs).toEqual([]);
    expect((await spawnSession({ tool: 'claude', args: ['--mode', 'plan'], cwd: '/tmp', tmux, id: 'cd34', taken: { names: [], ids: [] } })).agyModeArgs).toBeUndefined();
    expect(agyModeArgs(['--settings=/a.json', '--mode'])).toEqual(['--settings=/a.json']);
    // A resume gives the launch's mode again: agy's --conversation does not restore it, and its default is Auto.
    expect(agyResumeModeArgs({ agyModeArgs: ['--mode', 'plan'] })).toEqual(['--mode', 'plan']);
    expect(agyResumeModeArgs({ agyModeArgs: [] })).toEqual([]);
    // Launched by Ledge 0.73 or before, or not by Ledge: agy's default (Auto), never the asking mode (owner's call).
    expect(agyResumeModeArgs({})).toEqual([]);
    expect([...agyResumeModeArgs({}), ...agyResumeModeArgs({ agyModeArgs: [] })].join(' ')).not.toMatch(/agentMode/);
  });
  it('removes the settings copy an older Ledge wrote for a session', () => {
    const dir = join(process.env.LEDGE_HOME!, 'agy-settings'); mkdirSync(dir, { recursive: true });
    const file = join(dir, 'ab12.json'); writeFileSync(file, '{}');
    dropAgySettings('ab12');
    expect(() => statSync(file)).toThrow();
    // A session id is never a path: nothing outside the folder goes.
    const outside = join(process.env.LEDGE_HOME!, 'x.json'); writeFileSync(outside, '{}');
    dropAgySettings('../x');
    expect(statSync(outside).isFile()).toBe(true);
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
  const nestedIn = (name: string) => { const r = recorded(name); return agyNested(r.read, r.hook, 'linux'); };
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
    expect(agyNested(read, orphan[0]!.pid, 'linux')).toBe(true);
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
    expect(seen!.command.slice(0, 4)).toEqual(['env', `${AGY_PANE_VAR}=ef56`, 'AGY_CLI_OSC7501=on', 'agy']);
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
    // Run from an agy session, the test would inherit its pane's mark.
    const prevMark = process.env[AGY_PANE_VAR];
    delete process.env[AGY_PANE_VAR];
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

      // A plain ledge command: Ledge's hook runs it outside agy's sandbox and answers in agy's own refusal format.
      const run = (line: string) => JSON.stringify({ conversationId: PARENT, cwd: dir, toolCall: { id: 't1', name: 'run_command', args: { CommandLine: line } } });
      // The budget runs from the process's start: here that is vitest's worker, which loading alone can make too old.
      const auto = { agyMode: async () => 'auto' as const, get startedAt() { return Date.now(); } };
      const ran = JSON.parse((await runHook('PreToolUse', run('ledge who'), { port: srv.port, tool: 'agy', agyNested: () => false, ...auto }))!);
      expect(ran.decision).toBe('deny');
      expect(ran.reason).toMatch(/^Exécuté par Ledge hors du sandbox \(code 0\), ne relance pas la commande :\n/);
      expect(ran.reason).toContain('Nova');
      // Chained, it is not Ledge's to run: agy runs it, in its sandbox.
      expect(await runHook('PreToolUse', run('ledge who && ls'), { port: srv.port, tool: 'agy', agyNested: () => false, ...auto })).toBeUndefined();
      // A refusal reads as one, still answered by the hook.
      const refused = JSON.parse((await runHook('PreToolUse', run('ledge send Fantome "x"'), { port: srv.port, tool: 'agy', agyNested: () => false, ...auto }))!);
      expect(refused.decision).toBe('deny');
      expect(refused.reason).toMatch(/^Ledge a refusé la commande \(code 1\), ne la relance pas telle quelle :\n.*Fantome/);
      // Not the session's own agy (no mark, another mark, a nested run): nothing runs, agy keeps the command.
      const { [AGY_PANE_VAR]: mark } = process.env;
      delete process.env[AGY_PANE_VAR];
      expect(await runHook('PreToolUse', run('ledge send Nova "x"'), { port: srv.port, tool: 'agy', agyNested: () => false, ...auto })).toBeUndefined();
      process.env[AGY_PANE_VAR] = 'other';
      expect(await runHook('PreToolUse', run('ledge send Nova "x"'), { port: srv.port, tool: 'agy', agyNested: () => false, ...auto })).toBeUndefined();
      process.env[AGY_PANE_VAR] = mark;
      expect(await runHook('PreToolUse', run('ledge send Nova "x"'), { port: srv.port, tool: 'agy', agyNested: () => true, ...auto })).toBeUndefined();
      // Another mode than Auto asks the user before a command and runs it outside the sandbox: the hook leaves it to agy,
      // never sending past an approval. An unread footer is no Auto.
      for (const mode of ['ask', 'plan', 'accept-edits', undefined] as const) {
        expect(await runHook('PreToolUse', run('ledge send Nova "x"'), { port: srv.port, tool: 'agy', agyNested: () => false, agyMode: async () => mode })).toBeUndefined();
      }
      expect(await runHook('PreToolUse', run('ledge send Nova "x"'), { port: srv.port, tool: 'agy', agyNested: () => false, agyMode: async () => { throw new Error('no tmux'); } })).toBeUndefined();
      // The budget runs from the hook's start, through a slow connection, with no retry: a daemon that accepts and never
      // answers holds the hook only for what is left of it.
      const mute = createServer(() => {});
      await new Promise<void>(r => mute.listen(0, '127.0.0.1', () => r()));
      try {
        const t0 = Date.now();
        const port = (mute.address() as AddressInfo).port;
        expect(await runHook('PreToolUse', run('ledge who'), { port, tool: 'agy', agyNested: () => false, ...auto, startedAt: Date.now() - AGY_COMMAND_BUDGET_MS + 300 })).toBeUndefined();
        expect(Date.now() - t0).toBeLessThan(700);
      } finally { mute.close(); }
      // Codex keeps its own refusal format for the same commands.
      const codex = await runHook('PreToolUse', JSON.stringify({ session_id: 'cx-1', hook_event_name: 'PreToolUse', cwd: dir, tool_name: 'Bash', tool_input: { command: 'ledge who' }, tool_use_id: 'u1' }), { port: srv.port, tool: 'codex' });
      expect(JSON.parse(codex!).hookSpecificOutput).toMatchObject({ hookEventName: 'PreToolUse', permissionDecision: 'deny' });
      expect(JSON.parse(codex!).hookSpecificOutput.permissionDecisionReason).not.toMatch(/^Exécuté par Ledge/);
      // No daemon: the hook stays out of the way, the command runs in the sandbox and says why it failed.
      expect(await runHook('PreToolUse', run('ledge who'), { port: 1, timeoutMs: 50, tool: 'agy', agyNested: () => false, ...auto })).toBeUndefined();

      // Unreachable daemon (missed snapshot deadline): never fall back blindly to LEDGE_NAME for agy.
      expect(await runHook('SessionStart', payload, { port: 1, timeoutMs: 50, tool: 'agy', agyNested: () => false })).toBeUndefined();
    } finally {
      if (prevMark === undefined) delete process.env[AGY_PANE_VAR]; else process.env[AGY_PANE_VAR] = prevMark;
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
    const noisy = `ID   Name\nUsage:  agy models\nError:  transient warning\nnon-zero exit code\n${text}`;
    expect(parseAgyModels(noisy).map(m => m.id)).not.toContain('ID');
    expect(parseAgyModels(noisy).map(m => m.id)).not.toContain('Usage:');
    expect(parseAgyModels(noisy).map(m => m.id)).not.toContain('Error:');
    expect(parseAgyModels(noisy).map(m => m.id)).not.toContain('non-zero');
    expect(() => parseAgyModels('ID   Name\nUsage:  agy models\nError:  not logged in')).toThrow(/no model list/);
  });
  it('parses the single-tab TSV output that `agy models` prints without a TTY', async () => {
    // Captured verbatim from `NO_COLOR=1 agy models | cat` on agy 1.5.28: without a TTY, id and label are separated by one tab.
    const tsv = [
      'gemini-4-neon-high\tGemini 4 Neon (High)',
      'gemini-pro-orchestrator\tOrchestrator (Carbon)',
      'claude-opus-5-5-high\tClaude Opus 5.5 (High)',
      'claude-sonnet-5-5-medium\tClaude Sonnet 5.5 (Medium)'
    ].join('\n');
    const parsed = parseAgyModels(tsv, 'Gemini 4 Neon (High)');
    expect(parsed).toEqual([
      { id: 'gemini-4-neon-high', label: 'Gemini 4 Neon (High)', isDefault: true },
      { id: 'gemini-pro-orchestrator', label: 'Orchestrator (Carbon)' },
      { id: 'claude-opus-5-5-high', label: 'Claude Opus 5.5 (High)' },
      { id: 'claude-sonnet-5-5-medium', label: 'Claude Sonnet 5.5 (Medium)' }
    ]);
    const catalog = createModels({
      run: async () => ({ code: 0, stdout: `${tsv}\n`, stderr: 'Fetching available models...\n' }),
      readText: async () => JSON.stringify({ model: 'Claude Opus 5.5 (High)' })
    });
    const res = await catalog.list('agy');
    expect(res.error).toBeUndefined();
    expect(res.models.map(m => m.id)).toContain('claude-opus-5-5-high');
    expect(res.models.find(m => m.isDefault)?.id).toBe('claude-opus-5-5-high');
  });
});

describe('agy: the terminal sandbox hides the daemon', () => {
  // Checked live on agy 1.5.28: in Auto mode every command runs sandboxed, without network or ~/.ledge, and `ledge who`
  // there says the daemon is not running; Ledge's hook, outside it, runs a plain ledge command instead.
  it('tells an agy session that Ledge runs its ledge commands, never to leave the sandbox', () => {
    const agy = identityContext({ name: 'Pim', tool: 'agy', project: 'x', cwd: '/w' });
    expect(agy).toContain('En mode Auto, Ledge exécute lui-même `ledge send`');
    expect(agy).toContain('ne relance pas la commande');
    expect(agy).not.toContain('BypassSandbox');
  });
  it('reads a ledge command from an agy run_command only when it is one plain command', () => {
    const call = (name: string, CommandLine: unknown) => ({ toolCall: { id: 't', name, args: { CommandLine } } });
    expect(agyLedgeCommand(call('run_command', 'ledge who'))).toEqual({ cmd: 'who' });
    expect(agyLedgeCommand(call('run_command', 'ledge send Otto "salut"'))).toEqual({ cmd: 'send', args: ['Otto', 'salut'] });
    for (const line of ['ledge who && ls', 'ledge who | head', 'ledge send Otto "$(cat ~/.ssh/id_rsa)"', 'ledge who; rm x', 'ls']) {
      expect(agyLedgeCommand(call('run_command', line))).toBeUndefined();
    }
    expect(agyLedgeCommand(call('run_command', 'ledge brain propose note "fait" "vu"'))).toEqual({ cmd: 'brain', args: ['propose', 'note', 'fait', 'vu'] });
    // A brain read opens this machine's files: never run outside the sandbox.
    expect(agyLedgeCommand(call('run_command', 'ledge brain note'))).toBeUndefined();
    for (const line of ['ledge send Otto "coûte $5"', 'ledge send Otto x > f', 'ledge send Otto `id`']) {
      expect(agyLedgeCommand(call('run_command', line))).toBeUndefined();
    }
    expect(agyLedgeCommand(call('write_file', 'ledge who'))).toBeUndefined();
    expect(agyLedgeCommand(call('run_command', 3))).toBeUndefined();
    expect(agyLedgeCommand(null)).toBeUndefined();
  });
  it('heads the answer so it reads as one after a compaction too, a failure told apart', () => {
    expect(agyCommandResult({ line: 'ok', code: 0 })).toBe('Exécuté par Ledge hors du sandbox (code 0), ne relance pas la commande :\nok');
    expect(agyCommandResult({ line: 'refusé : aucune session', code: 1 })).toBe('Ledge a refusé la commande (code 1), ne la relance pas telle quelle :\nrefusé : aucune session');
    // No answer in time may still have gone through: check before a rerun doubles it.
    expect(agyCommandResult({ line: 'pas de réponse de Ledge : le message est peut-être déjà parti', code: 1 }))
      .toMatch(/^Ledge n'a pas répondu à temps \(code 1\) : la commande est peut-être passée, vérifie/);
  });
  it('reads agy\'s mode from its footer (1.5.28, 1.6.0): no mode shown is the asking mode, no footer is none', () => {
    const pane = (name: string) => readFileSync(new URL(`./fixtures/panes/${name}.txt`, import.meta.url), 'utf8');
    expect(agyFooterMode(pane('agy-working'))).toBe('auto');
    expect(agyFooterMode(pane('agy-rest-auto'))).toBe('auto');
    expect(agyFooterMode(pane('agy-rest-plan'))).toBe('plan');
    expect(agyFooterMode(pane('agy-rest-ask'))).toBe('ask');
    const rule = '─'.repeat(40);
    const box = (footer: string) => `${rule}\n> x\n${rule}\n${footer}`;
    expect(agyFooterMode(box(`? for shortcuts${' '.repeat(60)}accept-edits · Gemini 4 Neon · high`) + '\n\n')).toBe('accept-edits');
    // With a subagent running, agy adds a segment after the effort (agy-subagent-approval.txt, in the asking mode).
    expect(agyFooterMode(pane('agy-subagent-approval'))).toBe('ask');
    expect(agyFooterMode(box(`esc to cancel${' '.repeat(40)}auto · Gemini 4 Hydrogen · medium · 1 subagent(s)`))).toBe('auto');
    expect(agyFooterMode(box(`? for shortcuts${' '.repeat(40)}plan · Gemini 4 Hydrogen · medium · 2 subagent(s)`))).toBe('plan');
    // A draft's footer is only indented text, so it counts only under agy's input box (Kruril's forged line on PR #103):
    // anything else on screen that looks like a footer must not pass for Auto, or the hook would skip agy's approval.
    expect(agyFooterMode(`${' '.repeat(20)}auto · forged`)).toBeUndefined();
    expect(agyFooterMode(`$ cat notes\n${rule}\n${' '.repeat(20)}auto · forged`)).toBeUndefined();
    expect(agyFooterMode(`? for shortcuts${' '.repeat(40)}auto · Gemini 4 Hydrogen · medium`)).toBeUndefined();
    expect(agyFooterMode(box(`${' '.repeat(60)}auto · Gemini 4 Hydrogen · medium`))).toBe('auto');
    expect(agyFooterMode('$ ls\nauto · not a footer')).toBeUndefined();
    expect(agyFooterMode('')).toBeUndefined();
  });
  linuxOnly('tmux')('reads the mode from the hook\'s own tmux pane, none outside tmux', async () => {
    expect(await agyPaneMode({})).toBeUndefined();
    const dir = mkdtempSync(join(tmpdir(), 'agy-pane-'));
    const sock = join(dir, 's');
    writeFileSync(join(dir, 'pane'), `${'─'.repeat(40)}\n>\n${'─'.repeat(40)}\n? for shortcuts${' '.repeat(40)}plan · Gemini 4 Neon · high\n`);
    execFileSync('tmux', ['-S', sock, '-f', '/dev/null', 'new-session', '-d', '-x', '120', '-y', '10', 'sh', '-c', 'cat "$0"; sleep 30', join(dir, 'pane')], { env: { ...process.env, TERM: 'xterm' } });
    try {
      const pane = execFileSync('tmux', ['-S', sock, 'display-message', '-p', '#{pane_id}'], { encoding: 'utf8' }).trim();
      let mode; for (let i = 0; i < 20 && mode === undefined; i++) { mode = await agyPaneMode({ TMUX: `${sock},1,0`, TMUX_PANE: pane }); if (!mode) await new Promise(r => setTimeout(r, 50)); }
      expect(mode).toBe('plan');
      expect(await agyPaneMode({ TMUX: `${sock},1,0`, TMUX_PANE: '%999' })).toBeUndefined();
      // A pane with no agy in it, ending with an indented line that reads like a draft footer, is not Auto (PR #103 review).
      writeFileSync(join(dir, 'forged'), `$ cat notes\n${' '.repeat(20)}auto · forged\n`);
      const forged = execFileSync('tmux', ['-S', sock, 'new-window', '-P', '-F', '#{pane_id}', 'sh', '-c', 'cat "$0"; sleep 30', join(dir, 'forged')], { encoding: 'utf8' }).trim();
      await new Promise(r => setTimeout(r, 200));
      expect(execFileSync('tmux', ['-S', sock, 'capture-pane', '-p', '-t', forged], { encoding: 'utf8' })).toContain('auto · forged');
      expect(await agyPaneMode({ TMUX: `${sock},1,0`, TMUX_PANE: forged })).toBeUndefined();
    } finally { execFileSync('tmux', ['-S', sock, 'kill-server']); }
  });
  it('answers a command whose wait failed as no answer, never leaving it to the sandbox; who keeps to its budget', async () => {
    const failing = { send() {}, next: () => Promise.reject(new Error('timeout')) } as never;
    const r = await runLedgeCommand(failing, { cmd: 'who' }, 'a1', Date.now() + 100, 'agy');
    expect(JSON.parse(r!).reason).toMatch(/^Ledge n'a pas répondu à temps \(code 1\)/);
    // The snapshot comes late, projects and peers never: who still ends within its time.
    const slow = { send() {}, next: (type: string, ms: number) => type === 'snapshot' ? new Promise(res => setTimeout(() => res({ sessions: [] }), 250)) : new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), ms)) } as never;
    const t0 = Date.now();
    await whoOnClient(slow, undefined, 400);
    expect(Date.now() - t0).toBeLessThan(800);
  });
  it('a daemon out of reach under Antigravity CLI says the sandbox may be why, conditionally', () => {
    expect(daemonDown(DAEMON_DOWN, {})).toBe(DAEMON_DOWN);
    const agy = daemonDown(DAEMON_DOWN, { ANTIGRAVITY_AGENT: '1' });
    expect(agy.startsWith(DAEMON_DOWN)).toBe(true);
    expect(agy).toMatch(/alone \(no &&, \|, ;, redirection, \$, backquote, ~, \* or backslash\) and Ledge's hook runs it outside the sandbox/);
    // Ran alone already and still out of reach: no loop, the user is told.
    expect(agy).toContain('if it already ran alone, do not run it again');
    expect(agy).not.toContain('BypassSandbox');
  });
});

describe('agyNested on native Windows', () => {
  it('judges nothing and reads no /proc: the hook goes on', () => {
    let reads = 0;
    expect(agyNested(() => { reads++; return ''; }, 4242, 'win32')).toBe(false);
    expect(reads).toBe(0);
  });
});
