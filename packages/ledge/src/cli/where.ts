import { readFileSync } from 'node:fs';
import { basename } from 'node:path';
import { AgentWhereSchema, type AgentWhere, type Tool } from '@ledge/protocol';

/** Reads a file of /proc as text; injected so tests give a process tree of their own. */
export type ProcRead = (path: string) => string;
const realRead: ProcRead = p => readFileSync(p, 'utf8');

/** How far up a hook looks for its agent: the agent runs it through a shell or two, never deeper. */
const ANCESTORS_MAX = 8;

/** A process's parent pid and start (field 22, clock ticks since boot), from its `stat`; the `comm` may itself contain spaces. */
export function procStat(pid: number, read: ProcRead = realRead): { ppid: number; start: number; comm: string; state: string } | null {
  try {
    const stat = read(`/proc/${pid}/stat`);
    const open = stat.indexOf('('), close = stat.lastIndexOf(')');
    if (open < 0 || close < open) return null;
    // After "(comm) ": state is field 3, ppid field 4, starttime field 22.
    const rest = stat.slice(close + 2).split(' ');
    const ppid = Number(rest[1]), start = Number(rest[19]);
    if (!Number.isInteger(ppid) || !Number.isInteger(start)) return null;
    return { ppid, start, comm: stat.slice(open + 1, close), state: rest[0] ?? '' };
  } catch { return null; }
}

/** Whether a process is the agent's own binary: Claude Code native or under node, Codex and its own helpers (`codex-code-mode`). */
function isAgent(tool: 'claude' | 'codex', pid: number, comm: string, read: ProcRead): boolean {
  if (tool === 'codex') return comm.startsWith('codex');
  if (comm === 'claude') return true;
  let argv: string[];
  try { argv = read(`/proc/${pid}/cmdline`).split('\0').filter(Boolean); } catch { return false; }
  return argv.slice(0, 2).some(a => basename(a) === 'claude' || a.includes('@anthropic-ai/claude-code'));
}

/**
 * Where the agent that runs this hook runs (spec 2026-12-01 rattacher §2.2): the first ancestor that is the agent's binary,
 * climbed while its parent is the same agent (Codex's `codex-code-mode` under `codex`), so the process the terminal runs;
 * its tmux pane from the environment the hook inherited. Undefined when no ancestor is the agent: the hook says nothing.
 */
export function agentWhere(tool: Tool, env: NodeJS.ProcessEnv = process.env, start: number = process.ppid, read: ProcRead = realRead, platform: NodeJS.Platform = process.platform): AgentWhere | undefined {
  // No /proc on native Windows, and no tmux pane to adopt: « Rattacher » is not offered there.
  if (platform === 'win32') return undefined;
  if (tool !== 'claude' && tool !== 'codex') return undefined;
  let found: { pid: number; start: number; ppid: number } | undefined;
  for (let pid = start, depth = 0; pid > 1 && depth < ANCESTORS_MAX; depth++) {
    const st = procStat(pid, read);
    if (!st) return undefined;
    if (isAgent(tool, pid, st.comm, read)) { found = { pid, start: st.start, ppid: st.ppid }; break; }
    pid = st.ppid;
  }
  if (!found) return undefined;
  for (let depth = 0; found.ppid > 1 && depth < ANCESTORS_MAX; depth++) {
    const up = procStat(found.ppid, read);
    if (!up || !isAgent(tool, found.ppid, up.comm, read)) break;
    found = { pid: found.ppid, start: up.start, ppid: up.ppid };
  }
  const socket = env.TMUX?.split(',')[0], pane = env.TMUX_PANE;
  const where = AgentWhereSchema.safeParse({ pid: found.pid, pidStart: found.start, ...(socket && pane ? { tmux: { socket, pane } } : {}) });
  if (where.success) return where.data;
  // A malformed $TMUX or $TMUX_PANE: the process alone is still worth saying.
  const bare = AgentWhereSchema.safeParse({ pid: found.pid, pidStart: found.start });
  return bare.success ? bare.data : undefined;
}
