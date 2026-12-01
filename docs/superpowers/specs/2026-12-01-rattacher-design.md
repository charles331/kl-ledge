# « Rattacher à Ledge » — back-end design

Date: 2026-12-01. Owner's request: the operator brief `ledge-rattacher/brief.md` (option 1 of 3, validated by Guillaume).
Scope of this document: the daemon, the hook, `@ledge/protocol` and what the fronts will consume. The screens come from
design-ux's mockup in `docs/mockups/`, approved by Guillaume; no screen code is in this lot.

## 1. The problem

An agent started with `claude` or `codex` instead of `ledge claude` reaches Ledge only through the global hooks. Its
session is `source: 'hook_only'`: no tmux session Ledge owns, read-only everywhere (no reply, no answers, no close).
Today `ledge who` shows `Rex · lecture seule`: a Claude Code 2.1.333 in a Windows Terminal tab (`WT_SESSION` set, no
`TMUX`), pid 12194, its parent `fish`.

One action, **Rattacher à Ledge**, brings such a session under Ledge. The daemon picks one of two paths:

- **pane**: the agent runs in a tmux pane, on any tmux server. Ledge drives that pane where it is. Nothing restarts.
- **resume**: the agent runs in a plain terminal. Ledge waits until the agent is at rest, stops it, and starts it again on
  the same conversation in Ledge's tmux (`claude --resume <id>`, `codex resume <id>`), under the same Ledge session. The
  front that asked then opens the `ledge attach` tab. The old tab falls back to its shell.

Claude Code and Codex are supported. Cursor Agent and OMP are refused (`unsupported`).

## 2. What the hook reports (`where`)

### 2.1 New protocol fields

`@ledge/protocol`, `session.ts`:

```ts
/** Where an agent Ledge did not launch runs, as its own hook saw it (spec 2026-12-01 rattacher §2). */
export const AgentWhereSchema = z.object({
  /** The agent's process: the one its terminal or pane runs. */
  pid: z.number().int().positive(),
  /** Field 22 of /proc/<pid>/stat (start time in clock ticks since boot): a reused pid never matches it. */
  pidStart: z.number().int().nonnegative(),
  /** Its tmux pane, when it runs in one: the server's socket path (first field of $TMUX) and the pane id ($TMUX_PANE). */
  tmux: z.object({ socket: z.string().startsWith('/').max(1024), pane: z.string().regex(/^%\d+$/) }).strict().optional()
}).strict();
```

- `session.event` (client message) takes `where: AgentWhereSchema.optional()`.
- `Session` takes `where: AgentWhereSchema.optional()`: the latest value a hook sent. The daemon keeps it while the
  session is `hook_only`, and after a **pane** adoption, which needs the pid to stop the agent. A **resume** drops it,
  because the new agent is Ledge's own.

Older daemons ignore the unknown field (zod `object` strips it). Older fronts ignore the new `Session` field.

### 2.2 How the hook finds them

`ledge hook` sends `where` only when it is computed for an agent Ledge did not launch. That means no `LEDGE_SESSION`
(Claude) or no `codexLedgeId()` (Codex), and no `OPENRIG_SESSION_NAME`, because OpenRig seats already have their own
adoption (`adoptSeat`). Every event of such an agent carries it. This costs a few `/proc` reads, and it lets a session
seen before this version learn its place at its next hook.

- **pid**: walk the ancestors from `process.ppid`, at most 8 levels. Each level reads `/proc/<pid>/stat`, the same way
  `underCodexDaemon` does. The first ancestor that is the agent's binary is taken:
  - Claude: `comm` is `claude`, or `cmdline` names `@anthropic-ai/claude-code`.
  - Codex: `comm` starts with `codex`.
  The hook then climbs again while the parent is the same agent. Codex runs `codex` → `codex-code-mode` → hook: the
  topmost one is the process the terminal runs. The shell between the agent and `ledge hook` (`sh -c`) is skipped by
  construction.
- **pidStart**: field 22 of that process's `stat`.
- **tmux**: `$TMUX` (`<socket>,<server pid>,<session index>`) and `$TMUX_PANE` from the hook's environment. The hook
  inherits both from the agent. Both must be well formed, otherwise `tmux` is left out.
- **Codex under a shared app-server** (`underCodexDaemon()`): neither the environment nor the ancestry belongs to the
  agent, so no `where` is sent at all.

A hook never fails the agent: any error leaves `where` out.

## 3. The action

### 3.1 Messages

Client → daemon (`messages.ts`):

```ts
z.object({ type: z.literal('session.adopt'), id: z.string(), /** Withdraws a request still waiting for the agent to rest. */ cancel: z.literal(true).optional() })
```

Daemon → fronts:

- A refusal at once (`unsupported`, `busy`, `not_located`, `no_conversation`, `process_gone`) answers the requester:
  `error { id, request: 'session.adopt', code, message }`. The daemon answers nothing else to the request.
- What follows an accepted request is **broadcast to every front**, because a wait can outlast the requester's
  connection: `session.adopted { id, path: 'pane' | 'resume' }` once the session is driven by Ledge, or
  `error { id, request: 'session.adopt', code, message }`, as `session.model`'s `restart_failed` is today. Only the
  front that asked opens the session's terminal on `resume`, so a front remembers which ids it asked for.

Progress is on the session itself, so every front sees it (Desktop, the island, the TUI, the phone through
`PhoneSession`):

```ts
/** A « Rattacher à Ledge » under way (spec 2026-12-01 rattacher §3). */
adopting: z.object({ step: z.enum(['attaching', 'waiting', 'stopping', 'resuming']), path: z.enum(['pane', 'resume']), since: z.string() }).optional()
```

Phone (`phone.ts`): `session.adopt { op, id, cancel? }`, answered by `operation.result`, then
`session.adopted { id, path }` or `session.adopt.failed { id, reason }`, the same pattern as `session.model`. The
phone's `ProjectSession` gains `adopting` (step only).

Capabilities: `DaemonInfo.adopt: true` and the phone's capability flag `adopt: true`. A front shows the action only when
its daemon says it takes it. Desktop serves several machines, so some may run an older daemon.

There is no row in the action registry (`actions.ts`): the chat it would serve left Ledge (#40). The CLI command
`ledge adopt <session>` (« Bring into Ledge ») follows the progress and prints the outcome; Ctrl-C cancels while it waits.

### 3.2 States and failures (the contract sent to design-ux)

| step | path | meaning | cancellable |
|---|---|---|---|
| `attaching` | pane | checks the pane and takes it (well under a second) | no |
| `waiting` | resume | the agent is working: Ledge waits until it rests | **yes** (`cancel: true`) |
| `stopping` | resume | the agent is being stopped in its old terminal (≤ 7 s) | no |
| `resuming` | resume | the agent starts again on its conversation in Ledge's tmux | no |

When it ends well, `adopting` is cleared and the session is a normal Ledge session (`source: 'launcher'`). The requester
receives `session.adopted`.

`AdoptFailure` codes:

| code | when | where the session stands |
|---|---|---|
| `unsupported` | Cursor, OMP, or an OpenRig seat (`rig` set), or the session is not `hook_only` | unchanged |
| `busy` | an adoption, a close or a model change is already under way for it | unchanged |
| `not_located` | the agent still runs, but no hook said where (old hook, Codex under the app-server) | unchanged |
| `no_conversation` | the agent still runs, but there is no conversation id to resume it on | unchanged |
| `pane_not_found` | its hook named a tmux pane, but that pane is gone or no longer holds the agent | unchanged, read-only |
| `process_gone` | the agent ended and its conversation cannot be resumed (no conversation id) | ended |
| `stop_failed` | the agent outlived SIGTERM and SIGKILL | unchanged, read-only |
| `resume_failed` | the agent was stopped but its restart failed or ended at once | ended, a Ledge session: **Reprendre** works |
| `cancelled` | the user withdrew it while `waiting` (not an error: the fronts just drop the progress) | unchanged |

Only the first four can be answered at once. The others arrive later through the broadcast.

### 3.3 What a front knows before the click

The text under the button depends on the path, so a front must know it in advance. `@ledge/protocol` exports
`adoptPlan(s: Session): 'pane' | 'resume' | 'not_located' | 'unsupported'`, a pure function of the session:

- `unsupported`: not `hook_only`, `rig` set, or a tool other than Claude or Codex;
- `resume`: the session has exited, whatever `where` says;
- `not_located`: it runs and has no `where`;
- `pane`: `where.tmux` is present;
- `resume`: otherwise.

This is a forecast. The daemon checks it again on the click, so `pane` can still end in `pane_not_found`, and a
`resume` without a conversation id in `no_conversation` or `process_gone`. Desktop, the island and the TUI call it on
the `Session` they hold. The phone does not receive `where`, so its `PhoneSession` gets `adopt: 'pane' | 'resume' |
'not_located'`, computed by the daemon with the same function, and left out when the plan is `unsupported`.

## 4. The pane path

### 4.1 Choosing it

The daemon takes the pane path when `where.tmux` is present and the pane is verified:

1. `tmux -S <socket> display-message -p -t <pane> '#{pane_pid}'` answers.
2. That `pane_pid` is an ancestor of `where.pid` (walk `/proc`, at most 8 levels).
3. `where.pid` is still alive with the same `pidStart`.

If `where.tmux` is present and the check fails while the agent still runs, the action fails with `pane_not_found`. It does
not fall back to stop and resume: the agent was declared to be in tmux, and restarting it without saying so is the
needless restart option 2 was rejected for. If the agent is dead, it is the ended case of §6.

### 4.2 Addressing a pane on any tmux server

`Session.tmuxSession` stays the address every tmux call takes. An adopted pane is written there as **`%<n>:<socket
path>`**, for example `%12:/tmp/tmux-1000/default`. Ledge's own sessions are `ledge-<id>` and OpenRig's seats are
`pod-member@rig`, so this form never starts with `%` in their case and cannot be confused with them.

- `tmux.ts` gets `isPaneAddress(name)`, `paneAddress(socket, pane)` and `parsePaneAddress(name)`.
  `isSeatSession()` returns false for a pane address, even when the socket path contains `@`.
- A third backend, `paneTmux()`, joins `routedTmux(own, seats, panes)`: `tmux -S <socket>`, target `<pane>` with no `=`
  prefix and no `:` suffix. It implements `sendText`, `sendKeys`, `capture`, `width`, `paneCwd`, `panePid`,
  `attachArgs` and `hasSession`. Here `hasSession` means the pane exists **and** the agent recorded for it is still a
  live descendant of its `pane_pid`, so the poller's `PaneGone` follows the agent, not the pane.
- On a server Ledge did not start, it never changes anything: `setOption`, `setWindowOption`, `unsetWindowOption` and
  `resizeWindow` do nothing. `newSession` is never routed there. `killSession` throws, because Ledge never kills a pane
  it did not start. `controlArgs` returns null: in this lot no live control-mode stream is opened on an adopted pane
  (§9).
- `listSessions` does not list pane addresses. The poller's dead check uses `hasSession`.

### 4.3 What Ledge does with an adopted pane

The session becomes `source: 'launcher'`, `tmuxSession: '%12:/tmp/…'`, and `where` is kept. Replies, decisions,
interrupts, the poller's screen reading and `ledge attach` (a second tmux client on that session) work through the
routing. The hooks keep coming without `LEDGE_SESSION`: their id is the agent's `session_id`, which is the session's id,
so they land on the same session.

Everything that would end the agent in a Ledge-owned session ends it in the pane through **the stop of §5.3**, never
`kill-session`. That covers `endSession`, the last resort of `closeSession` and a handover. The pane then falls back to
its shell. A model change therefore stops it there and restarts it in Ledge's tmux, as a resume.

## 5. The resume path

### 5.1 Waiting until the agent rests

The agent may be stopped when `free(s)` (idle or error, nothing pending), or when it waits for the user (`s.pending`:
permission, question, plan). It is never stopped while it works. If it is stopped on a pending request, that request is
lost: the resumed conversation shows the interrupted turn. Neither Claude nor Codex asks the question again by itself,
so the user has to tell it to go on.

- **No timeout**: a long turn may last an hour. The wait is **cancellable** (`session.adopt { cancel: true }`, step
  `waiting` only).
- It polls every second, as `closeWait` does. It ends with `process_gone`, or with the ended case of §6 when a
  conversation exists, as soon as `where.pid` is dead or its `pidStart` differs.
- `adopting` is persisted with the session. At start, the daemon clears an `adopting` left by a previous run, because
  the wait was in its memory: the user asks again. If the agent was already stopped by then, it is the ended case.

### 5.2 Holding the session

From `stopping` on, the session is held as a model change holds it. `typing` is set, so the mailbox, relays and routines
do not write. `respawned` is marked, so the `SessionEnd` of the stopped agent, arriving late, does not end the session.
The free check is made again synchronously just before the signal. A prompt typed in the old terminal in between
(`UserPromptSubmit`) puts it back to `waiting`.

### 5.3 Stopping the agent

1. Check that `where.pid` is alive with the same `pidStart`. If it is not, the agent is already stopped: go to resume.
2. Send `SIGTERM`, then poll for 5 s (every 100 ms).
3. Send `SIGKILL`, then poll for 2 s.
4. If it is still alive: `stop_failed`, the session goes back to `hook_only` untouched, and `respawned` is cleared.

SIGTERM is the polite stop. Claude Code and Codex exit on it and restore the terminal; the implementation checks this
with the real binaries (plan, task 6). SIGKILL can leave the old tab with odd terminal modes. Fish resets most of them,
and this is a known limit. The daemon runs as the same user as the agent, on the same machine (hooks are local), so it
can signal it.

### 5.4 Resuming

The existing `respawn(s, resumeKey(s), s.model, s.effort)`: `RESUME_ARGS` (`--resume <id>` / `resume <id>`), the same
Ledge id, name, label, topic and repository. `source` becomes `launcher` and `where` is dropped. The new agent proves
it runs by a hook within 10 s, or by its tmux session still there at the end of those 10 s (Ledge's session runs the
agent as its command, so it ends with it). Without proof it is `resume_failed`, and the session is marked ended. It then
stays ended as a Ledge session, and **Reprendre** offers the existing resume.

Then `session.adopted { path: 'resume' }`. Desktop opens the session's terminal (`openSessionTerminal`, the existing
« Ouvrir le terminal »). The daemon itself opens no tab. The phone asked from away, so it opens none: the session is in
Ledge, and Desktop shows it.

## 6. Sessions already ended, terminals gone

- **Exited** (`state: 'exited'`, from its `SessionEnd`), or **process dead** (`where.pid` gone, a closed tab without a
  `SessionEnd`): Rattacher goes straight to `resuming` and brings the conversation back in Ledge. That is the action's
  aim, and nothing remains to stop. Without a conversation id: `process_gone`.
- **Terminal gone, process alive** (an orphan): it is a plain terminal, so the resume path applies.
- **Archived**: the same as exited (`respawn` takes it out of the archive, as Reprendre does).

## 7. What is not done

- The fish function that makes `claude` run `ledge claude` (option 3): a later follow-up.
- A live control-mode stream of an adopted pane (Desktop's embedded screen, the phone's terminal, asides). The pane may
  sit in a session with other panes, and `-C attach-session` follows the whole session. Ledge reads it by capture, as
  it does when the stream is off.
- An agent that runs `/clear`: its next hooks carry a new `session_id`, which makes a new read-only session, as it does
  today.

## 8. What the fronts will consume

| front | consumes | by |
|---|---|---|
| Desktop (session menu, session view) | the `adopt` capability, `adopting.step`, `session.adopted` (opens the terminal on `resume`), `error` with `request: 'session.adopt'` | dev-front, after the mockup |
| Island | `adopting.step` on the read-only session's row | dev-front |
| TUI (`packages/ledge/src/tui`) | the same, through its daemon client; its own messages in `tui/i18n` | dev-front |
| Phone | `ProjectSession.adopting`, `session.adopt` op, `session.adopted` / `session.adopt.failed`, the phone capability flag | dev-front |
| CLI | `ledge adopt`; `ledge attach <id>` reaches an adopted pane | this lot (CLI text in English, like the other commands) |

Every visible text (step labels, failure messages, button) goes through each front's i18n catalogue (FR/EN), from the
mockup.

## 9. Limits and risks

- Desktop's `agentRoute` sends a session without `@` to the daemon's stream. For a pane address `controlArgs` is null,
  so Desktop must fall back to its capture view: dev-front checks this with the mockup.
- `tmuxTarget` shows `tmuxSession` raw (« tmux : %12:/tmp/tmux-1000/default »). The mockup decides what to show there.
- A pending request is lost when the agent is stopped on it (§5.1).
- The hook only reports where an agent runs from this version on. A session started before it gets `where` at its next
  hook. An idle one sends none, so `not_located` until it does something.

## 10. Checked with the real agents (2026-12-01)

Claude Code 2.1.333 in a pane of a private tmux server, without the user's settings (so its hooks never reached the
installed daemon), with a probe hook running `agentWhere`:

- The hook found `claude` (the pane shell's direct child), its start, the socket and `%0`.
- SIGTERM at rest: it exited in about 0.8 s, printed its own resume line, and left the pane on its shell. The terminal
  was back to normal (no alternate screen, no mouse mode).
- `claude --resume <id>` afterwards brought the conversation back whole.

Codex was not run for real: its global hooks would have created a phantom session in the installed daemon. Its stop on
SIGTERM and the ancestry of its hooks (`codex` → `codex-code-mode` → hook, as `ps` shows for a live one) are still to
check on a real session.
