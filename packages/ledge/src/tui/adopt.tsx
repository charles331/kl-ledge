// « Rattacher à Ledge » in the TUI (docs/mockups/ledge-rattacher.html s9, complement ledge-rattacher-complement.md §1, §2, §9):
// key a on a read-only session brings it under Ledge, the plain-terminal path asks first on the bottom bar, c withdraws a wait.
import { useEffect, useRef, useSyncExternalStore } from 'react';
import { Box, Text } from 'ink';
import { splitId, type MachineState } from '@ledge/fleet';
import { adoptPlan, AdoptFailureSchema, type AdoptFailure, type AdoptPlan, type Session } from '@ledge/protocol';
import type { Tui } from './context.js';
import type { Messages } from './i18n/lang.js';
import { C } from './theme.js';

/** A failure the card keeps until the next attempt or the session's next state (a failed resume: while it stays ended). */
export interface AdoptFailed { code: AdoptFailure; message: string; state: Session['state'] | undefined }

const failures = new Map<string, AdoptFailed>();
const asked = new Set<string>();
/** The asks whose machine lost its link since: only its reconnection settles them (a snapshot is also published for others). */
const lost = new Set<string>();
/** Each machine's link as last seen, to tell a drop from a snapshot published for another machine. */
const linked = new Map<string, boolean>();
let confirming: string | null = null;
let version = 0;
const listeners = new Set<() => void>();
const changed = () => { version++; for (const fn of listeners) fn(); };
const subscribe = (fn: () => void) => { listeners.add(fn); return () => { listeners.delete(fn); }; };

/** Re-renders on every change of the adoptions this TUI knows. */
export function useAdoptState(): number { return useSyncExternalStore(subscribe, () => version); }

/** The failure still shown for a session, if any. */
export function failureOf(s: Pick<Session, 'id' | 'state'>): AdoptFailed | null {
  const f = failures.get(s.id);
  if (!f) return null;
  if (f.code === 'resume_failed') return s.state === 'exited' ? f : null;
  return f.state === undefined || f.state === s.state ? f : null;
}

/** The forecast of « Rattacher à Ledge », or null when the session's machine does not take it (an older daemon) or is out of reach. */
export function planOf(machines: readonly MachineState[], s: Session): AdoptPlan | null {
  if (s.offline || !machines.find(m => m.id === (s.machineId ?? 'local'))?.daemon?.adopt) return null;
  return adoptPlan(s);
}

/** What key a does on this session: bring it in (asking first on the plain-terminal path), try again, resume after a failed
 *  resume, say it is under way; null: a attaches as it always did. */
export type AKey = { kind: 'adopt'; confirm: 'running' | 'ended' | null } | { kind: 'retry' } | { kind: 'resume' } | { kind: 'busy' } | null;
export function aKey(s: Session, plan: AdoptPlan | null): AKey {
  if (plan === null) return null;
  const f = failureOf(s);
  if (f?.code === 'resume_failed') return { kind: 'resume' };
  if (s.source !== 'hook_only') return null;
  if (s.adopting) return { kind: 'busy' };
  if (f?.code === 'stop_failed' || f?.code === 'pane_not_found') return { kind: 'retry' };
  if (f) return null;
  if (plan === 'pane') return { kind: 'adopt', confirm: null };
  if (plan === 'resume') return { kind: 'adopt', confirm: s.state === 'exited' ? 'ended' : 'running' };
  return null;
}

/** The ↪ line under the card: the step under way in yellow, a failure (or an unknown place) in red; `cancel`: c withdraws it. */
export function adoptLine(s: Session, plan: AdoptPlan | null, t: Messages): { text: string; color: string; cancel?: true } | null {
  if (plan === null) return null;
  const step = s.adopting?.step;
  if (step === 'waiting') return { text: t.adopt.waiting(s.name), color: C.yellow, cancel: true };
  if (step === 'stopping') return { text: t.adopt.stopping, color: C.yellow };
  if (step === 'resuming') return { text: t.adopt.resuming, color: C.yellow };
  const f = failureOf(s);
  if (f) {
    const words = t.adopt.failed;
    const text = f.code === 'resume_failed' ? words.resume_failed(f.message)
      : f.code === 'process_gone' || f.code === 'stop_failed' || f.code === 'pane_not_found' || f.code === 'not_located' || f.code === 'no_conversation' ? words[f.code] : null;
    return text ? { text, color: C.red } : null;
  }
  if (s.source === 'hook_only' && plan === 'not_located') return { text: t.adopt.failed.not_located, color: C.red };
  return null;
}

/** The label key a has on the bottom bar for this session, else the bar's own. */
export function aLabel(k: AKey, t: Messages): string | null {
  return !k ? null : k.kind === 'resume' ? t.adopt.resumeHere : k.kind === 'retry' ? t.adopt.retry : t.adopt.action;
}

/** The session whose plain-terminal adoption waits for ↵ on the bottom bar, if any. */
export function confirmingId(): string | null { return confirming; }

function send(tui: Tui, s: Session): void {
  failures.delete(s.id); asked.add(s.id); confirming = null; changed();
  tui.client.send({ type: 'session.adopt', id: s.id });
}

/**
 * A screen's keys for the adoption of `s`, before its own: ↵ and esc while its confirmation shows, c while it waits, a when it
 * does something here. False: the key is the screen's (a attaches as before).
 */
export function adoptKeys(tui: Tui, s: Session | null | undefined, input: string, key: { return?: boolean; escape?: boolean }): boolean {
  if (confirming !== null) {
    if (!s || s.id !== confirming) { confirming = null; changed(); return false; }
    if (key.return) { send(tui, s); return true; }
    if (key.escape) { confirming = null; changed(); return true; }
    return true;
  }
  if (!s) return false;
  if (input === 'c' && s.adopting?.step === 'waiting') { tui.client.send({ type: 'session.adopt', id: s.id, cancel: true }); asked.add(s.id); return true; }
  if (input !== 'a') return false;
  const k = aKey(s, planOf(tui.machines, s));
  if (!k) return false;
  if (k.kind === 'busy') { tui.toast({ text: tui.t.adopt.busy(s.name), tone: 'info' }); return true; }
  if (k.kind === 'resume') { failures.delete(s.id); changed(); tui.client.send({ type: 'session.resume', id: s.id }); return true; }
  if (k.kind === 'adopt' && k.confirm) { confirming = s.id; changed(); return true; }
  send(tui, s);
  return true;
}

/** The bottom bar while a confirmation shows: its question, then ↵ and esc. */
export function confirmBar(s: Session | null | undefined, t: Messages): { prompt: string; keys: Array<readonly [string, string]> } | null {
  if (!s || confirming !== s.id) return null;
  return { prompt: s.state === 'exited' ? t.adopt.confirmEnded(s.name) : t.adopt.confirm(s.name), keys: [['↵', t.adopt.yes], ['esc', t.adopt.no]] };
}

/** Once, for the TUI: the daemon's answers about adoptions become a failure on the card, or a toast where this TUI asked. */
export function useAdoptEvents(tui: Pick<Tui, 'client' | 'fleet' | 'd' | 'toast' | 't'>): void {
  const { client, fleet, toast, t } = tui;
  // Each machine's link: an ask on a machine that drops is marked, so that machine's reconnection settles it.
  useEffect(() => {
    const look = () => {
      for (const m of fleet.machines()) {
        const was = linked.get(m.id);
        linked.set(m.id, m.ready);
        if (was && !m.ready) for (const id of asked) if (splitId(id)?.machine === m.id) lost.add(id);
      }
    };
    look();
    return fleet.subscribe(look);
  }, [fleet]);
  const now = useRef(tui.d.sessions);
  now.current = tui.d.sessions;
  useEffect(() => client.onMessage(m => {
    const sessions = now.current;
    // At a snapshot a failure goes once its session moved on (or is gone). An ask whose machine dropped and is back may have
    // lost its answer with the link: the claim to its toast holds only while the daemon shows it under way.
    if (m.type === 'snapshot') {
      const byId = new Map(m.sessions.map(s => [s.id, s]));
      let touched = false;
      for (const id of [...failures.keys()]) { const s = byId.get(id); if (!s || !failureOf(s)) { failures.delete(id); touched = true; } }
      // Only an ask whose own machine dropped and is back: the fleet also publishes a snapshot for another machine (review-qa).
      for (const id of [...lost]) {
        const machine = splitId(id)?.machine;
        if (!machine || !fleet.machines().find(x => x.id === machine)?.ready) continue;
        lost.delete(id);
        if (!byId.get(id)?.adopting) { asked.delete(id); touched = true; }
      }
      if (confirming !== null && !byId.has(confirming)) { confirming = null; touched = true; }
      if (touched) changed();
      return;
    }
    // A failure is forgotten once its session moves on: back in the state it had, the line must not come back.
    if (m.type === 'session.updated') {
      const f = failures.get(m.session.id);
      if (f && !failureOf(m.session)) { failures.delete(m.session.id); changed(); }
      return;
    }
    if (m.type === 'session.adopted') {
      failures.delete(m.id); changed();
      if (asked.delete(m.id)) toast({ text: t.adopt.done(sessions.find(s => s.id === m.id)?.name ?? m.id), tone: 'ok' });
      return;
    }
    if (m.type !== 'error' || m.request !== 'session.adopt' || !m.id) return;
    const code = AdoptFailureSchema.safeParse(m.code);
    const mine = asked.delete(m.id);
    if (!code.success) return;
    const name = sessions.find(s => s.id === m.id)?.name ?? m.id;
    if (code.data === 'cancelled' || code.data === 'busy' || code.data === 'unsupported') {
      if (mine) toast({ text: code.data === 'cancelled' ? t.adopt.cancelled(name) : code.data === 'busy' ? t.adopt.busy(name) : t.adopt.unsupported, tone: 'info' });
      return;
    }
    failures.set(m.id, { code: code.data, message: m.message, state: sessions.find(s => s.id === m.id)?.state }); changed();
  }), [client, fleet, toast, t]);
}

/** Under a read-only session's card: the ↪ line of its adoption, and the a key's button when a brings it in or resumes it. */
export function AdoptLines({ s, plan, t }: { s: Session; plan: AdoptPlan | null; t: Messages }) {
  useAdoptState();
  const line = adoptLine(s, plan, t);
  const k = aKey(s, plan);
  const button = k && (k.kind === 'adopt' || k.kind === 'resume' || k.kind === 'retry') ? `a · ${aLabel(k, t)}` : null;
  if (!line && !button) return null;
  return (
    <Box flexDirection="column">
      {line ? <Text wrap="truncate"><Text color={line.color}>  ↪ {line.text}</Text>{line.cancel ? <Text>   <Text backgroundColor={C.key}> c · {t.adopt.no} </Text></Text> : null}</Text> : null}
      {button ? <Box marginTop={1}><Text color={C.coral} backgroundColor={C.primary}> {button} </Text></Box> : null}
    </Box>
  );
}

/** Tests: starts from nothing. */
export function resetAdoptForTests(): void { failures.clear(); asked.clear(); lost.clear(); linked.clear(); confirming = null; changed(); }
