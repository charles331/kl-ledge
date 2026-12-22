import type { BoardCard, Session } from '@ledge/protocol';
import { BOARD, BOARD_ASKS, BOARD_DETAILS } from '../../../apps/desktop/e2e/openrig-fixtures';

/* The Missions board archive's mockup: the daemon, simulated in the page (a WebSocket that answers what the IDE asks; nothing leaves
   the page), in the shapes of apps/desktop/e2e/daemon.ts. The board is the e2e fixture of #162; the cards delivered more than a day
   ago (the archive) are this file's. All names and texts are made up. */

const lang = new URLSearchParams(location.search).get('lang') === 'en' ? 'en' : 'fr';
const fr = lang === 'fr';
const T0 = Date.now();
const iso = (ms: number) => new Date(ms).toISOString();
const at = (s: number) => iso(T0 + s * 1000);
/** `h` hours ago. */
const hAgo = (h: number) => iso(T0 - h * 3_600_000);

const board = BOARD();
// The board's three cards of « Livré » were delivered within the day; one more, a few hours ago, is the only card of its mission.
const delivered: BoardCard[] = [
  { id: 'l9', column: 'delivered', kind: 'delivered', since: iso(T0 - 3 * 3_600_000), title: fr ? 'Captures de la page d’accueil' : 'Home page captures', mission: 'site-082', holder: { seat: 'design@ledge-dev' }, asks: [], updates: 0 },
  ...board.cards.filter(c => (c as BoardCard).column === 'delivered') as BoardCard[]
];
const live = (board.cards as BoardCard[]).filter(c => c.column !== 'delivered');

const done = (id: string, hours: number, title: string, mission: string | undefined, seat: string, kind: 'delivered' | 'denied' | 'canceled' = 'delivered', why?: string): BoardCard =>
  ({ id, column: 'delivered', kind, since: iso(T0 - hours * 3_600_000), title, ...(mission ? { mission } : {}), holder: { seat }, asks: [], updates: 0,
    ...(why ? { waitsOn: { kind: 'row', text: why, qitemId: id } } : {}) });

/** The cards that left « Livré » (delivered more than a day ago): what the archive lists, newest first. */
export const ARCHIVE: BoardCard[] = [
  done('a1', 27, fr ? 'Miniatures en tâche de fond' : 'Thumbnails in the background', 'hold-lot-1', 'review@hold-dev'),
  done('a2', 30, fr ? 'Export PDF des rapports' : 'PDF export of the reports', undefined, 'coord-agent@ledge', 'denied', fr ? 'déjà prévu dans le lot 2' : 'already planned in lot 2'),
  done('a3', 36, fr ? 'Bouton voix trop petit sur iPad' : 'Voice button too small on iPad', 'ledge-258', 'dev-2@ledge-dev'),
  done('a4', 40, fr ? 'Fusionner les deux écrans de réglages' : 'Merge the two settings screens', 'ledge-258', 'design@ledge-dev'),
  done('a5', 51, fr ? 'Index des photos par date' : 'Photo index by date', 'hold-lot-1', 'dev-build@hold-dev'),
  done('a6', 55, fr ? 'Ancienne page d’accueil' : 'Old home page', 'ledge-258', 'dev@ledge-dev', 'canceled', fr ? 'remplacée par le tableau' : 'replaced by the board'),
  done('a7', 60, fr ? 'Lire les EXIF au premier scan' : 'Read EXIF on the first scan', 'hold-lot-1', 'dev-build@hold-dev'),
  done('a8', 98, fr ? 'Spec de la recherche par visage' : 'Face search spec', 'hold-lot-1', 'orch-lead@hold-dev'),
  done('a9', 103, fr ? 'Jetons de couleur du thème sombre' : 'Dark theme colour tokens', 'ledge-258', 'review@ledge-dev'),
  done('a10', 125, fr ? 'Monter un rig pour Hold' : 'Set up a rig for Hold', undefined, 'coord-agent@ledge')
];

/** The cards' drawers: the e2e ones, and one archived card with its thread, proofs and history. */
const details: Record<string, unknown> = {
  ...BOARD_DETAILS,
  a1: {
    thread: [
      { at: hAgo(50), by: 'coord-agent@ledge', text: fr ? 'Générer les miniatures en tâche de fond, sans bloquer le premier scan.' : 'Build the thumbnails in the background, without blocking the first scan.', kind: 'handoff' },
      { at: hAgo(31), by: 'dev-build@hold-dev', text: fr ? 'Fait : une file de 4 travailleurs, 256 px. PR #14.' : 'Done: a queue of 4 workers, 256 px. PR #14.', kind: 'note' },
      { at: hAgo(27.1), by: 'review@hold-dev', text: fr ? 'Relu, CI verte, fusionné.' : 'Reviewed, CI green, merged.', kind: 'note' }
    ],
    proofs: [{ kind: 'branch', label: 'feat/bg-thumbs', ref: 'feat/bg-thumbs' }, { kind: 'pr', label: 'PR #14', ref: '14' }, { kind: 'ci', label: 'CI ✓', ref: 'green' }, { kind: 'review', label: fr ? 'revue ✓' : 'review ✓', ref: 'approved' }],
    history: [
      { at: hAgo(50), from: 'ledge@external', to: 'coord-agent@ledge', state: 'handed-off' },
      { at: hAgo(49.9), from: 'coord-agent@ledge', to: 'dev-build@hold-dev', state: 'handed-off' },
      { at: hAgo(31), from: 'dev-build@hold-dev', to: 'review@hold-dev', state: 'handed-off' },
      { at: hAgo(27), from: 'review@hold-dev', to: 'review@hold-dev', state: 'done' }
    ]
  }
};

/** Every delivered card, the board's and the archive's: the mockup's Board splits them by the delay. */
(window as unknown as { __mockDelivered: BoardCard[] }).__mockDelivered = [...delivered, ...ARCHIVE];

const sessions: Session[] = [];
const STATE = { installed: true, version: '0.8.1', daemon: { state: 'running', pid: 1, port: 7433 }, kernel: { state: 'stopped' }, receiver: 'coord-agent@ledge', coordinator: { state: 'ready', runtime: 'claude-code' }, at: at(0), rigs: [] };
const snapshot = () => ({ type: 'snapshot', sessions, launcher: ['ledge'], daemon: { version: '0.82.0', install: 'npm', systemd: true, openrig: true, openrigAsks: true, openrigBoard: true, openrigRig: true, ping: true } });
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
    if (m.type === 'openrig.asks') this.push({ type: 'openrig.asksChanged', requestId: m.requestId, channel, asks: BOARD_ASKS });
    if (m.type === 'openrig.board') this.push({ type: 'openrig.boardChanged', requestId: m.requestId, ...board, missions: [...board.missions, { id: 'site-082', title: fr ? 'Site · version 0.82' : 'Site · release 0.82' }], cards: [...live, ...delivered] });
    if (m.type === 'openrig.card') this.push({ type: 'openrig.cardDetail', requestId: m.requestId, id: m.id, thread: [], proofs: [], history: [], ...(details[m.id] as object | undefined) });
    if (m.type === 'openrig.note') this.push({ type: 'openrig.noted', requestId: m.requestId, ok: true, qitemId: m.qitemId });
    if (m.type === 'chat.history') this.push({ type: 'chat.history', turns: [] });
  }
  close() { this.readyState = 3; }
}
(globalThis as unknown as { WebSocket: unknown }).WebSocket = FakeSocket;
const w = window as unknown as Record<string, unknown>;
w.__ledgeShells = { wsl: 'Ubuntu', powershell: false, cmd: false, gitBash: false };
