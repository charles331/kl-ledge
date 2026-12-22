# OpenRig › Topologie (#164, lot 3)

Date: 2026-12-22. Status: **written under the owner's go of 2026-12-22 for every lot of #164**; points marked *call* are Ledge's own
decisions, listed to the owner with the pull request. Mockup validated by the owner on 2026-12-22:
`docs/mockups/ledge-openrig-screens-complete.html`, screen « Topologie ».

## 1. Why

« Rigs » lists teams one under the other. It does not show who gives work to whom, who waits for the owner, or which agent has let go
of its task; and what can be done to an agent (another model, a fresh start, a stop) has no screen.

## 2. Decided by the owner

The map opens on « Équipes »; « Flux » is a toggle. The coordinator is on top, the owner at the bottom, escalations dotted. The
coordinator can wake, lift a wait and reassign (D3). A stopped agent's tasks go to the coordinator by default, another agent can be
chosen. Other machines' teams come later (D8). The screen replaces « Rigs ».

## 3. Goals, non-goals, anti-goals

Goals
- One glance: teams, agents, their state, who waits for the owner. One click: what an agent holds, and what can be done.
- Each gesture says before what it stops and what it keeps, and after what really happened.
- Stopped, empty, the kernel in the coordinator's place, many agents, a narrow window: as drawn.

Non-goals: moving teams by hand on the map; several machines on one map; the phone and the TUI; the « Rig » tab, which stays.

Anti-goals
- Stopping an agent while its tasks stay on it without a word.
- A screen capture kept or logged.
- A gesture on an agent OpenRig adopted that ends in a hidden refusal.
- The phone gaining any of these gestures.

## 4. Approaches

1. **One read for the map, composed by the daemon; the gestures as messages of their own.** Chosen. After #217 a mission's card names one
   agent only; « lâché », « en pause », held work and « Flux » need every open task, and only the daemon has them. New messages keep the
   gestures away from the phone, which relays OpenRig's actions.
2. Compose the map in Desktop from the board and the graphs. Rejected: the board no longer holds the data, and a Desktop opened after a
   stop would have no last map.
3. Follow OpenRig's event stream. Rejected for now: reading every few seconds is enough, and the stream replays its whole log.

## 5. The screen

As the mockup draws it, with these differences (*calls*):
- **« Redémarrer ce siège »** for a stopped agent of a running team: the mockup can stop one agent and had no way to bring it back.
- **« Lui redonner ses derniers échanges »** instead of « Un résumé de sa conversation »: that is what OpenRig gives.
- **Fresh start**: « ses tâches, à reprendre »; a task it had begun returns to waiting.
- **Another model**: « À sa prochaine reprise » is chosen in advance. « Tout de suite » says that the turn in progress is lost and that after a
  `/clear` an older conversation may come back. A model OpenRig does not give reads « modèle non précisé »; a saved one « enregistré ».
- **Stop with no coordinator**: « à un siège précis » is chosen in advance, else « Les laisser ».
- An adopted agent has its stop, fresh start and « Tout de suite » greyed, with the reason.
- « Réveiller » shows only on a task let go. The coordinator's own power stays on Infrastructure, as drawn.
- One zone, the machine shown. A team's head is the agent that delegates and is not delegated to, else the first.
- A task with no card on Missions is listed without a link.

## 6. How it works

The map: teams, agents, links, and every open task (identifier, title, from, to, state, since, its card), never a message's text. When
OpenRig answers, the daemon keeps the last map on disk (0600), and gives it, dated, once it is stopped.

Gestures, each checked again by the daemon just before it runs:
- *Stop*: list the tasks (`move-work --dry-run`), move them with that exact plan, stop only when all moved. A task skipped, a plan
  changed: nothing is stopped, and the answer says which. « Les laisser » is an explicit choice.
- *Another model now*: snapshot, save the model, stop, launch that agent. A failure after the stop says « arrêté » and offers « Redémarrer
  ce siège ».
- *Fresh start*: `rig seat launch --fresh --stop`, with or without the last exchanges.
- *Write*: to the terminal, no task created; refused when a prompt is open. *Capture*: read only, never resizes the terminal, never
  stored.
- One gesture at a time per agent; a stop, a model or a fresh start waits for no other OpenRig action: it answers what is running.

Per-task gestures (wake, lift, reassign) are #217's, sent with the task's identifier. A card opens Missions on it.

Wire: `openrig.map` behind `openrigMap`, the gestures behind `openrigSeats`. An older Ledge keeps today's team list, with the drawn
« trop ancien » notice.

## 7. Proof

Unit tests with a fake `rig` for each failure between two steps; screens against each mockup state; the guide and a « What's up ? » clip. On
a throwaway OpenRig (own home, port and tmux), with a throwaway team: stop then restart and which conversation returns, the same with
another model for Claude Code then Codex, a move of tasks, a fresh start, a write refused at a prompt.

## 8. Order

After #217, which rewrites the board this screen reads. The gestures and the map's layout do not depend on it and go first.
