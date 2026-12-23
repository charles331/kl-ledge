# 0007 — A pane host protocol change keeps the agents of the host before

Status: accepted (2026-12-23), as a plan: it is built in the pull request that first raises `PANEHOST_PROTOCOL`. Until
then, `packages/ledge/test/panes-protocol.test.ts` fails if the constant changes.

## Context

On Windows the agents run in the pane host (`ledge panehost`, `packages/ledge/src/panes/`), a process of its own so that
they outlive the daemon. After a Desktop update the new daemon reuses the host started from the old build (#221), and
that host stays as long as it has panes, then ten minutes more (#225). Agents can run for days.

The host's pipe name is `ledge-panes-<hash of the token>` (`panehostPath`), with no version in it, and `hello` carries the
client's `PANEHOST_PROTOCOL`: a host of another protocol refuses the connection. A daemon of a new protocol therefore
can neither talk to the old host nor start its own on the same name. If nothing is done, the first update with a new
protocol leaves Ledge empty until the old agents end or the user logs off: the agents started before are invisible, and
no new one starts.

## Decision

No new screen. In the pull request that raises the protocol to 3:

- **From protocol 3 on, the pipe name carries the version** (`ledge-panes-3-<hash>`; `panes-3.sock` on Linux). Protocol
  2 keeps today's name. A new host never meets an older one on its name, so it always starts.
- **The daemon keeps a protocol-2 client on the old name.** It serves the old host's panes (list, capture, send, attach,
  control, kill) and never creates a pane there, nor starts a host there. Protocol 3 is a superset of protocol 2, so this
  is the protocol-2 subset of the codec and a `hello` that says 2. Hosts already installed need no change.
- **A router is the daemon's `Tmux`** (`pick.ts`, and `ledge attach` in `cli/attach.ts`): `listSessions` is the union of
  both hosts, an operation on a pane goes to the host that has it (pane names are session ids, unique), `newSession` goes
  to the current host only.
- The old host leaves by itself after its last agent (#225); its runtime copy is pruned at the next launch.

The rule behind it: **the client keeps every protocol a released build shipped**, as long as a host of that protocol may
still run.

## Consequences

- After an update that changes the protocol, the agents started before stay visible and usable, new ones start in the
  new host, and the user sees nothing of it.
- An older daemon (Desktop downgraded) knows only the old name and starts its own protocol-2 host there, as today; it
  does not see the agents started in the protocol-3 host until they end.
- Size: about a day to a day and a half with tests (router, versioned name, the client's protocol as a parameter; tests
  on Linux with `LEDGE_PANES=panehost` and faked panes, plus the Windows `panes` and `runtime` jobs, which can carry a
  protocol-2 host over to a protocol-3 daemon).
- A message on screen becomes necessary only if a later build drops a protocol that a live host may still speak:
  agents would keep running where Ledge can no longer show them. That would be a decision of its own, with a mockup
  approved by the owner first.
- Out of scope: a daemon token that changes while agents run (the old host is then on another name, whatever its
  protocol).
