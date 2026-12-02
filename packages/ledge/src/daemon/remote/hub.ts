import type { WebSocket } from 'ws';
import { HELD_TEXT, PEER_CAPS, PEER_TEXT, PeerNameSchema, backendOf, splitAddress, externalLabel, externalNameOf, isArchived, shortDaemonId,
  type ClientMessage, type Machine, type MessageAck, type PeerCode, type PeerFrame, type PeerItem, type PeerRow, type PeerSender, type PeerState, type PeerStatus } from '@ledge/protocol';
import type { Store } from '../store.js';
import { REMOTE_PREFIX, type MailboxDeps, type RemoteSender } from '../mailbox.js';
import { formatLedgeNotice } from '../crossSession.js';
import { bareName } from '../peers.js';
import { log as daemonLog } from '../../log.js';
import { acceptInbound, attemptOutbound, superviseOutbound, type AttemptHandlers, type Hello, type PeerChannel, type Supervisor, type Welcome } from './link.js';
import { inKey, outKey, type Outbox } from './outbox.js';
import type { PeerAck, Seen } from './seen.js';
import { CONTACT_MS, type Contact, type Party, type Pin, type PeerState as PeersStore } from './state.js';

type SessionMessage = Extract<ClientMessage, { type: 'session.message' }>;

export interface HubDeps {
  state: PeersStore; outbox: Outbox; seen: Seen;
  version: string;
  store: Pick<Store, 'get' | 'all' | 'onChange'>;
  /** Hands a message from another machine to this one (the mailbox, or a seat); resolves with its answer. */
  deliver(m: SessionMessage, remote: RemoteSender): Promise<MessageAck>;
  /** Ledge's own line to a local session, typed at its next free moment. */
  notify(target: string, text: string, rid: string): boolean;
  sent: MailboxDeps['sent'];
  /** The local journals an ack waits for (the mailbox's), so a received item is never acked before it is kept. */
  flushLocal(): Promise<void>;
  attempt?: (alias: string, hello: Hello, h: AttemptHandlers) => { stop(): void };
  now?: () => string;
  /** How long a send waits for the other machine's answer before it is told `held` (inside the hooks' 4 s). */
  ackWaitMs?: number;
  directoryMs?: number;
  expireEveryMs?: number;
  /** Something `status` shows changed (a link, an identity, what waits, a directory): the fronts are told. */
  changed?: () => void;
  /** The links' retry timers (tests drive them). */
  setTimer?: (fn: () => void, ms: number) => unknown; clearTimer?: (t: unknown) => void;
  log?: (line: string) => void;
}

/** Where `to` goes: this machine (`to` without its machine), another one, or nowhere with the reason. */
export type Addressed = { kind: 'local'; to: string } | { kind: 'remote'; send(m: SessionMessage): Promise<MessageAck> } | { kind: 'refused'; ack(rid: string): MessageAck };

export interface Hub {
  /** A `session.message` address naming another machine (`VM:Otto`); undefined when it is a plain local one. */
  address(to: string): Addressed | undefined;
  /** A refusal of an unqualified name that exactly one linked machine has: the refusal says where it is. */
  hint(to: string, ack: MessageAck): MessageAck;
  /** A `/peer` WebSocket from `ledge bridge --peer`. */
  accept(ws: WebSocket): void;
  /** The mailbox gave up on a message from another machine: that machine is told. */
  remoteFailed(m: { rid: string; from: string; to: string; text: string }, reason: string): void;
  machinesChanged(list: readonly Machine[]): void;
  name(): string;
  /** « Nom de cette machine »: taken at once; the links open again so the other machines learn it. False: not a name. */
  rename(name: string | null): boolean;
  status(): PeerStatus[];
  stop(): void;
  flush(): Promise<void>;
}

type Out = { entry: Machine; sup?: Supervisor; state: PeerState; since: string; version?: string; detail?: string; channel?: PeerChannel; daemonId?: string; rows: PeerRow[]; rowsAt?: string };
type In = { channel: PeerChannel; since: string };
/** One live link, as a received frame knows it: its outbox key, the daemon at its other end, which way it was opened. */
type Link = { key: string; daemonId: string; dir: 'out' | 'in'; channel: PeerChannel; address: () => string };

const DAY = 24 * 3600 * 1000;
const refusal = (rid: string, code: PeerCode, args: Record<string, string>): MessageAck =>
  ({ type: 'message.ack', rid, outcome: 'refused', reason: PEER_TEXT[code].fr(args), code, args });

/**
 * Cross-machine sessions (spec 2026-12-02-cross-machine-sessions, lot 1): the links to the machines this one declares and
 * from the machines that declare it, the addresses `<machine>:<nom>`, messages both ways through the outbox, acked once the
 * receiver kept them, resent until then, and the directory `ledge who` lists.
 */
export function createHub(d: HubDeps): Hub {
  const now = d.now ?? (() => new Date().toISOString());
  const log = d.log ?? daemonLog;
  const attempt = d.attempt ?? ((alias, hello, h) => attemptOutbound(alias, hello, h));
  const outs = new Map<string, Out>(); const ins = new Map<string, In>();
  const waiters = new Map<string, (ack: PeerAck) => void>();
  /** Items being received, by daemon and rid: a resend arriving meanwhile is left to the first one's answer. */
  const receiving = new Set<string>();
  /** Answers whose effect or dedup entry is not on disk yet, by daemon and rid (see `keep`). */
  const unsaved = new Map<string, PeerAck>();
  /** When each declaring machine's link was lost, for « injoignable depuis » until it links again. */
  const lost = new Map<string, string>();
  let stopped = false;
  /** Items dropped past their wait since the daemon started, by outbox key: `who` counts them on the machine's line. */
  const expired = new Map<string, number>();
  const changed = () => d.changed?.();

  const identity = () => ({ daemonId: d.state.daemonId, name: d.state.name(), version: d.version, caps: [...PEER_CAPS] });
  const pinOf = (w: { daemonId: string; name: string; version: string }): Pin => ({ daemonId: w.daemonId, name: w.name, version: w.version, at: now() });
  const set = (o: Out, state: PeerState, detail?: string) => { const was = o.state; if (was !== state) o.since = now(); o.state = state; o.detail = detail; if (was !== state) changed(); };
  const remotes = () => [...outs.values()];

  /** How this machine writes an entry's sessions: its label when it can be typed and names nothing else, else its id. */
  const outAddress = (e: Machine): string => {
    const lc = e.label.toLowerCase();
    const clash = lc === d.state.name().toLowerCase() || lc === 'local' || remotes().some(o => o.entry.id !== e.id && (o.entry.label.toLowerCase() === lc || o.entry.id.toLowerCase() === lc));
    return PeerNameSchema.safeParse(e.label).success && !clash ? e.label : e.id;
  };
  /** How this machine writes a declaring machine's sessions: its name, with its id's start when another one shares it. */
  const inAddress = (daemonId: string): string => {
    const all = d.state.inbound(); const p = all.find(x => x.daemonId === daemonId);
    if (!p) return shortDaemonId(daemonId);
    return all.some(x => x.daemonId !== daemonId && x.name.toLowerCase() === p.name.toLowerCase()) ? `${p.name}-${shortDaemonId(daemonId)}` : p.name;
  };
  const addressOfKey = (key: string): string => {
    if (key.startsWith('in:')) return inAddress(key.slice(3));
    const o = outs.get(key.slice(4));
    return o ? outAddress(o.entry) : key.slice(4);
  };
  const channelOf = (key: string): PeerChannel | undefined => key.startsWith('in:') ? ins.get(key.slice(3))?.channel : outs.get(key.slice(4))?.channel;
  /** The outbox key of a daemon: one that declared this machine, or the entry it answered on. */
  const keyOfDaemon = (daemonId: string): string | undefined => {
    if (d.state.inbound().some(p => p.daemonId === daemonId)) return inKey(daemonId);
    const o = remotes().find(x => (x.daemonId ?? d.state.pin(x.entry.id)?.daemonId) === daemonId);
    return o ? outKey(o.entry.id) : undefined;
  };

  type Machined = { kind: 'local' } | { kind: 'out'; o: Out } | { kind: 'in'; daemonId: string } | { kind: 'refused'; code: PeerCode; args: Record<string, string> } | { kind: 'none' };
  /** `<machine>` of an address, without case (spec §5.2): this machine, an entry's id then its label, a declaring daemon's name. */
  function machineOf(m: string): Machined {
    const lc = m.toLowerCase();
    if (lc === 'local' || lc === d.state.name().toLowerCase()) return { kind: 'local' };
    const byId = remotes().find(o => o.entry.id.toLowerCase() === lc);
    if (byId) return { kind: 'out', o: byId };
    const byLabel = remotes().filter(o => !o.entry.label.includes(':') && o.entry.label.toLowerCase() === lc);
    const inbound = d.state.inbound().filter(p => p.name.toLowerCase() === lc || `${p.name}-${shortDaemonId(p.daemonId)}`.toLowerCase() === lc);
    const own = new Set(byLabel.map(o => o.daemonId ?? d.state.pin(o.entry.id)?.daemonId));
    const others = inbound.filter(p => !own.has(p.daemonId));
    if (byLabel.length + others.length > 1) {
      const ids = [...byLabel.map(o => o.entry.id), ...others.map(p => `${p.name}-${shortDaemonId(p.daemonId)}`)];
      return { kind: 'refused', code: 'machine_ambiguous', args: { machine: m, ids: ids.join(', ') } };
    }
    if (byLabel.length === 1) return { kind: 'out', o: byLabel[0]! };
    if (others.length === 1) return { kind: 'in', daemonId: others[0]!.daemonId };
    return { kind: 'none' };
  }
  const known = () => [...remotes().map(o => outAddress(o.entry)), ...d.state.inbound().map(p => inAddress(p.daemonId))];
  /** The live session of this machine an address names, by id or else by a name only it has, as a contact knows it. */
  const localParty = (nameOrId: string): Party | undefined => {
    const live = d.store.all().filter(s => s.state !== 'exited' && !isArchived(s));
    const byId = live.find(x => x.id === nameOrId);
    const named = live.filter(x => x.name === nameOrId);
    const s = byId ?? (named.length === 1 ? named[0] : undefined);
    return s ? { name: s.name, id: s.id } : undefined;
  };
  const localNamed = (name: string) => d.store.all().some(s => s.name === name && s.state !== 'exited' && !isArchived(s));

  function address(to: string): Addressed | undefined {
    const split = splitAddress(to);
    if (!split) return undefined;
    const { machine: m, name: rest } = split;
    const target = machineOf(m);
    const local = localNamed(bareName(to));
    if (target.kind === 'local') return { kind: 'local', to: rest };
    if (target.kind === 'none') {
      if (local || !PeerNameSchema.safeParse(m).success) return undefined;
      const machines = known();
      return { kind: 'refused', ack: rid => refusal(rid, 'machine_unknown', { machine: m, known: machines.join(', ') }) };
    }
    if (target.kind === 'refused') return { kind: 'refused', ack: rid => refusal(rid, target.code, target.args) };
    const addr = target.kind === 'out' ? outAddress(target.o.entry) : inAddress(target.daemonId);
    if (local) return { kind: 'refused', ack: rid => refusal(rid, 'address_ambiguous', { to, machine: addr, remote: `${addr}:${rest}` }) };
    return { kind: 'remote', send: msg => send(msg, target, addr, rest) };
  }

  async function send(msg: SessionMessage, target: Extract<Machined, { kind: 'out' } | { kind: 'in' }>, addr: string, rest: string): Promise<MessageAck> {
    const rid = msg.rid;
    const refuse = (code: PeerCode, args: Record<string, string>) => refusal(rid, code, args);
    const program = externalNameOf(msg.from);
    const s = program === undefined ? d.store.get(msg.from) : undefined;
    if (program === undefined && !s) return { type: 'message.ack', rid, outcome: 'refused', reason: 'session émettrice inconnue' };
    const from: PeerSender = program !== undefined ? { id: msg.from, name: externalLabel(program), program } : { id: s!.id, name: s!.name, tool: s!.tool };
    const there = bareName(rest);
    let key: string; let contact: Contact | undefined;
    if (target.kind === 'out') {
      const o = target.o; key = outKey(o.entry.id);
      if (o.entry.disabled) return refuse('machine_disabled', { machine: addr });
      const pin = d.state.pin(o.entry.id);
      if (pin?.changed) return refuse('machine_identity', { machine: addr, was: shortDaemonId(pin.daemonId), now: shortDaemonId(pin.changed.daemonId) });
      if (o.state === 'old') return refuse('machine_old', { machine: addr, version: o.version ?? '?' });
      if (o.state === 'daemon-old') return refuse('machine_daemon_old', { machine: addr });
      if (o.detail === 'machine_self') return refuse('machine_self', { machine: addr });
    } else {
      key = inKey(target.daemonId);
      // D4: towards a machine that declared this one, only a session it wrote to may answer, within the window.
      contact = s ? d.state.contactFor(key, { name: s.name, id: s.id }, there, now()) : undefined;
      if (!contact) return refuse('no_contact', { to: there, days: String(CONTACT_MS / DAY) });
    }
    const at = now();
    const item: PeerItem = { kind: 'message', rid, from, to: rest, text: msg.text, ...(msg.summary ? { summary: msg.summary } : {}), at, ...(contact?.rid ? { re: contact.rid, reAs: contact.here.name } : {}) };
    const put = d.outbox.put(key, item);
    if (put === 'full') {
      const o = target.kind === 'out' ? target.o : undefined;
      return refuse('outbox_full', { machine: addr, count: String(d.outbox.count(key)), since: o?.since ?? ins.get(key.slice(3))?.since ?? '?' });
    }
    if (put === 'ok') {
      changed();
      if (s) d.sent.record(s.id, { rid, at, to: `${addr}:${rest}`, text: msg.text, ...(msg.summary ? { summary: msg.summary } : {}) });
      try { await d.outbox.flush(); }
      catch (e) { d.outbox.ack(key, rid); return refuse('not_saved', { machine: addr, why: (e as Error).message }); }
    }
    const channel = channelOf(key);
    if (!channel) return held(rid, 'down', addr);
    const answered = new Promise<PeerAck | undefined>(res => {
      const k = `${key}\n${rid}`;
      const timer = setTimeout(() => { waiters.delete(k); res(undefined); }, d.ackWaitMs ?? 2500);
      waiters.set(k, a => { clearTimeout(timer); waiters.delete(k); res(a); });
    });
    channel.send({ type: 'peer.item', item: d.outbox.items(key).find(i => i.rid === rid) ?? item });
    const ack = await answered;
    if (!ack) return held(rid, 'late', addr);
    return ack.outcome === 'refused'
      ? { type: 'message.ack', rid, outcome: 'refused', reason: ack.reason ?? 'refusé', ...(ack.code ? { code: ack.code } : {}), ...(ack.args ? { args: ack.args } : {}) }
      : { type: 'message.ack', rid, outcome: ack.outcome };
  }
  const held = (rid: string, why: 'down' | 'late', machine: string): MessageAck =>
    ({ type: 'message.ack', rid, outcome: 'held', reason: HELD_TEXT[why].fr(machine), code: `held_${why}`, args: { machine } });

  /** An item's answer from the other machine: it leaves the outbox; the sender waiting is answered, else told of a refusal. */
  function onAck(link: Link, ack: PeerAck): void {
    const item = d.outbox.ack(link.key, ack.rid);
    if (item) changed();
    const waiting = waiters.get(`${link.key}\n${ack.rid}`);
    if (waiting) waiting(ack);
    if (!item || item.kind !== 'message') return;
    const sender = d.store.get(item.from.id);
    // Both machines keep the contact (D4), once the other one took the message: the reply is checked here too, against
    // the session it went to and when it was written. A refused message opens no contact.
    if (sender && link.dir === 'out' && ack.outcome !== 'refused')
      d.state.contact(link.key, { name: sender.name, id: sender.id }, ack.to ?? { name: bareName(item.to) }, item.at);
    if (sender) d.sent.mark(sender.id, item.rid, ack.outcome === 'refused' ? 'failed' : 'delivered');
    if (!waiting && ack.outcome === 'refused' && sender)
      d.notify(sender.id, formatLedgeNotice({ to: `${link.address()}:${item.to}`, text: item.text, reason: ack.reason ?? 'refusé' }), `${item.rid}~refused`);
  }

  /**
   * Keeps an answer's effect on disk, then the answer in `seen`, and only then sends it, on whatever link that machine has by
   * then. Until both are on disk the answer stays in `unsaved`: a resend waits for it or tries again, never acked from `seen`
   * ahead of the effect, and a failed write is never acked (D1).
   */
  function keep(daemonId: string, key: string, frame: PeerAck): void {
    const k = `${daemonId}\n${frame.rid}`;
    receiving.add(k); unsaved.set(k, frame);
    void Promise.all([d.flushLocal(), d.state.flush()])
      .then(async () => { d.seen.put(daemonId, frame.rid, frame); await d.seen.flush(); })
      .then(() => { unsaved.delete(k); channelOf(key)?.send(frame); }, e => log(`peer ${addressOfKey(key)}: ${frame.rid} not acked, not saved: ${(e as Error).message}`))
      .finally(() => receiving.delete(k));
  }

  /** Received: dedup first, the contact rule on the declaring side, then this machine's effect, kept before the ack goes. */
  function onItem(link: Link, item: PeerItem): void {
    const k = `${link.daemonId}\n${item.rid}`;
    if (receiving.has(k)) return;
    const pending = unsaved.get(k);
    if (pending) return keep(link.daemonId, link.key, pending);
    const again = d.seen.get(link.daemonId, item.rid);
    if (again) { link.channel.send(again); return; }
    receiving.add(k);
    const answer = (ack: Omit<PeerAck, 'type' | 'rid'>) => keep(link.daemonId, link.key, { type: 'peer.ack', rid: item.rid, ...ack });
    if (item.kind === 'notice') {
      const sender = d.store.get(item.sender);
      // About a message this machine sent there: still waiting for its ack (the failure can come first), or taken (D4).
      const ours = d.outbox.items(link.key).some(i => i.kind === 'message' && i.rid === item.about && i.from.id === sender?.id);
      if (sender && (link.dir === 'in' || ours || d.state.inContact(link.key, { name: sender.name, id: sender.id }, bareName(item.to), item.at))) {
        d.sent.mark(sender.id, item.about, 'failed');
        d.notify(sender.id, formatLedgeNotice({ to: `${link.address()}:${item.to}`, text: item.text, reason: item.reason }), `${link.daemonId}:${item.rid}`);
      }
      return answer({ outcome: 'accepted' });
    }
    const here = bareName(item.to);
    const remote = { name: item.from.name, id: item.from.id };
    const local = localParty(here);
    // The answer names the message of ours that opened the contact there: still waiting here for its ack (delayed or lost),
    // that message was taken there all the same (the other machine opens a contact only then), so the contact opens now.
    // That message went to the answering session by its id, its name now, or the name it had when it took it (`reAs`).
    const as = new Set([remote.name, remote.id, ...(item.reAs ? [item.reAs] : [])]);
    const opened = link.dir === 'out' && !!item.re && !!local?.id && d.outbox.items(link.key).find(i => i.kind === 'message' && i.rid === item.re
      && i.from.id === local.id && as.has(bareName(i.to)));
    if (opened) d.state.contact(link.key, local!, remote, opened.at);
    if (link.dir === 'out' && !d.state.inContact(link.key, local ?? { name: here }, remote, item.at)) {
      const args = { to: here, days: String(CONTACT_MS / DAY) };
      return answer({ outcome: 'refused', reason: PEER_TEXT.no_contact.fr(args), code: 'no_contact', args });
    }
    const m: SessionMessage = { type: 'session.message', rid: `${link.daemonId}:${item.rid}`, from: `${REMOTE_PREFIX}${link.daemonId}:${item.from.id}`, to: item.to, text: item.text,
      ...(item.summary ? { summary: item.summary } : {}) };
    d.deliver(m, { address: `${link.address()}:${item.from.name}`, ...(item.from.tool ? { tool: item.from.tool } : {}) }).then(a => {
      // Taken: the session it went to, for the contact here (D4) and on the sender's machine. A refusal opens none.
      const to = a.outcome === 'refused' ? undefined : localParty(here);
      if (to && link.dir === 'in') d.state.contact(link.key, to, remote, item.at, item.rid);
      answer({
        outcome: a.outcome === 'refused' ? 'refused' : a.outcome === 'accepted' ? 'accepted' : 'queued',
        ...(a.reason ? { reason: a.reason } : {}), ...(a.code ? { code: a.code } : {}), ...(a.args ? { args: a.args } : {}), ...(to?.id ? { to: { id: to.id, name: to.name } } : {})
      });
    }, e => { receiving.delete(k); log(`peer ${link.address()}: ${item.rid} not delivered: ${(e as Error).message}`); });
  }

  function receive(link: Link, f: PeerFrame): void {
    if (f.type === 'peer.item') return onItem(link, f.item);
    if (f.type === 'peer.ack') return onAck(link, f);
    if (f.type === 'peer.directory' && link.dir === 'out') {
      const o = remotes().find(x => outKey(x.entry.id) === link.key);
      if (o) { o.rows = f.rows; o.rowsAt = f.at; changed(); }
    }
  }
  /** Everything still owed to that machine, oldest first: sent again on each new link (at least once, D1). */
  const resend = (key: string, channel: PeerChannel) => { for (const item of d.outbox.items(key)) channel.send({ type: 'peer.item', item }); };

  /** The sessions of this machine another one may write to, as its `who` lists them. */
  const directory = (): PeerFrame => ({
    type: 'peer.directory', at: now(),
    rows: d.store.all().filter(s => s.state !== 'exited' && !isArchived(s)).slice(0, 500).map(s => ({
      name: s.name, tool: s.tool, state: s.state, project: (s.repo ?? s.project).slice(0, 200), via: 'ledge' as const,
      reachable: s.source === 'launcher' && (!!s.tmuxSession || backendOf(s) === 'omp-rpc')
    }))
  });
  let directoryTimer: NodeJS.Timeout | undefined;
  const unsubscribe = d.store.onChange(c => {
    if (c.type === 'recents' || !ins.size || directoryTimer) return;
    directoryTimer = setTimeout(() => { directoryTimer = undefined; const f = directory(); for (const i of ins.values()) i.channel.send(f); }, d.directoryMs ?? 500);
    directoryTimer.unref?.();
  });

  function startOut(entry: Machine): void {
    const o: Out = { entry, state: entry.disabled ? 'disabled' : 'connecting', since: now(), rows: [] };
    outs.set(entry.id, o);
    if (entry.disabled || !entry.ssh) return;
    const key = outKey(entry.id);
    const link = (channel: PeerChannel, daemonId: string): Link => ({ key, daemonId, dir: 'out', channel, address: () => outAddress(o.entry) });
    let current: Link | undefined;
    o.sup = superviseOutbound({
      ...(d.setTimer ? { setTimer: d.setTimer } : {}), ...(d.clearTimer ? { clearTimer: d.clearTimer } : {}),
      attempt: h => attempt(entry.ssh!, { type: 'peer.hello', ...identity() }, h),
      connecting: () => { if (o.state !== 'linked') set(o, 'connecting', o.detail); },
      linked(w: Welcome, channel) {
        if (w.daemonId === d.state.daemonId) { set(o, 'broken', 'machine_self'); return false; }
        o.version = w.version;
        if (d.state.welcome(entry.id, pinOf(w)) === 'changed') { set(o, 'identity'); log(`peer ${entry.id}: another daemon answers (${shortDaemonId(w.daemonId)}), sends blocked`); return false; }
        o.channel = channel; o.daemonId = w.daemonId; current = link(channel, w.daemonId);
        set(o, 'linked');
        resend(key, channel);
        return true;
      },
      failed(c) { if (c.version) o.version = c.version; set(o, c.state, c.detail); },
      frame: f => { if (current) receive(current, f); },
      closed(detail) { o.channel = undefined; current = undefined; set(o, 'unreachable', detail); }
    });
  }
  function stopOut(o: Out): void { o.sup?.stop(); o.channel?.close(); o.channel = undefined; }

  /** Items given up on (past their wait, or their machine removed): each local sender is told, once. */
  function tellDropped(key: string, items: PeerItem[], reason: string): void {
    for (const item of items) {
      if (item.kind !== 'message') continue;
      const sender = d.store.get(item.from.id);
      if (!sender) continue;
      d.sent.mark(sender.id, item.rid, 'failed');
      d.notify(sender.id, formatLedgeNotice({ to: `${addressOfKey(key)}:${item.to}`, text: item.text, reason }), `${item.rid}~dropped`);
    }
  }
  const expire = () => {
    for (const [key, item] of d.outbox.expire()) {
      const machine = addressOfKey(key);
      if (item.kind === 'message') expired.set(key, (expired.get(key) ?? 0) + 1);
      log(`peer ${machine}: ${item.kind} ${item.rid} expired`);
      changed();
      tellDropped(key, [item], `${machine} n'a pas été joignable pendant ${key.startsWith('in:') ? 30 : 7} jours`);
    }
  };
  const expireTimer = setInterval(expire, d.expireEveryMs ?? 3600_000); expireTimer.unref?.();
  queueMicrotask(() => { if (!stopped) expire(); });

  return {
    address,
    hint(to, ack) {
      if (ack.outcome !== 'refused' || to.includes(':')) return ack;
      const name = bareName(to);
      const where = remotes().filter(o => o.state === 'linked' && o.rows.some(r => r.name === name));
      if (where.length !== 1) return ack;
      const machine = outAddress(where[0]!.entry);
      return refusal(ack.rid, 'name_elsewhere', { to: name, machine, remote: `${machine}:${name}` });
    },
    accept(ws) {
      let link: Link | undefined;
      acceptInbound(ws, {
        hello(h, channel) {
          if (!h.caps.includes(PEER_CAPS[0]) || h.daemonId === d.state.daemonId) return { type: 'peer.refused', reason: 'bad-hello' };
          d.state.hello(pinOf(h));
          ins.get(h.daemonId)?.channel.close();
          ins.set(h.daemonId, { channel, since: now() });
          changed();
          const key = inKey(h.daemonId);
          link = { key, daemonId: h.daemonId, dir: 'in', channel, address: () => inAddress(h.daemonId) };
          // After the welcome this returns: what is owed, then this machine's sessions.
          queueMicrotask(() => { resend(key, channel); channel.send(directory()); });
          return { type: 'peer.welcome', ...identity() };
        },
        frame: f => { if (link) receive(link, f); },
        closed: () => { if (link && ins.get(link.daemonId)?.channel === link.channel) { ins.delete(link.daemonId); lost.set(link.daemonId, now()); changed(); } }
      });
    },
    remoteFailed(m, reason) {
      const rest = m.from.slice(REMOTE_PREFIX.length); const daemonId = rest.slice(0, 32); const sender = rest.slice(33);
      const rid = m.rid.startsWith(`${daemonId}:`) ? m.rid.slice(33) : m.rid;
      const key = keyOfDaemon(daemonId);
      if (!key) return log(`peer ${shortDaemonId(daemonId)}: failure of ${rid} not told (machine unknown)`);
      const item: PeerItem = { kind: 'notice', rid: `${rid}~notice`, about: rid, sender, to: m.to, text: m.text.slice(0, 20000), reason: reason.slice(0, 1000), at: now() };
      if (d.outbox.put(key, item) === 'ok') channelOf(key)?.send({ type: 'peer.item', item });
    },
    machinesChanged(list) {
      const next = list.filter(m => m.id !== 'local');
      for (const o of remotes()) {
        if (next.some(m => m.id === o.entry.id)) continue;
        stopOut(o); outs.delete(o.entry.id);
        const key = outKey(o.entry.id);
        tellDropped(key, d.outbox.drop(key), `${outAddress(o.entry)} a été retirée de tes machines`);
        d.state.forget(o.entry.id);
      }
      for (const m of next) {
        const o = outs.get(m.id);
        if (o && o.entry.ssh === m.ssh && !!o.entry.disabled === !!m.disabled) { o.entry = m; continue; }
        if (o) stopOut(o);
        if (!stopped) startOut(m);
      }
      changed();
    },
    name: () => d.state.name(),
    rename(name) {
      const before = d.state.name();
      if (!d.state.setName(name)) return false;
      if (d.state.name() === before) return true;
      // The other machines read this one's name in its hello and welcome: each link opens again.
      for (const o of remotes()) { stopOut(o); if (!stopped) startOut(o.entry); }
      for (const i of ins.values()) i.channel.close();
      changed();
      return true;
    },
    status() {
      const out = remotes().map((o): PeerStatus => {
        const pin = d.state.pin(o.entry.id); const key = outKey(o.entry.id);
        return {
          address: outAddress(o.entry), label: o.entry.label.slice(0, 80), direction: 'out', state: o.state, since: o.since,
          ...(o.version ? { version: o.version } : {}), ...(o.rowsAt ? { at: o.rowsAt } : {}), ...(o.state !== 'linked' && o.rowsAt ? { stale: true } : {}),
          waiting: d.outbox.count(key), ...(expired.get(key) ? { expired: expired.get(key) } : {}), ...(pin?.changed ? { identity: { was: shortDaemonId(pin.daemonId), now: shortDaemonId(pin.changed.daemonId) } } : {}),
          rows: o.rows
        };
      });
      const inbound = d.state.inbound().map((p): PeerStatus => {
        const live = ins.get(p.daemonId); const key = inKey(p.daemonId);
        const seen = new Set<string>();
        const rows: PeerRow[] = d.state.contactsOf(key).filter(c => !seen.has(c.there.name) && seen.add(c.there.name))
          .map(c => ({ name: c.there.name, tool: '-', state: '-', via: 'ledge', reachable: true }));
        return { address: inAddress(p.daemonId), label: p.name, direction: 'in', state: live ? 'linked' : 'unreachable', since: live?.since ?? lost.get(p.daemonId) ?? p.at, version: p.version,
          waiting: d.outbox.count(key), ...(expired.get(key) ? { expired: expired.get(key) } : {}), rows: rows.slice(0, 500) };
      });
      return [...out, ...inbound];
    },
    stop() {
      stopped = true; clearInterval(expireTimer); if (directoryTimer) clearTimeout(directoryTimer); unsubscribe();
      for (const o of remotes()) stopOut(o);
      for (const i of ins.values()) i.channel.close();
    },
    flush: async () => { await Promise.all([d.state.flush(), d.outbox.flush(), d.seen.flush()]); }
  };
}
