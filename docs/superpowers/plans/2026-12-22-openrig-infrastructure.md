# OpenRig › Infrastructure Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** One « Infrastructure » section says whether OpenRig is well on a machine, what is wrong and what to press, also when it is stopped.

**Architecture:** The daemon answers two new requests, `openrig.infra` and `openrig.log`, behind the capability `openrigInfra`; each part of the answer fails alone. The fleet routes them like the board's. Desktop composes the answer with `openrig.state` and the board into cards; « Daemon », « Machines », « Sortie » and « Vue d'ensemble » leave the menu, and the preferences move to Settings.

**Tech Stack:** TypeScript, zod, Node 24, React 19, vitest, Playwright.

**Spec:** `docs/superpowers/specs/2026-12-22-openrig-infrastructure-design.md`. Mockup: `docs/mockups/ledge-openrig-screens-complete.html` (`#infra-<state>`, `#set-page`).

## Global Constraints

- Never start or stop OpenRig, a seat or the installed Ledge daemon. Tests use fakes only.
- One heavy suite at a time (full vitest, Playwright, build), and tell Otto first (`ledge send Otto "…"`). Single test files are fine.
- Otto's files (#217) are not touched: `ide/openrig/missions/*`, `openrig-board.css`, the `missions` i18n block, `openrigBoard.ts` (daemon and fleet), `openrigRequests.ts`. Tell Otto before editing `OpenRigView.tsx` or `server.ts`; `protocol/openrig.ts` is not edited.
- Visible text goes in `i18n/{fr,en}.ts`; French comes from the mockup word for word.
- Unknown is never shown as green. No path, token, title, message or person's name in the report.
- HTTP reads: 2 s each, in parallel. Cache 10 s. Poll: 15 s while the screen is visible, 60 s for the sidebar's dot.
- Commits in English, `type(scope): summary (#164)`, with the session's co-author trailer. No push.

## Review Focus

- OpenRig answers 503 `starting` for up to two minutes: the Daemon card says it is starting, not « inconnu » (Task 2).
- OpenRig stops between two reads: old health and usage do not stay on screen as current (Task 5).
- The user switches machine while an answer is on its way: the late answer never fills the other machine's cards (Task 1).
- Two OpenRig daemons run at once, one inside Ledge's service: the verdict is red (Task 2).
- `daemon.log` is missing, empty, or one huge line: the Journal says so and does not fail (Task 3).

## Files

| File | Role |
|---|---|
| `packages/protocol/src/openrigInfra.ts` (new) | the four schemas and types |
| `packages/fleet/src/openrigInfra.ts` (new) | `useOpenRigInfra`, `readOpenRigLog` |
| `packages/ledge/src/daemon/openrigInfra.ts` (new) | the reads |
| `apps/desktop/src/ide/openrig/infra/model.ts` (new) | cards' order, verdicts, report text (pure) |
| `apps/desktop/src/ide/openrig/infra/Infrastructure.tsx`, `cards.tsx`, `dialogs.tsx` (new) | the screen |
| `apps/desktop/src/settings/OpenRig.tsx` (new) | « Réglages OpenRig » |
| `apps/desktop/src/styles/ide-openrig-infra.css` (new) | its look |

---

### Task 0: Bring the branch up to date

- [ ] **Step 1:** `git fetch kl && git merge kl/main` (local). Expected: no conflict.
- [ ] **Step 2:** `node -v` prints 24.x, then `pnpm install --frozen-lockfile`.
- [ ] **Step 3:** `pnpm --filter @ledge/protocol typecheck && pnpm --filter desktop typecheck`. Expected: 0 errors.

### Task 1: The messages and their route through the fleet

**Files:** Create `packages/protocol/src/openrigInfra.ts`, `packages/fleet/src/openrigInfra.ts`, `packages/protocol/test/openrigInfra.test.ts`, `packages/fleet/test/openrigInfra.test.ts`. Modify `packages/protocol/src/{index,messages}.ts` (unions, capability `openrigInfra`), `packages/fleet/src/fleet.ts` (each place that names `openrig.archive`).

**Interfaces — Produces:**

```ts
// client → daemon: { type: 'openrig.infra' | 'openrig.log', requestId, machineId? }
export const InfraSupervisionSchema = z.object({
  kind: z.enum(['unit', 'scope', 'session', 'ledge', 'none', 'unknown']).catch('unknown'), // none: no daemon runs
  unitInstalled: z.boolean(), pid: z.number().int().optional() });
export const InfraDaemonSchema = z.object({
  state: z.enum(['ready', 'starting', 'unknown']).catch('unknown'), lagMs: z.number().optional(), node: z.string().optional() });
export const InfraTmuxSchema = z.object({
  state: z.enum(['ok', 'degraded', 'unknown']).catch('unknown'), sessions: z.number().int().optional(),
  inLedge: z.boolean().nullable() }); // null: could not be read
export const InfraFindingSchema = z.object({ id: z.string(), detector: z.string(),
  severity: z.enum(['info', 'warning', 'critical']).catch('info'), status: z.enum(['active', 'indeterminate']).catch('indeterminate'),
  summary: z.string().max(500), seat: z.string().optional(), rig: z.string().optional() });
export const OpenRigInfraSchema = z.object({ at: z.string(),
  supervision: InfraSupervisionSchema.optional(), daemon: InfraDaemonSchema.optional(), tmux: InfraTmuxSchema.optional(),
  health: z.object({ findings: z.array(InfraFindingSchema).max(50), stuckOpen: z.number().int().nullable() }).optional(),
  usage: z.object({ hours: z.number(), seats: z.array(z.object({ seat: z.string(), tokens: z.number() })).max(5), unknown: z.number().int() }).optional(),
  /** Parts that were asked for and could not be read. */ failed: z.array(z.string()) });
// answers: { type: 'openrig.infraState', requestId, machineId?, infra?, error? } ; { type: 'openrig.logText', requestId, machineId?, text?, error? }

export function useOpenRigInfra(client: DaemonClient, machine: string | null, pollMs: number):
  { infra: OpenRigInfra | null; error?: 'offline' | 'outdated'; reload(): void };
export function readOpenRigLog(client: DaemonClient, machine: string): Promise<OpenRigLogText>;
```

- [ ] **Step 1: Failing tests.** Protocol: an unknown `supervision.kind` parses as `'unknown'`; an answer with only `at` and `failed` parses. Fleet, on the pattern of `openrigBoard.test.ts`:
  - `routes openrig.infra to its machine and tags the answer`
  - `a daemon without openrigInfra answers outdated and is sent nothing`; `a machine offline answers offline`
  - `keeps the last infra when the machine goes offline`: `infra` unchanged, `error === 'offline'`
  - `a late answer for the previous machine is dropped`: after `rerender('server')`, answering the `local` request leaves `infra === null`
  - `stops asking once unmounted` (fake timers)
- [ ] **Step 2:** `pnpm --filter @ledge/protocol exec vitest run test/openrigInfra.test.ts` and `pnpm --filter @ledge/fleet exec vitest run test/openrigInfra.test.ts`. Expected: FAIL, module not found.
- [ ] **Step 3: Implement.** Fleet kinds `infra` and `log`, one `INFRA_KINDS` guard like `ARCHIVE_KINDS`, `rigFailure` cases, both the outgoing and the answer lists.
- [ ] **Step 4:** Same commands, PASS; `pnpm --filter @ledge/protocol typecheck`, `pnpm --filter @ledge/fleet typecheck`.
- [ ] **Step 5:** Commit `feat(protocol): openrig.infra and openrig.log, routed by the fleet (#164)`.

### Task 2: The daemon's reads

**Files:** Create `packages/ledge/src/daemon/openrigInfra.ts`, `packages/ledge/test/openrig-infra.test.ts`. Modify `openrigHuman.ts` (`fetchHttp` keeps its 10 s; add `export const fetchHttpIn = (ms: number): RigHttp`, `fetchHttp = fetchHttpIn(10_000)`).

**Interfaces — Produces:**

```ts
export function supervisionOf(cgroups: ReadonlyArray<{ pid: string; cgroup: string | null }>, unitInstalled: boolean): InfraSupervision;
export function healthOf(raw: unknown, healthz: unknown, seats: ReadonlyMap<string, string>): OpenRigInfra['health'] | null; // seats: node id → session
export function usageOf(raw: unknown): OpenRigInfra['usage'] | null;
export interface InfraService { read(): Promise<OpenRigInfra>; log(): Promise<{ text?: string; error?: string }> }
export function createInfra(deps: { state(): Promise<OpenRigState>; http: RigHttp; env(): Promise<NodeJS.ProcessEnv>; openrigHome?: string; home?: string;
  now?: () => number; daemonPids?(): Promise<string[]>; cgroup?(pid: string): Promise<string>; exe?(pid: string): Promise<string>; exec?: Exec; unitPath?: string }): InfraService;
```

Decisions
- Kind, from the cgroup path's segments: `ledge-daemon.service` → `ledge` (`inDaemonService`), `openrig-daemon.service` → `unit`, `openrig-daemon-<digits>.scope` → `scope`, anything else → `session`, unreadable → `unknown`, no pid → `none`. Several daemons: the worst wins, `ledge` > `unknown` > `session` > `scope` > `unit`.
- Base URL `http://127.0.0.1:<state.daemon.port ?? 7433>`. Reads: `/healthz`, `/api/health?limit=200`, `/api/telemetry/usage/top?window_hours=24` (no `top`), and `/api/rigs/<rigId>/nodes` once per rig named by a seat finding (`nodeId` → `canonicalSessionName`).
- Findings: `cleared` dropped; sorted active first, then critical, warning, info; cut at 50.
- Usage: sorted by `tokensDelta`, zero left out, five kept; `unknown` is `unknown.length`.
- Node version: run `<readlink /proc/<pid>/exe> --version`, only when its basename is `node`; remembered per pid.
- tmux: the socket is `terminals.servers[0].socket` when it is an absolute path (`-S`), else the default server; `list-sessions -F '#{pid} #{session_name}'` through `exec` without a shell, with `cleanRigEnv`. `sessions` counts names holding `@`. No server: `sessions: 0, inLedge: false`.
- Stopped or not installed: `supervision` and `tmux` only, nothing in `failed`, no HTTP call. A read in flight is shared.

- [ ] **Step 1: Failing tests**

```ts
const cg = (unit: string) => `0::/user.slice/user-1000.slice/user@1000.service/app.slice/${unit}\n`;
it.each([['openrig-daemon.service', 'unit'], ['openrig-daemon-1766.scope', 'scope'], ['ledge-daemon.service', 'ledge'], ['tmux-spawn-1.scope', 'session']])(
  '%s is %s', (unit, kind) => { expect(supervisionOf([{ pid: '7', cgroup: cg(unit) }], true).kind).toBe(kind); });
it('unreadable is unknown, no daemon is none', () => {
  expect(supervisionOf([{ pid: '7', cgroup: null }], true).kind).toBe('unknown');
  expect(supervisionOf([], true).kind).toBe('none'); });
it('one of two daemons in Ledge is red', () => {
  expect(supervisionOf([{ pid: '7', cgroup: cg('openrig-daemon.service') }, { pid: '8', cgroup: cg('ledge-daemon.service') }], true)).toMatchObject({ kind: 'ledge', pid: 8 }); });
it('usage ranks by tokens, not by tokens per hour', () => {
  const seat = (seatSession: string, tokensPerHour: number, tokensDelta: number) => ({ seatSession, tokensPerHour, tokensDelta });
  expect(usageOf({ windowHours: 24, ranked: [seat('a@r', 900, 10), seat('b@r', 5, 100), seat('c@r', 0, 0)], unknown: [{ seatSession: 'd@r', reason: 'no_fresh_samples' }] }))
    .toEqual({ hours: 24, seats: [{ seat: 'b@r', tokens: 100 }, { seat: 'a@r', tokens: 10 }], unknown: 1 }); });
```

  And by name, on `createInfra` with a fake `http`: `503 starting gives daemon.state starting and health absent`; `a part that times out is in failed, the others are there`; `malformed JSON is failed, never an empty health`; `a seat finding carries its session`; `stopped makes no HTTP call`; `two reads within 10 s ask once`; `tmux server inside ledge-daemon.service gives inLedge true, unreadable gives null`.
- [ ] **Step 2:** `pnpm --filter @paradow/ledge exec vitest run test/openrig-infra.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** (all but `log`).
- [ ] **Step 4:** Same command, PASS; also `test/openrig-human.test.ts`; `pnpm --filter @paradow/ledge typecheck`.
- [ ] **Step 5:** Commit `feat(daemon): read what keeps OpenRig running, its health and its usage (#164)`.

### Task 3: The log, and the server

**Files:** Modify `openrigInfra.ts` (reads the file's end itself, with `scrub` from `daemon/report.ts`), `server.ts` (option `infra?: InfraService`, two cases beside `openrig.archive`, capability `openrigInfra: true`). Tests: `openrig-infra.test.ts`, create `test/server-openrig-infra.test.ts`.

**Interfaces — Consumes:** `createInfra`. **Produces:** `log()` → `{ text }`, `{ error: 'missing' }`, or `{ text: '' }` for an empty file.

- [ ] **Step 1: Failing tests.** `log`: 600 lines give the last 500; `\x1b[31mred\x1b[0m` gives `red`; `orapp_abcdef123456` and `Bearer abc` give `[redacted]`; the home reads `~`; no file gives `missing`; one 300 KiB line gives a non-empty text of 256 KiB at most. Server: `openrig.infra answers the asker only`; `openrig.log answers the asker only`; `the snapshot says openrigInfra`; `the phone's gateway refuses both messages`.
- [ ] **Step 2:** Run both files. Expected: FAIL.
- [ ] **Step 3: Implement.** Order: strip escapes, `scrub`, then `/\borapp_[A-Za-z0-9_-]+/g`. A first line cut at its start is dropped, unless it is the only one.
- [ ] **Step 4:** Both files PASS, `test/server.test.ts` PASS, typecheck.
- [ ] **Step 5:** Commit `feat(daemon): answer openrig.infra and openrig.log (#164)`.

### Task 4: The menu, and « Réglages OpenRig »

**Files:** Modify `nav/state.ts`, `ide/openrig/{OpenRigRail,OpenRigView,model}.tsx|ts`, `sections/Overview.tsx`, `palette/rigCommands.ts`, `settings/SettingsPage.tsx`, `i18n/{fr,en}.ts`; create `settings/OpenRig.tsx`; delete `sections/Daemon.tsx`. Tests: `nav-state`, `ide/openrig-{view,sections,model}`, `ledge-guide`, create `settings-openrig.test.tsx`.

**Interfaces — Produces:** `OPENRIG_SECTIONS = ['missions', 'rigs', 'roles', 'infrastructure'] as const`; `SectionId` gains `'openrig'` after `'machines'`; `OpenRigSettings({ machines }: { machines: readonly MachineState[] })`, its machine from `useRigsMachine`.

- [ ] **Step 1: Failing tests.** The rail lists « Missions, Rigs, Rôles, Infrastructure » then « Réglages OpenRig », which dispatches `{ type: 'settings', section: 'openrig' }`. « Missions » on a daemon without the board still draws the tiles; its daemon tile and « Tout voir » dispatch `section: 'infrastructure'`. Settings: the five preferences are read and written with `useDaemonPrefs`' keys (a value saved before is shown), the last label is « Demander confirmation même si aucun siège ne travaille », « Démarrer sans le kernel » is disabled while « Relancer… » is on.
- [ ] **Step 2:** Run them. Expected: FAIL.
- [ ] **Step 3: Implement.** `OpenRigView` draws `Machines` and `OutputView` under `infrastructure` until Task 5. `navCounts` keeps `missions`, `rigs`, `roles`. No setting for lots 2 and 4.
- [ ] **Step 4:** Tests PASS, `pnpm --filter desktop typecheck`.
- [ ] **Step 5:** Commit `feat(desktop): Infrastructure in the OpenRig menu, its preferences in Settings (#164)`.

### Task 5: The screen

**Files:** Create `infra/{model.ts,Infrastructure.tsx,cards.tsx}`, `styles/ide-openrig-infra.css`, `test/ide/openrig-infra-model.test.ts`, `test/ide/openrig-infra.test.tsx`. Modify `OpenRigView.tsx`, i18n, `ide/rigs/RigConfirm.tsx` (optional `cuts?: readonly string[]`, passed for daemon actions here and in the rail).

**Interfaces — Consumes:** `useOpenRigInfra`, `OpenRigBoardState`, `GateCard`, `Machines`, `RigConfirm`, `SwitchCard`. **Produces:**

```ts
export type CardId = 'supervision' | 'daemon' | 'coordinator' | 'gateway' | 'tmux' | 'machines' | 'health' | 'usage';
export type Tone = 'ok' | 'warn' | 'bad' | 'quiet';
export interface InfraInput { state: OpenRigState | null; infra: OpenRigInfra | null; board: BoardView | null; error?: 'offline' | 'outdated' }
export function tonesOf(i: InfraInput): Record<CardId, Tone>;
export function orderOf(t: Record<CardId, Tone>, stopped: boolean): CardId[];
export function dotOf(i: InfraInput): 'off' | 'bad' | 'warn' | null;
export function healthCounts(i: InfraInput): { stuck: number | null; wakes: number | null; stalled: number | null };
```

Decisions
- Order: `bad`, then `warn`, then the list above; stopped puts `daemon` first.
- `supervision` is `bad` when `kind === 'ledge'` or `tmux.inLedge === true`; `quiet` for `unknown`, `none`, or `inLedge === null`; else `ok`. « Réparer et redémarrer OpenRig… » shows only for `kind === 'ledge'` and asks with `RigConfirm`, `{ kind: 'daemon.restart', restore: 'last' }` or `'none'` from the preferences (`prefAction`). For `inLedge` alone: « Le tmux des sièges dépend de Ledge : redémarrer Ledge arrêterait tous les sièges. Redémarrer OpenRig ne le répare pas. », no button.
- `gateway` is `warn` for `not_set_up` and `needs_restart`, and draws `GateCard`.
- `health` is `warn` with an `active` finding, a stalled card or `stuckOpen > 0`; `quiet` when the health read failed or is absent. `wakes` counts cards with `waitsOn.kind === 'wake'` and an `at`.
- When `state` says stopped, `infra`'s daemon, health and usage are ignored, whatever their age.
- The coordinator card, on a machine still on the kernel, draws `SwitchCard` as « Rigs » does. « Rigs » keeps its own until lot 3.
- `error: 'outdated'`: Daemon, Coordinateur and Machines only, with the mockup's line.

- [ ] **Step 1: Failing model tests**, one per decision above, plus `nothing read is never ok`: `Object.values(tonesOf({ state: null, infra: null, board: null }))` holds no `'ok'`.
- [ ] **Step 2:** `pnpm --filter desktop exec vitest run test/ide/openrig-infra-model.test.ts`. FAIL, implement `model.ts`, PASS.
- [ ] **Step 3: Failing screen tests**, against the mockup's text for each state: `calme`, `supervision`, `arreter`, `arrete`, `passerelle`, `sante`, `hors-ligne`, `absent`, `ancien`, and a part in `failed`. Also: stop asks first and lists « les tâches envoyées d’un siège à l’autre »; offline disables every action but « Réessayer » and the machines; a finding with a seat opens that seat, one without is not a button; after a stop, no usage bar stays.
- [ ] **Step 4:** Run, FAIL, implement, PASS; typecheck.
- [ ] **Step 5:** Commit `feat(desktop): the Infrastructure screen (#164)`.

### Task 6: « Journal » and « Copier le rapport »

**Files:** Create `infra/dialogs.tsx`; modify `infra/model.ts`, `Infrastructure.tsx`, i18n; tests in the two files of Task 5.

**Interfaces — Produces:** `reportText(i: InfraInput & { ledge: string }, t: ReportCopy): string`; `LogDialog`, `ReportDialog`.

- [ ] **Step 1: Failing tests.** `reportText` gives the mockup's lines; built from a state whose rigs, seats, card titles, `specPath` and message hold the marker `SECRET`, `/home/x` and `orapp_x`, it contains none of the three; what is unknown reads « inconnu ». Dialogs: Escape closes and gives the focus back; « Actualiser » reads again; `missing` reads « Aucun journal sur cette machine. »; the second tab shows this machine's commands; the text shown is exactly what is copied; a refused clipboard says so.
- [ ] **Step 2:** FAIL, implement, PASS; typecheck.
- [ ] **Step 3:** Commit `feat(desktop): OpenRig's log and a report to copy (#164)`.

### Task 7: The menu's dot, the guide, the drawn proof

**Files:** Modify `OpenRigRail.tsx`, `docs/guides/ledge-guide.md`, `e2e/daemon.ts` (`extras.infra`, `extras.openrigLog`), `e2e/ide-openrig.spec.ts`; create `e2e/openrig-infra-visual.spec.ts`. Test: `ide/rigs-view.test.tsx`.

- [ ] **Step 1: Failing tests.** The dot is hollow when stopped, red, amber, or absent per `dotOf`, with an accessible name (« Infrastructure, à régler »); the rail asks once when it appears, then every 60 s, and nothing on a daemon without `openrigInfra`.
- [ ] **Step 2:** FAIL, implement, PASS.
- [ ] **Step 3:** Update the guide's OpenRig page and its Settings list; `ledge-guide.test.ts` PASS.
- [ ] **Step 4:** Tell Otto, then run `e2e/ide-openrig.spec.ts` and the new visual spec with `--workers=1`: every state of Task 5, dark and light, plus a narrow group. Read each image beside the mockup and fix the differences.
- [ ] **Step 5:** Commit `test(desktop): Infrastructure drawn in every state (#164)`.

### Task 8: Whole check, real data, clip

- [ ] **Step 1:** Tell Otto; then one after the other: `pnpm typecheck`, `pnpm lint`, the tests of `@ledge/protocol`, `@ledge/fleet`, `@paradow/ledge`, `desktop`. Report every failure as it is.
- [ ] **Step 2:** Ask the owner to start OpenRig from Ledge. Then run `createInfra(...).read()` and `.log()` from a throwaway script in the scratchpad, not a second Ledge daemon (it would follow the same seats and gate), feed the answer to the e2e fake daemon, and compare the cards with `rig health --instance --json`, `rig usage top --window 24h --json` and `systemctl --user status openrig-daemon`. The real buttons are tried by the owner on the installer built for the pull request.
- [ ] **Step 3:** Record the clip `openrig-infrastructure` as `docs/whats-up/README.md` says: OpenRig is stopped, Infrastructure, start, the cards fill, a health remark opens. Folder: the version the owner gives.
- [ ] **Step 4:** Whole-branch review, fixes, then ask the owner for the push and the pull request.
