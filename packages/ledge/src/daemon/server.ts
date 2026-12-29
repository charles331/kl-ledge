import { ledgePort } from '../port.js';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { Socket } from 'node:net';
import { createHash, randomUUID } from 'node:crypto';
import { homedir, hostname } from 'node:os';
import { mkdir } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { WebSocketServer, WebSocket } from 'ws';
import { NO_PROJECT, isRemoteProjectKey, MachineIdSchema, ProjectIdSchema, SESSION_LABEL_MAX, sessionOrderFor, withFoundClones, type Projects, cleanName, folderProblems, nameHolder, nameRefusal, nameTaken, namesInUse, openName, actionById, isArchived, LEDGE_GIVER, taskClosed, type BrainChoice, openDecision, REPORT_REPO, type ReportItem, transmissions, type Task, projectOf, type ChatAction, parseBroadcastAddress, type HumanAsk, PEER_TEXT } from '@ledge/protocol';
import { ledgeAnswers, ATTACHMENT_LOCAL_MAX, ATTACHMENT_MAX, DEFAULT_RELAY_URL, NOTE_NOT_TYPED, PROTOCOL_PORT, SshAliasSchema, offers, offersAutoMode, parseClientMessage, pendingKey, type AttachmentRef, type ImageUpload, type ClientMessage, type DaemonInfo, type MobileState, type Decision, type DecidedBy, type Pending, type ServerMessage, type Session, type SessionEvent, type Tool, type OmpApproval, type CloseHow, type ModelRefusal, type RefusalCode, type AdoptFailure, backendOf, type ModeRefusal, CLAUDE_SWITCH_MODES } from '@ledge/protocol';
import type { Store } from './store.js';
import { handBack, type History } from './history.js';
import { cycleTo, DECISION_MODE_MS, ModeOrigins } from './mode.js';
import { AttachmentError, AttachmentStore } from './attachments.js';
import { CaptureReducer } from './captureReducer.js';
import { withImages } from '../attachmentText.js';
import { isPaneAddress, isSeatSession, type Tmux } from '../tmux.js';
import { realProcesses, sameWhere, stopProcess, type Processes } from './processes.js';
import { createAdopter, type AdoptOptions } from './adopt.js';
import { adapterFor, type KeyPlan } from '../adapters/index.js';
import { Refusal, STALE, answersMessage, UNCHECKED, bottomLines, dialogMismatch, flatten, heldCommand, truncatedEditMatches, type HeldCommand, type PanePromptMatch, type SubmitCheck } from '../adapters/types.js';
import { verifyGone } from '../adapters/verify.js';
import { claudeGutter } from '../adapters/claude.js';
import { DETECT_LINES } from './poller.js';
import { answeredBy, codexAskOf, endsCodexAsk, isAsyncAsk, isCodexAsk, pendingTool, sameCodexAsk } from './state.js';
import { claudeOpenCall, claudeOpenCommand, claudeToolAnswered, claudeVersion, labelTranscript, resumeLabel } from './transcript.js';
import { SHELL_TOOLS, startShellWatch } from './shell.js';
import { agyHookEdit } from './files.js';
import { spawnControl } from '../mobile/terminal.js';
import { createAgentWaits, type AgentWaits } from './agentWaits.js';
import { agyCommands } from './agyCommands.js';
import { INPUT_MAX } from '../cli/hook.js';
import { pickName } from '../names.js';
import { readPeers, type ClaudePeer } from './peers.js';
import { agyModeArgs, agyResumeModeArgs, dropAgySettings, spawnSession, type TmuxTool } from '../spawn.js';
import { createOmpHost, type OmpHost } from './omp/host.js';
import { ompChoices } from './omp/catalog.js';
import { createOmpSeats, isOmpSeat, type OmpSeats } from './omp/seats.js';
import { inspectRepos } from './repos.js';
import { extraRoots, scanRepos } from './scan.js';
import { createFolder, listFolder, resolveFolder } from './folders.js';
import { overlayEnv, userEnv } from '../shell-path.js';
import { baseName, isWindowsPath, normalizePath, type AgentStatus, type InstallableTool } from '@ledge/protocol';
import { agentStatus, createAgentInstaller, runAgentCommand, type Installed } from './agents.js';
import { log } from '../log.js';
import { paths } from '../paths.js';
import { ensureDaemonToken, hostAllowed, requestAuthorized, selectDaemonProtocol, sessionKey, tokenEquals } from '../auth.js';
import { readMachines, writeMachines } from './machines.js';
import { localOrigins, readProjects, withLocalOrigins, writeProjects } from './projects.js';
import { readOrigin } from './scan.js';
import { readContextPrefs, readIsland, writeContextPrefs, writeIsland } from './island.js';
import { readDocument } from './documents.js';
import { cardMockups, createMockupDates, createMockupKeys, sessionMockups, type CardRow } from './mockups.js';
import { createModels, type Models } from './models.js';
import { agySlashRefusal, claudeSlashRefusal, createCommands, type Commands } from './commands.js';
import { createOpenRig, execRun, type OpenRig } from './openrig.js';
import { checkExternal, externalRefusal, externalSenderName, keyReused, notSaved } from './external.js';
import { createSeatForwarder, forwardEnv, rowId, type SeatForwarder, type SeatTaskOutcome } from './seatForward.js';
import { formatLedgeNotice, subRid } from './crossSession.js';
import { createRetryKeys, isRetryKey, requestPrint, type RetryKeysJournal } from './retryKeys.js';
import { createHumanChannel, fetchHttp, fetchHttpIn, type HumanChannelService } from './openrigHuman.js';
import { createGoals, type GoalsService } from './openrigGoals.js';
import { createMissions, type MissionsService } from './openrigMissions.js';
import { createGate, type GateService } from './openrigGate.js';
import { knownRequest } from './openrigProofs.js';
import { sentByAnswer } from './openrigSent.js';
import { createInfra, type InfraService } from './openrigInfra.js';
import { createSpecs, specErrorCode, type OpenRigSpecs } from './openrigSpecs.js';
import type { OpenRigUpdatesFor } from './openrigUpdates.js';
import { createSeats, type SeatsService } from './openrigSeats.js';
import { createMap, type MapService } from './openrigMap.js';
import { createBoard, deniedOf, restingWithWork, type BoardRead, type BoardService } from './openrigBoard.js';
import { createRequests, REQUEST_PREFIX, rowOfUnblock, type RequestsService } from './openrigRequests.js';
import { createResultWatch, seeNews } from './boardResults.js';
import { boardPushPayload, createBoardWatch, told, type BoardEvent, type BoardWatch } from './boardNotices.js';
import { readSeen, writeSeen } from './boardSeen.js';
import { isArchiveAfter, readArchiveAfter, writeArchiveAfter } from './boardArchive.js';
import { externalNameOf, itemsFor, parseBoardCards, peerNameOf, seatOf, type GateStatus, type MessageAck, type OpenRigBoardChanged, type OpenRigState } from '@ledge/protocol';
import { actionMessage, resolveRun, runGuard, type Resolved, type ResolveCtx } from './actions.js';
import { adoptedSeat, createMailbox, free, isAmbiguous, MAX_SEEN, reachable as mailReachable, recipientNamed, type MailboxDeps, type MailJournal } from './mailbox.js';
import { broadcastFromSession, broadcastFromUser } from './broadcast.js';
import { addFromUser, applyProposal, checkProposal, clearFlag, markChecked, noteInfos } from '../brain/write.js';
import { notesDir } from '../brain/notes.js';
import { failure as packFailure, listPacks, packImage, removePack, sharePack, writeExport, zipPack } from './packs.js';
import { createPackUploads } from './packUploads.js';
import { rememberedDownloads } from './downloads.js';
import { createGallery } from './gallery.js';
import { httpsGetBytes, type HttpsGetBytes } from './usage/net.js';
import { createTasks, type TasksJournal, type TaskWire } from './tasks.js';
import { createRoutines, routineSchemaRefusal, type Routines, type RoutinesJournal } from './routines.js';
import { createHandovers, heldNames } from './handover.js';
import { readTurn } from './context.js';
import type { createDaemonUpdater } from '../update/run-update.js';
import { serveSsh } from '../transport/ssh.js';
import { createHub, type Hub, type HubDeps } from './remote/hub.js';
import { attemptWithEnv } from './remote/link.js';
import type { MobileService } from '../mobile/service.js';
import { createPhoneGateway, type PhoneGateway } from '../mobile/gateway.js';
import { phoneLaunch } from '../mobile/launch.js';
import { createNotifier } from '../mobile/push/notifier.js';
import { decisionPayload, rigAskPayload } from '../mobile/push/triggers.js';
import { setAsideChatData, setAsideOperatorJournal } from './retired.js';
import { createAskWatch, createNoticeFeed, noticesOf } from './notices.js';
import { createAsides, type Asides } from './aside.js';
import { pushFor, resolvedFor } from '../mobile/push/triggers.js';
import { createChallengeStore } from '../mobile/challenges.js';
import { rpOf } from '../mobile/webauthn.js';
import { MAX_FRAME } from '../transport/frames.js';
import { createBrowserLive, type BrowserLiveService } from './browser/live.js';
import { enableLive } from './browser/enable.js';
import { createPaneHost, type PaneHost } from '../term/pane.js';
import { bornShell } from '../term/shell.js';
import { withIntegration } from '../term/shellIntegration.js';
import type { UsageService } from './usage/service.js';
import type { ForgeService } from './forge/service.js';
import { ForgeError, ForgeRefusal } from './forge/types.js';
import { execForge, installedCli, redact, type ForgeRun } from './forge/run.js';
import { signedInHosts } from './forge/hosts.js';
import { createIssue, issueBody, logExcerpt, systemLine } from './report.js';
import { LEDGE_VERSION } from '../version.js';
import { withoutSessionPlace, withSessionPlace } from '@ledge/fleet/projects';

/** A seat's session without what belonged to the harness it ran before: its request, its reply, its conversation, its model. */
export const KNOWS_NONE: ReadonlySet<string> = new Set();

/** A message as a front that knows the late thread item kinds `knows` may get it (`LATE_THREAD_KINDS`): a thread without the
 *  late items it does not know, an item of such a kind not at all (null). Every other message goes as it is. */
export function forFront(msg: ServerMessage, knows: ReadonlySet<string>): ServerMessage | null {
  if (msg.type === 'session.thread') { const items = itemsFor(msg.items, knows); return items.length === msg.items.length ? msg : { ...msg, items }; }
  if (msg.type === 'session.thread.item') return itemsFor([msg.item], knows).length ? msg : null;
  return msg;
}

function withoutHarness(s: Session): Session {
  const { pending: _p, lastReply: _r, transcriptPath: _t, agentSessionId: _a, agentSessionFile: _f, model: _m, effort: _e, modelNext: _n, queue: _q, backend: _b, ...rest } = s;
  return { ...rest, helpers: [] };
}

/** The OpenRig runtimes Ledge follows as a session, and the harness each one is. */
const SEAT_TOOLS: Readonly<Record<string, Tool>> = { 'claude-code': 'claude', codex: 'codex', omp: 'omp' };

/** How each agent resumes the folder's last conversation, all verified (Cursor Agent and Antigravity CLI: `--continue`). */
export const CONTINUE_ARGS: Record<TmuxTool, string[]> = { claude: ['--continue'], codex: ['resume', '--last'], cursor: ['--continue'], agy: ['--continue'] };

/** How each agent continues one conversation by its own id (Claude Code and Cursor Agent `--resume <id>`, Codex `resume <id>`,
 *  Antigravity CLI `--conversation <id>`, which does not keep the model: a resume names it again, see `session.resume`). */
export const RESUME_ARGS: Record<TmuxTool, (id: string) => string[]> = { claude: id => ['--resume', id], codex: id => ['resume', id], cursor: id => ['--resume', id], agy: id => ['--conversation', id] };

/** The agent's own conversation id: the one its hooks gave, else, for Claude Code, the name of its transcript file. */
export function resumeKey(s: Session): string | undefined {
  // OMP resumes by the exact journal, never by "the latest one of the folder" (spec 2026-10-20 §4).
  if (s.tool === 'omp') return s.agentSessionFile;
  if (s.agentSessionId) return s.agentSessionId;
  return s.tool === 'claude' && s.transcriptPath ? basename(s.transcriptPath, '.jsonl') : undefined;
}

/** The harnesses that take extra folders, and how: Claude's option takes them all (`claude --add-dir a b -- "prompt"`),
 *  Antigravity CLI's one each (`agy --add-dir a --add-dir b`). */
export const MULTI_DIR_ARGS: Partial<Record<TmuxTool, (dirs: string[]) => string[]>> = { claude: dirs => ['--add-dir', ...dirs], agy: dirs => dirs.flatMap(d => ['--add-dir', d]) };

/** How each agent takes a model (#58): Claude Code `--model`, Codex `-m` (also after `resume`), Cursor Agent `--model`. */
export const MODEL_ARGS: Record<TmuxTool, (model: string) => string[]> = { claude: m => ['--model', m], codex: m => ['-m', m], cursor: m => ['--model', m], agy: m => ['--model', m] };
/** How each agent takes an effort; Cursor Agent has none apart from its model id (`gpt-5.3-codex-high`). */
export const EFFORT_ARGS: Partial<Record<TmuxTool, (effort: string) => string[]>> = { claude: e => ['--effort', e], codex: e => ['-c', `model_reasoning_effort="${e}"`], agy: e => ['--effort', e] };

/** The agent's arguments for a `session.launch`: the resume flag, the model and effort, then the first instruction as the positional prompt. */
export function launchArgs(msg: { tool: TmuxTool; prompt?: string; continue?: boolean; dirs?: string[]; model?: string; effort?: string }): string[] {
  const prompt = msg.prompt?.trim();
  const more = msg.dirs?.length ? MULTI_DIR_ARGS[msg.tool]?.(msg.dirs) : undefined;
  const model = msg.model ? MODEL_ARGS[msg.tool](msg.model) : [];
  const effort = msg.effort ? EFFORT_ARGS[msg.tool]?.(msg.effort) ?? [] : [];
  // Antigravity CLI takes the first prompt of an interactive session with `--prompt-interactive=<prompt>` so a prompt starting with `-` is never parsed as a flag.
  if (msg.tool === 'agy') return [...(msg.continue ? CONTINUE_ARGS.agy : []), ...model, ...effort, ...(more ?? []), ...(prompt ? [`--prompt-interactive=${prompt}`] : [])];
  // The `--` only follows --add-dir: the option is variadic and would swallow the prompt.
  return [...(msg.continue ? CONTINUE_ARGS[msg.tool] : []), ...model, ...effort, ...(more ?? []), ...(prompt ? [...(more ? ['--'] : []), prompt] : [])];
}

export { resolveFolder };

/** A deny with a note whose deny keys went but whose input box never came back: refused, the note not typed (NOTE_NOT_TYPED). */
class NoteNotTyped extends Refusal { constructor() { super('denied, but the note could not be typed', NOTE_NOT_TYPED); } }

/** Where `handle` sends its answers: the one socket that asked, or the phone gateway's device. */
type Reply = (m: ServerMessage) => void;

/**
 * Origins allowed to open a WebSocket: the Tauri overlay (packaged and dev server). A browser always
 * sends Origin, so any other web page is refused; Node clients (hook, launcher, status) send none.
 * Origin is not enough: every client must also present the daemon token, and Host must be loopback.
 */
/** How long the hooks of a deleted session are ignored: its late SessionEnd or last Stop must not bring it back. */
export const DELETED_TTL_MS = 5 * 60 * 1000;
/** How long after a model change the end hooks of the agent it replaced are ignored: they must not end the new one. */
export const RESPAWN_HOOKS_MS = 10 * 1000;

export const ALLOWED_ORIGINS: readonly string[] = [
  'tauri://localhost', 'http://tauri.localhost', 'https://tauri.localhost', 'http://localhost:1420', 'http://127.0.0.1:1420',
  // Desktop's Vite dev server (spec 2026-10-14 §5.4)
  'http://localhost:1421', 'http://127.0.0.1:1421'
];

export function originAllowed(origin: string | undefined): boolean {
  return origin === undefined || ALLOWED_ORIGINS.includes(origin);
}

function requestPath(url: string | undefined): string {
  const raw = url ?? '/';
  const q = raw.indexOf('?');
  return q === -1 ? raw : raw.slice(0, q);
}

/** Why a handshake is refused, or null when path, origin, host and token all pass. The reason is safe to log. */
function refusal(req: IncomingMessage, token: string): 'path' | 'origin' | 'host' | 'auth' | null {
  const path = requestPath(req.url);
  if (!(path === '/' || path === '/peer' || (path.startsWith('/ssh/') && SshAliasSchema.safeParse(path.slice(5)).success))) return 'path';
  if (!originAllowed(req.headers.origin)) return 'origin';
  if (!hostAllowed(req.headers.host)) return 'host';
  if (!requestAuthorized(req.headers, token)) return 'auth';
  return null;
}

/** Plain HTTP is not a daemon API. 401, and no CORS headers, so a browser page cannot read the response. */
function unauthorized(req: IncomingMessage, res: ServerResponse): void {
  req.resume();
  const body = 'Unauthorized\n';
  res.writeHead(401, { 'Content-Type': 'text/plain; charset=utf-8', 'Content-Length': Buffer.byteLength(body), 'Cache-Control': 'no-store', Connection: 'close' });
  res.end(body);
}

export interface ServerHandle {
  port: number; close(): Promise<void>; broadcast(msg: ServerMessage): void;
  /** Remembers a session's terminal preview and broadcasts it; a client that connects later gets it after the snapshot. */
  preview(id: string, lines: string[]): void;
  /** Ledge is at work on OpenRig's version (#164): its own update waits. */
  openrigUpdating(): boolean;
  /** The OMP processes this daemon owns. */
  omp: OmpHost;
  /** Closes a session cleanly (its exit command, a kill as a last resort); rejects with a Refusal. */
  closeSession(id: string): Promise<{ how: CloseHow }>;
  /** Runs the unsent-images sweep now (it also runs at start and every 24 h). */
  sweepAttachments(): Promise<void>;
  /** Writes the resume labels that waited for their Claude process to end (the poller calls it every tick). */
  labelExited(): void;
  /** Full edit diffs captured from agy `PreToolUse` hooks, for truncated pane edit dialogs. */
  hookEdits(id: string): ReadonlyArray<{ path: string; body: string; tool: string }>;
  /** The commands agy announced and has not finished, for a command dialog that hides lines. */
  hookCommands(id: string): readonly HeldCommand[];
  /** #162: when the person last opened a board card (`openrig.card`), as the board counts its updates. */
  boardSeen?(cardId: string): string | undefined;
  /** A mode switch under way (issue #64 lot 3): the poller does not read the modes it passes through. */
  modeBusy(id: string): boolean;
  /** Which agy waits on a window that is not read, fed by the poller. */
  waits: AgentWaits;
}

/**
 * A permission request that left the pending untouched was dropped by the reducer (session exited, another
 * requester already holds the card, or the same helper asked twice). The main thread refining its own card is not a drop.
 */
function logDroppedRequest(id: string, ev: SessionEvent, before: Session | undefined, after: Session | undefined): void {
  if (ev.name !== 'PermissionRequest' || !after || after.pending !== before?.pending) return;
  const held = before?.pending;
  if (held && !held.helperId && !ev.helperId) return;
  const who = ev.helperId ? `helper ${ev.helperId}` : 'main thread';
  const why = after.state === 'exited' ? 'the session has exited'
    : held ? `${held.helperId ? `helper ${held.helperId}` : 'the main thread'} already holds the pending request` : 'nothing was set';
  log(`${who} permission for ${ev.tool ?? 'a tool'} on ${id} not routed: ${why}`);
}

/**
 * `launcher` is the command that runs this very CLI inside WSL (node + the built script): the overlay appends
 * `attach <id>` to it to open a terminal tab on a session. `home` is where `~` expands for `session.launch`.
 */
/** The reports an agent may have waiting on the user at once (issue #9). */
const REPORTS_OPEN_MAX = 5;

export async function startServer(opts: { store: Store; /** Tests: where `packs.export` writes, in place of the person's Downloads folder. */ downloads?: () => Promise<string>; /** Tests: the packs gallery's reader and where its files are, in place of GitHub. */ gallery?: { get: HttpsGetBytes; files: string }; /** What `daemon.stop` does (startDaemon: stop, then exit when run by the CLI). */ onStop?: () => void; /** The daemon's platform (tests): `daemon.stop` is for Windows only. */ platform?: NodeJS.Platform; /** Tests: the agents' finder and installer (native Windows). */ agents?: { status(): Promise<AgentStatus[]>; install(tool: InstallableTool): Promise<Installed>; installing(): InstallableTool | null }; tmux: Tmux; port?: number; host?: string; now?: () => string; verify?: { attempts?: number; intervalMs?: number }; confirmMs?: number; untilMs?: number; launcher?: string[]; home?: string; agentEnv?: () => Promise<NodeJS.ProcessEnv>; claudeBin?: string[]; daemon?: DaemonInfo; updater?: ReturnType<typeof createDaemonUpdater>; ssh?: typeof serveSsh; history?: History; machinesFile?: string; projectsFile?: string; islandFile?: string; contextFile?: string; scan?: typeof scanRepos; models?: Models; commands?: Commands; asides?: Asides; openrig?: OpenRig; seatForward?: SeatForwarder; human?: HumanChannelService; gate?: GateService;
  /** « OpenRig › Infrastructure » (#164): what keeps OpenRig running here and the end of its log; tests give their own. */ infra?: InfraService;
  /** « OpenRig › Spécifications » (#164): every team spec by its file; tests give their own. */ specs?: OpenRigSpecs;
  /** OpenRig's update and backups (#164): the daemon's own, recovered at start; tests give one or none. */ openrigUpdates?: OpenRigUpdatesFor;
  /** The gestures on one agent's seat (#164); tests give their own. */ seats?: SeatsService;
  /** The map of the teams (#164); tests give their own. */ map?: MapService;
  /** #162: the Missions board, the person's requests and gestures, and its notices; the timer reads the board this often once a front
   *  asked for it or OpenRig is followed from the start. Tests give their own. */ board?: BoardService; requests?: RequestsService; boardWatch?: BoardWatch; boardPollMs?: number;
  /** How long the gate's status is kept while OpenRig settles after a setup step or a daemon action (tests give a short one). */ gateSettleMs?: number;
  goals?: GoalsService; missions?: MissionsService; missionsPollMs?: number; mobile?: MobileService; mobileUnavailable?: string; omp?: OmpHost; ompSeats?: OmpSeats; browserLive?: BrowserLiveService; close?: { freeMs?: number; exitMs?: number }; processes?: Processes; adopt?: AdoptOptions; peers?: () => readonly ClaudePeer[];
  /** A mode switch's wait for each Shift+Tab (tests). */ modeTiming?: { stepMs?: number; waitMs?: number };
  /** Cross-machine sessions (spec 2026-12-02): the stores of the links to other machines' daemons; none, no link. */
  remote?: Pick<HubDeps, 'state' | 'outbox' | 'seen'> & Partial<Pick<HubDeps, 'attempt' | 'ackWaitMs'>>; mail?: MailJournal; tasks?: TasksJournal; retryKeys?: RetryKeysJournal; routines?: RoutinesJournal; handoverBriefMs?: number; attachments?: AttachmentStore;
  /** Reports (issue #9): how `gh` runs, whether it can create an issue, the system line, the daemon log read; a test gives its own. */
  report?: { run?: ForgeRun; ready?: () => Promise<boolean>; system?: () => Promise<string>; logFile?: string; login?: () => Promise<string | undefined> };
  /** Each harness's account limits (docs/mockups/ledge-harness-usage.html): the daemon's own, started with it; tests give one or none. */ usage?: UsageService;
  /** The pull and merge requests of the sessions' branches (lot 8a): the daemon's own, started with it; tests give one or none. */ forge?: ForgeService;
  /** The daemon's own (#40, D11): OpenRig's asks followed from the start, for the island's notices and the urgent asks' push, and the
   *  retired operator's journal (`ledge.sqlite`) and the removed chat's data (`chat.json`, `chat/`, `mobile/chat/`) set aside, never
   *  deleted. Tests leave it out. */ followRigs?: boolean }): Promise<ServerHandle> {
  const { store, tmux } = opts;
  const platform = opts.platform ?? process.platform;
  // `daemon.stop` (native Windows only): elsewhere the daemon is a service a front must not end.
  const stoppable = platform === 'win32' && !!opts.onStop;
  const now = opts.now ?? (() => new Date().toISOString());
  const launcher = opts.launcher ?? [process.execPath, process.argv[1] ?? 'ledge'];
  // Under systemd the daemon has the bare system environment (no PATH to the agents, no proxy): a launched agent gets
  // the user's on top of it, as a terminal would (the login shell's, or the registry's on native Windows).
  const agentEnv = opts.agentEnv ?? (async () => overlayEnv(process.env, await userEnv()));
  // Claude Code and Codex on native Windows: found, and installed on the user's click.
  const installer = createAgentInstaller({ platform, env: agentEnv });
  const agents = opts.agents ?? {
    status: async () => { const env = await agentEnv(); return Promise.all((['claude', 'codex'] as const).map(t => agentStatus(t, env, runAgentCommand))); },
    install: (tool: InstallableTool) => installer.install(tool),
    installing: () => installer.installing()
  };
  const offersAgents = platform === 'win32';
  const attachments = opts.attachments ?? new AttachmentStore(paths().attachments);
  /** The agents' processes, read from /proc: « Rattacher à Ledge » finds, checks and stops them (spec 2026-12-01 rattacher). */
  const processes = opts.processes ?? realProcesses();
  const reducer = new CaptureReducer();
  /** The routines' scheduler, made once the tasks exist: the mailbox tells it how each firing's line went, the relief reads it. */
  let routines: Routines | undefined;
  const omp = opts.omp ?? createOmpHost({ store, env: agentEnv, dir: join(paths().dir, 'omp'), now, attachments });
  // OpenRig on this machine (docs/mockups/ledge-openrig.html): `rig` runs with the login shell's PATH, as an agent would.
  const openrig = opts.openrig ?? createOpenRig({ env: agentEnv, platform, resolveSpec: id => specs.resolve(id) });
  /**
   * A session whose hooks come from an OpenRig seat (`dev-build@starter`) is that seat: its rig at once, its role (`dev.build`)
   * once OpenRig's listing names it. Read only when the seat is new to the session or its role is still unknown.
   */
  /** An OpenRig seat's life is OpenRig's: Ledge answers and writes to it, never stops, kills or relaunches it. */
  /** An OMP seat of OpenRig is followed for its state only: Ledge types nothing into its runner's pane. */
  const ompSeatReadOnly = (s: Session) => new Refusal(`${s.name} is the OpenRig OMP seat ${s.rig?.seat ?? ''}: Ledge follows its state only`, 'read_only');
  const rigOwned = (s: Session) => new Refusal(`${s.name} is the OpenRig seat ${s.rig?.seat ?? s.tmuxSession ?? ''}: stop or restart it from OpenRig`, 'read_only');
  /** A seat's pane on the user's default tmux server: once found, Ledge sees its screen, answers and writes to it as to its own. */
  const adoptSeat = (id: string, seat: string) => {
    const session = store.get(id);
    if (!session || session.source !== 'hook_only' || session.state === 'exited' || (session.tool !== 'claude' && session.tool !== 'codex')) return;
    void tmux.hasSession(seat).then(live => {
      const now2 = store.get(id);
      if (live && now2?.source === 'hook_only' && now2.state !== 'exited') store.upsert({ ...now2, source: 'rig', tmuxSession: seat });
    }).catch(e => log(`openrig: pane of ${seat} not found: ${(e as Error).message}`));
  };
  /** The session Ledge gives a seat it found itself: one per seat, the same after a restart of its rig. */
  const seatId = (seat: string) => `rig-${seat.replace(/[^A-Za-z0-9._-]/g, '-')}`;
  /**
   * Every running Claude Code, Codex or OMP seat of OpenRig, as a session on its pane (docs/mockups/ledge-openrig.html, view 3):
   * the ones whose hooks never reached Ledge (Codex's, an idle Claude's) included. A seat already followed is left as it is;
   * one found again after its rig restarted comes back as the same session. An OMP seat has no hook at all: its state comes
   * from OMP's journal (omp/seats.ts); Ledge neither shows its conversation nor writes to it.
   */
  async function discoverSeats(st: OpenRigState): Promise<void> {
    if (st.daemon.state !== 'running') return;
    const followed = new Map(store.all().filter(x => x.rig && x.state !== 'exited').map(x => [x.rig!.seat, x.id] as const));
    for (const r of st.rigs) for (const n of r.nodes) {
      const tool = SEAT_TOOLS[n.runtime];
      if (!tool || n.sessionStatus !== 'running') continue;
      const live = followed.get(n.session);
      if (live !== undefined) {
        // The seat now runs another harness under the same name (its rig relaunched from another spec): the session follows it,
        // so an OMP seat is never typed into as a Claude or Codex one, nor a Claude or Codex seat left unfollowed as an OMP one.
        const s = store.get(live);
        if (s && s.tool !== tool && (s.source === 'rig' || s.source === 'hook_only')) {
          // A seat known from its hooks only is put on its pane at the same time; without a pane yet, it waits for a next pass.
          if (s.source === 'hook_only' && !(await tmux.hasSession(n.session).catch(() => false))) continue;
          const cur = store.get(live);
          if (!cur || cur.state === 'exited' || cur.tool === tool) continue;
          store.upsert({ ...withoutHarness(cur), tool, state: 'idle', source: 'rig', tmuxSession: n.session, lastActivityAt: now() });
          log(`openrig: seat ${n.session} now runs ${n.runtime}`);
        }
        continue;
      }
      if (!(await tmux.hasSession(n.session).catch(() => false))) continue;
      // The session this seat had before (ended with its rig, archived since), else the one its id names: the same seat comes back as itself.
      const before = store.all().filter(x => x.rig?.seat === n.session).sort((a, b) => b.lastActivityAt.localeCompare(a.lastActivityAt))[0];
      const id = before?.id ?? seatId(n.session), old = store.get(id), at = now();
      const rig = { seat: n.session, name: r.name, role: n.logicalId };
      const cwd = (await tmux.paneCwd?.(n.session).catch(() => null)) ?? old?.cwd ?? '';
      if (old) {
        if (old.archivedAt) store.unarchive(id, at);
        const { exitedAt: _e, exitCode: _c, closedHow: _k, running: _d, pending: _p, ...rest } = store.get(id)!;
        // Back under the harness it runs now: the one it had before may not be it any more.
        const same = rest.tool === tool ? rest : { ...withoutHarness(rest as Session), tool };
        store.upsert({ ...same, state: 'idle', tmuxSession: n.session, source: 'rig', rig, lastActivityAt: at });
      } else {
        const name = pickName([...namesInUse(store.all()), ...heldNames(store.all())]);
        store.upsert({ id, name, tool, cwd, project: basename(cwd) || r.name, title: `${name} · ${n.logicalId}`,
          tmuxSession: n.session, state: 'idle', helpers: [], startedAt: at, startedSeen: true, lastActivityAt: at, source: 'rig', rig });
        log(`openrig: seat ${n.session} followed as ${name}`);
      }
      followed.set(n.session, id);
    }
    // A stopped OMP seat stays under its rig while OpenRig lists it (its rig stopped too), and leaves once the seat is gone from it.
    // Only a reading that lists seats says one is gone: a failed `rig ps` reads as no rig, a failed `rig ps --nodes` as rigs
    // without seats; a rig that counts seats but lists none was not read whole, its seats are kept.
    if (!st.rigs.some(r => r.nodes.length > 0)) return;
    const listed = new Set(st.rigs.flatMap(r => r.nodes.map(n => n.session)));
    const unsure = new Set(st.rigs.filter(r => r.seats > 0 && r.nodes.length === 0).map(r => r.name));
    for (const s of store.all()) {
      if (isOmpSeat(s) && s.rig && s.state === 'exited' && !isArchived(s) && !listed.has(s.rig.seat) && !unsure.has(s.rig.name)) {
        store.archive(s.id, now());
        log(`openrig: seat ${s.rig.seat} is gone from OpenRig`);
      }
    }
  }
  const SEATS_EVERY_MS = 30_000;
  /** The agents' own browsers, live (docs/mockups/ledge-browser-live.html); its changes go to the local fronts once they exist. */
  let emitBrowser: (m: ServerMessage) => void = () => {};
  const browserLive = opts.browserLive ?? createBrowserLive({ store, panePid: async name => (tmux.panePid ? tmux.panePid(name) : null), emit: m => emitBrowser(m), fronts: () => shellReplies });
  // An OMP seat drives its browser through `eval`: its result is a moment to keep an image.
  const ompSeats = opts.ompSeats ?? createOmpSeats({ store, onTool: (id, tool) => { if (tool === 'eval' || /browser/i.test(tool)) browserLive.poke(id); } });
  ompSeats.start();
  const seatTimer = setInterval(() => { void openrig.state().then(st => discoverSeats(st)).catch(e => log(`openrig: seats not read: ${(e as Error).message}`)); }, SEATS_EVERY_MS);
  seatTimer.unref?.();
  // « À toi » (docs/vision/ledge-human-channel-contract.md): what OpenRig asks the person, pushed whole to every front when it changes.
  // Lot 2 (docs/vision/ledge-goal-contract.md): goals given to Max, pushed whole to every front when OpenRig's queue moves, once a front
  // has asked for them. `rig` runs there as Ledge, never as a seat: `--source ledge@external` is then the source OpenRig records.
  const asLedge = async (): Promise<NodeJS.ProcessEnv> => {
    const e = { ...(await agentEnv()) };
    // Nor a seat's tmux pane: OpenRig also finds the sender from the pane, so a daemon started by hand in a seat would act as it.
    for (const k of Object.keys(e)) if (k.startsWith('OPENRIG_SESSION') || k === 'TMUX' || k === 'TMUX_PANE') delete e[k];
    return e;
  };
  const goals = opts.goals ?? createGoals({ state: () => openrig.state(), run: execRun(asLedge, platform) });
  // Messages and tasks for OpenRig seats (external senders spec §5.5): `rig` as Ledge, without the proxy.
  const seatForward = opts.seatForward ?? createSeatForwarder(execRun(async () => forwardEnv(await agentEnv())));
  let goalsFollowed = false, goalsTimer: NodeJS.Timeout | null = null, lastGoals = '';
  const pushGoals = () => {
    if (!goalsFollowed || goalsTimer) return;
    goalsTimer = setTimeout(() => {
      goalsTimer = null;
      void goals.list().then(l => {
        const key = JSON.stringify(l);
        if (key !== lastGoals) { lastGoals = key; broadcast({ type: 'openrig.goalsChanged', ...l }); }
      }).catch(e => log(`openrig goals: not read: ${(e as Error).message}`));
    }, 600);
  };
  // #54: the operator's thread's « Missions », read while a front that asked for it is connected, again on each queue event and on a
  // timer (a row's journal can change without an event), pushed whole to those fronts when it changes.
  const missions = opts.missions ?? createMissions({ state: () => openrig.state() });
  /** Each front that asked. */
  const missionsAskers = new Set<Reply>();
  let missionsTimer: NodeJS.Timeout | null = null, missionsPoll: NodeJS.Timeout | null = null;
  const lastMissions = new Map<Reply, string>();
  const pushMissions = () => {
    if (!missionsAskers.size || missionsTimer) return;
    missionsTimer = setTimeout(() => {
      missionsTimer = null;
      if (!missionsAskers.size) return;
      void missions.list().then(l => {
        const key = JSON.stringify(l);
        for (const r of missionsAskers) {
          if (key !== lastMissions.get(r)) { lastMissions.set(r, key); r({ type: 'openrig.missionsChanged', ...l }); }
        }
      }).catch(e => log(`openrig missions: not read: ${(e as Error).message}`));
    }, 600);
  };
  /** The last front that asked has gone: no more reading. */
  const leaveMissions = (r: Reply) => {
    lastMissions.delete(r);
    if (!missionsAskers.delete(r) || missionsAskers.size) return;
    if (missionsPoll) clearInterval(missionsPoll);
    missionsPoll = null;
  };
  const onQueueEvent = () => { pushGoals(); pushMissions(); pushBoard(); };
  /** Ledge's relay connector for the person `ledge` (#162): its outbox read every few seconds, and on each OpenRig event. Nothing is
   *  asked of OpenRig before the gate is set up. The envelopes are kept in its journal; the board shows them (Task 5). */
  const GATE_PULL_MS = 5_000;
  const gate = opts.gate ?? createGate({ state: () => openrig.state(), run: execRun(agentEnv, platform), act: a => openrig.act(a), dir: join(paths().dir, 'openrig') });
  // New envelopes are new updates on the cards: the board is read again.
  const pullGate = () => { void gate.pull().then(n => { if (n.length) pushBoard(); }).catch(e => log(`openrig gate: ${(e as Error).message}`)); };
  const gateTimer = setInterval(pullGate, GATE_PULL_MS);
  gateTimer.unref?.();
  const human = opts.human ?? createHumanChannel({ state: () => openrig.state(), run: execRun(agentEnv, platform), onEvent: () => { onQueueEvent(); pullGate(); },
    // Answers as the app « ledge » once the gate holds its token (#162); mission control otherwise.
    gate: { appToken: () => gate.appToken(), answersPath: join(paths().dir, 'openrig', 'answers.jsonl') } });
  /** « À toi »: OpenRig followed from the first front (desktop, TUI or phone) that asks; each change goes to all of them, and moves the goals. */
  const followAsks = () => human.start(l => {
    // The island's notices and the urgent asks' push (#40, D11): the daemon's own.
    const fresh = askWatch.read(l);
    if (fresh.length > 0) notifyAsks?.(fresh);
    tellNotices();
    broadcast({ type: 'openrig.asksChanged', ...l }); onQueueEvent();
  });
  // #162: the Missions board (docs/mockups/ledge-openrig-gate-board-flow.html). Read on a timer once a front asked for it or OpenRig is
  // followed from the start (its notices need it), again on each queue event and after each gesture; pushed whole to the fronts that
  // asked when it changes. The gate's status runs two `rig` commands: read at most every GATE_STATUS_MS, and right after a setup step.
  const openrigDir = join(paths().dir, 'openrig');
  const seenPath = join(openrigDir, 'board-seen.json');
  /** When the person last opened each card (`openrig.card`): the daemon's, so every front counts the same updates. */
  const boardSeen = readSeen(seenPath);
  const results = createResultWatch({ path: join(openrigDir, 'results-seen.json'), seen: id => boardSeen.get(id), log });
  /** How long an ended task stays in « Livré » on this machine, the same for every front; the archive has the ones before. */
  const archivePath = join(openrigDir, 'board-archive.json');
  let archiveAfterMs = readArchiveAfter(archivePath);
  /** What Ledge's own sessions say of a seat, for the board and the map alike. */
  const resting = (seat: string) => restingWithWork(store.all(), seat), deniedAt = (seat: string) => deniedOf(store.all(), id => opts.history?.items(id) ?? [], seat);
  /** The Missions card that shows a task, or a question to the person, from the board's last read. */
  const cardOf = (rowId: string): string | undefined => board.cardShowing(rowId);
  const map: MapService = opts.map ?? createMap({ state: () => openrig.state(), http: fetchHttpIn(3000), path: join(openrigDir, 'last-map.json'), cardOf, missionOf: id => { const on = cardOf(id); return on === undefined ? undefined : board.missionOf(on); }, background: resting, denied: deniedAt, acts: () => board.standing(), ...(opts.home ? { home: opts.home } : {}) });
  // Ouvrir les maquettes: their read keys and dates; the port is the server's once it listens.
  let servedPort = 0;
  const mockupKeys = createMockupKeys({ port: () => servedPort, allowOrigin: originAllowed });
  const mockupDates = createMockupDates();
  const mockupsHome = opts.home ?? process.env.HOME ?? '';
  /** The folders a seat's sessions work in, where a row's relative evidence is looked for: where each works now, then where it started. */
  const seatDirs = (seat: string): string[] => [...new Set(store.all().filter(x => x.rig?.seat === seat && !isArchived(x)).flatMap(x => [x.workdir, x.cwd].filter((d): d is string => !!d)))];
  const cardMockupsOf = (rows: readonly CardRow[]) => cardMockups(rows, seatDirs, { keys: mockupKeys, dates: mockupDates, home: mockupsHome });
  const board: BoardService = opts.board ?? createBoard({ state: async () => map.saw(await openrig.state()), http: fetchHttp, asks: async () => askWatch.asks(), journal: () => gate.journal(), seen: id => boardSeen.get(id), background: resting, workedAt: seat => map.workedAt(seat), denied: deniedAt, proofState: (ref, seat) => knownRequest(opts.forge?.state(), store.all(), ref, seat), archiveAfter: () => archiveAfterMs, mockups: cardMockupsOf });
  const requests = opts.requests ?? createRequests({ state: () => openrig.state(), run: execRun(asLedge, platform), http: fetchHttp, lastRow: id => board.lastRow(id), openRows: id => board.openRows(id), cardOf: r => board.cardOf(r), missionOf: id => board.missionOf(id), missionOfRow: id => board.missionOfRow(id), teamOf: id => board.teamOf(id), ownRow: id => board.ownRow(id), refresh: () => board.read(), missed: () => board.missed() });
  // `rig` as the person, never as a seat, and on this machine's OpenRig, whatever host `rig host select` chose for the command line:
  // the API's calls go there too. A stop may take longer than a read.
  const seats = opts.seats ?? createSeats({ state: () => openrig.state(), run: execRun(async () => ({ ...await asLedge(), OPENRIG_HOST_SELECTED: 'local' }), platform), http: fetchHttpIn(60_000), exclusive: async work => await openrig.exclusive?.(work) ?? null });
  const infra = opts.infra ?? createInfra({ state: () => openrig.state(), http: fetchHttpIn(2000), env: agentEnv, platform, ...(opts.home ? { home: opts.home } : {}) });
  const specs: OpenRigSpecs = opts.specs ?? createSpecs({ platform, run: execRun(agentEnv, platform), projects: () => projects.projects, settingsFile: join(openrigDir, 'specs.json'), exclusive: work => (openrig.exclusive ? openrig.exclusive(work) : work()), ...(opts.home ? { home: opts.home } : {}) });
  const updates = opts.openrigUpdates?.({ openrig, env: agentEnv, platform, ledgeUpdating: () => opts.updater?.running() ?? false });
  const boardWatch = opts.boardWatch ?? createBoardWatch({ path: join(openrigDir, 'board-notices.json') });
  const GATE_STATUS_MS = 30_000, GATE_SETTLE_MS = opts.gateSettleMs ?? 5_000, GATE_SETTLE_WINDOW_MS = 90_000;
  let gateRead: { at: number; status: Promise<GateStatus> } | undefined;
  /** Until when OpenRig may still be settling after a setup step or a daemon action: the status is then read again on every board
   *  read (at most every GATE_SETTLE_MS), so a restart that worked is not shown « injoignable » for the whole 30 s cache. */
  let gateSettlingUntil = 0;
  const gateStatus = (fresh = false): Promise<GateStatus> => {
    const settling = Date.now() < gateSettlingUntil;
    if (fresh || !gateRead || Date.now() - gateRead.at >= (settling ? GATE_SETTLE_MS : GATE_STATUS_MS)) {
      gateRead = { at: Date.now(), status: gate.status().then(st => {
        if (st.state === 'ready') gateSettlingUntil = 0;
        return st;
      }, e => { log(`openrig gate: status not read: ${(e as Error).message}`); return { state: 'unreachable' as const, isDefault: false, appAnswers: false }; }) };
    }
    return gateRead.status;
  };
  /** OpenRig was just changed: the cached status is dropped and read again until it settles. */
  const gateChanged = () => { gateRead = undefined; gateSettlingUntil = Date.now() + GATE_SETTLE_WINDOW_MS; };
  /** The board's notices on the phone (set once the notifier is). */
  let notifyBoard: ((e: BoardEvent) => void) | undefined;
  /** Whether a board notice can reach someone now (a phone that takes pushes). Without one, nothing is marked said: the notices stay
   *  pending until one can (#162, I2). */
  let boardHeard: () => boolean = () => false;
  /** What the board tells beyond its columns: a whole read only (a partial one would forget the cards it missed). */
  const watchBoard = async (r: BoardRead) => {
    if (r.openrig !== 'ok' || !notifyBoard || !boardHeard()) return;
    try {
      const cards = parseBoardCards(r.cards);
      if (r.partial) return; // a partial read would drop the missing cards' updates and close the day
      for (const e of await boardWatch.read(cards, board.merged(), board.ended(), board.asked())) notifyBoard?.(e);
      const titles = new Map(cards.filter(c => told(c, board.asked())).map(c => [c.id, c.title]));
      const evening = await boardWatch.evening(await gate.journal(), q => { const id = board.newsCardOf(q); return id !== undefined && titles.has(id) ? id : undefined; }, titles);
      if (evening) notifyBoard?.(evening);
    } catch (e) { log(`openrig board: notices not told: ${(e as Error).message}`); }
  };
  const readBoard = async (): Promise<Omit<OpenRigBoardChanged, 'type' | 'requestId' | 'machineId'>> => {
    const [r, gs] = await Promise.all([board.read(), gateStatus()]);
    await watchBoard(r);
    // 3A: a delivered request of the person's is said once on the island.
    const asked = board.asked();
    if (r.openrig === 'ok' && results.read(parseBoardCards(r.cards), c => asked.has(c.id) || c.id.startsWith(REQUEST_PREFIX), r.partial)) tellNotices();
    return { ...r, gate: gs, archiveAfterMs };
  };
  const boardAskers = new Set<Reply>();
  const lastBoard = new Map<Reply, string>();
  let boardTimer: NodeJS.Timeout | null = null, boardPoll: NodeJS.Timeout | null = null, boardReading = false;
  const tellBoard = (b: Omit<OpenRigBoardChanged, 'type' | 'requestId' | 'machineId'>) => {
    const key = JSON.stringify(b);
    for (const r of boardAskers) if (key !== lastBoard.get(r)) { lastBoard.set(r, key); r({ type: 'openrig.boardChanged', ...b }); }
  };
  /** One read now, unless one runs. */
  const tickBoard = () => {
    if (boardReading) return;
    boardReading = true;
    void readBoard().then(tellBoard).catch(e => log(`openrig board: not read: ${(e as Error).message}`)).finally(() => { boardReading = false; });
  };
  /** A read soon: several events, one read. */
  function pushBoard() {
    if (!boardPoll || boardTimer) return;
    boardTimer = setTimeout(() => { boardTimer = null; tickBoard(); }, 600);
  }
  const startBoard = () => {
    if (boardPoll) return;
    followAsks();
    boardPoll = setInterval(tickBoard, opts.boardPollMs ?? 15_000);
    boardPoll.unref?.();
  };
  const leaveBoard = (r: Reply) => { lastBoard.delete(r); boardAskers.delete(r); };

  /** The seats recognised before and idle since (no hook to bring them): looked for again at start and at each OpenRig read. */
  const adoptSeats = () => { for (const s of store.all()) if (s.rig) adoptSeat(s.id, s.rig.seat); };
  adoptSeats();
  /**
   * Whether a session Ledge launched is the seat its hook names: only when its own tmux session carries it (OpenRig's
   * `ledge claude` passes it at creation). The server's global environment, frozen by whoever started the server, is not
   * the agent's identity (SEAT_VARS). Null: nothing to check (another source, a seat's pane, a tmux that cannot say) or
   * not readable now; the hook is taken at its word, as before.
   */
  const seatCarried = async (s: Session, seat: string): Promise<boolean | null> => {
    if (s.source !== 'launcher' || !s.tmuxSession || isSeatSession(s.tmuxSession) || !tmux.sessionEnv) return null;
    const own = await tmux.sessionEnv(s.tmuxSession, 'OPENRIG_SESSION_NAME').catch(() => undefined);
    return own === undefined ? null : own === seat;
  };
  /** A seat tag its session does not carry: the agent goes back to its project (a tag saved before this check included). */
  const dropSeat = (id: string, seat: string) => {
    const s = store.get(id);
    if (s?.rig?.seat !== seat) return;
    const { rig: _r, ...rest } = s;
    store.upsert(rest);
    log(`session ${id}: not seat ${seat}, its tmux session does not carry it (inherited from the server's environment)`);
  };
  /** The last check asked, by session: an older answer that comes late (a failed read after a conclusive one) is dropped. */
  const seatChecks = new Map<string, number>();
  /** `then` gets the latest check's answer, if the session is still the one read (its source and tmux session unchanged). */
  const checkSeat = (s: Session, seat: string, then: (carried: boolean | null) => void) => {
    const n = (seatChecks.get(s.id) ?? 0) + 1;
    seatChecks.set(s.id, n);
    void seatCarried(s, seat).then(c => {
      const now = store.get(s.id);
      if (seatChecks.get(s.id) !== n || !now || now.source !== s.source || now.tmuxSession !== s.tmuxSession) return;
      then(c);
    });
  };
  /** At start, the tags saved before: each session Ledge launched keeps its seat only if it carries it. */
  for (const s of store.all()) {
    if (!s.rig || s.archivedAt) continue;
    const seat = s.rig.seat;
    checkSeat(s, seat, c => { if (c === false) dropSeat(s.id, seat); });
  }
  const tagRigSeat = (id: string, seat: string) => {
    const session = store.get(id);
    if (!session) return;
    if (session.source !== 'launcher' || !session.tmuxSession || isSeatSession(session.tmuxSession) || !tmux.sessionEnv) return applySeat(id, seat);
    checkSeat(session, seat, c => (c === false ? dropSeat(id, seat) : applySeat(id, seat)));
  };
  const applySeat = (id: string, seat: string) => {
    const session = store.get(id), cur = session?.rig;
    if (!session) return;
    adoptSeat(id, seat);
    if (cur?.seat === seat && cur.role) return;
    const name = seat.slice(seat.lastIndexOf('@') + 1);
    store.patch(id, { rig: { seat, name, ...(cur?.seat === seat && cur.role ? { role: cur.role } : {}) } });
    void openrig.state().then(st => {
      const role = st.rigs.flatMap(r => r.nodes).find(n => n.session === seat)?.logicalId;
      if (role && store.get(id)?.rig?.seat === seat) store.patch(id, { rig: { seat, name, role } });
    }).catch(e => log(`openrig: seat ${seat} not read: ${(e as Error).message}`));
  };
  const commands = opts.commands ?? createCommands({ env: agentEnv, ...(opts.claudeBin ? { claudeBin: opts.claudeBin } : {}) });
  const models = opts.models ?? createModels({ env: agentEnv, omp: async () => ompChoices(await omp.catalog(opts.home ?? homedir())) });
  const token = await ensureDaemonToken();
  // Plain HTTP is no daemon API, but for the mockups' keyed read-only route.
  const httpServer = createServer((req, res) => { if (!mockupKeys.serve(req, res)) unauthorized(req, res); });
  const sockets = new Set<Socket>();
  httpServer.on('connection', socket => { sockets.add(socket); socket.on('close', () => sockets.delete(socket)); });
  const wss = new WebSocketServer({
    server: httpServer, maxPayload: MAX_FRAME,
    verifyClient: ({ req }: { req: IncomingMessage }) => {
      const why = refusal(req, token);
      if (why) {
        const origin = String(req.headers.origin ?? 'none').replace(/[\r\n]/g, '').slice(0, 120);
        log(`refused a connection (${why}) from origin ${origin}`);
      }
      return why === null;
    },
    handleProtocols: (protocols: Set<string>) => selectDaemonProtocol(protocols, token)
  });
  // ws re-emits the http server's errors on wss, and an EventEmitter without an 'error' listener throws: listen failures reject here, later ones are logged.
  await new Promise<void>((res, rej) => {
    const onError = (e: Error) => rej(e);
    wss.once('error', onError);
    httpServer.listen(opts.port ?? ledgePort(), opts.host ?? '127.0.0.1', () => { wss.off('error', onError); res(); });
  });
  wss.on('error', e => log(`daemon server error: ${e.message}`));
  const port = (httpServer.address() as { port: number }).port;
  servedPort = port;

  const machinesFile = opts.machinesFile ?? paths().machines;
  /** The machines list shared by every local front; copied so state never aliases DEFAULT_MACHINES. */
  let machines = readMachines(machinesFile).map(m => ({ ...m }));
  const machinesMsg = (): ServerMessage => ({ type: 'machines', machines });
  const projectsFile = opts.projectsFile ?? paths().projects;
  /** The projects and folder rules shared by every local front (build spec §5); never sent to a remote peer. */
  let projects = readProjects(projectsFile);
  /** The projects' revision: their content's hash, so the same set has the same rev across writes and restarts. */
  const projectsRev = (): string => createHash('sha256').update(JSON.stringify(projects)).digest('base64url').slice(0, 22);
  const projectsMsg = (): ServerMessage => ({ type: 'projects', projects, rev: projectsRev() });
  /** Issue #160: this machine's project folders learn their Git origin, which files the sessions of their clones on the other
   *  machines; applied to the projects as they are once read, written and broadcast only when one was learned. */
  const learnOrigins = (): void => {
    void localOrigins(projects, readOrigin).then(origins => {
      const next = withLocalOrigins(projects, origins);
      if (next === projects) return;
      try { writeProjects(next, projectsFile); } catch (e) { log(`projects: origins not saved: ${(e as Error).message}`); return; }
      projects = next;
      broadcast(projectsMsg());
    }, () => {});
  };
  const islandFile = opts.islandFile ?? paths().island;
  /** The island's settings, set from Desktop (atelier spec §7); never sent to a remote peer. */
  let island = readIsland(islandFile);
  const islandMsg = (): ServerMessage => ({ type: 'island', prefs: island });
  // The context threshold (context handover spec §3.2): past it a session is near its limit.
  const contextFile = opts.contextFile ?? join(paths().dir, 'context.json');
  let contextPrefs = readContextPrefs(contextFile);
  const contextMsg = (): ServerMessage => ({ type: 'context.prefs', prefs: contextPrefs });
  // Each harness's account limits and their alerts, told after every snapshot and on each change.
  const usage = opts.usage;
  const usageMsg = (): ServerMessage | null => (usage ? { type: 'usage.state', ...usage.state() } : null);
  const unsubscribeUsage = usage?.onChange(st => broadcast({ type: 'usage.state', ...st }));
  // The pull and merge requests, after every snapshot and on each change: to the local clients, and to the phones that asked (B5), which
  // the gateway gives no CLI message.
  const forge = opts.forge;
  const unsubscribeForge = forge?.onChange(() => { const m = forge.state(); for (const c of localClients) send(c, m); gateway?.forward(m); });
  /** A forge request that failed: a refusal keeps its code; an error of gh or glab its (redacted) message. */
  const forgeFailure = (e: unknown): { message: string; code?: RefusalCode } =>
    e instanceof ForgeRefusal ? { code: e.code, message: e.message } : e instanceof ForgeError ? { message: e.message } : { message: redact(e instanceof Error ? e.message : String(e)).slice(0, 400) };
  const mobile = opts.mobile;
  /** The mobile service failed to start: fronts see « unavailable » (and its reason), not a daemon too old to know mobile access. */
  const unavailable: MobileState | undefined = !mobile && opts.mobileUnavailable !== undefined
    ? { enabled: false, relayUrl: DEFAULT_RELAY_URL, account: null, signin: null, signinError: null, link: { state: 'unavailable', error: opts.mobileUnavailable.slice(0, 200) }, devices: [], pairings: [] }
    : undefined;
  /** The late thread item kinds each front said it knows (`client.hello`); a front that said nothing gets none of them. */
  const knows = new WeakMap<WebSocket, ReadonlySet<string>>();
  const send = (ws: WebSocket, msg: ServerMessage) => {
    if (ws.readyState !== WebSocket.OPEN) return;
    const out = forFront(msg, knows.get(ws) ?? KNOWS_NONE);
    if (out) ws.send(JSON.stringify(out));
  };
  // Remote peers must never receive local snapshots, sessions, previews or chat broadcasts.
  const localClients = new Set<WebSocket>();
  const remoteClients = new Set<WebSocket>();
  const peerClients = new Set<WebSocket>();
  /** The approved phones' way in and out, when mobile access is up; set once `dispatch` can run. */
  let gateway: PhoneGateway | undefined;
  /** A new decision put to the user, pushed to the phones (set once the notifier is). */
  let notifyDecision: ((task: Task) => void) | undefined;
  /** The urgent rig asks, pushed to every paired phone as they arrive (set once the notifier is). */
  let notifyAsks: ((asks: HumanAsk[]) => void) | undefined;
  /** The notices the island last got (`operator.state`), replayed after every snapshot: the daemon's own (#40, D11), told from the start. */
  const notices = createNoticeFeed(n => broadcast({ type: 'operator.state', ...n }));
  /** OpenRig's asks as the notices and the urgent push see them (a channel not ready changes nothing). */
  const askWatch = createAskWatch();
  /** Tells the island's notices again (only when they change): the urgent rig asks and the open decisions. */
  /** False while createTasks runs: its start sweep drops the tasks of ended sessions through onTask before `tasks` exists (the notices are told once after). */
  let tasksBuilt = false;
  const tellNotices = () => { if (tasksBuilt) notices.tell(noticesOf(askWatch.asks(), tasks.all()), results.results()); };
  /** Every local front gets it; the phone gateway passes on only what it knows. */
  const broadcast = (msg: ServerMessage) => { for (const c of localClients) send(c, msg); gateway?.forward(msg); };
  // Issue #160: the folders of projects saved before origins were kept learn theirs once at start.
  learnOrigins();
  // The browsers' states reach the local fronts only: neither a phone nor a remote peer.
  emitBrowser = msg => { for (const c of localClients) send(c, msg); };
  browserLive.start();
  const history = opts.history;
  await attachments.load().catch(e => log(`attachments not loaded: ${(e as Error).message}`));
  // Unsent images go after a day; the ones a session history refers to stay.
  const sweepAttachments = async () => {
    try {
      const referenced = new Set(await history?.attachmentIds() ?? []);
      const removed = await attachments.sweep(referenced);
      if (removed.length > 0) log(`attachments swept: ${removed.length}`);
    } catch (e) { log(`attachments sweep failed: ${(e as Error).message}`); }
  };
  void sweepAttachments();
  const sweepTimer = setInterval(() => { void sweepAttachments(); }, 24 * 3_600_000); sweepTimer.unref();
  /** The .zip packs being received (packs, step 1), unpacked beside `~/.ledge/packs`; a previous daemon's leftovers go at start. */
  const packUploads = createPackUploads({ root: join(paths().dir, 'packs-incoming'), packs: () => paths().packs, log });
  void packUploads.clear();
  const downloads = opts.downloads ?? rememberedDownloads();
  // The packs gallery is read with the user's environment: under systemd the daemon's own has no proxy.
  const gallery = createGallery({ get: opts.gallery?.get ?? httpsGetBytes, ...(opts.gallery ? { files: opts.gallery.files } : {}), env: agentEnv, packs: () => paths().packs, root: join(paths().dir, 'packs-incoming'), log });
  /** #302: Codex's main-agent PermissionRequest held until its dialog shows in the terminal (or forgotten when the tool ran). */
  const codexAsks = new Map<string, SessionEvent>();
  /** Issue #64 lot 3: the sessions whose mode Ledge is switching (the mode before), and the end of a switch, which its last
   *  reading takes as its own; a change after a decision taken in Ledge is that decision's. */
  const modeSwitching = new Map<string, string | undefined>();
  const modeSwitched = new Map<string, { from: string | undefined; by: DecidedBy; at: number }>();
  const modeOrigins = new ModeOrigins();
  /** A mode reading that changes the session's mode leaves a line in its thread, with who changed it. */
  function noteMode(id: string, s: Session | undefined, ev: SessionEvent): void {
    if (!history || !s || !ev.permissionMode || ev.helperId || s.state === 'exited' || modeSwitching.has(id)) return;
    // A switch stopped before its last press could be read leaves its origin to the next reading, for a minute.
    const ended = modeSwitched.get(id); modeSwitched.delete(id);
    const done = ended && Date.now() - ended.at <= DECISION_MODE_MS ? ended : undefined;
    const from = done ? done.from : s.permissionMode, to = ev.permissionMode;
    // The first reading of a session is no change.
    if (!from || from === to) return;
    history.recordMode(id, to, done ? done.by : modeOrigins.originOf(id, from, to, ev.at), ev.at);
  }
  const unsubscribeHistory = history ? [
    history.onItem((id, item) => {
      broadcast({ type: 'session.thread.item', id, item });
      // A late result of an older parallel call (same `at` as its call) never takes the last message back; a failed send never flies.
      const cur = store.get(id)?.lastMessage;
      if (item.kind === 'sent' && item.status !== 'read' && item.status !== 'failed' && cur?.id !== item.id && (!cur || item.at >= cur.at)) {
        store.patch(id, { lastMessage: { id: item.id, to: item.to, ...(item.peer ? { peer: item.peer } : {}), summary: item.summary ?? item.text.split('\n')[0]!.slice(0, 120), at: item.at } });
      }
    }),
    store.onEvent((id, ev) => {
      if (ev.name === 'SessionStart' && ev.cleared) {
        codexAsks.delete(id);
        // The whole thread again: every front already replaces the one it holds with it.
        if (history.clear(id, ev.at)) broadcast({ type: 'session.thread', id, items: history.items(id) });
        return;
      }
      // #302: Codex's main-agent PermissionRequest becomes a permission row only once its dialog shows in the terminal; a request the
      // automatic review settled alone (its tool ran, or the turn ended) leaves none.
      const s = store.get(id);
      if (ev.name === 'Decided' && (ev.decision === 'accept' || ev.decision === 'always')) modeOrigins.decided(id, { toAuto: ev.toAuto, plan: s?.pending?.kind === 'plan', ...(ev.by ? { by: ev.by } : {}) }, ev.at);
      noteMode(id, s, ev);
      if (isCodexAsk(s, ev)) {
        // Its dialog may already be on screen (the pane read before the hook came): then it does wait, and the row goes now.
        const shown = s?.pending?.source === 'pane' && !s.pending.helperId && sameCodexAsk(codexAskOf(ev), s.pending, s.workdir ?? s.cwd);
        if (shown) history.record(id, ev); else codexAsks.set(id, ev);
        return;
      }
      // As the reducer does with Session.codexAsk (`s` is the state before this event): that request's dialog writes its row; a
      // dialog of another kind, the run of that very tool (never a helper's or another call's) or the turn's end forgets it.
      const asked = codexAsks.get(id);
      if (asked && !s?.codexAsk) codexAsks.delete(id);
      else if (asked && s?.codexAsk && ev.name === 'PaneUnreadable') {
        // No capture to prove it: the request waits now (see the reducer), its row goes with it.
        codexAsks.delete(id);
        if (!s.pending && !s.paneUnreadable) history.record(id, { ...asked, at: ev.at });
      }
      else if (asked && s?.codexAsk && ev.name === 'PanePrompt' && ev.source === 'pane') {
        codexAsks.delete(id);
        if (!s.pending && sameCodexAsk(s.codexAsk, ev, s.workdir ?? s.cwd)) history.record(id, { ...asked, at: ev.at });
      } else if (asked && s && endsCodexAsk(s, ev)) codexAsks.delete(id);
      // A Claude turn that ended without its Stop reaching the daemon (a hook lost under load) gets its reply from the
      // transcript, before a new turn opens.
      // A helper's report handed back to the agent (`<agent-message>`) comes as a prompt mid-turn: no new turn, no end.
      const over = !ev.helperId && (ev.name === 'PaneIdle' || ev.name === 'SessionEnd' || ev.name === 'PaneGone' || (ev.name === 'UserPromptSubmit' && !handBack(ev.text ?? '')));
      const transcript = ev.transcriptPath ?? s?.transcriptPath;
      if (over && s?.tool === 'claude' && transcript && !(ev.name === 'PaneIdle' && s.pending)) {
        try { history.reconcile(id, transcript, { final: ev.name !== 'PaneIdle' }); }
        catch (e) { log(`turn not reconciled for ${id}: ${(e as Error).message}`); }
      }
      history.record(id, ev);
    }),
    store.onApply((before, after) => { if (before?.pending?.terminal?.why === 'cut' && !after.pending) history.cutOver(after.id); }),
    store.onChange(c => { if (c.type === 'removed') { history.forget(c.id); modeOrigins.forget(c.id); } })
  ] : [];
  // The `!` commands, which no hook sees, read from the live sessions' transcripts (docs/mockups/ledge-shell-mode.md).
  const shells = history ? startShellWatch({ sessions: () => store.all(), get: id => store.get(id), sink: (id, run, how) => { history.recordShell(id, run, how); } }) : undefined;
  // Mobile access: local fronts only, never a remote peer.
  // A change of « Taper dans les terminaux » reaches the gateway: turned off, the phones lose the hand; each hears the new setting.
  let terminalInput = mobile?.state().terminalInput === true;
  const unsubscribeMobile = mobile?.onChange(() => {
    const state = mobile.state();
    broadcast({ type: 'mobile', state });
    if ((state.terminalInput === true) !== terminalInput) { terminalInput = state.terminalInput === true; gateway?.terminalInputChanged(); }
  });
  // A passkey recovery as it happens: the local fronts' toast (the lasting trace comes with `mobile`).
  const unsubscribeRecovery = mobile?.onRecovery(e => broadcast({ type: 'mobile.recovery', ...e }));
  /** The sessions a phone types into, by the device's label: Desktop shows « Téléphone au clavier ». */
  const terminalHolders = new Map<string, string>();
  const holdersMsg = (): ServerMessage => ({ type: 'terminal.holders', holds: [...terminalHolders].map(([id, deviceId]) => ({ id, device: (d => d?.name ?? d?.label)(mobile?.state().devices.find(d => d.id === deviceId)) ?? deviceId })) });
  // One lock for both: a session is never typed into by the relay and the mailbox at once.
  const typing = new Set<string>();
  // The desktop's agent screen. Absent when this tmux cannot spawn a control client (the snapshot then omits terminalStream).
  /** The pane a terminal opens on: an agy's own while it waits for the user, the active one otherwise and for any other agent. */
  const agentPane = (name: string) => (opts.tmux.agentPane && store.all().some(x => x.tool === 'agy' && x.pending && x.tmuxSession === name) ? opts.tmux.agentPane(name) : null);
  /** Replies whose socket is still open: a shell that finishes starting after the close kills its session instead of watching it. */
  const shellReplies = new Set<Reply>();
  const panes: PaneHost | null = opts.tmux.controlArgs ? createPaneHost({
    controlArgs: n => opts.tmux.controlArgs?.(n) ?? null, agentPane, typing,
    // The ConPTY panes (Windows) run their control clients themselves; tmux's are the `tmux` binary.
    ...(opts.tmux.spawnControl ? { spawn: opts.tmux.spawnControl } : {}),
    killSession: name => { void opts.tmux.killSession(name).catch(() => log('shell kill failed')); },
    log
  }) : null;
  /** A Claude Code session's `/btw` (#41), held under the same typing lock; absent when this tmux has no control client. */
  const asides: Asides | null = opts.asides ?? (opts.tmux.controlArgs ? createAsides({
    tmux: opts.tmux, typing, session: id => store.get(id), closing: id => closing.has(id), log,
    ...(opts.tmux.spawnControl ? { spawn: opts.tmux.spawnControl } : {}),
    emit: (id, aside) => broadcast({ type: 'session.aside', id, aside })
  }) : null);
  /** Sessions being closed: neither the relay nor the mailbox delivers to them, even free; their queues fail once they exit. */
  const closing = new Set<string>();
  /** `replyTo` for the mailbox, which keeps the refusal's text. */
  const replyText = async (id: string, text: string) => (await replyTo(id, text))?.message ?? null;
  /** The « sent » cards in the senders' threads: the mailbox's, and a broadcast's single one. */
  const mailSent: MailboxDeps['sent'] = { record: (id, m) => { history?.recordSent(id, m); }, mark: (id, rid, status) => history?.markSent(id, rid, status),
    hold: (id, rid, held) => history?.holdSent(id, rid, held) };
  /** `session.broadcast` results by rid: a resend gets the first one. */
  const userBroadcasts = new Map<string, Extract<ServerMessage, { type: 'session.broadcast.result' }>>();
  /** The links to the other machines' daemons, made below once the mailbox they deliver to exists. */
  let hub: Hub | undefined;
  const peerStateMsg = (h: Hub): ServerMessage => ({ type: 'peer.state', name: h.name(), hostname: peerNameOf(hostname()), machines: h.status() });
  const mailbox = createMailbox({
    store, replyTo: replyText, typing, closing, now, ...(opts.mail ? { journal: opts.mail } : {}),
    noticeDone: (rid, typed, reason) => routines?.noticeDone(rid, typed, reason),
    remoteFailed: (m, reason) => hub?.remoteFailed(m, reason),
    sent: mailSent
  });
  /** How long a session's give to a seat waits for OpenRig's row before it is answered « transmise » (under Codex's 4 s hook). */
  const SEAT_TASK_WAIT_MS = 3000;
  /**
   * The OpenRig seat `to` names (a Ledge name, a session id, or the seat's own `member@rig`), for a message or a task that
   * goes through OpenRig. `typed`: the session whose pane Ledge types into (an adopted seat), whose messages keep the mailbox.
   * A seat Ledge does not follow is found in OpenRig's own state, by its session name.
   */
  async function seatFor(to: string): Promise<{ seat: string; typed?: string } | undefined> {
    const found = recipientNamed(store, to);
    if (isAmbiguous(found)) return undefined;
    const live = (x: Session) => x.state !== 'exited' && !isArchived(x);
    const s = found && live(found) ? found : store.all().find(x => live(x) && x.rig?.seat === to);
    if (s) {
      const seat = seatOf(s);
      if (!seat) return undefined;
      const typable = s.source !== 'hook_only' && (!!s.tmuxSession || backendOf(s) === 'omp-rpc');
      return { seat, ...(typable ? { typed: s.id } : {}) };
    }
    if (!/^[^@\s]+@[^@\s]+$/.test(to)) return undefined;
    const st = await openrig.state().catch(() => undefined);
    return st?.rigs.some(r => r.nodes.some(n => n.session === to)) ? { seat: to } : undefined;
  }
  /** A session that can be told later that its forward failed: one Ledge types into (launched, or an adopted seat). Any other
   *  sender waits for OpenRig's answer instead, as a program does: no answer promises a notice that could not be typed. */
  const notifiable = (id: string): boolean => { const s = store.get(id); return mailReachable(s) || adoptedSeat(s); };
  const tellFailure = (to: string, seat: string, text: string, reason: string, rid: string) => {
    if (!mailbox.notify(to, formatLedgeNotice({ to: seat, text, reason }), subRid(rid, 'notice'), { seat: true })) log(`forward ${rid} to ${seat}: failure not told to ${to} (${reason})`);
  };
  /** Who a forwarded message or task says it comes from: a session's name, or a program's label. */
  const senderName = (id: string): string | undefined => externalSenderName(id) ?? store.get(id)?.name;
  /** A forward per rid, the oldest forgotten past MAX_SEEN: a script retrying the same message does not send it twice. */
  const forwards = new Map<string, Promise<MessageAck>>();
  /** A message to a seat Ledge cannot type into, through `rig send`. A program waits for OpenRig's answer; a session is
   *  answered `queued` at once (Codex's 4 s hook), and only a failure comes back, typed as the refused-delivery notice. */
  function forwardMessage(msg: Extract<ClientMessage, { type: 'session.message' }>, seat: string): Promise<MessageAck> {
    const again = forwards.get(msg.rid);
    if (again) return again;
    const sender = senderName(msg.from);
    if (!sender) return Promise.resolve({ type: 'message.ack', rid: msg.rid, outcome: 'refused', reason: 'session émettrice inconnue' });
    const sent = seatForward.message(seat, sender, msg.text);
    const waits = msg.external !== undefined || !notifiable(msg.from);
    const ack: Promise<MessageAck> = waits
      ? sent.then(r => r.ok ? { type: 'message.ack', rid: msg.rid, outcome: 'accepted' } : { type: 'message.ack', rid: msg.rid, outcome: 'refused', reason: r.reason })
      : Promise.resolve({ type: 'message.ack', rid: msg.rid, outcome: 'queued' });
    if (!waits) void sent.then(r => { if (!r.ok) { log(`seat message ${msg.rid} to ${seat} failed: ${r.reason}`); tellFailure(msg.from, seat, msg.text, r.reason, msg.rid); } });
    forwards.set(msg.rid, ack);
    if (forwards.size > MAX_SEEN) forwards.delete(forwards.keys().next().value!);
    // A refusal is not kept: the same rid may be tried again.
    void ack.then(a => { if (a.outcome === 'refused') forwards.delete(msg.rid); });
    return ack;
  }
  /** A task to a seat becomes an OpenRig queue row (fire and forget). A program waits for it; a session waits SEAT_TASK_WAIT_MS,
   *  then is answered `forwarded` and told later only of a failure, as the refused-delivery notice. */
  type TaskResultMsg = Extract<ServerMessage, { type: 'task.result' }>;
  /** A give to a seat per giver and rid, the oldest forgotten past MAX_SEEN: a resent give answers again, never makes a second row. */
  const taskForwards = new Map<string, Promise<SeatTaskOutcome>>();
  async function forwardTask(msg: Extract<ClientMessage, { type: 'task.cmd' }>, seat: string): Promise<TaskResultMsg> {
    const result = (x: { qitem?: string; reason?: string; code?: string; forwarded?: true }): TaskResultMsg => ({ type: 'task.result', rid: msg.rid, ...x });
    // An older CLI reads `task` only: it would report a failure while the row exists, and a retry would make another.
    if (!msg.seatRows) return result({ reason: `${seat} est un siège OpenRig : mets à jour ledge pour lui confier une tâche (ligne de queue OpenRig)` });
    const name = senderName(msg.by);
    if (!name) return result({ reason: 'session inconnue' });
    if (!msg.title) return result({ reason: 'il faut un titre' });
    const key = `${msg.by}\n${msg.rid}`;
    let job = taskForwards.get(key);
    const first = !job;
    if (!job) {
      // OpenRig already holding this row id for another seat or body (after a restart): the key's refusal too.
      job = seatForward.task(seat, { name, source: externalNameOf(msg.by) ?? name }, msg.title, msg.text, rowId(msg.by, msg.rid))
        .then(r => !r.ok && r.reused ? { ok: false as const, ...keyReused(msg.by, msg.rid) } : r);
      taskForwards.set(key, job);
      if (taskForwards.size > MAX_SEEN) taskForwards.delete(taskForwards.keys().next().value!);
      // A refusal is not kept: the same give may be tried again.
      void job.then(r => { if (!r.ok) taskForwards.delete(key); });
    }
    const late = Symbol('late');
    const waits = msg.external !== undefined || !notifiable(msg.by);
    const r = waits ? await job : await Promise.race([job, new Promise<typeof late>(res => setTimeout(() => res(late), SEAT_TASK_WAIT_MS).unref?.())]);
    if (r !== late) return r.ok ? result({ qitem: r.qitem }) : result({ reason: r.reason, ...(r.code ? { code: r.code } : {}) });
    if (first) void job.then(x => { if (!x.ok) { log(`seat task ${msg.rid} to ${seat} failed: ${x.reason}`); tellFailure(msg.by, seat, msg.title!, x.reason, msg.rid); } });
    return result({ forwarded: true });
  }
  // A key is written once the mailbox's and the tasks' journals hold its effect (retryKeys.ts: at least once on a crash).
  const retryKeys = createRetryKeys(opts.retryKeys, () => Promise.all([opts.mail?.flush?.(), opts.tasks?.flush?.()]));
  /** A message from another machine's session, handed here as a local one is: a seat Ledge types into or OpenRig carries,
   *  else the mailbox. A seat's forward is waited for: the other machine is acked once it is done. */
  const deliverRemote: HubDeps['deliver'] = async (m, remote) => {
    const seat = await seatFor(m.to);
    if (seat?.typed) return mailbox.submit(m, { target: seat.typed, remote });
    if (!seat) return mailbox.submit(m, { remote });
    const r = await seatForward.message(seat.seat, remote.address, m.text);
    return r.ok ? { type: 'message.ack', rid: m.rid, outcome: 'accepted' } : { type: 'message.ack', rid: m.rid, outcome: 'refused', reason: r.reason };
  };
  /** The tasks' way out to the other machines: the hub's, once it exists below. */
  const taskWire: { current?: TaskWire } = {};
  const tasks = createTasks({ store, mailbox, now, wire: taskWire, ...(opts.tasks ? { journal: opts.tasks } : {}), brain: (p, answer, by, at) => applyProposal(p, answer, by, at, notesDir()), onTask: (task, entry) => {
    broadcast({ type: 'task.updated', task });
    tellNotices();
    // A session that handed it over sees it in its thread, as a message it sent (issue #92); Ledge has no thread.
    const index = entry ? task.log.lastIndexOf(entry) : -1;
    const tr = transmissions(task).find(x => x.index === index);
    if (tr && tr.from !== LEDGE_GIVER) history?.recordTask(tr.from, { task, tr, ...(tr.to !== LEDGE_GIVER ? { peer: tr.to } : {}) });
    if (tr?.op === 'give' && tr.to === LEDGE_GIVER) notifyDecision?.(task);
  } });
  tasksBuilt = true;
  /** A task given from another machine (§5.6): never to an OpenRig seat there (D7), else a Ledge task here. */
  const deliverTask: HubDeps['deliverTask'] = async t => {
    if (await seatFor(t.to)) return { reason: PEER_TEXT.task_seat_remote.fr(), code: 'task_seat_remote' };
    return tasks.receive(t);
  };
  if (opts.remote) {
    let peerTimer: NodeJS.Timeout | undefined;
    hub = createHub({ ...opts.remote, attempt: opts.remote.attempt ?? attemptWithEnv(agentEnv), version: opts.daemon?.version ?? LEDGE_VERSION, store, deliver: deliverRemote,
      // The fronts follow the links without asking (Settings › Machines): one `peer.state` per burst of changes.
      changed: () => { if (peerTimer) return; peerTimer = setTimeout(() => { peerTimer = undefined; if (hub) broadcast(peerStateMsg(hub)); }, 200); peerTimer.unref?.(); },
      notify: (target, text, rid) => mailbox.notify(target, text, rid), sent: mailSent,
      // A received item is acked once its effect is kept: a message in the mailbox, a task in the tasks' journal.
      flushLocal: async () => { await Promise.all([opts.mail?.flush?.(), opts.tasks?.flush?.()]); },
      tasks, deliverTask });
    taskWire.current = hub.wire;
    hub.machinesChanged(machines);
  }
  // The relief of a session whose context is nearly full (context handover spec §3.3). `launch` and `closeSession` are hoisted.
  const handovers = createHandovers({ store, mailbox, tasks, routines: () => routines?.all() ?? [], launch: req => launch(req), close: s => closeSession(s),
    dir: join(paths().dir, 'handovers'), now, ...(opts.handoverBriefMs !== undefined ? { briefMs: opts.handoverBriefMs } : {}) });
  // Routines (spec 2026-11-23): Ledge's clock wakes a standing session; `respawn` and `launch` are hoisted.
  routines = createRoutines({ store, mailbox, tasks, ...(opts.routines ? { journal: opts.routines } : {}), ...(opts.home ? { home: opts.home } : {}),
    resumable: s => s.source !== 'rig' && resumeKey(s) !== undefined,
    resume: s => respawn(s, resumeKey(s)!, s.model, s.effort),
    launch: req => launch(req),
    // A routine's change also feeds « le point » (a new firing is a routine.fired event); `routines` is still unset when a firing
    // interrupted at restart is recorded failed during construction.
    onChange: m => broadcast(m) });
  const routineList = routines;
  // The island's notices from the start (the open decisions; the asks once OpenRig is read): replayed after every snapshot.
  tellNotices();
  /** Each session's state last seen: a turn's end (→ idle) is when its context is read again. */
  const lastState = new Map<string, Session['state']>();
  /** Reads a session's context after a turn (§3.1). */
  const measure = async (id: string): Promise<void> => {
    const s = store.get(id); if (!s) return;
    const turn = await readTurn(s, now());
    if (turn.codexLimits !== undefined) usage?.observeCodex(turn.codexLimits);
    const cur = store.get(id);
    if (!cur) return;
    const next = { ...cur };
    const { context } = turn;
    if (context && (cur.context?.used !== context.used || cur.context.window !== context.window)) next.context = context;
    // The model and effort a session runs, from its transcript, when Ledge did not choose them at launch (a session started
    // elsewhere, a seat, or a launch with the agent's default): a launch's own choice is never replaced.
    if (turn.model && (cur.model === undefined || cur.modelFrom === 'transcript') && cur.model !== turn.model) { next.model = turn.model; next.modelFrom = 'transcript'; }
    if (turn.effort && (cur.effort === undefined || cur.effortFrom === 'transcript') && cur.effort !== turn.effort) { next.effort = turn.effort; next.effortFrom = 'transcript'; }
    if (next.context !== cur.context || next.model !== cur.model || next.effort !== cur.effort) store.upsert(next);
  };
  /** The last preview per session, replayed after every snapshot so a late client does not wait for the agent to write. */
  const previews = new Map<string, string[]>();
  /** The title last pushed to each session's tmux tab, so tmux is told only when it changes. */
  const titles = new Map<string, string>();
  /** The `exitedAt` of the exit last labelled for `claude --resume`, per session: one label per exit. */
  const labelled = new Map<string, string>();
  /** Exited sessions whose label waits for their Claude process to end, retried by the poller. */
  const unlabelled = new Set<string>();
  const livePeers = opts.peers ?? (() => readPeers());
  /** Labels an exited launched Claude's transcript for `claude --resume`, once per exit, never while a live process holds it. */
  const labelExit = (s: Session): void => {
    unlabelled.delete(s.id);
    if (s.tool !== 'claude' || s.source !== 'launcher' || s.state !== 'exited' || !s.transcriptPath || !s.topic || s.topic === s.name || labelled.get(s.id) === (s.exitedAt ?? '')) return;
    const id = basename(s.transcriptPath, '.jsonl');
    if (livePeers().some(p => p.sessionId === id)) { unlabelled.add(s.id); return; }
    labelled.set(s.id, s.exitedAt ?? '');
    const r = labelTranscript(s.transcriptPath, s.name, resumeLabel(s.name, s.topic));
    if (r instanceof Error) log(`resume label of ${s.id} not written: ${r.message}`);
  };
  const labelExited = (): void => { for (const id of [...unlabelled]) { const s = store.get(id); if (s) labelExit(s); else unlabelled.delete(id); } };
  /** Whether a headless agy edit dialog is `decided`: the edits held whose lines it shows are all that one (path and diff). */
  function headlessEditIs(shown: PanePromptMatch, decided: Pending, held: ReadonlyArray<{ path: string; body: string; tool: string }>): boolean {
    const matching = held.filter(e => truncatedEditMatches(shown, { text: `Edit ${e.path}`, body: e.body, tool: e.tool }));
    return matching.length > 0 && matching.every(e => `Edit ${e.path}` === decided.text && e.body === decided.body && e.tool === decided.tool);
  }
  /**
   * The agy edit request answered, with the tool of the held edit it was built from: the request on screen carries no
   * tool, and the check of a tall overwrite needs to know a write_file from an edit_file.
   */
  function withHeldTool(decided: Pending, held: ReadonlyArray<{ path: string; body: string; tool: string }>): Pending {
    if (decided.kind !== 'diff' || decided.tool !== undefined) return decided;
    const tools = new Set(held.filter(e => `Edit ${e.path}` === decided.text && e.body === decided.body).map(e => e.tool));
    return tools.size === 1 ? { ...decided, tool: [...tools][0]! } : decided;
  }
  /**
   * Whether an agy request drawn without some of its lines can take this answer. Approved, only when the request answered is
   * the whole command its hook gave, still the one that fits the screen. Refused, also as drawn: nothing runs. The user's
   * decision (2026-12-27); a front may one day say so before the click, this stays the check.
   */
  function hiddenLinesAllow(shown: PanePromptMatch, decided: Pending, held: readonly HeldCommand[], decision: Decision | undefined): boolean {
    return heldCommand(shown.text, held) === decided.text || (decision === 'deny' && decided.text === shown.text);
  }
  const heldCommands = agyCommands(INPUT_MAX);
  /** Pending full edit diffs from agy `PreToolUse` hooks per session (bounded), used when a pane edit dialog is truncated. */
  const AGY_EDITS_MAX = 10;
  const agyEdits = new Map<string, Array<{ path: string; body: string; tool: string; toolUseId?: string }>>();
  const unsubscribe = store.onChange(c => {
    if (c.type === 'recents') return broadcast({ type: 'recents', recents: c.recents });
    if (c.type === 'updated' && c.session.tmuxSession && titles.get(c.session.id) !== c.session.title) {
      titles.set(c.session.id, c.session.title);
      tmux.setOption(c.session.tmuxSession, '@ledge_title', c.session.title).catch(e => log(`tab title not set for ${c.session.id}: ${(e as Error).message}`));
    }
    if (c.type === 'removed') { panes?.drop(c.id); asides?.drop(c.id); previews.delete(c.id); titles.delete(c.id); labelled.delete(c.id); unlabelled.delete(c.id); lastState.delete(c.id); agyEdits.delete(c.id); heldCommands.drop(c.id); dropAgySettings(c.id); }
    if (c.type === 'updated') {
      if (c.session.state === 'exited') { agyEdits.delete(c.session.id); heldCommands.drop(c.session.id); if (c.session.tool === 'agy') dropAgySettings(c.session.id); }
      const was = lastState.get(c.session.id); lastState.set(c.session.id, c.session.state);
      if (c.session.state === 'idle' && was !== undefined && was !== 'idle' && c.session.transcriptPath) void measure(c.session.id).catch(e => log(`context of ${c.session.id} not read: ${(e as Error).message}`));
    }
    if (c.type === 'updated') labelExit(c.session);
    if (c.type === 'updated' && c.session.modelNext) void applyModelNext(c.session.id).catch(e => log(`model change of ${c.session.id} failed: ${(e as Error).message}`));
    broadcast(c.type === 'updated' ? { type: 'session.updated', session: c.session } : { type: 'session.removed', id: c.id });
  });
  const sendSnapshot = (reply: Reply) => {
    reply({ type: 'snapshot', sessions: store.all(), recents: store.recents(), launcher, ...(opts.daemon ? { daemon: { ...opts.daemon, packs: true, packsFile: true, packsGallery: true, packsShare: true, archive: true, freeShell: true, models: true, modelSwitch: true, adopt: true, commands: true, omp: true, ompApproval: true, agy: true, clones: true, sshProjects: true, openrigRoleWrite: true, openrig: true, openrigRoles: true, openrigRig: true, openrigPolicy: true, openrigFresh: true, ping: true, openrigRows: true, broadcast: true, openrigAsks: true, openrigGoals: true, openrigMissions: true, openrigNews: true, openrigPersonClass: true, mockups: true, openrigBoard: true, openrigTasks: true, openrigArchive: true, openrigInfra: true, openrigSeats: true, openrigMap: true, ...(platform === 'win32' ? {} : { openrigSpecs: true }), ...(updates ? { openrigUpdate: true } : {}), browserLive: true, browserHand: true, routines: true, routineGroups: true, sessionLabel: true, ...(stoppable ? { daemonStop: true } : {}), ...(offersAgents ? { agents: true } : {}), ...(hub ? { peer: true } : {}), ...(panes ? { terminalStream: true, terminalStreamSeats: true } : {}), ...(asides ? { aside: true } : {}), ...(usage ? { usage: true } : {}), ...(forge ? { forge: true } : {}), ...(mobile || unavailable ? { mobile: true } : {}) } } : {}) });
    reply(machinesMsg()); // spec §5.2: after each snapshot, the shared machines list
    reply(projectsMsg()); // then the shared projects (build spec §5)
    reply(islandMsg()); // then the island's settings
    if (mobile) { reply({ type: 'mobile', state: mobile.state() }); reply(holdersMsg()); } // then mobile access, and who types from a phone
    else if (unavailable) reply({ type: 'mobile', state: unavailable });
    for (const [id, lines] of previews) if (store.get(id)) reply({ type: 'session.preview', id, lines });
    for (const [id, list] of asides?.all() ?? []) if (store.get(id)) for (const aside of list) reply({ type: 'session.aside', id, aside }); // the asides kept (#41)
    reply(contextMsg()); // the context threshold (context handover spec §3.2)
    const u = usageMsg(); if (u) reply(u); // the harnesses' limits
    const on = notices.current(); if (on) reply({ type: 'operator.state', ...on }); // what the island should show (urgent asks, decisions)
    if (forge) reply(forge.state()); // the pull and merge requests of the sessions' branches
    for (const m of browserLive.states()) reply(m); // last: the agents' browsers that are not `none`
    for (const m of browserLive.hands(reply)) reply(m); // and whose page someone has the hand on
  };
  const preview = (id: string, lines: string[]) => {
    if (!store.get(id)) return;
    previews.set(id, lines);
    broadcast({ type: 'session.preview', id, lines });
  };

  /** How long an `until` step waits for the screen the next keys are meant for, polled every UNTIL_POLL_MS. */
  const UNTIL_MS = opts.untilMs ?? 1500;
  const UNTIL_POLL_MS = 50;
  /** Enough for a dialog's bottom or a long draft wrapped in the input line, with the status under it. */
  const UNTIL_LINES = 30;
  /** Lines read to check a dialog taller than DETECT_LINES (a long command): its subject is above them. */
  const CHECK_LINES = 500;

  async function runPlan(s: Session, plan: KeyPlan): Promise<void> {
    if (!s.tmuxSession) throw new Refusal('session has no terminal (started without ledge)', 'read_only');
    for (const step of plan) {
      if ('text' in step) await tmux.sendText(s.tmuxSession, step.text);
      else if ('waitMs' in step) await new Promise(r => setTimeout(r, step.waitMs));
      else if ('keys' in step) await tmux.sendKeys(s.tmuxSession, step.keys);
      else if ('submitted' in step) await confirmSubmitted(s.tmuxSession, step.submitted);
      else if ('empty' in step) {
        // Typed only into an empty input box (#85): a draft, a paste or a text Ledge left there would go with it.
        const p = tmux.captureStyled ? await tmux.captureStyled(s.tmuxSession, CHECK_LINES) : null;
        if (p === null || !step.empty(p)) { log(`reply to ${s.tmuxSession}: the input box is not empty, nothing typed`); throw new Refusal(NOT_TAKEN, 'not_taken'); }
      }
      else {
        const end = Date.now() + (step.ms ?? UNTIL_MS);
        for (;;) {
          const pane = await tmux.capture(s.tmuxSession, step.whole ? CHECK_LINES : UNTIL_LINES);
          if (pane !== null && step.until(pane)) break;
          if (Date.now() >= end && step.whole) throw new Refusal(UNCHECKED, 'no_prompt');
          if (Date.now() >= end) throw step.denied ? new NoteNotTyped() : new Refusal(NOT_TAKEN, 'not_taken');
          await new Promise(r => setTimeout(r, UNTIL_POLL_MS));
        }
      }
    }
  }

  /** Readings of the pane, past the presses of `retry`, that may still find the input box when one could not (#85). */
  const UNSEEN_READS = 2;
  /**
   * The prompt typed on the input line left it (#85): pressed again while the box still holds it. Still there after the last
   * press, or never seen either way (a failed capture, no box found, a placeholder that may be the user's paste), it is
   * refused as not taken: a reading that failed never confirms a delivery, and the text is left as it is. The next text finds
   * the box not empty and is refused before any key (the plan's `empty` step), so nothing is added to it, restart or not.
   */
  async function confirmSubmitted(pane: string, c: SubmitCheck): Promise<void> {
    let presses = 0; let unseen = 0;
    for (;;) {
      await new Promise(r => setTimeout(r, c.waitMs));
      const p = await tmux.capture(pane, CHECK_LINES);
      const state = p === null ? 'unknown' : c.state(p);
      if (state === 'gone') return;
      if (state === 'unknown') { if (++unseen > UNSEEN_READS + c.retries) break; continue; }
      if (presses === c.retries) break;
      presses++;
      log(`reply to ${pane} still in the draft: ${c.retry.join(' ')} again`);
      await tmux.sendKeys(pane, c.retry);
    }
    log(`reply to ${pane} not seen leaving the draft: not taken`);
    throw new Refusal(NOT_TAKEN, 'not_taken');
  }

  const inFlight = new Set<string>();
  // tmux is asked only once an agy is there: a daemon that only runs OMP has none.
  const waits = createAgentWaits({ store, now, busy: id => inFlight.has(id), controlArgs: n => opts.tmux.controlArgs?.(n) ?? null, spawn: args => (opts.tmux.spawnControl ?? spawnControl)(args),
    // A tmux that cannot say (ConPTY) has one pane per session.
    agentPane: async n => (opts.tmux.agentPane ? opts.tmux.agentPane(n) : undefined) });
  // An agy is read and answered in the pane its signal comes from, whichever one the user has active.
  const followAgy = (x: Session) => { if (x.tool === 'agy' && x.tmuxSession && x.state !== 'exited') opts.tmux.followAgent?.(x.tmuxSession); };
  for (const x of store.all()) followAgy(x);
  const unfollow = store.onChange(c => { if (c.type === 'updated') followAgy(c.session); });
  /** How long a decision waits for a mode switch to stop (it stops at its next press, or its next read). */
  const MODE_SWITCH_WAIT_MS = 3000;
  /**
   * How long an answer to a request tied to a tool (a hook's, Claude Code) waits for its PostToolUse or its tool_result,
   * the screen read meanwhile: a tool may take a moment to run after its approval.
   */
  const CONFIRM_MS = opts.confirmMs ?? 3000;
  /** The answers typed from Ledge that wait for their hook, by session: the hook that comes settles the request at once. */
  const awaited = new Map<string, { pending: Pending; decision?: Decision; by?: DecidedBy; toAuto?: true; note?: string; notePrompt?: true; settled: boolean; byHook: boolean }>();
  /** A hook that confirms an awaited answer settles its request before it is applied: `Decided` (with the decision, so
   *  the thread names it) first, the PostToolUse on top. A request replaced meanwhile is left alone. */
  function settleByHook(id: string, ev: SessionEvent): void {
    const a = awaited.get(id); const cur = store.get(id)?.pending;
    if (!a || a.settled || !answeredBy(a.pending, ev) || !cur || pendingKey(cur) !== pendingKey(a.pending)) return;
    a.settled = true; a.byHook = true;
    store.apply(id, { name: 'Decided', at: now(), source: 'daemon', ...(a.decision ? { decision: a.decision } : {}), ...(a.by ? { by: a.by } : {}), ...(a.toAuto ? { toAuto: true as const } : {}), ...(a.note ? { note: a.note } : {}), ...(a.note && a.notePrompt ? { notePrompt: true as const } : {}) });
  }

  /**
   * With `requirePrompt`, fail closed: the prompt must be on screen before anything is typed, else a
   * stale pending (or a dialog the adapter cannot read) would get keys meant for something else and
   * the "prompt gone" check would then report success. A plan given as a function is built from that
   * same capture, so the keys match the dialog actually on screen. True once `Decided` is applied (with `decision`, so
   * the thread names it at once), false when a newer prompt arrived meanwhile and was left alone.
   */
  async function injectAndVerify(id: string, planFor: KeyPlan | ((pane: string) => KeyPlan), requirePrompt: boolean, decision?: Decision, by?: DecidedBy, toAuto?: true, note?: string): Promise<boolean> {
    const s = store.get(id);
    if (!s) throw new Refusal(`unknown session ${id}`, 'unknown_session');
    if (inFlight.has(id)) throw new Refusal('a decision is already in progress', 'busy');
    inFlight.add(id);
    try {
      // A mode switch under way stops at its next press once this decision is in flight: its keys wait for it.
      for (let t = 0; modeSwitching.has(id) && t < MODE_SWITCH_WAIT_MS; t += 25) await new Promise(res => setTimeout(res, 25));
      const adapter = adapterFor(s.tool);
      const decided = s.pending;
      // Whatever sent it (an older front, a device, an action): no key for a request that was not read, and only a refusal for a cut one.
      if (decided && terminalOnly(decided, decision)) throw new Refusal(IN_TERMINAL, 'not_offered');
      // The agy edit answered, with the tool of the held edit it came from, for the checks of what is on screen.
      const checked = s.tool === 'agy' && decided ? withHeldTool(decided, agyEdits.get(id) ?? []) : decided;
      const stillTheSame = () => {
        const cur = store.get(id)?.pending;
        return cur === decided || (!!cur && !!decided && pendingKey(cur) === pendingKey(decided));
      };
      let before: string | null = null;
      if (requirePrompt) {
        before = s.tmuxSession ? await tmux.capture(s.tmuxSession, DETECT_LINES) : null;
        if (before === null || !(adapter.promptVisible ? adapter.promptVisible(before) : adapter.promptStillVisible(bottomLines(before)))) throw new Refusal(NO_PROMPT, 'no_prompt');
        // The request checked before the capture may have been replaced while it ran: no key for one the user did not see.
        if (!stillTheSame()) throw new Refusal(STALE, 'stale');
        // Nor for another dialog already on screen whose hook has not come yet: the daemon still holds the old request.
        // One taller than the capture is read whole, or gets no key.
        if (decided) {
          const shown = adapter.detectPrompt(before) ?? adapter.detectPrompt(await tmux.capture(s.tmuxSession!, CHECK_LINES) ?? '');
          // Claude Code 2.1.318 draws a gutter before a command's lines: its version, from the transcript, says whether `│ ` is one.
          const gutter = s.tool === 'claude' ? claudeGutter(s.transcriptPath ? claudeVersion(s.transcriptPath) : undefined) : undefined;
          // A newline the screen draws like the TUI's wrap is the request's only when Claude Code's open call says the command
          // on screen is exactly the one answered: a newer request whose hook is late may differ only there. Not while a
          // helper works: its own calls, which can ask too, are not in this transcript.
          const helping = s.helpers.some(h => h.state !== 'exited' && h.state !== 'error' && h.state !== 'idle');
          const path = s.tool === 'claude' && !checked!.helperId && !helping ? s.transcriptPath : undefined;
          const sure = () => !!path && !!checked!.tool && claudeOpenCommand(path, checked!.tool)?.trim() === checked!.text.trim();
          const refused = dialogMismatch(shown, checked!, await tmux.width?.(s.tmuxSession!) ?? undefined, gutter, s.workdir ?? s.cwd, sure);
          // STALE, or a dialog it cannot read whole (UNCHECKED): the closest code is that no prompt it can read is there.
          if (refused) throw new Refusal(refused, refused === STALE ? 'stale' : 'no_prompt');
          // An agy edit dialog whose path went off the top only shows lines: it is the request answered only when that
          // request is the one edit held whose lines it shows, as the poller offered it (two identical edits of two
          // files cannot be told apart on screen: the key would answer the other one).
          if (s.tool === 'agy' && shown?.truncated && shown.kind === 'diff' && shown.text === 'Edit' && !headlessEditIs(shown, checked!, agyEdits.get(id) ?? [])) {
            throw new Refusal(UNCHECKED, 'no_prompt');
          }
          if (s.tool === 'agy' && shown?.truncated && shown.kind === 'permission' && !hiddenLinesAllow(shown, checked!, heldCommands.list(id), decision)) {
            throw new Refusal(UNCHECKED, 'no_prompt');
          }
        }
      }
      // A text no request waits for goes to the input box, or nowhere: a window Ledge does not read may be over it.
      const box: KeyPlan = !requirePrompt && adapter.inputShown ? [{ until: adapter.inputShown }] : [];
      const plan = [...box, ...(typeof planFor === 'function' ? planFor(before ?? '') : planFor)];
      // A note typed once the refusal is done (the plan waits for it, `denied`) is the agent's next prompt; one typed in the
      // dialog is not.
      const notePrompt = note && plan.some(step => 'denied' in step && step.denied) ? true as const : undefined;
      // An adapter that can tell one prompt from the next reads more of the pane: a new prompt is not a failed answer.
      const stillShown = (p: string) => checked && adapter.promptGone ? !adapter.promptGone(p, checked) : adapter.promptStillVisible(bottomLines(p));
      // A Claude Code request a hook tied to a tool is confirmed by that tool's PostToolUse or its tool_result (#35); the
      // screen, read meanwhile, still tells a step the tool does not end (question 1 of several). Any other: the screen.
      const tool = s.tool === 'claude' && decided?.source === 'hook' ? pendingTool(decided) : undefined;
      // The note joins the answer only once typed: a hook that settles the refusal before that names no note (none is claimed
      // that the agent may not have got).
      const answer: { pending: Pending; decision?: Decision; by?: DecidedBy; toAuto?: true; note?: string; notePrompt?: true; settled: boolean; byHook: boolean } | undefined =
        tool ? { pending: decided!, ...(decision ? { decision } : {}), ...(by ? { by } : {}), ...(toAuto ? { toAuto } : {}), settled: false, byHook: false } : undefined;
      const transcript = tool && !decided!.helperId && s.transcriptPath ? s.transcriptPath : undefined;
      const call = transcript ? claudeOpenCall(transcript, tool!) : undefined;
      const promptGone = async (): Promise<boolean> => {
        if (!answer) return verifyGone(() => tmux.capture(s.tmuxSession!, DETECT_LINES), stillShown, opts.verify);
        const interval = opts.verify?.intervalMs ?? 200;
        for (const end = Date.now() + CONFIRM_MS; ;) {
          if (answer.byHook || (call && claudeToolAnswered(transcript!, call))) return true;
          const pane = await tmux.capture(s.tmuxSession!, DETECT_LINES);
          if (answer.byHook || (pane !== null && !stillShown(pane))) return true; // a failed capture is never "gone"
          if (Date.now() >= end) return false;
          await new Promise(r => setTimeout(r, interval));
        }
      };
      if (answer) awaited.set(id, answer);
      try { await runPlan(s, plan); if (answer && note) { answer.note = note; if (notePrompt) answer.notePrompt = notePrompt; } }
      catch (e) {
        // The deny keys went and the input box never came back for the note: if the request is gone, the refusal
        // happened (the thread says so, unless a newer prompt came meanwhile: left alone) and only the note is missing;
        // if it stays, nothing was refused.
        if (e instanceof NoteNotTyped) {
          if (await promptGone()) {
            if (answer) answer.settled = true;
            if (!answer?.byHook && stillTheSame()) store.apply(id, { name: 'Decided', at: now(), source: 'daemon', ...(decision ? { decision } : {}), ...(by ? { by } : {}), ...(toAuto ? { toAuto } : {}) });
            throw e;
          }
          e = new Refusal(NOT_TAKEN, 'not_taken');
        }
        if (answer?.byHook) return true; // a later step failed, but the agent took the answer: its hook says so
        store.apply(id, { name: 'InjectFailed', at: now(), source: 'daemon', text: (e as Error).message });
        throw e;
      }
      const gone = await promptGone();
      if (answer) answer.settled = true;
      if (answer?.byHook) return true; // its hook settled it
      if (!stillTheSame()) return false; // a newer prompt arrived meanwhile: leave it alone
      if (gone) { store.apply(id, { name: 'Decided', at: now(), source: 'daemon', ...(decision ? { decision } : {}), ...(by ? { by } : {}), ...(toAuto ? { toAuto } : {}), ...(note ? { note } : {}), ...(notePrompt ? { notePrompt } : {}) }); return true; }
      // The client gets an `error` reply for that id (via the caller's catch), so a retry from `error` reads as failed.
      store.apply(id, { name: 'InjectFailed', at: now(), source: 'daemon', text: NOT_TAKEN });
      throw new Refusal(NOT_TAKEN, 'not_taken');
    } finally { inFlight.delete(id); awaited.delete(id); }
  }

  const READ_ONLY = 'session started without ledge, read only';
  const NO_PROMPT = 'no prompt visible in the terminal, open the tab';
  const NOT_TAKEN = 'the terminal did not take it';
  const FREE_TEXT = 'free-text answers are not supported yet, answer in the terminal';
  const NOT_OFFERED = 'this answer is not offered for this request, answer in the terminal';
  /** An MCP server's form or link is only shown by Ledge: typed blind, keys would fill its fields or pick its buttons. */
  const IN_TERMINAL = 'Ledge did not read this request whole: answer it in the terminal';
  const terminalOnly = (p: Pending, decision?: Decision) => { const can = ledgeAnswers(p); return can === 'none' || (can === 'deny' && decision !== 'deny'); };
  const MCP_IN_TERMINAL = 'an MCP server waits for this in the terminal: answer it there';
  const unknownSession = () => new Refusal('unknown session', 'unknown_session');
  const readOnly = () => new Refusal(READ_ONLY, 'read_only');

  /**
   * Ends the agent of a session's terminal: its tmux session killed, or, for a pane adopted where it runs (spec 2026-12-01
   * rattacher §4.3), its process stopped, so the pane falls back to its shell and the user's tmux keeps everything else.
   */
  async function killAgent(s: Session): Promise<void> {
    if (!s.tmuxSession) return;
    if (!isPaneAddress(s.tmuxSession)) return tmux.killSession(s.tmuxSession);
    if (!s.where) throw new Error(`no process known for the adopted pane ${s.tmuxSession}`);
    const r = await stopProcess(s.where, processes);
    if (r === 'alive') throw new Error(`the agent of ${s.tmuxSession} outlived SIGTERM and SIGKILL`);
  }

  /** A live session Ledge launched is stopped (its tmux killed, a failure only logged) and marked exited; any other is left as it is. */
  async function endSession(s: Session): Promise<void> {
    if (s.source !== 'launcher' || s.state === 'exited') return;
    if (backendOf(s) === 'omp-rpc') { await omp.close(s.id).catch(e => log(`close of omp ${s.id} failed: ${(e as Error).message}`)); store.apply(s.id, { name: 'PaneGone', at: now(), source: 'daemon' }); return; }
    if (s.tmuxSession) await killAgent(s).catch(e => log(`kill of ${s.tmuxSession} failed: ${(e as Error).message}`));
    store.apply(s.id, { name: 'PaneGone', at: now(), source: 'daemon' });
  }

  /** How long a close waits for a free prompt, then for the agent to leave after its exit command (spec 2026-10-21 §3). */
  const CLOSE_FREE_MS = opts.close?.freeMs ?? 10_000;
  const CLOSE_EXIT_MS = opts.close?.exitMs ?? 15_000;
  /**
   * Waits up to `ms` for `ok`, polled every UNTIL_POLL_MS. `gone` as soon as the session has exited or left the store: the
   * close is then over, and nothing more is typed. An exit seen while another path holds the session (`typing`: a model
   * change's respawn ends the agent, then brings it back) is not final, and is waited out.
   */
  async function closeWait(id: string, ms: number, ok: (s: Session) => boolean): Promise<'ok' | 'gone' | 'timeout'> {
    for (const end = Date.now() + ms; ;) {
      const cur = store.get(id);
      if (!cur || (cur.state === 'exited' && !typing.has(id))) return 'gone';
      if (ok(cur)) return 'ok';
      if (Date.now() >= end) return 'timeout';
      await new Promise(r => setTimeout(r, UNTIL_POLL_MS));
    }
  }

  /**
   * Ends a live session as its user would: frees its prompt (a pending request is refused, never answered), types the agent's
   * exit command, and waits for it to leave; kills its tmux session as a last resort. Never archives: the session stays resumable.
   */
  async function closeSession(s: Session): Promise<{ how: CloseHow }> {
    const id = s.id; const cur = store.get(id);
    if (!cur) throw unknownSession();
    if (cur.source === 'hook_only') throw readOnly();
    if (cur.source === 'rig') throw rigOwned(cur);
    if (cur.state === 'exited') throw new Refusal('the session has already exited', 'busy');
    if (closing.has(id)) throw new Refusal('a close is already in progress', 'busy');
    closing.add(id);
    try {
      // An aside under way closes its panel and lets the pane go first (#41): the close's Esc would only close the panel.
      await asides?.cancel(id);
      if (backendOf(cur) === 'omp-rpc') {
        await omp.close(id).catch(e => log(`close of omp ${id} failed: ${(e as Error).message}`));
        store.apply(id, { name: 'PaneGone', at: now(), source: 'daemon' });
        return { how: 'exit' };
      }
      const adapter = adapterFor(cur.tool); const { tmuxSession: pane, pending } = cur;
      // Busy or asking: the interrupt keys free the prompt. On a request they refuse it, which the thread records, but only for
      // the request that was interrupted and is still there (a newer one, or one a hook already settled, is left alone), not a
      // helper's, and only a hook's: a request read off the screen has no permission row, so a deny would mark an older one. A
      // question has no permission row: its Decided carries no decision, only `byClose`, for its tool row. A failed key refuses nothing and ends in the kill.
      if (!free(cur) && pane) {
        const asked = pending && pendingKey(pending);
        const sent = await tmux.sendKeys(pane, adapter.interruptKeys()).then(() => true, e => { log(`close of ${id}: the interrupt failed: ${(e as Error).message}`); return false; });
        const still = store.get(id)?.pending;
        if (sent && pending && !pending.helperId && still && pendingKey(still) === asked) {
          if (pending.kind === 'question') store.apply(id, { name: 'Decided', at: now(), source: 'daemon', byClose: true });
          else if (pending.source === 'hook') store.apply(id, { name: 'Decided', at: now(), source: 'daemon', decision: 'deny', byClose: true });
        }
      }
      let why: string;
      // Re-checked synchronously before the locks are taken: nothing may have started typing since the wait saw it free.
      const idle = (x: Session) => free(x) && !typing.has(id) && !inFlight.has(id);
      const until = Date.now() + CLOSE_FREE_MS;
      let freed = await closeWait(id, CLOSE_FREE_MS, idle);
      while (freed === 'ok' && !idle(store.get(id)!)) freed = await closeWait(id, Math.max(0, until - Date.now()), idle);
      if (freed === 'gone') return { how: 'exit' };
      if (freed === 'timeout') why = `its prompt was not free after ${CLOSE_FREE_MS} ms`;
      else {
        let typed = true;
        // Held as a reply and a relay hold it: nothing else is typed into the line while the exit command is.
        typing.add(id); inFlight.add(id);
        try { await runPlan(store.get(id)!, adapter.exitPlan()); }
        catch (e) { typed = false; log(`close of ${id}: the exit command failed: ${(e as Error).message}`); }
        finally { typing.delete(id); inFlight.delete(id); }
        why = typed ? `still running ${CLOSE_EXIT_MS} ms after its exit command` : 'its exit command could not be typed';
        if (typed && await closeWait(id, CLOSE_EXIT_MS, () => false) === 'gone') return { how: 'exit' };
      }
      const last = store.get(id);
      if (!last || last.state === 'exited') return { how: 'exit' };
      if (last.tmuxSession) await killAgent(last).catch(e => log(`kill of ${last.tmuxSession} failed: ${(e as Error).message}`));
      store.apply(id, { name: 'PaneGone', at: now(), source: 'daemon' });
      // Kept on the session, so every front can say « Fermée de force », not only the one whose close it was.
      store.patch(id, { closedHow: 'killed' });
      log(`close of ${id}: killed (${why})`);
      return { how: 'killed' };
    } finally { closing.delete(id); }
  }

  /** The images typed with a reply by session: the next prompt event without `attachments` is theirs (the hook could not tell). */
  const typed = new Map<string, { ids: string[]; at: number }>();
  const TYPED_MS = 30_000;

  /** The command a reply runs in the harness's shell mode, as the adapter types it (flattened), or undefined: not a `!` to
   *  Claude Code or Codex with no request open. */
  function shellCommand(s: Session, text: string): string | undefined {
    if (s.pending || !SHELL_TOOLS.has(s.tool)) return undefined;
    const flat = flatten(text);
    return flat.startsWith('!') ? flat.slice(1).trim() : undefined;
  }

  /**
   * A `!` command Ledge typed into Claude Code or Codex: its card « running » at once, since the harness writes the command
   * only once it has ended. `sentAt`, taken before typing, dates it: only a run that started at or after it can complete it.
   * Claude Code queues one typed mid-turn and runs it after the turn: its card comes from the transcript then.
   */
  function shellTyped(s: Session, text: string, sentAt: string): void {
    const command = shellCommand(s, text);
    if (!history || !command || (s.tool === 'claude' && s.state === 'working')) return;
    history.recordShellTyped(s.id, command, sentAt, { midTurn: s.tool === 'codex' && s.state === 'working' });
  }

  /** session.reply's checks and typing (shared with the mailbox): null once typed, the refusal otherwise; rejects when the injection fails. */
  async function replyTo(id: string, text: string, how: { steer?: boolean; attachments?: string[]; by?: DecidedBy } = {}): Promise<Refusal | null> {
    const s = store.get(id); if (!s) return unknownSession();
    if (s.source === 'hook_only') return readOnly();
    if (isOmpSeat(s)) return ompSeatReadOnly(s);
    if (closing.has(id)) return new Refusal('the session is being closed', 'busy');
    // An aside's panel is on the pane (#41): typed now, the text would go to the panel, not the prompt. An answer to a request
    // that came up meanwhile waits for the aside to close its panel; anything else is refused.
    if (asides?.running(id)) {
      if (!s.pending) return new Refusal('an aside is being read in this session: send again once it is answered', 'busy');
      await asides.cancel(id);
    }
    const ids = how.attachments ?? [];
    const refs: AttachmentRef[] = [];
    for (const a of ids) {
      const ref = attachments.ref(a);
      if (!ref) return new Refusal('attachment missing', 'attachment_missing');
      refs.push(ref);
    }
    // Codex's questions are answered by an ordinary message: no dialog waits for this one.
    const dialog = isAsyncAsk(s.pending) ? undefined : s.pending;
    if (refs.length > 0 && dialog) return new Refusal('reply with images while a dialog is open', 'attachments_not_accepted');
    // An image's path is typed after the text: after a `!`, it would become arguments of the command the person typed.
    if (refs.length > 0 && shellCommand(s, text) !== undefined) return new Refusal('a shell command (!) takes no image', 'attachments_not_accepted');
    if (backendOf(s) === 'omp-rpc') return replyOmp(s, text, how.steer === true, refs);
    if (refs.length > 0) text = withImages(text, ids.map(a => attachments.path(a)!));
    if (s.pending?.mcp) return new Refusal(MCP_IN_TERMINAL, 'not_offered');
    if (s.pending && terminalOnly(s.pending)) return new Refusal(IN_TERMINAL, 'not_offered');
    // A select dialog ignores typed text and Enter would pick option 1: those take decide only.
    if (s.pending && s.pending.kind !== 'question') return new Refusal(`a ${s.pending.kind} prompt takes accept or deny, not a reply`, 'not_offered');
    if (text.trim() === '') return new Refusal('empty reply', 'invalid');
    // A slash command that opens a terminal panel, or ends the session, never goes: nothing could close the panel from here.
    const slash = s.pending ? null : s.tool === 'claude' ? claudeSlashRefusal(text) : s.tool === 'agy' ? agySlashRefusal(text) : null;
    if (slash) return new Refusal(slash.message, 'not_offered');
    // A question dialog is a select: typed text then Enter would silently pick the highlighted option, unless the
    // adapter knows the dialog's own free-text field.
    const pending = dialog; const adapter = adapterFor(s.tool);
    if (pending?.kind === 'question' && !/^[1-9]$/.test(text.trim()) && !adapter.freeText) return new Refusal(FREE_TEXT, 'free_text');
    // With no pending (idle, your turn) the text goes to the input line: no prompt to check for.
    // Noted before typing: the agent's hook can land before the injection is verified.
    if (ids.length > 0) typed.set(id, { ids, at: Date.parse(now()) });
    // A reply that answers a request says who answered it, as a decision does: the device the gateway names, else the PC.
    const sentAt = now();
    try { await injectAndVerify(id, pane => adapter.replyPlan(text, pending, pane || undefined), !!pending, undefined, s.pending ? how.by ?? { kind: 'pc' } : undefined); }
    catch (e) { typed.delete(id); throw e; }
    shellTyped(s, text, sentAt);
    return null;
  }

  /**
   * A reply to an OMP session: the answer to the dialog it waits on, else an instruction: a new turn at rest, queued behind
   * the running one otherwise (OMP's `follow_up`: « après ce tour »). Null once sent, the refusal otherwise.
   */
  async function replyOmp(s: Session, text: string, steer: boolean, refs: AttachmentRef[]): Promise<Refusal | null> {
    if (text.trim() === '' && refs.length === 0) return new Refusal('empty reply', 'invalid');
    if (s.state === 'exited') return new Refusal('the session has ended', 'unavailable');
    if (s.pending) { const refused = await omp.answer(s.id, text); return refused === null ? null : new Refusal(refused, 'not_offered'); }
    if (!omp.isLive(s.id)) return new Refusal('the session is not running', 'unavailable');
    // OMP knows /new and /clear only in its own terminal: sent as an instruction, they would be words for the model.
    if (refs.length === 0 && /^\/(new|clear)$/.test(text.trim())) {
      if (s.state === 'working') return new Refusal('the session is working: start a new conversation once its turn is over', 'not_offered');
      await omp.newConversation(s.id);
      return null;
    }
    // At rest an instruction starts a turn; while OMP works it waits for the turn's end, unless the user asked to redirect it now.
    await omp.send(s.id, text, s.state === 'working' ? (steer ? 'steer' : 'follow_up') : 'prompt', refs);
    return null;
  }

  /** Sessions deleted in the last DELETED_TTL_MS, by id: their late hooks are ignored. */
  const deleted = new Map<string, number>();
  function markDeleted(id: string): void {
    const t = Date.now();
    for (const [k, at] of deleted) if (t - at > DELETED_TTL_MS) deleted.delete(k);
    deleted.set(id, t);
  }
  function recentlyDeleted(id: string): boolean {
    const at = deleted.get(id); if (at === undefined) return false;
    if (Date.now() - at <= DELETED_TTL_MS) return true;
    deleted.delete(id); return false;
  }

  /**
   * Starts the agent again on its conversation, under the same id and name, with `model` and `effort` (the agent's
   * default where left out): session.resume, and a model change on a live session. Null once spawned, the refusal otherwise.
   */
  async function respawn(s: Session, key: string, model: string | undefined, effort: string | undefined): Promise<string | null> {
    if (s.tool === 'omp') return respawnOmp(s, key, model, effort);
    // Marked live before the first await: a second resume arriving while this one spawns is then refused.
    const { archivedAt: _a, exitedAt: _e, exitCode: _c, closedHow: _k, running: _d, modelNext: _n, ...rest } = s;
    store.upsert({ ...rest, state: 'starting', source: 'launcher', agentSessionId: key });
    try {
      const cwd = await resolveFolder(s.cwd, opts.home);
      const env = await agentEnv();
      const spawned = await spawnSession({ tool: s.tool, id: s.id, name: s.name, args: [...(s.tool === 'agy' ? agyResumeModeArgs(s) : []), ...RESUME_ARGS[s.tool](key), ...(model ? MODEL_ARGS[s.tool](model) : []), ...(effort ? EFFORT_ARGS[s.tool]?.(effort) ?? [] : [])], cwd, tmux, now, env,
        taken: { names: store.all().filter(o => o.id !== s.id && o.state !== 'exited').map(o => o.name), ids: [] } });
      // Deleted or archived while it spawned: that request wins, the agent just started is stopped and not recorded.
      const cur = store.get(s.id);
      if (!cur || cur.archivedAt !== undefined) {
        if (spawned.tmuxSession) await tmux.killSession(spawned.tmuxSession).catch(e => log(`kill of ${spawned.tmuxSession} failed: ${(e as Error).message}`));
        log(`resume of ${s.id} dropped: the session was ${cur ? 'archived' : 'deleted'} meanwhile`);
        return null;
      }
      const { topic, topicSource, repo, repoPath, branch, worktree, repoId, project, transcriptPath } = s;
      // Its nickname as it is now: one given while it resumed stands.
      const label = cur.label;
      store.upsert({ ...spawned, ...(label ? { label } : {}), agentSessionId: key, ...(model ? { model } : {}), ...(effort ? { effort } : {}), ...(transcriptPath ? { transcriptPath } : {}), ...(topic ? { topic } : {}), ...(topicSource ? { topicSource } : {}), ...(repo ? { repo } : {}), ...(repoPath ? { repoPath } : {}), ...(branch ? { branch } : {}), ...(worktree !== undefined ? { worktree } : {}), ...(repoId ? { repoId } : {}), project });
      log(`resumed ${spawned.name} (${spawned.tool}) in ${spawned.cwd} as ${spawned.id}${model || effort ? ` on ${model ?? 'its default model'}${effort ? ` · ${effort}` : ''}` : ''}`);
      return null;
    } catch (e) {
      // Put the old record back only over the interim one: a delete or an archive since then stands.
      const cur = store.get(s.id);
      if (cur && cur.archivedAt === undefined && cur.state === 'starting') store.upsert(withLabelOf(s, cur));
      return (e as Error).message;
    }
  }

  /** OMP continued from its exact journal under the same Ledge id and name: a new process, the same conversation. */
  async function respawnOmp(s: Session, file: string, model: string | undefined, effort: string | undefined): Promise<string | null> {
    const { archivedAt: _a, exitedAt: _e, exitCode: _c, closedHow: _k, running: _d, modelNext: _n, lastError: _l, ...rest } = s;
    store.upsert({ ...rest, state: 'starting', source: 'launcher' });
    try {
      const cwd = await resolveFolder(s.cwd, opts.home);
      const spawned = await omp.launch({ id: s.id, name: s.name, cwd, resumeFile: file, ...(model ? { model } : {}), ...(effort ? { effort } : {}), ...(s.approval ? { approval: s.approval } : {}) });
      const { topic, topicSource, repo, repoPath, branch, worktree, repoId, project } = s;
      const label = store.get(s.id)?.label;
      store.upsert({ ...spawned, ...(label ? { label } : {}), ...(topic ? { topic } : {}), ...(topicSource ? { topicSource } : {}), ...(repo ? { repo } : {}), ...(repoPath ? { repoPath } : {}), ...(branch ? { branch } : {}), ...(worktree !== undefined ? { worktree } : {}), ...(repoId ? { repoId } : {}), project });
      log(`resumed ${spawned.name} (omp) in ${spawned.cwd} as ${spawned.id}`);
      return null;
    } catch (e) {
      const cur = store.get(s.id);
      if (cur && cur.archivedAt === undefined && cur.state === 'starting') store.upsert(withLabelOf(s, cur));
      return (e as Error).message;
    }
  }

  /** Sessions restarted on another model, by id: the end hooks of the agent replaced, arriving late, are ignored. */
  const respawned = new Map<string, number>();
  const replacedLately = (id: string) => { const at = respawned.get(id); return at !== undefined && Date.now() - at <= RESPAWN_HOOKS_MS; };
  /** The change waiting in `modelNext` of an OMP session, applied at its free moment; a refusal leaves the session as it is and is logged. */
  async function applyOmpModel(s: Session): Promise<void> {
    const next = s.modelNext!;
    typing.add(s.id); applyingModel.set(s.id, null);
    try { await omp.setModel(s.id, next); log(`model of ${s.id} is now ${next.model ?? 'unchanged'}${next.effort ? ` · ${next.effort}` : ''}`); }
    catch (e) {
      const message = (e as Error).message;
      log(`model change of ${s.id} failed: ${message}`);
      // The model may have changed anyway (the effort refused): the record keeps the truth, the request is dropped, the fronts told.
      store.patch(s.id, { modelNext: undefined });
      modelFailed(s.id, message, 'refused');
    } finally { typing.delete(s.id); afterModelApply(s.id); }
  }

  /** A model change accepted earlier that fails once applied: every front told, with the code the phone reads (the request's id). */
  const modelFailed = (id: string, message: string, code: ModelRefusal) => broadcast({ type: 'error', id, message, request: 'session.model', code });
  /**
   * The model changes being applied (respawn, set_model), by session, with the change asked meanwhile (accepted as `turn`):
   * the apply rewrites the record without `modelNext`, so the later request is kept here and put back once it is done.
   */
  const applyingModel = new Map<string, { model?: string; effort?: string } | null>();
  /** « Rattacher à Ledge » (spec 2026-12-01 rattacher): held as a model change holds a session, told to every front. */
  const adopter = createAdopter({
    store, tmux, processes, resumeKey, respawn, now, log,
    held: id => typing.has(id) || closing.has(id) || applyingModel.has(id),
    hold: id => {
      for (const [k, at] of respawned) if (Date.now() - at > RESPAWN_HOOKS_MS) respawned.delete(k);
      typing.add(id); respawned.set(id, Date.now());
    },
    release: (id, o) => { typing.delete(id); if (o?.forget) respawned.delete(id); },
    adopted: (id, path) => { history?.recordAdopted(id, path, now()); broadcast({ type: 'session.adopted', id, path }); },
    failed: (id, code, message) => broadcast({ type: 'error', id, message, request: 'session.adopt', code })
  }, opts.adopt);
  adopter.settle(store.all());
  /** A request waits for an answer: the session's own or a helper's (Shift+Tab would answer its dialog). */
  const asking = (x: Session) => !!x.pending || x.state === 'waiting_permission' || x.helpers.some(h => h.state === 'waiting_permission');
  /**
   * `session.mode` (issue #64 lot 3): Shift+Tab in the session's terminal until its mode line shows `mode`. Held as a typing
   * (nothing else is typed meanwhile); the modes passed through are not read. Its last reading is the session's mode, with a
   * line in the thread when it changed, even when it is not the one asked.
   */
  async function switchMode(s: Session, mode: string, by: DecidedBy): Promise<{ mode: string } | { refused: ModeRefusal; message: string }> {
    if (s.source === 'hook_only') return { refused: 'not_launched', message: READ_ONLY };
    if (s.state === 'exited') return { refused: 'ended', message: 'the session has ended' };
    if (s.tool !== 'claude' || !s.tmuxSession || !(CLAUDE_SWITCH_MODES as readonly string[]).includes(mode)) return { refused: 'not_changeable', message: `Ledge does not switch ${s.tool} to ${mode}` };
    if (modeSwitching.has(s.id) || typing.has(s.id) || closing.has(s.id) || applyingModel.has(s.id) || inFlight.has(s.id) || asking(s)) return { refused: 'busy', message: 'the session is busy' };
    const pane = s.tmuxSession, adapter = adapterFor(s.tool);
    modeSwitching.set(s.id, s.permissionMode); typing.add(s.id);
    let r;
    try {
      r = await cycleTo({
        capture: () => tmux.capture(pane, 80), shiftTab: () => tmux.sendKeys(pane, ['BTab']),
        read: p => adapter.paneMode?.(p) ?? null, sleep: ms => new Promise(res => setTimeout(res, ms)),
        safe: () => { const x = store.get(s.id); return !!x && !asking(x) && !inFlight.has(s.id); }
      }, mode, opts.modeTiming);
    } catch (e) { r = { ok: false as const, refused: 'not_changed' as const, message: (e as Error).message }; }
    finally { typing.delete(s.id); }
    const from = modeSwitching.get(s.id); modeSwitching.delete(s.id);
    // What the terminal shows now is the session's mode: the one asked, the one it started from, or one on the way.
    if (r.mode) { modeSwitched.set(s.id, { from, by, at: Date.now() }); store.apply(s.id, { name: 'PaneMode', at: now(), source: 'pane', permissionMode: r.mode }); modeSwitched.delete(s.id); }
    else if (!r.ok && r.pressed) modeSwitched.set(s.id, { from, by, at: Date.now() });
    if (r.ok) return { mode: r.mode };
    const shown = r.mode ?? store.get(s.id)?.permissionMode;
    return { refused: r.refused, message: r.refused === 'busy' ? 'no mode line on screen (a dialog is open)' : `the terminal still shows ${shown ?? 'another mode'}` };
  }
  /** After an apply: the change asked meanwhile waits again for a free moment, is dropped when it is what now runs, or is
   *  refused with its code when the session can no longer switch (the respawn failed: ended). */
  function afterModelApply(id: string): void {
    const later = applyingModel.get(id); applyingModel.delete(id);
    const s = store.get(id); if (!later || !s) return;
    const refusal = modelRefusal(s, later.effort ?? null);
    if (refusal) { store.patch(id, { modelNext: undefined }); return modelFailed(id, refusal.message, refusal.refused); }
    store.patch(id, { modelNext: later.model === s.model && later.effort === s.effort ? undefined : later });
  }
  /** The session can take a model change at once: free, nothing typed into it, not being closed. */
  function canApplyNow(id: string): boolean {
    return free(store.get(id)) && !typing.has(id) && !closing.has(id);
  }
  /** Why the session cannot change model, in the order a front is told (absent: it can). */
  function modelRefusal(s: Session, effort: string | null): { refused: ModelRefusal; message: string } | null {
    const inPlace = backendOf(s) === 'omp-rpc';
    // Started without Ledge: Ledge can neither restart it nor drive it.
    if (s.source === 'hook_only') return { refused: 'not_launched', message: READ_ONLY };
    if (s.source === 'rig') return { refused: 'not_launched', message: rigOwned(s).message };
    if (s.state === 'exited') return { refused: 'ended', message: 'the session has ended' };
    if (!resumeKey(s)) return { refused: 'no_conversation', message: 'no conversation to resume' };
    if (inPlace && !omp.isLive(s.id)) return { refused: 'not_running', message: 'the session is not running' };
    if (effort && !inPlace && !EFFORT_ARGS[s.tool as TmuxTool]) return { refused: 'effort_in_model', message: `${s.tool} takes its effort in the model id` };
    return null;
  }
  /**
   * `session.model`: refused with a code, or accepted and applied `now` (the
   * session is free), at the end of its `turn` (`modelNext`), or not at all (`none`: the model it already runs).
   */
  async function changeModel(id: string, model: string | null, effort: string | null): Promise<{ refused: ModelRefusal; message: string } | { when: 'now' | 'turn' | 'none' }> {
    const s = store.get(id); if (!s) throw unknownSession();
    const refusal = modelRefusal(s, effort); if (refusal) return refusal;
    const next = { ...(model ? { model } : {}), ...(effort ? { effort } : {}) };
    // Asked while another change is applied: kept for after it (even the model it runs now, which the apply is leaving).
    if (applyingModel.has(id)) { applyingModel.set(id, next); store.patch(id, { modelNext: next }); return { when: 'turn' }; }
    // The model it already runs: a change asked earlier is dropped, nothing restarts.
    if (next.model === s.model && next.effort === s.effort) { if (s.modelNext) store.patch(id, { modelNext: undefined }); return { when: 'none' }; }
    // Decided before the patch: the store's listener starts the change at once (applyModelNext) when the session can take it.
    const when = canApplyNow(id) ? 'now' : 'turn';
    store.patch(id, { modelNext: next });
    return { when };
  }

  /** A model change waiting for the session's free moment (`modelNext`): the agent stopped and resumed on that model. */
  async function applyModelNext(id: string): Promise<void> {
    const s = store.get(id);
    if (!s?.modelNext || !canApplyNow(id)) return;
    // OMP changes its model in place (set_model on the same process): nothing is stopped, the conversation is never left.
    if (backendOf(s) === 'omp-rpc') return applyOmpModel(s);
    const { model, effort } = s.modelNext;
    // Accepted, then no longer applicable (the session lost what a respawn needs): dropped, and said with the refusal's code.
    const refusal = modelRefusal(s, effort ?? null);
    if (refusal) { store.patch(id, { modelNext: undefined }); return modelFailed(id, refusal.message, refusal.refused); }
    const key = resumeKey(s)!; // modelRefusal refuses a session without one
    // Held like a typing: neither the mailbox nor the relay writes into the agent being replaced.
    typing.add(id); applyingModel.set(id, null);
    try {
      for (const [k, at] of respawned) if (Date.now() - at > RESPAWN_HOOKS_MS) respawned.delete(k);
      respawned.set(id, Date.now());
      await endSession(s);
      const ended = store.get(id);
      if (!ended || ended.archivedAt !== undefined) { store.patch(id, { modelNext: undefined }); return; }
      const refused = await respawn({ ...ended, modelNext: undefined }, key, model, effort);
      // The session stays ended, as it was before the respawn: Resume brings it back on its former model.
      if (refused) { log(`model change of ${id} failed: ${refused}`); modelFailed(id, refused, 'restart_failed'); }
    } catch (e) {
      // The old agent could not be stopped: the change is dropped rather than tried again at each update.
      log(`model change of ${id} failed: ${(e as Error).message}`);
      store.patch(id, { modelNext: undefined });
      modelFailed(id, (e as Error).message, 'restart_failed');
    } finally { typing.delete(id); afterModelApply(id); }
  }

  /**
   * The closes under way through `action.run`, by session: a second one waits for the first one's close and reads its outcome,
   * closed rather than failed for a close already being made.
   */
  const cardSessionCloses = new Map<string, Promise<{ how: CloseHow }>>();
  function closeForCard(id: string): Promise<{ how: CloseHow }> {
    const running = cardSessionCloses.get(id);
    if (running) return running;
    const s = store.get(id); if (!s) throw unknownSession();
    const p = closeSession(s);
    cardSessionCloses.set(id, p);
    const done = () => { if (cardSessionCloses.get(id) === p) cardSessionCloses.delete(id); };
    p.then(done, done);
    return p;
  }
  /** The live state a row resolves against, read again for each row: an earlier row of the plan may have changed it. */
  const liveCtx = (): ResolveCtx => ({ sessions: store.all(), tasks: tasks.all(), rigs: openrig.peek?.(), projects, ...(forge ? { prs: forge.state().prs } : {}) });
  /** The asks and goals, read from OpenRig only for the rows that name them; a read that fails leaves them out, so those rows are refused. */
  async function rigCtx(actions: Array<string | undefined>): Promise<Pick<ResolveCtx, 'asks' | 'goals'>> {
    if (!actions.some(a => a === 'rig.answer' || a === 'rig.goal.reply')) return {};
    try {
      const [asked, given] = await Promise.all([human.list(), goals.list()]);
      return { asks: asked.asks, goals: given.goals };
    } catch (e) { log(`action: asks and goals not read: ${(e as Error).message}`); return {}; }
  }
  /** What a front may still send as `ledge` (#142): its lists, a task shown, a closed one marked seen. */
  const LEDGE_READS: ReadonlySet<Extract<ClientMessage, { type: 'task.cmd' }>['op']> = new Set(['list', 'show', 'seen']);
  /** The chat left Ledge (#40): what an older front still sends for it is refused by name, nothing crashes. */
  const NO_CHAT = 'the chat with Ledge was removed (#40): update this front';
  /** A proposal about the notes answered with its buttons (desktop, phone): closed by Ledge, written by the tasks' brain hook. */
  function answerProposal(task: string, choice: BrainChoice, rid: string): { reason?: string; result?: string } {
    const t = tasks.all().find(x => x.id === task);
    if (!t || !t.brain || t.owner !== LEDGE_GIVER) return { reason: `aucune proposition de note ${task}` };
    const r = tasks.run({ type: 'task.cmd', rid, by: LEDGE_GIVER, op: 'done', task, text: choice.yes ? 'oui' : 'non', choice });
    return r.reason !== undefined ? { reason: r.reason } : { ...(r.task?.result ? { result: r.task.result } : {}) };
  }
  /** A resolved row of the action registry through the daemon's own handler (`action.run`): its failure is the handler's `error`, or
   *  the reason its result carries. Ledge's own task commands go straight to the tasks: `by: 'ledge'` is never taken from a client. */
  async function applyRow(row: Pick<ChatAction, 'action' | 'args'>, rid: string): Promise<{ failure?: string }> {
    const out = actionMessage(row, rid);
    if (out.type === 'task.cmd') { const r = tasks.run(out); return r.reason !== undefined ? { failure: r.reason } : {}; }
    let failure: string | undefined;
    await handle(out, m => {
      if (m.type === 'error') failure ??= m.message;
      else if (m.type === 'task.result' && m.reason) failure ??= m.reason;
      else if (m.type === 'brain.result' && m.reason) failure ??= m.reason;
      // An OpenRig row (rig.act, rig.seats) answers with its end: not ok is a failure, in OpenRig's words.
      else if ((m.type === 'openrig.done' || m.type === 'openrig.reseated') && !m.ok) failure ??= m.error ?? 'failed';
      // The rows that answer an ask, give or answer a goal, or pass a session's relief end the same way.
      else if ((m.type === 'openrig.answered' || m.type === 'openrig.goal.sent' || m.type === 'openrig.goal.replied') && !m.ok) failure ??= m.message ?? m.error ?? 'failed';
      else if (m.type === 'session.handover.result' && !m.ok) failure ??= m.reason ?? 'failed';
    });
    return failure !== undefined ? { failure } : {};
  }
  /**
   * `action.run` (#93): an action of the registry outside the chat, resolved and applied as a generic card's row, so the CLI
   * writes no rule of its own. A destructive one asks again (`confirmed`), and the guard decides who may run it at all.
   */
  /** The agents' reports whose issue is being created now: a second « Créer l'issue » meanwhile is stale. */
  const reportsCreating = new Set<string>();
  /** Reports (issue #9): `gh` as the forge reads run it, ready when installed and signed in to github.com. */
  const reportRun: ForgeRun = opts.report?.run ?? execForge(agentEnv);
  const reportReady = opts.report?.ready ?? (async () => { const e = await agentEnv(); return (await installedCli('gh', e)) && (await signedInHosts('gh', e)).has('github.com'); });
  /** The GitHub account gh creates issues with (`gh api user`, the env's token included), kept 5 minutes when found; undefined when
   *  gh cannot tell, asked again next time (a `gh auth login` shows at the next preview). */
  let reportLoginSeen: { value: string; at: number } | undefined;
  const reportLogin = opts.report?.login ?? (async (): Promise<string | undefined> => {
    if (reportLoginSeen && Date.now() - reportLoginSeen.at < 5 * 60_000) return reportLoginSeen.value;
    let value: string | undefined;
    if (await reportReady().catch(() => false)) {
      const r = await reportRun('gh', ['api', 'user', '--hostname', 'github.com', '--jq', '.login'], { timeoutMs: 5_000 }).catch(() => undefined);
      const v = r?.code === 0 ? r.stdout.trim() : '';
      value = /^[A-Za-z0-9][A-Za-z0-9-]{0,99}$/.test(v) ? v : undefined;
    }
    reportLoginSeen = value ? { value, at: Date.now() } : undefined;
    return value;
  });
  /**
   * The log excerpts previews showed, by `logId`: a creation sends exactly the one the user saw, never the log read again (review of
   * fda04b1b). Kept an hour, the last REPORT_EXCERPTS_MAX only.
   */
  const reportExcerpts = new Map<string, { text: string; at: number }>();
  const REPORT_EXCERPT_MS = 60 * 60_000, REPORT_EXCERPTS_MAX = 20;
  function keepExcerpt(text: string): string {
    const now = Date.now();
    for (const [k, v] of reportExcerpts) if (now - v.at > REPORT_EXCERPT_MS) reportExcerpts.delete(k);
    while (reportExcerpts.size >= REPORT_EXCERPTS_MAX) reportExcerpts.delete(reportExcerpts.keys().next().value as string);
    const id = randomUUID();
    reportExcerpts.set(id, { text, at: now });
    return id;
  }
  function shownExcerpt(id: string | undefined): string | undefined {
    const e = id !== undefined ? reportExcerpts.get(id) : undefined;
    return e && Date.now() - e.at <= REPORT_EXCERPT_MS ? e.text : undefined;
  }
  /** What a report attaches now (mockup card 2): the Desktop's and the daemon's versions, the system, the session's tool; for an
   *  agent's report, its session and project too. Names and versions only. */
  async function reportItems(m: { desktop?: string; session?: string; task?: string }): Promise<ReportItem[]> {
    const t = m.task !== undefined ? tasks.all().find(x => x.id === m.task) : undefined;
    const s = m.session !== undefined ? store.get(m.session) : t ? store.get(t.giver) : undefined;
    const items: ReportItem[] = [];
    if (m.desktop) items.push({ key: 'desktop', value: m.desktop });
    items.push({ key: 'daemon', value: LEDGE_VERSION });
    items.push({ key: 'system', value: (await (opts.report?.system ?? systemLine)().catch(() => '')) || 'inconnu' });
    if (s) items.push({ key: 'tool', value: s.tool });
    if (t?.report?.session) items.push({ key: 'session', value: t.report.session });
    if (t?.report?.project) items.push({ key: 'project', value: t.report.project });
    return items.map(i => ({ ...i, value: i.value.slice(0, 300) }));
  }

  /** Why `key` is not session `by`'s (#93), or undefined when it is. */
  function notItsKey(by: string, key: string | undefined): string | undefined {
    // Without a key, the session was most likely launched before Ledge gave one: it is relaunched, not suspected.
    if (!key) return `la session ${by} n'a pas de clé (lancée avant cette version de Ledge, ou hors de Ledge) : reprends-la depuis Ledge, ou demande à l'utilisateur`;
    const want = sessionKey(by, token);
    if (!want || !tokenEquals(key, want)) return `la clé ne correspond pas à la session ${by} : lance la commande depuis cette session, telle que Ledge l'a lancée`;
    return undefined;
  }

  async function runAction(msg: Extract<ClientMessage, { type: 'action.run' }>, reply: Reply): Promise<void> {
    const answer = (x: { row?: ChatAction; reason?: string; code?: string }) => reply({ type: 'action.result', rid: msg.rid, action: msg.action, ...x });
    const parsed = actionById(msg.action)!.args.safeParse(msg.args);
    if (!parsed.success) return answer({ reason: `invalid args: ${parsed.error.issues.map(i => `${i.path.join('.') || '(root)'} ${i.message}`).join('; ')}`, code: 'refused' });
    // A session is who its key says (#93): a `by` from another environment, or none, is refused before anything is resolved.
    const wrong = msg.by === undefined ? undefined : notItsKey(msg.by, msg.key);
    if (wrong) return answer({ reason: wrong, code: 'identity' });
    const r: Resolved = resolveRun(msg.action, parsed.data, { ...liveCtx(), ...await rigCtx([msg.action]) });
    if ('refused' in r) return answer({ reason: r.refused, code: 'refused' });
    const guard = runGuard(r, msg.by);
    if (guard) return answer({ row: r, reason: guard, code: 'agent' });
    if (r.risk === 'destructive' && !msg.confirmed) return answer({ row: r, reason: 'destructive: confirm it', code: 'confirm_required' });
    // A session closing itself is answered first: its command would wait on its own close, and the close on its prompt.
    const self = msg.by;
    if (r.action === 'session.close' && self !== undefined && r.session === self) {
      answer({ row: r });
      closeForCard(self).catch(e => log(`self close of ${self} failed: ${(e as Error).message}`));
      return;
    }
    if (r.action === 'session.close') {
      const failure = await closeForCard(String(r.args.session)).then(() => undefined, e => (e as Error).message);
      return answer({ row: r, ...(failure !== undefined ? { reason: failure, code: 'failed' } : {}) });
    }
    // « Ranger dans… » from the CLI: as Desktop's (#127), that session alone goes to the project, its folder left where it was,
    // through projects.set.
    if (r.action === 'session.move') {
      const s = store.get(String(r.args.session));
      if (!s) return answer({ row: r, reason: 'unknown session', code: 'failed' });
      let failure: string | undefined;
      await handle({ type: 'projects.set', projects: withSessionPlace(projects, { machine: s.machineId ?? 'local', session: s.id, project: String(r.args.project) }) },
        m => { if (m.type === 'error') failure ??= m.message; });
      return answer({ row: r, ...(failure !== undefined ? { reason: failure, code: 'failed' } : {}) });
    }
    const { failure } = await applyRow(r, msg.rid);
    return answer({ row: r, ...(failure !== undefined ? { reason: failure, code: 'failed' } : {}) });
  }
  /** The names given to launches still under way (#15): taken until their session is recorded. */
  const launchingNames = new Set<string>();
  type LaunchReq = { tool: Tool; cwd: string; name?: string; prompt?: string; continue?: boolean; dirs?: string[]; model?: string; effort?: string; approval?: OmpApproval; agyModeArgs?: string[] };
  /** The old record put back over an interim one, with the nickname the interim one carries now (given, or removed, meanwhile). */
  function withLabelOf(old: Session, now: Session): Session {
    const { label: _l, ...rest } = old;
    return now.label ? { ...rest, label: now.label } : rest;
  }

  /** Spawns the agent as `ledge <tool>` would and records it; throws the reason (bad folder, tmux). */
  async function launch(req: LaunchReq): Promise<Session> {
    // Issue #15: a name given is the user's choice: taken, it is refused (the front says so before), never changed behind them.
    // Checked and held before the first await: a second launch of that name meanwhile (the PC and the phone, a double send) is
    // refused too, never suffixed (review of 72e0a45c).
    const wanted = req.name !== undefined ? cleanName(req.name) : '';
    if (wanted) {
      const live = store.all();
      if (nameRefusal([...namesInUse(live), ...heldNames(live), ...launchingNames], wanted)) {
        const holder = nameHolder(live.filter(s => s.state !== 'exited' && !s.archivedAt), wanted);
        throw new Refusal(`le nom ${wanted} est déjà pris${holder ? ` : ${holder.name} porte ce nom` : ''}`, 'name_taken');
      }
      launchingNames.add(wanted);
    }
    try {
      const cwd = await resolveFolder(req.cwd, opts.home);
      if (req.approval && req.tool !== 'omp') throw new Error(`launch: ${req.tool} takes no approval mode`);
      const session = req.tool === 'omp' ? await launchOmp({ ...req, cwd }) : await launchTmux({ ...req, cwd, tool: req.tool });
      return store.get(session.id) ?? session;
    } finally { if (wanted) launchingNames.delete(wanted); }
  }
  /** `omp --mode rpc-ui` owned by the daemon: no pane. `continue` has no meaning here (a folder's latest journal is never picked). */
  async function launchOmp(req: LaunchReq): Promise<Session> {
    if (req.continue) throw new Error('launch: OMP resumes an exact conversation, not the latest of a folder');
    const cwd = req.cwd;
    const dirs = req.dirs?.length ? await Promise.all(req.dirs.map(d => resolveFolder(d, opts.home))) : undefined;
    const session = await omp.launch({ cwd, ...(req.name ? { name: req.name } : {}), ...(dirs ? { dirs } : {}), ...(req.model ? { model: req.model } : {}), ...(req.effort ? { effort: req.effort } : {}), ...(req.approval ? { approval: req.approval } : {}) });
    store.touchRecent(session.cwd, session.project, session.startedAt);
    log(`launched ${session.name} (omp) in ${session.cwd} as ${session.id}`);
    const prompt = req.prompt?.trim();
    // The session exists and is usable: a first instruction that fails is its error state, not a failed launch.
    if (prompt) await omp.send(session.id, prompt).catch(e => log(`first prompt of ${session.id} failed: ${(e as Error).message}`));
    return store.get(session.id) ?? session;
  }
  async function launchTmux(req: LaunchReq & { tool: TmuxTool }): Promise<Session> {
    if (req.dirs?.length && !MULTI_DIR_ARGS[req.tool]) throw new Error(`launch: ${req.tool} takes one folder`);
    if (req.effort && !EFFORT_ARGS[req.tool]) throw new Error(`launch: ${req.tool} takes its effort in the model id`);
    const cwd = req.cwd;
    const dirs = req.dirs?.length ? await Promise.all(req.dirs.map(d => resolveFolder(d, opts.home))) : undefined;
    const live = store.all();
    // The names other launches hold right now are not this one's to take (#15), its own aside.
    const own = req.name !== undefined ? cleanName(req.name) : '';
    const names = [...namesInUse(live), ...heldNames(live), ...[...launchingNames].filter(n => n !== own)];
    const env = await agentEnv();
    const spawned = await spawnSession({ tool: req.tool, args: [...(req.tool === 'agy' && req.agyModeArgs ? agyModeArgs(req.agyModeArgs) : []), ...launchArgs({ ...req, dirs })], name: openName(names, req.name), cwd, tmux, now, env,
      taken: { names, ids: live.map(s => s.id) } });
    const session: Session = { ...spawned, ...(req.model ? { model: req.model } : {}), ...(req.effort ? { effort: req.effort } : {}) };
    store.upsert(session);
    store.touchRecent(session.cwd, session.project, session.startedAt);
    log(`launched ${session.name} (${session.tool}) in ${session.cwd} as ${session.id}`);
    return session;
  }

  /** The scan in flight (lot 11): a `repos.scan` arriving while one walks gets that walk's result, under its own requestId. */
  let scanning: ReturnType<typeof scanRepos> | null = null;
  function sharedScan(): ReturnType<typeof scanRepos> {
    if (scanning) return scanning;
    const home = opts.home ?? homedir();
    const extra = extraRoots(home, [...store.recents().map(r => r.cwd), ...store.all().filter(s => s.state !== 'exited').map(s => s.cwd)]);
    const walk = (opts.scan ?? scanRepos)({ home, extra }).finally(() => { if (scanning === walk) scanning = null; });
    return (scanning = walk);
  }
  /**
   * Applies one message from a local front or the phone gateway, answering the sender through `reply` only. Settles once
   * the action is applied or refused: a decision, a reply or an interrupt has been typed (or refused) by then.
   */
  /** Stores an upload (a local client may send up to ATTACHMENT_LOCAL_MAX); invalid base64 is `unreadable`. */
  async function storeUpload(u: ImageUpload): Promise<AttachmentRef> {
    const decode = (data: string) => {
      if (!/^[A-Za-z0-9+/]*={0,2}$/.test(data) || data.length % 4 === 1) throw new AttachmentError('unreadable');
      return Buffer.from(data, 'base64');
    };
    return attachments.put(decode(u.data), u.preview ? decode(u.preview.data) : undefined, ATTACHMENT_LOCAL_MAX);
  }

  async function handle(msg: ClientMessage, reply: Reply): Promise<void> {
    /** A refusal names the request it answers, so a front can tell a refused reply from a refused decision; a coded one says why. */
    const refuse = (r: { message: string; code: RefusalCode | ModelRefusal | AdoptFailure } | string, id?: string) => reply({ type: 'error', ...(id !== undefined ? { id } : {}), message: typeof r === 'string' ? r : r.message, request: msg.type, ...(typeof r === 'string' ? {} : { code: r.code }) });
    switch (msg.type) {
      case 'document.read': {
        const session = msg.sessionId ? store.get(msg.sessionId) : undefined;
        if (msg.sessionId && !session) return reply({ type: 'document.error', requestId: msg.requestId, path: msg.path, code: 'session_missing' });
        return reply(await readDocument(msg, { cwd: session?.cwd, workdir: session?.workdir, home: opts.home ?? process.env.HOME ?? '' }));
      }
      case 'mockups.list': {
        const ses = store.get(msg.id);
        if (!ses) return reply({ type: 'mockups.listing', requestId: msg.requestId, id: msg.id, items: [], more: 0, error: 'unknown session' });
        try {
          const r = await sessionMockups(ses, history?.items(msg.id) ?? [], { keys: mockupKeys, dates: mockupDates }, { ...(msg.all ? { all: true } : {}) });
          return reply({ type: 'mockups.listing', requestId: msg.requestId, id: msg.id, ...r });
        } catch (e) {
          log(`mockups.list failed: ${(e as Error).message}`);
          return reply({ type: 'mockups.listing', requestId: msg.requestId, id: msg.id, items: [], more: 0, error: 'read_failed' });
        }
      }
      case 'repos.inspect': return reply({ type: 'repos.info', requestId: msg.requestId, repos: await inspectRepos(msg.paths, { home: opts.home }) });
      // Lot 11: home, then the parents of the recent and live folders outside it. Answered even when it fails: an `error` for
      // repos.scan reads, to the fleet, as a daemon too old to know it. The remotes it carries are never logged.
      case 'repos.scan': {
        try { return reply({ type: 'repos.found', requestId: msg.requestId, ...await sharedScan() }); }
        catch (e) { log(`repos.scan failed: ${(e as Error).message}`); return reply({ type: 'repos.found', requestId: msg.requestId, repos: [], truncated: false, error: 'scan failed' }); }
      }
      // #58: answered even when the agent cannot be asked, so the form falls back to the agent's default and « Other… ».
      case 'agents.status': return reply({ type: 'agents.listing', requestId: msg.requestId, agents: offersAgents ? await agents.status() : [], installing: offersAgents ? agents.installing() : null });
      case 'agents.install': return reply({ type: 'agents.installed', requestId: msg.requestId, ...(offersAgents ? await agents.install(msg.tool) : { tool: msg.tool, ok: false, error: 'not_offered' as const }) });
      case 'models.list': return reply({ type: 'models.listing', requestId: msg.requestId, tool: msg.tool, ...await models.list(msg.tool) });
      // Answered even when the agent cannot be asked: the « / » list says so, and a command typed by hand still goes.
      case 'session.commands': {
        const s = store.get(msg.id);
        if (!s) return reply({ type: 'session.commands.listing', requestId: msg.requestId, id: msg.id, commands: [], error: 'unknown session' });
        const cwd = await resolveFolder(s.cwd, opts.home).catch(() => null);
        if (cwd === null) return reply({ type: 'session.commands.listing', requestId: msg.requestId, id: msg.id, tool: s.tool, commands: [], error: 'folder not found' });
        return reply({ type: 'session.commands.listing', requestId: msg.requestId, id: msg.id, tool: s.tool, ...await commands.list(s.tool, cwd) });
      }
      case 'openrig.status': {
        adoptSeats();
        const state = await openrig.state();
        void discoverSeats(state).catch(e => log(`openrig: seats not followed: ${(e as Error).message}`));
        return reply({ type: 'openrig.state', requestId: msg.requestId, state });
      }
      case 'ping': return reply({ type: 'pong', requestId: msg.requestId });
      case 'openrig.specs': return reply({ type: 'openrig.specList', requestId: msg.requestId, ...await openrig.specs() });
      // A row's state for an OpenRig task card, to the asker only (docs/mockups/ledge-openrig-messages.html, decision 2).
      case 'openrig.row': return reply({ type: 'openrig.rowState', requestId: msg.requestId, qitem: msg.qitem, ...await openrig.row(msg.qitem) });
      // Read-only, to the asker only (docs/mockups/ledge-openrig-roles.html).
      case 'openrig.roles': return reply({ type: 'openrig.roleList', requestId: msg.requestId, ...await openrig.roles() });
      case 'openrig.graph': return reply({ type: 'openrig.graphState', requestId: msg.requestId, rig: msg.rig, ...await openrig.graph(msg.rig) });
      case 'openrig.permissions': return reply({ type: 'openrig.permissionList', requestId: msg.requestId, rig: msg.rig, seats: [], ...await openrig.permissions(msg.rig) });
      case 'openrig.queue': return reply({ type: 'openrig.queueState', requestId: msg.requestId, rig: msg.rig, ...await openrig.queue(msg.rig) });
      case 'openrig.snapshots': return reply({ type: 'openrig.snapshotList', requestId: msg.requestId, rig: msg.rig, snapshots: [], ...await openrig.snapshots(msg.rig) });
      case 'openrig.role': return reply({ type: 'openrig.roleDetail', requestId: msg.requestId, roleId: msg.roleId, ...await openrig.role(msg.roleId) });
      case 'openrig.roleFile': return reply({ type: 'openrig.roleFileContent', requestId: msg.requestId, roleId: msg.roleId, path: msg.path, ...await openrig.roleFile(msg.roleId, msg.path) });
      case 'openrig.role.duplicate': return reply({ type: 'openrig.roleDuplicated', requestId: msg.requestId, ...await openrig.duplicateRole(msg.roleId, msg.name) });
      // #163: the coordinator's role, to the asker only; the path is the daemon's, never the message's.
      case 'openrig.role.write': return reply({ type: 'openrig.role.written', requestId: msg.requestId, ...(openrig.writeRole ? await openrig.writeRole(msg.text) : { ok: false, error: 'failed' }) });
      case 'openrig.launch': {
        const done = await openrig.launch(msg.launch);
        reply({ type: 'openrig.launched', requestId: msg.requestId, ...done });
        if (!done.plan && done.error !== 'busy') broadcast({ type: 'openrig.state', state: await openrig.state(true) });
        return;
      }
      case 'openrig.seats': {
        const done = await openrig.reseat(msg.rig, msg.seats, msg.delegation, { noRemove: msg.noRemove === true, noPaths: msg.noPaths === true, ...(msg.remove ? { remove: msg.remove } : {}), ...(msg.add ? { add: msg.add } : {}), ...(msg.fallback !== undefined ? { fallback: msg.fallback } : {}) });
        reply({ type: 'openrig.reseated', requestId: msg.requestId, ...done });
        if (done.error !== 'busy') broadcast({ type: 'openrig.state', state: await openrig.state(true) });
        return;
      }
      // Followed from the first front that asks: a machine nobody looks at from « À toi » never reads OpenRig's events.
      case 'openrig.asks': followAsks(); return reply({ type: 'openrig.asksChanged', requestId: msg.requestId, ...await human.list() });
      case 'openrig.answer': {
        const r = await human.answer(msg.qitemId, msg.answer);
        // The seat has its answer once OpenRig closed the question; not while other questions of it wait, nor when it was answered before.
        const what = r.ok && r.outcome !== 'recorded' && r.outcome !== 'already' ? sentByAnswer(msg.answer) : undefined;
        if (what) { board.sent(msg.qitemId, what); pushBoard(); }
        return reply({ type: 'openrig.answered', requestId: msg.requestId, ...r });
      }
      // Lot 2: the goals given to Max. Followed from the first front that asks, on the same OpenRig events as « À toi ».
      case 'openrig.goals': {
        goalsFollowed = true; followAsks();
        const l = await goals.list();
        lastGoals = JSON.stringify(l);
        return reply({ type: 'openrig.goalsChanged', requestId: msg.requestId, ...l });
      }
      // #54: asked by the operator's thread only.
      case 'openrig.missions': {
        missionsAskers.add(reply);
        if (!missionsPoll) {
          followAsks();
          missionsPoll = setInterval(pushMissions, opts.missionsPollMs ?? 15_000);
          missionsPoll.unref?.();
        }
        const l = await missions.list();
        lastMissions.set(reply, JSON.stringify(l));
        return reply({ type: 'openrig.missionsChanged', requestId: msg.requestId, ...l });
      }
      // #162: the Missions board and its gestures, each answered to the asker; the board is read again after a change.
      case 'openrig.board': {
        boardAskers.add(reply); startBoard();
        const b = await readBoard();
        lastBoard.set(reply, JSON.stringify(b));
        return reply({ type: 'openrig.boardChanged', requestId: msg.requestId, ...b });
      }
      case 'openrig.card': {
        // Opening a card is reading its detail: its updates are seen from now on; its news since the opening before are `unseen`.
        const before = boardSeen.get(msg.id) ?? null;
        boardSeen.set(msg.id, new Date().toISOString());
        void writeSeen(seenPath, boardSeen).catch(e => log(`openrig board: seen not kept: ${(e as Error).message}`));
        // Its delivered result, opened, is not said on the island any more.
        if (results.dismiss(msg.id)) tellNotices();
        // A detail that fails is answered as one OpenRig did not give: the panel already says so, a Desktop of any version included.
        const d = await board.detail(msg.id, { seenBefore: before }).catch((e: unknown) => {
          log(`openrig.card failed: ${(e as Error).message}`);
          return { id: msg.id, thread: [], proofs: [], history: [], error: 'unreachable' };
        });
        pushBoard();
        return reply({ type: 'openrig.cardDetail', requestId: msg.requestId, ...d });
      }
      case 'openrig.newsSeen': {
        // 2A: only the news rows of that card's detail, answered « Vu » as the phone does; the card is read first if no panel read it.
        if (!board.newsOf(msg.card)) await board.detail(msg.card);
        const r = await seeNews(msg.ids, board.newsOf(msg.card), (id, a) => human.answer(id, a));
        if (r.seen.length) pushBoard();
        return reply({ type: 'openrig.newsSeenDone', requestId: msg.requestId, card: msg.card, ...r });
      }
      case 'openrig.resultSeen': {
        if (results.dismiss(msg.card)) tellNotices();
        return reply({ type: 'openrig.resultSeenDone', requestId: msg.requestId, ok: true });
      }
      case 'openrig.archive': {
        const a = await board.archive({ ...(msg.before ? { before: msg.before } : {}), ...(msg.limit ? { limit: msg.limit } : {}), ...(msg.showing ? { showing: msg.showing } : {}) });
        return reply({ type: 'openrig.archived', requestId: msg.requestId, ...a });
      }
      case 'openrig.archiveAfter': {
        if (!isArchiveAfter(msg.ms)) return reply({ type: 'openrig.archiveAfterSet', requestId: msg.requestId, ok: false, archiveAfterMs, error: 'invalid' });
        try { await writeArchiveAfter(archivePath, msg.ms); } catch (e) {
          log(`openrig board: archive delay not kept: ${(e as Error).message}`);
          return reply({ type: 'openrig.archiveAfterSet', requestId: msg.requestId, ok: false, archiveAfterMs, error: 'not_saved' });
        }
        archiveAfterMs = msg.ms;
        reply({ type: 'openrig.archiveAfterSet', requestId: msg.requestId, ok: true, archiveAfterMs });
        // « Livré » is cut again at the new delay, for every front that shows the board.
        void readBoard().then(tellBoard).catch(e => log(`openrig board: not read: ${(e as Error).message}`));
        return;
      }
      case 'openrig.request': { const r = await requests.request(msg); pushBoard(); return reply({ type: 'openrig.requested', requestId: msg.requestId, ...r }); }
      case 'openrig.unblock': {
        // The row the gesture acts on, taken now: the board may be read again before the gesture ends.
        const row = rowOfUnblock(msg, id => board.lastRow(id));
        const r = await requests.unblock(msg);
        if (r.ok && (msg.gesture === 'wake' || msg.gesture === 'resume')) board.sent(row, msg.gesture === 'wake' ? 'woken' : 'lifted');
        pushBoard(); return reply({ type: 'openrig.unblocked', requestId: msg.requestId, ...r });
      }
      case 'openrig.note': { const r = await requests.note(msg); pushBoard(); return reply({ type: 'openrig.noted', requestId: msg.requestId, ...r }); }
      case 'openrig.attach': { const r = await requests.attach(msg); pushBoard(); return reply({ type: 'openrig.attached', requestId: msg.requestId, ...r }); }
      // « OpenRig › Infrastructure » (#164), to the asker only. A failure is not detailed: it may name a path.
      case 'openrig.infra': return reply({ type: 'openrig.infraState', requestId: msg.requestId, ...await infra.read().then(read => ({ infra: read }), () => ({ error: 'failed' })) });
      case 'openrig.log': return reply({ type: 'openrig.logText', requestId: msg.requestId, ...await infra.log().catch(() => ({ error: 'failed' })) });
      // « OpenRig › Spécifications » (#164), likewise. An id that is not in the current list is refused.
      case 'openrig.specList': return reply({ type: 'openrig.specListed', requestId: msg.requestId, ...await specs.list().then(list => ({ list }), () => ({ error: 'failed' })) });
      case 'openrig.specDetail': return reply({ type: 'openrig.specDetailed', requestId: msg.requestId, ...await specs.detail(msg.id).then(detail => (detail ? { detail } : { error: 'unknown_spec' }), () => ({ error: 'failed' })) });
      case 'openrig.specValidate': return reply({ type: 'openrig.specValidated', requestId: msg.requestId, ...await specs.validate(msg.id).then(check => (check ? { check } : { error: 'unknown_spec' }), e => ({ error: specErrorCode(e) })) });
      case 'openrig.specDuplicate': return reply({ type: 'openrig.specDuplicated', requestId: msg.requestId, ...await specs.duplicate(msg.id, msg.name).catch(() => ({ ok: false, error: 'failed' })) });
      case 'openrig.specRemove': return reply({ type: 'openrig.specRemoved', requestId: msg.requestId, ...await specs.remove(msg.id).catch(() => ({ ok: false, error: 'failed' })) });
      case 'openrig.specSearch': return reply({ type: 'openrig.specSearched', requestId: msg.requestId, ...await specs.setSearch(msg.on).then(() => ({ ok: true, searchRepos: msg.on }), () => ({ ok: false, error: 'failed' })) });
      case 'openrig.update': return reply({ type: 'openrig.updateState', requestId: msg.requestId, ...(updates ? await updates.answer(msg.ask) : { error: 'failed' }) });
      // The gestures on one agent's seat (#164), to the asker only: an answer may carry a terminal's screen.
      case 'openrig.seatAsk': return reply({ type: 'openrig.seatAnswer', requestId: msg.requestId, answer: await seats.ask(msg.seat, msg.ask) });
      // The map of the teams (#164), to the asker only. A task's card comes from the board, read from the first live map on.
      case 'openrig.map': {
        const r = await map.read().catch(() => ({ error: 'failed' }));
        if ('map' in r && !r.map.stale && !boardPoll) { startBoard(); tickBoard(); }
        return reply({ type: 'openrig.mapState', requestId: msg.requestId, ...r });
      }
      case 'openrig.gate.setup': {
        const r = await gate.setup(msg.step).finally(() => infra.forget());
        gateChanged();
        await gateStatus(true);
        pushBoard();
        return reply({ type: 'openrig.gate.setupDone', requestId: msg.requestId, ...r });
      }
      case 'openrig.personClass': {
        const r = await gate.setPersonClass(msg.person, msg.deliveryClass);
        // The gate's person is read again, so every front showing the board sees the new class.
        if (r.ok) { gateRead = undefined; await gateStatus(true); pushBoard(); }
        return reply({ type: 'openrig.personClassSet', requestId: msg.requestId, ...r });
      }
      case 'openrig.goal.send': { const r = await goals.send(msg.goalId, msg.text, msg.folder); pushGoals(); return reply({ type: 'openrig.goal.sent', requestId: msg.requestId, goalId: msg.goalId, ...r }); }
      case 'openrig.goal.reply': { const r = await goals.reply(msg.goalId, msg.replyId, msg.text); pushGoals(); return reply({ type: 'openrig.goal.replied', requestId: msg.requestId, goalId: msg.goalId, replyId: msg.replyId, ...r }); }
      case 'openrig.act': {
        const done = await openrig.act(msg.action, { noPaths: msg.noPaths === true })
          .finally(() => { if (msg.action.kind.startsWith('daemon.')) infra.forget(); });
        // Starting, stopping or restarting OpenRig's daemon changes what the gate can reach: the board says it soon, not in 30 s.
        if (msg.action.kind.startsWith('daemon.')) { gateChanged(); pushBoard(); }
        reply({ type: 'openrig.done', requestId: msg.requestId, ...done });
        // Every front sees what the action changed, not only the one that asked.
        if (done.error !== 'busy') broadcast({ type: 'openrig.state', state: await openrig.state(true) });
        return;
      }
      case 'snapshot.request': return sendSnapshot(reply);
      case 'browser.watch': return browserLive.watch(msg.id, reply);
      case 'browser.unwatch': return browserLive.unwatch(msg.id, reply);
      // The user's hand on the agent's page: this machine's fronts only (a bridge, an SSH link and the phone carry none).
      case 'browser.take': return browserLive.take(msg.id, reply);
      case 'browser.give': return browserLive.give(msg.id, reply);
      case 'browser.input': return browserLive.input(msg.id, reply, msg.input);
      case 'browser.dialog.answer': return browserLive.answer(msg.id, reply, msg.accept, msg.text);
      case 'term.watch': {
        if (!panes) return reply({ type: 'term.exit', id: msg.id, why: 'failed' });
        const s = store.get(msg.id);
        if (!s?.tmuxSession) return reply({ type: 'term.exit', id: msg.id, why: 'gone' });
        panes.watch(reply, { id: s.id, tmuxName: s.tmuxSession }, msg.readOnly ? null : { cols: msg.cols, rows: msg.rows });
        return;
      }
      case 'term.shell': {
        if (!panes) return reply({ type: 'term.exit', id: msg.id, shell: msg.shell, why: 'failed' });
        const s = store.get(msg.id);
        if (!s) return reply({ type: 'term.exit', id: msg.id, shell: msg.shell, why: 'gone' });
        void bornShell({
          session: { id: s.id, cwd: s.cwd, ...(s.workdir ? { workdir: s.workdir } : {}) },
          tag: msg.shell, cols: msg.cols, rows: msg.rows,
          env: () => userEnv(), newSession: o => opts.tmux.newSession(o),
          watch: (session, size) => panes.watch(reply, session, size), reply,
          alive: () => shellReplies.has(reply), gone: () => store.get(s.id) === undefined,
          killSession: name => { void opts.tmux.killSession(name).catch(() => log('shell kill failed')); },
          // A session's shell tab gets the marks too (its `term.opened` carries the nonce); today only Desktop's free shells draw them.
          integration: (shell, env) => withIntegration(shell, env, join(paths().dir, 'shell-integration')),
          log
        });
        return;
      }
      case 'term.input': return panes?.input(reply, msg.id, msg.data, msg.shell);
      case 'term.resize': return panes?.resize(reply, msg.id, msg.cols, msg.rows, msg.shell);
      case 'term.unwatch': return panes?.unwatch(reply, msg.id, msg.shell);
      // « Activer le direct… »: the message carries the person's confirmation (`confirmed: true`), never sent on its own.
      case 'browser.enable': return reply(await enableLive(msg.rid, opts.home ?? process.env.HOME ?? ''));
      case 'peer.status': return reply({ type: 'peer.status.result', requestId: msg.requestId, name: hub?.name() ?? peerNameOf(hostname()), machines: hub?.status() ?? [], hostname: peerNameOf(hostname()) });
      case 'peer.identity.accept': {
        const r = hub?.acceptIdentity(msg.address, msg.mode) ?? { ok: false, sent: 0, dropped: 0, code: 'unavailable' };
        return reply({ type: 'peer.identity.result', requestId: msg.requestId, ...r });
      }
      case 'peer.name.set': {
        const ok = hub?.rename(msg.name) ?? false;
        return reply({ type: 'peer.name.result', requestId: msg.requestId, ok, name: hub?.name() ?? peerNameOf(hostname()), ...(ok ? {} : { code: hub ? 'name_invalid' : 'unavailable' }) });
      }
      case 'machines.set': {
        writeMachines(msg.machines, machinesFile); // first: a failing write leaves memory unchanged and reaches the sender
        machines = msg.machines; // already validated by parseClientMessage
        hub?.machinesChanged(machines);
        return broadcast(machinesMsg()); // every local client, the sender included
      }
      case 'projects.set': {
        // #185: built on a set that has changed since (another front's or machine's edit): refused, never undoing it. The sender
        // already got the newer `projects`, before this answer, and applies its own change to them again.
        if (msg.base !== undefined && msg.base !== projectsRev()) {
          return reply({ type: 'error', request: msg.type, code: 'stale', message: 'the projects changed meanwhile: apply the change to the newer ones and send again' });
        }
        // Issue #2: a project is saved with at least one folder and keeps its last one, from any front (the phone's go through here).
        const problem = folderProblems(projects, msg.projects)[0];
        if (problem) {
          const message = problem.code === 'last_folder' ? 'a project keeps at least one folder: add another before removing this one, or delete the project'
            : 'a project needs at least one folder: without one, Ledge cannot file its sessions';
          return reply({ type: 'error', request: msg.type, code: problem.code, id: problem.project, message });
        }
        // Issue #16: the sessions' order is written by `sessions.order` alone; a front saving its projects keeps it (a removed
        // project's goes with it).
        const kept = sessionOrderFor(msg.projects, projects.order);
        // Issue #127: a front from before it sends no `sessions`; the sessions placed on their own then stay (those of a
        // removed project go, or the file would no longer read).
        const ids = new Set(msg.projects.projects.map(p => p.id));
        const placed = msg.projects.sessions ?? projects.sessions?.filter(x => ids.has(x.project));
        // Other machines' projects (#160 follow-up): a front that does not know them sends none of these, and they stay.
        const theirs = (['projectOrder', 'hiddenRemote', 'keptApart'] as const).flatMap(k => { const v = msg.projects[k] ?? projects[k]; return v?.length ? [[k, v]] : []; });
        const next: Projects = { projects: msg.projects.projects, rules: msg.projects.rules, ...(kept ? { order: kept } : {}), ...(placed?.length ? { sessions: placed } : {}), ...Object.fromEntries(theirs) };
        writeProjects(next, projectsFile); // first: a failing write leaves memory unchanged and reaches the sender
        projects = next; // already validated by parseClientMessage
        broadcast(projectsMsg());
        return learnOrigins();
      }
      case 'projects.clones': {
        // Issue #160: merged into the projects as they are now, so an edit a front sent meanwhile is never undone.
        const next = withFoundClones(projects, msg.clones);
        if (next === projects) return;
        writeProjects(next, projectsFile);
        projects = next;
        return broadcast(projectsMsg());
      }
      case 'sessions.order': {
        // Another machine's project (`machine:id`, #160 follow-up): this PC keeps the order of its sessions under that key.
        const remote = isRemoteProjectKey(msg.project) && MachineIdSchema.safeParse(msg.project.slice(0, msg.project.indexOf(':'))).success
          && ProjectIdSchema.safeParse(msg.project.slice(msg.project.indexOf(':') + 1)).success;
        if (msg.project !== NO_PROJECT && !remote && !projects.projects.some(p => p.id === msg.project)) return reply({ type: 'error', request: msg.type, code: 'stale', message: `no project ${msg.project}` });
        const ids = [...new Set(msg.ids)];
        const order = { ...projects.order };
        if (ids.length) order[msg.project] = ids; else delete order[msg.project];
        const next: Projects = { ...projects, order };
        writeProjects(next, projectsFile);
        projects = next;
        return broadcast(projectsMsg());
      }
      case 'usage.set': {
        if (!usage) return reply({ type: 'error', message: 'usage not available', request: msg.type });
        usage.setPrefs(msg.prefs);
        return;
      }
      case 'forge.detail': {
        if (!forge) return reply({ type: 'forge.detail.reply', requestId: msg.requestId, ok: false, code: 'unavailable', message: 'pull and merge requests are not read on this machine' });
        try { return reply({ type: 'forge.detail.reply', requestId: msg.requestId, ok: true, detail: await forge.detail(msg.prId, msg.log ? { log: msg.log } : {}) }); }
        catch (e) { return reply({ type: 'forge.detail.reply', requestId: msg.requestId, ok: false, ...forgeFailure(e) }); }
      }
      case 'forge.act': {
        if (!forge) return reply({ type: 'forge.act.reply', requestId: msg.requestId, ok: false, code: 'unavailable', message: 'pull and merge requests are not read on this machine' });
        try { return reply({ type: 'forge.act.reply', requestId: msg.requestId, ok: true, ...await forge.act(msg.prId, msg.action) }); }
        catch (e) { return reply({ type: 'forge.act.reply', requestId: msg.requestId, ok: false, ...forgeFailure(e) }); }
      }
      case 'usage.ack': {
        if (!usage) return reply({ type: 'error', message: 'usage not available', request: msg.type });
        // « Compris » goes to every machine signed in to the account: one that does not have this alert ignores it.
        usage.ack(msg.id);
        return;
      }
      case 'context.set': {
        writeContextPrefs(msg.prefs, contextFile); // first: a failing write leaves memory unchanged and reaches the sender
        contextPrefs = msg.prefs;
        return broadcast(contextMsg());
      }
      case 'island.set': {
        writeIsland(msg.prefs, islandFile); // first: a failing write leaves memory unchanged and reaches the sender
        island = msg.prefs; // already validated by parseClientMessage
        return broadcast(islandMsg());
      }
      case 'session.register': {
        let incoming = msg.session;
        const existing = store.get(incoming.id);
        // Two launchers can pick the same name from the same snapshot: the first to register keeps it.
        const others = store.all().filter(o => o.id !== incoming.id);
        const held = [...namesInUse(others), ...heldNames(store.all())];
        if (nameTaken(held, incoming.name)) {
          const old = incoming.name;
          const name = pickName(held);
          const title = incoming.title.startsWith(`${old} ·`) ? `${name}${incoming.title.slice(old.length)}` : incoming.title;
          incoming = { ...incoming, name, title };
        }
        if (existing && existing.source === 'hook_only') {
          // What the hooks already learned wins over the launcher's fresh record, exit included.
          store.upsert({
            ...existing, ...incoming, state: existing.state, pending: existing.pending, lastActivityAt: existing.lastActivityAt,
            lastHookAt: existing.lastHookAt, exitCode: existing.exitCode, exitedAt: existing.exitedAt, source: 'launcher'
          });
        } else store.upsert(incoming);
        if (incoming.cwd) store.touchRecent(incoming.cwd, incoming.project, incoming.startedAt);
        return;
      }
      case 'session.launch': {
        // Any failure (bad folder, tmux) reaches the requester as an `error` without id, through the caller's catch.
        // A chat card's launch (`qid`) is from an older front: the chat left Ledge (#40).
        if (msg.qid !== undefined) return refuse(NO_CHAT);
        return reply({ type: 'session.launched', id: (await launch(msg)).id });
      }
      case 'folder.list': return reply(await listFolder(msg.path, opts.home, msg.requestId));
      case 'folder.create': {
        const listing = await createFolder(msg.parent, msg.name, opts.home, msg.requestId);
        if (!listing.error) log(`created folder ${listing.path}`);
        return reply(listing);
      }
      case 'session.event': {
        // A seat Ledge already follows under its own id: its agent's hooks are that session's, not a second one.
        if (msg.rigSeat && !store.get(msg.id)) {
          const followed = store.all().find(x => x.source === 'rig' && x.rig?.seat === msg.rigSeat && x.state !== 'exited');
          if (followed) msg.id = followed.id;
        }
        // Late hooks of a session deleted moments ago (its SessionEnd, a last Stop) bring back neither it nor its thread.
        if (recentlyDeleted(msg.id)) return;
        const existing = store.get(msg.id);
        // An inherited LEDGE_SESSION from a different harness (e.g. a Claude session running `agy -p`): ignore it so it
        // never overwrites the session's state, reply or resume id. A nested `agy -p` in an agy session is dropped by its
        // hook (agyNested); a conversation change of the session's own agy (`/resume`, `/switch`) is followed.
        if (existing && msg.agent && existing.tool !== msg.agent) return;
        let ev = msg.event;
        if (ev.name === 'UserPromptSubmit') {
          // A reply typed with images comes back as a plain prompt: the first one within the window carries them.
          const t = typed.get(msg.id); typed.delete(msg.id);
          if (!ev.attachments && t && Date.parse(now()) - t.at <= TYPED_MS) { ev = { ...ev, attachments: t.ids }; msg.event = ev; }
        }
        // Codex's /new: a fresh conversation where Ledge knew another. Only at rest: mid-turn, it is a `codex exec` the agent
        // runs, which inherits the session's id and must not take its thread away.
        if (ev.name === 'SessionStart' && ev.fresh && existing?.agentSessionId && ev.agentSessionId && ev.agentSessionId !== existing.agentSessionId
          && (existing.state === 'idle' || existing.state === 'error')) { ev = { ...ev, cleared: true }; msg.event = ev; }
        const toolOfSession = existing?.tool ?? msg.agent;
        // Neither is shown yet (docs/mockups/ledge-claude-mcp-forms.html waits for the owner): the daemon's log keeps them.
        if (ev.name === 'Elicitation') log(`session ${msg.id}: MCP server ${ev.tool ?? '?'} asks in the terminal (${String(ev.toolInput?.mode ?? 'form')})`);
        if (ev.name === 'PermissionDenied') log(`session ${msg.id}: auto mode refused ${ev.tool ?? '?'}${ev.error ? `: ${ev.error.slice(0, 120)}` : ''}`);
        // Track full agy file edits from PreToolUse so tall truncated edit dialogs can show the complete scrollable diff.
        if (toolOfSession === 'agy' && !ev.helperId) {
          heldCommands.follow(msg.id, ev);
          if (ev.name === 'PreToolUse' && (ev.tool === 'edit_file' || ev.tool === 'write_file')) {
            const full = agyHookEdit(ev.tool, ev.toolInput, INPUT_MAX);
            const rawPath = typeof ev.toolInput?.Path === 'string' ? ev.toolInput.Path.trim() : undefined;
            const list = (agyEdits.get(msg.id) ?? []).filter(e => !(ev.toolUseId && e.toolUseId === ev.toolUseId));
            if (full) {
              // An edit of a file still held for that file is a stale one whose PostToolUse was lost: the new one replaces
              // it, so the stale diff can never be shown for another edit. Two edits of one file at once lose their screen
              // match, which only sends them to the terminal.
              const fresh = list.filter(e => e.path !== full.path);
              fresh.push({ ...full, tool: ev.tool, ...(ev.toolUseId ? { toolUseId: ev.toolUseId } : {}) });
              agyEdits.set(msg.id, fresh.slice(-AGY_EDITS_MAX));
            } else {
              // Drop any earlier cached edit for this same path when the new payload hit INPUT_MAX or could not be read.
              const kept = rawPath ? list.filter(e => e.path !== rawPath) : list;
              if (kept.length) agyEdits.set(msg.id, kept);
              else agyEdits.delete(msg.id);
            }
          } else if (ev.name === 'PostToolUse' || ev.name === 'PostToolUseFailure') {
            const list = agyEdits.get(msg.id);
            if (list) {
              // Without a call id, the edit of its own file by the same tool goes (its input names it), else the oldest
              // of that tool: a read of the file being edited ends nothing.
              const donePath = typeof ev.toolInput?.Path === 'string' ? ev.toolInput.Path.trim() : undefined;
              const done = (e: { path: string; tool: string }) => e.path === donePath && (!ev.tool || e.tool === ev.tool);
              const next = ev.toolUseId ? list.filter(e => e.toolUseId !== ev.toolUseId)
                : donePath && list.some(done) ? list.filter(e => !done(e))
                : (() => {
                  const idx = list.findIndex(e => !ev.tool || e.tool === ev.tool);
                  return idx < 0 ? list : [...list.slice(0, idx), ...list.slice(idx + 1)];
                })();
              if (next.length) agyEdits.set(msg.id, next);
              else agyEdits.delete(msg.id);
            }
          } else if (ev.name === 'Stop' || ev.name === 'StopFailure' || ev.name === 'SessionEnd' || ev.name === 'PaneGone' || ev.name === 'UserPromptSubmit') {
            agyEdits.delete(msg.id);
          }
        }
        // The agent's text precedes the action it announces: sync the parent's transcript before the row lands.
        const ownTurn = !ev.helperId && (ev.name === 'PreToolUse' || ev.name === 'PermissionRequest' || ev.name === 'Stop');
        const helperEnd = ev.name === 'SubagentStop' && !!ev.helperId;
        // A `!` command's card comes before the agent's turn on it: the transcript is read for it first.
        if (shells && ownTurn) { try { shells.read(msg.id); } catch (e) { log(`shell commands not read for ${msg.id}: ${(e as Error).message}`); } }
        if (history && ev.transcriptPath && (ownTurn || helperEnd)) {
          try { history.sync(msg.id, ev.transcriptPath, { helperId: helperEnd ? ev.helperId : undefined, force: ev.name === 'Stop' || helperEnd, ...(toolOfSession ? { tool: toolOfSession } : {}) }); }
          catch (e) { log(`transcript not read for ${msg.id}: ${(e as Error).message}`); }
        }
        // #196: a seat's turn that ends (or starts) may raise or drop an auto-mode refusal on the board: read it soon, not at the next poll.
        if (!ev.helperId && (ev.name === 'Stop' || ev.name === 'UserPromptSubmit') && existing?.rig) pushBoard();
        const terminal = ev.name === 'SessionEnd' || ev.name === 'PaneGone';
        // The end of the agent a model change replaced: the one resumed in its place goes on.
        if (terminal && ev.source === 'hook' && replacedLately(msg.id)) return;
        // The agent used its Playwright browser: look for it now rather than at the next search, and keep an image after.
        if ((ev.name === 'PreToolUse' || ev.name === 'PostToolUse') && ev.tool && /^mcp__.*playwright.*__browser_/i.test(ev.tool)) browserLive.poke(msg.id);
        const stored = store.get(msg.id);
        // A hook from an archived session still running (hook_only): it is alive again. An exited one stays archived,
        // and so does one whose hook says it ends.
        if (stored?.archivedAt && stored.state !== 'exited' && !terminal) store.unarchive(msg.id);
        const before = store.get(msg.id);
        if (!before && terminal) return; // never a new session from its end
        if (!before) {
          const taken = [...namesInUse(store.all()), ...heldNames(store.all())];
          // A Windows folder in one written form (the shell may say `c:/users/…`): projects match it whatever was typed.
          const cwd = msg.cwd && isWindowsPath(msg.cwd) ? normalizePath(msg.cwd) : msg.cwd ?? '';
          const base: Session = { id: msg.id, name: pickName(taken), tool: msg.agent ?? 'claude', cwd, project: (isWindowsPath(cwd) ? baseName(cwd) : basename(cwd)) || 'unknown', title: 'untracked session', tmuxSession: null, state: 'working', helpers: [], startedAt: msg.event.at, lastActivityAt: msg.event.at, source: 'hook_only',
            ...(msg.where ? { where: msg.where } : {}),
            // Its first hook is not its start unless it is SessionStart: its duration counts from when Ledge saw it.
            ...(msg.event.name === 'SessionStart' ? {} : { startedSeen: true as const }) };
          store.upsert(base);
          store.apply(msg.id, msg.event); // through apply, so the history sees the session's first event too
        } else {
          // The agent may have left its launch folder (a worktree it entered): its documents' relative links start there.
          if (msg.cwd) store.patch(msg.id, { workdir: msg.cwd });
          // Where it runs (spec 2026-12-01 rattacher §2): kept while it is read-only, and for a pane adopted where it runs.
          if (msg.where && (before.source === 'hook_only' || (before.tmuxSession && isPaneAddress(before.tmuxSession))) && !sameWhere(before.where, msg.where)) store.patch(msg.id, { where: msg.where });
          settleByHook(msg.id, ev); store.apply(msg.id, msg.event);
        }
        logDroppedRequest(msg.id, msg.event, before, store.get(msg.id));
        if (msg.rigSeat) tagRigSeat(msg.id, msg.rigSeat);
        return;
      }
      case 'session.thread':
        return reply({ type: 'session.thread', id: msg.id, items: history?.items(msg.id) ?? [] });
      case 'session.rename': {
        if (!store.get(msg.id)) return refuse(unknownSession(), msg.id);
        store.apply(msg.id, { name: 'Renamed', at: now(), source: 'daemon', text: msg.topic });
        return;
      }
      case 'session.label': {
        // A nickname is only shown: no clash to check, its name (its address) and its routines stay as they are.
        const s = store.get(msg.id);
        if (!s) return refuse(unknownSession(), msg.id);
        const label = msg.label.trim().slice(0, SESSION_LABEL_MAX);
        if ((s.label ?? '') === label) return;
        const { label: _old, ...rest } = s;
        store.upsert(label ? { ...rest, label } : rest);
        return;
      }
      case 'session.unregister':
        if (replacedLately(msg.id)) return;
        store.apply(msg.id, { name: 'SessionEnd', at: now(), source: 'hook', exitCode: msg.exitCode });
        return;
      case 'session.decide': {
        const s = store.get(msg.id); if (!s) return refuse(unknownSession(), msg.id);
        if (s.source === 'hook_only') return refuse(readOnly(), msg.id);
        // A decision is for the request the user saw: another one (or none) since is refused before any key.
        if (msg.expect && (s.pending?.kind !== msg.expect.kind || s.pending.text !== msg.expect.text
          || (msg.expect.key !== undefined && pendingKey(s.pending) !== msg.expect.key))) return refuse(new Refusal(STALE, 'stale'), msg.id);
        if (!s.pending) return refuse(new Refusal('nothing to decide', 'nothing_to_decide'), msg.id);
        if (s.pending.mcp) return refuse(new Refusal(MCP_IN_TERMINAL, 'not_offered'), msg.id);
        if (terminalOnly(s.pending, msg.decision)) return refuse(new Refusal(IN_TERMINAL, 'not_offered'), msg.id);
        // A request that came up during an aside sits behind its panel (#41): the aside closes it and lets the pane go first.
        await asides?.cancel(s.id);
        // OMP's requests are its own dialogs, answered with the option or the text they ask for (a reply), never accept/deny keys.
        if (backendOf(s) === 'omp-rpc') return refuse(new Refusal('answer this request with one of its options', 'not_offered'), msg.id);
        const pending = s.pending; const adapter = adapterFor(s.tool);
        // What the harness cannot do is refused before any key (a question never takes `always` or a note).
        if (msg.decision === 'always' && !offers(s.tool, pending.kind, 'always', pending)) return refuse(new Refusal(NOT_OFFERED, 'not_offered'), msg.id);
        if (msg.note !== undefined && (msg.decision !== 'deny' || !offers(s.tool, pending.kind, 'note', pending))) return refuse(new Refusal(NOT_OFFERED, 'not_offered'), msg.id);
        // Auto mode only as the dialog offered it (an accept, read on screen): the adapter types its row only if it is still there.
        if (msg.toAuto && (msg.decision !== 'accept' || !offersAutoMode(pending))) return refuse(new Refusal(NOT_OFFERED, 'not_offered'), msg.id);
        const { decision, note } = msg; const toAuto = msg.toAuto;
        // Only a decision the terminal took lands in the thread, through the `Decided` it carries: that settles the
        // permission it answered and no other (an older one answered in the terminal keeps its own state).
        // Who decides: the device the gateway names, else the PC (a local front).
        const told = () => { if (s.rig) { board.sentTo(s.rig.seat, decision === 'deny' ? 'refused' : 'allowed'); pushBoard(); } };
        try {
          if (await injectAndVerify(msg.id, pane => adapter.keysFor(decision, pending, pane, note, toAuto), true, decision, msg.by ?? { kind: 'pc' }, toAuto, note)) told();
        } catch (e) {
          // The refusal was taken, only its note was not typed.
          if (e instanceof NoteNotTyped) told();
          throw e;
        }
        return;
      }
      case 'session.alert.hide': {
        if (!store.get(msg.id)) return refuse(unknownSession(), msg.id);
        if (!waits.hide(msg.id, msg.alert)) refuse(new Refusal(STALE, 'stale'), msg.id);
        return;
      }
      case 'session.reply': {
        const refused = await replyTo(msg.id, msg.text, { steer: msg.steer, attachments: msg.attachments, ...(msg.by ? { by: msg.by } : {}) });
        if (refused) refuse(refused, msg.id);
        return;
      }
      case 'session.answer': {
        const s = store.get(msg.id); if (!s) return refuse('unknown session', msg.id);
        if (backendOf(s) === 'omp-rpc') {
          const refused = await omp.answerAsk(msg.id, msg.requestId, msg.answers, msg.cancel === true);
          if (refused) refuse(refused, msg.id);
          return;
        }
        if (s.source === 'hook_only') return refuse(readOnly(), msg.id);
        const pending = s.pending; const adapter = adapterFor(s.tool);
        const byMessage = isAsyncAsk(pending);
        if (!pending?.questions?.length || (!adapter.answerPlan && !byMessage)) return refuse('this session has no set of questions to answer', msg.id);
        // The answers are for the form the user saw: another request (or none) since is refused before any key.
        if (pending.requestId !== msg.requestId) return refuse(new Refusal(STALE, 'stale'), msg.id);
        await asides?.cancel(s.id);
        const { answers, cancel } = msg;
        if (byMessage) {
          // Codex's questions wait for no dialog: declined, the card goes and Codex is told nothing; answered, the answers go as
          // one message at the input box, which the next prompt's hook ends.
          if (cancel) { store.apply(msg.id, { name: 'Decided', at: now(), source: 'daemon', decision: 'deny', by: msg.by ?? { kind: 'pc' } }); return; }
          const text = answersMessage(pending.questions, answers);
          await injectAndVerify(msg.id, pane => adapter.replyPlan(text, undefined, pane || undefined), false, 'accept', msg.by ?? { kind: 'pc' });
          return;
        }
        // Typed in the terminal like a decision: what it answered lands in the thread through the `Decided` it carries.
        await injectAndVerify(msg.id, pane => adapter.answerPlan!(pending, answers, cancel === true, pane), true, cancel ? 'deny' : 'accept', msg.by ?? { kind: 'pc' });
        return;
      }
      case 'session.aside': {
        if (!asides) return refuse('this daemon cannot read an aside here', msg.id);
        asides.ask(msg.id, msg.rid, msg.question);
        return;
      }
      case 'session.interrupt': {
        const s = store.get(msg.id);
        if (s?.source === 'hook_only') return refuse(readOnly(), msg.id);
        if (s && backendOf(s) === 'omp-rpc') {
          if (!msg.restoreQueue) return void await omp.interrupt(s.id).catch(e => refuse((e as Error).message, msg.id));
          // The queue comes back as a draft for the one who asked; never re-sent by the daemon.
          return void await omp.interruptAndRestore(s.id).then(({ entries, imagesDropped }) => reply({ type: 'session.queue.restored', id: s.id, texts: entries.map(e => e.text), entries, ...(imagesDropped ? { imagesDropped } : {}) }), e => refuse((e as Error).message, msg.id));
        }
        if (!s?.tmuxSession) return;
        if (isOmpSeat(s)) return refuse(ompSeatReadOnly(s), msg.id);
        // An aside under way first closes its panel and lets the pane go (#41): Esc on the panel would only close it.
        await asides?.cancel(s.id);
        await tmux.sendKeys(s.tmuxSession, adapterFor(s.tool).interruptKeys());
        return;
      }
      case 'session.kill': {
        const s = store.get(msg.id); if (!s) return;
        if (s.source === 'hook_only') return refuse(readOnly(), msg.id);
        if (s.source === 'rig') return refuse(rigOwned(s), msg.id);
        if (backendOf(s) === 'omp-rpc') return endSession(s);
        if (s.tmuxSession) await killAgent(s);
        store.apply(msg.id, { name: 'PaneGone', at: now(), source: 'daemon' });
        return;
      }
      case 'session.dismiss': {
        const s = store.get(msg.id); if (!s) return refuse(unknownSession(), msg.id);
        if (s.state !== 'exited' && s.source === 'launcher') return refuse(new Refusal('the session is still running, kill it first', 'busy'), msg.id);
        // Removal broadcasts session.removed, drops the remembered preview and is saved to the journal.
        // A dismissed hook_only session that is in fact still alive comes back on its next hook (the
        // hook-before-register path in session.event recreates it): acceptable, it is still running.
        store.remove(msg.id);
        return;
      }
      case 'session.archive': {
        const s = store.get(msg.id); if (!s) return refuse(unknownSession(), msg.id);
        await endSession(s);
        store.archive(msg.id, now());
        return;
      }
      case 'session.restore': {
        if (!store.get(msg.id)) return refuse(unknownSession(), msg.id);
        store.unarchive(msg.id, now());
        return;
      }
      case 'session.resume': {
        const s = store.get(msg.id); if (!s) return refuse(unknownSession(), msg.id);
        if (s.state !== 'exited') return refuse(new Refusal('the session is still running', 'busy'), msg.id);
        // A seat comes back with its rig (`rig up --existing`), never as a Ledge session.
        if (s.source === 'rig') return refuse(rigOwned(s), msg.id);
        const key = resumeKey(s); if (!key) return refuse({ message: 'no conversation to resume', code: 'no_conversation' }, msg.id);
        const refused = await respawn(s, key, s.model, s.effort);
        if (refused) refuse(refused, msg.id);
        return;
      }
      case 'session.model': {
        if (!store.get(msg.id)) return refuse('unknown session', msg.id);
        // Answered as soon as decided: a failure once applied reaches every front as an `error` with the same id.
        const r = await changeModel(msg.id, msg.model, msg.effort);
        if ('refused' in r) return refuse({ message: r.message, code: r.refused }, msg.id);
        return reply({ type: 'session.model.accepted', id: msg.id, when: r.when });
      }
      case 'session.mode': {
        const s = store.get(msg.id); if (!s) return refuse(unknownSession(), msg.id);
        const r = await switchMode(s, msg.mode, msg.by ?? { kind: 'pc' });
        if ('refused' in r) return refuse({ message: r.message, code: r.refused }, msg.id);
        return reply({ type: 'session.mode.changed', id: msg.id, mode: r.mode });
      }
      case 'session.adopt': {
        if (!store.get(msg.id)) return refuse(unknownSession(), msg.id);
        // Accepted: its steps are on the session and its end reaches every front (`session.adopted`, or an `error` with this request).
        const r = msg.cancel ? adopter.cancel(msg.id) : await adopter.adopt(msg.id);
        if ('refused' in r) return refuse({ message: r.message, code: r.refused }, msg.id);
        return;
      }
      case 'session.delete': {
        const s = store.get(msg.id); if (!s) return refuse(unknownSession(), msg.id);
        // A running hook_only session is not stopped by Ledge: like a dismissed one, its next hook brings it back.
        if (s.source === 'launcher' || s.state === 'exited') markDeleted(msg.id);
        await endSession(s);
        store.remove(msg.id);
        // A deleted session's own place in a project (#127) goes with it.
        const unplaced = withoutSessionPlace(projects, 'local', msg.id);
        if (unplaced !== projects) {
          try { writeProjects(unplaced, projectsFile); projects = unplaced; broadcast(projectsMsg()); }
          catch (e) { log(`projects not written after deleting ${msg.id}: ${(e as Error).message}`); }
        }
        return;
      }
      // An agent's message to another session: acked at once, typed when the target is free.
      // To a project or a list (`@projet:x`, `Pim,Nova`): one message per recipient, one card, an ack that names who got it.
      case 'session.message': {
        // A program outside Ledge (`--from`): its id must be its name's, and its name nobody else's.
        const forged = checkExternal(msg) ?? (msg.external !== undefined ? externalRefusal(store, msg.external) : undefined);
        if (forged) return reply({ type: 'message.ack', rid: msg.rid, outcome: 'refused', reason: forged });
        const route = async (): Promise<MessageAck> => {
          const to = parseBroadcastAddress(msg.to);
          if (to) return broadcastFromSession({ store, projects, mailbox, sent: mailSent, now }, msg, to);
          // `<machine>:<nom>` (cross-machine sessions): another machine's session goes through its link, Claude's own SendMessage
          // included; `local:` and this machine's own name come back here without it.
          const addressed = hub?.address(msg.to);
          if (addressed?.kind === 'refused') return addressed.ack(msg.rid);
          if (addressed?.kind === 'remote') return addressed.send(msg);
          if (addressed?.kind === 'local') return routeLocal({ ...msg, to: addressed.to });
          return routeLocal(msg);
        };
        const routeLocal = async (msg: Extract<ClientMessage, { type: 'session.message' }>): Promise<MessageAck> => {
          // An OpenRig seat: the mailbox types into one whose pane Ledge adopted, OpenRig carries it to the others. Claude's own
          // SendMessage (`intercept`) keeps its path.
          const seat = msg.intercept ? undefined : await seatFor(msg.to);
          if (seat?.typed) return mailbox.submit(msg, { target: seat.typed });
          if (seat) return forwardMessage(msg, seat.seat);
          const ack = mailbox.submit(msg);
          return hub ? hub.hint(msg.to, ack) : ack;
        };
        // A program's retry key is checked here, once, before any routing: whichever path the first send took.
        if (msg.external === undefined || !isRetryKey(msg.from, msg.rid)) return reply(await route());
        return reply(await retryKeys.once(msg.rid, requestPrint(['message', msg.to, msg.text, msg.summary ?? null]), route,
          { refused: a => a.outcome === 'refused', reused: () => ({ type: 'message.ack', rid: msg.rid, outcome: 'refused', ...keyReused(msg.from, msg.rid) }),
            notSaved: why => ({ type: 'message.ack', rid: msg.rid, outcome: 'refused', ...notSaved(why) }) }));
      }
      // The user's own: a notice to each recipient.
      case 'session.broadcast': return reply(broadcastFromUser({ store, projects, mailbox, seen: userBroadcasts }, msg));
      case 'message.read': {
        const forged = checkExternal(msg);
        if (forged) return reply({ type: 'message.body', id: msg.id, reason: forged });
        return reply(mailbox.read(msg));
      }
      case 'session.handover': {
        const reason = handovers.start(msg.id);
        return reply({ type: 'session.handover.result', rid: msg.rid, ok: reason === null, ...(reason ? { reason } : {}) });
      }
      case 'handover.brief': {
        const reason = handovers.brief(msg.by, msg.text);
        return reply({ type: 'handover.result', rid: msg.rid, ...(reason ? { reason } : {}) });
      }
      case 'handover.show': {
        const r = handovers.show(msg.by);
        return reply({ type: 'handover.result', rid: msg.rid, ...('text' in r ? { text: r.text } : { reason: r.reason }) });
      }
      case 'report.preview': {
        const items = await reportItems(msg);
        const [excerpt, login] = await Promise.all([
          msg.log && msg.kind === 'bug' ? logExcerpt(opts.report?.logFile ?? paths().log, opts.home ?? homedir()) : Promise.resolve(undefined),
          reportLogin().catch(() => undefined)
        ]);
        return reply({ type: 'report.preview.reply', requestId: msg.requestId, items, ...(excerpt ? { log: excerpt, logId: keepExcerpt(excerpt) } : {}), ...(login ? { login } : {}) });
      }
      case 'report.create': {
        const answer = (x: Omit<Extract<ServerMessage, { type: 'report.created' }>, 'type' | 'requestId'>) => reply({ type: 'report.created', requestId: msg.requestId, ...x });
        // The excerpt goes as the preview showed it, or nothing is created (review of fda04b1b): never lines the user did not see.
        // No logId: the preview showed no excerpt, none goes. An unknown or expired one: nothing is created, the front previews again.
        const withLog = msg.log === true && msg.kind === 'bug' && msg.logId !== undefined;
        const excerpt = withLog ? shownExcerpt(msg.logId) : undefined;
        if (withLog && excerpt === undefined) return answer({ ok: false, code: 'log_stale' });
        const t = msg.task !== undefined ? tasks.all().find(x => x.id === msg.task) : undefined;
        // One creation per agent's report: a second click while gh works is stale too (review of 2449e9fa).
        if (msg.task !== undefined && (!t?.report || taskClosed(t) || reportsCreating.has(t.id))) return answer({ ok: false, code: 'stale' });
        if (t) reportsCreating.add(t.id);
        try {
          const omit = new Set(msg.omit ?? []);
          const items = (await reportItems(msg)).filter(i => !omit.has(i.key));
          const body = issueBody(msg.fields, items, excerpt || undefined, t?.report?.session);
          const out = await createIssue({ run: reportRun, ready: reportReady }, msg.kind, msg.title, body);
          // The agent's report is answered either way: created, or handed to the user to validate on GitHub.
          if (t) {
            const result = out.ok ? `issue #${out.number} créée sur ${REPORT_REPO} : ${out.url}` : `page GitHub préremplie ouverte, l'utilisateur valide l'issue là-bas : ${out.url}`;
            tasks.run({ type: 'task.cmd', rid: randomUUID(), by: LEDGE_GIVER, op: 'done', task: t.id, text: result });
          }
          if (out.ok) log(`report: issue #${out.number} created on ${REPORT_REPO}`);
          return answer(out.ok ? { ok: true, number: out.number, url: out.url } : { ok: false, code: out.code, url: out.url, ...(out.message ? { message: out.message } : {}) });
        } finally { if (t) reportsCreating.delete(t.id); }
      }
      case 'report.ignore': {
        const t = tasks.all().find(x => x.id === msg.task);
        // Its issue being created now: too late to ignore it.
        if (!t?.report || taskClosed(t) || reportsCreating.has(t.id)) return reply({ type: 'report.ignored', requestId: msg.requestId, ok: false, code: 'stale' });
        tasks.run({ type: 'task.cmd', rid: randomUUID(), by: LEDGE_GIVER, op: 'refuse', task: t.id, text: 'ignoré par l\'utilisateur : aucune issue créée' });
        return reply({ type: 'report.ignored', requestId: msg.requestId, ok: true });
      }
      case 'report.agent': {
        const answer = (x: Omit<Extract<ServerMessage, { type: 'report.agent.result' }>, 'type' | 'rid'>) => reply({ type: 'report.agent.result', rid: msg.rid, ...x });
        // Who reports: a session Ledge launched, by its key (#152); or an OpenRig seat Ledge follows, by its name (a report only asks the user).
        let asker: Session | undefined;
        if (msg.by !== undefined) {
          const wrong = notItsKey(msg.by, msg.key);
          if (wrong) return answer({ reason: wrong });
          asker = store.get(msg.by);
        } else if (msg.seat !== undefined) {
          asker = store.all().filter(s => s.rig?.seat === msg.seat && s.state !== 'exited').sort((a, b) => b.lastActivityAt.localeCompare(a.lastActivityAt))[0];
          if (!asker) return answer({ reason: `aucun siège ${msg.seat} suivi par Ledge` });
        }
        if (!asker) return answer({ reason: 'ledge report marche dans une session lancée par Ledge ou un siège OpenRig suivi par Ledge' });
        if (msg.op === 'status') {
          const t = msg.task !== undefined ? tasks.all().find(x => x.id === msg.task) : undefined;
          if (!t?.report || t.giver !== asker.id) return answer({ reason: `aucun signalement ${msg.task ?? ''} de ta part`.trim() });
          return answer({ task: { id: t.id, state: t.state, ...(t.result ? { result: t.result } : {}) } });
        }
        if (!msg.report) return answer({ reason: 'il faut le type, un titre et un détail' });
        if (tasks.all().filter(t => t.giver === asker!.id && t.report && !taskClosed(t)).length >= REPORTS_OPEN_MAX) return answer({ reason: `tu as déjà ${REPORTS_OPEN_MAX} signalements en attente de l'utilisateur` });
        const project = projectOf(asker, projects);
        const projectName = project ? projects.projects.find(p => p.id === project)?.name : undefined;
        const r = tasks.run({ type: 'task.cmd', rid: msg.rid, by: asker.id, op: 'give', to: LEDGE_GIVER,
          report: { ...msg.report, session: asker.name, ...(projectName ? { project: projectName } : {}) } });
        return r.task ? answer({ task: { id: r.task.id, state: r.task.state } }) : answer({ reason: r.reason ?? 'refusé' });
      }
      case 'task.cmd': {
        // A chat card's task (`qid`) is from an older front: the chat left Ledge (#40).
        if (msg.qid !== undefined) return reply({ type: 'task.result', rid: msg.rid, reason: NO_CHAT });
        // A client naming itself `ledge` only reads (#142): a decision is answered through task.answer (the user's, confirmed),
        // straight to the tasks, never through here.
        if (msg.by === LEDGE_GIVER && !LEDGE_READS.has(msg.op)) return reply({ type: 'task.result', rid: msg.rid, reason: 'seul ledge decide agit sur une tâche au nom de Ledge' });
        // A program outside Ledge (`--from`): its id must be its name's and its name nobody else's; the token is its only proof, no key.
        const forged = checkExternal(msg) ?? (msg.external !== undefined ? externalRefusal(store, msg.external) : undefined);
        if (forged) return reply({ type: 'task.result', rid: msg.rid, reason: forged });
        // A session acts on a task in its own name only, as `action.run` (#152): its key says who it is. Reading needs none.
        if (msg.by !== LEDGE_GIVER && msg.external === undefined && !LEDGE_READS.has(msg.op)) {
          const wrong = notItsKey(msg.by, msg.key);
          if (wrong) return reply({ type: 'task.result', rid: msg.rid, reason: wrong });
        }
        // An agent's report goes through report.agent only: its cap and its origin are the daemon's (review of 2449e9fa).
        if (msg.report) return reply({ type: 'task.result', rid: msg.rid, reason: 'un signalement se fait avec ledge report' });
        // A proposal about the user's notes (brain spec §3.6) is checked against the notes now, before the user is asked.
        if (msg.brain) {
          const pending = tasks.all().filter(t => t.giver === msg.by && t.brain && !taskClosed(t)).length;
          const why = msg.op === 'give' ? await checkProposal(msg.brain, pending, notesDir()) : 'une proposition de note se donne (give)';
          if (why) return reply({ type: 'task.result', rid: msg.rid, reason: why });
        }
        const route = async (): Promise<TaskResultMsg> => {
          if (msg.op === 'give' && msg.to && msg.to.trim().toLowerCase() !== LEDGE_GIVER) {
            // A session of another machine (`VM:Otto`, §5.6): the giver's copy here, the task there.
            const remote = hub?.address(msg.to);
            if (remote?.kind === 'remote') return remote.give(msg);
            if (remote?.kind === 'refused') { const a = remote.ack(msg.rid); return { type: 'task.result', rid: msg.rid, reason: a.reason ?? 'refusée', ...(a.code ? { code: a.code } : {}) }; }
            // A task to an OpenRig seat becomes a queue row, never a Ledge task: its closure is OpenRig's.
            const seat = await seatFor(remote?.kind === 'local' ? remote.to : msg.to);
            if (seat) return forwardTask(msg, seat.seat);
            if (remote?.kind === 'local') return tasks.run({ ...msg, to: remote.to }) as TaskResultMsg;
          }
          const r = tasks.run(msg) as TaskResultMsg;
          // A copy of a task on a machine linked now: its state is the owner's own, fresh (`ledge task list`, §5.6).
          const fresh = (t: Task): Task => t.ownerMachine && !taskClosed(t) && hub?.linked(t.ownerMachine.link) ? { ...t, seenAt: now() } : t;
          return { ...r, ...(r.task ? { task: fresh(r.task) } : {}), ...(r.tasks ? { tasks: r.tasks.map(fresh) } : {}) };
        };
        // A program's give under its retry key is checked here, once, before any routing (a Ledge task or an OpenRig row).
        if (msg.op !== 'give' || msg.external === undefined || !isRetryKey(msg.by, msg.rid)) return reply(await route());
        return reply(await retryKeys.once(msg.rid, requestPrint(['task', msg.to ?? null, msg.title ?? null, msg.text ?? null]), route,
          { refused: a => a.reason !== undefined, reused: () => ({ type: 'task.result', rid: msg.rid, ...keyReused(msg.by, msg.rid) }),
            notSaved: why => ({ type: 'task.result', rid: msg.rid, ...notSaved(why) }) }));
      }
      // The brain's screens (lot 4): a proposal's buttons, Réglages › Notes and its two writes.
      // Routines: anyone local reads them; a session acts in its own name only, its key checked as for a task.
      case 'routine.list': return reply({ type: 'routine.listed', rid: msg.rid, routines: routineList.all(), ...(msg.by ? { owned: routineList.ownedBy(msg.by) } : {}) });
      case 'routine.preview': return reply(routineList.preview(msg.rid, msg.schedule));
      case 'routine.cmd': {
        if (msg.by === undefined) return reply(await routineList.run(msg, { kind: 'user' }));
        const wrong = notItsKey(msg.by, msg.key);
        const session = store.get(msg.by);
        if (wrong || !session) return reply({ type: 'routine.result', rid: msg.rid, code: 'forbidden', reason: wrong ?? `session inconnue : ${msg.by}` });
        return reply(await routineList.run(msg, { kind: 'session', session }));
      }
      case 'brain.answer': {
        return reply({ type: 'brain.result', rid: msg.rid, ...answerProposal(msg.task, msg.choice, msg.rid) });
      }
      case 'brain.add': return reply({ type: 'brain.result', rid: msg.rid, ...addFromUser(msg.note, msg.fact, now(), notesDir(), msg.source) });
      case 'brain.list': return reply({ type: 'brain.result', rid: msg.rid, dir: notesDir(), notes: await noteInfos(notesDir()) });
      case 'brain.note': {
        const reason = msg.op === 'checked' ? markChecked(msg.note, now().slice(0, 10), notesDir()) : clearFlag(msg.note, notesDir());
        return reply({ type: 'brain.result', rid: msg.rid, ...(reason ? { reason } : {}), dir: notesDir(), notes: await noteInfos(notesDir()) });
      }
      case 'packs.list': { const dir = paths().packs; await mkdir(dir, { recursive: true }).catch(() => {}); return reply({ type: 'packs.listed', rid: msg.rid, dir, packs: await listPacks(dir) }); }
      case 'packs.image': {
        if (msg.upload === undefined) return reply({ type: 'packs.image.result', rid: msg.rid, ...await packImage(paths().packs, msg.pack, msg.file) });
        return reply({ type: 'packs.image.result', rid: msg.rid, ...(await packUploads.image(reply, msg.upload, msg.pack, msg.file) ?? { reason: 'missing_image' as const }) });
      }
      case 'packs.upload': return reply(await packUploads.part(reply, msg));
      case 'packs.inspect': return reply(await packUploads.inspect(reply, msg));
      case 'packs.install': return reply(await packUploads.install(reply, msg));
      case 'packs.export': {
        try {
          const zip = await zipPack(paths().packs, msg.pack);
          const dir = await downloads();
          const file = await writeExport(dir, msg.pack, zip);
          return reply({ type: 'packs.exported', rid: msg.rid, file, path: join(dir, file) });
        } catch (e) {
          const p = packFailure(e);
          if (p.reason === 'unreadable') log(`packs.export failed: ${(e as Error).message}`);
          return reply({ type: 'packs.exported', rid: msg.rid, reason: p.reason, ...(p.where ? { where: p.where } : {}) });
        }
      }
      case 'packs.share': {
        try {
          const shared = await sharePack(paths().packs, msg.pack);
          if (!('zip' in shared)) return reply({ type: 'packs.shared', rid: msg.rid, pack: msg.pack, ...shared });
          const base = { type: 'packs.shared' as const, rid: msg.rid, pack: msg.pack, images: shared.images, bytes: shared.zip.length };
          if (msg.check) return reply(base);
          const dir = await downloads();
          const file = await writeExport(dir, msg.pack, shared.zip);
          return reply({ ...base, file, path: join(dir, file) });
        } catch (e) {
          const p = packFailure(e);
          if (p.reason === 'unreadable') log(`packs.share failed: ${(e as Error).message}`);
          return reply({ type: 'packs.shared', rid: msg.rid, pack: msg.pack, problems: [p] });
        }
      }
      case 'packs.gallery': return reply(await gallery.index(msg.rid));
      case 'packs.preview': return reply({ type: 'packs.image.result', rid: msg.rid, ...await gallery.preview(msg.pack, msg.theme) });
      case 'packs.download': return reply(await gallery.download(msg.rid, msg.pack));
      case 'packs.remove': {
        try { await removePack(paths().packs, msg.pack); return reply({ type: 'packs.removed', rid: msg.rid, pack: msg.pack }); } catch (e) {
          const p = packFailure(e);
          if (p.reason === 'unreadable') log(`packs.remove failed: ${(e as Error).message}`);
          return reply({ type: 'packs.removed', rid: msg.rid, pack: msg.pack, reason: p.reason });
        }
      }
      // The chat's cards and its point left Ledge (#40): an older front's message is refused by name, nothing else happens.
      case 'session.relay': case 'session.relay.cancel': case 'session.close': case 'chat.act': case 'chat.reset': case 'chat.ignore':
      case 'point.act': case 'point.later': case 'operator.read':
        return refuse(NO_CHAT);
      case 'action.run': return runAction(msg, reply);
      // Broadcast: every overlay shows the same progress, and the one that asked may be the one that reconnects.
      // A busy refusal goes to the asker only: it must not fail the flow the other overlays follow.
      case 'daemon.stop':
        // Windows only: Desktop stops its daemon this way. Elsewhere the daemon is a service (systemd) a front must not
        // end, and would not come back.
        if (!stoppable) return reply({ type: 'error', message: 'daemon.stop is for Ledge Desktop on Windows' });
        log('daemon.stop asked by a client');
        opts.onStop!();
        return;
      case 'update.daemon':
        if (!opts.updater) return reply({ type: 'update.failed', version: msg.version, reason: 'no-systemd' });
        return opts.updater.update(msg.version, broadcast, reply);
      // A question to Ledge's chat ends at once (its turn's `chat.error`): an older front stops waiting for it.
      case 'chat.ask': case 'chat.route': return reply({ type: 'chat.error', qid: msg.qid, message: NO_CHAT });
      case 'attachment.put':
        try { return reply({ type: 'attachment.stored', requestId: msg.requestId, ref: await storeUpload(msg.image) }); }
        catch (e) { if (e instanceof AttachmentError) return reply({ type: 'attachment.error', requestId: msg.requestId, reason: e.reason }); throw e; }
      case 'attachment.capture':
        try { // reduced (in the reducer's worker) before answering: the hook waits for the ref, so there is nothing to defer
          const { image, preview } = await reducer.reduce(Buffer.from(msg.image.data, 'base64'));
          return reply({ type: 'attachment.stored', requestId: msg.requestId, ref: await attachments.put(image, preview, ATTACHMENT_MAX) });
        } catch (e) { if (e instanceof AttachmentError) return reply({ type: 'attachment.error', requestId: msg.requestId, reason: e.reason }); throw e; }
      case 'attachment.get': {
        const found = await attachments.read(msg.attachment, msg.preview === true);
        if (!found) return reply({ type: 'attachment.error', requestId: msg.requestId, reason: 'not_found' });
        return reply({ type: 'attachment.data', requestId: msg.requestId, attachment: msg.attachment, mime: found.mime, data: found.data.toString('base64') });
      }
      case 'chat.cancel': return;
      case 'session.focus':
        return; // handled by the overlay plan via wt.exe; the daemon only acknowledges
      // A refusal of the service (an unknown pairing, a sign-in while disabled) reaches the sender as an `error`.
      case 'terminal.release':
        // Nothing to take back is no error: the phone may have let go already.
        gateway?.terminalRelease(msg.id);
        return;
      case 'mobile.set': case 'mobile.terminal': case 'mobile.signin': case 'mobile.signin.cancel': case 'mobile.signout': case 'mobile.retry':
      case 'mobile.pairing.approve': case 'mobile.pairing.deny': case 'mobile.device.revoke':
        if (!mobile) return refuse(new Refusal('mobile access is not available', 'unavailable'));
        return mobile.handle(msg);
    }
  }

  /**
   * `handle`, its failure answered through `reply` too: a refusal with its code, any other error without one. The `id`
   * is only a session's (a mobile.* id names a pairing or a device). Never rejects.
   */
  function dispatch(msg: ClientMessage, reply: Reply): Promise<void> {
    return handle(msg, reply).catch(e => {
      if (msg.type === 'document.read') return reply({ type: 'document.error', requestId: msg.requestId, path: msg.path, code: 'read_failed' });
      log(`${msg.type} failed: ${(e as Error).message}`);
      // The request's own id goes back with the error: a front waiting on that id (a card's detail) would otherwise wait for ever.
      const requestId = 'requestId' in msg && typeof msg.requestId === 'string' ? msg.requestId : undefined;
      reply({ type: 'error', ...(msg.type.startsWith('session.') && 'id' in msg ? { id: msg.id } : {}), message: (e as Error).message, request: msg.type, ...(requestId !== undefined ? { requestId } : {}), ...(e instanceof Refusal ? { code: e.code } : {}) });
    });
  }

  if (mobile) gateway = createPhoneGateway({
    mobile,
    // « À toi » on the phone (lot 3): this PC's OpenRig, as the desktop has it; a phone's answer goes through the same checks.
    openrig: { list: () => human.list(), answer: (qitemId, answer) => human.answer(qitemId, answer), follow: followAsks },
    // Rigs and the kernel on the phone (refonte mobile B4): the Desktop's reads and actions through `dispatch`, and these two reads it does not make.
    ...(openrig.closed && openrig.routing ? { rigs: { closed: openrig.closed.bind(openrig), routing: openrig.routing.bind(openrig) } } : {}),
    sessions: () => store.all(),
    session: id => store.get(id),
    thread: id => history?.items(id),
    preview: id => previews.get(id),
    dispatch: (msg, reply) => dispatch(msg, reply),
    attachments,
    version: opts.daemon?.version ?? 'unknown',
    boot: randomUUID(),
    log,
    now,
    rp: () => rpOf(mobile.state().relayUrl),
    challenges: createChallengeStore(),
    credential: id => mobile.credential(id),
    setCredential: (id, c) => mobile.setCredential(id, c),
    // A copy of a task given to another machine stays off the phone until lot 3 draws it (#81, the lead's interim).
    tasks: () => tasks.all().filter(t => !t.ownerMachine), routines: () => routineList.all(), contextNear: () => contextPrefs.near, ...(usage ? { usage: () => { const st = usage.state(); return { harnesses: st.harnesses, prefs: st.prefs }; } } : {}),
    // The Atelier on the phone: the user's projects, the sessions placed in them as on the desktop; a `projects.set` follows by `forward`.
    projects: () => projects,
    // A project's folders from the phone: this machine's, browsed from its home, its recent folders first; the others by their label.
    folders: { home: opts.home ?? homedir(), recents: () => store.recents().map(r => r.cwd), machineLabel: id => machines.find(m => m.id === id)?.label,
      inspect: paths => inspectRepos(paths, { home: opts.home }) },
    // « Nouvelle session » on the phone (M2 §9): the PC's own launch, its folders checked first so a refusal says why.
    launch: phoneLaunch(launch, opts.home, tool => models.list(tool)),
    ...(forge ? { forge: { state: () => forge.state() } } : {}),
    // The phone's model switch (#58): `session.model` answers with a code, and `models.list` asks this machine's agents.
    models: true,
    // A session's « Fermer » on the phone: the cards' close, so a close under way (a card's, another phone's) is shared.
    closeSession: closeForCard,
    // The agent's terminal on the phone: read-only control clients on Ledge's tmux, typing behind the PC's setting and the shared lock.
    ...(opts.tmux.controlArgs ? {
      terminal: {
        controlArgs: (n: string) => opts.tmux.controlArgs?.(n) ?? null, agentPane,
        ...(opts.tmux.spawnControl ? { spawn: opts.tmux.spawnControl } : {}),
        inputAllowed: () => mobile.state().terminalInput === true,
        typing,
        onHolder: (id: string, deviceId: string | null) => {
          if (deviceId) terminalHolders.set(id, deviceId); else terminalHolders.delete(id);
          broadcast(holdersMsg());
        }
      }
    } : {}),
    // The phone's « Mettre à jour le PC » and « Redémarrer le daemon »: the updater Desktop's `update.daemon` uses, progress broadcast.
    ...(opts.updater && opts.daemon ? {
      pc: {
        canUpdate: opts.daemon.install === 'npm' && opts.daemon.systemd, canRestart: opts.daemon.systemd,
        update: (version: string, reply: (m: ServerMessage) => void) => { void opts.updater!.update(version, broadcast, reply); },
        restart: (reply: (m: ServerMessage) => void) => { void opts.updater!.restart(broadcast, reply); }
      }
    } : {})
  });
  /** A hidden phone is told, through the relay, of what deserves it. */
  let unsubscribePush: (() => void) | undefined;
  if (mobile) {
    const notifier = createNotifier({ mobile, presence: id => gateway?.visible(id) ?? false, log });
    notifyDecision = task => {
      const badge = store.all().filter(s => s.pending).length + tasks.all().filter(openDecision).length;
      void notifier.notify(decisionPayload(task, badge), undefined).catch(e => log(`push failed (${e instanceof Error ? e.name : 'error'})`));
    };
    boardHeard = () => { const st = mobile.state(); return st.enabled && st.devices.some(d => mobile.pushOf(d.id)); };
    notifyBoard = e => {
      const badge = store.all().filter(s => s.pending).length + tasks.all().filter(openDecision).length;
      void notifier.notify(boardPushPayload(e, badge), undefined).catch(err => log(`push failed (${err instanceof Error ? err.name : 'error'})`));
    };
    notifyAsks = asks => {
      const badge = store.all().filter(s => s.pending).length + tasks.all().filter(openDecision).length;
      for (const a of asks) void notifier.notify(rigAskPayload(a, badge), undefined).catch(e => log(`push failed (${e instanceof Error ? e.name : 'error'})`));
    };
    /** Who answered each session's request, from its `Decided` (heard before the change it makes). */
    const answeredBy = new Map<string, DecidedBy | null>();
    const unsubscribeDecided = store.onEvent((id, ev) => { if (ev.name === 'Decided') answeredBy.set(id, ev.by ?? null); });
    const unsubscribeApply = store.onApply((before, after) => {
      const failed = (e: unknown) => log(`push failed (${e instanceof Error ? e.name : 'error'})`);
      // A request answered anywhere: its notification is replaced on the devices that got it.
      const r = resolvedFor(before, after, store.all(), answeredBy.get(after.id));
      if (before?.pending && !after.pending) answeredBy.delete(after.id);
      if (r) void notifier.notify(r, after.id).catch(failed);
      const p = pushFor(before, after, store.all());
      if (p) void notifier.notify(p, after.id).catch(failed);
    });
    unsubscribePush = () => { unsubscribeDecided(); unsubscribeApply(); };
  }

  // OpenRig's update (#164): each change to the local fronts, never to a phone. What a dead Ledge left is finished without waiting for it.
  // OpenRig's own state is told again, phones included, when a run ends and when OpenRig is free again (its rigs are then back).
  let updatePhase: string | undefined, updateBusy = true;
  updates?.onChange(view => {
    infra.forget();
    for (const c of localClients) send(c, { type: 'openrig.updateChanged', view });
    const phase = view.run?.phase, busy = updates.running(), atWork = phase === 'running' || phase === 'returning';
    const over = (updatePhase !== undefined && phase !== updatePhase && !atWork) || (updateBusy && !busy);
    updatePhase = phase; updateBusy = busy;
    if (over) void openrig.state(true).then(state => broadcast({ type: 'openrig.state', state })).catch(e => log(`openrig: state not read: ${(e as Error).message}`));
  });
  void updates?.recover().catch(e => log(`openrig: update not recovered: ${(e as Error).message}`));

  if (opts.followRigs) {
    // OpenRig's asks are followed from the start where it is installed: the island's notices and the urgent asks' push need them
    // (#40, D11). The first list read is their baseline.
    void openrig.state().then(st => { if (st.installed) { followAsks(); startBoard(); } }).catch(e => log(`openrig: asks not followed: ${(e as Error).message}`));
    // The retired operator's journal and the removed chat's data are set aside, never deleted (the owner's condition, #40 D11).
    const startedAt = new Date();
    setAsideOperatorJournal(paths().dir, startedAt, log);
    setAsideChatData(paths().dir, startedAt, log);
  }

  wss.on('connection', (ws, req) => {
    ws.on('error', e => log(`socket error: ${e.message}`));
    const path = requestPath(req.url);
    // Another machine's daemon, through `ledge bridge --peer`: peer frames only, never a snapshot or a broadcast.
    if (path === '/peer') {
      if (!hub || peerClients.size >= 20) { ws.close(1013, hub ? 'Too many peer links' : 'No peer link here'); return; }
      peerClients.add(ws); ws.once('close', () => peerClients.delete(ws));
      hub.accept(ws);
      return;
    }
    if (path.startsWith('/ssh/')) {
      if (remoteClients.size >= 20) { ws.close(1013, 'Too many remote connections'); return; }
      remoteClients.add(ws); ws.once('close', () => remoteClients.delete(ws));
      const parsed = SshAliasSchema.safeParse(path.slice(5));
      if (!parsed.success) { ws.close(1008, 'Invalid SSH alias'); remoteClients.delete(ws); return; }
      const alias = parsed.data;
      // The front speaks as soon as its socket opens (`client.hello`): what it sends while the agents' environment is read is kept
      // and handed to the link, which holds it until the remote is ready.
      const early: [WebSocket.RawData, boolean][] = [], keep = (d: WebSocket.RawData, binary: boolean) => { if (early.length < 32) early.push([d, binary]); };
      ws.on('message', keep);
      void agentEnv().then(env => {
        ws.off('message', keep);
        if (ws.readyState !== WebSocket.OPEN) return;
        (opts.ssh ?? serveSsh)(ws, alias, { env });
        for (const [d, binary] of early) ws.emit('message', d, binary);
      })
        .catch(e => { send(ws, { type: 'error', message: (e as Error).message }); ws.close(1011); });
      return;
    }
    localClients.add(ws); ws.once('close', () => localClients.delete(ws));
    const reply: Reply = m => send(ws, m);
    shellReplies.add(reply);
    ws.once('close', () => { shellReplies.delete(reply); void packUploads.drop(reply); browserLive.unwatchAll(reply); panes?.release(reply); leaveMissions(reply); leaveBoard(reply); });
    sendSnapshot(reply);
    ws.on('message', data => {
      let msg: ClientMessage;
      let raw: unknown;
      try { raw = JSON.parse(String(data)); msg = parseClientMessage(raw); }
      catch (e) {
        const kind = (raw as { type?: unknown } | undefined)?.type;
        // A browser message refused: its type only, since zod's text can quote a value, and what the user typed in the
        // agent's page goes in no log.
        log(typeof kind === 'string' && kind.startsWith('browser.') ? `invalid message: ${kind.slice(0, 64)}` : `invalid message: ${(e as Error).message}`);
        // The type and the id it carried, when it has them: a newer front's value this daemon does not know is refused by
        // name, for that very session, at once (not left to the front's own timeout).
        // Only a session's id: a mobile.* id names a pairing or a device, never a session a front would fail.
        // A routine's command or preview is refused as the routine refuses, its field named: never a generic error, which a
        // front reads as a daemon too old for routines (issue #22).
        const routine = routineSchemaRefusal(raw, e);
        if (routine) return reply(routine);
        const { type, id } = (raw ?? {}) as { type?: unknown; id?: unknown };
        const named = typeof type === 'string' && type.length <= 64 ? type : undefined;
        return reply({ type: 'error', message: 'invalid message', ...((named?.startsWith('session.') || named?.startsWith('term.')) && typeof id === 'string' && id.length <= 200 ? { id } : {}), ...(named ? { request: named } : {}), code: 'invalid' });
      }
      if (msg.type === 'client.hello') { knows.set(ws, new Set(msg.thread)); return; }
      void dispatch(msg, reply);
    });
  });

  return {
    port,
    broadcast,
    preview,
    openrigUpdating: () => updates?.running() ?? false,
    omp,
    sweepAttachments,
    closeSession: id => { const s = store.get(id); return s ? closeSession(s) : Promise.reject(unknownSession()); },
    labelExited,
    boardSeen: id => boardSeen.get(id),
    hookEdits: (id: string) => (agyEdits.get(id) ?? []).map(({ path, body, tool }) => ({ path, body, tool })),
    hookCommands: (id: string) => heldCommands.list(id),
    modeBusy: (id: string) => modeSwitching.has(id),
    waits,
    close: () => new Promise(res => { waits.stop(); unfollow(); updates?.close(); clearInterval(sweepTimer); void packUploads.clear(); shells?.stop(); clearInterval(seatTimer); ompSeats.stop(); browserLive.stop(); unsubscribeUsage?.(); unsubscribeForge?.(); panes?.stop(); human.stop(); clearInterval(gateTimer); if (goalsTimer) clearTimeout(goalsTimer); if (missionsTimer) clearTimeout(missionsTimer); if (missionsPoll) clearInterval(missionsPoll); if (boardTimer) clearTimeout(boardTimer); if (boardPoll) clearInterval(boardPoll); void reducer.close(); unsubscribe(); for (const u of unsubscribeHistory) u(); unsubscribeMobile?.(); unsubscribeRecovery?.(); unsubscribePush?.(); gateway?.stop(); hub?.stop(); mailbox.close(); tasks.close(); routineList.close(); handovers.close(); void omp.closeAll(); for (const c of wss.clients) c.terminate(); for (const socket of sockets) socket.destroy(); wss.close(() => httpServer.close(() => res())); })
  };
}
