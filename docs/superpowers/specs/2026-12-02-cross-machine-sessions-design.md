# Cross-machine sessions: `ledge send`, `ledge task give` and `ledge who` across declared machines, with replies back

- **Issue:** #81.
- **Written:** 2026-12-02 by dev-back (ledge-dev), on Guillaume's go: « reformuler l'issue 81 sans chef et lancer une
  spec ».
- **Revised:** review-qa's seven findings on 6d993147.
- **Status:** draft for the owner. §10 lists the questions only Guillaume can answer.

## 1. Why

A Ledge session on one machine cannot reach the sessions of another machine declared in Settings › Machines:
- on the PC, `ledge who` lists only local sessions;
- `ledge send VM-test …` and `ledge task give VM-test …` are refused with « aucune session Ledge nommée VM-test ».

The case behind it: the agents on a VM keep working while the PC is off. A session on the PC hands them work and hears
back when it is on again.

Ledge has no master session. Any session can give the work, and the receiver answers whoever gave it.

## 2. Where we are (main @ v0.72.0, 90c7d0b0)

**Machines and links**
- `~/.ledge/machines.json` lists `local` first, then the remote machines. Each remote machine has:
  - an id (`[a-zA-Z0-9_-]{1,64}`);
  - a label (any non-empty text, `:` included);
  - an SSH alias;
  - possibly `disabled` (`protocol/src/machines.ts`).
- Desktop and `ledge tui` reach a remote machine through the local daemon:
  - the front opens `/ssh/<alias>` on the loopback WebSocket;
  - the daemon runs `ssh -T -o BatchMode=yes -o StrictHostKeyChecking=yes <alias> "bash -lc 'exec ledge bridge'"`
    (`transport/ssh.ts`);
  - on the remote, `ledge bridge` connects to that machine's daemon with that machine's own token (`cli/bridge.ts`).
- What these links do today:
  - the daemon sends a `snapshot` to every connection at once (`server.ts`);
  - `serveSsh` requires that snapshot before anything else;
  - the bridge validates both directions, so a frame type it does not know is dropped;
  - `ledge bridge` takes no arguments and ignores any it is given (`cli/main.ts`);
  - a link lives only as long as the front's WebSocket.

**Delivery on one machine**
- `ledge send` and `ledge task` talk to the local daemon only.
- Messages go through the mailbox (`mail.json`). Its dedup remembers the last 1000 rids (`MAX_SEEN`). It types the
  message into the session, then journals that it was delivered.
- Tasks go through `tasks.ts` (`tasks.json`). Every change the other side must know is typed to it as `<ledge-task>`.
- Messages and tasks to OpenRig seats go through `seatForward.ts`:
  - `rig send` carries no id, so a repeat can go twice;
  - a task to a seat is fire and forget, and its closure does not come back (external senders spec §5.5).
- Since v0.72.0 a program sends with `--from <name>` and retries with `--id <clé>`. A retry-key registry (`keys.json`)
  answers a retry. On a crash the guarantee is at least once (external senders spec §5.1).
- A program gets no reply.

**What the fronts show**
- Desktop, the phone and the TUI show the `from` of a `<ledge-message>` / `<ledge-task>` read back from the history.
- Desktop's tasks (« À toi », the tasks view) are the local daemon's only.

## 3. Goals, non-goals, anti-goals

Goals:
- `ledge send <machine>:<session> "…"` and `ledge task give <machine>:<session> "<titre>" "<détail>"` from any Ledge
  session, as for a local one.
- `ledge who` names every reachable session of every enabled machine, with its machine.
- The giver gets back the task's outcome and the messages the remote session sends it, even when the giver's machine was
  off when they were written.
  - This holds within bounds: how long the VM keeps them for a PC that stays off is Q3.
  - A PC that comes back after that bound is told plainly that the outcome expired. The task never seems open forever
    (§5.6).
- Nothing new listens on the network. The link reuses the SSH alias and the tokens that exist.

Non-goals (this spec):
- Passing a task (`pass`) to another machine.
- A broadcast across machines.
- Launching remote sessions from the CLI.
- A shared chat between machines.

Anti-goals:
- An unqualified name reaching another machine silently.
- A declared machine gaining unasked power over the declaring machine's agents (§5.7).

## 4. The baseline and the variants set aside

The baseline is Guillaume's (2026-12-02) and is not reopened: `ledge task give VM:Otto …` and `ledge send VM:Otto …`.
One Ledge talks to another. The giving session's daemon reaches that machine's daemon through what exists (declared
machines, `@ledge/fleet`, `ledge bridge` over SSH) and delivers to the named session there. The outcome and the replies
come back the same way.

Variants set aside:
- **`ssh <alias> ledge … --from`.** The giver becomes a program, and nothing comes back. Guillaume called it a roundabout
  way.
- **The VM opening a link back to the PC.** It needs an sshd on the PC reachable from the VM.
- **The phone relay.** New exposure.

## 5. Design

### 5.1 The link between two daemons, and how it opens

- **Who opens it.** A daemon opens one link to each enabled remote machine of its `machines.json`, on its own, from
  its start. Desktop and the TUI no longer need to be open (Q6).
  - Same SSH options and agent environment as `sshArgs`.
  - Backoff from 2 s up to 5 min.
  - Disabling, removing or changing an entry closes or reopens its link.
- **A remote command of its own: `ledge bridge --peer`.** It is fixed like the current one.
  - **On the remote, the new bridge opens `/peer` on its daemon's loopback WebSocket**, with that machine's token.
  - **What the daemon does on `/peer`.** It recognises the connection at the HTTP upgrade by its path, before any frame,
    and:
    - sends it no `snapshot` and no front broadcast, ever;
    - answers only `peer.*` frames.

    Classified before the first frame, so no session event can leak into a peer link.
  - **What the bridge relays.** `ledge bridge --peer` relays `peer.*` frames only, validated and bounded both ways.
  - **Fronts' links.** The fronts' `/ssh/<alias>` links and the plain `ledge bridge` are unchanged.
- **The opening.** The declaring daemon sends `peer.hello { daemonId, name, version, caps: ['peer-1'], expects? }`.
  The remote answers `peer.welcome { daemonId, name, version, caps }`.
- **Telling « unreachable » from « too old » from « broken »** (each said differently, §5.2):

| What the declaring daemon sees | Meaning | Said as |
|---|---|---|
| ssh exits 255 before any frame (connect, DNS, key, auth) | the machine is unreachable | « VM n'est pas joignable » |
| the first frame is a `snapshot` | an old `ledge bridge` ignored `--peer` and ran as a front bridge; the version is the snapshot's `daemon.version` | « Ledge sur VM est trop ancien (0.70.1) » |
| `peer.refused { reason: 'daemon-old', version? }` | a new bridge whose daemon is older (not restarted after an update) refused `/peer` | « le daemon Ledge de VM est trop ancien : redémarre-le » |
| `peer.welcome` | linked | — |
| anything else before `peer.welcome`, or nothing within 60 s | something is wrong on the remote | « Ledge sur VM ne répond pas au lien » plus the last stderr line |

- **Identity.**
  - `daemonId` is a random id made once in `~/.ledge/daemon-id`.
  - `name` is the name the machine gives itself (Q5).
  - Inbound side: the declared side records each daemon that linked in, in `~/.ledge/peers.json` (id, name, version,
    last seen).
  - Outbound side: the declaring side pins in `machines.json` the `daemonId` that first answered on each entry
    (§5.5, identity change).

### 5.2 Addressing

- **Syntax.** `<machine>:<nom>`. `<nom>` is resolved **by the target daemon**, as a local name there.
- **How `<machine>` is matched.** Without case, in this order:
  1. `local`, or this machine's own name (Q5): this machine.
  2. On the declaring side, an entry's **id**. Then its **label**, unless the label contains `:` (such an entry is reached
     by its id only).
  3. On the declared side, the `name` of a daemon that linked in. When two daemons that linked in share a name, each is
     reached by `<name>-<6 premiers caractères de son daemonId>`, and the plain name is refused as ambiguous.
- **Conflicts are refused, never guessed.** The refusal names every match and the address that reaches each one:
  - an entry label that equals this machine's own name: the entry is reached by its id;
  - two entries with the same label: each is reached by its id;
  - a local session whose full name reads as `<machine>:<nom>`: the local one is reached by `local:<nom entier>`, the
    remote one by `<id>:<nom>`.
- **Unqualified names stay local.** When no local session has the name but exactly one linked machine does, the refusal
  says where: « aucune session Ledge nommée VM-test ici ; sur VM : ledge send VM:VM-test ».
- **Other refusals.** All through FR/EN texts, as `key_reused`:
  - unknown machine: « aucune machine nommée X (machines : VM, NAS) »;
  - disabled: « VM est désactivée dans Réglages › Machines »;
  - the version cases of §5.1.
- **OpenRig seats on the other machine.** Messages to `VM:member@rig` follow the remote's seat forwarding, fire and
  forget as on one machine. Tasks to a remote seat: Q7.

### 5.3 What is guaranteed, and where duplicates can come from

This replaces the « exactly once » of 6d993147, which did not hold.

There are three separate guarantees:
1. **Stored.** An item for another machine is written to the sender's outbox (`~/.ledge/outbox.json`) before the sender
   is told « remis » or « en attente ». Once stored, it survives a restart of the sending daemon.
2. **Acked.** The receiving daemon answers `peer.ack { rid, outcome, reason? }` only after its own effect is journaled:
   - mailbox queued;
   - task written;
   - for a seat, the `rig` command returned.

   The item then leaves the outbox. With no ack (link down, crash), it is sent again.
3. **The effect.** Typed into the session, task given, `rig send` run.

The receiver drops a resend it already acked. It recognises a resend by the pair (sending daemonId, rid), kept per peer
in a journal (`~/.ledge/peer-seen.json`), for as long as the sender can still resend: the outbox's longest wait (Q2, Q3)
plus a day.

Even so, duplicates remain possible in these windows:
- the mailbox types the message, then journals « delivered ». A crash between the two retypes it on restart (this
  exists on one machine today);
- the receiver runs the effect, then crashes before journaling the pair. The resend runs it again;
- a seat message: `rig send` has no id, so a resend of an unacked item can type it twice.

So across machines the guarantee is **at least once, never a loss within the stated bounds**, as on one machine
(external senders spec §5.1).
- `--id` keeps its meaning: a program's retry answers the first send, and the stable rid lets the receiver drop a resend
  in every case but the windows above.
- Exactly once would need the session and `rig` to take part in a transaction, which they cannot. Q1 asks whether at
  least once is acceptable.

### 5.4 Delivery while a link is down

- **Sends from the declaring side to a machine whose link is down.** Q2:
  - (a) kept and sent once the link is up;
  - (b) refused at once.
- **What goes towards the declaring side waits in any case.** That is replies, task changes and notices. Only the
  declaring side opens the link, so the VM holds them until the PC links again. How long and how many: Q3.
- **Per machine.** Items to one machine go in order. The outbox is bounded per machine (proposed 1000 messages; task
  changes are not counted, §5.6).
- **When the bound is reached.** The producer is refused at once with a reason it can act on: « trop de messages en
  attente pour PC (1000) : PC n'est pas joignable depuis 3 jours ». Nothing already stored is dropped to make room.
- **When an item expires** (Q2, Q3). A session sender gets a `<ledge-notice>` when it is still alive. The expiry is
  always written to the daemon log and counted in `ledge who`'s line for that machine (« 2 messages expirés »).

### 5.5 Outboxes before the first link, and machine changes

- **On the declaring side.** The outbox is keyed by the **machines.json entry id** (`remote-1iyd0fy`), not by a
  daemonId. An entry that never linked can therefore hold items under Q2 (a).
  - At the first `peer.welcome`, the entry pins the daemonId that answered. That daemonId is then checked at every link.
- **On the declared side.** The outbox is keyed by the daemonId that linked in; it only exists for a daemon that did.
- **What happens to waiting items:**

| Event | Waiting items |
|---|---|
| Entry disabled | Kept, not sent, expiring normally. Re-enabling sends them. |
| Entry removed | Dropped. Each live session sender gets a notice. |
| Alias or label changed | Kept. The pinned daemonId is checked at the next link. |
| **Identity change:** the daemon at the alias answers with another daemonId (reinstalled, `~/.ledge` wiped, alias now pointing elsewhere) | Blocked until the user acts explicitly, see below. |

**An identity change stays blocked until an explicit action that names it.**
- **What is blocked.** No item is sent. Any session or program that sends to that machine is refused with « VM a changé
  d'identité : à accepter dans Réglages › Machines ».
- **What the link still does.** It stays up for `who`, which shows the same line.
- **What does not unblock it.** Disable / Enable does not: they only open and close the link, and the pinned id
  survives them.
- **How it is unblocked.** Only through a dedicated choice on that machine's row in Settings › Machines. It names:
  - the old and the new identity (name, version, the first 6 characters of each daemonId);
  - the number of waiting items.

  The user then picks one of:
  - « Accepter et envoyer les N éléments »: the new id is pinned and the items go to a receiver that has no dedup
    history of them;
  - « Accepter et jeter les N éléments »: each live session sender gets a notice;
  - nothing: it stays blocked.
- **Mockup.** This interaction is visible and goes to the mockup (§8).
- **Expiry.** Waiting items keep expiring while it is blocked (Q2, Q3).

### 5.6 Tasks across machines

- **Where the task lives.** On the owner's machine (the VM). Its giver is recorded as remote: `giver` is
  `<daemonId>/<sessionId>`, `giverName` is `Chef`, and `giverMachine { daemonId, name }` is added (protocol first).
- **Changes going back.** Every change the giver must know goes to the VM's outbox towards the PC: take, done with its
  result, refuse, drop. The PC's daemon types it to `Chef` as `<ledge-task>`, its `from` being `VM:VM-test`. If `Chef` has
  ended, the rule for an ended local giver applies.
- **The final state is recovered within Q3's bound, and its expiry is said.**
  - On every `peer.welcome`, the giver's daemon asks the owner's daemon the current state of each task it gave there that
    its copy still shows open (`peer.tasks`).
  - It types what changed to the giver, as if the change items had come.
  - So a task result does not depend on the outbox keeping it. The VM keeps a closed task whose remote giver has not
    heard of it for Q3's bound; today closed tasks are kept 7 days (`CLOSED_TTL_MS`).
  - **When the PC comes back after that bound**, the VM answers « inconnue » for the task, and the PC closes its copy
    as `dropped`. Its log note reads « expirée sur VM avant que son résultat te parvienne ». The giver gets the matching
    `<ledge-task>` line.
  - **While the link stays down**, a copy that is still open shows « sans nouvelles de VM depuis le 3 déc. » in
    `list`/`show`. Once Q3's bound has passed it shows « résultat probablement perdu » until the next link settles it.
    No new task state is added to the protocol.
- **The giver's copy.** The giver's daemon keeps a copy of each task it gave to another machine: id, entry, title, last
  state, log as received. With it:
  - `ledge task list` / `show` work with the VM off (« état vu à HH:MM »);
  - `cancel` goes through the outbox;
  - Desktop can show it (§8).
- **Permissions.** A change is accepted only for a task that this copy says was given to that entry.
- **Operations.** `take`, `done` and `refuse` stay on the owner's side. `pass` across machines is refused.

### 5.7 Trust and auth

- **No new exposure.** The link is the declared SSH alias with `BatchMode` and `StrictHostKeyChecking`. On the remote,
  the bridge uses that machine's token, as today. No token, key or secret crosses the link.
- **Opening a link to the VM.** Whoever can open a link to the VM can already SSH in as its user.
- **What the trust really is.** The trust between two daemons is in the whole remote machine, not in the authenticity of
  one of its sessions. A daemon states `daemonId`, `name` and every `from` itself, and the receiver cannot check them.
  A compromised VM can therefore pose as any of its sessions.
- **What the declaring side limits.** Rules about which VM session may write to which PC session (Q4) limit mistakes and
  unasked messages, not a compromised VM.
- **When Q4 (b)'s permission holds.**
  - **How it is acquired.** A PC session writing to a VM session, or giving it a task, opens a contact. Both daemons
    record it: the PC when sending, the VM when it receives the item.
  - **How long it lasts.** A task's contact lasts as long as the task exists on the VM. A message's contact lasts Q4's
    window after the PC session's last message to that VM session.
  - **When the VM checks it.** Once, on the VM, when the reply is written. A reply outside the contact is refused there,
    at once, with a reason the agent can act on: « Chef (PC) ne t'a pas écrit depuis plus de 30 jours : réponse
    refusée ».
  - **When the PC checks it.** On receipt, against the time the reply was written, not the time it arrives. A reply
    written within the contact and kept while the PC was off is therefore accepted whenever it arrives, within Q3.
  - **Why the window and the retention must match.** If the window is shorter than Q3's message retention, a reply to a
    message (not a task) written after the window is refused, even though Q3 would have kept it. The recommendation
    therefore sets the window to Q3's retention (Q4).
- **What a link can do, bound to the link it arrives on:**
  - A declaring daemon accepts frames from a declared machine only on the link it opened to that entry, with that
    entry's pinned daemonId.
  - On that link, it accepts:
    - acks for items of that entry's outbox;
    - changes to tasks its copies say were given to that entry;
    - messages allowed by Q4.
  - A link cannot ack, read or drain another entry's outbox.
  - A declared daemon serves each inbound daemon only its own outbox (keyed by its daemonId). A second link announcing
    an already-linked daemonId replaces the first.
  - On the declared side, two inbound daemons announcing the same name are told apart by their ids (§5.2).
- **Identity changes** follow §5.5: held until the user accepts them in Settings.

### 5.8 What a program with `--from` gets

- **A program on the PC** may send to `VM:x` and give tasks there with `--from` and `--id`.
  - It is shown on the VM as « gw (hors Ledge, PC) » with the no-reply note.
  - Nothing comes back to it, as in the external senders spec.
  - `ledge task show --from gw <id>` follows its task through the PC's copy.
- **A program on the VM** may write to a PC session only under Q4's rule. Under Q4 (b) it never may: nothing ever wrote
  to it.

### 5.9 Version skew

- `peer.hello` / `peer.welcome` carry the version and `caps`. `DaemonInfo` gains `peer: true`. A later `peer-2` is
  chosen only when both sides list it, and unknown fields are ignored.
- **An old remote** (bridge or daemon) is recognised as in §5.1's table, never mistaken for an unreachable one:
  - sends to it are refused with the version needed;
  - `ledge who` says so;
  - Desktop and the TUI keep working with it as today.
- **A declared side older than the declaring one** gets no `/peer` link, so it never holds replies. The documentation
  says to update every machine. Remote daemons are updated separately (`docs/multi-machine.md`).

### 5.10 `ledge who`

- **Text.** A `MACHINE` column appears once a remote machine is enabled.
  - Remote rows show the address to type (`VM:VM-test`).
  - One line per machine without a fresh list: « VM : injoignable depuis 18:40 », « trop ancien (0.70.1) », « a changé
    d'identité », « 2 messages expirés ».
- **Where the lists come from.** Each daemon pushes its list on the link when it changes, so `who` never waits on SSH. A
  list whose link is down is shown as last received, with its time.
- **`--json` and existing scripts.** Today a script can pick `row.name` and pass it to `ledge send`. Adding remote rows
  by default could break that:
  - a script that filters on a name would see a remote session of the same name;
  - a script sending to every row would reach other machines.

  Q8 decides. Whatever the default, every row gains:
  - `address`: what to pass to `ledge send` (`VM:VM-test`; the bare name for a local row);
  - `machine { id, name }`;
  - `stale`: the time of the last list, for a machine whose link is down.

  A remote row's `name` stays the session's name on its machine, so a script must use `address` for remote rows.

## 6. Constraints

- **Protocol first.** Every new field and message goes in `@ledge/protocol` first: `peer.*`, `giverMachine`, the `who`
  fields, the refusal codes. Every visible text goes through FR/EN.
- **Processes.** Processes are started with `spawn` and an argument list. The remote commands are fixed: `ledge bridge`
  and `ledge bridge --peer`.
- **Links.** The daemon's own links follow the multi-machine rules: no silent fallback, every frame validated and
  bounded, and the machine list never sent.
- **New journals.** `daemon-id`, `peers.json`, `outbox.json` and `peer-seen.json` follow the ordered durability of
  external senders §5.1.

## 7. Size and lots (rough)

| Lot | Content | Seats |
|---|---|---|
| 1 | Protocol; daemon identity and name; `ledge bridge --peer` and `/peer`; the daemon-held link with its classification (§5.1); the outbox, acks and receiver dedup; identity pinning; addressing; messages both ways with Q4's rule; `who` (text and JSON); docs | dev-back, review-qa |
| 2 | Tasks across machines: remote give, changes back, resync at link, the giver's copy, `show`/`list`/`cancel`, `--from`/`--id` across | dev-back, review-qa |
| 3 | The screens of §8, after Guillaume approves the mockups | design-ux, dev-front, review-qa |

- **Effort.** Lot 1 is about twice the external senders lot; lot 2 is about the same as external senders.
- **Release.** Lots 1 and 2 ship together.
- **End-to-end check.** Two daemons over real SSH: a second WSL distro, or a container with sshd on an explicit
  `10.80.x.0/24` subnet. It must include an old remote (0.72.0) for §5.1's table.

## 8. Visible changes (mockups by design-ux, approved by Guillaume, before any front work)

1. **The sender from another machine** of a `<ledge-message>` / `<ledge-task>`: in Desktop's session page, the phone and
   the TUI. Shown as `PC:Chef` or « Chef · PC ».
2. **Desktop's tasks view and « À toi »:** the tasks a local session gave to another machine, from the giver's copy
   (owner with machine, state « vu à HH:MM », possibly a « VM injoignable depuis… » hint).
3. **Settings › Machines:**
   - a « Nom de cette machine » field, if Q5 = (b);
   - the identity-change choice of §5.5 on the machine's row. It names the old and new identity and the number of
     waiting items, with « Accepter et envoyer » / « Accepter et jeter ». This is required, not optional.
4. **Remote tasks in Desktop.** If the « sans nouvelles de VM » / « résultat probablement perdu » states of §5.6 are
   shown in Desktop's tasks view, they are part of mockup 2.
5. **No change:** the island. `ledge who` is CLI text (§5.10), listed for review, not mocked.

## 9. Calls made while writing (not discussed with the owner)

- The task lives on the owner's machine; the giver keeps a copy and resyncs at each link (§5.6).
- `pass` and broadcasts across machines are out of scope.
- Unqualified names stay local, with a hint (§5.2).
- Accepting an identity change takes a dedicated, explicit choice in Settings › Machines, never Disable/Enable (§5.5).
- Outbox bound: 1000 messages per machine. The receiver's dedup is kept as long as the sender may resend.

## 10. Questions for Guillaume (most important first)

1. **Q1. Duplicates: at least once or exactly once?**
   - (a) **Recommended.** At least once, never a loss within the bounds. A crash at the wrong moment can type a message
     twice. This is the rule on one machine today (§5.3).
   - (b) Exactly once. Not reachable with today's sessions and `rig` (they cannot take part in a transaction). It would
     mean a different delivery to the sessions, a lot of its own.
2. **Q2. A send to a machine whose link is down (from the declaring side):**
   - (a) **Recommended.** Kept and sent when the link is back, dropped after 7 days with a notice to the sender.
   - (b) Refused at once: « VM n'est pas joignable ».
3. **Q3. How long the VM keeps replies and task outcomes for a PC that stays off.** This is separate from Q2: they
   always wait.
   - (a) **Recommended.**
     - **Messages** are kept 30 days, at most 1000 per machine. Beyond the count the sender is refused, and nothing
       stored is dropped.
     - **A closed task** whose remote giver has not heard of it is kept 90 days, and the PC resyncs it at the next
       link (§5.6).
     - **A PC off longer** is told which results expired.
   - (b) The same 7 days for everything: a PC off longer than a week loses replies and outcomes, and is told so.
   - (c) No time limit, only the count: the VM's disk is the limit.
4. **Q4. What the VM may send to the PC.**
   - (a) Any VM session to any PC session.
   - (b) **Recommended.** Only within a contact (§5.7):
     - for a task, as long as it exists;
     - for a message, a window after the PC session's last message to that VM session, **equal to Q3's message
       retention (30 days under Q3 (a))**;
     - task changes always.

     Checked once on the VM when the reply is written; a reply kept while the PC was off is accepted whenever it
     arrives.
   - (b′) The same with a 7-day window. **Consequence:** a reply to a message written on day 8 is refused at once on
     the VM, although Q3 would have kept it. Replies about a task are not affected.

   Either way, a compromised VM can pose as any of its sessions (§5.7). (b) limits mistakes and unasked messages, not
   an attacker.
5. **Q5. The name a machine gives itself (the `PC` of `PC:Chef`):**
   - (a) Its hostname (often `DESKTOP-4F2K…`): nothing visible.
   - (b) **Recommended.** A « Nom de cette machine » field in Settings › Machines, prefilled with the hostname. It needs
     a mockup.
6. **Q6. The daemon's link:**
   - (a) **Recommended.** Kept while the machine is enabled, so replies arrive at once.
   - (b) Opened only while something is owed. A VM's unasked reply then waits for the PC's next send there.
7. **Q7. Tasks to an OpenRig seat on another machine (`VM:member@rig`).** On one machine they are fire and forget: the
   row's closure does not come back.
   - (a) **Recommended.** Refused in this lot: « une tâche à un siège OpenRig d'une autre machine n'est pas suivie ». A
     message to it works, fire and forget.
   - (b) Accepted, fire and forget as locally: no outcome comes back, which breaks this spec's « the giver hears back ».
   - (c) Followed: the VM's daemon watches the OpenRig row and maps its closure to the task. Lot 2 grows by about a
     third.
8. **Q8. `ledge who --json` by default, and existing scripts:**
   - (a) **Recommended.** The text lists every machine. `--json` stays local by default, and `--all-machines` adds the
     remote rows with `address`. No v0.72.0 script changes behaviour.
   - (b) Both list every machine by default. Scripts that pick `row.name`, or send to every row, may then reach the wrong
     session or another machine.
   - (c) Both stay local by default, and `--all-machines` adds the other machines everywhere.
