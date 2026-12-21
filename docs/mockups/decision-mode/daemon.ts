import type { Session, ThreadItem } from '@ledge/protocol';
import type { ModeInfo } from './ModeChip';

/* Issue #64's mockup: the daemon, simulated in the page (a WebSocket that answers what the IDE asks with this file's
   fixtures; nothing leaves the page), in the shapes of apps/desktop/e2e/daemon.ts. All names and texts are made up.
   - Rex (Claude, Manuel): every kind of decision card.
   - Mila (Claude, Plan): a change of mode, a plan sent back, then approved.
   - Ivo (Claude, Auto): « Autoriser et passer en mode auto » (#159), then the line of the change and auto mode at work.
   - Nova (Codex): its mode is read, not changed from Ledge. */

const lang = new URLSearchParams(location.search).get('lang') === 'en' ? 'en' : 'fr';
const fr = lang === 'fr';
const T0 = Date.now();
const at = (s: number) => new Date(T0 + s * 1000).toISOString();
const inMin = (m: number) => new Date(Date.now() + m * 60_000).toISOString();
const ctx = (used: number) => ({ used, window: 200_000, at: at(0) });
const session = (id: string, extra: Partial<Session>): Session =>
  ({ id, name: id, tool: 'claude', cwd: '/w/ledge', project: 'ledge', title: id, tmuxSession: `ledge-${id}`, state: 'idle', helpers: [], startedAt: at(-7200), lastActivityAt: at(-60), source: 'launcher', ...extra }) as Session;

const sessions: Session[] = [
  session('rex', { name: 'Rex', branch: 'fix/relay-push', model: 'claude-opus-5-5', effort: 'high', context: ctx(62_000), topic: fr ? 'Relancer les notifications perdues' : 'Retry the lost notifications' }),
  session('mila', { name: 'Mila', branch: 'feat/retry-queue', model: 'claude-sonnet-5-5', context: ctx(31_000), topic: fr ? 'File de nouvelles tentatives' : 'Retry queue' }),
  session('ivo', { name: 'Ivo', branch: 'chore/deps', model: 'claude-opus-5-5', context: ctx(88_000), topic: fr ? 'Mettre à jour les dépendances du relais' : 'Update the relay’s dependencies' }),
  session('nova', { name: 'Nova', tool: 'codex', branch: 'feat/export-csv', model: 'gpt-5.5-codex', context: ctx(40_000), topic: fr ? 'Export CSV des appareils' : 'Devices CSV export' })
] as Session[];

/** What the daemon would say of each session's mode (lot 2 of the issue: a field on the session). */
(window as unknown as { __mockModes: Record<string, ModeInfo> }).__mockModes = {
  rex: { mode: 'manual', changeable: true }, mila: { mode: 'plan', changeable: true }, ivo: { mode: 'auto', changeable: true }, nova: { mode: 'manual', changeable: false }
};

const PC = { kind: 'pc' } as const;
const PHONE = { kind: 'device', id: 'd1', name: fr ? 'iPhone de Sam' : 'Sam’s iPhone' } as const;
const tool = (id: string, s: number, turn: number, name: string, label: string, extra: Record<string, unknown> = {}): ThreadItem =>
  ({ kind: 'tool', id, at: at(s), turn, tool: name, label, status: 'success', files: [], ...extra }) as ThreadItem;
const prompt = (id: string, s: number, turn: number, text: string): ThreadItem => ({ kind: 'prompt', id, at: at(s), turn, text }) as ThreadItem;
const reply = (id: string, s: number, turn: number, text: string): ThreadItem => ({ kind: 'reply', id, at: at(s), turn, text }) as ThreadItem;
const decided = (id: string, s: number, turn: number, name: string, text: string, extra: Record<string, unknown>): ThreadItem =>
  ({ kind: 'permission', id, at: at(s), turn, tool: name, text, ...extra }) as ThreadItem;
/** A change of mode (the mockup's marker; in the app, an item of its own). */
const mode = (id: string, s: number, turn: number, m: string, by: string): ThreadItem =>
  ({ kind: 'notice', id, at: at(s), turn, notice: 'other', text: `__mode:${m}:${by}` }) as ThreadItem;

const LONG = 'pnpm --filter @paradow/ledge-relay exec vitest run test/push/retry.test.ts test/push/send.test.ts test/push/subscriptions.test.ts --reporter verbose --coverage';
const PLAN = (title: string) => `# ${title}\n\n1. Ajouter la table retries\n2. Planifier trois essais\n3. Tester`;

const threads: Record<string, ThreadItem[]> = {
  rex: [
    prompt('p1', -2400, 1, fr ? 'Les notifications perdues pendant une coupure du relais ne repartent jamais. Trouve pourquoi et corrige, avec un test.' : 'Notifications lost while the relay is down never go out again. Find out why and fix it, with a test.'),
    tool('t1', -2390, 1, 'Grep', 'deliveries', { durationMs: 300 }),
    decided('d1', -2380, 1, 'Bash', 'git fetch origin main', { decision: 'always', by: PHONE }),
    tool('t2', -2375, 1, 'Bash', 'git fetch origin main', { durationMs: 1200 }),
    decided('d2', -2300, 1, 'Edit', 'apps/relay/src/push/send.ts', { decision: 'always', by: PC }),
    tool('t3', -2295, 1, 'Edit', '/w/ledge/apps/relay/src/push/send.ts', { durationMs: 200 }),
    decided('d3', -2200, 1, 'Bash', 'rm -rf apps/relay/dist', { decision: 'deny', by: PC, reason: `__note:${fr ? 'Ne supprime pas dist : le relais de test s’en sert. Relance seulement le build.' : 'Don’t delete dist: the test relay uses it. Just rerun the build.'}` }),
    decided('d4', -2100, 1, 'Bash', 'pnpm install', { decision: 'unknown' }),
    tool('t4', -2095, 1, 'Bash', 'pnpm install', { durationMs: 9000 }),
    decided('d5', -2000, 1, 'Bash', LONG, { decision: 'accept', by: PC }),
    tool('t5', -1995, 1, 'Bash', LONG, { durationMs: 21000 }),
    reply('r1', -1950, 1, fr ? 'Un envoi en échec était marqué comme remis. Il reste maintenant en file ; les 18 tests du relais passent.' : 'A failed send was marked as delivered. It now stays queued; the relay’s 18 tests pass.')
  ],
  mila: [
    prompt('m1', -1500, 1, fr ? 'Ajoute une file de nouvelles tentatives pour les envois en échec. Propose-moi d’abord un plan.' : 'Add a retry queue for failed sends. Propose a plan first.'),
    mode('m2', -1495, 1, 'plan', 'pc'),
    tool('m3', -1490, 1, 'Read', '/w/ledge/apps/relay/src/push/send.ts', { durationMs: 200 }),
    decided('m4', -1400, 1, 'ExitPlanMode', PLAN(fr ? 'File de nouvelles tentatives' : 'Retry queue'), { decision: 'deny', by: PC, reason: `__note:${fr ? 'Garde les essais en mémoire, pas de nouvelle table.' : 'Keep the attempts in memory, no new table.'}` }),
    decided('m5', -1200, 1, 'ExitPlanMode', PLAN(fr ? 'File de nouvelles tentatives en mémoire' : 'In-memory retry queue'), { decision: 'accept', by: PHONE }),
    mode('m6', -1199, 1, 'manual', PHONE.name),
    tool('m7', -1190, 1, 'Write', '/w/ledge/apps/relay/src/push/retry.ts', { durationMs: 200 }),
    mode('m8', -900, 2, 'plan', 'terminal'),
    reply('m9', -880, 2, fr ? 'La file est en place. Je repasse en plan pour la suite, comme demandé.' : 'The queue is in. Back to planning for what comes next, as asked.')
  ],
  ivo: [
    prompt('i1', -1500, 1, fr ? 'Mets à jour les dépendances mineures du relais et vérifie que tout passe.' : 'Update the relay’s minor dependencies and check everything passes.'),
    tool('i2', -1490, 1, 'Read', '/w/ledge/apps/relay/package.json', { durationMs: 200 }),
    decided('i3', -1480, 1, 'Bash', 'pnpm --filter @paradow/ledge-relay up', { decision: 'accept', toAuto: true, by: PC }),
    mode('i4', -1480, 1, 'auto', 'pc'),
    tool('i5', -1470, 1, 'Bash', 'pnpm --filter @paradow/ledge-relay up', { durationMs: 14000 }),
    tool('i6', -1450, 1, 'Bash', 'pnpm --filter @paradow/ledge-relay test', { durationMs: 41000 }),
    decided('i7', -1390, 1, 'Bash', 'git push --force origin chore/deps', { decision: 'deny', auto: true, reason: fr ? 'pousser en force réécrit l’historique partagé' : 'a force push rewrites shared history' }),
    reply('i8', -1330, 1, fr ? 'Les 9 dépendances mineures sont à jour et les 216 tests passent. Le mode auto a refusé le `push --force` : je n’ai rien poussé.' : 'The 9 minor dependencies are up to date and the 216 tests pass. Auto mode refused the `push --force`: nothing was pushed.')
  ],
  nova: [
    prompt('n1', -900, 1, fr ? 'Ajoute un export CSV de la liste des appareils.' : 'Add a CSV export of the device list.'),
    decided('n2', -880, 1, 'shell', 'pnpm --filter @ledge/mobile test', { decision: 'always', by: PC }),
    tool('n3', -870, 1, 'shell', 'pnpm --filter @ledge/mobile test', { durationMs: 30000 }),
    reply('n4', -820, 1, fr ? 'L’export est prêt, avec ses tests.' : 'The export is ready, with its tests.')
  ]
};

const snapshot = () => ({ type: 'snapshot', sessions, launcher: ['ledge'], daemon: { version: '0.80.0', install: 'npm', systemd: true, routing: true, aside: true } });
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
