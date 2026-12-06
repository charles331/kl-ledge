// « Rattacher à Ledge » (spec 2026-12-01 rattacher §3–§6): a session Ledge only hears through hooks is brought under Ledge,
// either where it runs (its tmux pane, on any server) or by stopping it at rest and resuming its conversation in Ledge's tmux.
import { adoptPlan, type AdoptFailure, type AdoptPath, type Session } from '@ledge/protocol';
import { paneAddress } from '../tmux.js';
import { stopProcess, type Processes } from './processes.js';
import { free } from './mailbox.js';

/**
 * The four behaviours Guillaume may still decide otherwise (pilot-lead, 2026-12-01): kept here, each one line to change.
 */
export interface AdoptPolicy {
  /** §5.1: how long the wait for rest lasts before it gives up (`cancelled`); null, no limit. */
  waitMs: number | null;
  /** §5.1: an agent waiting for the user (a pending request) counts as at rest, and is stopped there (the request is lost). */
  stopOnPending: boolean;
  /** §6: an agent that ended (or whose process is gone) with a conversation is resumed in Ledge rather than refused. */
  resumeEnded: boolean;
  /** §4.1: a tmux pane that cannot be verified falls back to the resume path rather than failing with `pane_not_found`. */
  paneFallback: boolean;
}
export const ADOPT_POLICY: AdoptPolicy = { waitMs: null, stopOnPending: true, resumeEnded: true, paneFallback: false };

export interface AdoptOptions {
  policy?: Partial<AdoptPolicy>;
  /** How often the wait looks at the session again (§5.1). */
  pollMs?: number;
  /** How long a resumed agent has to show it runs (§5.4). */
  resumeCheckMs?: number;
  /** The stop's graces (§5.3). */
  stop?: { termMs?: number; killMs?: number; pollMs?: number };
}

export interface AdoptDeps {
  store: {
    get(id: string): Session | undefined;
    patch(id: string, patch: Partial<Session>): void;
    upsert(s: Session): void;
    apply(id: string, ev: { name: 'PaneGone'; at: string; source: 'daemon' }): void;
  };
  tmux: { panePid?(name: string): Promise<number | null>; hasSession(name: string): Promise<boolean> };
  processes: Processes;
  /** The conversation to resume a session on (`resumeKey`). */
  resumeKey(s: Session): string | undefined;
  /** Starts the agent again on its conversation in Ledge's tmux, under the same id: null once spawned, the refusal otherwise. */
  respawn(s: Session, key: string, model: string | undefined, effort: string | undefined): Promise<string | null>;
  /** Whether a close, a model change or a typing holds the session now. */
  held(id: string): boolean;
  /** Holds the session as a model change does (nothing typed into it, the stopped agent's late end ignored), or lets it go;
   *  `forget`: the agent was not stopped after all, so its own end must count again. */
  hold(id: string): void;
  release(id: string, opts?: { forget?: boolean }): void;
  /** Every front is told: the session is Ledge's (`session.adopted`), or the adoption did not happen. */
  adopted(id: string, path: AdoptPath): void;
  failed(id: string, code: AdoptFailure, message: string): void;
  now(): string;
  log(line: string): void;
}

export type AdoptAnswer = { accepted: true } | { refused: AdoptFailure; message: string };

const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));

export function createAdopter(deps: AdoptDeps, opts: AdoptOptions = {}) {
  const policy: AdoptPolicy = { ...ADOPT_POLICY, ...opts.policy };
  const pollMs = opts.pollMs ?? 1_000;
  const resumeCheckMs = opts.resumeCheckMs ?? 10_000;
  /** The adoptions under way, by session: `cancel` is read by the wait. */
  const running = new Map<string, { cancel: boolean }>();
  const { store, processes, log } = deps;

  const refuse = (refused: AdoptFailure, message: string): AdoptAnswer => ({ refused, message });
  const alive = (s: Session) => !!s.where && processes.alive(s.where.pid, s.where.pidStart);
  /** At rest: it may be stopped now (§5.1). */
  const isFree: (s: Session) => boolean = free;
  const atRest = (s: Session) => isFree(s) || (policy.stopOnPending && !!s.pending);
  const step = (id: string, st: NonNullable<Session['adopting']>['step'], path: AdoptPath) =>
    store.patch(id, { adopting: { step: st, path, since: deps.now() } });
  const clear = (id: string) => { if (store.get(id)?.adopting) store.patch(id, { adopting: undefined }); };
  const fail = (id: string, code: AdoptFailure, message: string) => {
    clear(id); running.delete(id);
    log(`adopt ${id}: ${code} (${message})`);
    deps.failed(id, code, message);
  };

  /** Asks for an adoption: refused at once, or accepted and carried on (its end reaches every front). */
  async function adopt(id: string): Promise<AdoptAnswer> {
    const s = store.get(id);
    if (!s) return refuse('unsupported', 'unknown session');
    const plan = adoptPlan(s);
    if (plan === 'unsupported') return refuse('unsupported', `${s.name} cannot be attached to Ledge`);
    if (running.has(id) || s.adopting || deps.held(id)) return refuse('busy', `${s.name} is already being changed`);
    const ended = s.state === 'exited' || (!!s.where && !alive(s));
    if (ended) {
      const key = deps.resumeKey(s);
      if (!policy.resumeEnded || !key) return refuse('process_gone', `${s.name} has ended and its conversation cannot be resumed`);
      running.set(id, { cancel: false });
      void resume(id, key, false);
      return { accepted: true };
    }
    if (!s.where) return refuse('not_located', `${s.name}'s hooks never said where it runs`);
    if (s.where.tmux) {
      running.set(id, { cancel: false });
      step(id, 'attaching', 'pane');
      const address = paneAddress(s.where.tmux.socket, s.where.tmux.pane);
      const panePid = await deps.tmux.panePid?.(address).catch(() => null) ?? null;
      const cur = store.get(id);
      if (!cur) { running.delete(id); return { accepted: true }; }
      if (panePid !== null && cur.where && processes.isAncestor(panePid, cur.where.pid) && alive(cur)) {
        const { adopting: _a, ...rest } = cur;
        store.upsert({ ...rest, source: 'launcher', tmuxSession: address });
        running.delete(id);
        log(`adopt ${id}: driven in its pane ${address}`);
        deps.adopted(id, 'pane');
        return { accepted: true };
      }
      if (!policy.paneFallback) { fail(id, 'pane_not_found', `the pane ${address} does not hold ${s.name} any more`); return { accepted: true }; }
      clear(id);
      running.delete(id);
    }
    const key = deps.resumeKey(s);
    if (!key) return refuse('no_conversation', `${s.name} has no conversation to resume`);
    running.set(id, { cancel: false });
    void waitThenStop(id, key);
    return { accepted: true };
  }

  /** Withdraws an adoption still waiting for rest; once stopping, it goes on. */
  function cancel(id: string): AdoptAnswer {
    const r = running.get(id);
    if (!r || store.get(id)?.adopting?.step !== 'waiting') return refuse('busy', 'nothing to cancel: the adoption is not waiting');
    r.cancel = true;
    return { accepted: true };
  }

  /** §5.1–§5.3: waits for rest, holds the session, stops the agent, then resumes it. */
  async function waitThenStop(id: string, key: string): Promise<void> {
    const started = Date.now();
    step(id, 'waiting', 'resume');
    for (;;) {
      const s = store.get(id), r = running.get(id);
      if (!s || !r) { running.delete(id); return; }
      if (r.cancel) return fail(id, 'cancelled', 'cancelled while waiting');
      if (!alive(s)) {
        if (!policy.resumeEnded) return fail(id, 'process_gone', `${s.name} ended while waiting`);
        return resume(id, key, false);
      }
      if (atRest(s) && !deps.held(id)) {
        deps.hold(id);
        // Checked again with nothing awaited before the signal: a prompt typed in the old terminal meanwhile wins.
        const now2 = store.get(id)!;
        if (atRest(now2)) {
          step(id, 'stopping', 'resume');
          const stopped = await stopProcess(now2.where!, processes, opts.stop);
          if (stopped === 'alive') { deps.release(id, { forget: true }); return fail(id, 'stop_failed', `${s.name} outlived SIGTERM and SIGKILL`); }
          return resume(id, key, true);
        }
        deps.release(id, { forget: true });
      }
      if (policy.waitMs !== null && Date.now() - started >= policy.waitMs) return fail(id, 'cancelled', `${s.name} did not rest within ${policy.waitMs} ms`);
      await sleep(pollMs);
    }
  }

  /** §5.4: the conversation started again in Ledge's tmux, under the same session; then checked to run. */
  async function resume(id: string, key: string, holding: boolean): Promise<void> {
    try {
      if (!holding) { deps.hold(id); holding = true; }
      step(id, 'resuming', 'resume');
      const cur = store.get(id);
      if (!cur) { running.delete(id); return; }
      const { where: _w, ...rest } = cur;
      const at = Date.parse(deps.now());
      const refused = await deps.respawn(rest as Session, key, cur.model, cur.effort);
      if (refused) return endedForResume(id, key, refused);
      // `respawn` wrote the new record: the step stays shown until the agent proves it runs.
      step(id, 'resuming', 'resume');
      deps.release(id); holding = false;
      // Proof it runs (§5.4): a hook of the new agent, else, once the check's time is up, its tmux session still there (Ledge's
      // own session runs the agent as its command: it ends with it). No proof is a failed resume, never a success.
      const hooked = (x: Session) => !!x.lastHookAt && Date.parse(x.lastHookAt) >= at;
      // The agent the respawn started, by its terminal and its start: Ledge reuses `ledge-<id>` for every resume of a session,
      // so another resume since (or a close, a model change) is another generation, not ours to judge.
      const spawned = store.get(id);
      const pane = spawned?.tmuxSession, born = spawned?.startedAt;
      const ours = (x: Session) => x.tmuxSession === pane && x.startedAt === born;
      for (const end = Date.now() + resumeCheckMs; ;) {
        const s = store.get(id);
        if (!s) { running.delete(id); return; }
        if (!ours(s)) { clear(id); running.delete(id); return; }
        if (s.state === 'exited') return fail(id, 'resume_failed', `${s.name} ended at once after its resume`);
        if (hooked(s)) break;
        if (Date.now() >= end) {
          const live = !!pane && await deps.tmux.hasSession(pane).catch(() => false);
          // Read again after the await, in this order: a session put on another terminal since is not ours to judge; one that
          // ended meanwhile failed, whatever came before; only then a hook that came meanwhile, or the live pane, is the proof.
          const now2 = store.get(id);
          if (!now2) { running.delete(id); return; }
          if (!ours(now2)) { clear(id); running.delete(id); return; }
          if (now2.state === 'exited') return fail(id, 'resume_failed', `${s.name} ended at once after its resume`);
          if (hooked(now2) || live) break;
          store.apply(id, { name: 'PaneGone', at: deps.now(), source: 'daemon' });
          return fail(id, 'resume_failed', `${s.name} gave no sign of running ${resumeCheckMs} ms after its resume`);
        }
        await sleep(Math.min(pollMs, 200));
      }
      clear(id); running.delete(id);
      log(`adopt ${id}: resumed in Ledge on ${key}`);
      deps.adopted(id, 'resume');
    } finally { if (holding) deps.release(id); }
  }

  /** The respawn failed: the agent is stopped, so the session is an ended Ledge session that « Reprendre » brings back. */
  function endedForResume(id: string, key: string, why: string): void {
    const cur = store.get(id);
    if (cur) {
      const { where: _w, adopting: _a, ...rest } = cur;
      store.upsert({ ...rest, source: 'launcher', tmuxSession: null, agentSessionId: key });
      if (store.get(id)?.state !== 'exited') store.apply(id, { name: 'PaneGone', at: deps.now(), source: 'daemon' });
    }
    fail(id, 'resume_failed', why);
  }

  /** At start: an adoption the previous daemon was carrying is over (its wait lived in its memory); the user asks again. */
  function settle(sessions: readonly Session[]): void {
    for (const s of sessions) if (s.adopting) { store.patch(s.id, { adopting: undefined }); log(`adopt ${s.id}: dropped, the daemon restarted`); }
  }

  return { adopt, cancel, settle, policy };
}
export type Adopter = ReturnType<typeof createAdopter>;
