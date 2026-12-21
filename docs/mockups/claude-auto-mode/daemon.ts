import type { Session, ThreadItem } from '@ledge/protocol';

/* The auto-mode mockup: the daemon, simulated in the page (a WebSocket that answers what the IDE asks with this file's
   fixtures; nothing leaves the page), in the shapes of apps/desktop/e2e/daemon.ts.
   - Rex asks for a command; Claude Code's dialog (2.1.353) offers « always » and « switch to auto mode »: both buttons.
   - Mila asks to create a file; that dialog offers « accept edits » and no auto mode: no new button.
   - Ivo chose auto mode a while ago: his thread says so, and the requests after it never reached Ledge. */

const lang = new URLSearchParams(location.search).get('lang') === 'en' ? 'en' : 'fr';
const fr = lang === 'fr';
const T0 = Date.now();
const at = (s: number) => new Date(T0 + s * 1000).toISOString();
const inMin = (m: number) => new Date(Date.now() + m * 60_000).toISOString();
const session = (id: string, extra: Partial<Session>): Session =>
  ({ id, name: id, tool: 'claude', cwd: '/w/ledge', project: 'ledge', title: id, tmuxSession: `ledge-${id}`, state: 'idle', helpers: [], startedAt: at(-7200), lastActivityAt: at(-60), source: 'launcher', ...extra }) as Session;

/** Claude Code 2.1.353's dialog for a command, as the daemon reads it on screen (paths made up). */
const BASH_OPTIONS = ['Yes', 'Yes, and always allow access to relay/ from this project', 'Yes, and switch to auto mode', 'No'];
const BASH_DETAILS = ['', '', 'auto mode handles these prompts for you', ''];
const WRITE_OPTIONS = ['Yes', 'Yes, and switch to accept edits (auto-approve file edits and common file commands) for this session (shift+tab)', 'No'];

const sessions: Session[] = [
  session('rex', { name: 'Rex', branch: 'fix/relay-push', model: 'claude-opus-5-5', effort: 'high', state: 'waiting_permission', topic: fr ? 'Relancer les notifications perdues' : 'Retry the lost notifications',
    pending: { kind: 'permission', tool: 'Bash', text: 'pnpm --filter @paradow/ledge-relay test -- push', source: 'pane', options: BASH_OPTIONS, optionDetails: BASH_DETAILS } }),
  session('mila', { name: 'Mila', branch: 'feat/retry-queue', model: 'claude-sonnet-5-5', state: 'waiting_permission', topic: fr ? 'File de nouvelles tentatives' : 'Retry queue',
    pending: { kind: 'permission', tool: 'Write', text: 'apps/relay/src/push/retry.ts', source: 'pane', options: WRITE_OPTIONS } }),
  session('ivo', { name: 'Ivo', branch: 'chore/deps', model: 'claude-opus-5-5', state: 'working', topic: fr ? 'Mettre à jour les dépendances du relais' : 'Update the relay’s dependencies' })
] as Session[];

/** The mockup's marker for « allowed and switched to auto mode » (the wire's schema drops an unknown field; the app needs one). */
export const TO_AUTO = '__to_auto_mode';
const tool = (id: string, s: number, turn: number, name: string, label: string, extra: Record<string, unknown> = {}): ThreadItem =>
  ({ kind: 'tool', id, at: at(s), turn, tool: name, label, status: 'success', files: [], ...extra }) as ThreadItem;
const prompt = (id: string, s: number, turn: number, text: string): ThreadItem => ({ kind: 'prompt', id, at: at(s), turn, text }) as ThreadItem;
const reply = (id: string, s: number, turn: number, text: string): ThreadItem => ({ kind: 'reply', id, at: at(s), turn, text }) as ThreadItem;
const decided = (id: string, s: number, turn: number, name: string, text: string, extra: Record<string, unknown>): ThreadItem =>
  ({ kind: 'permission', id, at: at(s), turn, tool: name, text, ...extra }) as ThreadItem;

const threads: Record<string, ThreadItem[]> = {
  rex: [
    prompt('p1', -900, 1, fr ? 'Les notifications perdues pendant une coupure du relais ne repartent jamais. Trouve pourquoi et corrige, avec un test.' : 'Notifications lost while the relay is down never go out again. Find out why and fix it, with a test.'),
    tool('t1', -890, 1, 'Grep', 'deliveries', { durationMs: 300 }),
    tool('t2', -880, 1, 'Read', '/w/ledge/apps/relay/src/push/send.ts', { durationMs: 200 }),
    tool('t3', -860, 1, 'Edit', '/w/ledge/apps/relay/src/push/send.ts', { durationMs: 200 }),
    reply('r1', -850, 1, fr ? 'Un envoi en échec était marqué comme remis. Je le garde maintenant en file, puis je lance les tests du relais.' : 'A failed send was marked as delivered. It now stays queued; next, the relay’s tests.')
  ],
  mila: [
    prompt('m1', -600, 1, fr ? 'Ajoute une file de nouvelles tentatives pour les envois en échec, trois essais espacés.' : 'Add a retry queue for failed sends, three spaced attempts.'),
    tool('m2', -590, 1, 'Read', '/w/ledge/apps/relay/src/push/send.ts', { durationMs: 200 }),
    reply('m3', -580, 1, fr ? 'Je crée le module de la file.' : 'Creating the queue’s module.')
  ],
  ivo: [
    prompt('i1', -1500, 1, fr ? 'Mets à jour les dépendances mineures du relais et vérifie que tout passe.' : 'Update the relay’s minor dependencies and check everything passes.'),
    tool('i2', -1490, 1, 'Read', '/w/ledge/apps/relay/package.json', { durationMs: 200 }),
    decided('i3', -1480, 1, 'Bash', 'pnpm --filter @paradow/ledge-relay up', { decision: 'accept', reason: TO_AUTO }),
    tool('i4', -1470, 1, 'Bash', 'pnpm --filter @paradow/ledge-relay up', { durationMs: 14000 }),
    tool('i5', -1450, 1, 'Bash', 'pnpm --filter @paradow/ledge-relay test', { durationMs: 41000 }),
    tool('i6', -1400, 1, 'Edit', '/w/ledge/apps/relay/src/db/pool.ts', { durationMs: 200 }),
    decided('i7', -1390, 1, 'Bash', 'git push --force origin chore/deps', { decision: 'deny', auto: true, reason: fr ? 'pousser en force réécrit l’historique partagé' : 'a force push rewrites shared history' }),
    tool('i8', -1380, 1, 'Bash', 'pnpm --filter @paradow/ledge-relay test', { durationMs: 39000 }),
    reply('i9', -1330, 1, fr ? 'Les 9 dépendances mineures sont à jour et les 216 tests passent. Le mode auto a refusé le `push --force` : je n’ai rien poussé.' : 'The 9 minor dependencies are up to date and the 216 tests pass. Auto mode refused the `push --force`: nothing was pushed.')
  ]
};

const snapshot = () => ({ type: 'snapshot', sessions, launcher: ['ledge'], daemon: { version: '0.79.2', install: 'npm', systemd: true, routing: true, aside: true } });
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
