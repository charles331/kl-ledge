# OpenRig Missions (#217) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** One request is one mission: one card on the Missions board, followed from task to task until delivered, answered from its panel.

**Architecture:** The daemon mints a `mission:` tag when a request is sent. The board keeps building one card per chain of rows, then a new pure step groups these cards by mission. The Desktop shows the grouped card and a panel (Activité / Livrables / Demande), and attaches a task without a mission from its own card.

**Tech Stack:** TypeScript, zod (`@ledge/protocol`), Node daemon (`packages/ledge`), `@ledge/fleet` hooks, React (`apps/desktop`), vitest, Playwright.

**Spec:** `docs/superpowers/specs/2026-12-22-openrig-missions-217-design.md`. Mockup: `docs/mockups/ledge-missions-answer.html`.

## Global Constraints

- Node 24. Code, comments and commit messages in English; every visible text in `apps/desktop/src/i18n/fr.ts` **and** `en.ts`. French copy is the mockup's, word for word.
- New wire fields are optional; never rename or remove one. An older Desktop must still read a newer daemon's board, and the reverse.
- Ledge never guesses a link between a row and a mission, never writes generated text, percentages or progress bars.
- Every act on OpenRig is one of the person's clicks, as `ledge@external`. Processes use argument lists, no shell.
- Never « toujours autoriser » from the panel. A refusal never shows the action as done.
- Mission id: `/^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/`.
- Tests only through fakes: no test or subagent starts OpenRig, sends to a seat or writes to `~/.openrig`.
- Run targeted tests per task. Full vitest and Playwright runs one at a time on this PC (memory limits).
- No push, no PR without the owner's go.

## Review Focus

- A mission whose request row ended before the delay while a sub-task is still open: the card stays, with the request's title, never « Livré » (Task 3).
- The same request sent twice (retry after a timeout): same mission id, one card (Task 1).
- An answer the seat never acts on: « Réponse envoyée » must not last for ever; after `STALLED_MS` the normal rules apply (Task 5).
- A pending session prompt that changed since the panel was drawn: the click is refused as stale and says so, nothing is approved (Task 8).
- The mission list closes or another front attaches the task while the choice is open on the card: nothing is written twice and the card says so (Tasks 4, 6).

## File map

| File | Role |
|---|---|
| `packages/ledge/src/daemon/openrigRequests.ts` | mission id, instruction line, `attach`, gestures on one row |
| `packages/ledge/src/daemon/openrigMissionCards.ts` (new) | pure grouping of chain cards into mission cards |
| `packages/ledge/src/daemon/openrigBoard.ts` | chains, loose tasks, mission detail, sent answers |
| `packages/protocol/src/openrig.ts` | optional fields and `openrig.attach` |
| `packages/fleet/src/openrigBoard.ts` | `sendAttach` |
| `apps/desktop/src/ide/openrig/missions/` | `Card.tsx`, `AttachForm.tsx` (new), `Drawer.tsx`, `Need.tsx` (new), `Tasks.tsx` (new), `WriteBar.tsx` (new, replaces `ReplyField.tsx`), `Board.tsx`, `model.ts` |

---

## Lot 0 — the mission is born (branch `feat/217-lot-0-mission-id`)

### Task 1: Every request carries a mission

**Files:** Modify `packages/ledge/src/daemon/openrigRequests.ts`, `packages/ledge/assets/openrig/coordinator/agents/coordinator/guidance/role.md`, `openrig/CULTURE.md`; Test `packages/ledge/test/server-openrig-board.test.ts` and new `packages/ledge/test/openrig-requests.test.ts`.

**Interfaces — Produces:**
- `missionIdOf(text: string, requestId: string): string` → `ledge-<slug>-<suffix>`; slug: first line, accents removed, lower case, runs of other characters to `-`, at most 40 characters, no trailing `-`; suffix: first 8 letters or digits of the request id, lower case, a leading `qitem-` or `qitem-ledge-req-` skipped. Empty slug: `ledge-<suffix>`.
- `missionLine(mission: string): string` (French, one line), replacing `MISSION_TO_CHOOSE`, exactly:
  ``Mission : <id> — garde-la sur toute ligne créée pour cette demande, questions à la personne comprises (`rig queue create … --mission <id>`) ; pour découper le travail, ajoute `--slice <partie>` ; ne remplace pas les étiquettes d'une ligne que tu transmets.``
- `requestBody(m, mission: string): string` always ends with `missionLine(mission)`.

- [ ] **Step 1: Failing tests** (`openrig-requests.test.ts`)

```ts
expect(missionIdOf('Vérifier l’export CSV !\nsuite', '3F2a9c1e-77aa')).toBe('ledge-verifier-l-export-csv-3f2a9c1e');
expect(missionIdOf('🎉', 'abcd1234-x')).toBe('ledge-abcd1234');
expect(missionIdOf('x'.repeat(300), 'abcd1234')).toMatch(/^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/);
expect(missionIdOf('a', 'abcd1234')).toBe(missionIdOf('a', 'abcd1234')); // a retry
```
With a fake `run`: a request to the coordinator and one to a seat, both without a mission, pass `--mission ledge-…` and a body ending with `missionLine(id)`; a request with `mission: 'hold-lot-1'` passes that id and its line; a chosen mission is never replaced.
- [ ] **Step 2:** `pnpm --filter @paradow/ledge test openrig-requests` → FAIL.
- [ ] **Step 3:** Implement. Update the tests that pinned `MISSION_TO_CHOOSE` and « a seat is not asked to open one (#194) ».
- [ ] **Step 4:** Guidance, in French, same rule in both files: keep `--mission` on every row created for a request, questions to the person included; cut with `--slice`; a handoff keeps its tags, so do not pass `--tags` without repeating them. In `role.md`, « la rattacher à son projet et à sa mission » becomes: the mission is already on the row, keep it; join another one only when the person says so.
- [ ] **Step 5:** Run the two test files and `pnpm --filter @paradow/ledge typecheck` → PASS. Commit `feat(ledge): give every OpenRig request its own mission (#217)`.

### Task 2: Real trial (the controller with the owner, not a subagent)

- [x] Ask the owner for the request to use and their go to start OpenRig (`systemctl --user start openrig-daemon.service`, never from a pane's `rig daemon start`).
- [x] Send the request with the built lot 0. When it ends, count the rows of the work that carry the mission, are linked only, or are lost.
- [x] Check by effect: `POST /api/queue/<id>/tags` with `{ add, actorSession: 'ledge@external' }` on a test row; `session.decide` on a seat stopped at a prompt; `rig queue whoami` for a seat holding `mission:` + `slice:` without a scope folder. Done for the tags; `session.decide` on an OpenRig seat and `rig queue whoami` are not tried yet (spec, « Essai réel »).
- [x] Write the result in the spec, tell the owner. Lots 1 to 3 may be built meanwhile; they are not merged before this result.

## Lot 1 — the daemon (branch `feat/217-lot-1-daemon`)

### Task 3: One card per mission

**Files:** Create `packages/ledge/src/daemon/openrigMissionCards.ts`, `packages/ledge/test/openrig-mission-cards.test.ts`; Modify `packages/protocol/src/openrig.ts`, `packages/ledge/src/daemon/openrigBoard.ts`, `packages/ledge/src/daemon/boardNotices.ts`; Test `packages/ledge/test/openrig-board.test.ts`, `packages/protocol/test/openrigBoard.test.ts`, `packages/ledge/test/openrig-fixtures.ts` (`fakeRig`: exact repeated `tag` filter, `POST …/tags`).

**Interfaces — Produces:**
- `BoardCardSchema` gains `loose: z.literal(true).optional()`, `lead: z.string().optional()` (the seat the request was given to), `row: z.string().optional()` (the row that decided the column).
- `interface ChainCard { card: BoardCard; ids: Set<string>; row?: string; request?: { id: string; title: string; to: string; at: string }; open: boolean }` — `request` only for a chain started by the person.
- `groupByMission(chains: readonly ChainCard[], titles: ReadonlyMap<string, { id: string; title: string; to?: string }>): { card: BoardCard; ids: Set<string>; members: ChainCard[] }[]`.

Rules it must hold:
1. Mission of a chain: the **first** `mission:` tag met from its root down, delegations included, so a request's tag beats a team's. (`missionOf` takes the last one today.)
2. Card id: the first request's root row; without a request, `mission:<id>`. Title: the first request's; without one, the mission id. A chain with no mission keeps its card and id.
3. Column: `mine` if any member is `mine`; else `running`; else `waiting`; `delivered` only when no member is open. Deciding member: in `mine` the oldest `since`; in `running` the latest; in `waiting` by kind `stalled`, `unclaimed`, `blocked`, `held`, then the oldest; in `delivered` the request, else the latest. `kind`, `since`, `waitsOn`, `holder`, `stalledSince`, `row` come from it. `asks`: every member's, oldest first. `updates`: the sum. `partial` if any member is; a partial mission is never `delivered`: it stays `waiting`, kind `blocked`.
4. An open row whose chain was started by a seat, has no tag and is in no delegation: card with `loose: true`. Ended ones are not shown. Rows OpenRig made itself (`daemon@…` source, `openrig-notice:*`, `roster-ready`), sweeps, rows to a person and rows inside the operator's rigs stay hidden.
5. A mission with an open member and no request in the read: its rows are asked once with `/api/queue/list?tag=mission:<id>` and its title and lead kept across reads.
6. The archive groups the same way and leaves out a mission with an open row.
7. `lastRow(card)` = the deciding row, `cardOf(row)` = the mission's card, for every member. `missions` lists the missions with an open row, with these titles.
8. `boardNotices`: a loose card is never said « lâchée ».

- [ ] **Step 1:** Failing unit tests of `groupByMission`, one per rule 2 and 3, among them: two members `mine` + `running` → `mine`; `running` + `blocked` → `running`; request done + one open task → not `delivered`, request's title; all ended → `delivered`; partial and ended → `waiting`.
- [ ] **Step 2:** Failing board tests from the real shapes of #54: request `ledge@external → MAX → LEAD` tagged `mission:M1`, `LEAD → BACK` created with `--mission M1`, `BACK → QA` untagged → 1 mission card + 1 loose card; the same with `BACK`'s row blocked on `QA`'s → 1 card; a delegated row tagged `mission:TEAM` under the request → 1 card, mission M1; old tag with no request → 1 card titled by its id; ended loose row → no card; daemon notice → no card.
- [ ] **Step 3:** Run both files → FAIL.
- [ ] **Step 4:** Implement. Keep the existing per-chain logic; group at the end of `read` and in `archive`.
- [ ] **Step 5:** `pnpm --filter @paradow/ledge test openrig-mission-cards openrig-board server-openrig-board daemon-notices` and `pnpm --filter @ledge/protocol test` → PASS. An existing test changes only where the spec changes the rule; name each in the commit body. Reads: still two list calls when no mission needs rule 5.
- [ ] **Step 6:** Commit `feat(daemon): one card per mission on the Missions board (#217)`.

### Task 4: Attach a task, act on one row

**Files:** Modify `packages/protocol/src/openrig.ts` and its message unions, `packages/ledge/src/daemon/openrigRequests.ts`, `server.ts`, `packages/fleet/src/openrigBoard.ts` (and `fleet.ts` where the other board messages are routed); Tests: `openrig-requests.test.ts`, `server-openrig-board.test.ts`, `packages/fleet/test/openrigBoard.test.ts`.

**Interfaces — Produces:**
- `openrig.attach` `{ requestId, machineId?, qitemId, mission: string | null }` (`null`: a new mission named from the task) → `openrig.attached` `{ requestId, machineId?, ok, mission?, error? }`; errors `already`, `not_found`, `invalid`, `refused`, `unreachable`, `openrig_stopped`.
- `sendAttach(client, machine, { qitemId, mission }): Promise<OpenRigAttached>`.
- `openrig.unblock` and `openrig.note` gain `row?: string`: the act goes to that row only. With `row`, `cancel` drops that row alone. `openrig.note` gains `to?: string` (`say_now` only, a seat address).

- [ ] **Step 1:** Failing tests: attach reads the row again; it already has a `mission:` tag → `already`, no POST; else one `POST /api/queue/<open row>/tags` with `{ add: ['mission:M1'], actorSession: 'ledge@external' }`; `null` → an id by `missionIdOf(title, row id)`; an id that is not a mission id → `invalid`. `cancel` with `row` on a card that follows a delegation drops one row; without `row` as today. `say_now` with `to` sends to that seat; `to: '-x'` → `invalid`. `relaunch` creates its row with the card's mission (`--mission`) and `missionLine` at the end of its body; a card without a mission relaunches as today. `missionIdOf('Mettre en œuvre', 'abcd1234')` → `ledge-mettre-en-oeuvre-abcd1234` (`œ` → `oe`, `æ` → `ae`).
- [ ] **Step 2:** Run → FAIL. **Step 3:** Implement; the server pushes the board after an attach. **Step 4:** Run → PASS, plus typecheck of protocol, fleet, ledge, desktop.
- [ ] **Step 5:** Commit `feat(ledge): attach an OpenRig task to a mission, act on one task (#217)`.

### Task 5: The mission's detail and the answer sent

**Files:** Modify `packages/protocol/src/openrig.ts`, `packages/ledge/src/daemon/openrigBoard.ts`, `server.ts`; Tests `openrig-board.test.ts`, `server-openrig-board.test.ts`.

**Interfaces — Produces:**
- `OpenRigCardDetailSchema` gains, all optional: `tasks: { id, title, seat, state: 'mine'|'running'|'waiting'|'done'|'canceled', kind?: BoardKind, at, text?, loose? }[]` (one per row that is a piece of work, `id` the row a gesture takes); `request: { at, text, followups: { at, text }[], answers: { at, question, text }[] }` (without the mission line Ledge added); `proofs[].state?: 'open'|'merged'|'closed'|'passed'|'failed'|'unverified'`.
- `BoardCardSchema` gains `sent: { at, seat, what: 'answered'|'allowed'|'refused'|'woken'|'lifted' }` optional.
- `BoardService.sent(row: string, what, at?: number): void` and `sentTo(seat: string, what): void`.

Rules: a card with `sent` is `waiting` unless another ask waits on the person. `sent` ends when its seat is seen working after `at`, when a row it holds changes by its hand after `at`, or after `STALLED_MS`. It lives in memory only. The server calls it after a successful `openrig.answer` (`permission` question with option `oui`/`yes`/`allow` → `allowed`, `non`/`no`/`deny` → `refused`, else `answered`), `openrig.unblock` (`wake` → `woken`, `resume` → `lifted`), and `session.decide` on a session with a `rig.seat`. A PR's state is told only from what the daemon already knows of that PR or a tag that says it; otherwise `unverified`. Opening a PR never reads as merged.

- [ ] **Step 1:** Failing tests: detail of a mission with two parallel tasks, a follow-up request and an answered ask; `pr:12` alone → `unverified`; answer → `waiting` + `sent.allowed`; seat working → `running`, no `sent`; nothing for 15 min → `stalled`; a second ask open → stays `mine`; the queue's own change to the row (auto-unpark) does not count as the seat working.
- [ ] **Step 2:** Run → FAIL. **Step 3:** Implement. **Step 4:** Run → PASS.
- [ ] **Step 5:** Commit `feat(daemon): a mission's tasks, request and sent answers (#217)`.

## Lot 2 — card and panel (branch `feat/217-lot-2-panel`)

### Task 6: Board and card

**Files:** Modify `Board.tsx`, `Card.tsx`, `model.ts`, `Archive.tsx` as needed, `openrig-board.css`, `fr.ts`, `en.ts`; Create `AttachForm.tsx`; Tests `apps/desktop/test/ide/openrig-board.test.tsx`, `openrig-board-model.test.ts`.

**Interfaces — Consumes:** `BoardCard.loose/lead/row/sent`, `sendAttach`. **Produces:** `openSeat(card): (() => void) | undefined` from `sessionOfSeat(sessions, seat, machine)` + `dispatch({ type: 'open', id })`.

- [ ] **Step 1:** Failing tests: no `rowheader` left, four columns with their cards; strip, search, « Masquer les livrées », « Archives », « + Nouvelle demande » still there; a waiting card's agent name is its own button that opens the session on that machine and does not open the panel, plain text without a session; « Sans mission ▾ » opens the form in the card, not the panel, with « Choisir une mission… » and nothing preselected, « Nouvelle mission », « Définitif : OpenRig ne permet pas de le retirer. », « Rattacher », « Annuler »; submitting sends `openrig.attach`; `already` shows « Cette tâche a déjà une mission. »; `sent` labels « Réponse envoyée », « Autorisé une fois », « Refusé », « Réveil envoyé », « Attente levée ».
- [ ] **Step 2:** Run → FAIL. **Step 3:** Implement: the card is a container with a stretched details button, never a button inside a button; keyboard focus visible on each control. Remove `lanesOf`, `lanesShown` and their tests.
- [ ] **Step 4:** Run → PASS. Commit `feat(desktop): one card per mission, attach a task from its card (#217)`.

### Task 7: The panel's three tabs

**Files:** Modify `Drawer.tsx`, css, i18n; Create `Tasks.tsx`; Tests as Task 6.

- [ ] **Step 1:** Failing tests: header (« Missions › <état> », title, « Responsable · <lead> », or « Sans mission · créée par <seat> »), summary; tabs « Activité », « Livrables », « Demande » with Activité first; « En ce moment » absent when nothing runs; « Historique » newest first; « Voir toutes les tâches (N) » / « Masquer les tâches » inline, grouped « À toi », « En cours », « En attente », « Terminées », « Annulées », each row opening on owner, time, text and OpenRig reference; proof states in words, « non vérifié » included; request, « Compléments », « Ta réponse »; the need stays above the tabs on all three; × and Escape close; a detail without `tasks` (older daemon) shows thread, proofs and history under the same tabs with no task gesture.
- [ ] **Step 2:** Run → FAIL. **Step 3:** Implement; keep the drawer's `min(620px, 100%)`. **Step 4:** Run → PASS. Commit `feat(desktop): the mission panel, Activité, Livrables and Demande (#217)`.

## Lot 3 — answers and gestures (branch `feat/217-lot-3-answers`)

### Task 8: Answer and act from the panel

**Files:** Create `Need.tsx`, `WriteBar.tsx`; Modify `Drawer.tsx`, `Tasks.tsx`, `model.ts`, css, i18n; Delete `ReplyField.tsx`; Tests `openrig-board.test.tsx`.

**Interfaces — Consumes:** `answer(qitemId, a)`, `session.decide` with `expect` as the thread's decision card sends it, `sendUnblock`/`sendNote` with `row`/`to`.

- [ ] **Step 1:** Failing tests, one per line of the spec's table « Agir depuis le panneau »: question (options, « Répondre autrement… »); permission on the queue; permission from the seat's session `pending` shows its exact command and sends `session.decide` `accept`/`deny` with `expect`, never `always`; a `stale` refusal says « La demande a changé : relis-la avant de répondre. » and approves nothing; permission with no command → « La commande exacte n’est pas connue ici. Ouvre la session pour la lire et répondre. » and no button; « Réveiller <agent> »; ⋯ on a live task: « Lever l’attente… » only when held, « Réassigner… », « Annuler la tâche… », with « Ta raison (facultatif) », sending `row`; two asks: the oldest first, the next after it; after an answer « <libellé> · <agent> » and « La reprise n’est pas encore confirmée. »; write bar: recipients are the mission's seats without one stopped on a permission, sends `say_now` with `to`, absent on a delivered mission.
- [ ] **Step 2:** Run → FAIL. **Step 3:** Implement. **Step 4:** Run → PASS. Commit `feat(desktop): answer and act on a mission from its panel (#217)`.

### Task 9: End to end, looks and notes

**Files:** Modify `apps/desktop/e2e/openrig-board.spec.ts`, `openrig-fixtures.ts`, `daemon.ts`, `CHANGELOG.md` (unreleased notes, if the file has them), `docs/guides/` where the board is described.

- [ ] **Step 1:** e2e of #217's walkthrough on the fake daemon: two parallel tasks → « À toi »; blocker visible on the three tabs; one click to the blocked agent's session; allow, then refuse; « En attente » until the resume; delivered. Attach a task from its card.
- [ ] **Step 2:** `pnpm --filter desktop test:e2e openrig-board.spec.ts` → PASS. Captures with `SHOTS`, light and dark, 1920 px and 820 px, compared with the mockup.
- [ ] **Step 3:** `pnpm lint`, `pnpm typecheck`, desktop, ledge, fleet and protocol tests → PASS. Commit `test(desktop): #217 walkthrough end to end`.
