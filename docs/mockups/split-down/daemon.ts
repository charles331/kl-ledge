import type { Session, ThreadItem } from '@ledge/protocol';

/* « Diviser en bas »'s mockup: the daemon, simulated in the page (a WebSocket that answers what Desktop asks; nothing leaves the
   page), in the shapes of apps/desktop/e2e/daemon.ts. Three sessions with a short thread each. All names and texts are made up. */

const fr = new URLSearchParams(location.search).get('lang') !== 'en';
const T0 = Date.now();
const at = (s: number) => new Date(T0 + s * 1000).toISOString();

const session = (id: string, extra: Partial<Session>): Session =>
  ({ id, name: id, tool: 'claude', cwd: '/home/sam/atlas', project: 'atlas', title: id, tmuxSession: `ledge-${id}`, state: 'idle', helpers: [], startedAt: at(-5400), lastActivityAt: at(-90), source: 'launcher', ...extra }) as Session;

const sessions: Session[] = [
  session('rex', { name: 'Rex', branch: 'feat/export', topic: fr ? 'Export des factures en CSV' : 'Export invoices as CSV', state: 'working' }),
  session('ivo', { name: 'Ivo', tool: 'codex', cwd: '/home/sam/portail', project: 'portail', topic: fr ? 'Relire la page de connexion' : 'Review the sign-in page' }),
  session('mila', { name: 'Mila', branch: 'fix/totals', topic: fr ? 'Arrondi des totaux' : 'Rounding of the totals' })
];
const thread = (p: string, tools: [string, string][]): ThreadItem[] => [
  { kind: 'prompt', id: 'p1', at: at(-600), turn: 1, text: p },
  ...tools.map(([tool, label], i) => ({ kind: 'tool', id: `t${i}`, at: at(-590 + i * 20), turn: 1, tool, label, status: 'success', files: [], durationMs: 300 }))
] as ThreadItem[];
const threads: Record<string, ThreadItem[]> = {
  rex: thread(fr ? 'Ajoute un export CSV des factures, avec un test.' : 'Add a CSV export of the invoices, with a test.', [['Read', 'src/invoices.ts'], ['Edit', 'src/export.ts'], ['Bash', 'npm test -- export']]),
  ivo: thread(fr ? 'Relis la page de connexion et liste ce qui manque.' : 'Review the sign-in page and list what is missing.', [['Read', 'src/pages/signin.tsx'], ['Grep', 'aria-label']]),
  mila: thread(fr ? 'Les totaux sont arrondis deux fois : corrige.' : 'The totals are rounded twice: fix it.', [['Read', 'src/totals.ts'], ['Edit', 'src/totals.ts']])
};

const daemon = { version: '0.86.0', install: 'npm', systemd: true, routing: true, aside: true, ping: true };
const projects = { projects: [
  { id: 'atlas', name: 'atlas', color: 'blue', description: '', repos: [{ machine: 'local', path: '/home/sam/atlas' }] },
  { id: 'portail', name: 'portail', color: 'green', description: '', repos: [{ machine: 'local', path: '/home/sam/portail' }] }
], rules: [] };

type Msg = Record<string, any>;
class FakeSocket {
  readyState = 0;
  onopen: (() => void) | null = null; onmessage: ((e: { data: string }) => void) | null = null; onclose: (() => void) | null = null; onerror: (() => void) | null = null;
  constructor(readonly url: string) {
    const local = /127\.0\.0\.1:47831\/?$/.test(url);
    setTimeout(() => {
      if (!local) { this.readyState = 3; this.onclose?.(); return; }
      this.readyState = 1; this.onopen?.();
      this.push({ type: 'snapshot', sessions, launcher: [], daemon });
      this.push({ type: 'machines', machines: [{ id: 'local', label: 'WSL' }] }); this.push({ type: 'projects', projects });
      this.push({ type: 'island', prefs: null });
    }, 0);
  }
  push(m: Msg) { queueMicrotask(() => { if (this.readyState === 1) this.onmessage?.({ data: JSON.stringify(m) }); }); }
  send(data: string) {
    let m: Msg; try { m = JSON.parse(data); } catch { return; }
    if (m.type === 'ping') this.push({ type: 'pong', requestId: m.requestId });
    if (m.type === 'session.thread' && threads[m.id]) this.push({ type: 'session.thread', id: m.id, items: threads[m.id] });
    if (m.type === 'models.list') this.push({ type: 'models.listing', requestId: m.requestId, tool: m.tool, models: [] });
    if (m.type === 'session.commands') this.push({ type: 'session.commands.listing', requestId: m.requestId, id: m.id, tool: 'claude', commands: [] });
    if (m.type === 'openrig.status') this.push({ type: 'openrig.state', requestId: m.requestId, state: { installed: false, daemon: { state: 'stopped' }, kernel: { state: 'stopped' }, rigs: [], at: at(0) } });
  }
  close() { this.readyState = 3; }
}
(globalThis as unknown as { WebSocket: unknown }).WebSocket = FakeSocket;
