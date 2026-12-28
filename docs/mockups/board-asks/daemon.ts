import type { BoardCard, HumanAsk, Session } from '@ledge/protocol';
import { BOARD, BOARD_ASKS, BOARD_DETAILS, permissionOf } from '../../../apps/desktop/e2e/openrig-fixtures';

/* The Missions board's complement (docs/mockups/ledge-openrig-board-asks.md): the daemon, simulated in the page (a WebSocket that answers
   what the IDE asks; nothing leaves the page), in the shapes of apps/desktop/e2e/daemon.ts. The board is the e2e fixture of #162, plus the
   case of 28 Dec: one mission with seven asks its lead wrote itself, and one « Autorisation » with no choice at all. Every name, branch,
   number and text is made up. `?read=partial`: OpenRig is slow, the last reads were partial, and two asks were not seen again. */

const q = new URLSearchParams(location.search);
const fr = q.get('lang') !== 'en';
const partial = q.get('read') === 'partial';
const T0 = Date.now();
const iso = (ms: number) => new Date(ms).toISOString();
const ago = (min: number) => iso(T0 - min * 60_000);

const LEAD = 'pilot-lead@hold-app';
const MISSION = 'hold-sources-distantes';
/** The id OpenRig gives the question of a permission: these asks use it, but write the action in prose, with their own choices. */
const PERMISSION = 'permission';
const YES_NO = fr ? [['yes', 'Oui, autorisé'], ['no', 'Non']] : [['yes', 'Yes, allowed'], ['no', 'No']];

/** An « Autorisation » the lead wrote itself: the question `permission`, its own choices, and the action told in its body. */
function written(id: string, min: number, question: string, body: string, evidenceRef: string | null = null): HumanAsk {
  return {
    id, kind: 'decision', alert: false, priority: 'routine', from: { seat: LEAD, rig: 'hold-app', role: 'lead' }, summary: question, body, bodyTruncated: false, detail: null,
    evidenceRef, createdAt: ago(min), updatedAt: ago(min),
    questions: [{ id: PERMISSION, question, options: YES_NO.map(([oid, label]) => ({ id: oid!, label: label!, recommended: false })), answer: null }]
  };
}
const n = (stamp: string, tail: string) => `qitem-2026122${stamp}-${tail}`;
const ASK = {
  tls: n('7223320', '4f1c08a2be7d91c3'), ftps: n('7230033', '8a2e51d07c4f3b96'), keys: n('7232410', 'c3d97e05a1b28f44'),
  sftp: n('7234845', '07b6f2c19d8e5a31'), retry: n('8001502', 'e5a40c7f2b9d1683'), docs: n('8003318', '91f2d6b0a7c4e528'), cache: n('8005027', '2c8b7a4e60f9d153')
};
const REVIEW = n('7225441', 'b06e3f9a2d18c745');
const mission: HumanAsk[] = fr ? [
  written(ASK.tls, 482, 'Pousser feat/remote-tls (9e1c06c5) et ouvrir sa PR vers main ?',
    'Demande d’accord : pousser la branche feat/remote-tls et ouvrir sa PR vers main.\n\nContenu : la connexion chiffrée aux sources distantes, que vous avez validée hier soir. Un commit, 9e1c06c5, posé sur main 4be2d91a. 12 fichiers, tous sous `src/sources/remote/`.\n\nVérifié : revue de review-qa acceptée, tests verts.\n\nL’action exacte : dev-net pousse la branche (un push simple) et ouvre la PR vers main. Une fois la CI verte, le lead la fusionne.'),
  written(ASK.ftps, 470, 'Pousser la nouvelle branche docs/maquette-ftps-port (2dff08c5) et ouvrir sa PR vers main ?',
    'Demande d’accord : pousser la branche docs/maquette-ftps-port et ouvrir sa PR vers main.\n\nContenu : la maquette du port FTPS que vous avez validée (« ok pour la maquette ») : le port passe de 21 à 990, l’aide s’affiche. Un commit, 2dff08c5. 34 fichiers, tous sous `docs/mockups/`.\n\nVérifié : revue de review-qa acceptée.\n\nL’action exacte : design-ux pousse la nouvelle branche (un push simple) et ouvre la PR vers main.', REVIEW),
  written(ASK.keys, 452, 'Pousser fix/sftp-host-keys (71d0a3e4) et ouvrir sa PR vers main ?',
    'Demande d’accord : pousser fix/sftp-host-keys.\n\nContenu : une clé d’hôte inconnue est refusée au lieu d’être acceptée en silence. Un commit, 71d0a3e4. 5 fichiers.\n\nVérifié : test ajouté, revue acceptée.\n\nL’action exacte : dev-net pousse la branche et ouvre la PR.'),
  permissionOf({ ...written(ASK.sftp, 431, 'Autoriser : git push origin feat/sftp-resume ?', ''), from: { seat: 'dev-net@hold-app', rig: 'hold-app', role: 'dev' },
    questions: [{ id: PERMISSION, question: 'Autoriser : git push origin feat/sftp-resume ?', options: [{ id: 'allow', label: 'Autoriser une fois', recommended: false }, { id: 'deny', label: 'Refuser', recommended: false }], answer: null }] },
  'git push origin feat/sftp-resume'),
  written(ASK.retry, 412, 'Pousser feat/remote-retry (5be7c210) et ouvrir sa PR vers main ?',
    'Demande d’accord : pousser feat/remote-retry.\n\nContenu : trois nouvelles tentatives espacées quand une source distante ne répond pas. Un commit, 5be7c210.\n\nL’action exacte : dev-net pousse la branche et ouvre la PR.'),
  written(ASK.docs, 398, 'Pousser docs/sources-distantes (a81f6c02) et ouvrir sa PR vers main ?',
    'Demande d’accord : pousser docs/sources-distantes.\n\nContenu : la page d’aide « Ajouter une source distante ». Un commit, a81f6c02. 3 fichiers sous `docs/`.\n\nL’action exacte : design-ux pousse la branche et ouvre la PR.'),
  written(ASK.cache, 381, 'Supprimer le cache des vignettes distantes sur la machine de test ?',
    'Demande d’accord : vider `~/.cache/hold/remote-thumbs` sur la machine de test, pour mesurer un premier scan à froid.\n\nRien d’autre n’est touché ; le cache se refait au prochain scan.\n\nL’action exacte : qa supprime ce dossier, puis relance le scan.')
] : [
  written(ASK.tls, 482, 'Push feat/remote-tls (9e1c06c5) and open its PR to main?',
    'Asking for your go: push the feat/remote-tls branch and open its PR to main.\n\nContents: the encrypted connection to remote sources you approved last night. One commit, 9e1c06c5, on top of main 4be2d91a. 12 files, all under `src/sources/remote/`.\n\nChecked: review-qa’s review accepted, tests green.\n\nThe exact action: dev-net pushes the branch (a plain push) and opens the PR to main. Once CI is green, the lead merges it.'),
  written(ASK.ftps, 470, 'Push the new branch docs/maquette-ftps-port (2dff08c5) and open its PR to main?',
    'Asking for your go: push the docs/maquette-ftps-port branch and open its PR to main.\n\nContents: the FTPS port mockup you approved (“ok for the mockup”): the port goes from 21 to 990, the help shows. One commit, 2dff08c5. 34 files, all under `docs/mockups/`.\n\nChecked: review-qa’s review accepted.\n\nThe exact action: design-ux pushes the new branch (a plain push) and opens the PR to main.', REVIEW),
  written(ASK.keys, 452, 'Push fix/sftp-host-keys (71d0a3e4) and open its PR to main?',
    'Asking for your go: push fix/sftp-host-keys.\n\nContents: an unknown host key is refused instead of being accepted silently. One commit, 71d0a3e4. 5 files.\n\nChecked: test added, review accepted.\n\nThe exact action: dev-net pushes the branch and opens the PR.'),
  permissionOf({ ...written(ASK.sftp, 431, 'Allow: git push origin feat/sftp-resume?', ''), from: { seat: 'dev-net@hold-app', rig: 'hold-app', role: 'dev' },
    questions: [{ id: PERMISSION, question: 'Allow: git push origin feat/sftp-resume?', options: [{ id: 'allow', label: 'Allow once', recommended: false }, { id: 'deny', label: 'Deny', recommended: false }], answer: null }] },
  'git push origin feat/sftp-resume'),
  written(ASK.retry, 412, 'Push feat/remote-retry (5be7c210) and open its PR to main?',
    'Asking for your go: push feat/remote-retry.\n\nContents: three spaced retries when a remote source does not answer. One commit, 5be7c210.\n\nThe exact action: dev-net pushes the branch and opens the PR.'),
  written(ASK.docs, 398, 'Push docs/sources-distantes (a81f6c02) and open its PR to main?',
    'Asking for your go: push docs/sources-distantes.\n\nContents: the help page “Add a remote source”. One commit, a81f6c02. 3 files under `docs/`.\n\nThe exact action: design-ux pushes the branch and opens the PR.'),
  written(ASK.cache, 381, 'Delete the remote thumbnail cache on the test machine?',
    'Asking for your go: empty `~/.cache/hold/remote-thumbs` on the test machine, to time a cold first scan.\n\nNothing else is touched; the cache is rebuilt by the next scan.\n\nThe exact action: qa deletes that folder, then runs the scan again.')
];
/** An « Autorisation » with no choice at all: it stays as it is today (« La commande exacte n’est pas connue ici »). */
const VAGUE = 'ask-vague';
const vague: HumanAsk = { ...written(VAGUE, 35, fr ? 'Lancer la migration des index sur la copie de prod ?' : 'Run the index migration on the production copy?', ''),
  from: { seat: 'dev-db@hold-app', rig: 'hold-app', role: 'dev' }, questions: [{ id: PERMISSION, question: fr ? 'Lancer la migration des index sur la copie de prod ?' : 'Run the index migration on the production copy?', options: [], answer: null }] };

/** In `?read=partial`, the asks kept from the last full read that the partial reads since did not bring back. */
const FULL_AT = ago(partial ? 31 : 0.2);
const unsure = new Set(partial ? [ASK.tls, ASK.keys] : []);
(window as unknown as Record<string, unknown>).__mockRead = { partial, fullAt: FULL_AT, at: ago(0.2) };
(window as unknown as Record<string, unknown>).__mockUnsure = unsure;

let asks: HumanAsk[] = [...BOARD_ASKS, ...mission, vague];
(window as unknown as Record<string, unknown>).__mockAsks = () => asks;

const board = BOARD();
const fixture = board.cards as BoardCard[];
const card = (id: string, o: Partial<BoardCard>): BoardCard => ({ id, column: 'mine', kind: 'permission', since: ago(2), title: id, asks: [], updates: 0, ...o });
/** The mission's card, as the daemon makes it (`groupByMission`): its asks oldest first, and the oldest's words. */
function missionCard(): BoardCard {
  const left = mission.filter(a => asks.includes(a)).sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  return card('m-hsd', { mission: MISSION, title: MISSION, since: left[0]?.createdAt ?? ago(1), asks: left.map(a => a.id), holder: { seat: LEAD, activity: 'idle' }, lead: LEAD,
    waitsOn: left[0] ? { kind: 'question', text: left[0].summary, qitemId: left[0].id } : undefined });
}
const vagueCard = card('m-db', { mission: 'hold-migration', title: fr ? 'Migration des index' : 'Index migration', since: vague.createdAt, asks: [VAGUE], holder: { seat: 'dev-db@hold-app', activity: 'idle' },
  waitsOn: { kind: 'question', text: vague.summary, qitemId: VAGUE } });
const cards = () => [missionCard(), vagueCard, ...fixture];
const boardMsg = () => ({ ...board, missions: [...board.missions, { id: MISSION, title: MISSION }, { id: 'hold-migration', title: 'hold-migration' }], cards: cards(), ...(partial ? { partial: true } : {}),
  gate: { ...board.gate, lastEventAt: ago(124) } });

const note = (min: number, by: string, text: string) => ({ at: ago(min), by, text, kind: 'note' });
const details: Record<string, unknown> = {
  ...BOARD_DETAILS,
  'm-hsd': {
    thread: [{ at: ago(600), by: 'coord-agent@ledge', text: fr ? 'Brancher Hold sur des sources distantes (SFTP, FTPS), chiffrées.' : 'Connect Hold to remote sources (SFTP, FTPS), encrypted.', kind: 'handoff' },
      note(490, 'dev-net@hold-app', fr ? 'TLS, clés d’hôte et reprise prêts, chacun sur sa branche.' : 'TLS, host keys and resume ready, each on its branch.')],
    proofs: [{ kind: 'branch', label: 'feat/remote-tls', ref: 'feat/remote-tls' }], history: [{ at: ago(600), from: 'coord-agent@ledge', to: LEAD, state: 'handed-off' }]
  },
  'm-db': { thread: [], proofs: [], history: [{ at: ago(80), from: LEAD, to: 'dev-db@hold-app', state: 'handed-off' }] }
};

const sessions: Session[] = [];
const STATE = { installed: true, version: '0.8.4', daemon: { state: 'running', pid: 1, port: 7433 }, kernel: { state: 'stopped' }, receiver: 'coord-agent@ledge', coordinator: { state: 'ready', runtime: 'claude-code' }, at: ago(0), rigs: [] };
const snapshot = () => ({ type: 'snapshot', sessions, launcher: ['ledge'], daemon: { version: '0.90.1', install: 'npm', systemd: true, openrig: true, openrigAsks: true, openrigBoard: true, openrigRig: true, openrigArchive: true, ping: true } });
const projects = { projects: [{ id: 'hold', name: 'hold', color: 'blue', description: '', repos: [{ machine: 'local', path: '/w/hold' }] }], rules: [] };
const channel = { state: 'ready', person: { address: 'ledge@external', name: 'ledge' }, slack: false };

type Msg = Record<string, any>;
let socket: FakeSocket | null = null;
class FakeSocket {
  readyState = 0;
  onopen: (() => void) | null = null; onmessage: ((e: { data: string }) => void) | null = null; onclose: (() => void) | null = null; onerror: (() => void) | null = null;
  constructor(readonly url: string) {
    const local = /127\.0\.0\.1:47831\/?$/.test(url);
    if (local) socket = this;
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
    if (m.type === 'openrig.board') this.push({ type: 'openrig.boardChanged', requestId: m.requestId, ...boardMsg() });
    if (m.type === 'openrig.card') this.push({ type: 'openrig.cardDetail', requestId: m.requestId, id: m.id, thread: [], proofs: [], history: [], ...(details[m.id] as object | undefined) });
    if (m.type === 'openrig.note') this.push({ type: 'openrig.noted', requestId: m.requestId, ok: true, qitemId: m.qitemId });
    if (m.type === 'openrig.archive') this.push({ type: 'openrig.archived', requestId: m.requestId, cards: [], total: 0 });
    // An answer settles its ask: the list and the board say so a moment later, as OpenRig's next read would.
    if (m.type === 'openrig.answer') {
      this.push({ type: 'openrig.answered', requestId: m.requestId, qitemId: m.qitemId, ok: true, outcome: unsure.has(m.qitemId) ? 'already' : 'answered' });
      setTimeout(() => {
        asks = asks.filter(a => a.id !== m.qitemId); unsure.delete(m.qitemId);
        this.push({ type: 'openrig.asksChanged', channel, asks }); this.push({ type: 'openrig.boardChanged', ...boardMsg() });
      }, 400);
    }
    if (m.type === 'chat.history') this.push({ type: 'chat.history', turns: [] });
  }
  close() { this.readyState = 3; }
}
(globalThis as unknown as { WebSocket: unknown }).WebSocket = FakeSocket;
const w = window as unknown as Record<string, unknown>;
w.__ledgeShells = { wsl: 'Ubuntu', powershell: false, cmd: false, gitBash: false };
void socket;
