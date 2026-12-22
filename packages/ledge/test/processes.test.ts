import { describe, it, expect, afterEach } from 'vitest';
import { spawn, type ChildProcess } from 'node:child_process';
import { procStat } from '../src/cli/where.js';
import { realProcesses, stopProcess } from '../src/daemon/processes.js';
import { linuxOnly } from './platform.js';

const children: ChildProcess[] = [];
afterEach(() => { for (const c of children.splice(0)) c.kill('SIGKILL'); });

/** A shell that ignores SIGTERM or not, ready once it has set its trap. */
async function child(ignoreTerm: boolean): Promise<{ pid: number; pidStart: number }> {
  const c = spawn('bash', ['-c', `${ignoreTerm ? "trap '' TERM; " : ''}echo ready; while :; do sleep 0.05; done`], { stdio: ['ignore', 'pipe', 'ignore'] });
  children.push(c);
  await new Promise<void>(r => c.stdout!.once('data', () => r()));
  return { pid: c.pid!, pidStart: procStat(c.pid!)!.start };
}

describe('the agent processes (spec 2026-12-01 rattacher §5.3)', () => {
  const procs = realProcesses();

  linuxOnly('linux-flow')('a live process is alive only under its own start; a parent is its ancestor', async () => {
    const w = await child(false);
    expect(procs.alive(w.pid, w.pidStart)).toBe(true);
    expect(procs.alive(w.pid, w.pidStart + 1)).toBe(false);
    expect(procs.isAncestor(process.pid, w.pid)).toBe(true);
    expect(procs.isAncestor(w.pid, process.pid)).toBe(false);
  });

  linuxOnly('posix-signals')('SIGTERM stops a polite agent', async () => {
    const w = await child(false);
    expect(await stopProcess(w, procs, { termMs: 2000, killMs: 500, pollMs: 20 })).toBe('stopped');
    expect(procs.alive(w.pid, w.pidStart)).toBe(false);
  });

  linuxOnly('posix-signals')('one that ignores SIGTERM is killed after the grace', async () => {
    const w = await child(true);
    const t0 = Date.now();
    expect(await stopProcess(w, procs, { termMs: 300, killMs: 2000, pollMs: 20 })).toBe('stopped');
    expect(Date.now() - t0).toBeGreaterThanOrEqual(300);
  });

  linuxOnly('linux-flow')('a pid now held by another process (another start) is never signalled', async () => {
    const w = await child(false);
    const sent: string[] = [];
    const watched = { ...procs, signal: (pid: number, sig: NodeJS.Signals) => { sent.push(sig); return procs.signal(pid, sig); } };
    expect(await stopProcess({ pid: w.pid, pidStart: w.pidStart + 7 }, watched)).toBe('gone');
    expect(sent).toEqual([]);
    expect(procs.alive(w.pid, w.pidStart)).toBe(true);
  });

  it('one that outlives SIGTERM and SIGKILL is reported alive', async () => {
    const sent: string[] = [];
    const stubborn = { alive: () => true, isAncestor: () => false, signal: (_p: number, sig: NodeJS.Signals) => { sent.push(sig); return true; } };
    expect(await stopProcess({ pid: 4242, pidStart: 1 }, stubborn, { termMs: 30, killMs: 30, pollMs: 10 })).toBe('alive');
    expect(sent).toEqual(['SIGTERM', 'SIGKILL']);
  });
});
