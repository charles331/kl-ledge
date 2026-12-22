import { describe, it, expect } from 'vitest';
import { agentWhere, procStat } from '../src/cli/where.js';

/** A /proc of our own: pid → [comm, ppid, argv]; starttime is 1000 + pid. */
function fakeProc(tree: Record<number, [string, number, string[]]>) {
  return (path: string) => {
    const m = /^\/proc\/(\d+)\/(stat|cmdline)$/.exec(path);
    const p = m && tree[Number(m[1])];
    if (!m || !p) throw new Error(`ENOENT ${path}`);
    const [comm, ppid, argv] = p;
    if (m[2] === 'cmdline') return argv.join('\0') + '\0';
    // Fields after "(comm) ": state, ppid, then 17 more before starttime (field 22).
    return `${m[1]} (${comm}) S ${ppid} ${Array(17).fill('0').join(' ')} ${1000 + Number(m[1])} 0 0`;
  };
}

describe('agentWhere (spec 2026-12-01 rattacher §2.2)', () => {
  const tmux = { TMUX: '/tmp/tmux-1000/default,4242,0', TMUX_PANE: '%12' };

  it('reads a stat whose comm holds spaces and parentheses', () => {
    const read = () => `77 (tmux: server (x)) S 1 ${Array(17).fill('0').join(' ')} 5555 0 0`;
    expect(procStat(77, read)).toEqual({ ppid: 1, start: 5555, comm: 'tmux: server (x)', state: 'S' });
  });

  it('Claude Code through its hook shell: the claude process, and its tmux pane', () => {
    const read = fakeProc({ 900: ['node', 800, ['node', '/x/ledge', 'hook', 'Stop']], 800: ['sh', 700, ['/bin/sh', '-c', 'ledge hook Stop']], 700: ['claude', 600, ['/home/u/.local/bin/claude']], 600: ['fish', 1, ['fish']] });
    expect(agentWhere('claude', tmux, 800, read, 'linux')).toEqual({ pid: 700, pidStart: 1700, tmux: { socket: '/tmp/tmux-1000/default', pane: '%12' } });
  });

  it('Claude Code under node, named by its package', () => {
    const read = fakeProc({ 800: ['sh', 700, ['sh']], 700: ['node', 600, ['node', '/usr/lib/node_modules/@anthropic-ai/claude-code/cli.js']], 600: ['bash', 1, ['bash']] });
    expect(agentWhere('claude', {}, 800, read, 'linux')).toEqual({ pid: 700, pidStart: 1700 });
  });

  it('Codex: the topmost codex, the one its terminal runs, above codex-code-mode', () => {
    const read = fakeProc({ 800: ['sh', 750, ['sh']], 750: ['codex-code-mode', 700, ['codex-code-mode']], 700: ['codex', 600, ['codex']], 600: ['fish', 1, ['fish']] });
    expect(agentWhere('codex', {}, 800, read, 'linux')).toEqual({ pid: 700, pidStart: 1700 });
  });

  it('nothing when no ancestor is the agent, or for a tool it does not follow', () => {
    const read = fakeProc({ 800: ['sh', 700, ['sh']], 700: ['bash', 1, ['bash']] });
    expect(agentWhere('claude', tmux, 800, read, 'linux')).toBeUndefined();
    expect(agentWhere('cursor', tmux, 800, read, 'linux')).toBeUndefined();
  });

  it('a malformed $TMUX or $TMUX_PANE: the process alone', () => {
    const read = fakeProc({ 700: ['claude', 1, ['claude']] });
    expect(agentWhere('claude', { TMUX: 'relative,1,0', TMUX_PANE: '%3' }, 700, read, 'linux')).toEqual({ pid: 700, pidStart: 1700 });
    expect(agentWhere('claude', { TMUX: '/tmp/s,1,0', TMUX_PANE: '3' }, 700, read, 'linux')).toEqual({ pid: 700, pidStart: 1700 });
    expect(agentWhere('claude', { TMUX: '/tmp/s,1,0' }, 700, read, 'linux')).toEqual({ pid: 700, pidStart: 1700 });
  });

  it('this very process tree: no agent above a test runner', () => {
    expect(agentWhere('codex', {}, process.pid)).toBeUndefined();
  });
});

describe('agentWhere on native Windows', () => {
  it('says nothing and reads no /proc: « Rattacher » is not offered there', () => {
    let reads = 0;
    expect(agentWhere('claude', {}, 800, () => { reads++; return ''; }, 'win32')).toBeUndefined();
    expect(reads).toBe(0);
  });
});
