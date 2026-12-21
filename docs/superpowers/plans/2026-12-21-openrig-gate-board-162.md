# Ledge as OpenRig's gateway, the Missions board, answers in the task (#162) — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Every OpenRig question and request goes through Ledge: a relay connector bound to the person `ledge`, a
Missions board (À toi · En attente · En cours · Livré) with one card per chain, a drawer to read and answer in the task,
and « + Nouvelle demande » sent to the coordinator.

**Architecture:** Two daemon modules. `openrigGate.ts` owns the OpenRig side of the person `ledge`: one-time setup
(relay pull profile, binding, default person, app credential), the outbox pull/ack loop with a local journal, and
answers through Core's `/api/apps/v1`. `openrigBoard.ts` turns queue chains (reusing `openrigMissions.ts`'s walk), human
asks and seat activity into cards and pushes `openrig.boardChanged`. Desktop gets a « Missions » section with the board,
the drawer and the new-request dialog.

**Tech Stack:** TypeScript, zod, vitest, React, Playwright. OpenRig ≥ **0.8.1** (Core app API and relay pull mode; installed on this machine on 2026-12-21).

**Spec:** `docs/mockups/ledge-openrig-gate-board-flow.html` (sections 1–10), `docs/mockups/ledge-openrig-gate-missions.html`,
issue kl-ledge/ledge#162. OpenRig references (0.8.1 package): `daemon/docs/reference/gateway-relay.md`, `core-app.md`.
Depends on #163's plan (`docs/superpowers/plans/2026-12-21-openrig-coordinator-163.md`): `OpenRigState.receiver`,
`COORDINATOR_SEAT`, `operatorOf()`.

Owner decisions (2026-12-21): D1 columns À toi · En attente · En cours · Livré, one row per mission; D2 one card per
chain, questions on the card they block; D4 new request → coordinator, « Me demander avant de lancer une équipe »
checked; D5 a card is « lâchée » after 15 min without activity while it holds open work, turns red, notifies once;
D6 progress = badge on the card + evening summary, no notification; D7 no Slack; D8 other machines later (each machine's
board is read from its own daemon through `@ledge/fleet`, no cross-machine relay).

## Global Constraints

- New wire messages and fields are optional and gated by a capability flag `daemon.openrigBoard`; older daemons keep
  `openrig.missions` and `openrig.asks` exactly as today, and Desktop falls back to them.
- Person `ledge@external` (handle `ledge`, connector `relay:ledge`) vs agent `coord-agent@ledge`: never mixed.
- Secrets: the relay inbound token and the `orapp_…` app token live in `~/.ledge/openrig/` files mode `0600`, created
  with exclusive create, never logged, never sent to Desktop or the phone, never put in a URL or an error.
- Making `ledge` the default person (`rig gateway default ledge`) and restarting OpenRig's daemon happen only on the
  owner's click in the setup card, whose text says so.
- HTTP to OpenRig goes to `http://127.0.0.1:<daemon.port>` without the proxy (use `localGet`'s `node:http` path, not
  global `fetch`).
- Relay custody: store an envelope durably (journal) **before** `POST /api/gateway/relay/outbox/ack`; dedup by `deliveryId`.
- An app answer id is saved durably with its payload **before** `POST /api/apps/v1/answers/:answerId`; a retry reuses it.
- Copy fixed by the mockup: columns « À toi », « En attente », « En cours », « Livré »; kinds « Question », « Autorisation »,
  « Choix d'équipe », « Bloquée », « Attente prévue », « Lâchée »; « personne n'y travaille »; « Masquer les livrées »;
  drawer tabs « Fil », « Preuves », « Historique »; reply modes « Répondre », « Commenter », « Dire maintenant »,
  « Relancer »; « + Nouvelle demande »; « Me demander avant de lancer une équipe »; « Écrire à Ledge ».
- Visible text via the Desktop catalogue (fr typed, en mirror). Phone and TUI are not in this plan (no mockup).
- Tests: `pnpm --filter @ledge/protocol test`, `pnpm --filter @paradow/ledge test -- <file>`, `pnpm --filter @ledge/fleet test`,
  `pnpm --filter desktop test -- <file>`, `pnpm typecheck`. One heavy suite at a time.

## Review Focus

- The outbox lists the same `deliveryId` again after a crash between journal write and ack: one card notification,
  not two, and the ack is retried (Task 2).
- OpenRig 0.7.x (no `/api/apps/v1`, 404) or the app token missing: answers still go through `/api/mission-control/action`
  as today, and the gate card says what is missing (Tasks 2, 3).
- A question answered elsewhere (TUI, another device) while the drawer is open: buttons grey out from `answers[]`,
  and a late click gets `already` instead of a second answer (Task 3, Task 6).
- A chain longer than `CHAIN_MAX` or a row whose predecessor was erased: the card still shows, marked partial (Task 4).
- The board with 200+ open rows and the daemon down: the last board stays with « hors ligne » instead of an empty board (Tasks 4, 6).

---

### Task 1: Protocol — board, request, unblock, note, gate messages

**Files:**
- Modify: `packages/protocol/src/openrig.ts` (after the missions schemas, ~l.604), `packages/protocol/src/messages.ts` (`ServerMessageSchema` l.188-207, `ClientMessageSchema` l.321-341, capabilities l.146)
- Test: `packages/protocol/test/openrigBoard.test.ts` (new)

**Interfaces — Produces** (all exported with their `type` aliases):
- `BoardColumnSchema = z.enum(['mine','waiting','running','delivered'])`
- `BoardKindSchema = z.enum(['question','permission','team_choice','blocked','held','stalled','unclaimed','working','delivered','denied','canceled'])`
- `BoardCardSchema = { id: string /* root qitemId */, column, kind, since: string, title: string (≤ 300), mission?: string,
  waitsOn?: { kind: 'question'|'row'|'wake'|'nobody'; text: string; qitemId?: string; at?: string },
  holder?: { seat: string; activity?: string; step?: string }, asks: string[] /* HumanAsk ids */, updates: number /* unseen progress */,
  stalledSince?: string, partial?: boolean }`
- `GateStatusSchema = { state: 'ready'|'not_set_up'|'needs_restart'|'openrig_too_old'|'unreachable'; isDefault: boolean; appAnswers: boolean; lastEventAt?: string; message?: string }`
- `openrig.board {requestId, machineId?}` → `openrig.boardChanged {requestId?, machineId?, openrig: 'ok'|'absent'|'stopped'|'unreachable', gate: GateStatus, coordinator?: { seat: string; state: RigKernelState; activity?: string; handling: number }, missions: {id: string; title: string}[], cards: BoardCard[], partial?: boolean, error?: string}`
- `openrig.card {requestId, machineId?, id}` → `openrig.cardDetail {requestId, machineId?, id, thread: {at, by, text, kind: 'note'|'ask'|'answer'|'handoff'}[], proofs: {kind: 'branch'|'pr'|'ci'|'review'|'evidence'; label: string; ref: string}[], history: {at, from, to, state}[], error?}`
- `openrig.request {requestId, machineId?, id /* ^[A-Za-z0-9-]{8,64}$ */, text, project?, branch?, mission?: string | null, target: {kind:'coordinator'} | {kind:'mission'; id: string} | {kind:'seat'; seat: string}, doneWhen?, urgency: 'routine'|'urgent', askBeforeTeam: boolean}` → `openrig.requested {requestId, ok, qitemId?, wake?: string, error?}`
- `openrig.unblock {requestId, machineId?, qitemId, gesture: 'wake'|'reassign'|'resume'|'cancel', to?: string, reason?: string}` → `openrig.unblocked {requestId, ok, error?}`
- `openrig.note {requestId, machineId?, qitemId, mode: 'comment'|'say_now'|'relaunch', text}` → `openrig.noted {requestId, ok, qitemId?, error?}` (« Répondre » keeps `openrig.answer`)
- `openrig.gate.setup {requestId, machineId?, step: 'connect'|'restart'}` → `openrig.gate.setupDone {requestId, ok, failed?: 'env'|'binding'|'default'|'credential'|'restart', error?}`
- Capability `daemon.openrigBoard?: boolean`.

- [ ] **Step 1: Write the failing tests** — each message round-trips through `ServerMessageSchema`/`ClientMessageSchema`; `openrig.request` rejects an id of 7 chars and a `seat` target without `@`; an unknown `kind` in a card from a newer daemon fails only that card when parsed with the board's lenient reader `parseBoardCards(raw: unknown): BoardCard[]` (drops invalid cards, keeps the rest).
- [ ] **Step 2: Run** `pnpm --filter @ledge/protocol test -- openrigBoard` — Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the protocol tests and typecheck — Expected: PASS.
- [ ] **Step 5: Commit** `feat(protocol): the OpenRig board, requests, unblock gestures and gate setup (#162)`

### Task 2: Daemon — `openrigGate.ts`: setup, outbox custody, gate status

**Files:**
- Create: `packages/ledge/src/daemon/openrigGate.ts`
- Modify: `packages/ledge/src/daemon/openrig.ts` (export `localGet` and add `localPost(port, path, body, headers)` on the same `node:http` path)
- Test: `packages/ledge/test/openrig-gate.test.ts` (new)

**Interfaces:**
- Produces: `createGate(deps: { state: () => Promise<OpenRigState>; run: RigRun; http: RigHttp; dir: string /* ~/.ledge/openrig */; now?: () => number; fs?: … }): GateService`
  with `status(): Promise<GateStatus>`, `setup(step: 'connect'|'restart'): Promise<{ ok: boolean; failed?: …; error?: string }>`,
  `pull(): Promise<GateEnvelope[]>` (new envelopes only), `journal(): Promise<GateEnvelope[]>` (last 500), `appToken(): Promise<string | null>`.
  `GateEnvelope = { deliveryId: string; intent: 'decision'|'update'; outcome: 'interrupt'|'notify'|'digest'; summary: string; body: string; replyRef: string | null; items?: { qitemId: string; summary: string; replyRef: string | null }[]; receivedAt: string }` (internal, not on the wire).
- Files in `dir`: `relay.env` (`OPENRIG_RELAY_MODE=pull`, `OPENRIG_RELAY_INBOUND_TOKEN=<32 random bytes base64url>`), `app-token` (`orapp_…`), `gate.jsonl` (journal), `answers.jsonl` (Task 3). All mode `0600`, dir `0700`.

Setup `connect` runs in order, stopping at the first failure and naming it: write `relay.env` if absent (`env`);
`rig gateway human set ledge binding.0 relay:ledge:file:<dir>/relay.env:primary:handle=ledge` (`binding`);
`rig gateway default ledge` (`default`); `POST /api/apps/v1/credentials {appId:'ledge', actors:['ledge@external'], job:'human-answer', attribution:'app-attributed'}` and save `token` to `app-token` with exclusive create (`credential`; a 404 means OpenRig < 0.8.1 → `openrig_too_old`, the rest of the setup stays done). Then status is `needs_restart` until the outbox answers. Setup `restart` runs the existing `daemon.stop` then `daemon.start` actions through `openrig.act` (`restart`).

Status rules: OpenRig version < 0.8.1 → `openrig_too_old`; no `relay.env` or `rig gateway human show ledge --json` without a `relay:ledge` binding → `not_set_up`; outbox `401`/`503 human_registry_unavailable` with the binding present → `needs_restart`; daemon down → `unreachable`; else `ready`. `isDefault` from `rig gateway default --json`; `appAnswers` = `app-token` exists.

Pull: `GET /api/gateway/relay/outbox?limit=200` with `Authorization: Bearer <inbound token>`; for each delivery not yet in the journal: append to `gate.jsonl` (fsync), then `POST /api/gateway/relay/outbox/ack {deliveryId}`; an ack answering `alreadyAccepted` or `404 unknown_delivery` is fine; a `503` is retried on the next pull. Started by `server.ts` every 5 s while OpenRig runs, and right away on each `/api/events` wake that `openrigHuman` already receives.

- [ ] **Step 1: Write the failing tests** (fake `run` + fake `http` routing by path):
  - `connect writes relay.env 0600, binds ledge, makes it default, saves the app token, in that order` (assert `calls`, file modes, token file content, and that no call/argument/log contains the token values).
  - `connect stops at the binding when rig refuses, and names it` (`failed: 'binding'`, no `gateway default` call).
  - `a 404 on credentials leaves the relay set up and reports openrig_too_old`.
  - `pull journals before it acks` (fake fs records order: append then POST).
  - `a delivery already journaled is acked again but not returned as new` (crash between journal and ack).
  - `a 503 ack keeps the envelope pending for the next pull`.
  - `status: not_set_up / needs_restart / ready / unreachable` from the fakes above.
- [ ] **Step 2: Run** `pnpm --filter @paradow/ledge test -- openrig-gate` — Expected: FAIL.
- [ ] **Step 3: Implement**; wire `createGate` in `server.ts` next to `createHumanChannel` (l.401) with `dir = join(ledgeHome, 'openrig')`.
- [ ] **Step 4: Run** the file and `pnpm --filter @paradow/ledge typecheck` — Expected: PASS.
- [ ] **Step 5: Commit** `feat(daemon): Ledge's relay connector for the person ledge (#162)`

### Task 3: Daemon — answers through the Core app API, with a fallback

**Files:**
- Modify: `packages/ledge/src/daemon/openrigHuman.ts` (`answer`, l.367-384)
- Test: `packages/ledge/test/openrig-human.test.ts` (extend)

**Interfaces:**
- Consumes: `GateService.appToken()`.
- Produces: unchanged `answer(qitemId, HumanAnswer)`; with an app token, `choice` and `words` go to Core: `GET /api/apps/v1/requests/<qitemId>?actor=ledge@external` (Bearer app token) for `decisionRevision`, episode and the first unanswered question; save `{answerId, payload}` to `answers.jsonl`; `POST /api/apps/v1/answers/<answerId>` with `{job:'human-answer', actor:'ledge@external', requestId, questionId, episodeKey, expectedRevision, answer: {kind:'option', optionId} | {kind:'typed-reply', text}}`. `seen` and `resolve` keep `/api/mission-control/action`.

- [ ] **Step 1: Write the failing tests**:
  - `with an app token, a choice goes to /api/apps/v1/answers with the request's revision` (assert body, Bearer header, `answers.jsonl` written before the POST).
  - `a retry after a lost reply reuses the saved answerId` (first POST throws, second call → same path id).
  - `submission_incomplete → GET /answers/<id> then retry; outcome mapping recorded|answered unchanged`.
  - `409 stale revision → error 'already'` (answered elsewhere).
  - `without an app token, or on 404 from /api/apps/v1, the answer goes through mission-control as today` (existing tests stay green).
- [ ] **Step 2: Run** `pnpm --filter @paradow/ledge test -- openrig-human` — Expected: FAIL on the new tests.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** — Expected: PASS.
- [ ] **Step 5: Commit** `feat(daemon): answer OpenRig questions as the app « ledge » (#162)`

### Task 4: Daemon — `openrigBoard.ts`: chains to cards, columns, stalled cards

**Files:**
- Create: `packages/ledge/src/daemon/openrigBoard.ts`
- Modify: `packages/ledge/src/daemon/openrigMissions.ts` (export the chain walk it already has: `walkBack(row, rows): Row[]`, `forward(id): Promise<Row[]>`, `rigOf`, `isSweep`)
- Test: `packages/ledge/test/openrig-board.test.ts` (new; reuse `openrig-missions.test.ts`'s `node`, `rig`, `row`, `step`, `fakeRig` by moving them to `packages/ledge/test/openrig-fixtures.ts`)

**Interfaces:**
- Consumes: `operatorOf()` (receiver, #163), `HumanChannelService.list()`, `GateService.journal()`.
- Produces: `createBoard(deps: { state; http: RigHttp; asks: () => Promise<HumanAsk[]>; journal: () => Promise<GateEnvelope[]>; now?: () => number; seen: (cardId: string) => number /* last seen update count */ }): { read(): Promise<BoardRead>; detail(id: string): Promise<CardDetail>; stalledNow(): BoardCard[] }`
  where `BoardRead = Omit<OpenRigBoardChanged, 'type'|'requestId'|'machineId'|'gate'>`.
- Constants: `STALLED_MS = 15 * 60_000`, `DELIVERED_MS = 24 * 3_600_000`, `CHAIN_MAX = 8`.

Card rules (mockup section 2, decisions D2/D5). A chain = the rows linked by `handedOffFrom`/`handedOffTo` from a root; the card's column and kind come from the **last** row:
- À toi: an open ask to `ledge@external` blocking a row of the chain (attached to that card; `question`), a seat stopped on a permission escalation (`permission`), an ask tagged `ledge-goal:` (`team_choice`). An ask that blocks nothing known gets its own card.
- En attente: `state=blocked` with `blockedOn` a row (`blocked`, `waitsOn.row`); `blockedOn` `external:<x>` with a wake (`held`, `waitsOn.wake`); open work whose holder seat is idle for `STALLED_MS` (`stalled`, `stalledSince`); `pending` and not claimed (`unclaimed`, `waitsOn: {kind:'nobody', text:'personne n'y travaille'}`).
- En cours: claimed / in-progress (`working`); `holder.step` from the seat's role (`roleOf`), `holder.activity` from `rig ps --nodes` (`state.rigs[].nodes[].activity`).
- Livré: done within `DELIVERED_MS` with `no-follow-on` (`delivered`), `denied` / `canceled` (struck through, reason in `waitsOn.text`).
- The coordinator's own open rows not yet handed to a team form the « Coordinateur » cards (column by the same rules); `coordinator.handling` = their count.
- `updates` = count of `intent:'update'` envelopes in the journal for the chain's qitemIds minus `seen(card.id)`.
- `missions` from `mission:<id>` tags (no list route in OpenRig).

- [ ] **Step 1: Write the failing tests**, one per rule above, plus:
  - `a question attaches to the card it blocks` (work row `blockedOn` = ask qitemId → one card in À toi, `asks: [askId]`).
  - `a chain handed off twice is one card whose column follows the last row`.
  - `a holder idle 14 min is En cours, 15 min is Lâchée` (inject `now` and node `activity:'idle'` with last activity).
  - `a chain beyond CHAIN_MAX or with an erased predecessor is shown partial`.
  - `detail(id)` returns thread (notes + asks + answers in time order), proofs (`evidenceRef`, tags `pr:`, `branch:`, `review:`), history (handoffs).
- [ ] **Step 2: Run** `pnpm --filter @paradow/ledge test -- openrig-board openrig-missions` — Expected: FAIL (board), PASS (missions, after moving fixtures).
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** — Expected: PASS.
- [ ] **Step 5: Commit** `feat(daemon): the OpenRig board, one card per chain (#162)`

### Task 5: Daemon — wire the board, requests, gestures, notifications

**Files:**
- Modify: `packages/ledge/src/daemon/server.ts` (handlers next to l.1747-1773; push like `pushMissions` l.380-392; capability l.878), `packages/ledge/src/daemon/notices.ts:25`, `packages/ledge/src/mobile/push/triggers.ts:73`
- Modify: `packages/fleet/src/fleet.ts` (routing lists l.383-384, l.696-713), create `packages/fleet/src/openrigBoard.ts` (`useOpenRigBoard(client, machine): { read?: BoardRead & { gate }; error?; stale: boolean }`, `useCardDetail`, and senders `sendRequest`, `sendUnblock`, `sendNote`, `setupGate`)
- Test: `packages/ledge/test/server-openrig-board.test.ts` (new), `packages/ledge/test/daemon-notices.test.ts`, `packages/fleet/test/openrigBoard.test.ts` (new)

Commands each handler runs (all `rig … --json`, actor `ledge@external`):
- request: `queue create --source ledge@external --destination <coord-agent@ledge | the mission lead | seat> --id qitem-ledge-req-<id> --summary <first line ≤ 120> --body <text + « Projet », « Branche », « Fini quand » lines> --tags ledge-request[,project:<p>][,ask-before-team] [--mission <id>] --priority <routine|urgent> --verify`; returns the wake result from `--verify`. Mission target → its lead (the seat holding the mission's newest open row). Seat target refused with `seat_stopped` when the seat is not running.
- unblock: `wake` → `send <holder> "Ledge : la ligne <qitemId> attend ton travail."`; `reassign` → `queue fallback <qitemId> --destination <to> --reason <reason>`; `resume` → `queue update <qitemId> --state pending --note "Ledge : attente levée — <reason>"`; `cancel` → `queue update <qitemId> --state done --closure-reason canceled --note <reason>`.
- note: `comment` → `POST /api/mission-control/action {verb:'annotate', qitemId, text, actorSession:'ledge@external', authority:'primary-user', auditNotes:{client:'ledge'}}`; `say_now` → `send <holder> <text>`; `relaunch` → `queue create --source ledge@external --destination <holder> --reply-to <qitemId> --summary <…> --body <text>`.

Notifications (mockup « La suivre » table, D5, D6): a new `question` or `permission` card → island notice + phone push right away (urgent interrupts DND, as today); a card turning `stalled` → one notice, never again for the same `stalledSince`; `delivered` → one discreet notice; updates and handoffs → no notification; the evening summary → one notice at `EVENING_HOUR = 18` local time listing the day's updates by card, only if there were any.

- [ ] **Step 1: Write the failing tests**: each handler's argv; `seat_stopped`; the stalled notice fires once; no notice for an update; the evening summary at 18:00 with updates, none without; fleet routes `openrig.boardChanged` to the right machine and `useOpenRigBoard` falls back to `stale` on an older daemon without `daemon.openrigBoard`.
- [ ] **Step 2: Run** the three files — Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `pnpm --filter @paradow/ledge test -- server-openrig-board daemon-notices` and `pnpm --filter @ledge/fleet test` — Expected: PASS.
- [ ] **Step 5: Commit** `feat(daemon,fleet): board pushes, requests, unblock gestures and their notices (#162)`

### Task 6: Desktop — the Missions board, the drawer, the new request, the gate card

**Files:**
- Modify: `apps/desktop/src/nav/state.ts:13` (add `'missions'` first in `OPENRIG_SECTIONS`, default section), `apps/desktop/src/ide/openrig/OpenRigView.tsx:89-115,126-133`, `ide/openrig/model.ts` (`navCounts.missions` = À toi count), `ide/palette/rigCommands.ts`
- Create: `apps/desktop/src/ide/openrig/missions/Board.tsx`, `Card.tsx`, `Drawer.tsx`, `ReplyField.tsx`, `NewRequest.tsx`, `GateCard.tsx`, `model.ts`; styles in `apps/desktop/src/styles/openrig-board.css`
- Modify: `apps/desktop/src/i18n/fr.ts`, `en.ts` (namespace `t.ide.openrigPage.missions`)
- Test: `apps/desktop/test/ide/openrig-board.test.tsx`, `test/ide/openrig-board-model.test.ts` (new); e2e `apps/desktop/e2e/openrig-board.spec.ts` + fake daemon answers in `e2e/daemon.ts:43` and fixtures in `e2e/openrig-fixtures.ts`

**Interfaces:**
- Consumes: Task 5's fleet hooks and senders; `AskCard` (`apps/desktop/src/asks/AskCard.tsx:30`) for questions inside the drawer.
- Produces: `boardColumns(cards: BoardCard[], hideDelivered: boolean): Record<BoardColumn, BoardCard[]>` (order inside a column: À toi by urgency then age, others by age), `replyModes(card): ('answer'|'comment'|'say_now'|'relaunch')[]` (`answer` only with an open ask; `say_now` only with a running holder).

Screen, from the mockups: header bar (search « Chercher une mission, une tâche, un siège… », machine, « Passerelle Ledge · relay (pull) · OpenRig x.y.z », « en direct · dernier événement il y a N s », « ledge · personne par défaut »); the coordinator bar (« Ledge coordinateur · répartit N demandes », « Écrire à Ledge » opens its thread, « + Nouvelle demande »); four columns, one row per mission with the « Coordinateur » row first; the card (type + age with the coloured edge, title on 2 lines, what it waits on only when it waits, holder + live activity, « Détails › » on hover, update badge); the drawer (tabs Fil / Preuves / Historique, the ask's options via `AskCard`, the reply field with the four modes, the unblock buttons each with what it will do written under it, greyed when answered elsewhere); the new-request dialog (fields of the mockup, target default « Ledge choisit l'équipe », urgency Normale/Urgente, « Me demander avant de lancer une équipe » checked, footer « part de ledge@external vers coord-agent@ledge »); the gate card above the board while `gate.state !== 'ready'` (what is missing, « Connecter Ledge à OpenRig » for `connect`, which states that `ledge` becomes the default person, then « Redémarrer OpenRig » for `restart`, with the existing daemon confirm that lists what it cuts). Without `daemon.openrigBoard`, the section shows today's Overview. Opening a card marks its updates seen (stored per machine with the other prefs).

- [ ] **Step 1: Write the failing tests**: `boardColumns` ordering and hide-delivered; card shows waitsOn only when waiting; stalled card has the red class; drawer modes per `replyModes`; « Répondre » sends `openrig.answer`, the other modes `openrig.note`; « Réassigner » asks for the target seat then sends `openrig.unblock`; new request sends the defaults above; gate card buttons send `openrig.gate.setup` and say that `ledge` becomes the default person; older daemon → Overview.
- [ ] **Step 2: Run** `pnpm --filter desktop test -- openrig-board` — Expected: FAIL.
- [ ] **Step 3: Implement**, copy from the mockups word for word (French), English mirror.
- [ ] **Step 4: Run** the tests and `pnpm --filter desktop typecheck`; then `pnpm --filter desktop exec playwright test e2e/openrig-board.spec.ts`; zoomed screenshots of the board, a card per kind, the drawer (each tab, each mode), the dialog and the gate card, light and dark, compared to the mockups — Expected: PASS and matching.
- [ ] **Step 5: Commit** `feat(desktop): the OpenRig Missions board and its drawer (#162)`

### Task 7: « What's up ? » clip and full check

- [ ] **Step 1:** Record the clip per `docs/whats-up/README.md` (story: a question arrives in À toi, the drawer opens, « Répondre », the card moves to En cours; then « + Nouvelle demande »), French captions, fake daemon only.
- [ ] **Step 2: Run** `pnpm typecheck`, then one at a time `pnpm --filter @ledge/protocol test`, `pnpm --filter @paradow/ledge test`, `pnpm --filter @ledge/fleet test`, `pnpm --filter desktop test` — Expected: PASS.
- [ ] **Step 3: Commit** `docs(whats-up): the OpenRig Missions board (#162)`

Real check with the owner after merge: « Connecter Ledge à OpenRig », « Redémarrer OpenRig », a question from a seat reaches À toi and the island, answered from the drawer; `rig gateway human show ledge` reads `ready`.
