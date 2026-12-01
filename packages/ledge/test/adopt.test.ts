import { describe, it, expect } from 'vitest';
import type { AdoptFailure, AdoptPath, Session } from '@ledge/protocol';
import { createAdopter, type AdoptDeps, type AdoptOptions } from '../src/daemon/adopt.js';
import type { Processes } from '../src/daemon/processes.js';

const T0 = '2026-12-01T07:00:00.000Z';
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));
const until = async (ok: () => boolean, ms = 2000) => { for (const end = Date.now() + ms; !ok(); await sleep(5)) if (Date.now() > end) throw new Error('timed out'); };

const rex = (extra: Partial<Session> = {}): Session => ({
  id: 'cd2d413f', name: 'Rex', tool: 'claude', cwd: '/w/review', project: 'review', title: 'untracked session', tmuxSession: null,
  state: 'idle', helpers: [], startedAt: T0, lastActivityAt: T0, source: 'hook_only', agentSessionId: 'cd2d413f',
  where: { pid: 700, pidStart: 1700 }, ...extra
});

/** The daemon around the adopter: a store, a process table, a tmux that knows one pane, a respawn that records. */
function rig(s: Session, o: { opts?: AdoptOptions; panePid?: number | null; respawn?: (s: Session) => string | null; ignores?: 'term' | 'all'; resumedExits?: boolean; silent?: boolean; paneLives?: boolean; hasSession?: () => Promise<boolean> } = {}) {
  const sessions = new Map([[s.id, s]]);
  const procs = new Map<number, { start: number; parent: number }>([[700, { start: 1700, parent: 600 }], [600, { start: 1600, parent: 1 }]]);
  const signals: string[] = []; const spawned: Array<{ key: string; model?: string }> = [];
  const adopted: Array<[string, AdoptPath]> = []; const failed: Array<[string, AdoptFailure]> = [];
  const holds = new Set<string>(); const steps: string[] = []; const forgot: string[] = [];
  const processes: Processes = {
    alive: (pid, start) => procs.get(pid)?.start === start,
    isAncestor: (a, pid) => { for (let p: number | undefined = pid; p && p > 1; p = procs.get(p)?.parent) if (p === a) return true; return false; },
    signal: (pid, sig) => { signals.push(sig); if (o.ignores === 'all' || (o.ignores === 'term' && sig === 'SIGTERM')) return true; procs.delete(pid); return true; }
  };
  const store: AdoptDeps['store'] = {
    get: id => sessions.get(id),
    patch: (id, p) => { const c = sessions.get(id); if (!c) return; const n = { ...c, ...p }; if (p.adopting?.step && steps.at(-1) !== p.adopting.step) steps.push(p.adopting.step); sessions.set(id, n); },
    upsert: x => { sessions.set(x.id, x); },
    apply: (id, ev) => { const c = sessions.get(id); if (c && ev.name === 'PaneGone') sessions.set(id, { ...c, state: 'exited', exitedAt: T0 }); }
  };
  const deps: AdoptDeps = {
    store, processes,
    tmux: { panePid: async () => (o.panePid === undefined ? 600 : o.panePid), hasSession: o.hasSession ?? (async () => o.paneLives ?? true) },
    resumeKey: x => x.agentSessionId,
    respawn: async (x, key, model) => {
      spawned.push({ key, ...(model ? { model } : {}) });
      const refused = o.respawn?.(x) ?? null;
      if (refused) return refused;
      const { adopting: _a, ...rest } = x;
      sessions.set(x.id, { ...rest, source: 'launcher', tmuxSession: `ledge-${x.id}`, state: o.resumedExits ? 'exited' : 'starting', agentSessionId: key });
      if (!o.resumedExits && !o.silent) setTimeout(() => { const c = sessions.get(x.id)!; sessions.set(x.id, { ...c, state: 'idle', lastHookAt: new Date(Date.now() + 1000).toISOString() }); }, 20);
      return null;
    },
    held: id => holds.has(id), hold: id => { holds.add(id); }, release: (id, f) => { holds.delete(id); if (f?.forget) forgot.push(id); },
    adopted: (id, p) => adopted.push([id, p]), failed: (id, c) => failed.push([id, c]),
    now: () => new Date().toISOString(), log: () => {}
  };
  const adopter = createAdopter(deps, { pollMs: 10, resumeCheckMs: 300, stop: { termMs: 40, killMs: 40, pollMs: 5 }, ...o.opts });
  const set = (p: Partial<Session>) => sessions.set(s.id, { ...sessions.get(s.id)!, ...p });
  return { adopter, sessions, procs, signals, spawned, adopted, failed, holds, steps, forgot, set, get: () => sessions.get(s.id)! };
}

describe('« Rattacher à Ledge »: the pane path (spec 2026-12-01 rattacher §4)', () => {
  const inPane = rex({ where: { pid: 700, pidStart: 1700, tmux: { socket: '/tmp/tmux-1000/default', pane: '%12' } } });

  it('a pane that holds the agent: driven where it runs, nothing stopped', async () => {
    const r = rig(inPane);
    expect(await r.adopter.adopt(inPane.id)).toEqual({ accepted: true });
    expect(r.get()).toMatchObject({ source: 'launcher', tmuxSession: '%12:/tmp/tmux-1000/default', where: inPane.where });
    expect(r.get().adopting).toBeUndefined();
    expect(r.adopted).toEqual([[inPane.id, 'pane']]);
    expect(r.signals).toEqual([]); expect(r.spawned).toEqual([]);
  });

  it('a pane gone, or one that no longer holds the agent: pane_not_found, the session read-only as it was', async () => {
    for (const panePid of [null, 4242]) {
      const r = rig(inPane, { panePid });
      expect(await r.adopter.adopt(inPane.id)).toEqual({ accepted: true });
      expect(r.failed).toEqual([[inPane.id, 'pane_not_found']]);
      expect(r.get()).toMatchObject({ source: 'hook_only', tmuxSession: null });
      expect(r.get().adopting).toBeUndefined();
      expect(r.signals).toEqual([]);
    }
  });

  it('with the pane fallback policy, an unverified pane is stopped and resumed instead', async () => {
    const r = rig(inPane, { panePid: null, opts: { policy: { paneFallback: true } } });
    await r.adopter.adopt(inPane.id);
    await until(() => r.adopted.length > 0);
    expect(r.adopted).toEqual([[inPane.id, 'resume']]);
  });
});

describe('« Rattacher à Ledge »: the resume path (spec §5)', () => {
  it('at rest: stopping, resuming, then Ledge\'s own on the same conversation and id', async () => {
    const r = rig(rex({ model: 'claude-opus-5-5' }));
    expect(await r.adopter.adopt('cd2d413f')).toEqual({ accepted: true });
    await until(() => r.adopted.length > 0);
    expect(r.steps).toEqual(['waiting', 'stopping', 'resuming']);
    expect(r.signals).toEqual(['SIGTERM']);
    expect(r.spawned).toEqual([{ key: 'cd2d413f', model: 'claude-opus-5-5' }]);
    expect(r.get()).toMatchObject({ id: 'cd2d413f', source: 'launcher', tmuxSession: 'ledge-cd2d413f' });
    expect(r.get().where).toBeUndefined(); expect(r.get().adopting).toBeUndefined();
    expect(r.adopted).toEqual([['cd2d413f', 'resume']]);
    expect(r.holds.size).toBe(0);
  });

  it('working: waits, and stops only once a Stop hook puts it at rest', async () => {
    const r = rig(rex({ state: 'working' }));
    await r.adopter.adopt('cd2d413f');
    await sleep(60);
    expect(r.get().adopting?.step).toBe('waiting'); expect(r.signals).toEqual([]);
    r.set({ state: 'idle' });
    await until(() => r.adopted.length > 0);
    expect(r.signals).toEqual(['SIGTERM']);
  });

  it('waiting for the user counts as rest (the request is lost); not when the policy says otherwise', async () => {
    const pending = { kind: 'permission', text: 'npm test', tool: 'Bash', source: 'hook' } as const;
    const r = rig(rex({ state: 'waiting_permission', pending }));
    await r.adopter.adopt('cd2d413f');
    await until(() => r.adopted.length > 0);
    const strict = rig(rex({ state: 'waiting_permission', pending }), { opts: { policy: { stopOnPending: false } } });
    await strict.adopter.adopt('cd2d413f');
    await sleep(60);
    expect(strict.signals).toEqual([]); expect(strict.get().adopting?.step).toBe('waiting');
    strict.adopter.cancel('cd2d413f'); await until(() => strict.failed.length > 0);
  });

  it('cancelled while waiting: nothing signalled, the session as it was', async () => {
    const r = rig(rex({ state: 'working' }));
    await r.adopter.adopt('cd2d413f');
    await sleep(30);
    expect(r.adopter.cancel('cd2d413f')).toEqual({ accepted: true });
    await until(() => r.failed.length > 0);
    expect(r.failed).toEqual([['cd2d413f', 'cancelled']]);
    expect(r.signals).toEqual([]); expect(r.get()).toMatchObject({ source: 'hook_only' }); expect(r.get().adopting).toBeUndefined();
    // Nothing left to cancel.
    expect(r.adopter.cancel('cd2d413f')).toMatchObject({ refused: 'busy' });
  });

  it('a wait limit, when the policy sets one, ends it as cancelled', async () => {
    const r = rig(rex({ state: 'working' }), { opts: { policy: { waitMs: 40 } } });
    await r.adopter.adopt('cd2d413f');
    await until(() => r.failed.length > 0);
    expect(r.failed).toEqual([['cd2d413f', 'cancelled']]);
  });

  it('the agent ends while waited for: resumed at once, nothing to stop', async () => {
    const r = rig(rex({ state: 'working' }));
    await r.adopter.adopt('cd2d413f');
    await sleep(30);
    r.procs.delete(700);
    await until(() => r.adopted.length > 0);
    expect(r.signals).toEqual([]); expect(r.spawned).toHaveLength(1);
  });

  it('SIGTERM ignored: SIGKILL; both ignored: stop_failed, read-only again and let go', async () => {
    const r = rig(rex(), { ignores: 'term' });
    await r.adopter.adopt('cd2d413f');
    await until(() => r.adopted.length > 0);
    expect(r.signals).toEqual(['SIGTERM', 'SIGKILL']);
    const s = rig(rex(), { ignores: 'all' });
    await s.adopter.adopt('cd2d413f');
    await until(() => s.failed.length > 0);
    expect(s.failed).toEqual([['cd2d413f', 'stop_failed']]);
    expect(s.get()).toMatchObject({ source: 'hook_only' }); expect(s.get().adopting).toBeUndefined();
    expect(s.holds.size).toBe(0); expect(s.spawned).toEqual([]);
    // Not stopped after all: its own end counts again (review-qa, P2).
    expect(s.forgot).toEqual(['cd2d413f']);
  });

  it('the restart refused: resume_failed, an ended Ledge session « Reprendre » brings back', async () => {
    const r = rig(rex(), { respawn: () => 'tmux new-session failed' });
    await r.adopter.adopt('cd2d413f');
    await until(() => r.failed.length > 0);
    expect(r.failed).toEqual([['cd2d413f', 'resume_failed']]);
    expect(r.get()).toMatchObject({ source: 'launcher', state: 'exited', agentSessionId: 'cd2d413f' });
    expect(r.get().where).toBeUndefined(); expect(r.holds.size).toBe(0);
  });

  it('an ended session whose restart is refused is let go (review-qa, P1)', async () => {
    const r = rig(rex({ state: 'exited' }), { respawn: () => 'tmux unavailable' });
    await r.adopter.adopt('cd2d413f');
    await until(() => r.failed.length > 0);
    expect(r.failed).toEqual([['cd2d413f', 'resume_failed']]);
    expect(r.holds.size).toBe(0);
  });

  it('no sign of the resumed agent within the check: resume_failed and ended, never adopted (review-qa, P1)', async () => {
    const r = rig(rex(), { silent: true, paneLives: false });
    await r.adopter.adopt('cd2d413f');
    await until(() => r.failed.length > 0);
    expect(r.failed).toEqual([['cd2d413f', 'resume_failed']]); expect(r.adopted).toEqual([]);
    expect(r.get()).toMatchObject({ source: 'launcher', state: 'exited' });
    // Its tmux session still there at the end of the check: it runs.
    const ok = rig(rex(), { silent: true, paneLives: true });
    await ok.adopter.adopt('cd2d413f');
    await until(() => ok.adopted.length > 0);
    expect(ok.failed).toEqual([]);
  });

  it('a hook that comes while the pane is asked is the proof: adopted, never ended (review-qa, P2)', async () => {
    let answer: (v: boolean) => void = () => {};
    const asked = new Promise<boolean>(r => { answer = r; });
    let waiting = false;
    const r = rig(rex({ state: 'exited' }), { silent: true, opts: { resumeCheckMs: 20 }, hasSession: () => { waiting = true; return asked; } });
    await r.adopter.adopt('cd2d413f');
    await until(() => waiting);
    r.set({ state: 'idle', lastHookAt: new Date(Date.now() + 1000).toISOString() });
    answer(false);
    await until(() => r.adopted.length > 0 || r.failed.length > 0);
    expect(r.adopted).toEqual([['cd2d413f', 'resume']]); expect(r.failed).toEqual([]);
    expect(r.get().state).toBe('idle');
  });

  it('while the pane is asked: a hook then an end is a failure; a session put on another terminal is never announced (review-qa, P2)', async () => {
    const held = () => { let answer: (v: boolean) => void = () => {}; const p = new Promise<boolean>(r => { answer = r; }); return { p, answer: (v: boolean) => answer(v) }; };
    // A hook of the new agent, then its end, while tmux is asked.
    const a = held(); let askedA = false;
    const r = rig(rex({ state: 'exited' }), { silent: true, opts: { resumeCheckMs: 20 }, hasSession: () => { askedA = true; return a.p; } });
    await r.adopter.adopt('cd2d413f');
    await until(() => askedA);
    r.set({ state: 'idle', lastHookAt: new Date(Date.now() + 1000).toISOString() });
    r.set({ state: 'exited', exitedAt: T0 });
    a.answer(false);
    await until(() => r.adopted.length > 0 || r.failed.length > 0);
    expect(r.failed).toEqual([['cd2d413f', 'resume_failed']]); expect(r.adopted).toEqual([]);
    // The session moved to another terminal while its old one was asked: neither adopted nor failed, left as it is.
    const b = held(); let askedB = false;
    const q = rig(rex({ state: 'exited' }), { silent: true, opts: { resumeCheckMs: 20 }, hasSession: () => { askedB = true; return b.p; } });
    await q.adopter.adopt('cd2d413f');
    await until(() => askedB);
    q.set({ tmuxSession: 'ledge-other', state: 'idle' });
    b.answer(true);
    await sleep(50);
    expect(q.adopted).toEqual([]); expect(q.failed).toEqual([]);
    expect(q.get()).toMatchObject({ tmuxSession: 'ledge-other', state: 'idle' }); expect(q.get().adopting).toBeUndefined();
  });

  it('another resume under the same tmux name while the pane is asked is never ended by this check (review-qa, P2)', async () => {
    let answer: (v: boolean) => void = () => {}; const p = new Promise<boolean>(r => { answer = r; }); let asked = false;
    const r = rig(rex({ state: 'exited' }), { silent: true, opts: { resumeCheckMs: 20 }, hasSession: () => { asked = true; return p; } });
    await r.adopter.adopt('cd2d413f');
    await until(() => asked);
    // The first agent ended, and a « Reprendre » started a new one under the same name, as spawnSession does.
    r.set({ state: 'starting', startedAt: '2026-12-01T09:00:00.000Z', tmuxSession: 'ledge-cd2d413f' });
    answer(false);
    await sleep(50);
    expect(r.get()).toMatchObject({ state: 'starting', tmuxSession: 'ledge-cd2d413f' });
    expect(r.adopted).toEqual([]); expect(r.failed).toEqual([]); expect(r.get().adopting).toBeUndefined();
  });

  it('the resumed agent ends at once: resume_failed', async () => {
    const r = rig(rex(), { resumedExits: true });
    await r.adopter.adopt('cd2d413f');
    await until(() => r.failed.length > 0);
    expect(r.failed).toEqual([['cd2d413f', 'resume_failed']]);
  });
});

describe('« Rattacher à Ledge »: ended sessions and refusals (spec §3.2, §6)', () => {
  it('an exited session, or one whose process is gone, is resumed straight away', async () => {
    for (const s of [rex({ state: 'exited' }), rex({ where: { pid: 700, pidStart: 1 } })]) {
      const r = rig(s);
      expect(await r.adopter.adopt(s.id)).toEqual({ accepted: true });
      await until(() => r.adopted.length > 0);
      expect(r.steps).toEqual(['resuming']); expect(r.signals).toEqual([]);
    }
  });

  it('ended without a conversation: process_gone; with the policy off, refused too', async () => {
    expect(await rig(rex({ state: 'exited', agentSessionId: undefined })).adopter.adopt('cd2d413f')).toMatchObject({ refused: 'process_gone' });
    expect(await rig(rex({ state: 'exited' }), { opts: { policy: { resumeEnded: false } } }).adopter.adopt('cd2d413f')).toMatchObject({ refused: 'process_gone' });
  });

  it('refused at once: unsupported, not_located, no_conversation, busy', async () => {
    expect(await rig(rex({ source: 'launcher' })).adopter.adopt('cd2d413f')).toMatchObject({ refused: 'unsupported' });
    expect(await rig(rex({ tool: 'cursor' })).adopter.adopt('cd2d413f')).toMatchObject({ refused: 'unsupported' });
    expect(await rig(rex({ rig: { seat: 'dev-back@ledge-dev', name: 'ledge-dev' } })).adopter.adopt('cd2d413f')).toMatchObject({ refused: 'unsupported' });
    expect(await rig(rex({ where: undefined })).adopter.adopt('cd2d413f')).toMatchObject({ refused: 'not_located' });
    expect(await rig(rex({ agentSessionId: undefined })).adopter.adopt('cd2d413f')).toMatchObject({ refused: 'no_conversation' });
    const r = rig(rex({ state: 'working' }));
    await r.adopter.adopt('cd2d413f');
    expect(await r.adopter.adopt('cd2d413f')).toMatchObject({ refused: 'busy' });
    r.adopter.cancel('cd2d413f'); await until(() => r.failed.length > 0);
    const held = rig(rex()); held.holds.add('cd2d413f');
    expect(await held.adopter.adopt('cd2d413f')).toMatchObject({ refused: 'busy' });
  });

  it('at start, an adoption a previous daemon left is dropped', () => {
    const r = rig(rex({ adopting: { step: 'waiting', path: 'resume', since: T0 } }));
    r.adopter.settle([...r.sessions.values()]);
    expect(r.get().adopting).toBeUndefined();
  });
});
