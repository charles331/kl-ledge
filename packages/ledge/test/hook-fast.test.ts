import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { afterEach, beforeAll, afterAll, describe, expect, it } from 'vitest';
import { WebSocketServer } from 'ws';
import { PROTOCOL_PORT, RigSeatNameSchema } from '@ledge/protocol';
import { runHook } from '../src/cli/hook.js';
import { FAST_PORT, fastMessage, runFastHook } from '../src/cli/hookFast.js';
import { isRigSeat, QUESTION_TOOL_NAMES } from '../src/cli/hookTool.js';
import { QUESTION_TOOLS } from '../src/daemon/state.js';

// A daemon that only records what hooks send it.
let wss: WebSocketServer;
let port = 0;
const got: unknown[] = [];
beforeAll(async () => {
  wss = new WebSocketServer({ port: 0, host: '127.0.0.1' });
  await new Promise(r => wss.once('listening', r));
  port = (wss.address() as { port: number }).port;
  wss.on('connection', ws => ws.on('message', d => got.push(JSON.parse(String(d)))));
});
afterAll(() => new Promise(r => wss.close(r)));

const ENV_KEYS = ['LEDGE_SESSION', 'OPENRIG_SESSION_NAME'] as const;
const saved = Object.fromEntries(ENV_KEYS.map(k => [k, process.env[k]]));
afterEach(() => { for (const k of ENV_KEYS) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; } });
const setEnv = (env: Partial<Record<(typeof ENV_KEYS)[number], string>>) => { for (const k of ENV_KEYS) { if (env[k] === undefined) delete process.env[k]; else process.env[k] = env[k]; } };

/** The next message the recording daemon gets, without its time (each hook stamps its own). */
async function nextSent(): Promise<unknown> {
  for (let i = 0; i < 200 && !got.length; i++) await new Promise(r => setTimeout(r, 10));
  const m = got.shift() as { event?: { at?: string } } | undefined;
  if (m?.event) delete m.event.at;
  return m;
}

// A subagent's transcript folder with its description, which both paths read the same way.
const transcriptDir = mkdtempSync(join(tmpdir(), 'ledge-hook-fast-'));
const transcriptPath = join(transcriptDir, 'session.jsonl');
mkdirSync(join(transcriptDir, 'session', 'subagents'), { recursive: true });
writeFileSync(join(transcriptDir, 'session', 'subagents', 'agent-h1.meta.json'), JSON.stringify({ description: 'Look for the bug\nmore' }));

const base = { session_id: 'conv-1', cwd: '/w/repo', transcript_path: transcriptPath, permission_mode: 'auto' };
const CASES: Array<[string, string, Record<string, unknown>]> = [
  ['PreToolUse', 'a Bash about to run', { ...base, tool_name: 'Bash', tool_use_id: 't1', tool_input: { command: 'ls -la', description: 'list' } }],
  ['PreToolUse', 'an Edit with a long input, capped', { ...base, tool_name: 'Edit', tool_use_id: 't2', tool_input: { file_path: '/w/a.ts', old_string: 'x'.repeat(9000), new_string: 'y' } }],
  ['PreToolUse', 'a plan, capped like a reply', { ...base, tool_name: 'ExitPlanMode', tool_use_id: 't3', tool_input: { plan: `# Plan\n${'p'.repeat(10_000)}` } }],
  ['PreToolUse', 'an MCP tool without input', { ...base, tool_name: 'mcp__x__y', tool_use_id: 't4' }],
  ['PreToolUse', 'inside a subagent', { ...base, tool_name: 'Read', tool_use_id: 't5', agent_id: 'h1', tool_input: { file_path: '/w/b.ts' } }],
  ['PostToolUse', 'a Bash that printed', { ...base, tool_name: 'Bash', tool_use_id: 't6', tool_input: { command: 'echo hi' }, tool_response: { stdout: 'hi', stderr: 'warn' }, duration_ms: 42 }],
  ['PostToolUse', 'a Bash left in the background', { ...base, tool_name: 'Bash', tool_use_id: 't7', tool_input: { command: 'sleep 9' }, tool_response: { stdout: '', backgroundTaskId: 'bg-1' } }],
  ['PostToolUse', 'text blocks, a long output capped', { ...base, tool_name: 'mcp__x__y', tool_use_id: 't8', tool_response: [{ type: 'text', text: 'a'.repeat(30_000) }, { type: 'text', text: 'b' }] }],
  ['PostToolUse', 'inside a subagent, no permission mode of its own', { ...base, tool_name: 'Grep', tool_use_id: 't9', agent_id: 'h1', tool_response: 'found', duration_ms: 0 }],
  ['PostToolUse', 'no cwd, no transcript', { session_id: 'conv-2', tool_name: 'Write', tool_input: { file_path: '/w/c.ts', content: 'z' }, tool_response: { type: 'update' } }]
];
const ENVS: Array<[string, Partial<Record<(typeof ENV_KEYS)[number], string>>]> = [
  ['a session Ledge launched', { LEDGE_SESSION: 'ledge-7' }],
  ['an OpenRig seat', { OPENRIG_SESSION_NAME: 'dev-back@ledge-dev' }],
  ['a seat Ledge launched', { LEDGE_SESSION: 'ledge-8', OPENRIG_SESSION_NAME: 'dev-front@ledge-dev' }]
];

describe('the short path sends what the full hook sends', () => {
  for (const [envName, env] of ENVS) {
    for (const [event, what, payload] of CASES) {
      it(`${event}, ${what}, ${envName}`, async () => {
        setEnv(env);
        got.length = 0;
        await runHook(event, JSON.stringify(payload), { port });
        const full = await nextSent();
        expect(full).toMatchObject({ type: 'session.event' });
        expect(await runFastHook(event, JSON.stringify(payload), { port, env: process.env })).toBe('sent');
        expect(await nextSent()).toEqual(full);
      });
    }
  }
});

describe('what the short path leaves to the full hook', () => {
  const env = { LEDGE_SESSION: 'ledge-7' };
  const call = (tool: string, extra: Record<string, unknown> = {}) => JSON.stringify({ ...base, tool_name: tool, tool_use_id: 'q', tool_input: {}, ...extra });
  it('a question, a SendMessage, an image, another event, an unreadable payload', () => {
    for (const tool of QUESTION_TOOL_NAMES) expect(fastMessage('PreToolUse', call(tool), env, 'now'), tool).toBe('full');
    expect(fastMessage('PreToolUse', call('SendMessage', { tool_input: { to: 'x', message: 'y' } }), env, 'now')).toBe('full');
    expect(fastMessage('PostToolUse', call('Read', { tool_response: [{ type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'AA' } }] }), env, 'now')).toBe('full');
    expect(fastMessage('PostToolUse', call('Read', { tool_response: [{ type: 'text', text: '[Image: source: /h/.claude/projects/x.png]' }] }), env, 'now')).toBe('full');
    for (const ev of ['PostToolUseFailure', 'Stop', 'UserPromptSubmit', 'PermissionRequest']) expect(fastMessage(ev, call('Bash'), env, 'now'), ev).toBe('full');
    for (const bad of ['{{{', '"text"', 'null']) expect(fastMessage('PostToolUse', bad, env, 'now'), bad).toBe('full');
    expect(fastMessage('PostToolUse', JSON.stringify({ tool_name: 'Bash' }), { OPENRIG_SESSION_NAME: 'a@b' }, 'now')).toBe('full');
  });
  it('a session Ledge neither launched nor knows as a seat: the full hook locates it', () => {
    expect(fastMessage('PostToolUse', call('Bash'), {}, 'now')).toBe('full');
    expect(fastMessage('PostToolUse', call('Bash'), { OPENRIG_SESSION_NAME: 'not a seat' }, 'now')).toBe('full');
  });
  it('an unreadable payload or a daemon down never throws: `full`, then `dropped` within the full hook\'s wait', async () => {
    await expect(runFastHook('PostToolUse', '{{{', { env })).resolves.toBe('full');
    const t = Date.now();
    await expect(runFastHook('PostToolUse', call('Bash'), { env, port: 1 })).resolves.toBe('dropped');
    expect(Date.now() - t).toBeLessThan(1500);
  });
});

describe('the short path\'s copies of protocol values', () => {
  it('equal the protocol\'s: the port, the question tools, a seat\'s name', () => {
    expect(FAST_PORT).toBe(PROTOCOL_PORT);
    expect([...QUESTION_TOOL_NAMES].sort()).toEqual([...QUESTION_TOOLS].sort());
    for (const v of ['dev-back@ledge-dev', 'a.b_c-d@x', 'ab', '@x', 'a@', 'a b@c', 'a@b@c', '-a@b', 'é@b', `${'a'.repeat(198)}@b`, `${'a'.repeat(199)}@b`, 7, undefined]) {
      expect(isRigSeat(v), String(v)).toBe(RigSeatNameSchema.safeParse(v).success);
    }
  });
});

/** Every module `entry` loads at run time, following its relative imports; `import type` and `export type` are left out. */
function runtimeGraph(entry: string): { files: string[]; packages: Set<string> } {
  const files: string[] = [], packages = new Set<string>();
  const walk = (file: string) => {
    if (files.includes(file)) return;
    files.push(file);
    const src = ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.ES2022, true);
    for (const st of src.statements) {
      const spec = (ts.isImportDeclaration(st) && !st.importClause?.isTypeOnly) || (ts.isExportDeclaration(st) && !st.isTypeOnly && st.moduleSpecifier)
        ? (st.moduleSpecifier as ts.StringLiteral).text : undefined;
      if (!spec) continue;
      if (spec.startsWith('.')) walk(resolve(dirname(file), spec.replace(/\.js$/, '.ts')));
      else packages.add(spec.startsWith('node:') ? 'node' : spec);
    }
  };
  walk(entry);
  return { files, packages };
}

describe('the short path does not load the protocol', () => {
  const src = (f: string) => fileURLToPath(new URL(`../src/cli/${f}`, import.meta.url));
  it('no module it loads imports @ledge/protocol or zod', () => {
    const { packages } = runtimeGraph(src('hookFast.ts'));
    expect([...packages].sort()).toEqual(['node', 'ws']);
  });
  it('the same check finds them in the full hook (what it would have caught)', () => {
    const { packages } = runtimeGraph(src('hook.ts'));
    expect(packages.has('@ledge/protocol')).toBe(true);
  });
});
