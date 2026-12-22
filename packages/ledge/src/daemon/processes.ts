// The agent processes of « Rattacher à Ledge » (spec 2026-12-01 rattacher §4–§5): whether one still runs, whether a pane holds
// it, and how it is stopped. Every read goes through /proc and checks the process's start, so a pid the system gave to
// another process since is never taken for the agent, nor signalled. On native Windows no hook reports where its agent
// runs (agentWhere), so no session has a `where` and these reads are never asked.
import type { AgentWhere } from '@ledge/protocol';
import { procStat, type ProcRead } from '../cli/where.js';
import { readFileSync } from 'node:fs';

export interface Processes {
  /** The process runs (not a zombie), and is the one that started at `start`. */
  alive(pid: number, start: number): boolean;
  /** `ancestor` is `pid` or one of its parents, at most 8 levels up. */
  isAncestor(ancestor: number, pid: number): boolean;
  /** Sends a signal; false when the process is not there. */
  signal(pid: number, sig: NodeJS.Signals): boolean;
}

export function realProcesses(read: ProcRead = p => readFileSync(p, 'utf8')): Processes {
  return {
    alive(pid, start) {
      const st = procStat(pid, read);
      // A zombie has ended: only its parent has not read its exit yet.
      return st !== null && st.start === start && st.state !== 'Z';
    },
    isAncestor(ancestor, pid) {
      for (let p = pid, depth = 0; p > 1 && depth <= 8; depth++) {
        if (p === ancestor) return true;
        const st = procStat(p, read);
        if (!st) return false;
        p = st.ppid;
      }
      return false;
    },
    signal(pid, sig) {
      try { process.kill(pid, sig); return true; } catch { return false; }
    }
  };
}

export const sameWhere = (a: AgentWhere | undefined, b: AgentWhere | undefined): boolean =>
  a?.pid === b?.pid && a?.pidStart === b?.pidStart && a?.tmux?.socket === b?.tmux?.socket && a?.tmux?.pane === b?.tmux?.pane;

/** How long a stop waits after SIGTERM, then after SIGKILL (spec §5.3). */
export const STOP_TERM_MS = 5_000;
export const STOP_KILL_MS = 2_000;
const STOP_POLL_MS = 100;

/**
 * Stops the agent as a closing terminal would, politely first (spec §5.3): SIGTERM, then SIGKILL after `termMs`. `gone` when it
 * had already ended (nothing was sent), `stopped` once it ended, `alive` when it outlived both.
 */
export async function stopProcess(where: Pick<AgentWhere, 'pid' | 'pidStart'>, procs: Processes, opts: { termMs?: number; killMs?: number; pollMs?: number } = {}): Promise<'gone' | 'stopped' | 'alive'> {
  const { pid, pidStart } = where;
  const ended = () => !procs.alive(pid, pidStart);
  if (ended()) return 'gone';
  const until = async (ms: number) => {
    for (const end = Date.now() + ms; ;) {
      if (ended()) return true;
      if (Date.now() >= end) return false;
      await new Promise(r => setTimeout(r, opts.pollMs ?? STOP_POLL_MS));
    }
  };
  procs.signal(pid, 'SIGTERM');
  if (await until(opts.termMs ?? STOP_TERM_MS)) return 'stopped';
  // Checked again just before: the pid must still be the agent's, never a process that took it meanwhile.
  if (ended()) return 'stopped';
  procs.signal(pid, 'SIGKILL');
  return (await until(opts.killMs ?? STOP_KILL_MS)) ? 'stopped' : 'alive';
}
