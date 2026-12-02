/** Two daemons over an in-memory link, PC declaring VM: the harness of the remote-hub and remote-tasks tests (#81). */
import { afterEach } from 'vitest';
import { EventEmitter } from 'node:events';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { WebSocket } from 'ws';
import { PEER_TEXT, type ClientMessage, type Machine, type MessageAck, type PeerFrame, type ServerMessage, type Session } from '@ledge/protocol';
type TaskCmd = Extract<ClientMessage, { type: 'task.cmd' }>;
type TaskResult = Extract<ServerMessage, { type: 'task.result' }>;
import { createTasks, type Tasks, type TaskWire } from '../src/daemon/tasks.js';
import { Store } from '../src/daemon/store.js';
import { createMailbox, type Mailbox } from '../src/daemon/mailbox.js';
import { createHub, type Hub } from '../src/daemon/remote/hub.js';
import { createPeerState, type PeerState } from '../src/daemon/remote/state.js';
import { createOutbox } from '../src/daemon/remote/outbox.js';
import { createSeen } from '../src/daemon/remote/seen.js';
import type { AttemptHandlers, Classified, Hello, PeerChannel } from '../src/daemon/remote/link.js';

export const T0 = '2026-12-02T20:00:00.000Z';
export const flush = async () => { for (let i = 0; i < 10; i++) await new Promise(r => setTimeout(r, 0)); };
export const mk = (id: string, name: string, extra: Partial<Session> = {}): Session => ({ id, name, tool: 'claude', cwd: '/w/ledge', project: 'ledge', title: name,
  tmuxSession: `ledge-${id}`, state: 'idle', helpers: [], startedAt: T0, lastActivityAt: T0, source: 'launcher', ...extra });
export const msg = (from: string, to: string, text = 'bonjour', rid = `r-${Math.random()}`) => ({ type: 'session.message' as const, rid, from, to, text });

/** A fake `/peer` WebSocket: what the hub's acceptInbound sees on the declared side. */
class FakeWs extends EventEmitter {
  readyState = 1; readonly OPEN = 1; out: (data: string) => void = () => {};
  send(data: string) { if (this.readyState === 1) this.out(data); }
  close() { if (this.readyState !== 1) return; this.readyState = 3; this.emit('close', 1000); }
  terminate() { this.close(); }
}

export type Side = { hub: Hub; store: Store; box: Mailbox; typed: Array<[string, string]>; state: PeerState; answer: () => Promise<string | null>; tasks: Tasks;
  /** Names that are OpenRig seats on this machine. */
  seats: Set<string> };
const hubs: Hub[] = [];
afterEach(() => { for (const h of hubs.splice(0)) h.stop(); });

export let clock = T0;
/** Moves the clock both daemons read. */
export const setClock = (at: string) => { clock = at; };
export function side(hostname: string, o: { attempt?: (alias: string, hello: Hello, h: AttemptHandlers) => { stop(): void }; timers?: Array<() => void>; flushLocal?: () => Promise<void> } = {}): Side {
  const dir = mkdtempSync(join(tmpdir(), `hub-${hostname}-`));
  const store = new Store({ journalPath: join(dir, 'j.json') });
  const typed: Array<[string, string]> = [];
  const state = createPeerState({ idFile: join(dir, 'daemon-id'), hostname, now: () => clock });
  let hub: Hub | undefined;
  const s = { answer: async () => null as string | null } as Side;
  const box = createMailbox({ store, typing: new Set(), now: () => clock, sent: { record() {}, mark() {} },
    replyTo: (id, text) => { typed.push([id, text]); return s.answer(); }, remoteFailed: (m, r) => hub!.remoteFailed(m, r) });
  // The tasks as the server wires them: their changes go out by the hub, a give from there is a task here unless its name
  // is an OpenRig seat (D7).
  const wire: { current?: TaskWire } = {};
  const tasks = createTasks({ store, mailbox: box, now: () => clock, wire });
  const seats = new Set<string>();
  hub = createHub({ state, outbox: createOutbox({ now: () => clock }), seen: createSeen({ now: () => clock }), version: '0.73.0', store, now: () => clock,
    deliver: async (m, remote) => box.submit(m, { remote }), notify: (t, text, rid) => box.notify(t, text, rid), sent: { record() {}, mark() {} },
    flushLocal: o.flushLocal ?? (async () => {}), ackWaitMs: 200, directoryMs: 1, expireEveryMs: 10, ...(o.attempt ? { attempt: o.attempt } : {}),
    setTimer: fn => { o.timers?.push(fn); return 1; }, clearTimer: () => {},
    // As the server's, which first asks OpenRig whether the name is a seat: the task is made a turn later.
    tasks, deliverTask: async t => { await new Promise(r => setTimeout(r, 0)); return seats.has(t.to) ? { reason: PEER_TEXT.task_seat_remote.fr(), code: 'task_seat_remote' } : tasks.receive(t); } });
  wire.current = hub.wire;
  hubs.push(hub);
  return Object.assign(s, { hub, store, box, typed, state, tasks, seats });
}

/** `ledge task …` as the server routes it: a give to `<machine>:<name>` goes by the hub, the rest to the tasks here. */
export async function task(s: Side, cmd: Omit<TaskCmd, 'type' | 'rid'> & { rid?: string }): Promise<TaskResult> {
  const full = { type: 'task.cmd' as const, rid: cmd.rid ?? `t-${Math.random()}`, ...cmd } as TaskCmd;
  if (full.op === 'give' && full.to) {
    const a = s.hub.address(full.to);
    if (a?.kind === 'remote') return a.give(full);
    if (a?.kind === 'refused') { const r = a.ack(full.rid); return { type: 'task.result', rid: full.rid, reason: r.reason ?? 'refusée', ...(r.code ? { code: r.code } : {}) }; }
    if (a?.kind === 'local') return s.tasks.run({ ...full, to: a.to });
  }
  return s.tasks.run(full);
}

/** PC declares VM (entry `vm`, label `VM`); the link runs in memory while `up` says so, and `drop` loses frames. */
export function pair(o: { vmHost?: string; flushLocal?: () => Promise<void> } = {}) {
  clock = T0;
  const net = { up: true, dropAcksFromVm: 0, dropItemsFromVm: 0, timers: [] as Array<() => void>, ws: undefined as FakeWs | undefined, failWith: undefined as Classified | undefined };
  let vm: Side = side(o.vmHost ?? 'VM', { flushLocal: o.flushLocal });
  const pc = side('PC', { timers: net.timers, attempt: (_alias, hello, h) => {
    if (!net.up) { queueMicrotask(() => h.failed(net.failWith ?? { state: 'unreachable' })); return { stop() {} }; }
    const ws = new FakeWs(); net.ws = ws;
    let linked = false;
    const channel: PeerChannel = { send: f => { if (ws.readyState === 1) ws.emit('message', Buffer.from(JSON.stringify(f))); }, close: () => { ws.close(); } };
    ws.out = data => {
      const f = JSON.parse(data) as PeerFrame;
      if (!linked) { if (f.type === 'peer.welcome') { linked = true; h.linked(f, channel); } else h.failed({ state: 'broken' }); return; }
      if (f.type === 'peer.ack' && net.dropAcksFromVm > 0) { net.dropAcksFromVm--; return; }
      if (f.type === 'peer.item' && net.dropItemsFromVm > 0) { net.dropItemsFromVm--; return; }
      h.frame(f);
    };
    ws.on('close', () => { if (linked) h.closed('gone'); });
    vm.hub.accept(ws as unknown as WebSocket);
    queueMicrotask(() => ws.emit('message', Buffer.from(JSON.stringify(hello))));
    return { stop: () => ws.close() };
  } });
  const machines: Machine[] = [{ id: 'local', label: 'Local' }, { id: 'vm', label: 'VM', ssh: 'vm' }];
  pc.store.upsert(mk('c1', 'Nova')); pc.store.upsert(mk('p1', 'Pim'));
  vm.store.upsert(mk('o1', 'Otto')); vm.store.upsert(mk('v2', 'Vic'));
  pc.hub.machinesChanged(machines);
  return { pc, get vm() { return vm; }, set vm(v: Side) { vm = v; }, net, machines,
    /** Takes the link down (the VM's daemon restarting, or the network). */
    down() { net.up = false; net.ws?.close(); },
    /** Brings it back: the supervisor's next try. */
    async up() { net.up = true; net.timers.splice(0).forEach(fn => fn()); await flush(); },
    async retry() { net.timers.splice(0).forEach(fn => fn()); await flush(); } };
}
export async function send(s: Side, from: string, to: string, text?: string, rid?: string): Promise<MessageAck> {
  const m = msg(from, to, text, rid);
  const a = s.hub.address(m.to);
  if (!a) return s.box.submit(m);
  if (a.kind === 'local') return s.box.submit({ ...m, to: a.to });
  if (a.kind === 'refused') return a.ack(m.rid);
  return a.send(m);
}

