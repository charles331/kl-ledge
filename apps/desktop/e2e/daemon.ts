import { createHash } from 'node:crypto';
import type { Page, WebSocketRoute } from '@playwright/test';
import type { BoardCard, OpenRigBoardChanged, OpenRigCardDetail, RigGraph, RigRow, RigSeatPermission, RigSnapshot, BrowserLive, OpenRigInfra, HumanAsk, HumanChannel, OpenRigAction, OpenRigAnswered, OpenRigDone, OpenRigState, RigSpec, RoleDetail, RoleSummary, ClientMessage, DaemonInfo, FoundRepo, IslandPrefs, Machines, ModelChoice, Projects, SlashCommand, Recent, Session, ThreadItem, Tool, UsageStateMessage, PullRequest, ForgeStatus, PrDetail, ForgeAction, FollowedSession, Task, Routine, RoutineRun, PeerStatus, AgentStatus, InstallableTool, OpenRigLaunched, OpenRigSpecDuplicated, OpenRigSpecRemoved, OpenRigSpecSearched, OpenRigSpecValidated, RigLaunch, SpecDetail, SpecEntry, SpecList, OpenRigMap, OpenRigUpdateAsk, OpenRigUpdateView, SeatAnswer, SeatAsk, PackEntry, PackManifest, PackProblem, GalleryPack } from '@ledge/protocol';

/** How long a launched session stays `starting` in the fake daemon before it is `working`. */
/** A routine's key as the fake daemon gives it: a digest of what « Activer » applies, as the real `routineKey` (not its bytes). */
export function fakeKey(r: Routine): string {
  const { name, target, schedule, prompt, catchUp } = r.proposal?.spec ?? r;
  const text = JSON.stringify({ name, target, schedule, prompt, catchUp: catchUp ?? null, proposal: !!r.proposal });
  let h = 5381;
  for (let i = 0; i < text.length; i++) h = ((h * 33) ^ text.charCodeAt(i)) >>> 0;
  return `k${h.toString(36)}`;
}
const keyed = (r: Routine): Routine => ({ ...r, key: fakeKey(r) });
/** Runs `then` at once, or after `ms` when a fake answer must take time on screen. */
const later = (ms: number | undefined, then: () => void): void => { if (ms) setTimeout(then, ms); else then(); };

export const LAUNCH_SETTLE_MS = 1500;
export const T0 = new Date(Date.now() - 5 * 60_000).toISOString();
export function session(id: string, extra: Partial<Session> = {}): Session {
  return { id, name: 'Otto', tool: 'claude', cwd: '/w/harness-assistant', project: 'harness-assistant', title: 'Otto · harness-assistant', tmuxSession: `ledge-${id}`, state: 'working', helpers: [], startedAt: T0, lastActivityAt: T0, source: 'launcher', ...extra };
}

/** A folder of the fake daemon's disk: its parent (null at `/`), its subfolders by name, the Git repositories among them with their branch. */
export interface Folder { parent: string | null; entries: string[]; repos?: { name: string; branch: string; remote?: string }[] }

/** A machine's answer to `repos.scan`: its repositories, or the fleet's `error` for a machine it cannot ask. */
export type Found = { repos: FoundRepo[]; truncated?: boolean } | 'offline' | 'outdated';

/** Simulates the local ledge daemon inside the page: a snapshot, then the machines list, and a `push` for later updates.
 *  Like the daemon (spec §5.3) it keeps the machines list: `machines.set` replaces it and is broadcast back as `machines`,
 *  and every new connection (reload, reconnect) gets the current list. A `document.read` is answered from `extras.documents` by its path
 *  (`document.content`), or `document.error` `not_found`. A `repos.inspect` is answered from `extras.repoInfo` by path (default: the folder exists, on
 *  `main`). A `folder.list` is answered from `extras.folders` by its path (`extras.home`, default `/home/me`, when it has none) with its
 *  `requestId` and the Git `repos` among the entries, or with the asked path and `error` `not found`. A `folder.create` adds the folder to its parent there
 *  and answers with its listing; a name already there is refused (`already exists: <name>`), as the daemon does. A `session.launch` is answered as the daemon does: a `starting` session (`launched-<n>`, the message's name, harness and folder) is listed,
 *  then `session.launched`, and LAUNCH_SETTLE_MS later it is `working`; `launches: 'manual'` leaves the answer to the test (`launched`, `refuse`).
 *  A `repos.scan` is answered by its `machineId` (default `local`) from `extras.found` with `repos.found` (after `scanDelayMs`, to hold the scan view): no entry, an empty list.
 *  Like the daemon it keeps the island's settings (`extras.island`, default null: none set yet), sent after the projects, and an `island.set`
 *  replaces them and is broadcast back as `island`; `island: 'unknown'` plays a daemon too old to speak of them.
 *  Lot 7a: `openrig.graph`, `.snapshots`, `.permissions` and `.queue` are answered from `extras.rigGraphs`, `rigSnapshots`, `rigPermissions` and `rigQueues` by rig name (`unknown_rig` otherwise), and `openrig.role.duplicate` succeeds with `dup-<name>` when `extras.roles` is set; a test of these gives `extras.daemon` `openrigRig: true`.
 *  The route is anchored so it never catches `/ssh/<alias>` (see `fakeRemote`). Register before `page.goto`. */
/** #164: what `openrig.infra` and `openrig.log` answer, read at each ask so that a test may change it; absent, nothing answers.
 *  Give `daemon.openrigInfra` too, or the fleet answers « outdated ». */
export interface FakeInfra { infra?: { infra: OpenRigInfra } | { error: string }; openrigLog?: { text: string } | { error: string };
  /** OpenRig's update and backups (`openrig.update`, #164 lot 2): the view every ask answers with. Give `daemon.openrigUpdate` too, or nothing is asked. */ update?: OpenRigUpdateView;
  /** How an ask that acts ends (its `result` or `error`; `update` may be changed first, and is what comes with it). Absent: `refused`, and « Me signaler » is saved. */
  updateAct?: (ask: OpenRigUpdateAsk) => { result?: string; error?: string; folder?: string };
  /** What `openrig.map` answers (give `daemon.openrigMap`), and `openrig.seatAsk` by the gesture (give `daemon.openrigSeats`); undefined, nothing answers. */
  map?: { map: OpenRigMap } | { error: string }; seat?: (ask: SeatAsk, seat: string) => SeatAnswer | undefined }
function answerInfra(ws: WebSocketRoute, msg: ClientMessage, extras: FakeInfra): void {
  if (msg.type === 'openrig.infra' && extras.infra) ws.send(JSON.stringify({ type: 'openrig.infraState', requestId: msg.requestId, ...extras.infra }));
  if (msg.type === 'openrig.update' && extras.update) {
    const { ask, requestId } = msg;
    if (ask.kind === 'notify' && !extras.updateAct) extras.update = { ...extras.update, notify: ask.on };
    const end = ask.kind === 'read' || ask.kind === 'check' ? {} : extras.updateAct?.(ask) ?? { result: ask.kind === 'notify' ? 'saved' : 'refused' };
    ws.send(JSON.stringify({ type: 'openrig.updateState', requestId, view: extras.update, ...end }));
  }
  if (msg.type === 'openrig.log' && extras.openrigLog) ws.send(JSON.stringify({ type: 'openrig.logText', requestId: msg.requestId, ...extras.openrigLog }));
  if (msg.type === 'openrig.map' && extras.map) ws.send(JSON.stringify({ type: 'openrig.mapState', requestId: msg.requestId, ...extras.map }));
  if (msg.type === 'openrig.seatAsk') { const answer = extras.seat?.(msg.ask, msg.seat); if (answer) ws.send(JSON.stringify({ type: 'openrig.seatAnswer', requestId: msg.requestId, answer })); }
}
/** #164: the specs of the machine, read at each ask so that a test may change them (give `daemon.openrigSpecs` too, or the fleet answers
 *  « outdated »). `details` by id; a spec without one is answered with its entry, no member and no text. A copy, a removal and the search
 *  setting change the list, as the daemon does, unless `fails` says how one ends; `holds` leaves an ask without an answer. */
export interface FakeSpecs {
  specs?: {
    list: SpecList | { error: string }; details?: Record<string, SpecDetail>; validated?: Record<string, Partial<OpenRigSpecValidated>>;
    /** How a check (`plan`) or a launch of a spec ends, by the spec's id, over the plain success. */ launched?: (launch: RigLaunch) => Partial<OpenRigLaunched>;
    depends?: string[]; fails?: { duplicate?: string; remove?: string; search?: string }; holds?: Array<'list' | 'detail' | 'validate' | 'plan'>;
  };
}
function answerSpecs(ws: WebSocketRoute, msg: ClientMessage, extras: FakeSpecs): void {
  const f = extras.specs;
  if (!f) return;
  const list = 'error' in f.list ? null : f.list, entry = 'id' in msg ? list?.specs.find(s => s.id === msg.id) : undefined;
  const send = (m: object) => ws.send(JSON.stringify(m));
  const copyOf = (from: SpecEntry, name: string): SpecEntry => ({ id: createHash('sha256').update(name).digest('hex').slice(0, 16), name, group: 'user', path: `/home/me/.openrig/specs/${name}/rig.yaml`, ...(from.mtime !== undefined ? { mtime: from.mtime } : {}) });
  if (msg.type === 'openrig.specList' && !f.holds?.includes('list')) send({ type: 'openrig.specListed', requestId: msg.requestId, ...(list ? { list } : f.list) });
  if (msg.type === 'openrig.specDetail' && !f.holds?.includes('detail')) send({ type: 'openrig.specDetailed', requestId: msg.requestId, ...(entry ? { detail: f.details?.[entry.id] ?? { entry, yaml: '', pods: [], folders: [] } } : { error: 'unknown_spec' }) });
  if (msg.type === 'openrig.specValidate' && !f.holds?.includes('validate')) send({ type: 'openrig.specValidated', requestId: msg.requestId, ...(entry ? f.validated?.[entry.id] ?? { check: { kind: 'validate', at: Date.now(), ok: true, stages: [], errors: [], warnings: [] } } : { error: 'unknown_spec' }) });
  if (msg.type === 'openrig.specSearch') {
    const error = f.fails?.search;
    if (!error && list) list.searchRepos = msg.on;
    send({ type: 'openrig.specSearched', requestId: msg.requestId, ok: !error, ...(error ? { error } : { searchRepos: msg.on }) } satisfies OpenRigSpecSearched);
  }
  if (msg.type === 'openrig.specDuplicate') {
    const error = entry ? f.fails?.duplicate ?? (list!.specs.some(s => s.name === msg.name) ? 'exists' : undefined) : 'unknown_spec';
    if (error || !entry) { send({ type: 'openrig.specDuplicated', requestId: msg.requestId, ok: false, error: error! } satisfies OpenRigSpecDuplicated); return; }
    const copy = copyOf(entry, msg.name), from = f.details?.[entry.id];
    list!.specs = [...list!.specs, copy];
    if (from) f.details![copy.id] = { ...from, entry: copy };
    send({ type: 'openrig.specDuplicated', requestId: msg.requestId, ok: true, specId: copy.id, path: copy.path.replace(/\/rig\.yaml$/, ''), ...(f.depends ? { depends: f.depends } : {}) } satisfies OpenRigSpecDuplicated);
  }
  if (msg.type === 'openrig.specRemove') {
    const error = entry ? f.fails?.remove : 'unknown_spec';
    if (!error) list!.specs = list!.specs.filter(s => s !== entry);
    send({ type: 'openrig.specRemoved', requestId: msg.requestId, ok: !error, ...(error ? { error } : { kept: `${entry!.path}.removed` }) } satisfies OpenRigSpecRemoved);
  }
}

/** What a daemon answers about OpenRig's roles: the list, each role by library id, each file by absolute path. */
export interface FakeRoles { list: RoleSummary[]; details: Record<string, RoleDetail>; files: Record<string, string>; openrigVersion?: string }
/** OpenRig's roles: the list, a role by id, a file by absolute path. */
function answerRoles(ws: WebSocketRoute, msg: ClientMessage, roles?: FakeRoles): void {
  if (!roles) return;
  if (msg.type === 'openrig.roles') ws.send(JSON.stringify({ type: 'openrig.roleList', requestId: msg.requestId, roles: roles.list, ...(roles.openrigVersion ? { openrigVersion: roles.openrigVersion } : {}) }));
  if (msg.type === 'openrig.role') { const role = roles.details[msg.roleId]; ws.send(JSON.stringify({ type: 'openrig.roleDetail', requestId: msg.requestId, roleId: msg.roleId, ...(role ? { role } : { error: 'role_not_found' }) })); }
  if (msg.type === 'openrig.roleFile') { const content = roles.files[msg.path]; ws.send(JSON.stringify({ type: 'openrig.roleFileContent', requestId: msg.requestId, roleId: msg.roleId, path: msg.path, ...(content !== undefined ? { content, size: content.length } : { error: 'missing' }) })); }
}
export async function fakeDaemon(page: Page, initial: Session[], extras: FakeInfra & FakeSpecs & { machines?: Machines; launcher?: string[]; recents?: Recent[]; daemon?: DaemonInfo; projects?: Projects; threads?: Record<string, ThreadItem[]>; documents?: Record<string, string>; repoInfo?: Record<string, { exists: boolean; branch: string | null }>; folders?: Record<string, Folder>; home?: string; launches?: 'auto' | 'manual'; found?: Record<string, Found>; scanDelayMs?: number; island?: IslandPrefs | null | 'unknown'; models?: Partial<Record<Tool, ModelChoice[]>>; /** What `session.commands` answers, for every session. */ commands?: SlashCommand[]; openrig?: OpenRigState; /** The `rig` commands an `openrig.act` reports having run (the bottom panel's Output logs the actions that ran some). */ rigCommands?: string[]; rigSpecs?: RigSpec[]; /** #163: how an `openrig.act` ends instead of `ok`: `hold` never answers (an action still running); otherwise the end's fields, and the state OpenRig is in afterwards. */ rigAct?: (action: OpenRigAction) => 'hold' | { done: Partial<OpenRigDone>; state?: OpenRigState; /** Answers this late (the action runs meanwhile). */ delayMs?: number }; /** Images the daemon already holds, by id (no preview: a preview get is served the whole image). */ images?: Record<string, { mime: 'image/png' | 'image/jpeg' | 'image/gif' | 'image/webp'; data: string }>; roles?: FakeRoles; /** Lot 7a, by rig name (see RIG_7A in openrig-fixtures.ts): a rig's topology, snapshots, permissions and queue. */ rigGraphs?: Record<string, RigGraph>; rigSnapshots?: Record<string, RigSnapshot[]>; rigPermissions?: Record<string, { policy?: string; seats: RigSeatPermission[] }>; rigQueues?: Record<string, RigRow[]>; /** « À toi » (docs/vision/ledge-human-channel-contract.md): the channel and what OpenRig asks the person; answers end as `answered`. */ asks?: { channel: HumanChannel; asks: HumanAsk[]; answered?: Partial<OpenRigAnswered>; /** An answer that takes this long. */ delayMs?: number }; /** Ledge's tasks, oldest first, answered to the fleet's `task.cmd list` (it asks only a daemon from 0.17: give `extras.daemon` a version). */ tasks?: Task[]; /** Issue #9: what a report's preview attaches (and its log excerpt), and how a creation ends (never a real issue). */ report?: { items: { key: string; value: string }[]; log?: string; created: { ok: boolean; number?: number; url?: string; code?: string; message?: string } };
  /** The agents' browsers (docs/mockups/ledge-browser-live.html), by session: their state, and the image a `browser.watch` gets (JPEG, base64). */
  browsers?: Record<string, { live: Omit<BrowserLive, 'type'>; frame?: string }>;
  /** The harnesses' limits (`usage.state`, docs/mockups/ledge-harness-usage.html), sent after the island; `usage.set` and
   *  `usage.ack` change them and send them again. */
  usage?: Omit<UsageStateMessage, 'type' | 'machineId'>;
  /** Lot 8b: the requests and forges (`forge.state`, sent after the usage), each request's detail and failed job's log, and
   *  the command a `forge.act` reports (by action). Nothing reaches a real forge. Give `daemon.forge` too, or the fleet refuses. */
  /** Routines (docs/mockups/ledge-routines.html): the list `routine.list` answers, the next runs a preview answers, and how a
   *  `routine.cmd` ends (the routine as it is then, `run` setting its last run). Give `daemon.routines` too. */
  routines?: { list: Routine[]; preview?: string[]; runOutcome?: RoutineRun };
  /** #81 « Cette machine »: the name in force and the hostname `peer.status` answers; a `peer.name.set` takes a valid name (null: the
   *  hostname), broadcasts `peer.state` and answers. Give `daemon.peer` too, or Desktop asks nothing. `machines` are the links it
   *  tells; a `peer.identity.accept` sends or drops what waited for that machine, answers with that count and broadcasts it linked. */
  peer?: { name: string; hostname: string; machines?: PeerStatus[] };
  /** #162: the Missions board `openrig.board` answers (give `daemon.openrigBoard` too, or the fleet answers « outdated »), each card's
   *  detail by id, and how the gestures end: `openrig.request`, `.unblock`, `.note` and `.gate.setup` succeed unless `fails` names them. */
  /** Ouvrir les maquettes: what `mockups.list` answers for a session (give `daemon.mockups` too); undefined, nothing answers. */
  mockups?: (ask: { id: string; all?: true }) => { items: unknown[]; more: number };
  /** What a watched agent pane opens on, by session (else one line naming it). */
  screens?: Record<string, string>;
  /** The packs of `~/.ledge/packs` (docs/guides/packs.md), read at each `packs.list`, and their images by `<pack>/<file>` (base64). Give `daemon.packs` too. */
  packs?: { dir: string; list: PackEntry[]; images?: Record<string, { mime: 'image/png' | 'image/webp' | 'image/jpeg'; data: string }>;
    /** Step 1 « Fichier » (give `daemon.packsFile` too): what `packs.inspect` answers for any .zip sent (its images are read from
     *  `images` under its id); an install puts it in the list, an export answers `<id>.zip`, a removal takes it out. */
    zip?: { problems: PackProblem[]; id?: string; manifest?: PackManifest; images?: number; bytes?: number; same?: 'none' | 'different' | 'identical'; keep?: string };
    /** Step 2 « Galerie » (give `daemon.packsGallery` too): what `packs.gallery` answers (`hold`: never), each pack's previews by
     *  `<id>/<theme>`, the manifests a download installs (by id, at the index's version), and how a download ends (`hold`: never). */
    gallery?: { index: GalleryPack[] | 'unreachable' | 'hold'; previews?: Record<string, { mime: 'image/png' | 'image/webp' | 'image/jpeg'; data: string }>;
      manifests?: Record<string, PackManifest>; download?: 'ok' | 'hold' | PackProblem; /** How long a download takes. */ downloadMs?: number };
    /** Step 3 « Partage » (give `daemon.packsShare` too): how `packs.share` answers, its check and its writing (`hold`: never;
     *  `gallery`: the pack comes from the gallery); a written pack is `<id>.zip` in /home/me/Downloads. */
    share?: { images: number; bytes: number; check?: 'ok' | 'hold' | 'gallery' | PackProblem[]; write?: 'ok' | 'hold' | 'gallery' | PackProblem[] } };
  board?: { board: Omit<OpenRigBoardChanged, 'type' | 'requestId' | 'machineId'>; details?: Record<string, Omit<OpenRigCardDetail, 'type' | 'requestId' | 'machineId' | 'id'>>; /** A gesture that takes this long. */ delayMs?: number; fails?: Partial<Record<'request' | 'unblock' | 'note' | 'gateSetup' | 'attach', string>>;
    /** The archive (give `daemon.openrigArchive` too): more ended cards. « Livré » and the archive split them, with the board's own
     *  delivered cards, at the machine's delay (1 day; `openrig.archiveAfter` changes it, `refuseDelay` refuses it). */
    archive?: { cards: BoardCard[]; missions?: Array<{ id: string; title: string }>; refuseDelay?: 'invalid' | 'not_saved'; /** What the delay is counted from (now by default). */ now?: number } };
  /** Windows without WSL (docs/mockups/ledge-windows-native.md §4): what `agents.status` answers, and how an `agents.install`
   *  ends (`hold`: never, the install still running); a successful one marks the agent found. Give `daemon.agents` too. */
  agents?: { status: AgentStatus[]; install?: (tool: InstallableTool) => 'hold' | { ok: boolean; code: number | null; output?: string; version?: string } };
  forge?: { prs: PullRequest[]; /** Issue #3: the account's own requests no session follows. */ mine?: PullRequest[]; forges?: ForgeStatus[]; followed?: FollowedSession[]; details?: Record<string, Omit<PrDetail, 'pr'>>; logs?: Record<string, string>; commands?: Partial<Record<ForgeAction['kind'], string>>; /** An action refused, by kind: its code and message. */ actFails?: Partial<Record<ForgeAction['kind'], { code?: string; message: string }>> } } = {}) {
  const threads = new Map(Object.entries(extras.threads ?? {}).map(([id, items]) => [id, [...items]]));
  const sessions = new Map(initial.map(s => [s.id, s]));
  /** OpenRig's state once an action changed it (`rigAct`). */
  let rigState: OpenRigState | undefined;
  const received: ClientMessage[] = [];
  let machines: Machines = extras.machines ?? [{ id: 'local', label: 'Local' }];
  let projects: Projects | undefined = extras.projects;
  let island: IslandPrefs | null | 'unknown' = extras.island ?? null;
  let usage = extras.usage;
  let socket: WebSocketRoute | null = null;
  let up = true;
  let launches = 0;
  // The archive's delay, the machine's (1 day by default).
  let archiveAfterMs = 24 * 3_600_000;
  const images = new Map<string, { mime: 'image/png' | 'image/jpeg' | 'image/gif' | 'image/webp'; data: string; preview: boolean }>(Object.entries(extras.images ?? {}).map(([id, i]) => [id, { ...i, preview: false }]));
  const browsers = new Map(Object.entries(extras.browsers ?? {}));
  await page.routeWebSocket(/127\.0\.0\.1:47831\/?$/, ws => {
    if (!up) { ws.close(); return; }
    socket = ws;
    ws.send(JSON.stringify({ type: 'snapshot', sessions: [...sessions.values()], ...(extras.launcher ? { launcher: extras.launcher } : {}), ...(extras.recents ? { recents: extras.recents } : {}), ...(extras.daemon ? { daemon: extras.daemon } : {}) }));
    ws.send(JSON.stringify({ type: 'machines', machines }));
    if (projects) ws.send(JSON.stringify({ type: 'projects', projects }));
    if (island !== 'unknown') ws.send(JSON.stringify({ type: 'island', prefs: island }));
    if (usage) ws.send(JSON.stringify({ type: 'usage.state', ...usage }));
    if (extras.forge) ws.send(JSON.stringify({ type: 'forge.state', prs: extras.forge.prs, forges: extras.forge.forges ?? [], ...(extras.forge.followed ? { followed: extras.forge.followed } : {}), ...(extras.forge.mine ? { mine: extras.forge.mine } : {}) }));
    for (const b of browsers.values()) if (b.live.state !== 'none') ws.send(JSON.stringify({ type: 'browser.live', ...b.live }));
    ws.onMessage(m => {
      let msg: ClientMessage;
      try { msg = JSON.parse(String(m)); } catch { return; }
      received.push(msg);
      if (msg.type === 'packs.list' && extras.packs) ws.send(JSON.stringify({ type: 'packs.listed', rid: msg.rid, dir: extras.packs.dir, packs: extras.packs.list }));
      const pk = extras.packs;
      if (msg.type === 'packs.upload' && pk) ws.send(JSON.stringify({ type: 'packs.uploaded', rid: msg.rid, upload: msg.upload, part: msg.part }));
      if (msg.type === 'packs.inspect' && pk?.zip) ws.send(JSON.stringify({ type: 'packs.inspected', rid: msg.rid, upload: msg.upload, ...pk.zip }));
      if (msg.type === 'packs.install' && pk?.zip?.manifest) {
        const id = msg.as === 'keep' ? pk.zip.keep! : pk.zip.id!;
        pk.list = [...pk.list.filter(e => e.id !== id), { ok: true, id, manifest: pk.zip.manifest, from: 'zip' }];
        ws.send(JSON.stringify({ type: 'packs.installed', rid: msg.rid, id }));
      }
      if (msg.type === 'packs.export' && pk) ws.send(JSON.stringify({ type: 'packs.exported', rid: msg.rid, file: `${msg.pack}.zip`, path: `/home/me/Downloads/${msg.pack}.zip` }));
      if (msg.type === 'packs.remove' && pk) { pk.list = pk.list.filter(e => e.id !== msg.pack); ws.send(JSON.stringify({ type: 'packs.removed', rid: msg.rid, pack: msg.pack })); }
      const gal = pk?.gallery;
      if (msg.type === 'packs.gallery' && gal && gal.index !== 'hold') ws.send(JSON.stringify({ type: 'packs.gallery.result', rid: msg.rid, ...(gal.index === 'unreachable' ? { error: 'unreachable' } : { packs: gal.index }) }));
      if (msg.type === 'packs.preview' && gal) ws.send(JSON.stringify({ type: 'packs.image.result', rid: msg.rid, ...(gal.previews?.[`${msg.pack}/${msg.theme}`] ?? { reason: 'missing_image' }) }));
      if (msg.type === 'packs.download' && pk && gal && gal.download !== 'hold') later(gal.downloadMs, () => {
        const g = Array.isArray(gal.index) ? gal.index.find(x => x.id === msg.pack) : undefined, how = gal.download === 'hold' ? 'ok' : gal.download ?? 'ok';
        if (how !== 'ok' || !g || !gal.manifests?.[g.id]) ws.send(JSON.stringify({ type: 'packs.installed', rid: msg.rid, ...(how === 'ok' ? { reason: 'download_failed' } : how) }));
        else {
          pk.list = [...pk.list.filter(e => e.id !== g.id), { ok: true, id: g.id, manifest: gal.manifests[g.id]!, from: 'gallery', gallery: g.id, version: g.version }];
          ws.send(JSON.stringify({ type: 'packs.installed', rid: msg.rid, id: g.id }));
        }
      });
      const sh = pk?.share;
      if (msg.type === 'packs.share' && sh) {
        const how = (msg.check ? sh.check : sh.write) ?? 'ok';
        if (how !== 'hold') ws.send(JSON.stringify({ type: 'packs.shared', rid: msg.rid, pack: msg.pack, ...(how === 'gallery' ? { gallery: true } : Array.isArray(how) ? { problems: how }
          : { images: sh.images, bytes: sh.bytes, ...(msg.check ? {} : { file: `${msg.pack}.zip`, path: `/home/me/Downloads/${msg.pack}.zip` }) }) }));
      }
      if (msg.type === 'packs.image' && extras.packs) ws.send(JSON.stringify({ type: 'packs.image.result', rid: msg.rid, ...(extras.packs.images?.[`${msg.pack}/${msg.file}`] ?? { reason: 'missing_image' }) }));
      if (msg.type === 'mockups.list' && extras.mockups) ws.send(JSON.stringify({ type: 'mockups.listing', requestId: msg.requestId, id: msg.id, ...extras.mockups(msg) }));
      if (msg.type === 'agents.status' && extras.agents) ws.send(JSON.stringify({ type: 'agents.listing', requestId: msg.requestId, agents: extras.agents.status }));
      if (msg.type === 'agents.install' && extras.agents) {
        const end = extras.agents.install?.(msg.tool) ?? { ok: true, code: 0 };
        if (end !== 'hold') {
          if (end.ok) extras.agents.status = extras.agents.status.map(a => (a.tool === msg.tool ? { tool: a.tool, found: true, ...(end.version ? { version: end.version } : {}) } : a));
          ws.send(JSON.stringify({ type: 'agents.installed', requestId: msg.requestId, tool: msg.tool, ok: end.ok, code: end.code, ...(end.output ? { output: end.output } : {}), ...(end.ok ? {} : { error: 'failed' }) }));
        }
      }
      if (msg.type === 'browser.watch') {
        const b = browsers.get(msg.id);
        ws.send(JSON.stringify({ type: 'browser.live', ...(b?.live ?? { id: msg.id, state: 'none', tabs: 0 }) }));
        if (b?.frame) ws.send(JSON.stringify({ type: 'browser.frame', id: msg.id, data: b.frame, at: b.live.image?.at ?? new Date().toISOString(), width: 1280, height: 800, live: b.live.state === 'live' }));
      }
      answerInfra(ws, msg, extras); answerSpecs(ws, msg, extras); answerRoles(ws, msg, extras.roles);
      // OpenRig (docs/mockups/ledge-openrig.html): a status answers `extras.openrig`; an action succeeds and broadcasts it again.
      if (msg.type === 'openrig.status' && extras.openrig) ws.send(JSON.stringify({ type: 'openrig.state', requestId: msg.requestId, state: rigState ?? extras.openrig }));
      if (msg.type === 'openrig.seats') ws.send(JSON.stringify({ type: 'openrig.reseated', requestId: msg.requestId, ok: true, commands: [], added: ['dev.build-2', 'dev.build-3', 'dev.review-2', 'dev.review-3'], removed: [], links: 4 }));
      // Lot 7a: a rig's topology, snapshots, permissions and queue, from `extras.rig*` by rig name; a role duplicated.
      if (msg.type === 'openrig.graph') { const graph = extras.rigGraphs?.[msg.rig]; ws.send(JSON.stringify({ type: 'openrig.graphState', requestId: msg.requestId, rig: msg.rig, ...(graph ? { graph } : { error: 'unknown_rig' }) })); }
      if (msg.type === 'openrig.snapshots') { const snapshots = extras.rigSnapshots?.[msg.rig]; ws.send(JSON.stringify({ type: 'openrig.snapshotList', requestId: msg.requestId, rig: msg.rig, snapshots: snapshots ?? [], ...(snapshots ? {} : { error: 'unknown_rig' }) })); }
      if (msg.type === 'openrig.permissions') { const p = extras.rigPermissions?.[msg.rig]; ws.send(JSON.stringify({ type: 'openrig.permissionList', requestId: msg.requestId, rig: msg.rig, seats: p?.seats ?? [], ...(p?.policy ? { policy: p.policy } : {}), ...(p ? {} : { error: 'unknown_rig' }) })); }
      if (msg.type === 'openrig.queue') { const rows = extras.rigQueues?.[msg.rig]; ws.send(JSON.stringify({ type: 'openrig.queueState', requestId: msg.requestId, rig: msg.rig, rows: rows ?? [], truncated: false, ...(rows ? {} : { error: 'unknown_rig' }) })); }
      if (msg.type === 'openrig.role.duplicate' && extras.roles) ws.send(JSON.stringify({ type: 'openrig.roleDuplicated', requestId: msg.requestId, ok: true, roleId: `dup-${msg.name}`, path: `/home/me/.openrig/specs/${msg.name}` }));
      if (msg.type === 'routine.list' && extras.routines) ws.send(JSON.stringify({ type: 'routine.listed', rid: msg.rid, routines: extras.routines.list.map(keyed) }));
      if (msg.type === 'routine.preview' && extras.routines) ws.send(JSON.stringify({ type: 'routine.previewed', rid: msg.rid, nextRuns: extras.routines.preview ?? [] }));
      if (msg.type === 'routine.cmd' && extras.routines) {
        const list = extras.routines.list;
        const at = list.findIndex(r => r.id === msg.routine || r.name === msg.routine);
        const was = list[at];
        // As the real daemon: an approval bound to a routine that changed since it was shown is refused, nothing applied.
        // A group (`others`) is all or nothing, as the real daemon (ccfa3df6): one changed routine leaves every one waiting.
        const group = [...(was ? [{ r: was, expect: msg.expect }] : []), ...(msg.others ?? []).map(o => ({ r: list.find(x => x.id === o.routine), expect: o.expect }))];
        if (msg.op === 'approve' && was && group.some(g => !g.r || (g.expect !== undefined && g.expect !== fakeKey(g.r)))) {
          ws.send(JSON.stringify({ type: 'routine.result', rid: msg.rid, code: 'stale', reason: `la routine ${was.name} a changé depuis qu'elle a été montrée` }));
        } else if (msg.op === 'approve' && msg.others?.length) {
          for (const g of group) {
            const i = list.indexOf(g.r!);
            const next = (({ proposal: _, ...r }) => ({ ...r, ...(g.r!.proposal?.spec ?? {}), state: 'enabled' as const }))(g.r!);
            list[i] = next; ws.send(JSON.stringify({ type: 'routine.changed', routine: keyed(next) }));
          }
          ws.send(JSON.stringify({ type: 'routine.result', rid: msg.rid, routine: keyed(list[list.findIndex(x => x.id === was!.id)]!) }));
        } else if (msg.op === 'refuse' && msg.others?.length) {
          // A grouped refusal needs no key and goes through a changed member (dev-back 26169bb9): every one waiting is removed.
          for (const g of group) {
            const i = g.r ? list.indexOf(g.r) : -1;
            if (i >= 0 && g.r!.state === 'pending') { list.splice(i, 1); ws.send(JSON.stringify({ type: 'routine.changed', removed: g.r!.id })); }
          }
          ws.send(JSON.stringify({ type: 'routine.result', rid: msg.rid, ...(was ? { removed: was.id } : {}) }));
        } else if (msg.op === 'rm' || (msg.op === 'refuse' && was?.state === 'pending')) {
          if (at >= 0) list.splice(at, 1);
          ws.send(JSON.stringify({ type: 'routine.result', rid: msg.rid, ...(was ? { removed: was.id } : {}) }));
          if (was) ws.send(JSON.stringify({ type: 'routine.changed', removed: was.id }));
        } else {
          const next: Routine | undefined = msg.op === 'add' && msg.spec ? { ...msg.spec, id: `r${String(list.length).padStart(6, '0')}`, catchUp: msg.spec.catchUp ?? 'once', state: 'enabled', createdBy: { kind: 'user' }, createdAt: new Date().toISOString() }
            : !was ? undefined
            : msg.op === 'pause' ? { ...was, state: 'paused' } : msg.op === 'resume' ? { ...was, state: 'enabled' }
            : msg.op === 'approve' ? (({ proposal: _, ...r }) => ({ ...r, ...(was.proposal?.spec ?? {}), ...(msg.spec ?? {}), state: 'enabled' as const }))(was)
            : msg.op === 'refuse' ? (({ proposal: _, ...r }) => r)(was)
            : msg.op === 'update' ? { ...was, ...msg.patch }
            : was;
          if (next) { if (at >= 0) list[at] = next; else list.unshift(next); }
          ws.send(JSON.stringify({ type: 'routine.result', rid: msg.rid, ...(next ? { routine: keyed(next) } : { code: 'not_found', reason: 'not found' }) }));
          if (next) ws.send(JSON.stringify({ type: 'routine.changed', routine: keyed(next) }));
          // As the real daemon: `run` is answered at once, its firing's outcome comes later in a `routine.changed`.
          if (msg.op === 'run' && was && next) setTimeout(() => {
            const ran: Routine = { ...next, runs: [extras.routines!.runOutcome ?? { at: new Date(Date.now() + 60_000).toISOString(), slot: '13:02', outcome: 'delivered' }, ...(next.runs ?? [])].slice(0, 5) };
            list[list.indexOf(next)] = ran;
            ws.send(JSON.stringify({ type: 'routine.changed', routine: keyed(ran) }));
          }, 1500);
        }
      }
      if (msg.type === 'task.cmd' && msg.op === 'list' && extras.tasks) ws.send(JSON.stringify({ type: 'task.result', rid: msg.rid, tasks: extras.tasks }));
      if (msg.type === 'openrig.asks' && extras.asks) ws.send(JSON.stringify({ type: 'openrig.asksChanged', requestId: msg.requestId, channel: extras.asks.channel, asks: extras.asks.asks }));
      if (msg.type === 'openrig.answer' && extras.asks) setTimeout(() => ws.send(JSON.stringify({ type: 'openrig.answered', requestId: msg.requestId, qitemId: msg.qitemId, ok: true, outcome: 'answered', ...extras.asks!.answered })), extras.asks.delayMs ?? 0);
      // #162: the Missions board and its gestures.
      if (extras.board) {
        const b = extras.board, end = (k: 'request' | 'unblock' | 'note' | 'gateSetup' | 'attach') => (b.fails?.[k] ? { ok: false, error: b.fails[k] } : { ok: true });
        const arch = b.archive;
        const ended = () => [...(b.board.cards as BoardCard[]).filter(c => c.column === 'delivered'), ...(arch?.cards ?? [])].sort((x, y) => Date.parse(y.since) - Date.parse(x.since));
        const young = (c: BoardCard) => (arch?.now ?? Date.now()) - Date.parse(c.since) < archiveAfterMs;
        const boardNow = () => (arch
          ? { ...b.board, archiveAfterMs, missions: [...b.board.missions, ...(arch.missions ?? [])], cards: [...(b.board.cards as BoardCard[]).filter(c => c.column !== 'delivered'), ...ended().filter(young)] }
          : b.board);
        if (msg.type === 'openrig.board') ws.send(JSON.stringify({ type: 'openrig.boardChanged', requestId: msg.requestId, ...boardNow() }));
        if (msg.type === 'openrig.archive' && arch) {
          const old = ended().filter(c => !young(c)), from = msg.before ? Number(msg.before) : 0, limit = msg.limit ?? 50;
          ws.send(JSON.stringify({ type: 'openrig.archived', requestId: msg.requestId, cards: old.slice(from, from + limit), missions: [...b.board.missions, ...(arch.missions ?? [])],
            total: old.length, ...(from + limit < old.length ? { next: String(from + limit) } : {}) }));
        }
        if (msg.type === 'openrig.archiveAfter' && arch) {
          if (arch.refuseDelay) ws.send(JSON.stringify({ type: 'openrig.archiveAfterSet', requestId: msg.requestId, ok: false, error: arch.refuseDelay }));
          else {
            archiveAfterMs = msg.ms;
            ws.send(JSON.stringify({ type: 'openrig.archiveAfterSet', requestId: msg.requestId, ok: true, archiveAfterMs }));
            ws.send(JSON.stringify({ type: 'openrig.boardChanged', ...boardNow() }));
          }
        }
        if (msg.type === 'openrig.card') ws.send(JSON.stringify({ type: 'openrig.cardDetail', requestId: msg.requestId, id: msg.id, thread: [], proofs: [], history: [], ...b.details?.[msg.id] }));
        if (msg.type === 'openrig.request') ws.send(JSON.stringify({ type: 'openrig.requested', requestId: msg.requestId, ...end('request'), qitemId: `qitem-ledge-req-${msg.id}` }));
        if (msg.type === 'openrig.unblock') setTimeout(() => ws.send(JSON.stringify({ type: 'openrig.unblocked', requestId: msg.requestId, ...end('unblock') })), b.delayMs ?? 0);
        if (msg.type === 'openrig.note') setTimeout(() => ws.send(JSON.stringify({ type: 'openrig.noted', requestId: msg.requestId, ...end('note'), qitemId: msg.qitemId })), b.delayMs ?? 0);
        // #217: the task leaves its card for the mission's, on the board pushed after the answer. A refusal pushes the board too, and
        // `already` one where another front filed the task.
        if (msg.type === 'openrig.attach') {
          ws.send(JSON.stringify({ type: 'openrig.attached', requestId: msg.requestId, ...end('attach'), ...(b.fails?.attach ? {} : { mission: msg.mission ?? 'ledge-new' }) }));
          const filed = !b.fails?.attach || b.fails.attach === 'already';
          setTimeout(() => {
            if (filed) b.board = { ...b.board, cards: (b.board.cards as BoardCard[]).flatMap(c => { if (c.id !== msg.qitemId) return [c]; if (msg.mission) return []; const { loose: _, ...rest } = c; return [{ ...rest, mission: 'ledge-new' }]; }) };
            ws.send(JSON.stringify({ type: 'openrig.boardChanged', ...boardNow() }));
          }, 600);
        }
        if (msg.type === 'openrig.gate.setup') ws.send(JSON.stringify({ type: 'openrig.gate.setupDone', requestId: msg.requestId, ...end('gateSetup') }));
      }
      // Lot 7d: a machine's latency. A test that wants `pong` gives `extras.daemon` `ping: true` (the fleet sends no ping otherwise); `rig.start` with `fresh` needs `openrigFresh: true`.
      if (msg.type === 'ping') ws.send(JSON.stringify({ type: 'pong', requestId: msg.requestId }));
      if (msg.type === 'openrig.specs') ws.send(JSON.stringify({ type: 'openrig.specList', requestId: msg.requestId, specs: extras.rigSpecs ?? [] }));
      // A launch's check answers a plan and a composed spec; a launch succeeds.
      if (msg.type === 'openrig.launch' && msg.launch.specId !== undefined && extras.specs) {
        const { plan } = msg.launch;
        if (plan && extras.specs.holds?.includes('plan')) return;
        ws.send(JSON.stringify({ type: 'openrig.launched', requestId: msg.requestId, ok: true, plan: plan === true, commands: [],
          ...(plan ? { check: { status: 'planned', errors: [], warnings: [] }, output: JSON.stringify({ status: 'planned', stages: [{ stage: 'resolve_spec', status: 'ok' }, { stage: 'preflight', status: 'ok' }], errors: [], warnings: [] }) } : {}), ...extras.specs.launched?.(msg.launch) }));
      } else if (msg.type === 'openrig.launch') {
        const n = Object.values(msg.launch.seats ?? {}).reduce((a, b) => a + b - 1, 2);
        ws.send(JSON.stringify({ type: 'openrig.launched', requestId: msg.requestId, ok: true, plan: msg.launch.plan === true, seats: n,
          commands: [`rig up ~/.ledge/rigs/${msg.launch.name}/rig.yaml --cwd ${msg.launch.cwd}${msg.launch.plan ? ' --plan' : ' --yes'}`],
          yaml: `name: ${msg.launch.name}\npods:\n  - id: dev\n    members:\n      - id: build\n      - id: build-2\n      - id: build-3\n      - id: review\n      - id: review-2\n      - id: review-3\n`,
          ...(msg.launch.plan ? { check: { status: 'planned', errors: [], warnings: Array.from({ length: n }, (_, i) => `dev.s${i}: permission_policy absent; launch_posture=floor`) } } : {}) }));
      }
      if (msg.type === 'openrig.act' && extras.openrig && extras.rigAct) {
        const end = extras.rigAct(msg.action);
        if (end !== 'hold') setTimeout(() => {
          if (end.state) rigState = end.state;
          ws.send(JSON.stringify({ type: 'openrig.done', requestId: msg.requestId, ok: true, commands: [], ...end.done }));
          ws.send(JSON.stringify({ type: 'openrig.state', state: rigState ?? extras.openrig }));
        }, end.delayMs ?? 0);
      } else if (msg.type === 'openrig.act' && extras.openrig) { ws.send(JSON.stringify({ type: 'openrig.done', requestId: msg.requestId, ok: true, commands: extras.rigCommands ?? [], ...(extras.rigCommands ? { output: 'rig down: starter stopped\n' } : {}) })); ws.send(JSON.stringify({ type: 'openrig.state', state: extras.openrig })); }
      if (msg.type === 'forge.detail' && extras.forge) {
        const pr = [...extras.forge.prs, ...(extras.forge.mine ?? [])].find(p => p.id === msg.prId);
        const d = extras.forge.details?.[msg.prId];
        ws.send(JSON.stringify(pr && d
          ? { type: 'forge.detail.reply', requestId: msg.requestId, ok: true, detail: { ...d, pr, ...(msg.log ? { log: { jobId: msg.log, text: extras.forge.logs?.[msg.log] ?? '' } } : {}) } }
          : { type: 'forge.detail.reply', requestId: msg.requestId, ok: false, message: 'unknown request', code: 'unavailable' }));
      }
      if (msg.type === 'report.preview' && extras.report) ws.send(JSON.stringify({ type: 'report.preview.reply', requestId: msg.requestId, items: extras.report.items, login: 'paradow', ...(msg.log && extras.report.log !== undefined ? { log: extras.report.log, logId: 'log-1' } : {}) }));
      if (msg.type === 'report.create' && extras.report) ws.send(JSON.stringify({ type: 'report.created', requestId: msg.requestId, ...extras.report.created }));
      if (msg.type === 'report.ignore' && extras.report) ws.send(JSON.stringify({ type: 'report.ignored', requestId: msg.requestId, ok: true }));
      if (msg.type === 'forge.act' && extras.forge) {
        const fail = extras.forge.actFails?.[msg.action.kind];
        ws.send(JSON.stringify(fail ? { type: 'forge.act.reply', requestId: msg.requestId, ok: false, message: fail.message, ...(fail.code ? { code: fail.code } : {}) }
          : { type: 'forge.act.reply', requestId: msg.requestId, ok: true, command: extras.forge.commands?.[msg.action.kind] ?? '' }));
      }
      if (msg.type === 'usage.set' && usage) { usage = { ...usage, prefs: msg.prefs }; ws.send(JSON.stringify({ type: 'usage.state', ...usage })); }
      if (msg.type === 'usage.ack' && usage) { usage = { ...usage, alerts: usage.alerts.filter(a => a.id !== msg.id) }; ws.send(JSON.stringify({ type: 'usage.state', ...usage })); }
      if (msg.type === 'island.set') { island = msg.prefs; ws.send(JSON.stringify({ type: 'island', prefs: island })); }
      if (msg.type === 'projects.set') { projects = msg.projects; ws.send(JSON.stringify({ type: 'projects', projects })); }
      // Issue #16: the sessions' order, kept as the daemon does.
      if (msg.type === 'sessions.order' && projects) { const order = { ...projects.order }; if (msg.ids.length) order[msg.project] = msg.ids; else delete order[msg.project]; projects = { ...projects, order }; ws.send(JSON.stringify({ type: 'projects', projects })); }
      if (msg.type === 'session.decide') { const s = sessions.get(msg.id); if (s) { const { pending: _p, ...rest } = s; const next = { ...rest, state: 'working' as const }; sessions.set(s.id, next); ws.send(JSON.stringify({ type: 'session.updated', session: next })); } }
      // The control stream (a daemon whose info says `terminalStream`): a watched agent pane opens on one line naming it.
      if (msg.type === 'term.watch') ws.send(JSON.stringify({ type: 'term.opened', id: msg.id, cols: msg.cols, rows: msg.rows, screen: extras.screens?.[msg.id] ?? `${msg.id} $ `, cursor: extras.screens?.[msg.id] ? { x: 0, y: 0 } : { x: msg.id.length + 3, y: 0 } }));
      if (msg.type === 'session.thread') { const items = threads.get(msg.id); if (items) ws.send(JSON.stringify({ type: 'session.thread', id: msg.id, items })); }
      if (msg.type === 'document.read') {
        const text = extras.documents?.[msg.path];
        ws.send(JSON.stringify(text === undefined
          ? { type: 'document.error', requestId: msg.requestId, path: msg.path, code: 'not_found' }
          : { type: 'document.content', requestId: msg.requestId, path: msg.path, text, bytes: new TextEncoder().encode(text).length, modifiedAt: T0 }));
      }
      // Attachments: a put is stored under its sha256 and answered with its ref; a get serves the stored bytes (the preview when asked and present), `attachment.error` `not_found` for an unknown id.
      if (msg.type === 'attachment.put') {
        const id = createHash('sha256').update(msg.image.data).digest('hex');
        const preview = msg.image.preview !== undefined;
        images.set(id, { mime: msg.image.mime, data: msg.image.data, preview });
        if (preview) images.set(`${id}:preview`, { mime: msg.image.preview!.mime, data: msg.image.preview!.data, preview: false });
        ws.send(JSON.stringify({ type: 'attachment.stored', requestId: msg.requestId, ref: { id, mime: msg.image.mime, width: 1440, height: 900, bytes: Math.floor(msg.image.data.length * 3 / 4), preview } }));
      }
      if (msg.type === 'attachment.get') {
        const hit = (msg.preview ? images.get(`${msg.attachment}:preview`) : undefined) ?? images.get(msg.attachment);
        ws.send(JSON.stringify(hit
          ? { type: 'attachment.data', requestId: msg.requestId, attachment: msg.attachment, mime: hit.mime, data: hit.data }
          : { type: 'attachment.error', requestId: msg.requestId, reason: 'not_found' }));
      }
      if (msg.type === 'machines.set') { machines = msg.machines; ws.send(JSON.stringify({ type: 'machines', machines })); }
      if (msg.type === 'peer.status' && extras.peer) ws.send(JSON.stringify({ type: 'peer.status.result', requestId: msg.requestId, name: extras.peer.name, hostname: extras.peer.hostname, machines: extras.peer.machines ?? [] }));
      if (msg.type === 'peer.identity.accept' && extras.peer) {
        const peer = extras.peer;
        const link = peer.machines?.find(m => m.address === msg.address && m.identity);
        const n = link?.waiting ?? 0;
        if (link) {
          peer.machines = peer.machines!.map(m => (m === link ? { address: m.address, label: m.label, direction: m.direction, state: 'linked' as const, rows: m.rows } : m));
          ws.send(JSON.stringify({ type: 'peer.state', name: peer.name, hostname: peer.hostname, machines: peer.machines }));
        }
        ws.send(JSON.stringify({ type: 'peer.identity.result', requestId: msg.requestId, ok: !!link, sent: link && msg.mode === 'send' ? n : 0, dropped: link && msg.mode === 'drop' ? n : 0, ...(link ? {} : { code: 'identity_none' }) }));
      }
      if (msg.type === 'peer.name.set' && extras.peer) {
        const ok = msg.name === null || /^[A-Za-z0-9._-]{1,32}$/.test(msg.name);
        if (ok) { extras.peer.name = msg.name ?? extras.peer.hostname; ws.send(JSON.stringify({ type: 'peer.state', name: extras.peer.name, hostname: extras.peer.hostname, machines: extras.peer.machines ?? [] })); }
        ws.send(JSON.stringify({ type: 'peer.name.result', requestId: msg.requestId, ok, name: extras.peer.name, ...(ok ? {} : { code: 'name_invalid' }) }));
      }
      // #58: the agent's models from `extras.models`; without an entry, an empty list.
      if (msg.type === 'models.list') ws.send(JSON.stringify({ type: 'models.listing', requestId: msg.requestId, tool: msg.tool, models: extras.models?.[msg.tool] ?? [] }));
      if (msg.type === 'session.commands') ws.send(JSON.stringify({ type: 'session.commands.listing', requestId: msg.requestId, id: msg.id, tool: sessions.get(msg.id)?.tool, commands: extras.commands ?? [] }));
      if (msg.type === 'repos.inspect') {
        ws.send(JSON.stringify({ type: 'repos.info', requestId: msg.requestId, repos: msg.paths.map(path => ({ path, ...(extras.repoInfo?.[path] ?? { exists: true, branch: 'main' }) })) }));
      }
      if (msg.type === 'folder.list') {
        const path = msg.path ?? extras.home ?? '/home/me';
        const f = extras.folders?.[path];
        const id = msg.requestId === undefined ? {} : { requestId: msg.requestId };
        ws.send(JSON.stringify(f
          ? { type: 'folder.listing', ...id, path, parent: f.parent, entries: f.entries, repos: f.repos ?? [] }
          : { type: 'folder.listing', ...id, path, parent: null, entries: [], error: 'not found' }));
      }
      if (msg.type === 'folder.create') {
        const at = extras.folders?.[msg.parent];
        const id = msg.requestId === undefined ? {} : { requestId: msg.requestId };
        const name = msg.name.trim();
        const path = `${msg.parent === '/' ? '' : msg.parent}/${name}`;
        if (!at) ws.send(JSON.stringify({ type: 'folder.listing', ...id, path: msg.parent, parent: null, entries: [], error: 'not found' }));
        else if (at.entries.includes(name)) ws.send(JSON.stringify({ type: 'folder.listing', ...id, path: msg.parent, parent: at.parent, entries: at.entries, repos: at.repos ?? [], error: `already exists: ${name}` }));
        else {
          at.entries = [...at.entries, name].sort();
          extras.folders![path] = { parent: msg.parent, entries: [] };
          ws.send(JSON.stringify({ type: 'folder.listing', ...id, path, parent: msg.parent, entries: [], repos: [] }));
        }
      }
      if (msg.type === 'repos.scan') {
        const f = extras.found?.[msg.machineId ?? 'local'] ?? { repos: [] };
        const answer = { type: 'repos.found', requestId: msg.requestId, repos: typeof f === 'string' ? [] : f.repos, truncated: typeof f === 'string' ? false : f.truncated ?? false, ...(typeof f === 'string' ? { error: f } : {}) };
        setTimeout(() => { try { ws.send(JSON.stringify(answer)); } catch { /* the page is gone */ } }, extras.scanDelayMs ?? 0);
      }
      if (msg.type === 'session.launch' && extras.launches !== 'manual') {
        const id = `launched-${++launches}`;
        const project = msg.cwd.replace(/[\\/]+$/, '').split(/[\\/]/).pop() || msg.cwd;
        const name = msg.name ?? `Agent ${launches}`;
        const s = session(id, { name, tool: msg.tool, cwd: msg.cwd, project, title: `${name} · ${project}`, state: 'starting', startedAt: new Date().toISOString(), lastActivityAt: new Date().toISOString() });
        sessions.set(id, s);
        ws.send(JSON.stringify({ type: 'session.updated', session: s }));
        ws.send(JSON.stringify({ type: 'session.launched', id }));
        setTimeout(() => {
          if (sessions.get(id)?.state !== 'starting') return;
          const next = { ...s, state: 'working' as const, lastActivityAt: new Date().toISOString() };
          sessions.set(id, next);
          try { socket?.send(JSON.stringify({ type: 'session.updated', session: next })); } catch { /* the page is gone */ }
        }, LAUNCH_SETTLE_MS);
      }
    });
  });
  const push = (m: unknown) => socket?.send(JSON.stringify(m));
  return {
    received,
    push,
    /** OpenRig's queue moved on: the board, its cards' details and the asks are from now on these, pushed as the daemon pushes them. */
    rows(next: { board: NonNullable<typeof extras.board>['board']; details: NonNullable<NonNullable<typeof extras.board>['details']>; asks: HumanAsk[] }) {
      if (!extras.board || !extras.asks) throw new Error('rows: this test gave no board or no asks');
      extras.board.board = next.board; extras.board.details = next.details; extras.asks.asks = next.asks;
      push({ type: 'openrig.asksChanged', channel: extras.asks.channel, asks: next.asks });
      push({ type: 'openrig.boardChanged', ...next.board });
    },
    /** The ref of an image the page put, as the daemon would give it back in a thread item. */
    stored(id: string) { const i = images.get(id); if (!i) throw new Error(`no stored image ${id}`); return { id, mime: i.mime, width: 1440, height: 900, bytes: Math.floor(i.data.length * 3 / 4), preview: i.preview }; },
    upsert(s: Session) { sessions.set(s.id, s); push({ type: 'session.updated', session: s }); },
    remove(id: string) { sessions.delete(id); push({ type: 'session.removed', id }); },
    /** Answers a `session.launch` as the daemon does: the session is broadcast first, then `session.launched` with its raw id. */
    launched(s: Session) { sessions.set(s.id, s); push({ type: 'session.updated', session: s }); push({ type: 'session.launched', id: s.id }); },
    /** Refuses a launch as the daemon does: an `error` with no id, naming its request (spec §9.2). */
    refuse(message: string) { push({ type: 'error', message, request: 'session.launch' }); },
    /** Answers a `folder.list` / `folder.create`. */
    listing(path: string, parent: string | null, entries: string[], error?: string) { push({ type: 'folder.listing', path, parent, entries, ...(error ? { error } : {}) }); },
    /** Stores an item in the session's thread and broadcasts it as `session.thread.item`. */
    item(id: string, item: ThreadItem) { const items = threads.get(id) ?? []; const at = items.findIndex(i => i.id === item.id); if (at >= 0) items[at] = item; else items.push(item); threads.set(id, items); push({ type: 'session.thread.item', id, item }); },
    /** Pushes a session's terminal preview. */
    preview(id: string, lines: string[]) { push({ type: 'session.preview', id, lines }); },
    /** What a watched agent pane writes next. */
    output(id: string, text: string) { push({ type: 'term.output', id, data: Buffer.from(text).toString('base64') }); },
    /** The agent's browser changes (broadcast as `browser.live`); `frame`, the image a later watch gets, and a film frame now when live. */
    browser(live: Omit<BrowserLive, 'type'>, frame?: string) {
      browsers.set(live.id, { live, frame: frame ?? browsers.get(live.id)?.frame }); push({ type: 'browser.live', ...live });
      if (frame && live.state === 'live') push({ type: 'browser.frame', id: live.id, data: frame, at: new Date().toISOString(), width: 1280, height: 800, live: true });
    },
    /** Drops the local daemon and refuses new connections, so the fleet's own reconnect cannot quietly bring it back (see `fakeRemote`). */
    close() { up = false; socket?.close(); socket = null; }
  };
}

/** A second machine reached through the daemon's `/ssh/<alias>` relay. `close()` drops it and refuses new connections until `reopen()`,
 *  after which the fleet's own retry gets through. `threads`: what `session.thread` answers, by the machine's raw session id.
 *  `openrig` answers `openrig.status`; `asks` answers `openrig.asks` and ends every `openrig.answer` as answered, as `fakeDaemon` does. */
export async function fakeRemote(page: Page, alias: string, initial: Session[], extras: FakeInfra & FakeSpecs & { recents?: Recent[]; daemon?: DaemonInfo; threads?: Record<string, ThreadItem[]>; openrig?: OpenRigState; roles?: FakeRoles; asks?: { channel: HumanChannel; asks: HumanAsk[] }; /** That machine's own projects (its folders `local`), sent after its snapshot; `projects.set` replaces them. */ projects?: Projects; /** #194: that machine's Missions board and its cards' details, as `fakeDaemon`'s `board` (give `daemon.openrigBoard` too). */ board?: { board: Omit<OpenRigBoardChanged, 'type' | 'requestId' | 'machineId'>; details?: Record<string, Omit<OpenRigCardDetail, 'type' | 'requestId' | 'machineId' | 'id'>> }; /** #185: its `projects.set` are lost on the way (never answered). */ dropSets?: boolean } = {}) {
  let sessions = initial;
  let projects = extras.projects;
  let daemon = extras.daemon;
  let up = true;
  let socket: WebSocketRoute | null = null;
  const received: ClientMessage[] = [];
  await page.routeWebSocket(new RegExp(`127\\.0\\.0\\.1:47831/ssh/${alias}$`), ws => {
    if (!up) { ws.close(); return; }
    socket = ws;
    ws.send(JSON.stringify({ type: 'snapshot', sshAlias: alias, sessions, ...(extras.recents ? { recents: extras.recents } : {}), ...(daemon ? { daemon } : {}) }));
    if (projects) ws.send(JSON.stringify({ type: 'projects', projects }));
    ws.onMessage(m => {
      let parsed: ClientMessage;
      try { parsed = JSON.parse(String(m)) as ClientMessage; } catch { return; }
      const msg = parsed;
      received.push(msg);
      answerInfra(ws, msg, extras); answerSpecs(ws, msg, extras); answerRoles(ws, msg, extras.roles);
      if (msg.type === 'projects.set' && projects && !extras.dropSets) { projects = msg.projects; ws.send(JSON.stringify({ type: 'projects', projects })); }
      if (msg.type === 'openrig.status' && extras.openrig) ws.send(JSON.stringify({ type: 'openrig.state', requestId: msg.requestId, state: extras.openrig }));
      if (msg.type === 'openrig.asks' && extras.asks) ws.send(JSON.stringify({ type: 'openrig.asksChanged', requestId: msg.requestId, channel: extras.asks.channel, asks: extras.asks.asks }));
      if (msg.type === 'openrig.answer' && extras.asks) ws.send(JSON.stringify({ type: 'openrig.answered', requestId: msg.requestId, qitemId: msg.qitemId, ok: true, outcome: 'answered' }));
      if (msg.type === 'openrig.board' && extras.board) ws.send(JSON.stringify({ type: 'openrig.boardChanged', requestId: msg.requestId, ...extras.board.board }));
      if (msg.type === 'openrig.card' && extras.board) ws.send(JSON.stringify({ type: 'openrig.cardDetail', requestId: msg.requestId, id: msg.id, thread: [], proofs: [], history: [], ...extras.board.details?.[msg.id] }));
      if (msg.type !== 'session.thread') return;
      const items = extras.threads?.[msg.id];
      if (items) ws.send(JSON.stringify({ type: 'session.thread', id: msg.id, items }));
    });
  });
  const push = (m: unknown) => socket?.send(JSON.stringify(m));
  return {
    received,
    push,
    /** Answers a `session.launch` sent to this machine (raw id; the fleet qualifies it with the machine). */
    launched(s: Session) { sessions = [...sessions.filter(x => x.id !== s.id), s]; push({ type: 'session.updated', session: s }); push({ type: 'session.launched', id: s.id }); },
    close() { up = false; socket?.close(); socket = null; },
    /** Accepts connections again; `nextDaemon`: what the daemon says of itself from now on (a daemon back from its update). */
    reopen(next: Session[] = sessions, nextDaemon: DaemonInfo | undefined = daemon) { sessions = next; daemon = nextDaemon; up = true; }
  };
}

export const twoProjects: Projects = {
  projects: [
    { id: 'ledge', name: 'Ledge', color: 'blue', description: '', repos: [{ machine: 'local', path: '/w/ledge' }] },
    { id: 'website', name: 'Website', color: 'green', description: '', repos: [{ machine: 'local', path: '/w/website' }] }
  ],
  rules: []
};

/** Eight agents on two projects, three LEDGE-42, three WEB-18, two with a request waiting. */
export const eight = [
  session('otto', { name: 'Otto', project: 'ledge', cwd: '/w/ledge', state: 'waiting_permission', branch: 'release/LEDGE-42-v0.5.0' }),
  session('nova', { name: 'Nova', project: 'ledge', cwd: '/w/ledge', state: 'working', branch: 'fix/LEDGE-42-ssh-reconnect' }),
  session('pim', { name: 'Pim', project: 'ledge', cwd: '/w/ledge', state: 'working', branch: 'feat/bot-motion' }),
  session('bix', { name: 'Bix', project: 'ledge', cwd: '/w/ledge', state: 'idle', topic: 'LEDGE-42 · Documenter le protocole', branch: 'docs/protocol' }),
  session('luna', { name: 'Luna', project: 'website', cwd: '/w/website', state: 'waiting_input', branch: 'feat/WEB-18-homepage' }),
  session('milo', { name: 'Milo', project: 'website', cwd: '/w/website', state: 'working', branch: 'fix/WEB-18-mobile-layout' }),
  session('echo', { name: 'Echo', project: 'ledge', cwd: '/w/ledge', state: 'working', branch: 'test/LEDGE-42-notifications' }),
  session('rio', { name: 'Rio', project: 'website', cwd: '/w/website', state: 'working', branch: 'feat/WEB-18-accessibility' })
];

/** The Atelier tab in front: the IDE opens on it (lot 12b); a test that moved elsewhere comes back from the activity bar. */
export async function openAtelier(page: Page): Promise<void> {
  // The IDE's chunk loads on the first visit: under a parallel run it can take more than the default 5 s.
  await page.locator('.ide').waitFor({ timeout: 20_000 });
  const atelier = page.locator('.ide-atelier');
  if (!(await atelier.isVisible())) await page.getByRole('navigation', { name: /^(Activity bar|Barre d’activité)$/ }).getByRole('button', { name: /^(Atelier \(tab\)|Atelier \(onglet\))$/ }).click();
  await atelier.waitFor();
}
