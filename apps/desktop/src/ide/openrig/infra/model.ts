import type { BoardView } from '@ledge/fleet/openrigBoard';
import { daemonDown, type BoardCard, type OpenRigInfra, type OpenRigState, type OpenRigUpdateView } from '@ledge/protocol';
import type { Messages } from '../../../i18n/messages';
import { coordinationOf, isRunning, kernelLeft, listedRigs } from '../../../openrig/model';
import { updateCardOf, type UpdateCard } from './updateModel';

/** « OpenRig › Infrastructure » (#164, docs/mockups/ledge-openrig-screens-complete.html `infra`) as pure functions: what each card may
 *  claim, and their order. The rule of the screen: what was not read, or not whole, is never `ok`. */

export type CardId = 'supervision' | 'daemon' | 'coordinator' | 'gateway' | 'tmux' | 'machines' | 'health' | 'usage' | 'updates';
/** `quiet`: nothing to say, or not known. */
export type Tone = 'ok' | 'warn' | 'bad' | 'quiet';
export interface InfraInput {
  state: OpenRigState | null;
  /** A start or a restart is under way: `state` still says stopped, and the screen does not. */ starting?: boolean;
  /** OpenRig started a moment ago: a board that has not reached it yet is on its way, not unreadable. */ settling?: boolean;
  /** The machine's clock in the first state that said what `state` says of OpenRig's daemon. */ since?: string;
  /** The machine's last reading, kept beside an error; null while the only one is from before OpenRig's last start. */ infra: OpenRigInfra | null;
  /** The board when it is fresh; null when it is not (`stale`), so that nothing old is counted as current. */ board: BoardView | null;
  error?: 'offline' | 'outdated' | 'failed';
  /** The reading was left by an earlier visit, and no answer has come since. */ old?: boolean;
  /** OpenRig's update and backups; null before the first answer, absent where the machine's Ledge has none. */ update?: OpenRigUpdateView | null;
}

const CARDS: readonly CardId[] = ['supervision', 'daemon', 'coordinator', 'gateway', 'tmux', 'machines', 'health', 'usage', 'updates'];
const OFFLINE: readonly CardId[] = ['daemon', 'supervision', 'coordinator', 'machines'];
const OUTDATED: readonly CardId[] = ['daemon', 'coordinator', 'machines'];

/** Whether the reading saw OpenRig's daemon: its process, or its answer. */
export const sawDaemon = (infra: OpenRigInfra | null): boolean => infra?.supervision?.pid !== undefined || infra?.daemon !== undefined;

/** OpenRig is known to be down on this machine. `stale` (`rig status` found its record of a process that is gone) is not when the
 *  machine has seen a daemon run since, started by hand after a crash: that is not knowing. A process read before is the one that died. */
export const isStopped = ({ state, infra, since }: Pick<InfraInput, 'state' | 'infra' | 'since'>): boolean =>
  state !== null && state.installed && daemonDown(state.daemon.state)
  && !(state.daemon.state === 'stale' && infra !== null && sawDaemon(infra) && Date.parse(infra.at) >= Date.parse(since ?? state.at));

/** What the reading still says: nothing from before a daemon that cannot answer it, and once OpenRig is stopped neither its process nor
 *  what only it knows (daemon, health, usage), however old the reading is. */
export function readingOf(i: InfraInput): OpenRigInfra | null {
  const { infra, error } = i;
  if (!infra || error === 'outdated') return null;
  if (!isStopped(i)) return infra;
  const { daemon: _d, health: _h, usage: _u, supervision, ...rest } = infra;
  return { ...rest, ...(supervision ? { supervision: { kind: 'none', unitInstalled: supervision.unitInstalled } } : {}) };
}

/** Whether the read names this part as failed: absent, or there but only in part. */
export const partFailed = (infra: OpenRigInfra | null, part: CardId): boolean => infra?.failed.includes(part) === true;

export const stalledCards = (board: BoardView): BoardCard[] => board.cards.filter(c => c.kind === 'stalled');
/** The planned wakes, the next one first: the board gives `wake` to every outside wait, only those with a due time are wakes. */
export const wakeCards = (board: BoardView): BoardCard[] =>
  board.cards.filter(c => c.waitsOn?.kind === 'wake' && c.waitsOn.at !== undefined).sort((a, b) => Date.parse(a.waitsOn!.at!) - Date.parse(b.waitsOn!.at!));

/** null: not known. A board read in part cannot say there is none. */
export function healthCounts(i: InfraInput): { stuck: number | null; wakes: number | null; stalled: number | null } {
  if (isStopped(i)) return { stuck: null, wakes: null, stalled: null };
  const { board } = i;
  const count = (cards: (b: BoardView) => BoardCard[]): number | null => {
    if (!board) return null;
    const n = cards(board).length;
    return n === 0 && board.partial ? null : n;
  };
  return { stuck: readingOf(i)?.health?.stuckOpen ?? null, wakes: count(wakeCards), stalled: count(stalledCards) };
}

function supervisionTone(infra: OpenRigInfra | null): Tone {
  const kind = infra?.supervision?.kind, inLedge = infra?.tmux?.inLedge ?? null;
  if (kind === 'ledge' || inLedge === true) return 'bad';
  return (kind === 'unit' || kind === 'scope' || kind === 'session') && inLedge === false ? 'ok' : 'quiet';
}

/** Where who receives the operator's messages stands, the coordinator or the kernel, while OpenRig runs. */
export function coordinatorSays(state: OpenRigState): 'ready' | 'starting' | 'stopped' | 'unknown' {
  const { mode, rig } = coordinationOf(state);
  const said = mode === 'coordinator' ? state.coordinator?.state ?? (rig && isRunning(rig) ? 'ready' : 'stopped') : mode === 'kernel' ? state.kernel.state : 'unknown';
  return said === 'ready' || said === 'starting' || said === 'unknown' ? said : 'stopped';
}

function coordinatorTone(state: OpenRigState | null): Tone {
  if (!state || state.daemon.state !== 'running') return 'quiet';
  if (kernelLeft(state)) return 'warn';
  return coordinatorSays(state) === 'ready' ? 'ok' : 'quiet';
}

function gatewayTone(board: BoardView | null): Tone {
  if (!board || board.openrig !== 'ok') return 'quiet';
  const { state } = board.gate;
  return state === 'not_set_up' || state === 'needs_restart' ? 'warn' : state === 'ready' ? 'ok' : 'quiet';
}

function healthTone(i: InfraInput, infra: OpenRigInfra | null): Tone {
  const health = infra?.health;
  if (!health) return 'quiet';
  const { stuck, wakes, stalled } = healthCounts(i);
  if (health.findings.some(f => f.status === 'active') || (stalled ?? 0) > 0 || (stuck ?? 0) > 0) return 'warn';
  return health.findings.length > 0 || stuck === null || wakes === null || stalled === null ? 'quiet' : 'ok';
}

const updateOf = (i: InfraInput): UpdateCard => updateCardOf(i.update ?? null, i.state, i.since);
function updatesTone({ kind, place, pill }: UpdateCard): Tone {
  if (kind === 'attention') return 'bad';
  if (kind === 'available') return place === 'first' ? 'warn' : 'quiet';
  return kind === 'calm' && pill === 'current' ? 'ok' : 'quiet';
}

export function tonesOf(i: InfraInput): Record<CardId, Tone> {
  const { state, error } = i;
  const quiet = Object.fromEntries(CARDS.map(c => [c, 'quiet'])) as Record<CardId, Tone>;
  if (error === 'offline' || state?.installed === false) return quiet;
  const infra = readingOf(i), stopped = isStopped(i);
  // From the reading: `ok` only when it succeeded and read the part whole.
  const read = (part: CardId, tone: Tone): Tone => (tone === 'ok' && (error === 'failed' || i.old === true || partFailed(infra, part)) ? 'quiet' : tone);
  const tmux = infra?.tmux;
  const answers = infra?.daemon === undefined || infra.daemon.state === 'ready';
  return {
    ...quiet,
    supervision: read('supervision', supervisionTone(infra)),
    daemon: stopped ? 'warn' : read('daemon', state?.daemon.state === 'running' && answers ? 'ok' : 'quiet'),
    coordinator: coordinatorTone(state),
    gateway: stopped ? 'quiet' : gatewayTone(i.board),
    tmux: read('tmux', tmux?.state === 'degraded' ? 'warn' : tmux?.state === 'ok' && (tmux.sessions ?? 0) > 0 ? 'ok' : 'quiet'),
    health: read('health', healthTone(i, infra)),
    usage: read('usage', infra?.usage && infra.usage.seats.length > 0 ? 'ok' : 'quiet'),
    updates: i.update === undefined ? 'quiet' : updatesTone(updateOf(i))
  };
}

const RANK: Record<Tone, number> = { bad: 0, warn: 1, ok: 2, quiet: 2 };
/** What is to settle first, then the screen's own order; a stopped OpenRig is started before anything else, unless its update is what
 *  stopped it. The updates are the last card, after Machines when OpenRig is stopped, and the first of those that are as urgent when they have something to say; `update` absent, they have no card. */
export function orderOf(t: Record<CardId, Tone>, stopped: boolean, update?: UpdateCard): CardId[] {
  const holds = update?.kind === 'running' || update?.kind === 'attention';
  const rank = (c: CardId) => (holds && c === 'updates' ? -2 : stopped && c === 'daemon' ? -1 : RANK[t[c]]);
  const others: CardId[] = CARDS.filter(c => c !== 'updates');
  if (update) others.splice(update.place === 'first' ? 0 : stopped ? others.indexOf('machines') + 1 : others.length, 0, 'updates');
  return others.sort((a, b) => rank(a) - rank(b));
}

/** The cards on screen: offline, those whose last reading still helps; with an older Ledge, those it can fill. */
export const cardsOf = (i: InfraInput): readonly CardId[] =>
  i.error === 'offline' ? OFFLINE : i.error === 'outdated' ? OUTDATED
    : orderOf(tonesOf(i), isStopped(i), i.update === undefined ? undefined : updateOf(i));

/** « N points à régler », among the cards on screen: a stopped OpenRig and the health remarks have their own words. */
export function pointsOf(i: InfraInput): number {
  const tones = tonesOf(i);
  return cardsOf(i).filter(c => c !== 'health' && c !== 'daemon' && (tones[c] === 'bad' || tones[c] === 'warn')).length;
}

/** The menu's dot, for a card the screen draws: red when OpenRig or its seats depend on Ledge or its update waits for the person, hollow
 *  when stopped (not while it starts), amber for the gateway, a health remark or a new version. */
export function dotOf(i: InfraInput): 'off' | 'bad' | 'warn' | null {
  const tones = tonesOf(i), drawn = cardsOf(i);
  if (tones.supervision === 'bad' || (drawn.includes('updates') && tones.updates === 'bad')) return 'bad';
  if (i.error !== 'offline' && isStopped(i) && !i.starting) return 'off';
  return (['gateway', 'health', 'updates'] as const).some(c => drawn.includes(c) && tones[c] === 'warn') ? 'warn' : null;
}

export type ReportCopy = Messages['ide']['openrigPage']['infra']['report']['lines'] & { /** A moment as the screen writes it. */ when(iso: string): string };

/** OpenRig's detectors that may be named: an id is OpenRig's own text, so another one is not copied. */
const DETECTORS: readonly string[] = ['context.pressure', 'process.ceremony-amplification', 'process.review-carousel', 'process.redundant-wake-storm',
  'governance.stale-directive', 'governance.scope-admission-drift', 'seat.saved-setting-mismatch'];
/** A version is copied only when it looks like one: the machine sends it as free text. */
const versionOf = (v: string | undefined): string | undefined => /^v?(\d{1,4}\.\d{1,4}\.\d{1,4}(-(alpha|beta|rc|next|dev)(\.\d{1,4})?)?)$/.exec(v ?? '')?.[1];
const nodeVersionOf = (v: string | undefined): string | undefined => /^v?(\d{1,3}\.\d{1,3})(\.|$)/.exec(v ?? '')?.[1];

/** « Copier le rapport »: built only from facts named here (versions, states, counts, detector ids, times), so that no path, token,
 *  name, title, message or summary can reach it. What was not read reads unknown. */
export function reportText(i: InfraInput & { ledge: string; /** The daemon's `process.platform`, when it says it. */ platform?: string }, t: ReportCopy): string {
  const { state, error, board } = i;
  const infra = readingOf(i), stopped = isStopped(i), absent = state?.installed === false;
  const up = !absent && state?.daemon.state === 'running';
  const sup = infra?.supervision, inLedge = infra?.tmux?.inLedge;
  const systemd = sup && (sup.unitInstalled || sup.kind === 'unit' || sup.kind === 'scope') ? t.systemd : null;
  // Where OpenRig is absent nothing is read, which on Windows without WSL is always: its daemon's platform says enough.
  const named = infra?.system ?? (i.platform === 'win32' ? 'windows' : undefined);
  const system = (named && Object.hasOwn(t.systems, named) ? t.systems[named] : undefined) ?? t.unknown;

  const process = i.starting ? t.coordinator.starting
    : stopped ? t.stopped
    : !sup || sup.kind === 'unknown' ? t.unknown
    : sup.kind === 'unit' ? 'openrig-daemon.service' : sup.kind === 'scope' ? 'openrig-daemon-*.scope'
    : sup.kind === 'session' ? t.session : sup.kind === 'ledge' ? `ledge-daemon.service${t.inLedge}` : t.notFound;
  const terminals = inLedge ? t.tmuxInLedge : inLedge === false || (!sup && !stopped) ? null : t.tmuxUnknown;

  const mode = state ? coordinationOf(state).mode : null;
  const coordinator = !state || absent || i.starting ? t.unknown : stopped ? t.coordinator.stopped : !up ? t.unknown
    : mode === 'none' ? t.coordinator.none : mode === 'kernel' ? t.kernel(t.coordinator[coordinatorSays(state)]) : t.coordinator[coordinatorSays(state)];
  const gate = board?.openrig === 'ok' ? board.gate.state : undefined;
  const gateway = stopped ? t.waiting : up && gate && Object.hasOwn(t.gateway, gate) ? t.gateway[gate]! : t.unknown;

  const rigs = up ? listedRigs(state).filter(isRunning) : null;

  const health = infra?.health;
  const remarks = (): string => {
    if (!health) return t.healthUnknown;
    const { stuck, wakes, stalled } = healthCounts(i);
    const of = (status: 'active' | 'indeterminate', words: (n: number) => string): string | false => {
      const found = health.findings.filter(f => f.status === status);
      const ids = [...new Set(found.map(f => (DETECTORS.includes(f.detector) ? f.detector : t.otherDetector)))];
      return found.length > 0 && `${words(found.length)} (${ids.join(', ')})`;
    };
    const said = [of('active', t.remarks), of('indeterminate', t.toCheck), !!stuck && t.stuck(stuck), !!stalled && t.stalled(stalled)].filter((x): x is string => !!x);
    if (said.length === 0) return tonesOf(i).health === 'ok' ? t.none : t.healthUnknown;
    const partial = partFailed(infra, 'health') || stuck === null || wakes === null || stalled === null;
    return [...said, ...(partial ? [t.partial] : [])].join(', ');
  };

  const at = i.infra?.at ?? state?.at;
  // Only a time that parses is written.
  const read = at !== undefined && !Number.isNaN(Date.parse(at)) ? t.when(at) : null;
  const dated = error === 'offline' ? (read === null ? t.offlineUnread : t.offline(read)) : read !== null && (error === 'failed' || i.old) ? t.lastRead(read) : null;

  return [
    t.versions(versionOf(i.ledge) ?? t.unknown, absent ? t.notInstalled : versionOf(state?.version) ?? t.unknown, nodeVersionOf(infra?.daemon?.node) ?? t.unknown),
    t.machine([system, systemd].filter(Boolean).join(', ')),
    t.supervision([process, terminals].filter(Boolean).join(' · ')),
    t.front(coordinator, gateway),
    t.rigs(rigs ? t.running(rigs.length, rigs.reduce((n, r) => n + r.running, 0)) : t.unknown),
    t.health(remarks()),
    ...(dated ? [dated] : [])
  ].join('\n');
}
