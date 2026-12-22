# #162 handoff: OpenRig gateway and Missions board

State on 2026-12-21, for whoever picks this up. Plan: `2026-12-21-openrig-gate-board-162.md`. Spec: `docs/mockups/ledge-openrig-gate-board-flow.html`, `docs/mockups/ledge-openrig-gate-missions.html`.

## Done (branch `feat/openrig-gate-162`, from kl/main 9c49530b)

All seven plan tasks, each reviewed, then a whole-branch review and one fix wave.

- Protocol: board, card detail, requests, unblock gestures, gate setup, capability `daemon.openrigBoard`. Server→client enums tolerate unknown values.
- Daemon `openrigGate.ts`: Ledge is the relay connector of the person `ledge@external` (pull mode, custody, ack). Secrets live in `~/.ledge/openrig/` (mode 0600, exclusive create). Only ENOENT counts as « no file »; any other read error fails the setup step without rewriting anything.
- Daemon `openrigHuman.ts`: answers go through OpenRig's Core app API as app « ledge », serialized per question. A repeat or a revision race returns `already`.
- Daemon `openrigBoard.ts`: one card per chain, four columns, « lâchée » after 15 min. A permission escalation sits on the asking seat's card. An unreachable or stopped OpenRig keeps the last board, marked stale.
- Daemon wiring: board pushes, requests to the coordinator, gestures:
  - « Lever l'attente » = mission-control `resolve`, only on `held` cards;
  - « Annuler » = `drop`;
  - « Réassigner » = `rig queue fallback`;
  - comment = `annotate`.
- Daemon notices: questions and permissions reach the island and the phone at once. « Lâchée », « Livré » and the 18:00 summary go to the phone only. Seen state is kept by the daemon (`board-seen.json`).
- Fleet: `useOpenRigBoard`, `useCardDetail` and senders. An older daemon gets an `outdated` failure.
- Desktop: the Missions section (board, drawer with Fil, Preuves and Historique, the four reply modes, « + Nouvelle demande », the gate card). An older daemon gets today's Overview.
- What's up clip `docs/whats-up/0.82.0/missions-board.*` (0.81.x ships without #162).

Suites at the end of the tasks:
- typecheck: ok;
- protocol: 497;
- fleet: 365;
- desktop: 2555;
- `@paradow/ledge`: 4105 passed, plus 6 `read ECONNRESET` failures in hook, lost-stop and remote-server that fail the same way on 9c49530b (a WSL mirrored-networking quirk).

## Not done, waiting for the owner

- « Connecter Ledge à OpenRig » (makes `ledge` the default person) and « Redémarrer OpenRig »: only on the owner's click in the gate card, never by an agent.
- Real check after install:
  - connect, then restart;
  - a seat's question reaches « À toi » and the island;
  - answer it from the drawer;
  - `rig gateway human show ledge` reads `ready`.
- Decisions taken on the owner's behalf, listed in the PR: failed chains hidden; « lâchée », « Livré » and the evening summary phone-only; the needs_input fallback dropped; screen states and copy not in the mockups (see `task-6-review.md` points).

## Follow-ups (minor, not blocking)

- HTTP calls to OpenRig send no bearer: an install with `OPENRIG_AUTH_BEARER_TOKEN` set gets 401 on gestures and the board.
- `gate.jsonl` and `answers.jsonl` grow without bound.
- A failed save of board notices loses them.
- The board poll never stops.
- The drawer reads a card's detail only once, when it opens.
- `fold:` blockers count as `blocked`, not `held`.
- Pairing a phone later sends every waiting event at once.
- Before the gate is connected, OpenRig's questions for the person stay in its Feed and « À toi » shows 0. A line such as « 1 question attend dans le Feed d'OpenRig » would say so; the mockups do not show this state, so it needs the owner's mockup first.

## #164 not started

Plan `docs/superpowers/plans/2026-12-21-openrig-screens-164.md` (Topology, Specs, Infrastructure screens; owner decisions E3: read, duplicate and launch specs, no YAML editor; E4: Ledge proposes the OpenRig update). The owner has not named this plan as approved for execution. Ask before starting.
