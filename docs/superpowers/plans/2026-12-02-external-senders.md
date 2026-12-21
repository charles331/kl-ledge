# External senders Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A program outside Ledge (same machine, owner's account) sends a message or gives a task with `ledge send` /
`ledge task give … --from <name>`, reaches Ledge sessions and OpenRig seats, and lists recipients with `ledge who --json`.

**Architecture:** The external sender is a new optional `external` field on three client messages in `@ledge/protocol`;
the daemon gives it the internal id `ext:<name>` and a display name `<name> (hors Ledge)`, accepts it in the mailbox and
in tasks without a session key, and never types anything back to it. Seats Ledge already types into keep the mailbox;
other seats get messages through `rig send`, and every task to a seat becomes an OpenRig queue row (fire and forget).

**Tech Stack:** TypeScript, zod, Node 24, vitest, `ws`. pnpm monorepo.

**Spec:** `docs/superpowers/specs/2026-12-02-external-senders-design.md` (approved 2026-12-02, §7 calls included).

## Global Constraints

- Node 24; `pnpm --filter @paradow/ledge test`, `pnpm --filter @ledge/protocol test`, `pnpm typecheck`.
- Every new field goes into `@ledge/protocol` first (zod). Internal packages export raw `src/*.ts`; relative imports end in `.js`.
- Processes (`rig`) start with `execFile` and an argument list, never a shell; `rig` runs with `http_proxy`/`https_proxy`/`HTTP_PROXY`/`HTTPS_PROXY` unset.
- CLI and daemon lines follow the existing French lines. No screen change: no new icon, colour or badge anywhere.
- Comments are prose: one full sentence on what a thing is for or why.
- No reachability from another machine: no HTTP route, no new listener.
- Work only in `/home/gch/development/github.com/Paradow-dev/ledge-worktrees/eli-external-senders` (branch `docs/external-senders`); never in the main checkout. No push.

## Review Focus

1. A script retries after a timeout: the same `rid` must not deliver twice (mailbox `seen` already dedups by rid; the CLI must reuse one rid per invocation). Test in Task 2.
2. An external name differing only by case from a live session (`eli` vs `Eli`) or equal to a seat's OpenRig session name: refused. Test in Task 2.
3. A session ends while holding a task an external program gave: the task drops, and nothing is typed anywhere for the external giver. Test in Task 3.
4. `rig` missing or its daemon down while forwarding: a plain refusal (external) or a later notice (session), never a silent success. Test in Task 5.
5. An agent replies to an external message with `ledge send <name>`: refused with a clear line ("<name> est un programme hors Ledge : pas de réponse possible"), not "aucune session". Test in Task 2.

---

### Task 1: Protocol — external sender and recipient rules

**Files:**
- Create: `packages/protocol/src/external.ts`
- Modify: `packages/protocol/src/messages.ts:412` (`session.message`), `:418` (`message.read`); `packages/protocol/src/tasks.ts:100` (`TaskCmdSchema`); `packages/protocol/src/index.ts` (export)
- Test: `packages/protocol/test/external.test.ts`

**Interfaces:**
- Produces:
  - `EXTERNAL_NAME_MAX = 32`; `ExternalNameSchema = z.string().regex(/^[a-z0-9][a-z0-9-]{0,31}$/)`
  - `externalId(name: string): string` → `` `ext:${name}` ``; `isExternalId(id: string): boolean`; `externalNameOf(id: string): string | undefined`
  - `externalLabel(name: string): string` → `` `${name} (hors Ledge)` ``
  - `external?: string` (ExternalNameSchema) on `session.message`, `message.read`, `task.cmd`. When present, `from`/`by` must equal `externalId(external)` (checked by the daemon, Task 2).
  - `type Recipient = { via: 'ledge' | 'openrig'; reachable: boolean; seat?: string; reason?: string }`
  - `recipientOf(s: Pick<Session, 'name' | 'source' | 'state' | 'archivedAt' | 'tmuxSession' | 'backend' | 'rig'>): Recipient`

- [ ] **Step 1: Write the failing tests** in `external.test.ts`:
  - `externalId('gitlab-watch') === 'ext:gitlab-watch'`, `isExternalId('ext:x')`, `!isExternalId('ab89')`, `externalNameOf('ext:x') === 'x'`.
  - `ExternalNameSchema` accepts `gitlab-watch`, `a1`; rejects `''`, `Eli` (uppercase), `-x`, `a b`, 33 characters.
  - `SessionMessageSchema`/`ClientMessageSchema` parses `{ type: 'session.message', rid: 'r', from: 'ext:gw', external: 'gw', to: 'Eli', text: 'hi' }`; same for `task.cmd` with `by: 'ext:gw', external: 'gw'`.
  - `recipientOf`: launcher + tmux + live → `{ via: 'ledge', reachable: true }`; hook_only → `{ via: 'ledge', reachable: false, reason: "<name> n'a pas été lancée par Ledge : impossible de lui écrire" }`; exited → reachable false, reason `"<name> s'est terminée : impossible de lui écrire"`; `rig: { seat: 'operator-agent@kernel', … }` live → `{ via: 'openrig', reachable: true, seat: 'operator-agent@kernel' }`; exited seat → reachable false.
- [ ] **Step 2:** `pnpm --filter @ledge/protocol test -- external` → FAIL (module missing).
- [ ] **Step 3:** Implement `external.ts`, the three optional fields, and the export. `recipientOf` reuses the refusal texts of `daemon/broadcast.ts` `refusalOf` (the seat refusal becomes the `openrig` route, not a reason).
- [ ] **Step 4:** Re-run → PASS; `pnpm --filter @ledge/protocol typecheck` clean.
- [ ] **Step 5:** Commit `feat(protocol): external sender field and recipientOf`.

### Task 2: Daemon — external messages, identity check, ambiguous names

**Files:**
- Create: `packages/ledge/src/daemon/external.ts`
- Modify: `packages/ledge/src/daemon/mailbox.ts:67-74` (`sessionNamed`), `:200-218` (`submit`), `:220-228` (`read`); `packages/ledge/src/daemon/crossSession.ts:30-75`; `packages/ledge/src/daemon/server.ts:1793` (`session.message`), `message.read` case; `packages/ledge/src/daemon/tasks.ts` `target()`
- Test: `packages/ledge/test/external.test.ts`, extend `test/mailbox.test.ts`, `test/crossSession.test.ts`

**Interfaces:**
- Consumes: Task 1 `externalId`, `externalLabel`, `isExternalId`, `externalNameOf`, `ExternalNameSchema`.
- Produces:
  - `externalRefusal(store: Pick<Store,'all'>, name: string): string | undefined` in `daemon/external.ts`: `"le nom <name> est déjà celui d'une session ou d'un siège"` when it equals (case-insensitive) a non-exited session's `name`, its `rig.seat`, or `ledge`.
  - `checkExternal(msg: { external?: string; from?: string; by?: string }): string | undefined`: refuses when `external` is set and `from`/`by` ≠ `externalId(external)`, or when `from`/`by` is an `ext:` id without `external`.
  - `sessionNamed(store, to): Session | { ambiguous: Session[] } | undefined` — matches a live session by `id` first, then by name; two live sessions with that name → `{ ambiguous }`. Callers refuse with `"deux sessions s'appellent <name> : <id1>, <id2> ; vise l'id"`.
  - `formatLedgeMessage(m: { …; external?: true })`: no `tool` attribute; note = `externalNote(from)` = `` `(message du programme ${from}, hors Ledge, pas de l'utilisateur ; pas de réponse possible)` ``. `stripNote` and `ledgeMessages` recognise it (`sender` = the label).

- [ ] **Step 1: Write the failing tests:**
  - mailbox: `submit({ rid:'r1', from:'ext:gw', external:'gw', to:'Eli', text:'Joffrey a commenté !118' })` → `accepted`; the typed text contains `from="gw (hors Ledge)"` and `pas de réponse possible`, and no `tool=`; `d.sent.record` not called.
  - mailbox: the same rid submitted twice → one delivery (Review Focus 1).
  - mailbox: `read({ id, by: 'ext:gw' })` returns the long body to its external sender.
  - `externalRefusal`: `eli` against live `Eli` → refusal; `operator-agent@kernel` against a session with `rig.seat` equal → refusal; `ledge` → refusal; `gitlab-watch` → undefined (Review Focus 2).
  - server: `session.message` with `from:'ext:gw'` and no `external` → refused; with `external:'gw'` and `from:'ext:other'` → refused.
  - `sessionNamed`: two live `Max` → `{ ambiguous }`; `ab89` → that session; server/tasks refuse with the exact « deux sessions s'appellent Max : … ; vise l'id ».
  - after an accepted message from `ext:gw`, `submit({ from: <a session>, to: 'gw', … })` → refused `"gw est un programme hors Ledge : pas de réponse possible"` (the mailbox keeps the external names it has delivered from, bounded by `MAX_SEEN`; an unknown name keeps today's « aucune session Ledge nommée … ») (Review Focus 5).
  - crossSession: `stripNote(externalNote('gw (hors Ledge)') + ' hi')` → `{ sender: 'gw (hors Ledge)', text: 'hi' }`; `ledgeMessages` parses a block without `tool`.
- [ ] **Step 2:** `pnpm --filter @paradow/ledge test -- external mailbox crossSession` → FAIL.
- [ ] **Step 3:** Implement. In `server.ts` `session.message`: run `checkExternal` then `externalRefusal` before `mailbox.submit`. In `mailbox.submit`, an `ext:` sender becomes `{ name: externalLabel(name), tool: undefined }` (make `Queued.sender.tool` optional) and skips `d.sent.record`.
- [ ] **Step 4:** Re-run → PASS; existing `broadcast.test.ts`, `send.test.ts`, `tasks.test.ts` still pass.
- [ ] **Step 5:** Commit `feat(daemon): accept messages from external senders; refuse ambiguous names`.

### Task 3: Daemon — tasks given by an external sender

**Files:**
- Modify: `packages/ledge/src/daemon/tasks.ts:100` (`tellGiver`), `:152-160` (`run`, `me`); `packages/ledge/src/daemon/server.ts:1878-1898` (`task.cmd`)
- Test: extend `packages/ledge/test/tasks.test.ts`

**Interfaces:**
- Consumes: Task 1 helpers; Task 2 `checkExternal`, `externalRefusal`.
- Produces: in `run`, `me = isExternalId(cmd.by) ? { id: cmd.by, name: externalLabel(externalNameOf(cmd.by)!) } : …`. External senders may `give`, `list`, `show`, `cancel` only (others refused: `"un programme hors Ledge confie, suit ou annule ; il ne tient pas de tâche"`). `server.ts` skips `notItsKey` when `checkExternal` passed and `msg.external` is set.

- [ ] **Step 1: Write the failing tests:**
  - give by `ext:gw` to a launcher session → task with `giver:'ext:gw'`, `giverName:'gw (hors Ledge)'`; the owner gets the usual `<ledge-task>` naming `gw (hors Ledge)`.
  - owner `done` → `mailbox.notify` never called with target `ext:gw`; `show` by `ext:gw` returns the result.
  - `cancel` by `ext:gw` → owner told, as for a session giver.
  - owner session exits → task `dropped`, no notify to `ext:gw` (Review Focus 3).
  - `take` by `ext:gw` → refused with the line above.
  - server: `task.cmd` with `external` and no `key` → accepted; a session `by` without `key` → still refused (#152 unchanged).
- [ ] **Step 2:** `pnpm --filter @paradow/ledge test -- tasks` → FAIL.
- [ ] **Step 3:** Implement; `tellGiver` returns early for `isExternalId(t.giver)`.
- [ ] **Step 4:** Re-run → PASS.
- [ ] **Step 5:** Commit `feat(daemon): external senders give, follow and cancel tasks`.

### Task 4: CLI — `--from`, timeouts, parseable task id

**Files:**
- Modify: `packages/ledge/src/cli/send.ts:9-60` (`sendArgs`, `sendMessage`), `packages/ledge/src/cli/task.ts:7-100` (`TASK_USAGE`, `taskArgs`, `taskOnClient`, `runTask`), the `ledge read` handler (reached from `main.ts` `case 'read'`: `ledge read <id> --from <name>` sends `message.read` with `by: externalId(name)`, `external: name`)
- Test: extend `packages/ledge/test/send.test.ts`, `packages/ledge/test/task-cli.test.ts` (create if absent)

**Interfaces:**
- Consumes: Task 1 `ExternalNameSchema`, `externalId`.
- Produces: `sendMessage(args, opts)` and `runTask(args, opts)` accept `--from <name>` anywhere in `args`.
  - Inside a session (`LEDGE_SESSION` or the Codex hook variable set) with `--from` → code 1, `"dans une session, tu écris en ton nom : retire --from"`.
  - Outside a session without `--from` → code 1, `"ledge send ne marche que dans une session lancée par Ledge, ou avec --from <nom> depuis un programme"` (same shape for `ledge task`).
  - Invalid name → code 1, `"--from : un nom en minuscules, chiffres et tirets (32 caractères au plus)"`.
  - External deadline `EXTERNAL_MS = 30_000` (sessions keep 4 s). One `rid` per invocation.
  - `ledge task give … --from` prints its first line as `tâche <id>` (Ledge task) or `ligne OpenRig <qitemId> : suis-la avec rig queue show <qitemId>` (seat, Task 5).

- [ ] **Step 1: Write the failing tests** (fake client as existing `send.test.ts` does): the three refusals above with exact lines; `--from gw` sends `{ from:'ext:gw', external:'gw' }`; `task give Eli "t" --from gw` sends `task.cmd` with `by:'ext:gw', external:'gw'` and no `key`, and prints `tâche t1`; the timeout used is 30 s for `--from`.
- [ ] **Step 2:** `pnpm --filter @paradow/ledge test -- send task-cli` → FAIL.
- [ ] **Step 3:** Implement; add `--from <nom>` lines to `TASK_USAGE` and `SESSIONS_USAGE`/send usage.
- [ ] **Step 4:** Re-run → PASS.
- [ ] **Step 5:** Commit `feat(cli): ledge send and ledge task from a program with --from`.

### Task 5: Daemon — forwarding to OpenRig seats

**Files:**
- Create: `packages/ledge/src/daemon/seatForward.ts`
- Modify: `packages/ledge/src/daemon/server.ts` (`session.message`, `task.cmd` give; build the forwarder next to `goals` at `:332` with `execRun(asLedge)` and the proxy variables removed; `startServer` option `seatForward?: SeatForwarder` for tests); `packages/protocol/src/tasks.ts` (`TaskResultSchema`: `qitem?: string`)
- Test: `packages/ledge/test/seat-forward.test.ts`

**Interfaces:**
- Consumes: `RigRun` (`daemon/openrig.ts:20`); Task 2 `sessionNamed`; Task 1 `recipientOf`.
- Produces:
  - `interface SeatForwarder { message(seat: string, sender: string, text: string): Promise<{ ok: true; retained?: true } | { ok: false; reason: string }>; task(seat: string, sender: string, title: string, text?: string): Promise<{ ok: true; qitem: string } | { ok: false; reason: string }> }`
  - `createSeatForwarder(run: RigRun): SeatForwarder`
  - `rig send` args: `['send', seat, `${sender} via Ledge : ${text}`]`, 30 s. Exit 0 → ok; output containing `Retained, not delivered` → `{ ok: true, retained: true }`.
  - `rig queue create` args: `['queue', 'create', '--source', `${slug(sender)}@external`, '--destination', seat, '--body', `${title}\n\n${text ?? ''}`.trim(), '--json']`, 30 s; `qitem` read from the JSON (`qitemId`, as `openrigGoals.ts:113` reads it). `slug`: lowercase, non `[a-z0-9-]` → `-`.
  - Routing in `server.ts`: message to a seat for which `mailbox` would refuse (hook_only or no pane) → forwarder; message to an adopted seat → mailbox, unchanged. Every `task.cmd give` to a seat → forwarder, reply `task.result` with `qitem`.
  - Ack, sender is a session: `message.ack` `queued`, or `task.result` with `forwarded: true` (new optional field in `TaskResultSchema`; the CLI prints `"tâche transmise à OpenRig pour <seat> ; son id t'arrivera"`), at once. The outcome comes later through `mailbox.notify(sender, …)`: the qitem id on success (`"ligne OpenRig <qitem> créée pour <seat> : suis-la avec rig queue show <qitem>"`), the reason on failure. A failed message is notified; a delivered one is not.
  - Ack, sender is external: await the forwarder, `accepted` / `refused` with `reason`, `task.result` with `qitem`.
  - `rig` not found (`code === null`) → reason `"OpenRig n'est pas joignable (rig introuvable)"`; other non-zero → `"OpenRig a refusé : <stderr first line>"`.

- [ ] **Step 1: Write the failing tests** with a fake `RigRun` recording args:
  - external message to a hook_only seat `operator-agent@kernel` → exact `rig send` args, ack `accepted`.
  - message to an adopted seat (`source:'rig'`, `tmuxSession`) → mailbox, fake `RigRun` not called.
  - external task to a seat → exact `queue create` args with `--source gw@external`, `task.result.qitem === 'q-123'`.
  - session sender task to a seat, `RigRun` fails → immediate `task.result` with `forwarded: true`, then one `mailbox.notify` to the sender containing `OpenRig a refusé` (Review Focus 4); `RigRun` succeeds → one notify containing `ligne OpenRig q-123`.
  - `RigRun` returns `code: null` for an external sender → refused `"OpenRig n'est pas joignable (rig introuvable)"`.
  - `Retained, not delivered` → accepted.
  - the env given to `execRun` has no `http_proxy`/`https_proxy` (unit test of the env wrapper).
- [ ] **Step 2:** `pnpm --filter @paradow/ledge test -- seat-forward` → FAIL.
- [ ] **Step 3:** Implement. Before relying on `--source <x>@external`, run once by hand from the worktree: `env -u http_proxy -u https_proxy rig queue create --source gw@external --destination <a test seat> --body test --json` against a scratch rig, then `rig queue show <id>` and `rig queue cancel`/close it; record in the commit message whether OpenRig flags the source as undelivered. If it does, switch the source to `ledge@external` with `from <sender>:` at the head of the body, and adjust the test.
- [ ] **Step 4:** Re-run → PASS; whole `pnpm --filter @paradow/ledge test` green (except the known flaky `hook.test` under load).
- [ ] **Step 5:** Commit `feat(daemon): forward messages and tasks to OpenRig seats`.

### Task 6: `ledge who --json` recipients, and the guide

**Files:**
- Modify: `packages/ledge/src/cli/sessions.ts:22-36` (`SessionRow`, `sessionRow`), `packages/ledge/src/cli/who.ts:40-50`; `docs/guides/ledge-guide.md` (section under « Ledge dans un terminal »)
- Test: extend `packages/ledge/test/who.test.ts`

**Interfaces:**
- Consumes: Task 1 `recipientOf`.
- Produces: `ledge who --json` rows = `SessionRow & Recipient` (`reachable`, `via`, `seat?`, `reason?`). `ledge status --json` unchanged; the `who` text table unchanged.

- [ ] **Step 1: Write the failing test:** `printWho({ json: true })` over a snapshot with a launcher session, a hook_only one and a seat → rows carry `{ via:'ledge', reachable:true }`, `{ via:'ledge', reachable:false, reason:"… n'a pas été lancée par Ledge : impossible de lui écrire" }`, `{ via:'openrig', reachable:true, seat:'operator-agent@kernel' }`.
- [ ] **Step 2:** `pnpm --filter @paradow/ledge test -- who` → FAIL.
- [ ] **Step 3:** Implement. Write the guide section « Écrire à une session depuis un script » (French): `ledge who --json` to pick a recipient (stable addresses: `ledge claude --name Hotfolder`, `@projet:<nom>`, a seat's name, or an id), `ledge send Hotfolder "…" --from gitlab-watch`, `ledge task give … --from` and `ledge task show <id> --from`, seats reached through OpenRig (task = queue row, followed with `rig queue show`), no reply to a program, and the hotfolder example as a systemd user timer (`watch-mr.service` + `watch-mr.timer`, `OnUnitActiveSec=15min`) whose script calls `ledge send` only when it printed something.
- [ ] **Step 4:** Re-run → PASS; `pnpm typecheck` and `pnpm test` green.
- [ ] **Step 5:** Commit `feat(cli): ledge who --json says who can be reached and how; guide for scripts`.
