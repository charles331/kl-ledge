# OpenRig coordinator in place of the kernel (#163) — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let the owner replace OpenRig's `kernel` rig by one coordinator seat `coord-agent@ledge` (rig `ledge`), shipped
and configured by Ledge, declared as OpenRig's receiving agent, with a way back to the kernel.

**Architecture:** `@ledge/protocol` gains the coordinator's constants, two optional `OpenRigState` fields (`receiver`,
`coordinator`) and `coordinator.*` actions; nothing about the kernel is removed. The daemon ships the coordinator spec
as package assets, installs it into `~/.ledge/rigs/ledge/`, reads `agents.operator_session`, and runs the switch (and its
check) as one action. Every front that looked for the kernel's `operator.agent` reads `state.receiver` first.

**Tech Stack:** TypeScript, zod, vitest, React (Desktop, phone), Ink (TUI), Playwright, OpenRig CLI ≥ 0.8.1.

**Spec:** `docs/mockups/ledge-openrig-gate-board-flow.html` section 11 (« Un coordinateur à la place du kernel ») and
section 10 decisions D9–D11; issue kl-ledge/ledge#163. Owner decisions of 2026-12-21 (override the mockup where they
differ): D3 — the coordinator may on its own wake a seat, lift a wait or cancel, **reassign** work between teams, and
answer a seat's permission « une fois » / « refuser » (never « ne plus demander »); D10 — runtime and model are
configurable, default Claude Code + `claude-opus-5-5`.

## Global Constraints

- Add, never remove: `KERNEL_RIG`, `kernel.*` actions and `OpenRigState.kernel` stay and keep working. New wire fields
  are optional; a reader tolerates their absence (an older daemon) and unknown values.
- Names: rig `ledge`, pod `coord`, member `agent`, seat `coord-agent@ledge`, logicalId `coord.agent`. The person
  `ledge@external` is a different thing and must never be confused with the seat in code or copy.
- Receiver key: `rig config set agents.operator_session coord-agent@ledge`; rollback `rig config reset agents.operator_session`.
- Starting the OpenRig daemon while the coordinator is the receiver passes `--no-kernel`.
- `rig` is run without `NO_COLOR`/`FORCE_COLOR`, by `execFile` with an argument list; HTTP to OpenRig ignores the proxy.
- Visible text goes through the catalogues (French typed source, English mirror) of Desktop, TUI and phone.
- Copy fixed by the mockup: « Coordination », « Remplacer le kernel », « Plus tard », « Revenir au kernel »,
  « Créer le coordinateur », « Le déclarer receveur », « Arrêter le kernel », « Vérifier »,
  « N lignes ouvertes de Max seront confiées au coordinateur », « Écrire à Ledge ».
- No push, PR or merge without the owner's go. One worktree for this plan (`feat/openrig-coordinator`).
- Tests: `pnpm --filter @ledge/protocol test`, `pnpm --filter @paradow/ledge test -- <file>`, `pnpm --filter desktop test -- <file>`,
  `pnpm --filter @ledge/mobile test -- <file>`, `pnpm typecheck`. One heavy suite at a time on this machine.

## Review Focus

- OpenRig older than 0.8 answers `Unknown config key "agents.operator_session"`: `receiver` stays undefined and the
  switch card says the switch needs OpenRig 0.8 instead of failing half-way (Task 3).
- The switch fails after the coordinator is up but before the kernel is down: the result names the step that failed,
  the receiver is left as it was if `config set` failed, and « Revenir au kernel » still works from any partial state (Task 3).
- The owner edited `role.md`, then switches again or Ledge updates: the edit is kept (Task 2).
- A daemon restart (`daemon.start`) with the coordinator as receiver: the kernel does not come back and the coordinator
  rig is brought up (Task 3).
- A remote machine with an older daemon (no `receiver` field): every front falls back to the kernel's `operator.agent`
  exactly as today (Tasks 4–6).

---

### Task 1: Protocol — coordinator constants, state fields, actions

**Files:**
- Modify: `packages/protocol/src/openrig.ts` (constants near l.22, `OpenRigStateSchema` l.53-60, `OpenRigActionUnion` l.71-101, `rigCommands` l.216-252, `OpenRigDoneSchema` l.125)
- Modify: `packages/protocol/src/phoneRigs.ts:51-53` (`rigActNeedsCheck`), `packages/protocol/src/actions.ts:59` (`RIG_CHAT_KINDS`)
- Test: `packages/protocol/test/coordinator.test.ts` (new)

**Interfaces:**
- Produces:
  - `COORDINATOR_RIG = 'ledge'`, `COORDINATOR_SEAT = 'coord-agent@ledge'`, `COORDINATOR_ID = 'coord.agent'`,
    `RECEIVER_KEY = 'agents.operator_session'`.
  - `OpenRigState.receiver?: string` (non-empty value of the key), `OpenRigState.coordinator?: { state: RigKernelState; runtime?: Runtime; model?: string | null }`.
  - Actions: `{ kind: 'coordinator.enable'; runtime: Runtime; model?: string; cwd?: string }`, `{ kind: 'coordinator.disable' }`,
    `{ kind: 'coordinator.start' | 'coordinator.stop' | 'coordinator.restart' }`.
  - `coordinatorSwitchCommands(a: { kind: 'coordinator.enable' | 'coordinator.disable' }, ctx: { specPath: string; rows: string[] }): string[][]`.
  - `OpenRigDone.check?: { ok: boolean; failed?: 'coordinator' | 'receiver' | 'kernel' | 'round_trip'; step?: number }`.

- [ ] **Step 1: Write the failing tests**

```ts
import { coordinatorSwitchCommands, rigCommands, OpenRigStateSchema, COORDINATOR_SEAT } from '../src/openrig.js';
const show = (c: string[][]) => c.map(x => ['rig', ...x.filter(a => a !== '--json')].join(' '));

test('enable: up the spec, declare the receiver, hand Max\'s rows over, then stop the kernel', () => {
  expect(show(coordinatorSwitchCommands({ kind: 'coordinator.enable' }, { specPath: '/h/.ledge/rigs/ledge/rig.yaml', rows: ['q1'] }))).toEqual([
    'rig up /h/.ledge/rigs/ledge/rig.yaml --yes',
    'rig config set agents.operator_session coord-agent@ledge',
    'rig queue fallback q1 --destination coord-agent@ledge --reason coordinator replaces the kernel',
    'rig down kernel --snapshot',
  ]);
});
test('disable: kernel first, then give the receiver back, then stop the coordinator', () => {
  expect(show(coordinatorSwitchCommands({ kind: 'coordinator.disable' }, { specPath: '', rows: [] }))).toEqual([
    'rig up kernel --existing --yes', 'rig config reset agents.operator_session', 'rig down ledge --snapshot']);
});
test('start/stop/restart mirror the kernel on the ledge rig', () => {
  expect(show(rigCommands({ kind: 'coordinator.restart' }))).toEqual(['rig down ledge --snapshot', 'rig up ledge --existing --yes']);
});
test('a state without receiver or coordinator still parses (older daemon)', () => {
  expect(OpenRigStateSchema.parse({ installed: true, daemon: { state: 'running' }, kernel: { state: 'ready' }, rigs: [], at: '' }).receiver).toBeUndefined();
});
test('enable takes a runtime; disable takes nothing', () => { /* OpenRigActionSchema.safeParse({kind:'coordinator.enable'}).success === false; with runtime:'codex' === true */ });
```

Match the existing `down()`/`up()` helpers' exact argv (including `--reason Ledge --operator ledge@external` if `down` adds `who`): adjust the expected strings to what `rigCommands({kind:'kernel.restart'})` already produces for the kernel.

- [ ] **Step 2: Run** `pnpm --filter @ledge/protocol test -- coordinator` — Expected: FAIL (exports missing).
- [ ] **Step 3: Implement** the constants, the two optional state fields, the five action objects (after the `kernel.*` objects), `rigCommands` cases for `coordinator.start|stop|restart` (same shape as `kernel.*` with `COORDINATOR_RIG`), `rigCommands` returning `[]` for `enable|disable` (the daemon plans them with context), `coordinatorSwitchCommands`, and `check` on `OpenRigDoneSchema`. Add `coordinator.stop`, `coordinator.restart`, `coordinator.disable` to `rigActNeedsCheck`, and `coordinator.start|stop|restart` to `RIG_CHAT_KINDS`.
- [ ] **Step 4: Run** `pnpm --filter @ledge/protocol test` and `pnpm --filter @ledge/protocol typecheck` — Expected: PASS.
- [ ] **Step 5: Commit** `feat(protocol): the OpenRig coordinator's state and actions (#163)`

### Task 2: The coordinator spec shipped with Ledge, and its installation

**Files:**
- Create: `packages/ledge/assets/openrig/coordinator/rig.yaml`, `.../agents/coordinator/agent.yaml`, `.../agents/coordinator/guidance/role.md`
- Create: `packages/ledge/src/daemon/openrigCoordinator.ts`
- Modify: `packages/ledge/package.json` (`files`: add `"assets/openrig"`)
- Test: `packages/ledge/test/openrig-coordinator.test.ts` (new)

**Interfaces:**
- Produces: `coordinatorAssets(): string` (absolute dir, resolved with `new URL('../../assets/openrig/coordinator/', import.meta.url)` from `dist/cli`, falling back to `../../assets/...` from `src/daemon` as `brain/guide.ts:12` does);
  `installCoordinator(o: { rigsDir: string; runtime: Runtime; model?: string; cwd: string; fs?: typeof import('node:fs/promises') }): Promise<string>` → path of the written `rig.yaml`;
  `ROLE_PATH = 'agents/coordinator/guidance/role.md'` (relative to `<rigsDir>/ledge/`).

Spec content (`rig.yaml`, placeholders `{{runtime}}`, `{{model}}`, `{{cwd}}` rendered by `installCoordinator`; `model:` line omitted when no model):
`version: "0.2"`, `name: ledge`, `summary:` one sentence « Le coordinateur de Ledge : reformule les demandes et les confie aux équipes. », one pod `id: coord`, `label: Coordination`, one member `id: agent`, `label: Ledge`, `agent_ref: "local:agents/coordinator"`, `profile: default`, `runtime`, `model`, `cwd`, `edges: []`. `agent.yaml` follows `openrig/agents/lead/agent.yaml` (same profile/resources/startup block, `name: ledge-coordinator`, `description:` « Coordinateur de Ledge »).
`role.md` (French, like the team roles) states, in this order: who it is (the agent « Ledge », seat `coord-agent@ledge`, not the person `ledge@external`); what it does alone — reformulate a request and attach it to its project and mission, hand it to a team already running (`rig queue create` to its lead with `--mission`), follow chains, close what is useless, wake a stalled seat once, lift a wait or cancel, reassign work between teams, answer a seat's permission once or refuse (never « ne plus demander »), read replies nobody owns and forward them; what it asks the person `ledge@external` (with `rig queue create --destination ledge@external`): launch or stop a team (« Choix d'équipe », tag `ledge-goal:`), anything touching mockup, push, PR, merge, release, an ambiguous request; what it never does — code or review instead of a team, answer a question addressed to the person, touch the Ledge daemon or the Docker network.

- [ ] **Step 1: Write the failing tests**
  - `installCoordinator renders runtime, model and cwd into ~/.ledge/rigs/ledge/rig.yaml` — read back, assert it contains `runtime: codex`, `model: gpt-5.5`, `cwd: "/w"`, and no `{{`.
  - `without a model, the spec has no model line`.
  - `a role.md the owner edited is kept on a second install` — write « mon rôle » to `<rigsDir>/ledge/agents/coordinator/guidance/role.md`, install again, file unchanged; `agent.yaml` is rewritten.
  - `the assets ship in the npm package` — `JSON.parse(package.json).files` contains `assets/openrig`, and `coordinatorAssets()` holds `rig.yaml`, `agents/coordinator/agent.yaml`, `agents/coordinator/guidance/role.md`.
- [ ] **Step 2: Run** `pnpm --filter @paradow/ledge test -- openrig-coordinator` — Expected: FAIL.
- [ ] **Step 3: Implement** the assets and `installCoordinator` (copy the agent dir, skip `role.md` when it exists, render `rig.yaml` last so a half-written install never has a spec pointing at a missing agent).
- [ ] **Step 4: Run** the test file, then `pnpm --filter @paradow/ledge build` and check `dist/` resolution with `node -e` importing `coordinatorAssets` from the built bundle. Expected: PASS, path exists.
- [ ] **Step 5: Commit** `feat(daemon): ship the coordinator spec and install it into ~/.ledge/rigs/ledge (#163)`

### Task 3: Daemon — read the receiver, run the switch and its check

**Files:**
- Modify: `packages/ledge/src/daemon/openrig.ts` (`readState` l.62-96, `read()` l.325-339, `act()` l.366-406, `specs()` l.430)
- Test: `packages/ledge/test/openrig.test.ts` (extend, reuse `fakeRig`)

**Interfaces:**
- Consumes: Task 1 constants/actions/`coordinatorSwitchCommands`, Task 2 `installCoordinator`.
- Produces: `readState(input & { receiver?: string })` fills `receiver` and `coordinator` (`ready` when rig `ledge` runs a `coord.agent` node, `stopped` when the rig exists stopped, `absent` otherwise; `runtime`/`model` from the node). `act({kind:'coordinator.enable'|'coordinator.disable'})` returns `ActResult & { check }`.

- [ ] **Step 1: Write the failing tests** (fake `rig` answers keyed as `fakeRig` does):
  - `the receiver comes from rig config get` — answer `'config get agents.operator_session'` with `coord-agent@ledge\n` → `state().receiver === 'coord-agent@ledge'`; empty stdout → undefined; `code: 1` + `Unknown config key` → undefined, and `state()` still resolves.
  - `the config read is cached 30 s and dropped after an action` — two `state(true)` calls within 30 s make one `config get` call; after `act(...)` the next read calls it again.
  - `coordinator state follows the ledge rig` — PS/NODES fixtures with a `ledge` rig running `coord.agent` → `{ state: 'ready', runtime: 'claude-code', model: 'claude-opus-5-5' }`.
  - `enable installs, lists Max's open rows, runs the switch, then checks` — with an `http` fake answering `/api/queue/list?state=pending,in-progress,blocked&destinationSession=operator-agent@kernel` with two rows; assert the call order equals `coordinatorSwitchCommands` with those ids, then a check: `rig queue create --source ledge@external --destination coord-agent@ledge --summary Ledge : essai du coordinateur --tags ledge-check` and polling `/api/queue/<id>` until its state leaves `pending` (fake: `in-progress` at second read) → `check: { ok: true }`.
  - `a failed step stops the switch and is named` — `config set` answers code 1 → result `ok: false`, `check.failed === 'receiver'`, no `queue fallback` nor `down kernel` call.
  - `the round trip times out` — the test row stays `pending` past `COORDINATOR_CHECK_MS` (inject `now`/sleep) → `check: { ok: false, failed: 'round_trip' }`, switch commands not undone.
  - `daemon.start with the coordinator as receiver skips the kernel and brings the coordinator up` — cached receiver `coord-agent@ledge`, `act({kind:'daemon.start'})` → calls `daemon start --no-kernel` then `up ledge --existing --yes`.
  - `enable refuses when OpenRig has no receiver key` — `config get` answered `Unknown config key` → `ok: false`, `error` = `'openrig_too_old'`, no command run.
- [ ] **Step 2: Run** `pnpm --filter @paradow/ledge test -- openrig.test` — Expected: FAIL.
- [ ] **Step 3: Implement**: `readConfig(key)` beside `read()` with a 30 s TTL cleared in `act`'s `finally`; `receiver` passed to `readState`; in `act`, `enable`/`disable` take the existing `acting` lock, call `installCoordinator` (enable: `rigsDir`, action's runtime/model, `cwd ?? deps.home`), list rows over `localGet`, run `coordinatorSwitchCommands` step by step mapping the failing index to `failed` (`0 → 'coordinator'`, `1 → 'receiver'`, last → `'kernel'`), then the round-trip check (`COORDINATOR_CHECK_MS = 60_000`, poll every 2 s). `daemon.start` adds `noKernel` and appends `up ledge` when the cached receiver is `COORDINATOR_SEAT`. Exclude `COORDINATOR_RIG` from `specs()` like the kernel.
- [ ] **Step 4: Run** the file, then `pnpm --filter @paradow/ledge typecheck` — Expected: PASS.
- [ ] **Step 5: Commit** `feat(daemon): switch OpenRig's receiver to the coordinator and check it answers (#163)`

### Task 4: Daemon — the receiver drives goals, missions, chat rows and the phone state

**Files:**
- Modify: `packages/ledge/src/daemon/openrigGoals.ts:78-81,102-110`, `openrigMissions.ts:143,169,171`, `daemon/actions.ts:94-114`, `mobile/gateway.ts:851-855`, `packages/protocol/src/openrig.ts:496` (doc of `no_operator`)
- Modify: `packages/ledge/src/daemon/openrigRoles.ts` + `openrig.ts` (role write), `packages/protocol/src/openrig.ts` (message `openrig.role.write` / `openrig.role.written`), `packages/ledge/src/daemon/server.ts` (handler)
- Test: `openrig-goals.test.ts`, `openrig-missions.test.ts`, `mobile-openrig.test.ts`, `openrig-roles.test.ts`, the chat actions test that covers `rig.act` (find it with `grep -l "kernel.stop" packages/ledge/test`)

**Interfaces:**
- Produces: `operatorOf(state: OpenRigState): string | null` = `state.receiver ?? <kernel operator.agent session>`; message `{ type: 'openrig.role.write'; requestId; machineId?; text: string }` → `{ type: 'openrig.role.written'; requestId; ok: boolean; error?: string }`, writing only `<rigsDir>/ledge/agents/coordinator/guidance/role.md`, max `ROLE_FILE_MAX` bytes, atomically (write temp + rename).

- [ ] **Step 1: Write the failing tests**
  - goals: `a goal goes to the configured receiver` — state with `receiver: 'coord-agent@ledge'` and the kernel running → `queue create … --destination coord-agent@ledge`. `no receiver and no kernel → no_operator` (unchanged).
  - missions: `missions start from the receiver's rows` (the existing fixture with `MAX` replaced by the coordinator as receiver) and `rows to the ledge rig are not missions` (mirror of the existing kernel exclusion test).
  - chat: `coordinator.stop on a stopped coordinator is refused` (`no('not_running', …)`), and `coordinator.restart cuts the coordinator seat` (row `cuts: ['coord-agent@ledge']`).
  - phone: `phoneRigState carries receiver and coordinator`.
  - roles: `role.write replaces the coordinator's role.md and nothing else` (text written; the path is fixed, no path in the message); `a text over ROLE_FILE_MAX is refused`; `without an installed coordinator → error 'no_coordinator'`.
- [ ] **Step 2: Run** each file — Expected: FAIL.
- [ ] **Step 3: Implement**; the chat branch mirrors l.98-106 with `st.coordinator?.state` and `COORDINATOR_RIG`; add `openrig.role.write` to `ClientMessageSchema`, `openrig.role.written` to `ServerMessageSchema`, the capability flag `daemon.openrigRoleWrite: true` next to `openrigMissions` (server.ts:878), and the fleet routing (`packages/fleet/src/fleet.ts` lists l.383-384 and l.696-713).
- [ ] **Step 4: Run** `pnpm --filter @paradow/ledge test -- openrig` and `pnpm --filter @ledge/fleet test` — Expected: PASS.
- [ ] **Step 5: Commit** `feat(daemon): goals, missions and chat rows follow OpenRig's receiver (#163)`

### Task 5: Desktop — « Coordination » in place of the kernel, the switch card, Ledge's thread

**Files:**
- Modify: `apps/desktop/src/openrig/model.ts:79-81` (`operatorOf`), `session/OperatorCards.tsx:19` (`isOperatorThread`), `atelier/ProjectRoom.tsx:69-74`, `packages/ui/src/atelier/layout.ts:127-150` (`ledge` room is kind `kernel`), `ide/rig/RigView.tsx:33,114`, `ide/launch-rig/OperatorFields.tsx:30`, `ide/launch-rig/RigLaunchModal.tsx:39` (`kernelReady` true when the coordinator is ready), `ide/rigs/RigsView.tsx:132,156,180`, `ide/openrig/sections/Rigs.tsx:27,60-61`, `ide/openrig/prefs.ts:63` (`PowerTarget` gains `{ kind: 'coordinator' }`)
- Create: `apps/desktop/src/ide/openrig/sections/Coordination.tsx` (the switch card)
- Modify: `apps/desktop/src/openrig/roles/RolesView.tsx` (edit the coordinator's role)
- Modify: `apps/desktop/src/i18n/fr.ts`, `en.ts`
- Test: `apps/desktop/test/ide/openrig-sections.test.tsx`, `test/session-operator-cards.test.tsx`, `test/ide/rigs-view.test.tsx`, `test/openrig-roles-view.test.tsx`, `test/atelier-layout.test.ts`; e2e `apps/desktop/e2e/openrig.spec.ts` + fixture in `e2e/openrig-fixtures.ts`

**Interfaces:**
- Consumes: Tasks 1, 3, 4 (state fields, actions, `openrig.role.write`).
- Produces: `coordinationOf(s: OpenRigState): { mode: 'kernel' | 'coordinator' | 'none'; rig?: Rig }` in `openrig/model.ts`, used by Rigs, RigsView and the switch card.

Screen, from the mockup's « Page OpenRig · Coordination » block: while the kernel runs and the coordinator is absent, the Rigs section's kernel slot shows the card « Coordination » with the sentence « Le kernel tourne (N sièges). Tu peux le remplacer par un coordinateur : un seul agent, Ledge, que tu règles et vois ici. », the four-step table (Étape / Ce que Ledge fait), the fields Runtime (Claude Code / Codex), Modèle (the model list `SeatSettings.tsx` already offers, default `claude-opus-5-5`), Dossier (default home), the warning about Max's open rows with their count, and the buttons « Plus tard » (hides the card for this machine, stored with the other prefs in `prefs.ts`) and « Remplacer le kernel » (confirm dialog listing what stops, then `coordinator.enable`). While switching, each step shows its state; on `check.ok === false` the failing step is red with its output and « Revenir au kernel ». Once the coordinator is the receiver, the slot is titled « Coordination » with one seat, start / stop / restart (`coordinator.*`, confirmed like the kernel's) and « Revenir au kernel » (confirmed). OpenRig older than 0.8 (`error === 'openrig_too_old'`): the card says the switch needs OpenRig 0.8.1 and hides the button.

- [ ] **Step 1: Write the failing tests**
  - `operatorOf prefers the receiver` and `falls back to the kernel's operator.agent without receiver`.
  - `isOperatorThread is true for coord-agent@ledge when it is the receiver`, false for Max then.
  - `Rigs shows the switch card while the kernel runs` (texts above, button sends `{ kind: 'coordinator.enable', runtime: 'claude-code', model: 'claude-opus-5-5' }` after confirm), `shows « Coordination » with coordinator.* buttons once receiver is set`, `« Revenir au kernel » sends coordinator.disable after confirm`, `a failed check shows the failing step`.
  - `the atelier puts the ledge room where the kernel room was`.
  - `the coordinator's role can be edited and saved` (RolesView: « Modifier », textarea, « Enregistrer » sends `openrig.role.write`; other roles stay « Lecture seule »).
- [ ] **Step 2: Run** `pnpm --filter desktop test -- openrig-sections session-operator-cards rigs-view openrig-roles-view atelier-layout` — Expected: FAIL.
- [ ] **Step 3: Implement**, French copy from the Global Constraints and the mockup, English mirror.
- [ ] **Step 4: Run** the tests, `pnpm --filter desktop typecheck`, then the e2e `pnpm --filter desktop exec playwright test e2e/openrig.spec.ts` with a coordinator fixture, and take zoomed screenshots of the card (before, switching, failed, done) in light and dark; compare with the mockup.
- [ ] **Step 5: Commit** `feat(desktop): replace the kernel by the coordinator from the OpenRig page (#163)`

### Task 6: TUI and phone — « Coordination » instead of « Kernel »

**Files:**
- Modify: `packages/ledge/src/tui/model/openrig.ts:9,33,42`, `tui/screens/OpenRig.tsx:27,203-220,289-291`, `tui/model/overview.ts:35-58`, `tui/screens/Overview.tsx`, `tui/i18n/fr.ts`, `en.ts`
- Modify: `apps/mobile/src/model/rigs.ts:27,32,195-198`, `screens/rigs/KernelView.tsx`, `screens/rigs/Max.tsx`, `copy.rigs.ts`, `copy.rigs.en.ts`
- Test: `packages/ledge/test/tui-openrig.test.tsx`, `apps/mobile/test/model/rigs.test.ts`

**Interfaces:**
- Consumes: `OpenRigState.receiver`, `.coordinator`, `coordinator.*` actions.

Behaviour: with the coordinator as receiver, the TUI panel and overview group read « Coordination » with the seat `coord-agent@ledge` and its toggle sends `coordinator.start|stop`; the phone's kernel view is titled « Coordination », `isOperator` is the receiver's seat, and the goals screen names « Ledge » instead of « Max ». Without `receiver`, everything stays as today.

- [ ] **Step 1: Write the failing tests** — `kernelToggle` → `coordinatorToggle` returns `coordinator.stop` when the coordinator is ready; the panel title is « Coordination »; phone `operatorName(state)` is « Ledge » with the coordinator, « Max » without.
- [ ] **Step 2: Run** `pnpm --filter @paradow/ledge test -- tui-openrig` and `pnpm --filter @ledge/mobile test -- rigs` — Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** both, plus `pnpm --filter @ledge/mobile typecheck` — Expected: PASS.
- [ ] **Step 5: Commit** `feat(tui,mobile): show the coordinator as « Coordination » (#163)`

### Task 7: Team leads name the coordinator; « What's up ? » clip; full check

**Files:**
- Modify: `openrig/agents/lead/guidance/role.md` (the repo's ledge-dev lead: escalate to `coord-agent@ledge` when it is the receiver, never to `operator-agent@kernel`)
- Create: `docs/whats-up/<next version>/coordinator.spec.ts`, clip and poster; update `whats-up.json`
- Modify: site captures that show the kernel (`grep -rl "Kernel" apps/site/capture`), if any

- [ ] **Step 1:** Edit the lead's role; record the clip (story: the Rigs section shows « Coordination », « Remplacer le kernel », the four steps turn green, the thread « Ledge » opens) per `docs/whats-up/README.md`, French captions.
- [ ] **Step 2: Run** `pnpm typecheck`, then `pnpm --filter @ledge/protocol test`, `pnpm --filter @paradow/ledge test`, `pnpm --filter @ledge/fleet test`, `pnpm --filter desktop test`, `pnpm --filter @ledge/mobile test`, one at a time — Expected: all PASS.
- [ ] **Step 3: Commit** `docs(openrig): leads escalate to the coordinator; What's up clip (#163)`

Not in this plan, to do by hand with the owner after merge: on the real machine, « Remplacer le kernel » once, then a daemon restart, and check the kernel stays down.
