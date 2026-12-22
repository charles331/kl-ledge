# OpenRig › Infrastructure (#164, lot 1)

Date: 2026-12-22. Status: **approved by the owner on 2026-12-22**. Mockups validated by the owner on 2026-12-22:
`docs/mockups/ledge-openrig-screens-complete.html` (artifact https://claude.ai/artifact/NRyE6rPsPkqkc6qBk4vos5), screens
« Infrastructure » and « Réglages ». It completes `docs/mockups/ledge-openrig-screens.html`.

## 1. Why

What keeps OpenRig running on a machine is spread over three sections (« Daemon », « Machines », « Sortie ») and mostly not
shown: what supervises it, its health, its usage, whether Ledge receives its requests. The owner wants one screen that says
whether OpenRig is well, what is wrong and what to press. It must be useful when OpenRig is stopped, since that is when it
is needed most.

## 2. The four lots

1. **Infrastructure** (this document).
2. OpenRig's update and database backups: own design, because a rollback is not guaranteed by OpenRig.
3. Topologie (replaces « Rigs »), after #217, whose mission cards it opens.
4. Spécifications (replaces « Rôles »).

Decisions of 2026-12-22 for the later lots: a stopped seat's tasks go to the coordinator by default, another seat can be
chosen (lot 3); Ledge looks for `openrig/*.yaml` in its projects' folders (lot 4); after a failed start of a new version,
« Revenir à … » puts the saved database back, never by itself (lot 2).

## 3. Goals, non-goals, anti-goals

Goals
- One « Infrastructure » section, for the machine shown, in place of « Daemon », « Machines » and « Sortie ».
- Each card says its state in words, and carries the action that repairs it when there is one.
- Stopped, offline, not installed, older Ledge: each has its drawn state, never an empty screen.
- « Réglages OpenRig » is a page of Settings with today's preferences.

Non-goals
- Checking for, or installing, an OpenRig version; listing or making backups (lot 2). The card « Mises à jour et
  sauvegardes » and the setting « Me signaler une nouvelle version » come with lot 2.
- The setting « Chercher `openrig/*.yaml` » comes with lot 4. « Rigs » and « Rôles » stay in the menu until lots 3 and 4.
- Phone, TUI, island. Pairing machines with `rig host pair`: « Machines » means Ledge's own machines.

Anti-goals
- A green card for something Ledge could not read. Unknown is written as unknown.
- A token or a secret in the log view or the report; a title or a message in the report.
- Heavier polling when the screen is not shown.

## 4. Approaches

1. **One new read, `openrig.infra`, answered by the daemon; the screen composes it with what Ledge already pushes.** Chosen.
   Supervision, health and usage are facts of the machine; only its daemon can read them, for a remote machine too. Each part
   fails alone.
2. Add the fields to `openrig.state`. Rejected: that state is polled every 15 s by the sidebar and by other screens; health
   and usage would be read all the time for nothing.
3. Let Desktop call OpenRig's HTTP API. Rejected: it breaks the boundary (fronts talk to Ledge's daemon only) and cannot reach
   another machine.

## 5. The screen

Navigation
- `OPENRIG_SECTIONS` becomes `missions, rigs, roles, infrastructure`. The sidebar shows Infrastructure with a dot, not a
  count: hollow when stopped, red when OpenRig depends on Ledge, amber for the gateway to connect or an active health finding.
  « Réglages OpenRig » sits under the list and opens Settings.
- « Vue d'ensemble » leaves the menu. Its component stays as what « Missions » draws for a daemon without the board.
- In-app callers of the removed ids (`daemon`, `machines`, `output`) now open Infrastructure; no removed id is stored anywhere.

Cards, for the machine chosen at the top (same choice as the sidebar's)

| Card | Shows | From | Actions |
|---|---|---|---|
| Supervision | what runs OpenRig, its tmux, Ledge; one verdict | `infra.supervision` | « Réparer et redémarrer OpenRig… » when it depends on Ledge |
| Daemon | version, address, since, reactivity, Node | `openrig.state`, `infra.daemon` | start, restart, stop (today's actions and confirmation) |
| Coordinateur | seat, model, kernel's state | `openrig.state` | open its thread, restart, back to the kernel (today's) |
| Passerelle | person, last event | board's `gate` | « Connecter Ledge à OpenRig » (`GateCard`'s) |
| tmux | reachable or not, seats' sessions | `infra.tmux` | |
| Machines | each Ledge machine: version, rigs, requests | today's `Machines` data | show it, add one |
| Santé | stalled cards, planned wakes, findings | board, `infra.health` | « Voir le détail »; a finding opens its seat |
| Usage, 24 heures | seats by tokens, and how many have no measure | `infra.usage` | |

Rules
- A card with something to fix comes first; otherwise the order is the table's.
- The gateway's « À recevoir » line in the mockup is left out: Ledge has no such number today.
- « Tâches lâchées » counts the board's `stalled` cards, « Réveils prévus » those that wait on a `wake`
  with a due time (the board gives that kind to every outside wait), « Sièges bloqués »
  OpenRig's own open stuck findings. Without the board (older daemon), the first two read « — ».
- A finding shows OpenRig's `summary`, in OpenRig's English, under a French title for the detectors Ledge knows. Only `active`
  findings make the card amber; `indeterminate` ones are listed apart, as « à vérifier ». No finding reads « rien à signaler »
  only when the read succeeded.
- Stop and restart keep today's confirmation (`RigConfirm`), with the mockup's list of what is interrupted added for the
  daemon. The sidebar's buttons use the same one.

States: stopped (the « Démarrer » card first, the parts OpenRig alone knows are quiet), starting, not installed, machine
offline (last reading kept, dated, actions disabled; kept in memory while Desktop runs, so after a restart the card only says « hors ligne »), Ledge too old for `openrig.infra` (Daemon, Coordinateur and Machines
only, with a line saying why), and a part that could not be read (its card says so, the others are unaffected).

Journal: a dialog with two tabs, OpenRig's log (last 500 lines, « Actualiser ») and the commands run by Ledge (today's « Sortie »).

Copier le rapport: a dialog shows the exact text, then copies it: versions, supervision, states, counts. No path, no token,
no title or message, no person's name.

Réglages › OpenRig: relaunch, no kernel, permission level, snapshot before a stop, confirmation; per machine, stored where
they are today. The last label becomes « Demander confirmation même si aucun siège ne travaille », which is what the
box does. The archive delay stays in Missions.

## 6. The daemon

`openrig.infra { requestId, machineId? }` → `openrig.infraState { requestId, machineId?, infra?, error? }`, behind the
capability `openrigInfra`. Every part is optional and has its own `error`, so one failed read never hides the rest:

- `supervision`: `kind` `unit | scope | session | ledge | unknown`, `unitInstalled`, `pid`. `ledge` is the red case: OpenRig's
  process lives in Ledge's cgroup (`openrigInService`). Read from `/proc/<pid>/cgroup`, so it says what is, not how Ledge would start it.
- `daemon`: `ready | starting`, event loop's mean delay, Node version of the running process.
- `tmux`: `ok | degraded | unknown`, sessions, and `inLedge`: whether the server the seats run on lives in Ledge's cgroup.
  Then restarting Ledge would end every seat, so the Supervision verdict is red too. A restart of OpenRig does not move that
  server: the card says so and offers no button (**my call: this state is not in the mockup**). Unreadable is `unknown`, never green.
- `health`: findings `{ id, detector, severity, status, summary, seat?, rig? }`, 50 at most, `stuckOpen`.
- `usage`: `hours`, seats `{ seat, tokens }`, five at most, `unknown` count.

Sources: OpenRig's `/healthz`, `/api/health` without a scope (the instance filter would drop the seats' findings) and
`/api/telemetry/usage/top` over 24 hours without a cap (OpenRig ranks by tokens per hour; Ledge sorts by tokens, then keeps five).
The board's HTTP client gains a timeout parameter: 2 s each here, in parallel. The Node version comes from the process. With OpenRig stopped only `supervision` and `tmux` are read (the seats' server can outlive OpenRig). The answer is cached 10 s; the screen asks every 15 s
while it is visible, and the sidebar's dot uses the last answer, asking once when it appears and then every 60 s.

`openrig.log { requestId, machineId? }` → the last 500 lines of `~/.openrig/daemon.log`, read from the end (256 KiB at
most), escape codes stripped, passed through `scrub` (`daemon/report.ts`) with OpenRig's own token shapes (`orapp_…`) added. This
is best effort: the lines are OpenRig's, shown only in the owner's Desktop, and the phone never gets them. Nothing is written to Ledge's own log.

« Réparer » is the existing `daemon.restart`: its stop ends the process wherever it lives, its start uses the unit, or a scope of
its own when the unit is not installed. Both leave Ledge's cgroup. Without the unit, the card adds that `ledge setup` makes OpenRig
start with the machine.

Fleet: the two requests follow the existing pattern (`offline` / `outdated` answered by the fleet, never sent to a daemon
without the capability).

## 7. Tests and proof

- Daemon: each source missing, late, malformed; stopped; the four supervision kinds from fixture cgroups; log redaction
  and size; the report's text holds no path or token.
- Fleet: offline, outdated. Desktop: every state of §5, order of the cards, old section ids, sidebar's dot, settings kept.
- Playwright: screenshots of the drawn states, light and dark, compared with the mockup.
- Live, before the pull request: the owner starts OpenRig from Ledge and we compare the cards with `rig health`,
  `rig usage top` (whose order is per hour) and `systemctl --user status`. It is the only way to check real health and usage data.
- `docs/guides/ledge-guide.md` updated. « What's up ? » clip: OpenRig is stopped, we open Infrastructure, start it, the cards
  fill, we open a health remark.

## 8. Shared files

#217 also changes `protocol/openrig.ts`, `OpenRigView.tsx` and `server.ts`. The new schemas go to a new file,
`packages/protocol/src/openrigInfra.ts`, the daemon's reads to `openrigInfra.ts`, the screen to `ide/openrig/infra/`; the shared
files only gain their wiring lines. Otto is told before they change.

## 9. Left to the builder

Component split, exact French and English strings not in the mockup, the detectors' French titles, cache details.
