# « Rattacher à Ledge » — back-end plan

Spec: `docs/superpowers/specs/2026-12-01-rattacher-design.md`. Branch `feat/rattacher` (from origin/main 0.69.1), worktree
`ledge-worktrees/dev-back-rattacher`. Back-end only: no screen code. Each task comes with its tests (vitest, next to
the package). The gate at the end: `pnpm --filter @ledge/protocol test`, `pnpm --filter @paradow/ledge test`,
`pnpm typecheck`.

## Task 1 — Protocol (`packages/protocol`)

- `session.ts`: `AgentWhereSchema`, `Session.where`, `Session.adopting`, `AdoptFailureSchema` (the nine codes of spec
  §3.2), `AdoptStepSchema`.
- `messages.ts`: `session.event.where`; the client message `session.adopt { id, cancel? }`; the server message
  `session.adopted { id, path }`; `DaemonInfo.adopt`.
- `phone.ts`: the op `session.adopt { op, id, cancel? }`, the server messages `session.adopted` and
  `session.adopt.failed { id, reason }`, `ProjectSession.adopting`, the capability flag `adopt`.
- `adoptPlan(session)` (spec §3.3), with a test for each of its outcomes; `ProjectSession.adopt`.
- `actions.ts`: the row `session.adopt` (`cli: 'ledge adopt <session>'`, phone `act`, risk `reversible`).
- Tests: the schemas accept a good `where`, and refuse a relative socket, a pane that is not `%n` or a negative pid; an
  older message without `where` still parses; an unknown `adopting.step` is refused; the round-trip of the new
  messages.

## Task 2 — The hook reports `where` (`packages/ledge/src/cli/hook.ts`)

- `agentWhere(tool, env, read)`: walks the ancestors (`/proc/<pid>/stat`, `comm`, `cmdline`), climbs while the parent is
  the same agent, reads `pidStart`, and parses `$TMUX` / `$TMUX_PANE`. `read` is injected, as in `underCodexDaemon`.
- `runHook`: `where` is added only for an agent without a Ledge id and without `OPENRIG_SESSION_NAME`, and never under
  `underCodexDaemon()`. Any throw leaves it out.
- Tests (`hook.test.ts`, a fake `/proc` as a map): Claude through `sh -c`; Codex `codex` → `codex-code-mode` → `sh`
  (the topmost one is taken); a native `claude` and a node `.../@anthropic-ai/claude-code/cli.js`; no agent among the 8
  ancestors (no `where`); a malformed `$TMUX` (no `tmux`, pid kept); a launched session (`LEDGE_SESSION` set: no
  `where`); an OpenRig seat (no `where`); a Codex under the app-server (no `where`).

## Task 3 — The daemon keeps `where`

- `server.ts`, `session.event`: `msg.where` is patched on a `hook_only` session (on creation too), and on an adopted
  pane session (`isPaneAddress(tmuxSession)`). It is ignored on any other.
- Tests: a hook with `where` creates the read-only session with it; a later one updates it; a launcher session never
  takes one.

## Task 4 — Panes on any tmux server (`packages/ledge/src/tmux.ts`)

- `paneAddress`, `parsePaneAddress`, `isPaneAddress`; `isSeatSession` is false for a pane address.
- `paneTmux(agentPid: (address) => AgentWhere | undefined)`: `-S <socket>`, target `<pane>`; the read and key calls; no-op
  option and resize calls; `killSession` throws; `controlArgs` returns null; `hasSession` means the pane exists and holds
  the live agent.
- `routedTmux(own, seats, panes)`: pane addresses go to `panes`. `daemon/index.ts` builds it with the store's `where`.
- `processes.ts` (new, `src/daemon/`): `alive(pid, start)`, `isAncestor(ancestor, pid)`, `stopProcess(where, {termMs,
  killMs})`, all over an injected `/proc` reader and `kill`.
- Tests (`tmux.test.ts`, `processes.test.ts`): the address round-trip, including a socket containing `@` and `:`; the
  routing; a **real tmux server on a private socket** (`tmux -S <tmp>/sock`) with a pane running `sleep`, so that
  `capture`, `sendText` and `hasSession` hit the pane and not the session's active pane (two panes in the window); the
  no-ops leave the server's options unchanged; `killSession` refuses. `stopProcess`: a child that exits on SIGTERM, one
  that ignores it (`trap '' TERM`, killed), a pid reused (a different start: nothing is sent).

## Task 5 — The action in the daemon (`server.ts`, new `daemon/adopt.ts`)

- `daemon/adopt.ts`: `createAdopter({ store, tmux, processes, respawn, hold, now, log, broadcast })`, with
  `adopt(id, reply)` and `cancel(id)`. It implements spec §3–§6: the pre-check refusals, the path choice, the pane
  verification, the wait (1 s poll, cancellable, ends when the pid dies), the hold (`typing`, `respawned`), the stop, the
  respawn, and the 10 s check of the resume.
- `server.ts`: the `session.adopt` case, which replies with `session.adopted` or `error { request: 'session.adopt', code }`
  (later failures are broadcast). `adopting` is cleared at start. `daemon.adopt: true`.
- `endSession` / `closeSession` (last resort) / handover: for a pane address, `stopProcess(where)` instead of
  `killSession`, then `PaneGone`.
- `actions.ts` (daemon): `session.adopt` resolves (unsupported, exited ok) and is applied through `session.adopt`.
- `mobile/gateway.ts`: the op, `operation.result`, then `session.adopted` / `session.adopt.failed` relayed to the phone;
  `mobile/project.ts` carries `adopting`.
- Tests (`adopt.test.ts`, fake tmux and fake processes, as in `models.test.ts`):
  - pane: verified → `launcher` + pane address, `session.adopted { path: 'pane' }`; pane gone → `pane_not_found`; a pane
    that no longer holds the pid → `pane_not_found`;
  - resume: idle → `stopping` → `resuming` → `session.adopted { path: 'resume' }`, `respawn` called with
    `RESUME_ARGS`, the same id, `where` dropped; busy → `waiting` until a `Stop` hook, then stops; waiting then
    `cancel` → `cancelled`, nothing signalled; a pending permission counts as rest; the pid dies while waiting →
    resumed directly; a `UserPromptSubmit` between the check and the signal → back to `waiting`;
  - the late `SessionEnd` of the stopped agent does not end the resumed session;
  - stop: ignored SIGTERM then SIGKILL works; both ignored → `stop_failed`, the session is `hook_only` again;
  - resume: spawn throws, or the pane is gone within 10 s → `resume_failed`, the session is exited and a launcher one;
  - ended: an `exited` hook_only session → straight to `resuming`; without a conversation id → `process_gone`;
  - refusals: OMP / Cursor / an OpenRig seat / a launcher → `unsupported`; a second adopt → `busy`; no `where` on a
    live session → `not_located`;
  - adopted pane: a close ends the agent by `stopProcess`, never `killSession`; a model change stops it in the pane and
    restarts it in Ledge's tmux;
  - a restart of the daemon clears a stale `adopting`.
  - phone: the op relayed, `session.adopt.failed` with the code.

## Task 6 — Checks with the real agents (manual, recorded in the review handoff)

With a separate `LEDGE_HOME` and `pnpm --filter @paradow/ledge dev`, never the installed daemon:

- a real `claude` in a private tmux socket (`tmux -S`): adopted live, a reply reaches it, a close leaves the pane on its
  shell;
- a real `claude` and a real `codex` outside tmux (a plain pty, `script -q`): stopped by SIGTERM (exit code, terminal
  restored), resumed on the same conversation (`--resume` / `resume`), and the old pty back to its shell.

The Windows Terminal tab and the Desktop's opening of the terminal can only be checked once dev-front has wired the
action.

## Task 7 — CLI `ledge adopt <session>`

- `src/cli/adopt.ts` (registered in `cli/main.ts`): it sends `session.adopt`, prints each step from the session
  updates, ends on `session.adopted` (exit 0) or the error (exit 1). Ctrl-C while `waiting` sends `cancel`.
- Tests: the success, a failure, and Ctrl-C while waiting.

## Front pieces, after the mockup (dev-front, not this lot)

- Desktop: the « Rattacher à Ledge » entry on a read-only session (`SessionMenu`, the session view's read-only notice),
  the steps, the failures, the terminal opened on `session.adopted { path: 'resume' }`; `agentRoute` and `tmuxTarget` for
  a pane address (spec §9).
- Island: the step on the read-only row.
- TUI: the action on a read-only session (`SessionCard`, `actions.ts`, `Session.tsx`, where the `readOnly` toasts are
  today), the steps, the failures.
- Phone: the action where « Réponds dans le terminal » is shown, the steps, the failures.

## Order and delivery

Tasks 1 → 2 → 3 → 4 → 5 → 7, each committed apart. Task 6 runs at the end. Then the queue handoff to
`review-qa@ledge-dev` (worktree, branch, commits, commands and their results, limits), and the report to `pilot-lead`.
