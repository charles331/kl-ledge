import { backendOf, externalLabel, externalNameOf, isArchived, isExternalId, type ClientMessage, type MessageAck, type PeerHeld, type ServerMessage, type Session, type Tool } from '@ledge/protocol';
import type { Store } from './store.js';
import { formatLedgeMessage, formatLedgeNotice, inline, mailId, subRid } from './crossSession.js';
import { bareName } from './peers.js';
import { reliefOf } from './handover.js';
import { log } from '../log.js';
import { jsonJournal, type Journal } from './journal.js';

/** Free to take a typed instruction: its turn (or in error, where session.reply types too), nothing pending. */
export const free = (s: Session | undefined): s is Session => !!s && (s.state === 'idle' || s.state === 'error') && !s.pending;

/** What the mailbox journals: the messages still to type, the bodies `ledge read` can still give, and the rids already
 *  answered (with their ack), so a message resent after a restart is not typed twice. */
export interface MailState { queue: Queued[]; bodies: Body[]; seen?: Array<[string, MessageAck]> }
export type MailJournal = Journal<MailState>;

export interface MailboxDeps {
  store: Pick<Store, 'get' | 'all' | 'onChange'>;
  /** session.reply's path (server `replyTo`): null once typed and taken, the refusal otherwise; rejects when the injection fails. */
  replyTo: (id: string, text: string) => Promise<string | null>;
  /** Shared with the relay: a session being typed into. */
  typing: Set<string>;
  /** Sessions Ledge is closing: never delivered to, even free; their messages fail once they exit. */
  closing?: ReadonlySet<string>;
  sent: { record(senderId: string, item: { rid: string; at: string; to: string; peer?: string; text: string; summary?: string }): void; mark(senderId: string, rid: string, status: 'delivered' | 'failed'): void;
    /** A send to another machine kept in the outbox (lot 3 draws it on the sender's card); `mark` ends it. */
    hold?(senderId: string, rid: string, held: PeerHeld): void };
  /** Where the queue and the bodies outlive the daemon; none keeps them in memory only. */
  journal?: MailJournal;
  now?: () => string;
  /** Ledge's own line (`notify`) typed (`typed`), or given up on with its reason: a routine's firing learns how it went. */
  noticeDone?: (rid: string, typed: boolean, reason?: string) => void;
  /** A message from a session of another machine (`from` a remote id) given up on: its machine is told, not a local session. */
  remoteFailed?: (m: { rid: string; from: string; to: string; text: string }, reason: string) => void;
}
/** A message's sender on another machine (spec 2026-12-02-cross-machine-sessions): `from` is `remote:<daemon id>:<session id>`,
 *  its typed name the address it is answered at (`PC:Nova`). */
export const REMOTE_PREFIX = 'remote:';
export const isRemoteId = (id: string): boolean => id.startsWith(REMOTE_PREFIX);
export interface RemoteSender { address: string; tool?: Tool }
export interface Mailbox {
  /** `card`: the message is one recipient's part of a broadcast whose single card, of that rid, the caller records; no card of
   *  its own, and its outcome goes to that card (delivered once any part is, failed once none can be). `target`: the session id
   *  already resolved by the caller, used instead of looking `to` up again (another session may share the name). */
  submit(m: Extract<ClientMessage, { type: 'session.message' }>, o?: { card?: string; target?: string; remote?: RemoteSender }): MessageAck;
  read(m: Extract<ClientMessage, { type: 'message.read' }>): Extract<ServerMessage, { type: 'message.body' }>;
  /** Ledge's own line for a session (a task's pointer), typed at its next free moment (`first`: before anything waiting); false when it cannot be typed into. Never told back on failure.
   *  `seat`: an OpenRig seat whose pane Ledge adopted may get it too (a forward that failed, told to the seat that sent it). */
  notify(target: string, text: string, rid: string, o?: { first?: boolean; seat?: boolean }): boolean;
  /** Ledge's line of that rid still waits to be typed. */
  waiting(rid: string): boolean;
  /** Takes Ledge's line of that rid back before it is typed (a routine's newer firing replaces it); false when none waits. */
  withdraw(rid: string): boolean;
  kick(id: string): void;
  close(): void;
}

/** A message to type (`from` its sender's session id, or a program's `ext:` id), or a notice telling a sender one of its
 *  messages failed (`from` empty). A program's sender has no tool: it is typed with the no-reply note. */
interface Queued { kind: 'message' | 'notice'; id: string; rid: string; from: string; sender: { name: string; tool?: Tool }; target: string; to: string; text: string; summary?: string; alone?: true; card?: string }
/** A message's body as `ledge read` gives it: `from`/`target` the session ids allowed to read it, `fromName`/`to` their names. */
interface Body { id: string; rid: string; from: string; fromName: string; target: string; to: string; at: string; text: string }
/** How many rids are remembered for the dedupe: past it the oldest are forgotten. */
export const MAX_SEEN = 1000;
/** Bodies kept for `ledge read`: a pointer typed into a session may be read days later. */
const BODY_MAX = 200;
const BODY_TTL_MS = 7 * 24 * 3600 * 1000;
/** Messages typed together at one free moment: a busy lead is not handed one turn per report. */
export const MESSAGES_PER_TURN = 6;
/** `replyTo`'s refusals that pass (server.ts, adapters/types.ts): a decision being typed, a prompt that came up
 *  meanwhile, or a text Ledge left on the input line that nobody sent or cleared yet (#85). The message waits for the next free moment; any other refusal (no session, read only, no terminal, the
 *  text not taken) fails it. */
const PASSING = [/^a decision is already in progress$/, /^an? \w+ prompt takes accept or deny, not a reply$/, /^no prompt visible in the terminal\b/,
  /^free-text answers are not supported yet\b/, /^the request changed, look again$/, /^a text Ledge typed is still on the input line$/];
/** `replyTo`'s refusal of a text it typed but did not see leave the input line (#85): it may still sit there, so the batch is
 *  not typed again one message at a time (each would be added to it); every message of it fails. */
const NOT_TAKEN = /^the terminal did not take it$/;
const GONE = "la session n'existe plus";
const ENDED = "la session s'est terminée avant de le recevoir";

/** The live session by that name, else the relief of the last one relieved under it (names rotate on relief). */
export function sessionNamed(store: Pick<Store, 'get' | 'all'>, to: string): Session | undefined {
  const name = bareName(to);
  const all = store.all();
  const live = all.find(s => s.name === name && s.state !== 'exited' && !isArchived(s));
  if (live) return live;
  const relieved = all.filter(s => s.name === name && s.handover?.state === 'done').sort((a, b) => b.handover!.at.localeCompare(a.handover!.at))[0];
  return relieved ? reliefOf(id => store.get(id), relieved) : undefined;
}

/** What `to` names for a message or a task: a live session by its id, else the live session by that name, else the relief
 *  of the last one relieved under it. Two live sessions of that name: `ambiguous`, never one picked at random. */
export function recipientNamed(store: Pick<Store, 'get' | 'all'>, to: string): Session | { ambiguous: Session[] } | undefined {
  const byId = store.get(to);
  if (byId && byId.state !== 'exited' && !isArchived(byId)) return byId;
  const name = bareName(to);
  const live = store.all().filter(s => s.name === name && s.state !== 'exited' && !isArchived(s));
  if (live.length > 1) return { ambiguous: live };
  return sessionNamed(store, to);
}
export const isAmbiguous = (r: Session | { ambiguous: Session[] } | undefined): r is { ambiguous: Session[] } => !!r && 'ambiguous' in r;
/** The refusal of a name two live sessions share: their ids, to aim at one. */
export const ambiguity = (name: string, sessions: Session[]): string =>
  `${sessions.length === 2 ? 'deux' : sessions.length} sessions s'appellent ${bareName(name)} : ${sessions.map(s => s.id).join(', ')} ; vise l'id`;

/** The program a message is addressed to when it names one: `ext:gw`, `gw (hors Ledge)` as it was shown, or a name the mailbox delivered from. */
const EXTERNAL_LABEL = /^(.+) \(hors Ledge\)$/;
const externalAddressed = (to: string, known: ReadonlySet<string>): string | undefined => {
  const name = externalNameOf(to) ?? EXTERNAL_LABEL.exec(to.trim())?.[1];
  if (name !== undefined) return name;
  return known.has(to.trim().toLowerCase()) ? to.trim() : undefined;
};

/** An OpenRig seat whose pane Ledge adopted, live: the mailbox types messages into it. */
export const adoptedSeat = (s: Session | undefined): s is Session =>
  !!s && s.source === 'rig' && !!s.tmuxSession && s.state !== 'exited' && !isArchived(s);

/** A session Ledge can type into, live: a notice to it can be delivered. */
export const reachable = (s: Session | undefined): s is Session =>
  !!s && s.source === 'launcher' && s.state !== 'exited' && !isArchived(s) && (!!s.tmuxSession || backendOf(s) === 'omp-rpc');

/**
 * Messages between sessions: acknowledged at once, typed into the target at its next free moment, one per free moment, oldest first.
 * It shares the relay's typing lock, and a queued chat relay instruction goes first. A long body is typed as a pointer
 * that `ledge read` answers; a message given up on is told to its sender, once. With a journal, both outlive the daemon.
 */
export function createMailbox(d: MailboxDeps): Mailbox {
  const now = d.now ?? (() => new Date().toISOString());
  const queue: Queued[] = []; const seen = new Map<string, MessageAck>(); const bodies = new Map<string, Body>();
  /** The programs messages came from, lowercase, the oldest forgotten past MAX_SEEN: an agent answering one is told it cannot be. */
  const externals = new Set<string>();
  /** A message's card in its sender's history: a program has none. */
  const mark = (m: Queued, status: 'delivered' | 'failed') => { if (!isExternalId(m.from) && !isRemoteId(m.from)) d.sent.mark(m.from, m.card ?? m.rid, status); };

  /** Past their week or their count, the oldest bodies go (a Map keeps them oldest first); then the journal is told. */
  const save = () => {
    const oldest = Date.parse(now()) - BODY_TTL_MS;
    for (const [id, b] of bodies) if (Date.parse(b.at) < oldest || bodies.size > BODY_MAX) bodies.delete(id);
    d.journal?.save({ queue: [...queue], bodies: [...bodies.values()], seen: [...seen] });
  };

  const ready = (id: string) => free(d.store.get(id)) && !d.typing.has(id) && !d.closing?.has(id);

  /** The card fails; a message's sender, still there to read it, is told why at its own next free moment. */
  function fail(m: Queued, reason: string): void {
    log(`${m.kind} ${m.rid} to ${m.target} failed: ${reason}`);
    if (m.kind === 'notice') { d.noticeDone?.(m.rid, false, reason); return; } // never a notice about a notice
    // A broadcast's card fails only once no part of it is still waiting (a delivered one keeps it delivered: history).
    if (!m.card || !queue.some(q => q.card === m.card && q.from === m.from)) mark(m, 'failed');
    if (isRemoteId(m.from)) { d.remoteFailed?.({ rid: m.rid, from: m.from, to: m.to, text: m.text }, reason); return; }
    const sender = d.store.get(m.from);
    if (!reachable(sender)) return;
    notice(sender, formatLedgeNotice({ to: m.to, text: m.text, reason }), subRid(m.rid, 'notice'));
  }

  function notice(s: Session, text: string, rid: string, first = false): void {
    const m: Queued = { kind: 'notice', id: mailId(rid), rid, from: '', sender: { name: 'Ledge', tool: s.tool }, target: s.id, to: s.name, text };
    if (first) queue.unshift(m); else queue.push(m);
    queueMicrotask(() => kick(s.id));
  }

  /** One notice, or up to MESSAGES_PER_TURN messages typed together on one line, oldest first. */
  async function deliver(batch: Queued[]): Promise<void> {
    const target = batch[0]!.target;
    const s = d.store.get(target);
    if (!s) { for (const m of batch) fail(m, GONE); save(); queueMicrotask(() => kick(target)); return; }
    d.typing.add(target);
    try {
      let refused: string | null;
      const text = batch.map(m => m.kind === 'notice' ? m.text : formatLedgeMessage({ from: m.sender.name, tool: m.sender.tool, text: m.text, to: s.tool, id: m.id, ...(m.summary ? { summary: m.summary } : {}) })).join(' ');
      try { refused = await d.replyTo(target, text); } catch (e) { refused = (e as Error).message; }
      // First in line again; the store change that ends the decision or the prompt is the next try. A target gone meanwhile fails it.
      const live = d.store.get(target);
      if (refused && PASSING.some(re => re.test(refused!)) && live && live.state !== 'exited') { log(`${batch.length} item(s) to ${target} wait: ${refused}`); queue.unshift(...batch); return; }
      // A batch refused for good is tried again one message at a time: one bad message does not fail the others.
      if (refused && batch.length > 1 && !NOT_TAKEN.test(refused)) { log(`batch to ${target} refused (${refused}): each tried alone`); queue.unshift(...batch.map(m => ({ ...m, alone: true as const }))); }
      else for (const m of batch) {
        if (refused) fail(m, refused);
        else if (m.kind === 'message') mark(m, 'delivered');
        else d.noticeDone?.(m.rid, true);
      }
      save();
      // A refusal leaves the session's state unchanged, so a queued relay card waits for the next store change; only the mailbox retries at once.
      if (refused) queueMicrotask(() => kick(target));
    } finally { d.typing.delete(target); }
  }

  function kick(id: string): void {
    if (!ready(id)) return;
    const i = queue.findIndex(m => m.target === id);
    if (i < 0) return;
    const batch = [queue.splice(i, 1)[0]!];
    // Messages go together, up to the bound; a notice, or a message of a refused batch, goes alone and ends the batch.
    if (batch[0]!.kind === 'message' && !batch[0]!.alone) {
      for (let j = i; j < queue.length && batch.length < MESSAGES_PER_TURN;) {
        const m = queue[j]!;
        if (m.target !== id) { j++; continue; }
        if (m.kind !== 'message' || m.alone) break;
        batch.push(queue.splice(j, 1)[0]!);
      }
    }
    void deliver(batch).catch(e => log(`${batch.length} item(s) to ${id} failed: ${(e as Error).message}`));
  }

  /** Every message queued for a session that has exited or is gone fails. */
  function failFor(id: string, reason: string): void {
    let changed = false;
    for (let i = queue.length - 1; i >= 0; i--) if (queue[i]!.target === id) { const [m] = queue.splice(i, 1); fail(m!, reason); changed = true; }
    if (changed) save();
  }

  const unsubscribe = d.store.onChange(c => {
    if (c.type === 'recents') return;
    const id = c.type === 'updated' ? c.session.id : c.id;
    if (c.type === 'removed') return failFor(id, GONE);
    if (c.session.state === 'exited') return failFor(id, ENDED);
    kick(id);
  });

  const remember = (rid: string, ack: MessageAck): MessageAck => {
    seen.set(rid, ack);
    if (seen.size > MAX_SEEN) seen.delete(seen.keys().next().value!);
    return ack;
  };
  /** The rid's short id, longer only when another body already holds the shorter one. */
  const idFor = (rid: string): string => {
    for (const length of [6, 8, 10, 40]) { const id = mailId(rid, length); const held = bodies.get(id); if (!held || held.rid === rid) return id; }
    return mailId(rid, 40);
  };

  // What the last daemon left: still waiting, or failed when its target is gone; the kicks wait for the caller's wiring.
  const loaded = d.journal?.load();
  if (loaded) {
    for (const b of loaded.bodies) bodies.set(b.id, b);
    for (const [rid, ack] of loaded.seen ?? []) seen.set(rid, ack);
    const failed: [Queued, string][] = [];
    for (const m of loaded.queue) {
      const t = d.store.get(m.target);
      if (t && t.state !== 'exited') queue.push(m); else failed.push([m, t ? ENDED : GONE]);
    }
    for (const [m, reason] of failed) fail(m, reason);
    if (failed.length) save();
    if (queue.length) log(`mailbox: ${queue.length} message(s) still waiting from the last run`);
    queueMicrotask(() => { for (const id of new Set(queue.map(m => m.target))) kick(id); });
  }

  return {
    submit(m, o = {}) {
      const first = seen.get(m.rid);
      if (first) return first;
      const found = o.target ? d.store.get(o.target) : recipientNamed(d.store, m.to);
      // Claude's own SendMessage keeps its addressing when every session of that name is a Claude.
      if (m.intercept && (!found || (isAmbiguous(found) ? found.ambiguous.every(s => s.tool === 'claude') : found.tool === 'claude'))) return remember(m.rid, { type: 'message.ack', rid: m.rid, outcome: 'native' });
      const refuse = (reason: string): MessageAck => ({ type: 'message.ack', rid: m.rid, outcome: 'refused', reason });
      if (isAmbiguous(found)) return refuse(ambiguity(m.to, found.ambiguous));
      const t = found;
      if (!t) {
        const program = externalAddressed(m.to, externals);
        return refuse(program !== undefined ? `${program} est un programme hors Ledge : pas de réponse possible` : `aucune session Ledge nommée ${m.to}`);
      }
      const program = o.remote ? undefined : externalNameOf(m.from);
      const sender = o.remote ? (isRemoteId(m.from) ? { id: m.from, name: o.remote.address, tool: o.remote.tool } : undefined)
        : program !== undefined ? { id: m.from, name: externalLabel(program), tool: undefined } : d.store.get(m.from);
      if (!sender) return refuse('session émettrice inconnue');
      // An OMP session has no pane: its messages travel as instructions over its protocol (server `replyTo`).
      if (t.source === 'hook_only' || (!t.tmuxSession && backendOf(t) !== 'omp-rpc')) return refuse(`${t.name} n'a pas été lancée par Ledge : impossible de lui écrire`);
      const at = now(); const id = idFor(m.rid);
      if (!o.card && program === undefined && !o.remote) d.sent.record(m.from, { rid: m.rid, at, to: t.name, peer: t.id, text: m.text, ...(m.summary ? { summary: m.summary } : {}) });
      // Only a body typed as a pointer needs keeping: a short one is in the receiver's prompt whole.
      if (!inline(m.text)) bodies.set(id, { id, rid: m.rid, from: sender.id, fromName: sender.name, target: t.id, to: t.name, at, text: m.text });
      const outcome = ready(t.id) ? 'accepted' : 'queued';
      queue.push({ kind: 'message', id, rid: m.rid, from: m.from, sender: { name: sender.name, tool: sender.tool }, target: t.id, to: t.name, text: m.text, ...(m.summary ? { summary: m.summary } : {}), ...(o.card ? { card: o.card } : {}) });
      if (program !== undefined) { externals.delete(program); externals.add(program); if (externals.size > MAX_SEEN) externals.delete(externals.values().next().value!); }
      // Remembered before the journal is written: a restart keeps the rid with the message it answers.
      const ack = remember(m.rid, { type: 'message.ack', rid: m.rid, outcome });
      save();
      if (outcome === 'accepted') kick(t.id);
      return ack;
    },
    read({ id, by }) {
      const b = bodies.get(id);
      if (!b) return { type: 'message.body', id, reason: `aucun message ${id} (seuls les longs messages des 7 derniers jours se relisent)` };
      if (by !== b.from && by !== b.target) return { type: 'message.body', id, reason: `le message ${id} ne t'est pas adressé` };
      return { type: 'message.body', id, from: b.fromName, to: b.to, at: b.at, text: b.text };
    },
    notify(target, text, rid, o = {}) {
      const s = d.store.get(target);
      if (!reachable(s) && !(o.seat && adoptedSeat(s))) return false;
      notice(s, text, rid, o.first); save();
      return true;
    },
    waiting: rid => queue.some(m => m.kind === 'notice' && m.rid === rid),
    withdraw(rid) {
      const before = queue.length;
      for (let i = queue.length - 1; i >= 0; i--) if (queue[i]!.kind === 'notice' && queue[i]!.rid === rid) queue.splice(i, 1);
      if (queue.length === before) return false;
      save();
      return true;
    },
    kick,
    close: unsubscribe
  };
}

/** The mailbox's journal in a file: read once at startup, rewritten whole through a temporary file after each change, one write at a time. */
export function fileJournal(path: string): MailJournal & { flush(): Promise<void> } {
  return jsonJournal<MailState>(path, 'mailbox', raw => {
    const r = raw as Partial<MailState> | null;
    return r ? { queue: Array.isArray(r.queue) ? r.queue : [], bodies: Array.isArray(r.bodies) ? r.bodies : [], ...(Array.isArray(r.seen) ? { seen: r.seen } : {}) } : undefined;
  });
}
