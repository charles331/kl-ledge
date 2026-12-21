# External senders: a program outside Ledge sends a message or gives a task

Date: 2026-12-02. Status: **approved by the owner on 2026-12-02** (including the calls in §7) (approaches A and "Ledge forwards", and fire-and-forget seat tasks, decided by the owner on 2026-12-02). No screen changes (see §5.6).

## 1. Why

The owner runs scripts and tools next to his agents that learn things the agents need. Today none of them can tell an
agent anything through Ledge, so the agent watches for itself.

The case that prompted this is the hotfolder session (Compart / Pilot work, `~/compart-work/hotfolder-import/`). The agent
ran `watch-mr.py` every 15 minutes from a cron inside its own conversation to check whether Joffrey had commented,
approved or pushed on seven GitLab MRs. Dozens of "Run watch-mr.py…" turns filled its context for a handful of real
changes. With an entry point, the same script runs outside the agent (a systemd timer, a cron) and calls Ledge only
when something changed. The agent is woken with the news, and otherwise left alone.

GitLab cannot call the PC directly (a webhook needs an address GitLab can reach), so the watcher still polls GitLab.
What moves is where the polling happens: in a script, out of the agent's context.

## 2. Where we are

Checked on `origin/main` at `7f12d880` (0.71.0).

- The daemon listens on `127.0.0.1:47831`, WebSocket only, with the bearer token of `~/.ledge/token`. Plain HTTP gets a
  401, and browser origins are refused (`packages/ledge/src/daemon/server.ts:169`, `refusal`).
- `ledge send` and `ledge task` refuse to run outside a Ledge session: the sender is `LEDGE_SESSION` (or the Codex hook
  variable), and without it they print "ne marche que dans une session lancée par Ledge" (`cli/send.ts:55`,
  `cli/task.ts:87`).
- The mailbox needs a sender session: `mailbox.submit` refuses with "session émettrice inconnue" when `from` is not in
  the store (`daemon/mailbox.ts:208`), and it records the sender's name and tool for the typed text.
- A task's giver is a session: `tasks.run` refuses "session inconnue" (`daemon/tasks.ts:158`), and acting on a task
  (anything but `list`/`show`/`seen`) needs the session's key (#152, `notItsKey`, `server.ts:1305`). The name `ledge` is
  reserved to Ledge's fronts.
- A task's outcome goes back to its giver as a message typed into its terminal (`tellGiver`, `tasks.ts:100`).
- `ledge who` and `ledge who --json` already work outside a session. They list the live sessions and the OpenRig seats.
  They do not say who can be written to, and today two live sessions can share a name (two "Max" were listed on
  2026-12-02: `review-qa@ledge-dev` and `pilot-lead@story-development`).
- A single message to a seat whose pane Ledge has adopted (`source: 'rig'` with a `tmuxSession`, `adoptSeat` /
  `discoverSeats` in `server.ts`) already goes through the mailbox and is typed into the seat's pane at its free moment.
  The mailbox refuses only seats known from their hooks alone (`source: 'hook_only'`) or without a pane. Lists and
  `@projet:` broadcasts refuse seats with "est un siège OpenRig : écris-lui avec rig send" (`daemon/broadcast.ts:14`).
- Every typed message carries a reply hint (`messageNote`, `daemon/crossSession.ts:30`): "pour répondre : ledge send
  <from>" (or `SendMessage vers <from>` for Claude).
- `ledge send` and `ledge task` wait 4 s for the daemon (`SEND_MS`, `TASK_MS`), because Codex kills its hook after 5 s
  and the hook calls them in-process.
- OpenRig takes work from outside a seat already: `rig queue create --source <session> --destination <seat> --body …`
  ("declared source outside a managed seat"), and `rig send <seat> <text>` for a message.

## 3. Goals, non-goals, anti-goals

Goals:
- A program on the same machine as the daemon, running as the owner's account, can send a message to a session and give
  it a task with the commands that already exist: `ledge send` and `ledge task give`, plus `--from <name>`.
- The same commands reach an OpenRig seat (the operator `operator-agent@kernel` included): Ledge forwards the message
  through `rig send` and the task as an OpenRig queue row.
- A program can list the recipients it can reach, and how, with `ledge who --json`.
- A program can follow a task it gave (`ledge task show <id>`) without being a session.

Non-goals:
- Anything reachable from another machine: no HTTP API, no listening on a non-loopback interface, no relay entry point.
  A script on a server talks to the daemon of that server (if Ledge is installed there) and reaches that server's
  sessions only.
- Webhooks from GitLab or other services.
- Writing to the user (`ledge`) from outside: decisions stay with the agents and Ledge's own fronts.
- Any new screen or visual change.

Anti-goals (a failure even if it works):
- A program can pass itself off as a live session or as Ledge. An external name never equals a session's name, a seat's
  name or `ledge`, and the receiving agent sees that it comes from outside Ledge.
- A message lands in the wrong session because of a name collision. An ambiguous name is refused, never guessed.
- Opening the daemon to more than the owner's account. The token stays the only proof, as today.

## 4. Approaches

Considered with the owner on 2026-12-02:

- **A. Open `ledge send` / `ledge task give` to outside programs with `--from` (picked by the owner).** Smallest change
  and no new surface: the CLI already connects with the token. It works from a script, a cron, a systemd timer, or Windows
  through `wsl ledge send …`.
- B. A local HTTP API on the daemon (`POST 127.0.0.1:47831/…` with the token). For tools that cannot run a command
  (n8n, Power Automate Desktop). Set aside: the daemon refuses plain HTTP on purpose, and opening it widens what can
  reach it. To revisit if a concrete tool needs it.
- C. A file inbox (`~/.ledge/inbox/*.json`). Set aside: no immediate answer (delivered or refused) and no way to follow a
  task.

For OpenRig seats, two ways were weighed:

- **1. Ledge forwards (picked by the owner).** `ledge send <seat>` becomes `rig send`, `ledge task give <seat>` becomes a
  queue row. A script knows one command whoever the recipient is, and Ledge keeps a trace.
- 2. The script calls `rig` itself. Costs nothing in Ledge, but the script has to know who is a seat and use two syntaxes.

## 5. Design

### 5.1 The external sender

- `--from <name>` on `ledge send` and `ledge task give` (and on `ledge task show|list|cancel` so the program can follow
  and withdraw what it gave). `<name>`: 1–32 characters, `[a-z0-9][a-z0-9-]*` (the builder may adjust the class, not the
  idea).
- Without `--from` and outside a session, the commands keep refusing, with a line that now mentions `--from`.
- Inside a Ledge session, `LEDGE_SESSION` wins and `--from` is refused ("dans une session, tu écris en ton nom"). This is
  not a security boundary (an agent can unset its environment), but it keeps agents from using it by mistake.
- The protocol carries the external sender explicitly: a new field in `@ledge/protocol` on `session.message` and
  `task.cmd` (for example `external: '<name>'` beside a fixed `from`/`by`), not a session id with a magic prefix
  mixed into the session-id space. Exact shape left to the builder.
- The daemon refuses an external name that equals, in any case, a live session's name, a seat's name or `ledge`.
- No key is asked of an external sender: the connection itself carries the token, which is the only proof anyway. The
  session key (#152) keeps its role, which is to stop a session from acting in another session's name.
- `--id <key>` (decided during the build by Eli, 2026-12-02, after review-qa found that a retry could not be told from a
  new send across a daemon restart): optional, allowed only with `--from`; `[A-Za-z0-9._:-]`, at most 64 characters;
  scoped per sender name (the rid is `ext:<name>:<key>`, so two programs may use the same key). The same sender and key
  are the same message or give: delivered or made once. A task to a seat passes a row id derived from it
  (`rig queue create --id qitem-ledge-task-<hash>`). Bounds: one record per key (sender and key) holds the whole
  request (kind, address as typed, fields as a JSON array, hashed) and its first answer; it is checked once, before any
  routing, and the last 1000 keys are journaled across restarts (`~/.ledge/keys.json`). Past them, a task to a session
  keeps its key as long as the task is kept, and a task to a seat keeps its stable OpenRig row id. Without `--id` every
  run is a new message.
  On a crash the guarantee is at least once, never a loss (pilot-lead, 2026-12-02): a key is written only after the
  journal of its effect (`mail.json`, `tasks.json`), and the answer waits for that, so a crash in between can repeat a send
  (a seat message through `rig send` would go twice) but never forget an accepted one.
  A key sent again with another recipient or text is refused; the first send stands (Eli, 2026-12-02, after review-qa's
  second review). The refusal says « la clé --id <clé> a déjà servi pour un autre envoi (autre destinataire ou autre
  texte) ; le premier envoi reste : change de clé » (in English when the CLI is), and the command exits non-zero. The
  record above makes the comparison, whatever path the first send took; OpenRig's own answers (`qitem_id_reuse`,
  `qitem_body_not_saved`) are that refusal for a task to a seat.

### 5.2 What the receiver sees

- A message is typed into the target as today (`formatLedgeMessage`), with the sender shown as `<name> (hors Ledge)` /
  `<name> (outside Ledge)` in place of a session's name, and no tool. The exact wording is the builder's, in both
  languages, as long as "outside Ledge" is unmistakable.
- **No reply to an external sender** (my call: no inbox for programs in this lot). Its messages get their own note in
  place of `messageNote`: from a program outside Ledge, not the user, no reply possible. `stripNote` and Desktop's
  history parsing recognise that note as they recognise today's.
- A task arrives as today (`<ledge-task>`), with the giver shown the same way.
- Long messages keep their body for `ledge read <id>`; the external sender can read back its own (`--from`).

### 5.3 Following a task from outside

- The giver of a task is recorded as the external name. `ledge task show <id> --from <name>` and `ledge task list --from
  <name>` read it; `ledge task cancel <id> --from <name>` withdraws it.
- An external giver has no terminal: `tellGiver` does not type anything for it. Its outcome stays readable through
  `show`. No push, no callback.
- `ledge task give … --from <name>` prints the task id on its own line in a stable form a script can parse (or a
  `--json` flag; builder's choice).
- Tasks given by an external sender are not dropped when a session ends (there is no session), but they follow the
  owner's end as today: an owner that ends drops its open tasks.

### 5.4 Addressing and `ledge who --json`

- A recipient is named as today: a Ledge name, a session id, `@projet:<nom>`, or a list. A Ledge name shared by two live
  recipients is refused with their ids ("deux sessions s'appellent Max : ab89, c3d1 ; vise l'id"). This applies to every
  sender, not only external ones.
- `ledge who --json` gains, per entry: `reachable` (boolean), `via` (`"ledge"` or `"openrig"`), `seat` (the OpenRig session
  name, e.g. `operator-agent@kernel`, when it is one) and, when not reachable, `reason` (the same text the refusal would
  give). The text table of `ledge who` is unchanged.
- For scripts, the stable addresses are a name fixed at launch (`ledge claude --name Hotfolder`), `@projet:<nom>`, or a
  seat name. The guide says so.

### 5.5 Forwarding to OpenRig seats

- **Message, seat whose pane Ledge has adopted:** unchanged, the mailbox delivers it as today (waits for the free
  moment, `<ledge-message>` block, sender's card, `ledge read` for long bodies). My call: no regression for Ledge-session
  senders and no change to how Desktop shows a seat's thread.
- **Message, seat Ledge cannot type into** (hook-only, no pane; this replaces today's refusal): the daemon runs
  `rig send <seat> <text>` with `execFile` and an argument list, never a shell. The text is prefixed with who it comes
  from (`<sender> via Ledge : …`). OpenRig's "Retained, not delivered" counts as accepted (OpenRig keeps it).
- **Acknowledgement of a forwarded message or task** (my call): a sender inside a session gets `queued` at once (the 4 s
  Codex limit stays safe), and a `rig` failure comes back later as a `<ledge-notice>`, as mailbox failures do today. An
  external sender (`--from`, no hook limit) waits for `rig`'s outcome, up to 30 s like the existing `rig queue create`
  call in `openrigGoals.ts`, and gets `accepted` or `refused` with its error.
- **Acknowledgement of a task given to a seat by a session** (changed during the build, 2026-12-02, Eli's call, not the
  owner's decision): the daemon waits up to 3 s for `rig queue create` (under Codex's 4 s hook limit) and puts the qitem
  id, or OpenRig's refusal, in the command's answer; nothing is typed on success. Past 3 s the answer is « transmise,
  id inconnu », and only a failure is typed later, as the existing refused-delivery `<ledge-notice>`. The plan typed the
  id later instead; every way of typing it would have shown a new or wrong item in Desktop's thread (a task notice whose
  link points to no Ledge task, a « refused » notice, or a user prompt). A new notice for it would need a mockup: a
  possible later lot.
- **Task:** the daemon creates a queue row: `rig queue create --source <sender>@ledge --destination <seat> --body-file -`
  (body = title, blank line, detail), with `http_proxy`/`https_proxy` unset for the `rig` process. The reply carries the
  qitem id. It is **not** a Ledge task: it is followed with `rig queue show <id>`, and its closure is OpenRig's.
  `ledge task give` prints that id and says so. **Fire and forget, decided by the owner on 2026-12-02 for this lot:**
  nothing comes back to the giver when the seat closes the row. Ledge watching the row and typing its outcome back to
  a giving session (as `tellGiver` does between Ledge sessions) is a possible later lot.
- The source form (`<sender>@ledge`) is a proposal; the builder checks what OpenRig accepts as a declared source and how
  it shows it, and keeps it recognisable as coming through Ledge. It must not be a real seat address (`<name>@ledge`
  would collide with a rig called `ledge`), and the builder checks that OpenRig does not flag an unreachable declared
  source as undelivered or as a stuck row (the rig culture warns about that for `ledge@external`).
- `@projet:` and list broadcasts keep leaving seats out silently, as today (only an explicit seat address forwards).
- When `rig` is missing or the OpenRig daemon is down, the refusal says so plainly; there is no fallback.

### 5.6 Screens

No new screen and no visual change. Desktop, the island and the phone show these messages and tasks with their existing
cards; the sender's name field simply carries `<name> (hors Ledge)`. Any marking beyond that text (an icon, a colour, a
badge) is a visible change and needs a mockup the owner approves first.

### 5.7 Documentation

- `docs/guides/ledge-guide.md`: a short "Écrire à une session depuis un script" section with the hotfolder example: a watcher
  run by a systemd user timer that calls `ledge send Hotfolder "…" --from gitlab-watch` only when something changed, and
  `ledge who --json` to pick a recipient.
- Ledge's knowledge of itself (`ledge brain @ledge`) mentions `--from` and the forwarding to seats.

## 6. Constraints

- Every new field goes into `@ledge/protocol` first (zod).
- Processes (`rig`) are started with `execFile` and an argument list.
- CLI and daemon texts follow the existing French lines; anything shown on a screen goes through the i18n catalogue.
- Tests in `packages/ledge/test/` (vitest): external send accepted and shown "hors Ledge"; `--from` refused inside a
  session and on a session/seat name or `ledge`; ambiguous name refused with ids; external task give/show/cancel and no
  typed outcome; `who --json` fields; seat message and seat task forwarded with the exact `rig` argument lists (a fake
  `rig`), and `rig` failure surfaced.

## 7. Calls made while writing (not discussed with the owner)

- Seats Ledge already types into keep the mailbox; `rig send` only for seats it cannot reach (§5.5).
- No reply to an external sender; its messages carry a "no reply possible" note (§5.2).
- Forwarded acks: `queued` at once for a session sender, failure as a later notice; an external sender waits up to
  30 s for `rig` (§5.5).
- A session's task to a seat waits up to 3 s for the row and answers with its id; past that, « transmise, id inconnu »
  and only a failure is typed (§5.5). Eli's call during the build (2026-12-02), not the owner's decision; it replaces the
  plan's id typed later, which had no screen state to show it.
- `--from` refused inside a Ledge session (§5.1); ambiguous names refused for every sender (§5.4).
- `--id <key>`, a program's stable retry key (§5.1). Eli's decision during the build (2026-12-02), not the owner's; it
  answers review-qa's finding that a retry after a timeout or a daemon restart made a second message or row.

## 8. Left to the builder

- The exact protocol shape of the external sender (§5.1) and of `who --json` entries.
- The allowed character class and length of an external name.
- The exact "outside Ledge" wording in both languages.
- Whether `ledge task give` gets `--json` or a parseable line.
- The OpenRig declared-source form, after checking how OpenRig records it.
