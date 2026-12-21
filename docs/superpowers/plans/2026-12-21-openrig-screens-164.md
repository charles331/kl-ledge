# OpenRig screens: Topologie, Spécifications, Infrastructure (#164) — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Reorganise Desktop's OpenRig page into Missions · Topologie · Spécifications · Infrastructure, with the
OpenRig settings moved to Réglages, replacing the six sections Vue d'ensemble, Rigs, Rôles, Machines, Daemon, Sortie.

**Architecture:** The daemon gains three reads — the whole topology (all rigs' graphs + open queue flows + receiver),
a spec's YAML, and an infrastructure report — and three actions: a checked seat stop, a spec duplicate, and the OpenRig
update (backup, install, restart) run only on the owner's yes. Desktop replaces its section list, maps the old section
ids to the new screens, and builds one component folder per screen; Missions is #162's board.

**Tech Stack:** TypeScript, zod, vitest, React + SVG, Playwright. OpenRig ≥ 0.8.1 for the checked seat stop
(`/api/seat/stop-precondition`), older versions degrade as stated below.

**Spec:** `docs/mockups/ledge-openrig-screens.html` (sections 0–3, decisions E1–E4), issue kl-ledge/ledge#164.
Owner decisions (2026-12-21): E1 five screens; E2 Topologie opens on « Équipes », « Flux » by toggle; E3 Spécifications
reads, duplicates, launches and opens the file in the external editor — **no YAML editor in Ledge**; E4 Ledge **proposes**
the OpenRig update (backup + install + restart) and runs it on the owner's yes. E5 (the daemon's own systemd unit) is
issue #161, not this plan: the Supervision card only reads and reports here.
Depends on #162 (Missions screen, `GateStatus`) and #163 (`receiver`, `coordinator`). OpenRig references (0.8.1):
`daemon/docs/reference/checked-seat-stop.md`, `whats-new.md` (upgrade procedure).

## Global Constraints

- Nothing that stops or starts an agent runs without a confirmation that lists what it cuts (the seats and the open
  rows they hold). Safe actions (open terminal, write, capture) need none.
- Old section ids stay readable: `overview → missions`, `rigs → topology`, `roles → specs` (tab Rôles),
  `machines | daemon | output → infra`. Persisted nav state and palette commands keep working.
- New wire fields/messages are optional, gated by capability `daemon.openrigScreens`; against an older daemon the
  screens show what `openrig.status`, `openrig.graph` and `openrig.specs` already give, and hide the rest.
- `rig` without proxy and without colour vars; `npm` for the update keeps the proxy (it needs the network) and is the
  `npm` next to the `rig` binary that runs (`dirname(findRig())`), so the install lands in the prefix the daemon runs.
- The update never runs while `rig daemon stop` has not printed `Daemon stopped`; the database copy is
  `<db.path>.before-<version>-<UTC stamp>` (+ `-wal`), never overwritten.
- Copy fixed by the mockup: « Missions », « Topologie », « Spécifications », « Infrastructure », « Réglages OpenRig »;
  « Équipes | Flux »; « Chercher un siège, un rig… »; « Toutes les machines »; « Gérer le siège »; « Terminal »,
  « Écrire », « Capturer »; « Dupliquer », « Modifier », « Lancer… »; tabs « Composition », « YAML », « Rôles », « Vérifier »;
  « Copier le rapport », « Journal du daemon »; card titles « Supervision », « Daemon », « Coordinateur », « Passerelle »,
  « tmux », « Machines », « Santé », « Usage », « Mises à jour et sauvegardes ».
- Phone and TUI are not in this plan.
- Tests: `pnpm --filter @ledge/protocol test`, `pnpm --filter @paradow/ledge test -- <file>`, `pnpm --filter @ledge/fleet test`,
  `pnpm --filter desktop test -- <file>`, `pnpm typecheck`. One heavy suite at a time.

## Review Focus

- A machine whose OpenRig daemon is down or unreachable: Topologie keeps its zone greyed with the last known rigs,
  Infrastructure puts Daemon first with « Démarrer » (Tasks 2, 5, 7).
- A seat that is in no running rig's spec (launched by hand) or a spec member that is not running: the seat still
  appears (Équipes puts it in an « Hors spec » frame), the member appears greyed (Tasks 2, 5).
- The update fails after the daemon stopped (npm error, proxy): the result says the daemon is stopped, where the DB
  copy is, and offers « Démarrer » with the old version (Task 3).
- `rig seat stop` answers `selection_changed` or `stop_uncertain`: the panel says how far it got (`stopPhase`) instead
  of « arrêté » (Task 2).
- Duplicating to a name that already exists in `~/.openrig/specs`: refused with the name, nothing overwritten (Task 2).

---

### Task 1: Protocol — topology, spec YAML and duplicate, infrastructure, seat stop, update

**Files:**
- Modify: `packages/protocol/src/openrig.ts` (near `RigGraphSchema` l.135-147, `RigSpecSchema` l.276-289, `OpenRigActionUnion` l.71-101, `rigCommands` l.216-252), `packages/protocol/src/messages.ts` (unions, capability l.146)
- Test: `packages/protocol/test/openrigScreens.test.ts` (new)

**Interfaces — Produces:**
- `TopologySchema = { rigs: { name: string; state: 'running'|'stopped'|'partial'; spec?: string; pods: { id: string; label?: string; seats: TopoSeat[] }[]; links: { from: string; to: string; kind: string }[] }[]; flows: { from: string; to: string; count: number }[]; receiver?: string; person: string; escalations: string[] /* seats with an open row to the person */ }`
  with `TopoSeat = { logicalId; session?: string; role?: string; runtime: string; model?: string | null; activity: 'working'|'waiting'|'stalled'|'idle'|'stopped'|'unknown'; context?: number /* 0..1 */; open: number; waitsForYou: boolean; inSpec: boolean }`.
- `openrig.topology {requestId, machineId?}` → `openrig.topologyState {requestId, machineId?, topology?, error?}`.
- `RigSpec.source` accepts `'repo'` in addition (`z.enum([...]).or(z.string())` read leniently, so an older Desktop keeps parsing).
- `openrig.spec.read {requestId, machineId?, name}` → `openrig.specText {requestId, ok, name, path?, source?, yaml?, error?}` (yaml ≤ 256 KiB).
- `openrig.spec.duplicate {requestId, machineId?, name, as: RigName}` → `openrig.specDuplicated {requestId, ok, path?, error?: 'exists'|'not_found'|string}`.
- `InfraSchema = { daemon: { state: RigDaemonState; version?; address?; since?; loopLagMs?; node?: string; nodeTested?: boolean }; supervision: { cgroup?: string; inLedgeGroup?: boolean; unit?: 'active'|'inactive'|'absent' }; coordinator?: OpenRigState['coordinator'] & { receiver?: string }; gateway?: GateStatus & { participants: { id: string; name: string; isDefault: boolean }[] }; tmux?: { server: string; sessions: number }; machines: { id: string; name: string; reachable: boolean }[]; health: { findings: { severity: 'info'|'warning'|'critical'; summary: string }[]; stuck: number; pendingWakes: number }; usage: { seat: string; tokens: number }[]; update: { current?: string; latest?: string; lastBackup?: string }; stale?: { daemonJson: string } }`.
- `openrig.infra {requestId, machineId?}` → `openrig.infraState {requestId, machineId?, infra?, at, error?}`.
- Actions: `{ kind: 'seat.stop'; seat: RigSeatName; reason?: string }`, `{ kind: 'daemon.archiveStale' }`, `{ kind: 'openrig.update'; version: string /* semver */ }`. `rigCommands` returns `[]` for all three (the daemon plans them); add `seat.stop` and `openrig.update` to `rigActNeedsCheck`.
- `OpenRigDone.stopPhase?: 'none'|'detach_attempted'|'detached'|'kill_attempted'`, `OpenRigDone.backup?: string`.

- [ ] **Step 1: Write the failing tests** — round-trips; `openrig.update` rejects `version: '../x'`; a `RigSpec` with `source: 'repo'` and one with an unknown source both parse; capability flag optional.
- [ ] **Step 2: Run** `pnpm --filter @ledge/protocol test -- openrigScreens` — Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** protocol tests and typecheck — Expected: PASS.
- [ ] **Step 5: Commit** `feat(protocol): OpenRig topology, spec text, infrastructure and seat stop (#164)`

### Task 2: Daemon — topology, checked seat stop, spec read and duplicate

**Files:**
- Modify: `packages/ledge/src/daemon/openrig.ts` (`graph()` cache l.~500, `specs()` l.422, `act()` l.366), `packages/ledge/src/daemon/server.ts` (handlers, capability)
- Test: `packages/ledge/test/openrig-topology.test.ts` (new), `packages/ledge/test/openrig.test.ts` (extend)

**Interfaces:**
- Consumes: `graph(rig)` (existing, 5 s cache), `/api/queue/list?state=pending,in-progress,blocked` (as `openrigMissions` reads it), `state.receiver`.
- Produces: `topology(): Promise<Topology>`; `specText(name)`; `duplicateSpec(name, as)`; `act({kind:'seat.stop'})`.

Rules: seats come from each rig's graph; a running node absent from every graph goes in a pseudo-rig frame named `""`
with `inSpec: false`; `activity` maps OpenRig's `agentActivity`/`stopped`/`needsAttention` and the #162 stalled rule
(idle ≥ 15 min with open work → `stalled`); `context` from the matching Ledge session (as `ide/rigs/model.ts:36` does,
moved daemon-side); `open`/`waitsForYou` from open rows by destination (`waitsForYou` = the seat has a row blocked on an
ask to the person); `flows` = open rows grouped by (source, destination), person rows included; `escalations` = sources of
open rows to `ledge@external`. Seat stop: `GET /api/seat/stop-precondition/<seat>` then `POST /api/seat/stop/<seat>
{expected, reason, operator:'ledge@external'}`; a 404 on the precondition (OpenRig < 0.8.1) → `rig seat stop <seat>
--reason <reason>` if the CLI has it, else error `unsupported`. Spec text: the path from `rig specs show <name> --json`
(or `specPathOf`), read ≤ 256 KiB, `source: 'repo'` when the path is inside a running rig's root that is a git checkout.
Duplicate: refuse `exists` if `~/.openrig/specs/<as>.yaml` exists; copy the YAML rewriting only the top-level `name:`;
`rig specs add <path> --json`.

- [ ] **Step 1: Write the failing tests** — two rigs + a hand-launched seat → three frames, the third `inSpec: false`; flows counted; a seat idle 15 min holding a row → `stalled`; `escalations` lists the seat with a row to `ledge@external`; seat stop sends `expected` unchanged and maps `409 selection_changed` with `stopPhase:'detached'` to `ok:false, stopPhase:'detached'`; precondition 404 falls back to the CLI; spec read returns YAML and refuses > 256 KiB with `too_large`; duplicate writes the new name, runs `specs add`, refuses `exists` without touching the file.
- [ ] **Step 2: Run** `pnpm --filter @paradow/ledge test -- openrig-topology openrig.test` — Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** — Expected: PASS.
- [ ] **Step 5: Commit** `feat(daemon): OpenRig topology, checked seat stop and spec duplicate (#164)`

### Task 3: Daemon — `openrigInfra.ts`: the infrastructure report and the OpenRig update

**Files:**
- Create: `packages/ledge/src/daemon/openrigInfra.ts`
- Modify: `packages/ledge/src/daemon/server.ts`, `packages/ledge/src/daemon/openrig.ts` (`act()` routes `daemon.archiveStale` and `openrig.update` here)
- Test: `packages/ledge/test/openrig-infra.test.ts` (new)

**Interfaces:**
- Produces: `createInfra(deps: { state; run: RigRun; http: RigHttp; gate?: GateService; readFile; exec: (cmd: string, args: string[], o: { env; timeout }) => Promise<{code; stdout; stderr}>; now? }): { read(): Promise<Infra>; update(version: string): Promise<ActResult & { backup?: string }>; archiveStale(): Promise<ActResult> }`.

Sources, each optional (a failing source leaves its card « indisponible », never the whole report): `/healthz` (version,
`eventLoop` lag, `stuckSweep`, `wakeLadder`, terminals); `daemon.json` in OpenRig's home (pid, start, node path; stale when
its pid is not alive → `stale.daemonJson`); `/proc/<pid>/cgroup` (`inLedgeGroup` when it contains `ledge-daemon.service`);
`systemctl --user is-active openrig-daemon` (`absent` on « could not be found »); `rig health --instance --json`;
`rig usage top --json`; `rig host ls --json` (or the subcommand that lists hosts in that version); `rig gateway participants --json`
and `rig gateway default --json`; tmux server from `rig config get terminal.tmux_server` and `tmux -L <server> ls`;
`npm view @openrig/cli version` cached 6 h; `node --version` of the daemon's node (`nodeTested` false for a major above 24).
Update, in order, stopping at the first failure and saying where it stopped: `rig config get db.path`; `rig daemon stop`
(must print `Daemon stopped`, else stop with `not_clean`); copy DB and `-wal` to the backup name (refuse if it exists);
`npm install -g @openrig/cli@<version>` with the proxy kept; `rig daemon start` with `--no-kernel` when the receiver is
the coordinator (#163). When `openrig-daemon.service` is active (#161 shipped), stop/start go through
`systemctl --user stop|start openrig-daemon` instead. Archive stale: move `daemon.json` to `daemon.json.stale-<stamp>`
only when its pid is not alive.

- [ ] **Step 1: Write the failing tests** — each source failing alone leaves the others; `inLedgeGroup` true on a cgroup line with `ledge-daemon.service`; latest version cached 6 h; update happy path call order; update stops on a stop output that is not `Daemon stopped` and runs no `cp`/`npm`; npm failure after stop returns `ok:false`, `backup` path, `error` naming `npm`; backup name collision refused; the env given to `npm` keeps `https_proxy`, the env given to `rig` has none; archive refuses while the pid is alive.
- [ ] **Step 2: Run** `pnpm --filter @paradow/ledge test -- openrig-infra` — Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** — Expected: PASS.
- [ ] **Step 5: Commit** `feat(daemon): OpenRig infrastructure report and update on request (#164)`

### Task 4: Desktop — five screens, old ids mapped, Réglages OpenRig

**Files:**
- Modify: `apps/desktop/src/nav/state.ts:13-14,26,58` (`OPENRIG_SECTIONS = ['missions','topology','specs','infra']`, `normalizeOpenRigSection(s: string): OpenRigSection`), `App.tsx:461,1257`, `ide/palette/rigCommands.ts:9-26`, `ide/openrig/model.ts:10` (`navCounts`), `ide/openrig/OpenRigView.tsx:89-133`
- Create: `apps/desktop/src/settings/OpenRig.tsx` (Réglages › OpenRig: today's `sections/Daemon.tsx` prefs form — au démarrage, permissions, avant l'arrêt — and the coordinator's runtime/model from #163), register it in `settings/screens.ts`
- Modify: i18n `t.ide.openrigPage.sections` (fr/en), settings catalogue
- Test: `apps/desktop/test/nav-state.test.ts`, `test/ide/openrig-view.test.tsx`, `test/ide/openrig-prefs.test.ts`

- [ ] **Step 1: Write the failing tests** — `normalizeOpenRigSection('rigs') === 'topology'`, `('roles') === 'specs'`, `('daemon') === 'infra'`, unknown → `'missions'`; a persisted nav state with `section:'overview'` opens Missions; the rail lists the four screens + « Réglages OpenRig » which opens Settings › OpenRig; the palette offers the four screens; prefs saved from Settings are the same `ledge.ide.daemonPrefs` entries.
- [ ] **Step 2: Run** the three files — Expected: FAIL.
- [ ] **Step 3: Implement**; Missions renders #162's `Board`; the three other screens render placeholders filled by Tasks 5–7 (each task replaces its placeholder).
- [ ] **Step 4: Run** — Expected: PASS; `pnpm --filter desktop typecheck`.
- [ ] **Step 5: Commit** `feat(desktop): OpenRig page in five screens, settings in Réglages (#164)`

### Task 5: Desktop — Topologie

**Files:**
- Create: `apps/desktop/src/ide/openrig/topology/Topology.tsx`, `layout.ts`, `SeatPanel.tsx`, `ManageSeat.tsx`; `styles/openrig-topology.css`
- Modify: `packages/fleet/src/openrig.ts` (`useOpenRigTopology(client, machine)`), `packages/fleet/src/fleet.ts` (routing)
- Test: `apps/desktop/test/ide/openrig-topology-layout.test.ts`, `test/ide/openrig-topology.test.tsx`

**Interfaces:**
- Consumes: Task 2 topology; `openSessionTerminal` (`session/terminal.ts:9`), `session.message` (write), the read-only capture tab (`App.tsx:1039`); actions `seat.set` (model), `rig.start {fresh:[logicalId]}` (relaunch fresh), `seat.stop`; the confirm from `ide/rigs/RigConfirm.tsx`.
- Produces: `layoutTopology(t: Topology[], view: 'teams'|'flow', filter: { machine?: string; query?: string }): { zones: Zone[]; frames: Frame[]; nodes: Node[]; edges: Edge[]; width: number; height: number }` — pure, deterministic: one dashed zone per machine; coordinator node on top centred, linked to each team lead (the pod member with `delegates_to` edges, else the first); one frame per rig (greyed when stopped, kept in place); the person `ledge` at the bottom, dashed edges from `escalations`; `teams` edges from spec links, `flow` edges from `flows` with stroke width `1 + log2(count)`.

Seat panel (from the mockup): header (role, seat, runtime CC/CX, model), alert line when `stalled` or paused, tools « Terminal » / « Écrire » / « Capturer », four boxes (activité, contexte, lignes ouvertes, modèle), the work it holds (its #162 cards, click opens the card's drawer), « Gérer le siège » menu: « Changer de modèle », « Relancer à neuf », « Arrêter », each confirming with the rows it holds. From a Flux edge, a click opens the Missions card for those rows.

- [ ] **Step 1: Write the failing tests** — layout: coordinator above every frame, person below, stopped rig frame present and greyed, flow edge width grows with count, search filters to matching seats and their frames, machine filter; component: default view « Équipes »; clicking a seat opens the panel; « Arrêter » confirms with the held rows then sends `seat.stop`; `stopPhase` other than `none` is shown in the panel; an older daemon (no topology) shows the single-rig `RigTopology` per rig as today.
- [ ] **Step 2: Run** — Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** tests and typecheck; e2e screenshot of Topologie (Équipes, Flux, seat panel, manage menu) light and dark, zoomed, compared to the mockup — Expected: PASS and matching.
- [ ] **Step 5: Commit** `feat(desktop): OpenRig topology across machines and rigs (#164)`

### Task 6: Desktop — Spécifications

**Files:**
- Create: `apps/desktop/src/ide/openrig/specs/Specs.tsx`, `Composition.tsx`, `drift.ts`; `styles/openrig-specs.css`
- Modify: `packages/fleet/src/openrig.ts` (`readSpecText`, `duplicateSpec`); reuse `openrig/roles/RolesView.tsx` as the « Rôles » tab; reuse the launch dialog (`ide/launch-rig/RigLaunchModal.tsx`) for « Lancer… » and its plan step for « Vérifier »
- Test: `apps/desktop/test/ide/openrig-specs.test.tsx`, `test/ide/openrig-spec-drift.test.ts`

**Interfaces:**
- Produces: `specDrift(spec: RigSpec, rig: Rig | undefined): { member: string; field: 'runtime'|'model'|'missing'; spec: string; running: string }[]` (empty when the rig does not run).

Screen: list with search « Chercher une spec, un agent… », header « Specs », source tag (OpenRig / bibliothèque / dépôt), footer counts; the selected spec's header with « Dupliquer » (asks the new name; a builtin spec shows only « Dupliquer » before « Modifier »), « Modifier » (opens the file in the external editor through the existing open-in-editor command used for project files; disabled for builtins), « Lancer… » (launch dialog, which already shows `rig up --plan` and needs a yes); tabs Composition (one frame per pod, one card per member: runtime, model, policy, folder, role summary; drift lines such as « dev2 tourne sur Sonnet, la spec dit Opus »), YAML (read-only, monospace, from `openrig.spec.read`), Rôles (RolesView filtered to the spec's agents), Vérifier (runs the plan and shows errors/warnings).

- [ ] **Step 1: Write the failing tests** — `specDrift` model and runtime mismatch, missing member, none when stopped; a builtin spec has no enabled « Modifier »; « Dupliquer » with an existing name shows the `exists` error; YAML tab shows the text; « Lancer… » opens the launch dialog with the spec selected.
- [ ] **Step 2: Run** — Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** tests, typecheck, screenshots (each tab, a drift, the duplicate dialog) light and dark — Expected: PASS and matching.
- [ ] **Step 5: Commit** `feat(desktop): OpenRig specifications screen (#164)`

### Task 7: Desktop — Infrastructure

**Files:**
- Create: `apps/desktop/src/ide/openrig/infra/Infra.tsx`, `cards.tsx`, `order.ts`, `report.ts`; `styles/openrig-infra.css`
- Modify: `packages/fleet/src/openrig.ts` (`useOpenRigInfra(client, machine)` refreshing every 10 s while visible); move the Machines section's content (`sections/Machines.tsx`) into the Machines card and the Sortie list (`ide/OutputView` over `RigOutputEntry[]`) behind « Journal du daemon »
- Test: `apps/desktop/test/ide/openrig-infra.test.tsx`, `test/ide/openrig-infra-order.test.ts`

**Interfaces:**
- Produces: `orderCards(i: Infra): { id: InfraCardId; tone: 'action'|'warn'|'ok'|'unknown' }[]` — `action` first (daemon not running, stale daemon.json, `inLedgeGroup`, gate not ready, critical health finding, coordinator stopped while receiver), then `warn` (update available, `nodeTested === false`, warnings), then `ok`, `unknown` last; stable inside a tone in the mockup's card order. `reportText(i: Infra): string` for « Copier le rapport » (no token, no path under `~/.ledge/openrig`).

Cards: Supervision (cgroup and whether stopping Ledge would kill the daemon; « voir #161 » as the fix, no button here), Daemon (version, address, since, loop, Node; Démarrer / Arrêter / Redémarrer with the existing confirm listing what it cuts, with or without team resume from the Réglages prefs; « Archiver » for a stale daemon.json), Coordinateur (#163 state, receiver), Passerelle (#162 gate status, default person, participants), tmux (server, sessions), Machines (paired, reachable), Santé (findings, stuck seats, pending wakes), Usage (top seats by tokens), Mises à jour et sauvegardes (current vs latest; « Mettre à jour vers x.y.z » opens a confirm that lists the steps — arrêt du daemon, copie de la base, installation, redémarrage — and what stops; after it, the backup path; on failure, the step and « Démarrer »). Header « Infrastructure · <machine> · N point(s) à régler », footer with version, pid, sources and « relu il y a N s ».

- [ ] **Step 1: Write the failing tests** — `orderCards` puts a stopped daemon first and an update before ok cards; « N points à régler » counts `action`+`warn`; the update confirm lists the four steps and sends `openrig.update` with `latest`; a failed update shows the step and « Démarrer »; `reportText` has no token-looking value.
- [ ] **Step 2: Run** — Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** tests, typecheck, screenshots (calm, one action, update confirm, update failed) light and dark — Expected: PASS and matching.
- [ ] **Step 5: Commit** `feat(desktop): OpenRig infrastructure screen and update on request (#164)`

### Task 8: e2e, « What's up ? » clip, full check

**Files:**
- Modify: `apps/desktop/e2e/ide-openrig.spec.ts` (headings and nav), `e2e/openrig.spec.ts`, `e2e/daemon.ts:43` (fake answers for `openrig.topology`, `openrig.spec.read`, `openrig.infra`), `e2e/openrig-fixtures.ts`
- Create: `docs/whats-up/<next version>/openrig-screens.spec.ts`, clip, poster; `whats-up.json`

- [ ] **Step 1:** Update the e2e specs to the new screens; record the clip (story: Topologie in Équipes then Flux, a seat's panel; Spécifications with a drift; Infrastructure proposing the update), French captions, fake daemon only.
- [ ] **Step 2: Run** `pnpm --filter desktop exec playwright test e2e/ide-openrig.spec.ts e2e/openrig.spec.ts`, then `pnpm typecheck` and one at a time `pnpm --filter @ledge/protocol test`, `pnpm --filter @paradow/ledge test`, `pnpm --filter @ledge/fleet test`, `pnpm --filter desktop test` — Expected: PASS.
- [ ] **Step 3: Commit** `test(desktop): OpenRig screens e2e and What's up clip (#164)`

Real check with the owner after merge: Infrastructure on this machine reads « Supervision » red until #161 ships, and
proposes the next OpenRig release when there is one; the update runs only on the owner's yes.
