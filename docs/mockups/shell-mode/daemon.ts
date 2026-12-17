import type { Session, ThreadItem } from '@ledge/protocol';

/* The shell mode mockup: the daemon, simulated in the page (a WebSocket that answers what the IDE asks with this file's
   fixtures; nothing leaves the page), in the shapes of apps/desktop/e2e/daemon.ts. Rex is a Claude Code session, Echo a
   Codex one: both have a shell mode (« ! »), and the commands the person ran there sit in their threads. A « !… » sent from
   the mockup's field runs for show: its row comes in running, then ends with a canned output. */

const T0 = Date.now();
const at = (s: number) => new Date(T0 + s * 1000).toISOString();
const inMin = (m: number) => new Date(Date.now() + m * 60_000).toISOString();
const session = (id: string, extra: Partial<Session>): Session =>
  ({ id, name: id, tool: 'claude', cwd: '/w/ledge', project: 'ledge', title: id, tmuxSession: `ledge-${id}`, state: 'idle', helpers: [], startedAt: at(-7200), lastActivityAt: at(-60), source: 'launcher', ...extra }) as Session;

const echoWorking = new URLSearchParams(location.search).get('echo') === 'run';
const sessions: Session[] = [
  session('rex', { name: 'Rex', branch: 'feat/shell-mode', model: 'claude-opus-5-5', effort: 'high', context: { used: 62_000, window: 200_000, at: at(0) }, topic: 'Typecheck du desktop' }),
  session('echo', { name: 'Echo', tool: 'codex', project: 'synapse', cwd: '/w/synapse', state: echoWorking ? 'working' : 'idle', branch: 'test/notifications', model: 'gpt-6.1', topic: 'Tests des notifications' })
] as Session[];

const D = '/w/ledge/apps/desktop/';
const SYN = '/w/synapse/';
const tool = (id: string, s: number, turn: number, name: string, label: string, extra: Record<string, unknown> = {}): ThreadItem =>
  ({ kind: 'tool', id, at: at(s), turn, tool: name, label, status: 'success', files: [], ...extra }) as ThreadItem;
const shell = (id: string, s: number, turn: number, command: string, extra: Record<string, unknown> = {}): ThreadItem =>
  ({ kind: 'shell', id, at: at(s), turn, command, status: 'success', ...extra }) as ThreadItem;

const TESTS = [
  '> desktop@0.73.4 test /w/ledge/apps/desktop', '> vitest run reply', '',
  ' ✓ test/reply.test.tsx > the field sends what is typed', ' ✓ test/reply.test.tsx > a refused send gives its text back',
  ' ✓ test/reply.test.tsx > « /btw » turns the field into an aside', ' ✓ test/reply.test.tsx > « ! » turns the field into a shell command',
  ' ✓ test/reply.test.tsx > the shell mode waits for a request to close', ' ✓ test/reply.test.tsx > Codex takes « ! » too',
  ' ✓ test/reply-images.test.tsx > the chips go with the text', ' ✓ test/reply-images.test.tsx > a dialog keeps the images back',
  ' ✓ test/reply-slash.test.tsx > the list opens on « / »', ' ✓ test/reply-slash.test.tsx > a blocked command does not go', '',
  ' Test Files  3 passed (3)', '      Tests  11 passed (11)', '   Start at  10:41:52', '   Duration  14.21s'
].join('\n');

const threads: Record<string, ThreadItem[]> = {
  rex: [
    { kind: 'prompt', id: 'p1', at: at(-1500), turn: 1, text: 'Le typecheck du desktop casse depuis le dernier merge. Regarde.' },
    tool('t1', -1490, 1, 'Bash', 'pnpm --filter desktop typecheck', { durationMs: 7100, status: 'failed', error: 'src/session/Reply.tsx(98,9): error TS2304' }),
    tool('t2', -1480, 1, 'Read', D + 'src/session/Reply.tsx', { durationMs: 300 }),
    tool('t3', -1470, 1, 'Edit', D + 'src/session/Reply.tsx', { durationMs: 200, files: [{ path: D + 'src/session/Reply.tsx', change: 'edit', diff: '- const btw = ide && takesAsides;\n+ const btw = ide && takesAsides && canAct;' }] }),
    tool('t4', -1460, 1, 'Bash', 'pnpm --filter desktop typecheck', { durationMs: 6800 }),
    { kind: 'reply', id: 'r1', at: at(-1455), turn: 1, text: 'Le typecheck repasse : `btw` lisait `canAct` avant sa déclaration. Je n\'ai rien commité.' },

    shell('s1', -1200, 2, 'git status --short', { durationMs: 40, output: ' M apps/desktop/src/session/Reply.tsx\n M apps/desktop/src/i18n/fr.ts\n?? apps/desktop/test/reply-shell.test.tsx' }),
    // Claude gives no exit code and puts stderr in stdout (Guillaume's 1a, 2026-12-17): its card never says it failed.
    shell('s2', -1100, 3, 'pnpm --filter desktop typecheck', { durationMs: 6900,
      output: '> desktop@0.73.4 typecheck /w/ledge/apps/desktop\n> tsc --noEmit\n\ntest/reply-shell.test.tsx(14,22): error TS2345: Argument of type \'"!ls"\' is not assignable to parameter of type \'Draft\'.\n ELIFECYCLE  Command failed with exit code 2.' }),

    { kind: 'prompt', id: 'p4', at: at(-1000), turn: 4, text: 'Regarde l\'erreur du typecheck juste au-dessus.' },
    tool('t5', -995, 4, 'Read', D + 'test/reply-shell.test.tsx', { durationMs: 300 }),
    tool('t6', -990, 4, 'Edit', D + 'test/reply-shell.test.tsx', { durationMs: 200, files: [{ path: D + 'test/reply-shell.test.tsx', change: 'edit', diff: '- type(\'!ls\');\n+ type(draft(\'!ls\'));' }] }),
    { kind: 'reply', id: 'r4', at: at(-985), turn: 4, text: 'Le test passait une chaîne là où `type` attend un `Draft`. C\'est corrigé ; relance le typecheck quand tu veux.' },

    shell('s5', -300, 5, 'pnpm --filter desktop test reply', { durationMs: 14_200, output: TESTS })
  ],
  echo: [
    { kind: 'prompt', id: 'e1', at: at(-900), turn: 1, text: 'Écris les tests des notifications du relais.' },
    tool('e2', -880, 1, 'shell', 'rg -n notify src/relay', { durationMs: 400 }),
    tool('e3', -860, 1, 'apply_patch', SYN + 'test/notify.test.ts', { durationMs: 300, files: [{ path: SYN + 'test/notify.test.ts', change: 'add', diff: '+test' }] }),
    { kind: 'reply', id: 'e4', at: at(-850), turn: 1, text: 'Les tests sont écrits dans `test/notify.test.ts` : un envoi, un relais coupé, un abonnement expiré.' },
    shell('e5', -400, 2, 'ls test', { durationMs: 20, exitCode: 0, output: 'notify.test.ts\nrelay.test.ts\nrouting.test.ts' }),
    ...(echoWorking ? [shell('e6', -4, 3, 'pnpm test notify', { status: 'running' })] : [])
  ]
};

/** What a « !… » sent from the mockup's field prints, by its first word. */
const canned = (cmd: string): Partial<ThreadItem & { kind: 'shell' }> =>
  /^git\b/.test(cmd) ? { output: 'On branch feat/shell-mode\nnothing to commit, working tree clean', exitCode: 0 }
  : /^(pnpm|npm)\b/.test(cmd) ? { output: TESTS, exitCode: 0 }
  : /^(false|exit)\b/.test(cmd) ? { stderr: 'exit 1', exitCode: 1, status: 'failed' }
  : { output: `${cmd.split(/\s+/)[0]}: done`, exitCode: 0 };

const snapshot = () => ({ type: 'snapshot', sessions, launcher: ['ledge'], daemon: { version: '0.73.4', install: 'npm', systemd: true, routing: true, aside: true } });
const projects = { projects: [
  { id: 'ledge', name: 'ledge', color: 'blue', description: '', repos: [{ machine: 'local', path: '/w/ledge' }] },
  { id: 'synapse', name: 'synapse', color: 'green', description: '', repos: [{ machine: 'local', path: '/w/synapse' }] }
], rules: [] };
const usage = { harnesses: [
  { harness: 'claude', account: 'a1b2c3d4e5f6', status: 'ok', readAt: inMin(-1), windows: [{ kind: 'five_hour', pct: 34, resetsAt: inMin(65) }, { kind: 'seven_day', pct: 41, resetsAt: inMin(4000) }] },
  { harness: 'codex', account: null, status: 'ok', readAt: inMin(-2), windows: [{ kind: 'five_hour', pct: 22, resetsAt: inMin(170) }, { kind: 'seven_day', pct: 63, resetsAt: inMin(4000) }] }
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
    if (m.type === 'session.commands') this.push({ type: 'session.commands.listing', requestId: m.requestId, id: m.id, tool: 'claude', commands: [{ name: 'btw', description: 'Question en aparté', argumentHint: '<question>', source: 'builtin' }] });
    if (m.type === 'repos.info') this.push({ type: 'repos.info', requestId: m.requestId, repos: m.paths.map((path: string) => ({ path, exists: true, branch: 'main' })) });
    if (m.type === 'chat.history') this.push({ type: 'chat.history', turns: [] });
    // A « !… » sent from the field: its row, running, then ended. Any other text: a prompt in the thread.
    if (m.type === 'session.reply' && threads[m.id]) {
      const list = threads[m.id]!;
      const turn = (list.at(-1)?.turn ?? 0) + 1;
      const now = new Date().toISOString();
      if (typeof m.text === 'string' && m.text.startsWith('!')) {
        const command = m.text.slice(1).trim();
        const run = { kind: 'shell', id: `run-${turn}`, at: now, turn, command, status: 'running' } as ThreadItem;
        list.push(run); this.push({ type: 'session.thread.item', id: m.id, item: run });
        setTimeout(() => {
          // Codex tells the exit code; Claude does not, and puts stderr in stdout.
          const said = canned(command);
          const ended = m.id === 'echo' ? said : { output: [said.output, said.stderr].filter(Boolean).join('\n'), status: 'success' as const };
          const done = { ...run, status: 'success', durationMs: 1300, ...ended } as ThreadItem;
          list[list.length - 1] = done; this.push({ type: 'session.thread.item', id: m.id, item: done });
        }, 1300);
      } else {
        const item = { kind: 'prompt', id: `prompt-${turn}`, at: now, turn, text: m.text } as ThreadItem;
        list.push(item); this.push({ type: 'session.thread.item', id: m.id, item });
      }
    }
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
