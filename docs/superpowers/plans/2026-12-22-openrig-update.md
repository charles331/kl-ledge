# OpenRig's Update and Backups Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Ledge says when a new OpenRig exists, installs it on a yes with a checked backup first, and can put the old version and its data back.

**Architecture:** The daemon owns everything: `openrigPackage.ts` (which OpenRig, npm), `openrigBackups.ts` (copies and their return), `openrigUpdate.ts` (the journalled steps, their recovery, the daily check). One message family behind the capability `openrigUpdate`; progress is pushed. Desktop draws the card, the dialogs and the setting on lot 1's Infrastructure.

**Tech Stack:** TypeScript, zod, Node ≥22.13 (`node:sqlite`), systemd user units, React 19, vitest, Playwright.

**Spec:** `docs/superpowers/specs/2026-12-22-openrig-update-design.md`. Mockup: `docs/mockups/ledge-openrig-screens-complete.html`, states `infra-maj`, `infra-maj-oui`, `infra-maj-cours`, `infra-maj-echec`, `infra-maj-retour`, `infra-sauvegardes`, `infra-calme`, `infra-arrete`, `set-page`.

## Global Constraints

- Never start, stop or update the real OpenRig, a seat or the installed Ledge daemon; never write under the real `~/.openrig` or `~/.ledge`. Tests use temporary folders and fakes; tmux only with `-L <name>`.
- One heavy suite at a time (full vitest, Playwright, build), and tell Otto first (`ledge send Otto "…"`). Single test files are fine.
- Not touched: `ide/openrig/missions/*`, `openrig-board.css`, the `missions` i18n block, `openrigBoard.ts`, `openrigRequests.ts`, `protocol/src/openrig.ts`. Changes to `server.ts` stay small.
- French text is the mockup's, word for word; both languages in `i18n/{fr,en}.ts`.
- « Non vérifié » when the registry did not answer; never « à jour ».
- Processes are `execFile`/`spawn` with a list of arguments, no shell. npm's output passes `redactNetwork` before it is kept, sent or logged. Backup folders are 0700, files 0600.
- Older peers: every new field is optional, an unknown step or reason is tolerated. A daemon without the capability shows no card.
- Database copies run off the main thread.
- Commits in English, `type(scope): summary (#164)`, with the model's co-author trailer.

## Review Focus

- The PC restarts between the stop and the end of the install: systemd must not start OpenRig on a half-installed package (Task 3).
- OpenRig was already stopped when the owner asks for the update: it is updated, then started, and a failure leaves it as it was (Task 3).
- A second Desktop opens during the update, or the first one reloads: it shows the current step, not a button (Task 5).
- The disk fills up while the database is copied: the partial backup is removed and never listed as good (Task 2).
- The registry answers with an older version than the installed one, or a pre-release: nothing is offered (Task 1).

---

### Task 1: The package and its versions

**Files:**
- Create: `packages/ledge/src/daemon/openrigPackage.ts`
- Test: `packages/ledge/test/openrig-package.test.ts`

**Interfaces:**
- Consumes: `npmEnv`, `redactNetwork`, `errorLine` (`update/run-update.ts`); `Exec`, `ExecResult`, `cleanRigEnv` (`daemon/openrigService.ts`).
- Produces:
```ts
export const OPENRIG_PACKAGE = '@openrig/cli';
export interface OpenRigInstall { version: string; packageDir: string; prefix: string; node: string; npm: string }
export type InstallRefusal = 'not_installed' | 'not_npm' | 'not_writable' | 'windows';
export interface OpenRigPackage {
  /** The install `rig` leads to by its real path. `command`: what to run by hand when Ledge cannot. */
  locate(): Promise<OpenRigInstall | { refused: InstallRefusal; version?: string; command?: string }>;
  /** The registry's `latest`; null when npm did not answer. */
  latest(at: OpenRigInstall): Promise<string | null>;
  /** Installs `version` in `dir`, runs its `--version`, copies the current package to `<dir>/previous`. */
  prepare(at: OpenRigInstall, version: string, dir: string): Promise<{ ok: true } | { ok: false; detail: string }>;
  /** `npm i -g --offline`-first from what `prepare` cached, in its own systemd scope named `scope` when systemd answers. */
  install(at: OpenRigInstall, version: string, scope: string): Promise<{ ok: true } | { ok: false; detail: string }>;
  /** Replaces the package folder by `<dir>/previous` (rename aside, rename in, then remove the aside) and checks `rig --version`. */
  putBack(at: OpenRigInstall, dir: string): Promise<{ ok: true } | { ok: false; detail: string }>;
  /** Ends an npm left by a dead Ledge. */
  endScope(scope: string): Promise<void>;
}
export function createOpenRigPackage(deps: { env(): Promise<NodeJS.ProcessEnv>; findRig(env: NodeJS.ProcessEnv): string | null; exec?: Exec; platform?: NodeJS.Platform }): OpenRigPackage;
/** Whether `latest` is to be offered over `installed`: a strictly newer release, never a pre-release. */
export function isNewer(latest: string | null, installed: string): boolean;
```

- [ ] **Step 1: Failing tests** with a temporary npm prefix (`bin/rig` → `../lib/node_modules/@openrig/cli/dist/bin-wrapper.js`) and a fake `Exec`: `locate` gives version, prefix, and the npm beside that prefix's Node; a `rig` whose real path is not under `<prefix>/lib/node_modules/@openrig/cli` → `not_npm` with the version and a command; a read-only `lib/node_modules/@openrig` → `not_writable`; no `rig` → `not_installed`; `win32` → `windows`. `latest` passes the proxy variables on, returns null on exit ≠ 0, on a timeout and on text that is not a version. `isNewer('0.8.3','0.8.1')` true; `('0.8.1','0.8.3')`, `('0.9.0-rc.1','0.8.3')`, `(null,'0.8.1')`, `('0.10.0','0.9.0')` → false, false, false, true. `prepare` fails with npm's line, the proxy's address removed, when npm fails, and when the trial prints another version. `putBack` restores the byte-identical folder, and leaves the current one in place when `previous` is missing.
- [ ] **Step 2:** `pnpm --filter @paradow/ledge exec vitest run test/openrig-package.test.ts` → FAIL (module missing).
- [ ] **Step 3:** Implement. `prepare` uses `npm install --prefix <dir>/next --no-audit --no-fund @openrig/cli@<v>`, run with the install's own Node; `install` uses `npm i -g --prefer-offline --prefix <prefix>`.
- [ ] **Step 4:** Same command → PASS; `pnpm --filter @paradow/ledge typecheck`.
- [ ] **Step 5:** Commit `feat(openrig): find OpenRig's npm package, its latest version, and swap it (#164)`.

### Task 2: Backups

**Files:**
- Create: `packages/ledge/src/daemon/openrigBackups.ts`, `packages/ledge/src/daemon/sqliteCopyWorker.ts` (a worker, built by tsup the way the attachments' reducer worker is)
- Modify: `packages/ledge/tsup.config.ts` when the worker needs an entry
- Test: `packages/ledge/test/openrig-backups.test.ts`

**Interfaces:**
- Produces:
```ts
export interface BackupEntry { id: string; at: number; bytes: number; by: 'ledge' | 'hand' | 'aside'; from?: string; to?: string; deletable: boolean }
export interface OpenRigBackups {
  list(): Promise<BackupEntry[]>;                       // newest first
  make(o: { from?: string; to?: string }): Promise<{ ok: true; id: string } | { ok: false; reason: 'no_database' | 'no_space' | 'not_whole' | 'failed' }>;
  /** Puts `id` back; what it replaces becomes an `aside` entry. Each move goes through `journal` before it is made; run again with the same journal, it finishes. */
  restore(id: string, journal: MoveJournal): Promise<{ ok: true } | { ok: false; reason: 'not_found' | 'not_ledge' | 'failed' }>;
  remove(id: string): Promise<'removed' | 'not_found' | 'kept'>;
  /** The folder of `id`, for the PC that holds it. */ folder(id: string): Promise<string | null>;
  freeBytes(): Promise<number>;
}
export interface MoveJournal { read(): Promise<Array<{ from: string; to: string }>>; plan(moves: Array<{ from: string; to: string }>): Promise<void> }
export function createOpenRigBackups(deps: { openrigHome: string; keep?: () => Promise<string | null>; now?: () => number }): OpenRigBackups;
```
A Ledge backup is `backups/ledge-<YYYYMMDD-HHMMSS>/` with `openrig.sqlite`, `studio/`, `plugins/`, `ledge.json` (`{from,to,at,bytes}`), written as `….partial` then renamed. An aside is `backups/ledge-aside-<date>/`. `keep` names the backup of an unfinished update (`kept`).

- [ ] **Step 1: Failing tests** on a real SQLite database in WAL mode, a connection left open, rows only in the `-wal`: the copy holds every row, `integrity_check` is `ok`, the source files' bytes are unchanged; database path read from `daemon.json`'s `db`, else `openrig.sqlite`; modes 0700/0600; Node without `backup()` (injected) goes through `VACUUM INTO`; a failure half-way leaves no entry and no `.partial`; a symbolic link in `studio/` is copied as a link, never followed. `list` finds `openrig.sqlite.before-*` and `backups/openrig-before-*` with their `-wal` counted, `by: 'hand'`. An id with `/` or `..` → `not_found`. `remove` deletes only that folder; `kept` for the unfinished update's. `restore` moves database, `-wal`, `-shm`, `studio`, `plugins` together, leaves no old `-wal` beside the restored database, creates the `aside`; interrupted after each move in turn, a second `restore` with the same journal ends in the same state; a `hand` backup → `not_ledge`.
- [ ] **Step 2:** `pnpm --filter @paradow/ledge exec vitest run test/openrig-backups.test.ts` → FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** PASS, typecheck, then `pnpm --filter @paradow/ledge build` and a one-off run of the built worker (tell Otto before the build).
- [ ] **Step 5:** Commit `feat(openrig): whole, checked backups of OpenRig's data, and their return (#164)`.

### Task 3: The update, its recovery and the daily check

**Files:**
- Create: `packages/protocol/src/openrigUpdate.ts` (types and schemas used by the daemon; the messages come in Task 4), `packages/ledge/src/daemon/openrigUpdate.ts`
- Modify: `packages/ledge/src/daemon/openrigService.ts` (unit condition, `openrigFiles().updating`), `packages/ledge/src/daemon/openrig.ts` (`exclusive`), `packages/ledge/src/update/run-update.ts` (refusal), `packages/protocol/src/index.ts`
- Test: `packages/ledge/test/openrig-update.test.ts`, `packages/ledge/test/openrig-service.test.ts`, the updater's existing test file

**Interfaces:**
- Consumes: Tasks 1 and 2; `DaemonControl`.
- Produces:
```ts
// protocol
export const OPENRIG_UPDATE_STEPS = ['prepare', 'stop', 'backup', 'install', 'start'] as const;
export const OpenRigUpdateRunSchema // { from, to, startedAt, phase: 'running'|'done'|'failed'|'start_failed'|'returning'|'returned'|'stuck',
//   steps: Array<{ id: string; state: 'waiting'|'running'|'done'|'failed'; ms?: number; detail?: string }>, reason?: string, backupId?: string, output?: string }
export const OpenRigUpdateViewSchema // { installed?, running?, latest?, checkedAt?, checkFailed?, notify: boolean, refused?, command?,
//   backups: BackupEntry[], bytes: number, run?: OpenRigUpdateRun }
// daemon
export interface OpenRigUpdater {
  view(): Promise<OpenRigUpdateView>; check(): Promise<OpenRigUpdateView>; setNotify(on: boolean): Promise<void>;
  start(o: { to: string; start: DaemonStart }): Promise<'started' | 'busy' | 'refused'>;   // DaemonStart = the `daemon.start` OpenRigAction
  retryStart(): Promise<'started' | 'busy' | 'refused'>; comeBack(): Promise<'started' | 'busy' | 'refused'>;
  backup(): Promise<…make's answer | 'busy'>; removeBackup(id: string): Promise<'removed' | 'not_found' | 'kept' | 'busy'>;
  recover(): Promise<void>; running(): boolean; onChange(l: (v: OpenRigUpdateView) => void): () => void; close(): void;
}
export function createOpenRigUpdater(deps: OpenRigUpdaterDeps): OpenRigUpdater;
// openrig.ts, on OpenRig: runs `work` under the lock every action takes; null when an action runs.
exclusive<T>(work: () => Promise<T>): Promise<T | null>;
```
Constants: `START_WAIT_MS = 240_000`, `MIN_FREE_BYTES = 500 * 1024 * 1024`, `CHECK_EVERY_MS = 24 * 3600_000`. Files under `~/.ledge/openrig/`: `update.json` (the run, written and synced before each step), `updating` (empty marker), `update-check.json` (`{latest, checkedAt, notify}`), `update/` (the prepared folder, `previous` kept until the next update).

- [ ] **Step 1: Failing tests, the happy path and the order.** Fakes record calls: `prepare, stop, backup, install, start`; each step is in `update.json` as `running` before its work begins; `updating` exists from just before the stop until just before Ledge's own start; the verdict needs `/healthz` with the target version and a pid other than the former one; exit code 1 of the start with a good `/healthz` is a success; the start sends the owner's `restore`/`noKernel`.
- [ ] **Step 2: Failing tests, the failures.** Prepare fails → OpenRig never stopped, `failed`. Less than `MIN_FREE_BYTES`, not npm, not writable, running version's package differs from `rig`'s → `refused` before anything. The process still lives after the stop → nothing copied, `failed`, OpenRig started again. Backup fails → nothing installed, started again. Install fails → `putBack`, started again, `failed`. No good `/healthz` in 240 s → `start_failed`, the slow process left alone; when it answers later, `done`. `retryStart` from `start_failed`. `comeBack` from `start_failed` only: no process alive, `restore`, `putBack`, start, `returned`; when that start fails, `stuck` and no further attempt. OpenRig stopped beforehand: updated then started; a failure before the start leaves it stopped. A second `start` → `busy`; an action of Infrastructure during the run → `busy`. Something else starts OpenRig meanwhile: stopped once more; twice → `failed` with the old package back.
- [ ] **Step 3: Failing tests, the recovery.** For a run file left at each step, `recover()`: before the stop → temporary folder removed, `failed`; stop, backup or install → the npm scope ended first, package put back, OpenRig started, `failed`; start → checked, `done` or `start_failed`; returning → finished. An unreadable `update.json` is set aside, never guessed; the marker is removed in every end state. The unit's text has `ConditionPathExists=!<home>/.ledge/openrig/updating`.
- [ ] **Step 4: Failing tests, the check.** Once per 24 h across restarts, not when `notify` is false, `check()` always; npm silent → `checkFailed`, the former `latest` kept with its date. Ledge's `update()` and `restart()` answer `busy` while a run is in progress.
- [ ] **Step 5:** Implement; run the three test files → PASS; typecheck.
- [ ] **Step 6:** Commit `feat(openrig): update OpenRig step by step, and recover from any interruption (#164)`.

### Task 4: Messages, server and fleet

**Files:**
- Modify: `packages/protocol/src/openrigUpdate.ts`, `packages/protocol/src/messages.ts`, `packages/ledge/src/daemon/server.ts`, `packages/fleet/src/fleet.ts`, `packages/fleet/package.json`
- Create: `packages/fleet/src/openrigUpdate.ts`
- Test: `packages/protocol/test/openrig-update.test.ts`, `packages/ledge/test/server-openrig-update.test.ts`, `packages/fleet/test/openrig-update.test.tsx`

**Interfaces:**
- Produces: capability `daemon.openrigUpdate`; client → daemon `openrig.update` `{ requestId, machineId?, ask: {kind:'read'|'check'|'retryStart'|'comeBack'|'backup'} | {kind:'start', to, restore, noKernel?} | {kind:'notify', on} | {kind:'removeBackup', id} | {kind:'folder', id} }`; answer `openrig.updateState` `{ requestId, machineId?, view?, result?, folder?, error? }`; push `openrig.updateChanged` `{ machineId?, view }`.
- `useOpenRigUpdate(client, machine | null): { view: OpenRigUpdateView | null; error?: 'offline' | 'outdated' | 'timeout' | 'failed'; ask(a: OpenRigUpdateAsk): Promise<OpenRigUpdateState> }`.

- [ ] **Step 1: Failing tests.** Schemas round-trip and tolerate an unknown phase, step and reason; ids and versions are validated. The server answers only the asker, pushes changes to every trusted front, calls `recover()` at start and `close()` at stop; the phone's gateway does not relay `openrig.update` (the way it treats `openrig.log`). The fleet routes to the right machine, answers `outdated` without the capability, `offline` when closed; a push from machine A never fills machine B; a late answer after a change of machine is dropped; the last view survives a reconnection until the next read.
- [ ] **Step 2:** Run the three files → FAIL. **Step 3:** Implement on the model of `openrig.infra`. **Step 4:** PASS, typecheck of the five packages.
- [ ] **Step 5:** Commit `feat(openrig): the update and the backups on the wire (#164)`.

### Task 5: The card, the dialogs and the setting

**Files:**
- Create: `apps/desktop/src/ide/openrig/infra/updates.tsx` (card and dialogs), `apps/desktop/src/ide/openrig/infra/updateModel.ts`
- Modify: `infra/Infrastructure.tsx`, `infra/model.ts`, `infra/input.ts`, `infra/dialogs.tsx` (npm's output under « Commandes de Ledge »), `OpenRigRail.tsx` (amber dot), `settings/OpenRig.tsx`, `update/daemon.ts` (a `busy` automatic update is sent again once the OpenRig update ends), `i18n/fr.ts`, `i18n/en.ts`, `styles/ide-openrig-infra.css`
- Test: `apps/desktop/test/ide/openrig-update.test.tsx`, `openrig-update-model.test.ts`, `settings-openrig.test.tsx`, the test file of `update/daemon.ts`

**Interfaces:**
- Consumes: `useOpenRigUpdate`; `prefAction(DAEMON, 'start', prefs)` for the start's choice.
- Produces: `updateCardOf(view, state): { place: 'first' | 'last'; kind: 'available' | 'calm' | 'running' | 'attention'; pill: 'available' | 'current' | 'unchecked' }`, `CardId` gains `'updates'`.

- [ ] **Step 1: Failing model tests.** Order: first when a version is available, a run is in progress or a start failed; last otherwise; after Machines when OpenRig is stopped (mockup line 251). « à jour » only with `latest` equal to the installed version and no `checkFailed`; otherwise « non vérifié ». `notify` off: no dot, no first place. Amber dot for available; red for `start_failed` and `stuck`.
- [ ] **Step 2: Failing screen tests.** Each mockup state by its French words; the confirmation gives the number of seats and of those working; « Mettre à jour » sends the machine's start preferences; the five steps with « Télécharger et essayer la 0.8.3 » first; closing the dialog leaves the card on the current step; a front that connects mid-run shows the step; « aucune réponse après 4 min »; « Revenir à » asks again; « Supprimer… » asks; « Ouvrir le dossier » only for this PC; refusals say why and give the command; nothing on a daemon without the capability or on native Windows.
- [ ] **Step 3:** Implement. **Step 4:** The four files PASS; typecheck; `pnpm lint`.
- [ ] **Step 5:** Commit `feat(desktop): OpenRig's update and backups on Infrastructure (#164)`.

### Task 6: Proof, guide and clip

**Files:**
- Modify: `apps/desktop/e2e/daemon.ts`, `apps/desktop/e2e/ide-openrig.spec.ts`, `docs/guides/ledge-guide.md`
- Create: `docs/whats-up/<version>/openrig-update.*` (story: a version is available → confirmation → steps → done; then « Sauvegardes »)

- [ ] **Step 1:** Playwright: one test per state, screenshots dark and light compared by eye with the mockup at the same width; fix what differs.
- [ ] **Step 2:** The trial apart, in the scratchpad: own `OPENRIG_HOME`, port, npm prefix, `HOME` for Ledge's files, and `tmux -L`; the real `@openrig/cli` 0.8.1 → 0.8.3 through `createOpenRigUpdater`; a package that does not answer, then `comeBack`; the process killed at each step, then `recover()`. Write down the measured stop. Never the real unit: the start goes through a control given to the updater.
- [ ] **Step 3:** Replace « environ une minute » if the measure says otherwise. Guide, clip.
- [ ] **Step 4:** Whole suites, one at a time. Commit `docs(openrig): the guide and the clip of OpenRig's update (#164)`.
