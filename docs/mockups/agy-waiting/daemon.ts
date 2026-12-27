import type { Session, ThreadItem } from '@ledge/protocol';
import { CUT, HIDDEN, MCP_SAYS, question } from './words';
/* The daemon, simulated in the page (nothing leaves it). Nova: a permission Ledge could not read. Iris: a question. Hugo: a
   command agy cuts. Lina works: agy wrote a passing `blocked` at her start, which Ledge never showed. In a terminal, a digit
   or Enter answers, as in agy: the request leaves every screen on its own. */
const lang = (window as any).__mk.lang as 'fr' | 'en', fr = lang === 'fr';
/** The « Compléments » frame: one hidden line, and agy with no message. */
const more = (window as any).__mk.more === true;
const T0 = Date.now(), at = (s: number) => new Date(T0 + s * 1000).toISOString();
const S = (id: string, name: string, topic: string, branch: string, extra: Record<string, unknown>): Session =>
  ({ id, name, tool: 'agy', cwd: '/w/boutique', project: 'boutique', title: topic, topic, branch, model: 'gemini-neon', effort: 'medium', tmuxSession: `ledge-${id}`, helpers: [], startedAt: at(-1500), lastActivityAt: at(-60), source: 'launcher', ...extra }) as unknown as Session;
const none = { noAlways: true, noNote: true, source: 'pane' };
export const sessions: Session[] = [
  S('nova', 'Nova', fr ? 'Audit du référencement' : 'Search audit', 'feat/seo', { state: 'waiting_permission', pending: { kind: 'permission', text: more ? '' : MCP_SAYS, terminal: { why: 'unread' }, ...none } }),
  S('iris', 'Iris', fr ? 'Page de la carte' : 'Menu page', 'feat/carte', { state: 'waiting_input', pending: { kind: 'question', text: more ? '' : question(lang), terminal: { why: 'unread' }, ...none } }),
  S('hugo', 'Hugo', fr ? 'Script de fin d’année' : 'Year-end script', 'chore/annee', { state: 'waiting_permission', pending: { kind: 'permission', tool: 'Bash', text: CUT.join('\n'), terminal: { why: 'cut', hidden: more ? 1 : HIDDEN }, ...none } }),
  S('lina', 'Lina', fr ? 'Images des produits' : 'Product images', 'feat/images', { state: 'working' })
];
const p = (id: string, text: string): ThreadItem => ({ kind: 'prompt', id, at: at(-300), turn: 1, text }) as ThreadItem;
const r = (id: string, text: string): ThreadItem => ({ kind: 'reply', id, at: at(-90), turn: 1, text }) as ThreadItem;
const threads: Record<string, ThreadItem[]> = {
  nova: [p('n1', fr ? 'Vérifie quelles pages de la boutique Google ne voit pas.' : 'Check which shop pages Google does not see.'), r('n2', fr ? 'Je demande d’abord à Search Console ce qu’il sait faire.' : 'First I ask Search Console what it can do.')],
  iris: [p('i1', fr ? 'Prépare la page de la carte pour ce matin.' : 'Get the menu page ready for this morning.'), r('i2', fr ? 'Il me manque un choix pour la mettre en avant.' : 'I need one choice to feature it.')],
  hugo: [p('h1', fr ? 'Écris l’année, puis les 29 lignes de contrôle.' : 'Print the year, then the 29 check lines.'), r('h2', fr ? 'Je lance le tout en une seule commande.' : 'I run it all in one command.')],
  lina: [p('l1', fr ? 'Réduis les images trop lourdes.' : 'Shrink the images that are too heavy.'), r('l2', fr ? 'Je mesure les 48 images.' : 'I am measuring the 48 images.')]
};
const rule = '─'.repeat(78), foot = 'esc to cancel                         auto · Gemini Neon · medium · ⚑ 1 needs you';
const SCREENS: Record<string, string[]> = {
  nova: ['● Called 1 MCP tool (google-search-console/get_capabilities) (ctrl+o to expand)', '', 'MCP', rule, '', 'google-search-console/get_capabilities', '', 'Allow calling this tool?', '> 1. Yes, allow tool call', "  2. Yes, and always allow tool in this conversation", '  3. Yes, and always allow tool (Persist to settings.json)', '  4. No, deny tool call', '  5. No, and always deny tool in this conversation', '  6. No, and always deny tool (Persist to settings.json)', '', '  ↑/↓ Navigate · tab Amend', foot],
  iris: [question(lang), rule, '', `> 1. ${fr ? 'Thé' : 'Tea'}`, `  2. ${fr ? 'Café' : 'Coffee'}`, '', foot],
  hugo: ['Command', rule, '', 'Requesting permission for:', ...CUT.map(l => `   ${l}`), more ? '   ⋯ (1 line hidden)' : '   ⋯ (26 lines hidden)', '', 'Run this command?', '> 1. Yes, run command', "  2. Yes, and always allow in this conversation for commands that start with 'date'", "  3. Yes, and always allow for commands that start with 'date'", '  4. No, cancel', '', '  ↑/↓ Navigate · tab Amend · ctrl+g edit/expand command', foot],
  lina: ['● Read 48 files (ctrl+o to expand)', '', '✻ Working…']
};
const live = new Set<FakeSocket>();
const all = (m: Msg) => live.forEach(s => s.push(m));
/** The request answered in agy's terminal: agy's next state clears it on every screen. */
function settle(id: string, how: 'terminal' | 'deny' | 'hide') {
  const i = sessions.findIndex(s => s.id === id), s = sessions[i] as any; if (!s?.pending) return;
  const { pending, ...rest } = s;
  sessions[i] = { ...rest, state: how === 'hide' ? 'idle' : 'working', lastActivityAt: new Date().toISOString() };
  all({ type: 'session.updated', session: sessions[i] });
  // An unread request leaves no trace in the thread: agy does not say whether it was answered (owner's decision, 27 December).
  if (how !== 'hide' && pending.terminal.why === 'cut') {
    const item = { kind: 'permission', id: `d-${id}`, at: new Date().toISOString(), turn: 1, tool: pending.tool ?? 'agy', text: pending.text, ...(how === 'deny' ? { decision: 'deny', by: { kind: 'pc' } } : { terminal: true }) } as unknown as ThreadItem;
    threads[id]!.push(item); all({ type: 'session.thread.item', id, item });
  }
}
window.addEventListener('mk-hide', () => { const s = document.querySelector('.pending-card strong')?.textContent ?? ''; const hit = sessions.find(x => s.startsWith(x.name)); if (hit) settle(hit.id, 'hide'); });
type Msg = Record<string, any>;
const b64 = (t: string) => btoa(String.fromCharCode(...new TextEncoder().encode(t)));
class FakeSocket {
  readyState = 0; onopen: any = null; onmessage: any = null; onclose: any = null; onerror: any = null;
  constructor(readonly url: string) {
    setTimeout(() => {
      if (!/127\.0\.0\.1:47831\/?$/.test(url)) { this.readyState = 3; this.onclose?.(); return; }
      this.readyState = 1; live.add(this); this.onopen?.();
      this.push({ type: 'snapshot', sessions, launcher: ['boutique'], daemon: { version: '0.91.0', install: 'npm', systemd: true, routing: true, aside: true, terminalStream: true } });
      this.push({ type: 'machines', machines: [{ id: 'local', label: 'WSL' }] });
      this.push({ type: 'projects', projects: { projects: [{ id: 'boutique', name: 'boutique', color: 'blue', description: '', repos: [{ machine: 'local', path: '/w/boutique' }] }], rules: [] } });
      this.push({ type: 'island', prefs: null });
    }, 0);
  }
  push(m: Msg) { queueMicrotask(() => { if (this.readyState === 1) this.onmessage?.({ data: JSON.stringify(m) }); }); }
  send(data: string) {
    let m: Msg; try { m = JSON.parse(data); } catch { return; }
    if (m.type === 'ping') this.push({ type: 'pong', requestId: m.requestId });
    if (m.type === 'session.thread' && threads[m.id]) this.push({ type: 'session.thread', id: m.id, items: threads[m.id] });
    if (m.type === 'session.decide' && m.decision === 'deny') settle(m.id, 'deny');
    if (m.type === 'term.watch') this.push({ type: 'term.opened', id: m.id, cols: m.cols, rows: m.rows, screen: (SCREENS[m.id] ?? []).join('\r\n'), cursor: { x: 0, y: 0 } });
    if (m.type === 'term.input' && /[1-9\r]/.test(m.data) && (sessions.find(s => s.id === m.id) as any)?.pending) {
      this.push({ type: 'term.output', id: m.id, data: b64('\x1b[2J\x1b[H● Ran 1 tool\r\n\r\n✻ Working…') }); settle(m.id, 'terminal');
    }
    if (m.type === 'models.list') this.push({ type: 'models.listing', requestId: m.requestId, tool: m.tool, models: [] });
    if (m.type === 'session.commands') this.push({ type: 'session.commands.listing', requestId: m.requestId, id: m.id, tool: 'agy', commands: [] });
    if (m.type === 'repos.info') this.push({ type: 'repos.info', requestId: m.requestId, repos: m.paths.map((path: string) => ({ path, exists: true, branch: 'main' })) });
  }
  close() { this.readyState = 3; live.delete(this); }
}
(globalThis as any).WebSocket = FakeSocket;
(window as any).__ledgeShells = { wsl: 'Ubuntu', powershell: false, cmd: false, gitBash: false };
