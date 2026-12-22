# OpenRig › Spécifications Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** One screen lists every team spec, says how the running team differs from it, and checks, duplicates and launches it safely.

**Architecture:** The daemon lists spec files and gives each an id; every request names an id. `openrigSpecs.ts` (daemon) holds the list, the texts, the checks and the copies; `openrig.ts` keeps launching and aligning. Desktop composes list, tabs and dialogs in `ide/openrig/specs/`, with the gap computed by a pure function.

**Tech Stack:** TypeScript, zod, Node ≥22.13, React 19, vitest, Playwright.

**Spec:** `docs/superpowers/specs/2026-12-22-openrig-specs-design.md`. Mockup: `docs/mockups/ledge-openrig-screens-complete.html`, `#spec-<state>`.

## Global Constraints

- Never launch, stop or change a real rig, seat, spec or the installed Ledge daemon. Tests use temporary folders and a fake `rig`; a real trial has its own `OPENRIG_HOME`, port and `tmux -L`.
- One heavy suite at a time (full vitest, Playwright, build), and tell Otto first (`ledge send Otto "…"`). Single test files are fine.
- Not touched: `ide/openrig/missions/*`, `openrig-board.css`, the `missions` i18n block, `openrigBoard.ts`, `openrigRequests.ts`, `protocol/src/openrig.ts` except `RigLaunch.specId`.
- French text is the mockup's, word for word, but for the differences of the spec's §5; both languages in `i18n/{fr,en}.ts`.
- A front sends ids, never paths. The daemon refuses an id that is not in its current list.
- Unknown is never a gap, and never a success. No tick that OpenRig did not report.
- Processes are `execFile`/`spawn` with a list of arguments. New wire fields are optional.
- Commits in English, `type(scope): summary (#164)`, with the model's co-author trailer.

## Review Focus

- Two specs with one name: each opens, checks and launches its own file (Tasks 1, 2).
- The file changes or disappears between the list and the click: the action refuses with a reason (Tasks 1, 2).
- A project folder is missing, or not readable: the rest of the list still shows (Task 1).
- The library is empty and no project has a spec: the list says so, not a blank (Task 3).
- The user switches machine while a check runs: the answer never lands on the other machine's spec (Task 3).

---

### Task 1: The list, on the wire

**Files:** Create `packages/protocol/src/openrigSpecs.ts`, `packages/ledge/src/daemon/openrigSpecs.ts`, `packages/fleet/src/openrigSpecs.ts`; modify `messages.ts`, `protocol/src/index.ts`, `server.ts`, `fleet.ts`, `fleet/package.json`. Tests: `protocol/test/openrig-specs.test.ts`, `ledge/test/openrig-specs.test.ts`, `ledge/test/server-openrig-specs.test.ts`, `fleet/test/openrig-specs.test.tsx`.

**Interfaces — Produces:**
```ts
export type SpecGroup = 'repo' | 'user' | 'builtin' | 'ledge' | 'agent';
export interface SpecEntry { id: string; name: string; group: SpecGroup; path: string; project?: string; mtime?: number; unreadable?: { line?: number; message: string } }
export interface SpecDetail { entry: SpecEntry; yaml: string; pods: SpecPod[]; policy?: string; folders: string[]; checked?: SpecCheck }
export interface SpecCheck { kind: 'validate' | 'plan'; at: number; ok: boolean; stages: string[]; errors: string[]; warnings: string[] }
// daemon
export interface OpenRigSpecs { list(): Promise<{ specs: SpecEntry[]; library: 'ok' | 'stopped' | 'failed'; searchRepos: boolean }>; detail(id: string): Promise<SpecDetail | null>;
  resolve(id: string): Promise<SpecEntry | null>; validate(id: string): Promise<SpecCheck | null>; setSearch(on: boolean): Promise<void> }
// fleet
useOpenRigSpecs(client, machine), readOpenRigSpec(client, machine, id)
```
Messages `openrig.specList`, `openrig.specDetail`, `openrig.specValidate`, `openrig.specSearch` and their answers; capability `daemon.openrigSpecs`. `id` = first 16 hex of sha256 of the real path. `SpecPod`: the shape `readSpec` (`rigSpec.ts`) gives, with each member's id, role reference, runtime, model, policy, cwd.

- [ ] **Step 1: Failing tests:** groups; two files of one name give two ids; no recursion below `openrig/`; two worktrees of one repository give the main folder's entry; a link that leaves the folder skipped; broken YAML kept with its line, an unrelated YAML in the library not listed as unreadable; over 1 MB unreadable; a missing project folder does not empty the list; OpenRig stopped: repository specs plus `library: 'stopped'`; search off; an unknown or stale id → null. Server: answers the asker only, not relayed to the phone. Fleet: machine, `outdated`, `offline`, late answers dropped.
- [ ] **Step 2:** Run → FAIL. **Step 3:** Implement. **Step 4:** PASS, typecheck. **Step 5:** Commit `feat(openrig): list every spec by its file (#164)`.

### Task 2: Launch and check the right file, safely

**Files:** Modify `packages/ledge/src/daemon/openrig.ts` (`launch`, `specOf`, `reseat`), `rigSpec.ts`, `protocol/src/openrig.ts` (`RigLaunch.specId?`, `RigReseat`'s fallback), `server.ts`. Tests: `openrig.test.ts`, `openrig-permissions.test.ts`.

**Interfaces — Consumes:** `OpenRigSpecs.resolve`. **Produces:** launch errors `rig_exists_running`, `rig_exists_stopped`, `spec_changed`, `launch_slow`; reseat error `no_fallback`; action `rig.resumeTeam {rig}` (`rig up <name> --existing`).

- [ ] **Step 1: Failing tests:** `specId` launches that path, never a bare name; without it, today's behaviour; a check with a changed composition writes nothing under `~/.ledge/rigs`; a namesake running or stopped is refused by the daemon, for a plan's real launch too; a rig Ledge launched compares with its own file, and `rig.policy spec` applies that file's policy, not a namesake's; `--timeout` is passed and a timeout answers `launch_slow`; removing a seat passes `--fallback <live seat>`, refused with `no_fallback` when none lives.
- [ ] **Step 2:** FAIL → implement → PASS, typecheck. **Step 3:** Commit `fix(openrig): launch, check and align a team with its own spec file (#164)`.

### Task 3: The list and the reading tabs

**Files:** Create `apps/desktop/src/ide/openrig/specs/{SpecsView,SpecList,Composition,Yaml,Check}.tsx`, `specs/model.ts`, `styles/ide-openrig-specs.css`; modify `i18n`. Tests: `test/ide/openrig-specs.test.tsx`, `openrig-specs-model.test.ts`.

**Interfaces — Produces:** `SpecsView(props: { client; machine; … })`; `gapsOf(detail: SpecDetail, rig: Rig | null, perms): Gap[]` with `Gap = { kind: 'model'|'access'|'missing'|'extra'; seat?: string; member?: string; spec?: string; running?: string; pending?: true }`.

- [ ] **Step 1: Failing model tests** of `gapsOf`: unknown model → none; pending → `pending`; `build-2` of role `build` → one `extra`; a rig without a known file → compared with a named file; no rig → none.
- [ ] **Step 2: Failing screen tests** for `composition`, `livree`, `yaml`, `verifier`, `refuse`, `illisible`, `arrete`, an empty list, an older daemon; re-validation when the file's `mtime` moves while on show (2 s poll, stopped when hidden); « à revérifier »; a machine switched during a check.
- [ ] **Step 3:** Implement → PASS, typecheck, lint. **Step 4:** Commit `feat(desktop): OpenRig › Spécifications, the list and what a spec holds (#164)`.

### Task 4: Roles and agents inside Spécifications

**Files:** Split `apps/desktop/src/openrig/roles/RolesView.tsx` into list and detail; create `specs/SpecRoles.tsx`, `specs/AgentSpec.tsx`. Tests: the existing roles tests, `openrig-specs.test.tsx`.

- [ ] **Step 1: Failing tests:** tab « Rôles » lists only the spec's roles; group « Agents » shows an agent's role, files, and the rigs that use it; every role the old page listed is reachable; duplicating and editing a role still work.
- [ ] **Step 2:** Implement → PASS. **Step 3:** Commit `feat(desktop): roles and agents live in Spécifications (#164)`.

### Task 5: Align, duplicate, new, launch, remove

**Files:** Create `specs/{Align,Duplicate,NewSpec,Remove}.tsx`; modify `openrig/RigLaunchModal.tsx`, `ide/launch-rig/model.ts`, `openrigSpecs.ts` (daemon: `duplicate(id, name)`, `remove(id)`), their messages. Tests: `openrig-specs-actions.test.tsx`, `ledge/test/openrig-specs.test.ts`.

- [ ] **Step 1: Failing daemon tests:** duplicate copies the folder, sets the name, makes outside `local:` paths absolute and reports them, refuses a taken name, links, 5 MB/500 files, leaves nothing behind on failure, then `rig specs add`; remove only under `~/.openrig/specs`, files stay.
- [ ] **Step 2: Failing screen tests:** one box per gap, « siège en trop » never checked in advance and asking for a fallback when no coordinator lives; an unknown origin asks to confirm the file; the running and the stopped namesake in the launch window; « Lancer… » disabled on errors; « Décrire l'équipe à Ledge » only with a coordinator; « Retirer… » only for the owner's own, with its true text.
- [ ] **Step 3:** Implement → PASS, typecheck, lint. **Step 4:** Commit `feat(desktop): align, duplicate, launch and remove a spec (#164)`.

### Task 6: The switch, the setting, the proof

**Files:** Modify `nav/state.ts` (`roles` → `specs`, an old `roles` link lands on `specs`), `OpenRigRail.tsx`, `OpenRigView.tsx`, the palette, `settings/OpenRig.tsx` (« Chercher `openrig/*.yaml` dans les dossiers de tes projets »), the guide, `e2e/daemon.ts`, `e2e/ide-openrig.spec.ts`; delete `openrig/OpenRigPage.tsx`, `RigLaunchForm`, `SeatsDialog` where only the dead page used them; create `docs/whats-up/<version>/openrig-specs.*`.

- [ ] **Step 1:** Failing navigation and setting tests → implement → PASS.
- [ ] **Step 2:** Playwright, one test per mockup state, dark and light, compared by eye with the mockup; fix what differs.
- [ ] **Step 3:** The trial of the spec's §7 on a throwaway OpenRig.
- [ ] **Step 4:** Guide, clip, whole suites one at a time. Commit `feat(desktop): Spécifications replaces Rôles (#164)`.
