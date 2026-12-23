# OpenRig › Topologie Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A map of the teams shows who works, who waits and who gives work to whom, with safe gestures on each agent.

**Architecture:** `openrigSeats.ts` (daemon) runs the gestures as checked sequences; `openrigMap.ts` composes the map from the state, the graphs and #217's open tasks, and keeps the last one. Desktop lays it out with a pure function and draws panels and confirmations in `ide/openrig/topology/`.

**Tech Stack:** TypeScript, zod, Node ≥22.13, React 19, vitest, Playwright.

**Spec:** `docs/superpowers/specs/2026-12-22-openrig-topology-design.md`. Mockup: `docs/mockups/ledge-openrig-screens-complete.html`, `#topo-<state>`.

## Global Constraints

- Never stop, start, write to or change a real seat, rig, or the installed Ledge daemon. Tests use a fake `rig`; a real trial has its own `OPENRIG_HOME`, port and `tmux -L`.
- One heavy suite at a time (full vitest, Playwright, build), and tell Otto first (`ledge send Otto "…"`). Single test files are fine.
- Tasks 3 to 6 start after #217 is merged; before that nothing touches the board's files.
- French text is the mockup's, word for word, but for the differences of the spec's §5; both languages in `i18n/{fr,en}.ts`.
- A screen capture or a written text is never logged or stored. The phone's gateway relays none of the new messages.
- Tasks are moved before an agent is stopped; nothing is stopped when a task did not move.
- Processes are `execFile`/`spawn` with a list of arguments. New wire fields are optional.
- Commits in English, `type(scope): summary (#164)`, with the model's co-author trailer.

## Review Focus

- An agent takes a new task between the list shown and the click: the plan has changed, nothing stops (Task 1).
- The seat stops by itself while the confirmation is open: the answer says so, not « échec » (Task 1).
- Two teams have a seat of the same short name: gestures use the full session name (Tasks 1, 2).
- A team of one agent, a team with no link, a cycle of delegations: the layout still draws (Task 2).
- The team disappears while its panel is open: the panel closes, the map stays (Task 4).

---

### Task 1: The gestures on a seat

**Files:** Create `packages/protocol/src/openrigSeat.ts`, `packages/ledge/src/daemon/openrigSeats.ts`, `packages/fleet/src/openrigSeat.ts`; modify `messages.ts`, `protocol/src/index.ts`, `server.ts`, `fleet.ts`, `fleet/package.json`. Tests: `protocol/test/openrig-seat.test.ts`, `ledge/test/openrig-seats.test.ts`, `ledge/test/server-openrig-seats.test.ts`, `fleet/test/openrig-seat.test.tsx`.

**Interfaces — Produces:**
```ts
type SeatAsk = { kind: 'capture' } | { kind: 'write'; text: string } | { kind: 'plan'; to: string }
  | { kind: 'stop'; tasks: { to: string; plan: string } | 'leave' } | { kind: 'fresh'; recap: boolean }
  | { kind: 'model'; model: string; when: 'next' | 'now' } | { kind: 'launch' };
type SeatAnswer = { ok: boolean; reason?: SeatReason; stopped?: boolean; text?: string; at?: number; plan?: string; tasks?: { id: string; title: string; claimed: boolean; skipped?: string }[]; recap?: 'given' | 'none' | 'unconfirmed' };
type SeatReason = 'busy' | 'adopted' | 'not_live' | 'changed' | 'skipped' | 'prompt_open' | 'unconfirmed' | 'unknown_seat' | 'no_snapshot' | 'too_old' | 'failed';  // unknown values tolerated
createSeats(deps: { run; http; state; exclusive; now? }): { ask(seat: string, a: SeatAsk): Promise<SeatAnswer> }
askSeat(client, machine, seat, ask): Promise<SeatAnswer>
```
Message `openrig.seatAsk` / `openrig.seatAnswer`; capability `daemon.openrigSeats`.

- [ ] **Step 1: Failing tests:** the exact argument lists of the study's §2; the order plan → move with that plan and `--strict` → stop with `expected`; plan changed, a row skipped, a move that fails: no stop; `leave` stops without a move; model now: snapshot, set-model, stop, launch, and each failure gives the right `stopped`; adopted refused before anything; write refused at a prompt, exit 0 « unconfirmed » → `unconfirmed`; capture never uses `--readable`, its text in no log; `busy` while an action holds the lock, except for capture and write; `terminal` seats refuse all but capture; a missing command → `too_old`. Server: asker only, phone refused. Fleet: `outdated`, `offline`.
- [ ] **Step 2:** FAIL → implement → PASS, typecheck. **Step 3:** Commit `feat(openrig): stop, restart, refresh or rename the model of one seat, its tasks first (#164)`.

### Task 2: The map's layout

**Files:** Create `apps/desktop/src/ide/openrig/topology/layout.ts`. Test: `test/ide/openrig-topology-layout.test.ts`.

**Interfaces — Produces:** `layoutMap(teams: LayoutTeam[], o: { width: number; fold: number }): MapLayout` with `LayoutTeam = { rig; seats: { seat; name }[]; delegates: { from; to }[] }`, `MapLayout = { width; height; coordinator: Box; you: Box; frames: { rig; box: Box; head: string; seats: { seat; box: Box }[]; folded: number }[] }`, `Box = { x; y; w; h }`; `headOf(team): string | null`; `flowOf(tasks: { from; to }[]): { from; to; count; width: number }[]`.

- [ ] **Step 1: Failing tests:** sizes and gaps read off the mockup; two columns, one under 700 px; over 8 seats fold; no two boxes overlap for 1 to 12 teams of 1 to 15 seats; head by delegation, by order on a cycle or without links; same input, same output.
- [ ] **Step 2:** FAIL → implement → PASS. **Step 3:** Commit `feat(desktop): the layout of the teams' map (#164)`.

### Task 3: The map read (after #217)

**Files:** Create `packages/protocol/src/openrigMap.ts`, `packages/ledge/src/daemon/openrigMap.ts`, `packages/fleet/src/openrigMap.ts`; modify `messages.ts`, `server.ts`, `fleet.ts`. Tests beside the others.

**Interfaces — Produces:** `OpenRigMap = { at: number; stale?: true; teams: { rig; status; seats: MapSeat[]; links: { from; to; kind }[] }[]; tasks: MapTask[] }`, `MapTask = { id; title; from; to; state; kind?: 'stalled' | 'held' | 'permission' | 'question'; since; until?; card?: string }`; `useOpenRigMap(client, machine, pollMs)`.

- [ ] **Step 1: Failing tests:** every open task of the machine, body dropped; `card` from #217's `cardOf`; a sweep or notice without a card; last map kept 0600 and returned `stale` when stopped, never when merely unreadable; a failing graph leaves its team without links; more tasks than one page.
- [ ] **Step 2:** FAIL → implement → PASS. **Step 3:** Commit `feat(openrig): one read for the map of the teams (#164)`.

### Task 4: The map and its panels

**Files:** Create `topology/{Topology,Map,Legend,SeatPanel,RigPanel,LinkPanel,YouPanel}.tsx`, `styles/ide-openrig-topology.css`; modify `nav/state.ts` (`openrig` action gains `card?`), `missions/Board.tsx` (opens it), `i18n`. Tests: `test/ide/openrig-topology.test.tsx`.

- [ ] **Step 1: Failing tests** per mockup state: `equipes`, `flux`, `lien`, `permission`, `rig`, `beaucoup`, `etroit`, `kernel`, `arrete`, `vide`; the keyboard reaches every seat; a panel whose team disappears closes; a task opens its card.
- [ ] **Step 2:** FAIL → implement → PASS, typecheck, lint. **Step 3:** Commit `feat(desktop): OpenRig › Topologie, the map and its panels (#164)`.

### Task 5: The confirmations

**Files:** Create `topology/{Write,Capture,Model,Fresh,Stop}.tsx`. Tests: `test/ide/openrig-topology-actions.test.tsx`.

- [ ] **Step 1: Failing tests** for `ecrire`, `capture`, `modele`, `neuf`, `arreter`: the true words of the spec's §5; defaults with and without a coordinator; the tasks listed before the stop; « arrêté » plus « Redémarrer ce siège » after a half failure; adopted greyed with its reason; changing machine or closing drops a late answer; a capture forgotten at closing.
- [ ] **Step 2:** FAIL → implement → PASS. **Step 3:** Commit `feat(desktop): what one can do to an agent, said before it is done (#164)`.

### Task 6: The switch and the proof

**Files:** Modify `nav/state.ts` (`rigs` → `topology`, old links land there), `OpenRigRail.tsx`, `OpenRigView.tsx`, `Overview.tsx`, `SessionPage.tsx`, `rigCommands.ts`, the guide, `e2e/*`; delete `sections/Rigs.tsx`, `sections/RigCard.tsx`; create `docs/whats-up/<version>/openrig-topology.*`.

- [ ] **Step 1:** Failing navigation tests → implement → PASS.
- [ ] **Step 2:** Playwright per state, dark and light, compared by eye with the mockup; fix what differs.
- [ ] **Step 3:** The trial of the spec's §7. **Step 4:** Guide, clip, whole suites one at a time. Commit `feat(desktop): Topologie replaces Rigs (#164)`.
