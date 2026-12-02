# Cross-machine sessions: `ledge send`, `ledge task give` and `ledge who` across declared machines, with replies back

Issue #81. Written 2026-12-02 by dev-back (ledge-dev), from Guillaume's go to « reformuler l'issue 81 sans chef et lancer
une spec ». Status: **draft for the owner**. §9 lists the questions only Guillaume can answer.

## 1. Why

A Ledge session on one machine cannot reach the sessions of another machine declared in Settings › Machines.
- On the PC, `ledge who` lists only local sessions.
- `ledge send VM-test …` and `ledge task give VM-test …` are refused with « aucune session Ledge nommée VM-test ».

The case behind it: the agents on a VM keep working while the PC is off. A session on the PC hands them work and hears
back when it is on again.

Ledge has no master session. Any session can give the work, and the receiver answers whoever gave it.

`ssh <machine> 'ledge task give … --from <name>'` is not a solution and this spec does not build on it (Guillaume,
2026-12-02):
- the giver would be a program, not the session;
- nothing comes back to a program by design (external senders spec §5.2, §7).

The giver here is a real Ledge session that addresses the remote session directly and gets its replies.

## 2. Where we are (main @ v0.72.0, 90c7d0b0)

- **The machines.** `~/.ledge/machines.json` lists the machines: `local` first, then the remote ones, each with an SSH
  alias, a label and possibly `disabled` (`packages/protocol/src/machines.ts`).
- **How the fronts reach them.** Desktop and `ledge tui` reach a remote machine through the local daemon:
  - the front opens `/ssh/<alias>` on the loopback WebSocket;
  - the daemon runs `ssh -T -o BatchMode=yes -o StrictHostKeyChecking=yes <alias> "bash -lc 'exec ledge bridge'"`
    (`transport/ssh.ts`);
  - on the remote, `ledge bridge` connects to that machine's daemon with that machine's own token (`cli/bridge.ts`).

  No port is forwarded and no daemon listens beyond the loopback (`docs/multi-machine.md`). The link lives only as long as
  the front's WebSocket.
- **What the daemon delivers today.** `ledge send` and `ledge task` talk to the local daemon only. That daemon routes:
  - messages through its mailbox (journaled in `mail.json`, deduplicated by rid);
  - tasks through `tasks.ts` (`tasks.json`): every change the other side must know is typed to it as a one-line
    `<ledge-task>`;
  - messages to OpenRig seats through `seatForward.ts`.
- **Programs.** Since v0.72.0 a program sends with `--from <name>` and retries with `--id <clé>`. A retry-key registry
  journals one record per key in `keys.json` (external senders spec §5.1). A program gets no reply.
- **What the receiver sees.** A message is typed as
  `<ledge-message from="Chef" tool="claude">(message de la session Chef … pour répondre : ledge send Chef "…")…</ledge-message>`.
  A Claude session answers with `SendMessage`, which Ledge's hook intercepts.
- **Which fronts read the cards.** Desktop, the phone and the TUI read those blocks back from the history
  (`history.ts`), and show the `from`.
- **Desktop's tasks.** Desktop's tasks (« À toi », the tasks view) come from the local daemon only (`fleet.ts`: « Ledge's
  tasks are the local daemon's »).

## 3. Goals, non-goals, anti-goals

Goals:
- `ledge send <machine>:<session> "…"` and `ledge task give <machine>:<session> "<titre>" "<détail>"` from any Ledge
  session, as for a local one.
- `ledge who` names every reachable session of every enabled machine, with its machine, in text and in `--json`.
- The giver gets back the task's changes (`<ledge-task>`: taken, done, refused…) and the messages the remote session sends
  it, **even when the giver's machine was off when they were written**.
- Nothing new listens on the network. The link reuses the SSH alias and the tokens that exist.

Non-goals (this spec):
- Passing a task (`pass`) to a session of another machine.
- A broadcast across several machines at once.
- Launching or closing remote sessions from the CLI: Desktop already launches them.
- A shared chat between machines (removed with the chat, #40).

Anti-goals:
- Silent fallback: an unqualified name never reaches another machine without the sender asking for it.
- A machine that was only declared gaining the power to drive the declaring machine's agents unasked (§5.7).

## 4. Approaches

The baseline is Guillaume's (2026-12-02) and is not reopened here: `ledge task give VM:Otto …` and
`ledge send VM:Otto …`. One Ledge talks to another. The giving session's daemon reaches that machine's daemon through what
exists (declared machines, `@ledge/fleet`, `ledge bridge` over SSH) and delivers to the named session there. The outcome
and the replies come back the same way.

The table below only records why the variants around that baseline were set aside. The spec's weight is on the details
of §5.

| | How | Verdict |
|---|---|---|
| A | The CLI runs `ssh <alias> ledge …` itself | Rejected. The giver becomes a program on the remote, so no reply can come back. This is the roundabout way Guillaume turned down. |
| B | **The declaring daemon keeps its own link to each declared machine over the existing `ledge bridge`. Both directions flow on that link, and each side keeps what it owes the other while the link is down.** | **Recommended.** No new exposure, and it works with the PC off: the VM keeps the replies until the PC links again. |
| C | The remote machine opens a link back to the PC (SSH to the PC's WSL) | Rejected. The PC would need an sshd reachable from the VM, and the case is precisely a PC that is often off or behind NAT/proxy. |
| D | Through the phone relay | Rejected. It would be new exposure, for traffic that never leaves the user's machines otherwise. |

## 5. Design (approach B)

### 5.1 The link between two daemons

- **Who opens it.** A daemon opens one link to each enabled remote machine of its `machines.json`, from its start, on its
  own: it no longer depends on Desktop or the TUI being open.
  - It runs the same SSH command as the fronts (`sshArgs(alias)`, the agent environment for `SSH_AUTH_SOCK`), and
    reconnects with a backoff from 2 s up to 5 min.
  - The frames are the ones `@ledge/fleet` and `ledge bridge` already speak, plus `peer.*`. Reusing fleet's client and
    backoff code in the daemon is left to the builder.
  - A machine disabled, removed or changed in Settings closes or reopens its link at once.
- **Opening.** The first frame on the link is `peer.hello { daemonId, name, version, caps: ['peer-1'] }`. The remote
  answers `peer.welcome` with the same fields.
  - From then on, the remote sends this connection none of its front broadcasts (snapshot, session updates…), only
    `peer.*` frames.
  - `ledge bridge` forwards `peer.*` frames like any other.
  - Desktop's and the TUI's own `/ssh/<alias>` links are unchanged.
- **Identity.**
  - `daemonId` is a random id made once and kept in `~/.ledge/daemon-id`: dedup and the outbox are keyed by it (§5.4).
  - `name` is the name this machine gives itself (question Q3, §9).
  - The declared side records each daemon that linked in (`~/.ledge/peers.json`: id, name, version, last seen). That is
    how the VM knows the PC by name without having declared it.
- **One link per pair.** If two machines declare each other, each opens its link. A message uses the link of the
  machine it leaves from when that link is up, otherwise the other one. Dedup (§5.4) makes a double path harmless.
- **Kept always or on demand.** Kept always while the machine is enabled (question Q5).

### 5.2 Addressing

- **Syntax.** `<machine>:<nom>`.
  - `<machine>` is matched without case:
    - on the declaring side: the label, then the id, of an enabled machine;
    - on the declared side: the `name` of a daemon that linked in.
  - `local:` and this machine's own name mean this machine.
  - `<nom>` is resolved **by the target daemon**, exactly as a local name there: sessions, OpenRig seats `member@rig`,
    and the ambiguity refusal of the external senders spec.
- **Unqualified names.** They stay local, as today. When no local session has that name but a linked machine has
  exactly one, the refusal adds where it is:
  « aucune session Ledge nommée VM-test ici ; sur VM : ledge send VM:VM-test ». Nothing is routed silently.
- **Refusals.** The wording goes through the protocol's FR/EN texts, as `key_reused` does:
  - unknown machine: « aucune machine nommée X (machines : VM, NAS) »;
  - disabled machine: « VM est désactivée dans Réglages › Machines »;
  - two machines with that label: « deux machines s'appellent VM (remote-1iyd0fy, remote-8k2…) : écris l'id »;
  - a local name containing `:` that also reads as `<machine>:<nom>`: refused as ambiguous, naming both;
  - a remote Ledge too old for the link: « Ledge sur VM est trop ancien (0.70.1) : il faut 0.7x ou plus » (§5.9).
- **Unreachable machine.** When the machine is declared, enabled and recent enough but its link is down, see §5.3 and
  question Q2.

### 5.3 Delivery: the outbox

- **Written first.** Every item for another machine is written first to the sending daemon's outbox
  (`~/.ledge/outbox.json`, journaled like `mail.json`), then sent on the link when it is up. The items are:
  - a message;
  - a task operation;
  - a task change for its remote giver;
  - a notice.
- **Removed on ack.** An item leaves the outbox when the other side answers `peer.ack { rid, outcome, reason? }`.
  Items to one machine go in order.
- **Link up.** The sender gets the other side's answer within its usual deadline: « remis à VM:VM-test », « … occupé : il
  le recevra dès qu'il sera libre », or the refusal.
- **Link down.** Two options (question Q2):
  - **(a) Accept and keep** (recommended): « en attente : VM n'est pas joignable ; il partira dès qu'elle le sera »,
    exit code 0.
    - An item that is still undelivered after N days (proposed 7) is dropped. If the sender is a session, a
      `<ledge-notice>` says so, as for a local message given up today.
    - A refusal coming back later (the session closed meanwhile) is typed the same way.
  - **(b) Refuse at once**: « VM n'est pas joignable ».
- **Replies always wait.** Whatever Q2 decides, a reply going towards the declaring machine always waits: only the
  declaring machine opens the link, so the VM cannot send until the PC is on again. That is the case of the issue.
- **Bounds.** At most 1000 waiting items per machine. Past that, new items are refused « trop de messages en attente
  pour VM ».

### 5.4 Dedup and `--id`

- **On the receiver.** An item keeps its rid end to end. The receiver deduplicates on `<daemonId de l'origine>/<rid>`:
  the mailbox's `seen` and the task's `key` take that pair. It keeps the pairs it acked, journaled and bounded like the
  mailbox's. A resend after a lost ack is answered with the first answer and has no second effect.
- **`--id`.** A program's `--id` keeps working as on one machine:
  - the retry-key registry of the machine the program called holds the key;
  - its print includes the address as typed (`VM:VM-test`);
  - the effect it waits for is « in the outbox on disk », and the outbox joins the journals `durable()` flushes.
- **What a crash or a retry gives.** Since the rid of a key (`ext:<name>:<clé>`) is stable, a crash before the key is
  written, or a retry after `not_saved`, is absorbed by the receiver's dedup. Across machines this is exactly once
  while the receiver keeps the pair, better than `rig send`'s at least once.

### 5.5 Messages and replies

- **What the receiver sees.** A message from `Chef` on the PC is typed on the VM as
  `<ledge-message from="PC:Chef" tool="claude">(message de la session PC:Chef … pour répondre : ledge send PC:Chef "…")…`.
  - For a Claude receiver, the note says `SendMessage vers PC:Chef`, and the hook sends any `SendMessage` to a qualified
    name through Ledge, never to Claude's own addressing.
- **Replying.** `ledge send PC:Chef "…"` on the VM resolves `PC` among the daemons that linked in (§5.2). It goes through
  the VM's outbox, subject to §5.7.
- **Long messages.** Above the inline size, a message goes whole into the receiver's mailbox, and `ledge read <id>`
  works on the receiver's machine, as today. The sender's own `ledge read` of a remote message is out of scope.

### 5.6 Tasks across machines

- **Where the task lives.** It lives on the owner's machine (the VM). Its giver is recorded as remote:
  `giver` is `<daemonId>/<sessionId>`, `giverName` is `Chef`, and a new `giverMachine { id, name }` is added
  (protocol first).
- **What goes back.** Every change the giver must know goes through the VM's outbox towards the PC: take, done with its
  result, refuse, drop. The PC's daemon then types it to `Chef` as the usual `<ledge-task>` line, and its `from` says
  `VM:VM-test`. If `Chef` has ended by then, the rule that exists for an ended local giver applies.
- **The giver's copy.** The giver's daemon keeps a copy of each task it gave to another machine: id, machine, title,
  last state, and log as received. Because of that copy:
  - `ledge task list` and `show` work on the PC even with the VM off, flagged « vu à HH:MM »;
  - `cancel` by the giver goes through the outbox;
  - Desktop's tasks view and « À toi » can show it (§7).
- **Operations.** `take`, `done` and `refuse` stay on the owner's side. `pass` to another machine is refused « pas entre
  deux machines dans ce lot ».

### 5.7 Trust and auth

- **No new exposure.**
  - The link is the SSH alias already declared, with `BatchMode` and `StrictHostKeyChecking`.
  - On the remote, `ledge bridge` authenticates to its daemon with that machine's token, as today.
  - No token, key or secret crosses the link.
  - Whoever can open a link to the VM can already SSH in as its user, so already controls that daemon.
- **The trust is one-way, and the design keeps it so.** The PC controls the VM: it can SSH into it. The VM has no access
  to the PC. Replies give it a path into the PC's agents, so the PC accepts on a link only:
  - acks;
  - changes to tasks it gave that machine (checked against its copies);
  - messages allowed by question Q1. Recommended (b): a VM session may write to a PC session only if that session wrote
    to it or gave it a task, within 7 days.

  The declaring side may write to any session of the declared machine.
- **Senders as stated by the other daemon.** The receiving daemon takes the `from` the other daemon states, as it takes
  any token holder's.
  - A local token holder on the VM who claims to be the PC gets only what the VM's own sessions wrote to the PC, and can
    type into VM sessions anyway.
  - The PC never accepts a `peer.hello` from its own fronts' links.

### 5.8 What a program with `--from` gets

- **On the declaring side.** A program on the PC may send to `VM:x` and give tasks there with `--from` and `--id`.
  - On the VM it is shown as « gw (hors Ledge, PC) » with the no-reply note.
  - Nothing comes back to it, as in the external senders spec.
  - `ledge task show --from gw <id>` follows its task through the PC's copy.
- **On the declared side.** A program on the VM may write to a PC session only under Q1's rule. Under (b) it never may,
  since nothing writes to a program.

### 5.9 Version skew

- `peer.hello` carries the version and `caps`. `DaemonInfo` gains `peer: true`.
- A remote older than this lot does not know `peer.hello`. Its `ledge bridge` answers the existing « unknown request »
  error. The link is then marked too old:
  - sends to that machine are refused with the version they need (§5.2);
  - `ledge who` says so;
  - Desktop and the TUI keep working with it as today.
- A frame's unknown fields are ignored, and a future `peer-2` is chosen only when both sides list it.
- Remote daemons are updated separately (`docs/multi-machine.md`): the documentation says to update every machine.

### 5.10 `ledge who`

- **Text.** A `MACHINE` column appears once a remote machine is enabled.
  - Remote rows show the address to type (`VM:VM-test`); local ones are unchanged and come first.
  - A machine with no fresh list gets one line: « VM : injoignable depuis 18:40 », or « VM : Ledge 0.70.1, trop ancien ».
- **Where the list comes from.** Each daemon pushes its list to the other side on the link when it changes, so
  `ledge who` never waits on SSH.
  - The list of a machine whose link is down is shown as last received, flagged with its time.
  - Under Q1 (b), the VM lists the PC's sessions it may reply to, and only those.
- **`--json`.** Same rows, with two added fields: `machine: { id, name }` and `address`, what to pass to `ledge send`.
  The array stays an array, so scripts on v0.72.0 keep working.
  - `reachable`/`reason` follow §5.3: under Q2 (a) a remote row whose link is down is `reachable: true, waits: true`.
- **Default.** All enabled machines are listed by default (question Q4).

## 6. Constraints

- **Protocol first.** Every new field and message goes in `@ledge/protocol` first: `peer.*`, `giverMachine`,
  `machine`/`address` in `who --json`, the refusal codes. Every visible text goes through FR/EN.
- **Processes.** Processes are started with `spawn` and an argument list. The remote command stays fixed.
- **The daemon's own links.** They follow the multi-machine rules: no silent fallback, every frame bounded and
  validated, and the local machine list never sent.
- **The new journals** (`outbox.json`, `peers.json`, `daemon-id`) follow the ordered durability of the external senders
  spec §5.1: the effect on disk before its ack.

## 7. Visible changes (mockups needed before any front work)

design-ux makes the mockups and Guillaume approves them. This spec draws nothing.

1. **Senders from another machine.** Desktop's session page, the phone and the TUI show the `from` of a
   `<ledge-message>`/`<ledge-task>`. A sender from another machine has to show its machine: `PC:Chef` as typed, or
   « Chef · PC ». The format is design-ux's to propose.
2. **Desktop's tasks view and « À toi ».** They list the tasks a local session gave to another machine, from the
   giver's copy (§5.6): the owner with its machine, the state as last received, and possibly a « VM injoignable depuis… »
   hint. Today these views show local tasks only.
3. **Settings › Machines.** Only if Q3 picks a settable name: a field « Nom de cette machine ». If Q3 keeps the
   hostname, nothing changes there.
4. **The island:** no change. **`ledge who`** is CLI output, not a screen. Its new column and lines (§5.10) are listed
   for the owner's review, not mocked.

## 8. Size and lots (rough)

| Lot | Content | Seats |
|---|---|---|
| 1 | Protocol, daemon identity and name, the daemon-held link (hello, version, backoff, peers), the outbox with ack and dedup, addressing, messages both ways with the reply rule, `who` across machines (text and JSON), docs (`multi-machine.md`, guide) | dev-back, review-qa |
| 2 | Tasks across machines: remote give, changes back, the giver's copy, `show`/`list`/`cancel`, `--from`/`--id` across | dev-back, review-qa |
| 3 | The screens of §7, after Guillaume approves the mockups | design-ux, dev-front, review-qa |

- **Effort.** Lot 1 is about one and a half times the external senders lot, and lot 2 about the same as external
  senders.
- **End-to-end check.** Two daemons over real SSH are needed: a second WSL distro, or a container with sshd on an
  explicit subnet (`10.80.x.0/24`).
- **Release.** Lots 1 and 2 ship together for the issue's case: replies without tasks would only half answer it.

## 9. Questions for Guillaume (most important first)

1. **Q1. What may the declared machine send to the declaring one?**
   - (a) Any session of a linked machine writes to any session of the other.
   - (b) **Recommended.** From the declared side, only to a session that wrote to it or gave it a task, within 7 days;
     task changes always.

   (b) keeps today's trust: declaring the VM lets the PC drive it, not the other way round.
2. **Q2. A send to a machine whose link is down:**
   - (a) **Recommended.** Kept and sent once it is reachable, dropped after 7 days with a notice to the sender.
   - (b) Refused at once.

   Replies to the declaring machine wait in any case: that is the issue's case.
3. **Q3. The name a machine gives itself, which the other side types (`PC:Chef`):**
   - (a) Its hostname, automatically: no screen, but often `DESKTOP-4F2K…`.
   - (b) **Recommended.** A « Nom de cette machine » field in Settings › Machines, prefilled with the hostname. It needs
     a mockup.
4. **Q4. `ledge who` by default:**
   - (a) **Recommended.** All enabled machines, local first, from the lists already received.
   - (b) Local only, with `--all-machines` to see the others.
5. **Q5. The daemon's link:**
   - (a) **Recommended.** Kept while the machine is enabled: one SSH process per machine, and replies arrive at once.
   - (b) Opened only while something is owed. A VM's unsolicited reply then waits until the PC next sends there.

## 10. Calls made while writing (not discussed with the owner)

- The task lives on the owner's machine; the giver keeps a copy (§5.6).
- `pass` across machines and broadcasts across machines are out of scope.
- Unqualified names stay local, with a hint when one linked machine has that name (§5.2).
- `who --json` stays an array with added fields (§5.10).
- Outbox bounds: 1000 items per machine, and 7 days under Q2 (a).
