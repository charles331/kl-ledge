import type { Session, ThreadItem } from '@ledge/protocol';
import { SAMPLES } from './words';
import { topicSource } from './paste';
import { cleanTopic } from '@ledge/protocol';

/* The pasted text mockup: the daemon, simulated in the page (a WebSocket that answers what the IDE asks with this file's
   fixtures; nothing leaves the page), in the shapes of apps/desktop/e2e/daemon.ts. Rex is a Claude Code session whose
   prompts carry pastes as Claude Code writes them; Mila's first prompt is only a paste, which gives her topic. */

const lang = new URLSearchParams(location.search).get('lang') === 'en' ? 'en' : 'fr';
const S = SAMPLES[lang];
const T0 = Date.now();
const at = (s: number) => new Date(T0 + s * 1000).toISOString();
const inMin = (m: number) => new Date(Date.now() + m * 60_000).toISOString();
const session = (id: string, extra: Partial<Session>): Session =>
  ({ id, name: id, tool: 'claude', cwd: '/w/ledge', project: 'ledge', title: id, tmuxSession: `ledge-${id}`, state: 'idle', helpers: [], startedAt: at(-7200), lastActivityAt: at(-60), source: 'launcher', ...extra }) as Session;

const sessions: Session[] = [
  session('rex', { name: 'Rex', branch: 'fix/relay-push', model: 'claude-opus-5-5', effort: 'high', context: { used: 48_000, window: 200_000, at: at(0) }, topic: cleanTopic(topicSource(S.short)) }),
  session('mila', { name: 'Mila', project: 'ledge', branch: 'main', model: 'claude-sonnet-5-5', topic: cleanTopic(topicSource(S.mila)) })
] as Session[];

const R = '/w/ledge/apps/relay/';
const tool = (id: string, s: number, turn: number, name: string, label: string, extra: Record<string, unknown> = {}): ThreadItem =>
  ({ kind: 'tool', id, at: at(s), turn, tool: name, label, status: 'success', files: [], ...extra }) as ThreadItem;
const prompt = (id: string, s: number, turn: number, text: string): ThreadItem => ({ kind: 'prompt', id, at: at(s), turn, text }) as ThreadItem;
const reply = (id: string, s: number, turn: number, text: string): ThreadItem => ({ kind: 'reply', id, at: at(s), turn, text }) as ThreadItem;

const threads: Record<string, ThreadItem[]> = {
  rex: [
    prompt('p1', -2400, 1, S.short),
    tool('t1', -2390, 1, 'Grep', "@ledge/seal/box", { durationMs: 300 }),
    tool('t2', -2380, 1, 'Read', '/w/ledge/packages/seal/package.json', { durationMs: 200 }),
    reply('r1', -2370, 1, S.shortReply),
    prompt('p2', -1800, 2, S.long),
    tool('t3', -1790, 2, 'Read', R + 'src/push/subscriptions.ts', { durationMs: 300 }),
    tool('t4', -1780, 2, 'Grep', 'deliveries_subscription_fk', { durationMs: 200 }),
    reply('r2', -1770, 2, S.longReply),
    prompt('p3', -1200, 3, S.several),
    tool('t5', -1190, 3, 'Read', R + 'src/schema/device.ts', { durationMs: 200 }),
    reply('r3', -1180, 3, S.severalReply),
    prompt('p4', -600, 4, S.only),
    tool('t6', -590, 4, 'Grep', 'TOKEN_TTL', { durationMs: 200 }),
    reply('r4', -580, 4, S.onlyReply)
  ],
  mila: [
    prompt('m1', -900, 1, S.mila),
    reply('m2', -880, 1, lang === 'fr' ? 'Bien reçu. Par quoi veux-tu commencer ?' : 'Got it. Where do you want to start?'),
    // A prompt that is only a blank paste (row ae14171d): the block keeps its label, « Collé · vide ».
    prompt('m3', -300, 2, S.blank),
    reply('m4', -290, 2, S.blankReply)
  ]
};

const snapshot = () => ({ type: 'snapshot', sessions, launcher: ['ledge'], daemon: { version: '0.74.0', install: 'npm', systemd: true, routing: true, aside: true } });
const projects = { projects: [{ id: 'ledge', name: 'ledge', color: 'blue', description: '', repos: [{ machine: 'local', path: '/w/ledge' }] }], rules: [] };
const usage = { harnesses: [
  { harness: 'claude', account: 'a1b2c3d4e5f6', status: 'ok', readAt: inMin(-1), windows: [{ kind: 'five_hour', pct: 34, resetsAt: inMin(65) }, { kind: 'seven_day', pct: 41, resetsAt: inMin(4000) }] }
], alerts: [], prefs: { alert: 0.8 } };

type Msg = Record<string, any>;
class FakeSocket {
  readyState = 0;
  onopen: (() => void) | null = null; onmessage: ((e: { data: string }) => void) | null = null; onclose: (() => void) | null = null; onerror: (() => void) | null = null;
  constructor(readonly url: string) {
    const local = /127\.0\.0\.1:47831\/?$/.test(url);
    setTimeout(() => {
      if (!local) { this.readyState = 3; this.onclose?.(); return; }
      this.readyState = 1; this.onopen?.();
      this.push(snapshot()); this.push({ type: 'machines', machines: [{ id: 'local', label: 'WSL' }] }); this.push({ type: 'projects', projects });
      this.push({ type: 'island', prefs: null }); this.push({ type: 'usage.state', ...usage });
    }, 0);
  }
  push(m: Msg) { queueMicrotask(() => { if (this.readyState === 1) this.onmessage?.({ data: JSON.stringify(m) }); }); }
  send(data: string) {
    let m: Msg; try { m = JSON.parse(data); } catch { return; }
    if (m.type === 'ping') this.push({ type: 'pong', requestId: m.requestId });
    if (m.type === 'session.thread' && threads[m.id]) this.push({ type: 'session.thread', id: m.id, items: threads[m.id] });
    if (m.type === 'term.watch') this.push({ type: 'term.opened', id: m.id, cols: m.cols, rows: m.rows, screen: `${m.id} $ `, cursor: { x: m.id.length + 3, y: 0 } });
    if (m.type === 'models.list') this.push({ type: 'models.listing', requestId: m.requestId, tool: m.tool, models: [] });
    if (m.type === 'session.commands') this.push({ type: 'session.commands.listing', requestId: m.requestId, id: m.id, tool: 'claude', commands: [] });
    if (m.type === 'repos.info') this.push({ type: 'repos.info', requestId: m.requestId, repos: m.paths.map((path: string) => ({ path, exists: true, branch: 'main' })) });
    if (m.type === 'chat.history') this.push({ type: 'chat.history', turns: [] });
  }
  close() { this.readyState = 3; }
}
(globalThis as unknown as { WebSocket: unknown }).WebSocket = FakeSocket;

const enc = new TextEncoder();
const w = window as unknown as Record<string, unknown>;
w.__ledgeShells = { wsl: 'Ubuntu', powershell: false, cmd: false, gitBash: false };
w.__ledgeFakePty = { open: async (_argv: string[], _size: unknown, on: { data: (d: Uint8Array) => void }) => {
  queueMicrotask(() => on.data(enc.encode('\x1b[32m$\x1b[0m ')));
  return { write: (d: string) => on.data(enc.encode(d)), resize: () => {}, close: () => {} };
} };
