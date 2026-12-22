// « Rattacher à Ledge » on Desktop (docs/mockups/ledge-rattacher.html, spec 2026-12-01 rattacher §3, §8): what this window asked,
// what failed, and the one listener that turns the daemon's answers into toasts and the terminal opened on a resume.
import { useEffect, useSyncExternalStore } from 'react';
import { splitId, useMachines, type DaemonClient } from '@ledge/fleet';
import { adoptPlan, AdoptFailureSchema, type AdoptFailure, type AdoptPlan, type Session } from '@ledge/protocol';
import { onWindows } from '../native/agents';

/** A failure the note keeps showing until the next attempt or the session's next state (docs/mockups/ledge-rattacher-complement.md, 5):
 *  the daemon keeps none, so it lives in this window. `state` is the session's when it came. */
export interface AdoptFailed { code: AdoptFailure; message: string; state: Session['state'] | undefined }

/** The answers that are a toast rather than a note: nothing about the session changed. */
const TOASTED: ReadonlySet<AdoptFailure> = new Set(['busy', 'unsupported', 'cancelled']);

const requested = new Set<string>();
const sending = new Set<string>();
const failures = new Map<string, AdoptFailed>();
/** The asks whose machine lost its link since: only its reconnection settles them (a snapshot is also published for others). */
const lost = new Set<string>();
/** Each machine's link as last seen, to tell a drop from a snapshot published for another machine or a selection. */
const linked = new Map<string, boolean>();
const listeners = new Set<() => void>();
let version = 0;
const changed = () => { version++; for (const fn of listeners) fn(); };
const subscribe = (fn: () => void) => { listeners.add(fn); return () => { listeners.delete(fn); }; };

/** Asks the session's daemon to bring it under Ledge; this window remembers it asked, so it alone opens the terminal on a resume. */
export function requestAdopt(client: Pick<DaemonClient, 'send'>, id: string): void {
  failures.delete(id); requested.add(id); sending.add(id); changed();
  client.send({ type: 'session.adopt', id });
}

/** Withdraws an adoption still waiting for the agent to pause; once it is stopping, the daemon goes on. */
export function cancelAdopt(client: DaemonClient, id: string): void {
  client.send({ type: 'session.adopt', id, cancel: true });
}

/** A failure was dealt with (« Reprendre dans Ledge »): the note goes. */
export function dropAdoptFailure(id: string): void {
  if (failures.delete(id)) changed();
}

/** What the note shows of this window's side of an adoption: the click still unanswered, and the last failure while it holds. */
export function useAdoptLocal(session: Pick<Session, 'id' | 'state'>): { sending: boolean; failure: AdoptFailed | null } {
  useSyncExternalStore(subscribe, () => version);
  return { sending: sending.has(session.id), failure: current(failures.get(session.id), session.state) };
}

/** A failed resume holds while the session stays ended (it is an ended Ledge session until resumed); any other failure holds until
 *  the session's state moves on from the one it had when the failure came. */
export function current(f: AdoptFailed | undefined, state: Session['state']): AdoptFailed | null {
  if (!f) return null;
  if (f.code === 'resume_failed') return state === 'exited' ? f : null;
  return f.state === undefined || f.state === state ? f : null;
}

/** The forecast the note shows (`adoptPlan`), or null when this machine's daemon does not take `session.adopt` (an older one) or
 *  the machine is out of reach: then the read-only note stays as it was, with no action. */
export function useAdoptPlan(client: DaemonClient, session: Session): AdoptPlan | null {
  const daemon = useMachines(client).find(m => m.id === (session.machineId ?? 'local'))?.daemon;
  // Native Windows announces `adopt`, but its sessions are not tmux panes to take back: not offered there yet (lot 3).
  if (!daemon?.adopt || onWindows(daemon) || session.offline) return null;
  return adoptPlan(session);
}

/** Whether a plan offers the button: Claude Code or Codex, located, or ended with its conversation to resume (complement, 1). */
export const offersAdopt = (plan: AdoptPlan | null): plan is 'pane' | 'resume' => plan === 'pane' || plan === 'resume';

/** The command « Copier la commande » gives after a failed resume: the agent's own resume on its conversation. */
export function resumeCommand(s: Pick<Session, 'tool' | 'agentSessionId'>): string | null {
  if (!s.agentSessionId) return null;
  return s.tool === 'codex' ? `codex resume ${s.agentSessionId}` : s.tool === 'claude' ? `claude --resume ${s.agentSessionId}` : null;
}

export interface AdoptEventDeps {
  session(id: string): Session | undefined;
  /** Toasts: `ok` with the mockup's check, `info` with its link glyph. */
  notify(text: string, mark: 'ok' | 'info'): void;
  /** Opens the session's terminal in a new tab (a resume this window asked for). */
  openTerminal(s: Session): void;
  /** Whether a machine's link is up now (the fleet's `ready`); absent, every machine is. */
  ready?(machine: string): boolean;
  texts: {
    donePane(n: string): string; doneResume(n: string): string; cancelled(n: string): string; busy(n: string): string; unsupported: string;
  };
}

/** Reads one daemon answer about an adoption; exported for the tests, used by `useAdoptEvents`. */
export function onAdoptMessage(m: Parameters<Parameters<DaemonClient['onMessage']>[0]>[0], deps: AdoptEventDeps): void {
  // The fleet publishes a snapshot for any machine's (re)connection, a selection or a request: it settles only the asks whose
  // own machine dropped and is back (review-qa, 2026-12-01); a failure whose session moved on goes at any snapshot.
  if (m.type === 'snapshot') { reconcile(m.sessions, deps.ready ?? (() => true)); return; }
  // A failure is forgotten once its session moves on: back in the state it had, the note must not come back.
  if (m.type === 'session.updated') {
    const f = failures.get(m.session.id);
    if (f && !current(f, m.session.state)) { failures.delete(m.session.id); changed(); }
    return;
  }
  if (m.type === 'session.adopted') {
    const mine = requested.delete(m.id);
    sending.delete(m.id); failures.delete(m.id); changed();
    if (!mine) return;
    const s = deps.session(m.id); const name = s?.name ?? m.id;
    if (m.path === 'resume') { deps.notify(deps.texts.doneResume(name), 'ok'); if (s) deps.openTerminal(s); }
    else deps.notify(deps.texts.donePane(name), 'ok');
    return;
  }
  if (m.type !== 'error' || m.request !== 'session.adopt' || !m.id) return;
  const code = AdoptFailureSchema.safeParse(m.code);
  const mine = requested.has(m.id);
  sending.delete(m.id); requested.delete(m.id);
  if (!code.success) { changed(); return; }
  const name = deps.session(m.id)?.name ?? m.id;
  if (TOASTED.has(code.data)) {
    changed();
    if (!mine) return;
    deps.notify(code.data === 'cancelled' ? deps.texts.cancelled(name) : code.data === 'busy' ? deps.texts.busy(name) : deps.texts.unsupported, 'info');
    return;
  }
  failures.set(m.id, { code: code.data, message: m.message, state: deps.session(m.id)?.state }); changed();
}

/** Each machine's link: an ask on a machine that drops is marked, so that machine's reconnection settles it. */
export function onLinks(machines: ReadonlyArray<{ id: string; ready: boolean }>): void {
  for (const m of machines) {
    const was = linked.get(m.id);
    linked.set(m.id, m.ready);
    if (was && !m.ready) for (const id of new Set([...sending, ...requested])) if (splitId(id)?.machine === m.id) lost.add(id);
  }
}

/**
 * A snapshot's sessions against what this window holds. A failure whose session moved on (or is gone) goes. An ask whose
 * machine dropped and is back is settled by what the daemon shows: its answer may have been lost with the link, so a click
 * still waiting is no longer waited for, and the claim to its end holds only while the daemon shows it under way. Nothing is
 * said: the note shows what the daemon shows.
 */
function reconcile(sessions: readonly Session[], ready: (machine: string) => boolean): void {
  const byId = new Map(sessions.map(s => [s.id, s]));
  let touched = false;
  for (const [id, f] of failures) { const s = byId.get(id); if (!s || !current(f, s.state)) { failures.delete(id); touched = true; } }
  for (const id of [...lost]) {
    const machine = splitId(id)?.machine;
    if (!machine || !ready(machine)) continue;
    lost.delete(id);
    touched = sending.delete(id) || touched;
    if (!byId.get(id)?.adopting) touched = requested.delete(id) || touched;
  }
  if (touched) changed();
}

/** Once, for the window: every daemon's adoption answers, whichever view is open. */
export function useAdoptEvents(client: DaemonClient, deps: AdoptEventDeps): void {
  useEffect(() => client.onMessage(m => onAdoptMessage(m, deps)), [client, deps]);
  useEffect(() => {
    const fleet = client.fleet;
    if (!fleet) return;
    const look = () => onLinks(fleet.machines());
    look();
    return fleet.subscribe(look);
  }, [client]);
}

/** Tests: starts from nothing. */
export function resetAdoptForTests(): void {
  requested.clear(); sending.clear(); failures.clear(); lost.clear(); linked.clear(); changed();
}
