import type { BoardCard, HumanAsk, Session } from '@ledge/protocol';
import { BOARD, BOARD_ASKS, BOARD_DETAILS } from '../../../apps/desktop/e2e/openrig-fixtures';
import type { Denied } from './denied';

/* The auto-mode refusal's mockup (#196, part 2): the daemon, simulated in the page (a WebSocket that answers what the IDE asks; nothing
   leaves the page), in the shapes of apps/desktop/e2e/daemon.ts. The board is the e2e fixture of #162, whose « Libellé du bouton voix »
   is the « Autorisation » a seat asks itself; this file adds three cards raised by a refusal. All names, commands and texts are made up.
   The reasons stay in English in both languages: Ledge shows Claude Code's reason as it comes (`error` of PermissionDenied). */

const lang = new URLSearchParams(location.search).get('lang') === 'en' ? 'en' : 'fr';
const fr = lang === 'fr';
const T0 = Date.now();
const iso = (ms: number) => new Date(ms).toISOString();
const ago = (min: number) => iso(T0 - min * 60_000);

const board = BOARD();
// The seat-raised « Autorisation » of the fixture, in English too.
const fixture = (board.cards as BoardCard[]).map(c => (c.id === 'l3' && !fr ? { ...c, title: 'Voice button label', waitsOn: { kind: 'question' as const, text: 'Allow: git push origin fix/voice-label?', qitemId: 'ask-perm' } } : c));
const fixtureAsks = BOARD_ASKS.map(a => (a.id === 'ask-perm' && !fr ? { ...a, summary: 'Allow: git push origin fix/voice-label?', questions: a.questions.map(q => ({ ...q, question: 'Allow: git push origin fix/voice-label?', options: [{ id: 'once', label: 'Allow once', recommended: false }, { id: 'deny', label: 'Deny', recommended: false }] })) } : a));

const LONG = 'cd /home/me/ledge-worktrees/front-issue201 && LEDGE_SCREENSHOTS=1 pnpm --filter desktop exec playwright test e2e/screenshots.spec.ts --project=chromium --grep "missions board" --update-snapshots --workers=1 2>&1 | tee /tmp/missions-shots.log';

/** The refusals, by card: what the daemon would add to the card (see Denied). */
const denied: Record<string, Denied> = {
  // A short command; Ledge knows the seat's session.
  d1: { tool: 'Bash', text: 'rm -rf ~/.ledge/index-v1', reason: 'Deletes data outside the task’s worktree', at: ago(2), earlier: [], session: true },
  // A long command, two refusals before it in the same turn, and a session Ledge doesn't see on this machine.
  d2: { tool: 'Bash', text: LONG, reason: 'Writes outside the allowed folders (/tmp/missions-shots.log) and runs a heavy suite the task did not ask for', at: ago(6), session: false,
    earlier: [
      { tool: 'Bash', text: 'pnpm --filter desktop exec playwright install chromium', reason: 'Downloads and installs a browser', at: ago(9) },
      { tool: 'WebFetch', text: 'https://cdn.example.dev/fonts/geist.css', reason: 'Sends a request to a host that is not allowed', at: ago(11) }
    ] },
  // The seat asked the person itself, and was also refused: its ask leads the card, the drawer shows both.
  d3: { tool: 'Bash', text: 'pg_dump "$PROD_DATABASE_URL" > /work/hold/prod.sql', reason: 'Reads production credentials', at: ago(8), earlier: [], session: true, onCard: false }
};
(window as unknown as { __mockDenied: Record<string, Denied> }).__mockDenied = denied;

const card = (id: string, o: Partial<BoardCard>): BoardCard => ({ id, column: 'mine', kind: 'permission', since: ago(2), title: id, asks: [], updates: 0, ...o });
/** On the wire the card stays an « Autorisation » that waits on a text: a Desktop that doesn't know the refusal shows that text. */
const waits = (d: Denied) => ({ kind: 'question' as const, text: `${d.tool}${fr ? " :" : ":"} ${d.text}` });
const cards: BoardCard[] = [
  card('d1', { mission: 'ledge-258', title: fr ? 'Migration de l’index des sessions' : 'Session index migration', since: ago(2), holder: { seat: 'dev-back@ledge-dev', activity: 'idle' }, waitsOn: waits(denied.d1!) }),
  card('d2', { mission: 'ledge-258', title: fr ? 'Captures zoomées du tableau Missions' : 'Zoomed captures of the Missions board', since: ago(6), holder: { seat: 'dev-front@ledge-dev', activity: 'idle' }, waitsOn: waits(denied.d2!), updates: 1 }),
  card('d3', { mission: 'hold-lot-1', title: fr ? 'Rejouer la migration sur une copie de prod' : 'Replay the migration on a production copy', since: ago(8), asks: ['ask-qa'], holder: { seat: 'qa@hold-dev', activity: 'idle' },
    waitsOn: { kind: 'question', text: fr ? 'Autoriser une copie locale de la base de prod ?' : 'Allow a local copy of the production database?', qitemId: 'ask-qa' } })
];
const asks: HumanAsk[] = [
  ...fixtureAsks,
  { id: 'ask-qa', kind: 'decision', alert: false, priority: 'routine', from: { seat: 'qa@hold-dev', rig: 'hold-dev', role: 'qa' }, summary: cards[2]!.waitsOn!.text, body: '', bodyTruncated: false, detail: null, evidenceRef: null,
    createdAt: ago(7), updatedAt: ago(7), questions: [{ id: 'q1', question: cards[2]!.waitsOn!.text, options: [{ id: 'once', label: fr ? 'Autoriser une fois' : 'Allow once', recommended: false }, { id: 'deny', label: fr ? 'Refuser' : 'Deny', recommended: false }], answer: null }] }
];

const handoff = (min: number, text: string) => ({ at: ago(min), by: 'pilot-lead@ledge-dev', text, kind: 'handoff' });
const note = (min: number, by: string, text: string) => ({ at: ago(min), by, text, kind: 'note' });
/** The cards' drawers: the e2e ones, and the three refused cards with a short thread and history. */
const details: Record<string, unknown> = {
  ...BOARD_DETAILS,
  d1: {
    thread: [handoff(40, fr ? 'Passer l’index des sessions au format v2 et retirer l’ancien.' : 'Move the session index to format v2 and remove the old one.'),
      note(12, 'dev-back@ledge-dev', fr ? 'Index v2 écrit et testé (412 sessions relues). Reste à retirer l’ancien.' : 'Index v2 written and tested (412 sessions read back). The old one is left to remove.')],
    proofs: [{ kind: 'branch', label: 'fix/index-v2', ref: 'fix/index-v2' }],
    history: [{ at: ago(40), from: 'pilot-lead@ledge-dev', to: 'dev-back@ledge-dev', state: 'handed-off' }]
  },
  d2: {
    thread: [handoff(50, fr ? 'Captures zoomées du tableau, clair et sombre, avant la revue.' : 'Zoomed captures of the board, light and dark, before review.')],
    proofs: [], history: [{ at: ago(50), from: 'pilot-lead@ledge-dev', to: 'dev-front@ledge-dev', state: 'handed-off' }]
  },
  d3: {
    thread: [{ at: ago(30), by: 'orch-lead@hold-dev', text: fr ? 'Rejouer la migration 14 sur une copie de la base de prod avant la mise en ligne.' : 'Replay migration 14 on a copy of the production database before going live.', kind: 'handoff' }],
    proofs: [], history: [{ at: ago(30), from: 'orch-lead@hold-dev', to: 'qa@hold-dev', state: 'handed-off' }]
  }
};

const sessions: Session[] = [];
const STATE = { installed: true, version: '0.8.1', daemon: { state: 'running', pid: 1, port: 7433 }, kernel: { state: 'stopped' }, receiver: 'coord-agent@ledge', coordinator: { state: 'ready', runtime: 'claude-code' }, at: ago(0), rigs: [] };
const snapshot = () => ({ type: 'snapshot', sessions, launcher: ['ledge'], daemon: { version: '0.83.1', install: 'npm', systemd: true, openrig: true, openrigAsks: true, openrigBoard: true, openrigRig: true, ping: true } });
const projects = { projects: [{ id: 'ledge', name: 'ledge', color: 'blue', description: '', repos: [{ machine: 'local', path: '/w/ledge' }] }], rules: [] };
const channel = { state: 'ready', person: { address: 'ledge@external', name: 'ledge' }, slack: false };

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
      this.push({ type: 'island', prefs: null });
    }, 0);
  }
  push(m: Msg) { queueMicrotask(() => { if (this.readyState === 1) this.onmessage?.({ data: JSON.stringify(m) }); }); }
  send(data: string) {
    let m: Msg; try { m = JSON.parse(data); } catch { return; }
    if (m.type === 'ping') this.push({ type: 'pong', requestId: m.requestId });
    if (m.type === 'openrig.status') this.push({ type: 'openrig.state', requestId: m.requestId, state: STATE });
    if (m.type === 'openrig.asks') this.push({ type: 'openrig.asksChanged', requestId: m.requestId, channel, asks });
    if (m.type === 'openrig.board') this.push({ type: 'openrig.boardChanged', requestId: m.requestId, ...board, cards: [...fixture, ...cards] });
    if (m.type === 'openrig.card') this.push({ type: 'openrig.cardDetail', requestId: m.requestId, id: m.id, thread: [], proofs: [], history: [], ...(details[m.id] as object | undefined) });
    if (m.type === 'openrig.note') this.push({ type: 'openrig.noted', requestId: m.requestId, ok: true, qitemId: m.qitemId });
    if (m.type === 'chat.history') this.push({ type: 'chat.history', turns: [] });
  }
  close() { this.readyState = 3; }
}
(globalThis as unknown as { WebSocket: unknown }).WebSocket = FakeSocket;
const w = window as unknown as Record<string, unknown>;
w.__ledgeShells = { wsl: 'Ubuntu', powershell: false, cmd: false, gitBash: false };
