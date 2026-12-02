# Cross-machine sessions, lot 2: tasks across machines (#81)

- **Spec:** `docs/superpowers/specs/2026-12-02-cross-machine-sessions-design.md` §5.6, §5.8, §7 lot 2; decisions D1-D8 (§10).
- **Base:** lot 1 (`feat/cross-machine-lot1`, d2c0be1e). This branch is `feat/cross-machine-lot2`, cut from that head.
- **Shipping:** one PR for lots 1 and 2, opened by the lead after review-qa accepts lot 2.
- **Screens:** no screen changes. Lot 3 draws the new fields.
- **Examples:** the PC declares the VM. Nova is a session on the PC, Otto a session on the VM.

## 0. At the head: dev-front's lot 3 data (qitem-20261202194643-1410c4d1)

These are fields only; no screen changes.

- **A2. A held send.**
  - The `sent` thread item gains an optional `held {machine, why: 'down' | 'late'}`. Its status stays `sending`.
  - At the ack it becomes `delivered` and loses `held`. It never becomes `read`.
  - Path: the hub calls `sent.hold(senderId, rid, held)`, which `history.holdSent` implements. `markSent` drops `held`.
- **A3. A send dropped before it arrived.**
  - The thread `notice` gains an optional `dropped {code: 'expired' | 'identity' | 'removed' | 'task_expired', address,
    machine}`. Such a notice has kind `other` and status `dropped`.
  - The `<ledge-notice>` the hub types carries `code` and `machine` attributes, and `ledgeNotice` reads them back.
  - A notice without these attributes is read as before.
- **C2. Accepting a new identity.**
  - `PeerStatus.identity` becomes `{was: {name, version, id6}, now: {…}}`.
  - Client: `peer.identity.accept {requestId, address, mode: 'send' | 'drop'}`. Server: `peer.identity.result {requestId,
    ok, sent, dropped, code?}`.
  - `send`: the new daemon is pinned and what waits goes to it.
  - `drop`: what waits is dropped, and each live sender gets the `identity` notice.
  - `ledge who` prints the id6 of each side.

## 1. Protocol (`packages/protocol`)

**Task fields** (`tasks.ts`), all optional:
- `giverMachine {daemonId, name, task}`, on the owner's side (the VM): a giver on another machine. `task` is the id of the
  giver's copy.
- `ownerMachine {link, name}`, on the giver's side (the PC): its copy of a task given to another machine. `link` is the
  outbox key it went by (`out:<entry>` or `in:<daemonId>`), `name` the address of the machine.
- `seenAt`, on a copy: when the owner's machine last told its state.

**Peer items** (`peer.ts`), as `PeerItem` kinds:
- `task`: a give, `{rid, from: PeerSender, to, task, title, text?, at}`. `task` is the copy's id.
- `task.change`: from the owner's machine, `{rid, task, state, ownerName, result?, entry: TaskLogEntry, at}`. `task` is the
  copy's id; `entry` is the log line written.
- `task.cancel`: from the giver's machine, `{rid, task, by: PeerSender, reason?, at}`.

**Peer frames:**
- `peer.tasks {requestId, ids}`: the giver's open copies on that link.
- `peer.tasks.result {requestId, tasks: [{task, state, ownerName, result?, log}], unknown: string[]}`.

**Codes** (`PEER_TEXT`):
- `task_seat_remote`: D7, « une tâche à un siège OpenRig d'une autre machine n'est pas suivie ».
- `task_pass_remote`: « une tâche ne passe pas à une autre machine ».
- `task_expired`: « expirée sur VM avant que son résultat te parvienne ».

**`task.result`** gains `held {machine, why}`, the same shape as the sent item's.

## 2. The owner's side (the VM)

**Receiving a `task` item** (`hub` → the new `deliverTask` dep):
- The server resolves `to`.
  - An OpenRig seat is refused with `task_seat_remote` (D7).
  - Otherwise the task is made through `tasks.receive`. Its giver is `remote:<daemonId>:<sid>`, `giverName` is the
    sender's name, and `giverMachine` is the link's address, its daemonId and the copy's id.
- The ack carries the task's local id in `args.task`.
- The dedup on (daemonId, rid) from lot 1 keeps a resend from making a second task.

**Changes going back.** `tasks.put` on a task whose giver is remote calls `toRemote(t, entry)` and types nothing locally.
That covers take, done, refuse, drop and a local pass. The hub turns each call into a `task.change` in `inKey(daemonId)`
or `outKey(entry)`.

**Cancel.** A `task.cancel` item is accepted only from the giver's machine (its daemonId) for a task it gave. The owner is
told as for a local cancel. A task already closed is acked with its state; the change it sends back settles the copy.

**Resync.** `peer.tasks` is answered from the tasks whose `giverMachine` matches that link's daemon. An id with no task
goes in `unknown`.

**Retention.** A closed task with a remote giver is kept 90 days, at most 1000 of them, separately from the local 7 days
and 300 (D3).

**Contact (D4).**
- A task makes a contact for as long as it exists: its owner may write to its giver.
- `inContact` is also true when an existing task links the two sessions.

## 3. The giver's side (the PC)

**`give` to `<machine>:<nom>`.**
- In `task.cmd`, the server calls `hub.address(to).give` before the seat route (an OpenRig seat routes locally as before).
- The hub makes the copy first: `tasks.copy(…)`, state `open`, `ownerMachine` set. It then puts the `task` item in the
  outbox and waits for the ack as a message does.
- The answer, all as `task.result`:
  - accepted: the copy, its `ownerName` set from the ack;
  - held: the copy and `held`;
  - refused: the copy is closed `refused` with the reason, and the give is refused.

**Copies in the task list.**
- `list` and `show` read the copy.
- `take`, `done` and `refuse` on a copy are refused: those happen on the owner's machine.
- `pass` of a copy is refused (`task_pass_remote`), and so is a pass to `<machine>:<nom>`.
- `cancel` closes the copy at once (`refused`, cancelled) and puts `task.cancel` in the outbox. A later change from the
  owner overrides the copy: the owner's state is the truth.

**A `task.change`.** It is accepted only for a copy whose `ownerMachine.link` is that link's key (`out:<entry>`, or on an inbound
link `in:<daemonId>`). The copy is updated (state, owner, result, log line, `seenAt`), and the giver
gets a `<ledge-task>` from `VM:Otto` as for a local change.

**Resync.**
- At each link, the giver side sends `peer.tasks` with its open copies there whose give left the outbox: a give still
  waiting there may reach the owner after the question, so the owner's silence about it would mean nothing.
- The answers settle each copy. An id in `unknown` closes its copy `dropped`, with the log line « expirée sur VM avant
  que son résultat te parvienne », and the giver is told.
- The resync runs on both directions of a link: a VM session may give a PC session a task within a contact (D4).

**An open copy with no news** reads « sans nouvelles de VM depuis le <date> » in `list` and `show`. After 90 days it reads
« résultat probablement perdu ». It is computed from `seenAt`; no new state is added.

**A program (`--from gw [--id k]`).**
- The give goes as above. The key's rid is the item's rid, so a retry answers the first give, kept by `retryKeys`.
- On the VM the giver reads « gw (hors Ledge, PC) ». Nothing is typed back to a program.
- `ledge task show --from gw <id>` reads the copy.

**The outbox.**
- `task` items count in the bound of 1000 with messages. `task.change` and `task.cancel` do not.
- A `task.change` waits 90 days. The other kinds keep their message wait (7 or 30 days).
- An expired `task` give closes its copy `dropped` (`dropped.code = expired`) and tells its giver.

## 4. Tests

- **Protocol:** the new items, frames and fields.
- **`remote-tasks.test.ts`** (the in-memory link of `remote-hub.test.ts`):
  - a give both ways, with take, done and the result back;
  - a give held while the VM is down, then delivered;
  - a resend that makes no second task;
  - a cancel from the PC, and a cancel that loses the race against a done;
  - a resync after a lost change;
  - an `unknown` copy closed `dropped` after 90 days;
  - a refusal to a seat (D7) and to a pass;
  - a change for a task not given to that entry, refused;
  - a program's give with `--id`;
  - a contact made by a task (D4).
- **A2, A3, C2:** history (held, dropped notices), `who`'s identity line, `peer.identity.accept` send and drop.
- **CLI:** `task list` and `show` of a copy, its held line and the « sans nouvelles » line.

## 5. The real SSH test

The scratchpad e2e is rerun at the end with three containers: PC, VM, and OLD on 0.72.0. Its cases:
- lot 1's cases;
- Nova gives Otto a task, Otto takes it and finishes it, and Nova gets the result;
- the PC is off when Otto finishes, and the result arrives at the next link;
- a give to OLD is refused as too old;
- `task list` on the PC with the VM down.

## 6. What appears in today's renderers (interim, the lead's 20:50Z message)

- **The raw address as the name, until lot 3.** This is the interim Guillaume accepted for lot 1.
  - A copy's `ownerName` is `VM:Otto`.
  - A received task's `giverName` is `PC:Nova`.
  - Desktop, the TUI and `ledge task` show these names as they are, so no task reads as a local session's.
- **The phone.** Tasks given to another machine are not in « À toi » (the settled mockup point), nor in the phone's other
  task lists: the daemon leaves copies out of what it sends to the phone.

Nothing else is visible. `held`, `dropped` and the identity's new shape are read only by lot 3.
