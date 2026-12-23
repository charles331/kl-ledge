import type { BoardCard, GateStatus, HumanAsk, OpenRigBoardChanged, OpenRigCardDetail, OpenRigState, RigGraph, RigRow, RigSeat, RigSeatPermission, RigSnapshot } from '@ledge/protocol';

/** OpenRig 0.7 answers as the daemon turns them into protocol types (lot 7a), taken from the sanitized survey in
 *  packages/ledge/test/fixtures/openrig-0.7/. They go to `fakeDaemon`'s `rigGraphs`, `rigSnapshots`, `rigPermissions` and `rigQueues`,
 *  keyed by rig name. A test that wants these answers must also give the daemon `openrigRig: true` in `extras.daemon`. */
const survey: RigGraph = {
  pods: [{ id: 'dev', label: 'Project' }],
  seats: [
    { logicalId: 'dev.build', pod: 'dev', role: 'implementer', runtime: 'claude-code', status: 'running', session: 'dev-build@ledge-survey', attention: false },
    { logicalId: 'dev.review', pod: 'dev', role: 'qa', runtime: 'codex', model: 'gpt-6-astra', status: 'running', session: 'dev-review@ledge-survey', attention: false }
  ],
  links: [{ from: 'dev.build', to: 'dev.review', kind: 'delegates_to' }]
};
const snapshots: RigSnapshot[] = [
  { id: '01M6XTDV03ZVK8BG4WYNVFRBPX', kind: 'auto-pre-down', status: 'complete', createdAt: '2026-11-08 14:54:01' },
  { id: '01M6XTDQFZAA76XGBJMYCHJH62', kind: 'auto-periodic', status: 'complete', createdAt: '2026-11-08 14:53:57' },
  { id: '01M6XTAV9KM2HVRS841K1FQ6RV', kind: 'manual', status: 'complete', createdAt: '2026-11-08 14:52:23' }
];
const advisor: RigSeatPermission = {
  logicalId: 'advisor.lead', session: 'advisor-lead@kernel', mode: 'acceptEdits', source: 'kernel_default', posture: 'floor', selection: 'inherit',
  summary: "Next launch: --permission-mode acceptEdits, from the kernel's operational default; OpenRig adds 50 allowances."
};
const row = (id: string, state: string, from: string, to: string, summary: string, createdAt: string, updatedAt: string, extra: Partial<RigRow> = {}): RigRow =>
  ({ id, state, summary, from, to, createdAt, updatedAt, at: '2026-11-08T15:01:00.000Z', ...extra });
const queue: RigRow[] = [
  row('qitem-20261108150012-1a2b3c4d5e6f7a8b', 'pending', 'operator-human@kernel', 'dev-build@ledge-survey', 'Run the build and report', '2026-11-08T15:00:12.101Z', '2026-11-08T15:00:12.101Z',
    { needsInput: { count: 1, reason: 'permission_prompt' } }),
  row('qitem-20261108143000-0f0e0d0c0b0a0908', 'blocked', 'dev-build@ledge-survey', 'operator-agent@kernel', 'Which branch should the build use?', '2026-11-08T14:30:00.000Z', '2026-11-08T14:40:00.000Z',
    { blockedOn: 'qitem-20261108150012-1a2b3c4d5e6f7a8b', claimedAt: '2026-11-08T14:31:00.000Z' }),
  row('qitem-20261108141500-1111222233334444', 'in-progress', 'operator-human@kernel', 'dev-build@ledge-survey', 'Tidy the survey rig', '2026-11-08T14:15:00.000Z', '2026-11-08T14:20:00.000Z',
    { claimedAt: '2026-11-08T14:16:00.000Z' })
];

/** Ready-made answers for `fakeDaemon`: `{ rigGraphs, rigSnapshots, rigPermissions, rigQueues }` spread into its extras. */
export const RIG_7A = {
  rigGraphs: { 'ledge-survey': survey },
  rigSnapshots: { 'ledge-survey': snapshots },
  rigPermissions: { kernel: { policy: 'builtin:auto', seats: [advisor] } },
  rigQueues: { 'ledge-survey': queue }
};

// #163: the coordinator in place of the kernel (docs/mockups/ledge-openrig-gate-board-flow.html §11).
const kseat = (logicalId: string, rig: string, o: Partial<RigSeat> = {}): RigSeat => ({ logicalId, session: `${logicalId.replace('.', '-')}@${rig}`, runtime: 'claude-code', model: null, sessionStatus: 'running', lifecycleState: 'running', activity: 'idle', stopped: false, work: 0, ...o });
const kernel = (running: boolean) => ({ id: 'k', name: 'kernel', status: running ? 'running' : 'stopped', lifecycleState: running ? 'running' : 'stopped', seats: 4, running: running ? 4 : 0, attention: 0, uptime: running ? '3d' : null, snapshot: null,
  nodes: running ? [kseat('operator.agent', 'kernel', { runtime: 'codex' }), kseat('advisor.lead', 'kernel'), kseat('operator.human', 'kernel', { runtime: 'terminal' }), kseat('queue.worker', 'kernel')] : [] });
const ledgeDev = { id: 'd', name: 'ledge-dev', status: 'running', lifecycleState: 'running', seats: 2, running: 2, attention: 0, uptime: '2h', snapshot: '5m ago', nodes: [kseat('dev.build', 'ledge-dev'), kseat('dev.review', 'ledge-dev', { runtime: 'codex' })] };
/** OpenRig 0.8.1 with the kernel running, read by a Ledge daemon that can switch (it reports the coordinator, absent): the switch is offered. */
export const KERNEL_STATE: OpenRigState = {
  installed: true, version: '0.8.1', daemon: { state: 'running', pid: 255259, port: 7433 }, kernel: { state: 'ready' }, coordinator: { state: 'absent' }, at: '2026-12-21T10:00:00.000Z', rigs: [kernel(true), ledgeDev]
};
/** After the switch: the coordinator receives, the kernel is down. */
export const COORDINATOR_STATE: OpenRigState = {
  ...KERNEL_STATE, kernel: { state: 'stopped' }, receiver: 'coord-agent@ledge', coordinator: { state: 'ready', runtime: 'claude-code', model: 'claude-opus-5-5' },
  rigs: [{ id: 'l', name: 'ledge', status: 'running', lifecycleState: 'running', seats: 1, running: 1, attention: 0, uptime: '1m', snapshot: null, nodes: [kseat('coord.agent', 'ledge', { model: 'claude-opus-5-5' })] }, kernel(false), ledgeDev]
};
/** A switch left half done: the coordinator receives while the kernel still runs (its stop failed, or it was brought back by hand). */
export const HALF_STATE: OpenRigState = { ...COORDINATOR_STATE, kernel: { state: 'ready' }, rigs: COORDINATOR_STATE.rigs.map(r => (r.name === 'kernel' ? kernel(true) : r)) };
const maxRow = (n: number): RigRow => row(`qitem-20261221090${n}00-aaaabbbbcccc000${n}`, 'pending', 'ledge@external', 'operator-agent@kernel', `Demande ${n}`, '2026-12-21T09:00:00.000Z', '2026-12-21T09:00:00.000Z');
/** Max's four open rows (the mockup's « 4 lignes ouvertes de Max »). */
export const KERNEL_QUEUE = { kernel: [1, 2, 3, 4].map(maxRow) };

// ── #162: the Missions board, one card per kind, as docs/mockups/ledge-openrig-gate-board-flow.html §1 shows it ──
const ago = (min: number) => new Date(Date.now() - min * 60_000).toISOString();
/** What a delivered task's age is counted from: today at 15:00, whatever the hour of the run. 27 hours before it is always « Hier ». */
export const ARCHIVE_NOW = new Date().setHours(15, 0, 0, 0);
const hAgo = (h: number) => new Date(ARCHIVE_NOW - h * 3_600_000).toISOString();
const card = (id: string, o: Partial<BoardCard>): BoardCard => ({ id, column: 'running', kind: 'working', since: ago(4), title: id, asks: [], updates: 0, ...o });
export const BOARD_CARDS: BoardCard[] = [
  card('ask-team', { column: 'mine', kind: 'team_choice', title: 'Export CSV des rapports', since: ago(1), asks: ['ask-team'], holder: { seat: 'coord-agent@ledge' },
    waitsOn: { kind: 'question', text: 'Lancer l’équipe « starter » sur kl-ledge/hold pour ça ?', qitemId: 'ask-team' } }),
  card('h3', { mission: 'hold-lot-1', title: 'Watcher de dossier', since: ago(12), holder: { seat: 'orch-lead@hold-dev', activity: 'running', step: 'orch.lead' }, updates: 2, fact: 'Le watcher voit les nouveaux fichiers ; reste à les compter dans le journal de la session quand le dossier en reçoit plusieurs d’un coup' }),
  card('h2', { mission: 'hold-lot-1', column: 'waiting', kind: 'blocked', title: 'Tests d’intégration Mica', since: ago(40), holder: { seat: 'qa@hold-dev', activity: 'idle' },
    waitsOn: { kind: 'row', text: 'Miniatures au premier scan', qitemId: 'h1' } }),
  card('h1', { mission: 'hold-lot-1', lead: 'orch-lead@hold-dev', row: 'qitem-20261222-merge', column: 'mine', kind: 'question', title: 'Miniatures au premier scan', since: ago(3), asks: ['ask-merge'], holder: { seat: 'review@hold-dev' },
    waitsOn: { kind: 'question', text: 'Fusionner la PR #12 maintenant ?', qitemId: 'ask-merge' } }),
  card('h4', { mission: 'hold-lot-1', column: 'delivered', kind: 'delivered', title: 'Spec du lot 1', since: hAgo(20), holder: { seat: 'orch-lead@hold-dev' }, fact: 'Spec relue, prête pour le plan' }),
  card('l3', { mission: 'ledge-258', lead: 'orch-lead@ledge-dev', column: 'mine', kind: 'permission', title: 'Libellé du bouton voix', since: ago(4), asks: ['ask-perm'], holder: { seat: 'codex@ledge-dev' },
    waitsOn: { kind: 'question', text: 'Autoriser : git push origin fix/voice-label ?', qitemId: 'ask-perm' } }),
  card('l2', { mission: 'ledge-258', title: 'Bloc de code qui dépasse à 1280 px', since: ago(4), holder: { seat: 'dev@ledge-dev', activity: 'running', step: 'dev.build' } }),
  card('l6', { mission: 'ledge-258', column: 'waiting', kind: 'stalled', title: 'Doc d’installation à jour', since: ago(25), stalledSince: ago(25), holder: { seat: 'dev-2@ledge-dev', activity: 'idle' } }),
  card('l7', { mission: 'ledge-258', column: 'waiting', kind: 'unclaimed', title: 'Captures du site', since: ago(8), holder: { seat: 'design@ledge-dev' }, waitsOn: { kind: 'nobody', text: 'personne n’y travaille' } }),
  card('l4', { mission: 'ledge-258', lead: 'orch-lead@ledge-dev', column: 'waiting', kind: 'held', title: 'Migration des jetons de couleur', since: ago(6), holder: { seat: 'review@ledge-dev', activity: 'idle' },
    waitsOn: { kind: 'wake', text: 'la CI', at: new Date(Date.now() + 24 * 60_000).toISOString() } }),
  // #217: a task no mission holds, and one whose agent has not resumed since the person answered.
  card('t1', { loose: true, title: 'Relire le format du fichier CSV', since: ago(2), holder: { seat: 'qa@ledge-dev', activity: 'running' } }),
  card('s1', { mission: 'csv-dates', column: 'waiting', kind: 'blocked', title: 'Nom du fichier exporté', since: ago(1), holder: { seat: 'design@ledge-dev', activity: 'idle' }, sent: { at: ago(1), seat: 'design@ledge-dev', what: 'answered' } }),
  card('l5', { mission: 'ledge-258', column: 'delivered', kind: 'delivered', title: 'Saut de ligne des blocs', since: hAgo(22), holder: { seat: 'review@ledge-dev' }, fact: 'PR #10 fusionnée après relecture' }),
  card('l8', { mission: 'ledge-258', column: 'delivered', kind: 'canceled', title: 'Ancien thème clair', since: hAgo(23), holder: { seat: 'dev@ledge-dev' }, waitsOn: { kind: 'row', text: 'remplacé par le DS', qitemId: 'l8' } })
];
const q = (id: string, seat: string, rig: string, role: string, summary: string, question: string, options: Array<[string, string, boolean?]>): HumanAsk => ({
  id, kind: 'decision', alert: false, priority: 'routine', from: { seat, rig, role }, summary, body: '', bodyTruncated: false, detail: null, evidenceRef: null,
  createdAt: ago(3), updatedAt: ago(3), questions: [{ id: 'q1', question, options: options.map(([oid, label, rec]) => ({ id: oid, label, recommended: rec === true })), answer: null }]
});
/** A permission as OpenRig 0.8.1 writes it (runner-permissions.js): the question `permission`, and the exact action in its body. */
export const permissionOf = (a: HumanAsk, action: string, after = 'Shown as Codex gave it.', tool = 'Bash'): HumanAsk => ({ ...a, questions: a.questions.map(x => ({ ...x, id: 'permission' })),
  body: `${a.from.seat.split('@')[0]} is waiting for a permission.\n\n- **Tool:** ${tool}\n- **The exact action:**\n\n\`\`\`\n${action}\n\`\`\`\n\n${after} OpenRig changes nothing in the request.` });
export const BOARD_ASKS: HumanAsk[] = [
  q('ask-merge', 'review@hold-dev', 'hold-dev', 'review', 'Fusionner la PR #12 maintenant ?', 'Fusionner la PR #12 maintenant ?', [['merge', 'Fusionner', true], ['wait', 'Attendre la maquette'], ['mica', 'Non, d’abord Mica']]),
  q('ask-team', 'coord-agent@ledge', 'ledge', 'coordinator', 'Lancer l’équipe « starter » ?', 'Lancer l’équipe « starter » sur kl-ledge/hold pour ça ?', [['go', 'Lancer', true], ['lot', 'Plutôt Hold · lot 1'], ['later', 'Pas maintenant']]),
  permissionOf(q('ask-perm', 'codex@ledge-dev', 'ledge-dev', 'codex', 'Autoriser : git push origin fix/voice-label ?', 'Autoriser : git push origin fix/voice-label ?', [['allow', 'Autoriser une fois'], ['deny', 'Refuser']]), 'git push origin fix/voice-label')
];
export const BOARD = (gate: Partial<GateStatus> = {}): Omit<OpenRigBoardChanged, 'type' | 'requestId' | 'machineId'> => ({
  openrig: 'ok', gate: { state: 'ready', isDefault: true, appAnswers: true, lastEventAt: ago(0.07), ...gate },
  coordinator: { seat: 'coord-agent@ledge', state: 'ready', activity: 'running', handling: 2 },
  missions: [{ id: 'hold-lot-1', title: 'Hold · lot 1' }, { id: 'ledge-258', title: 'Ledge · fil de session #258' }], cards: BOARD_CARDS
});
/** The board's archive (docs/mockups/ledge-openrig-board-archive.md, its fake daemon): tasks delivered more than a day ago, and one
 *  delivered a few hours ago that is the only card of its mission. All names and texts are made up. */
const done = (id: string, hours: number, title: string, mission: string | undefined, seat: string, kind: 'delivered' | 'denied' | 'canceled' = 'delivered', why?: string): BoardCard =>
  card(id, { column: 'delivered', kind, since: hAgo(hours), title, ...(mission ? { mission } : {}), holder: { seat }, ...(why ? { waitsOn: { kind: 'row', text: why, qitemId: id } } : {}) });
export const ARCHIVE_MISSIONS = [{ id: 'site-082', title: 'Site · version 0.82' }];
export const ARCHIVE_CARDS: BoardCard[] = [
  done('l9', 3, 'Captures de la page d’accueil', 'site-082', 'design@ledge-dev'),
  done('a1', 27, 'Miniatures en tâche de fond', 'hold-lot-1', 'review@hold-dev'),
  done('a2', 30, 'Export PDF des rapports', undefined, 'coord-agent@ledge', 'denied', 'déjà prévu dans le lot 2'),
  done('a3', 36, 'Bouton voix trop petit sur iPad', 'ledge-258', 'dev-2@ledge-dev'),
  done('a4', 40, 'Fusionner les deux écrans de réglages', 'ledge-258', 'design@ledge-dev'),
  done('a5', 51, 'Index des photos par date', 'hold-lot-1', 'dev-build@hold-dev'),
  done('a6', 55, 'Ancienne page d’accueil', 'ledge-258', 'dev@ledge-dev', 'canceled', 'remplacée par le tableau'),
  done('a7', 60, 'Lire les EXIF au premier scan', 'hold-lot-1', 'dev-build@hold-dev'),
  done('a8', 98, 'Spec de la recherche par visage', 'hold-lot-1', 'orch-lead@hold-dev'),
  done('a9', 103, 'Jetons de couleur du thème sombre', 'ledge-258', 'review@ledge-dev'),
  done('a10', 125, 'Monter un rig pour Hold', undefined, 'coord-agent@ledge')
];
export const ARCHIVE_DETAILS = {
  a1: {
    thread: [
      { at: hAgo(50), by: 'coord-agent@ledge', text: 'Générer les miniatures en tâche de fond, sans bloquer le premier scan.', kind: 'handoff' as const },
      { at: hAgo(31), by: 'dev-build@hold-dev', text: 'Fait : une file de 4 travailleurs, 256 px. PR #14.', kind: 'note' as const },
      { at: hAgo(27.1), by: 'review@hold-dev', text: 'Relu, CI verte, fusionné.', kind: 'note' as const }
    ],
    proofs: [{ kind: 'branch' as const, label: 'feat/bg-thumbs', ref: 'feat/bg-thumbs' }, { kind: 'pr' as const, label: '14', ref: 'pr:14', state: 'merged' as const }, { kind: 'ci' as const, label: 'green', ref: 'ci:green', state: 'passed' as const }, { kind: 'review' as const, label: 'approved', ref: 'review:approved', state: 'passed' as const }],
    history: [
      { at: hAgo(50), from: 'ledge@external', to: 'coord-agent@ledge', state: 'handed-off' },
      { at: hAgo(49.9), from: 'coord-agent@ledge', to: 'dev-build@hold-dev', state: 'handed-off' },
      { at: hAgo(31), from: 'dev-build@hold-dev', to: 'review@hold-dev', state: 'handed-off' },
      { at: hAgo(27), from: 'review@hold-dev', to: 'review@hold-dev', state: 'done' }
    ]
  }
};
/** When a row was given: the thread and the history say it with the same time, as they read the same row. */
const GAVE = { thumbs: ago(28), photos: ago(25), merge: ago(16), help: ago(14), team: ago(1) };
/** The details of the board's cards as the daemon sends them. `ask-team`: a question that blocks nothing, whose own row is the history. `h1`: a mission with a task in every state, a request with a complement and
 *  answers, a deliverable in every state (#217). `l6` and `ARCHIVE_DETAILS`: an older daemon's, with neither tasks nor request. */
export const BOARD_DETAILS: Record<string, Omit<OpenRigCardDetail, 'type' | 'requestId' | 'machineId' | 'id'>> = {
  h1: {
    thread: [
      { at: GAVE.thumbs, by: 'orch-lead@hold-dev', text: 'Générer les miniatures en tâche de fond', kind: 'handoff' },
      { at: GAVE.photos, by: 'orch-lead@hold-dev', text: 'Tester sur un dossier de 10 000 photos', kind: 'handoff' },
      { at: ago(20), by: 'dev-build@hold-dev', text: 'Implémenté : miniatures au premier scan, en tâche de fond, 256 px. PR ouverte.', kind: 'note' },
      { at: GAVE.merge, by: 'dev-build@hold-dev', text: 'Relire et fusionner la PR #12', kind: 'handoff' },
      { at: GAVE.help, by: 'dev-docs@hold-dev', text: 'Écrire la page d’aide', kind: 'handoff' },
      { at: ago(5), by: 'review@hold-dev', text: 'Relu. 10 000 photos : 41 s, mémoire stable. CI verte.', kind: 'note' },
      { at: ago(3), by: 'review@hold-dev', text: 'Fusionner la PR #12 maintenant ?', kind: 'ask' }
    ],
    proofs: [
      { kind: 'pr', label: '12', ref: 'pr:12', state: 'open' }, { kind: 'pr', label: '10', ref: 'pr:10', state: 'merged' }, { kind: 'pr', label: '9', ref: 'pr:9', state: 'closed' }, { kind: 'pr', label: '8', ref: 'pr:8', state: 'unverified' },
      { kind: 'ci', label: 'green', ref: 'ci:green', state: 'passed' }, { kind: 'ci', label: 'red', ref: 'ci:red', state: 'failed' }, { kind: 'review', label: 'pending', ref: 'review:pending', state: 'unverified' },
      { kind: 'branch', label: 'fix/thumbs', ref: 'branch:fix/thumbs' }, { kind: 'evidence', label: 'docs/mesures-miniatures.md', ref: 'docs/mesures-miniatures.md' }
    ],
    history: [
      { at: ago(60 * 26), from: 'ledge@external', to: 'orch-lead@hold-dev', state: 'handed-off', title: 'Miniatures au premier scan' },
      { at: GAVE.thumbs, from: 'orch-lead@hold-dev', to: 'dev-build@hold-dev', state: 'handed-off', title: 'Générer les miniatures en tâche de fond' },
      { at: GAVE.photos, from: 'orch-lead@hold-dev', to: 'qa@hold-dev', state: 'in-progress', title: 'Tester sur un dossier de 10 000 photos', first: 'dev-build@hold-dev', moves: [{ at: ago(22), from: 'dev-build@hold-dev', to: 'qa@hold-dev' }] },
      { at: GAVE.merge, from: 'dev-build@hold-dev', to: 'review@hold-dev', state: 'blocked', title: 'Relire et fusionner la PR #12' },
      { at: GAVE.help, from: 'dev-docs@hold-dev', to: 'dev-docs@hold-dev', state: 'blocked', title: 'Écrire la page d’aide' }
    ],
    tasks: [
      { id: 'qitem-20261222-merge', title: 'Relire et fusionner la PR #12', seat: 'review@hold-dev', state: 'mine', kind: 'question', at: ago(3), text: 'Fusionner la PR #12 maintenant ?' },
      { id: 'qitem-20261222-mica', title: 'Tester sur un dossier de 10 000 photos', seat: 'qa@hold-dev', state: 'running', kind: 'working', at: ago(6), text: 'Deuxième passe en cours.' },
      { id: 'qitem-20261222-doc', title: 'Écrire la page d’aide', seat: 'dev-docs@hold-dev', state: 'waiting', kind: 'held', at: ago(12), text: 'la fusion de la PR #12' },
      { id: 'qitem-20261222-thumbs', title: 'Générer les miniatures en tâche de fond', seat: 'dev-build@hold-dev', state: 'done', kind: 'delivered', at: ago(16), text: 'PR #12 ouverte.' },
      { id: 'qitem-20261221-old', title: 'Miniatures dans le fil principal', seat: 'dev-build@hold-dev', state: 'canceled', kind: 'canceled', at: ago(60 * 25), text: 'Remplacée par la tâche de fond.' }
    ],
    request: { at: ago(60 * 26), text: 'Afficher les miniatures sans bloquer le premier scan.', followups: [{ at: ago(18), text: 'Pense au cas d’un dossier de 10 000 photos.' }],
      answers: [{ at: ago(26), question: 'Quelle taille pour les miniatures ?', text: '256 px' }, { at: ago(10), question: 'Garder les miniatures entre deux scans ?', text: 'Oui, dans le cache' }] }
  },
  l3: {
    thread: [{ at: ago(6), by: 'codex@ledge-dev', text: 'La correction est prête. L’envoi attend ton accord.', kind: 'note' }], proofs: [], history: [{ at: ago(14), from: 'ledge@external', to: 'orch-lead@ledge-dev', state: 'in-progress', title: 'Libellé du bouton voix' }],
    tasks: [{ id: 'qitem-20261222-voice', title: 'Envoyer la correction du libellé', seat: 'codex@ledge-dev', state: 'mine', kind: 'permission', at: ago(4), text: 'Autoriser : git push origin fix/voice-label ?' }],
    request: { at: ago(14), text: 'Corriger le libellé du bouton voix.', followups: [], answers: [] }
  },
  'ask-team': {
    thread: [{ at: GAVE.team, by: 'coord-agent@ledge', text: 'Lancer l’équipe « starter » sur kl-ledge/hold pour ça ?', kind: 'ask' }], proofs: [],
    history: [{ at: GAVE.team, from: 'coord-agent@ledge', to: 'ledge@external', state: 'pending', title: 'Lancer l’équipe « starter » ?' }], tasks: []
  },
  t1: {
    thread: [], proofs: [], history: [{ at: ago(4), from: 'dev-back@ledge-dev', to: 'qa@ledge-dev', state: 'in-progress', title: 'Relire le format du fichier CSV' }],
    tasks: [{ id: 't1', title: 'Relire le format du fichier CSV', seat: 'qa@ledge-dev', state: 'running', kind: 'working', at: ago(2), text: 'Relecture commencée.', loose: true }]
  },
  l6: { thread: [{ at: ago(30), by: 'dev-2@ledge-dev', text: 'La mise à jour de la doc est commencée.', kind: 'note' }], proofs: [], history: [{ at: ago(34), from: 'coord-agent@ledge', to: 'dev-2@ledge-dev', state: 'in-progress' }] }
};

// ── #217: one request followed to its end ──
/** The states of one request, in order, as the real board gives them (packages/ledge/src/daemon/openrigBoard.ts) for these rows of the queue:
 *  the request to the coordinator, handed on to the lead; two rows of the lead with their `slice:` tag; one more that its agent made with no
 *  tag; the tests handed back without the mission's tag; the lead's handoff to the coordinator; and the result, a row of its own to the person. */
export const WALK_STEPS = ['sent', 'parallel', 'permission', 'allowed', 'resumed', 'second', 'refused', 'again', 'attached', 'returned', 'delivered'] as const;
export type WalkStep = (typeof WALK_STEPS)[number];
export const WALK = { mission: 'ledge-exporter-les-rapports-en-csv-4f1c2a9b', title: 'Exporter les rapports en CSV', request: 'Exporter les rapports en CSV, avec le même filtre de dates que l’écran.',
  run: 'pnpm --filter hold test:e2e export-csv.spec.ts', push: 'git push origin main' };
const COORD = 'coord-agent@ledge', LEAD = 'orch-lead@hold-dev', BUILD = 'dev-build@hold-dev', QA = 'qa@hold-dev', DOCS = 'dev-docs@hold-dev', ME = 'ledge@external';
const REPORT = `Les rapports s’exportent en CSV depuis l’écran, avec le filtre de dates en cours.

## Vérifié

| Cas | Lignes | Résultat |
|---|---:|---|
| Un mois | 1 240 | bon |
| Aucun rapport | 0 | en-têtes seuls |

- le fichier s’ouvre dans Excel ;
- la page d’aide explique l’export.

La PR #21 attend ta fusion.`;
/** When each request's walkthrough began: its times are counted from there, so that nothing already shown moves from step to step. */
const begun = new Map<string, number>();
/** The board, the details and the asks at one step; `id` is the request's row, which names its card. */
export function walk(step: WalkStep, id: string): { board: ReturnType<typeof BOARD>; details: typeof BOARD_DETAILS; asks: HumanAsk[] } {
  const n = WALK_STEPS.indexOf(step), from = (s: WalkStep) => n >= WALK_STEPS.indexOf(s), over = step === 'delivered';
  const start = begun.get(id) ?? begun.set(id, Date.now()).get(id)!, ago = (min: number) => new Date(start - min * 60_000).toISOString();
  const at = { asked: ago(30), lead: ago(28), split: ago(26), taken: ago(25), help: ago(14), run: ago(2), allow: ago(0.9), push: ago(0.8), refuse: ago(0.7), attach: ago(0.6), back: ago(0.5), pr: ago(0.4), end: ago(0.3), news: ago(0.2) };
  const held = step === 'permission' ? QA : step === 'second' ? BUILD : null;
  const sent = step === 'allowed' ? { at: at.allow, seat: QA, what: 'allowed' as const } : step === 'refused' ? { at: at.refuse, seat: BUILD, what: 'refused' as const } : undefined;
  const blocked = step === 'permission' ? at.run : at.push, command = step === 'permission' ? WALK.run : WALK.push, question = `Autoriser : ${command} ?`;
  const asks = !held ? [] : [permissionOf(q(`ask-${step}`, held, 'hold-dev', held === QA ? 'qa' : 'dev', question, question, [['allow', 'Allow'], ['deny', 'Deny']]), command)];

  type Task = NonNullable<OpenRigCardDetail['tasks']>[number];
  /** A task of a seat at work, unless it waits for the person or has not moved since their answer. */
  const live = (row: string, title: string, seat: string, since: string): Task => (seat === held ? { id: row, title, seat, state: 'mine', kind: 'permission', at: blocked, text: question }
    : seat === sent?.seat ? { id: row, title, seat, state: 'waiting', kind: 'blocked', at: sent.at } : { id: row, title, seat, state: 'running', kind: 'working', at: since });
  const done = (row: string, title: string, seat: string, when: string, text?: string): Task => ({ id: row, title, seat, state: 'done', kind: 'delivered', at: when, ...(text ? { text } : {}) });
  const FILE = 'Écrire le fichier CSV', TESTS = 'Tester l’export dans Chrome', HELP = 'Écrire la page d’aide de l’export', BACK = 'Tests de l’export faits';
  const tasks: Task[] = step === 'sent' ? [{ id, title: WALK.title, seat: COORD, state: 'waiting', kind: 'unclaimed', at: at.asked }] : over
    ? [done('qitem-csv-end', 'Export CSV prêt', COORD, at.end), done('qitem-csv-file', FILE, BUILD, at.pr, 'PR #21 ouverte, CI verte.'), done('qitem-csv-help', HELP, DOCS, at.pr), done('qitem-csv-back', BACK, LEAD, at.back)]
    : [
      ...(from('returned') ? [{ id: 'qitem-csv-back', title: BACK, seat: LEAD, state: 'waiting' as const, kind: 'unclaimed' as const, at: at.back }] : []),
      ...(from('attached') ? [live('qitem-csv-help', HELP, DOCS, at.help)] : []),
      ...(from('returned') ? [] : [live('qitem-csv-tests', TESTS, QA, at.taken)]), live('qitem-csv-file', FILE, BUILD, at.taken),
      { id: 'qitem-csv-lead', title: WALK.title, seat: LEAD, state: 'waiting', kind: 'blocked', at: at.taken, text: FILE }
    ];
  const history: OpenRigCardDetail['history'] = [
    { at: at.asked, from: ME, to: COORD, state: from('parallel') ? 'handed-off' : 'pending', title: WALK.title },
    ...(from('parallel') ? [{ at: at.lead, from: COORD, to: LEAD, state: over ? 'handed-off' : 'blocked', title: WALK.title }, { at: at.split, from: LEAD, to: BUILD, state: over ? 'done' : 'in-progress', title: FILE }, { at: at.split, from: LEAD, to: QA, state: from('returned') ? 'handed-off' : 'in-progress', title: TESTS }] : []),
    ...(from('attached') ? [{ at: at.help, from: BUILD, to: DOCS, state: over ? 'done' : 'in-progress', title: HELP }] : []),
    ...(from('returned') ? [{ at: at.back, from: QA, to: LEAD, state: over ? 'done' : 'pending', title: BACK }] : []),
    ...(over ? [{ at: at.end, from: LEAD, to: COORD, state: 'done', title: 'Export CSV prêt' }] : [])
  ];
  /** The permissions the person settled so far, as OpenRig words its question and its choices. */
  const settled = [...(from('allowed') ? [{ at: at.allow, text: 'Allow', permission: 'allowed' as const, action: WALK.run, seat: QA }] : []), ...(from('refused') ? [{ at: at.refuse, text: 'Deny', permission: 'refused' as const, action: WALK.push, seat: BUILD }] : [])];
  // The thread titles every row given but the request's own, then what was said.
  const thread: OpenRigCardDetail['thread'] = [
    ...history.slice(1).map(h => ({ at: h.at, by: h.from, text: h.title!, kind: 'handoff' as const })),
    ...settled.map(({ seat: _, ...a }) => ({ ...a, by: ME, kind: 'answer' as const })),
    ...(over ? [{ at: at.pr, by: BUILD, text: 'PR #21 ouverte, CI verte.', kind: 'note' as const }, { at: at.news, by: COORD, text: 'Export CSV prêt', kind: 'note' as const }] : [])
  ];
  const top = over ? COORD : held ?? sent?.seat ?? (step === 'sent' ? COORD : from('attached') ? DOCS : BUILD);
  const mine = card(id, { mission: WALK.mission, title: WALK.title, lead: step === 'sent' ? COORD : LEAD, stamp: step, holder: { seat: top, ...(over ? {} : { activity: held ? 'needs_input' : sent || step === 'sent' ? 'idle' : 'running' }) },
    ...(step === 'sent' ? { column: 'waiting', kind: 'unclaimed', since: at.asked, row: id, waitsOn: { kind: 'nobody', text: 'personne n’y travaille' } } : over ? { column: 'delivered', kind: 'delivered', since: at.end, row: 'qitem-csv-end', updates: 1, fact: 'PR #21 ouverte, CI verte.' }
      : held ? { column: 'mine', kind: 'permission', since: blocked, asks: asks.map(a => a.id), row: held === QA ? 'qitem-csv-tests' : 'qitem-csv-file', waitsOn: { kind: 'question', text: question, qitemId: asks[0]!.id } }
      : sent ? { column: 'waiting', kind: 'blocked', since: sent.at, sent, row: sent.seat === QA ? 'qitem-csv-tests' : 'qitem-csv-file' } : { since: from('attached') ? at.help : at.taken, row: from('attached') ? 'qitem-csv-help' : 'qitem-csv-file', fact: from('attached') ? HELP : FILE }) });
  const loose = from('second') && !from('attached') ? [card('qitem-csv-help', { loose: true, title: HELP, since: at.help, row: 'qitem-csv-help', holder: { seat: DOCS, activity: 'running' } })] : [];
  const base = BOARD(), board = { ...base, missions: over ? base.missions : [...base.missions, { id: WALK.mission, title: WALK.title }], cards: [mine, ...loose, ...BOARD_CARDS.filter(c => c.column !== 'mine' && !c.loose)] };
  return {
    board, asks, details: {
      ...BOARD_DETAILS,
      [id]: { thread, history, tasks, request: { at: at.asked, text: WALK.request, followups: [], answers: settled.map(({ seat, ...a }) => ({ ...a, question: `Allow ${seat} to Bash: ${a.action}?` })) },
        ...(from('attached') ? { attached: [{ at: at.attach, title: HELP, as: 'existing' as const }] } : {}), reports: over ? [{ id: 'qitem-csv-news', at: at.news, by: COORD, title: 'Export CSV prêt', text: REPORT }] : [],
        proofs: over ? [{ kind: 'pr', label: '21', ref: 'pr:21', state: 'open' }, { kind: 'ci', label: 'green', ref: 'ci:green', state: 'passed' }, { kind: 'review', label: 'approved', ref: 'review:approved', state: 'passed' }] : from('returned') ? [{ kind: 'review', label: 'approved', ref: 'review:approved', state: 'passed' }] : [] },
      'qitem-csv-help': { thread: [], proofs: [], history: [{ at: at.help, from: BUILD, to: DOCS, state: 'in-progress', title: HELP }], tasks: [{ id: 'qitem-csv-help', title: HELP, seat: DOCS, state: 'running', kind: 'working', at: at.help, loose: true }] }
    }
  };
}
