# Ledge Desktop · Missions: the « Autorisation » raised by an auto-mode refusal (#196, part 2)

Status: **approved** by the owner (« Oui, valide », no « Autoriser » button: qitem-20261222165814-0b0e44b291c9ebe4, answer
qitem-human-answer-d2902a916d23bb099937, 2026-12-22 17:00Z; the open questions below are settled in « Decisions »). Page: `ledge-openrig-auto-denied.html` (the real Desktop of this branch on a simulated daemon;
theme and language in the top bar). Build: `node docs/mockups/board-auto-denied/build.mjs`. Captures:
`node docs/mockups/board-auto-denied/shots.mjs <playwright-core path>`.

## The case

A seat's last turn ended on a refusal of Claude Code's auto mode (PermissionDenied, which Ledge already receives: the tool, what it
would have done, the reason). The seat is idle and its row has not moved. Its card goes to « À toi » as « Autorisation » at once.
A refusal the seat worked around (the row moves on) raises nothing.

## What the mockup shows

| State | Capture |
|---|---|
| The board, both kinds of « Autorisation » side by side | `ledge-openrig-auto-denied-tableau-{dark,light}.png` |
| « À toi » alone, at 2× | `ledge-openrig-auto-denied-a-toi-{dark,light}.png`, `…-a-toi-dark-en.png` |
| Drawer, short command, Ledge knows the session | `ledge-openrig-auto-denied-detail-{dark,light}.png`, `…-detail-dark-en.png` |
| Drawer, long command, two earlier refusals unfolded, session unknown | `ledge-openrig-auto-denied-longue-{dark,light}.png`, `…-longue-light-en.png` (folded) |
| The seat asked the person itself and was also refused | `ledge-openrig-auto-denied-demande-et-refus-{dark,light}.png` |

### The card

- Label « Autorisation », as today, plus a small mark **⊘ mode auto** (EN « auto mode ») in the warning colour. Its tooltip:
  « Levée par Ledge : le mode auto de Claude Code a refusé une action, et le siège attend. » The seat-raised « Autorisation »
  (« Libellé du bouton voix ») has no mark: that is the whole difference on the board.
- In place of the question: the tool (small, muted) and the refused action in mono, **one line, cut at its end with …**. The whole
  action is in the tooltip and in the drawer. Cutting at the end keeps the verb (`rm`, `git push`, `cd … &&`), which says the most.
- Under it, the reason, muted, two lines at most: « Raison : … ».
- Holder line unchanged: « dev-back · t'attend ».

### The drawer

- The thread as today, then a block in the session thread's refusal look (⊘, warning tint): « Le mode auto a refusé » · tool · age,
  the whole action wrapped in mono (scrolls past about 7 lines), the reason.
- Earlier refusals of the same turn are folded: « +2 autres refus avant » unfolds them, older ones indented.
- « dev-back ne t'a rien demandé : son tour s'est arrêté sur ce refus, et sa tâche n'a pas avancé depuis. »
- The way to the seat: **« Ouvrir la session de dev-back »** (primary), with « Son terminal : tu y accordes l'action, ou tu lui dis de
  faire autrement. » It opens the seat's session as the board's « Écrire à Ledge » does (`sessionOfSeat`).
- When Ledge doesn't see the seat's session on this machine: the button is greyed and says why: « Ledge ne voit pas la session de
  dev-front sur cette machine. Écris-lui ci-dessous : « Dire maintenant » tape ton message dans son terminal. »
- The reply field starts on **« Dire maintenant »** (the seat asked nothing, so there is no « Répondre »).
- Seat ask + refusal on one row: the seat's ask leads (the card looks like a seat-raised « Autorisation », no mark); the drawer shows
  the refusal block above the ask, without the « ne t'a rien demandé » line. The reply field starts on « Répondre » as today.

### Texts

New FR/EN strings are in `board-auto-denied/words.ts`. « Le mode auto a refusé » / « Auto mode refused » and « Raison : » / « Reason: »
are the existing `autoDenied` strings of the session thread. Claude Code's reason is shown as it comes, so it stays English in the
French page (the mockup's reasons are made up). The fixture's mission names and the other cards stay French in the English page.

## For dev-back (proposal, not decided)

On the wire the card stays `kind: 'permission'`, `column: 'mine'`, with `waitsOn { kind: 'question', text: 'Bash : <action>' }`, so an
older Desktop shows a readable card. The refusal itself would be an optional field, e.g.
`denied?: { tool, text, reason?, at, earlier?: [...] }` (whether the session is known is Desktop's own lookup), added in `@ledge/protocol` first.

## Open questions for the owner

1. **One-click « Autoriser »?** A button that types a ready message into the seat's terminal (« Accordé : refais `<action>` »). It
   would not change the auto-mode rule itself, and a blocked action stays blocked for the classifier. The mockup has none: the person
   opens the session or writes.
2. **Dismissing the card.** Today it leaves « À toi » only when the row moves on. Should there be « C'est réglé » to drop it by hand
   (for a refusal settled outside the board)?
3. **The mark's wording**: « mode auto », or « refus », or « levée par Ledge »?
4. **Several refusals**: one card per row (the last refusal, earlier ones folded), as drawn? Or only the last, with no history?
5. **Seat ask + refusal on one row**: the ask leads and the card has no mark, as drawn? Or show the mark there too?
6. **Reason in English** in a French Ledge: keep it as Claude Code gives it (drawn), or hide it behind « Voir la raison »?

## Decisions (owner, 2026-12-22)

1. No one-click « Autoriser »: the person opens the session or writes (qitem-human-answer-d2902a916d23bb099937).
2. No « C'est réglé »: the card leaves « À toi » when its row moves on.
3. The mark reads « ⊘ mode auto »; the reason is shown as Claude Code gives it (qitem-human-answer-0078f5b87bd01a095a72).
4. One card per row: the last refusal shown, the earlier ones folded.
5. Seat ask + refusal on one row: the ask leads, with no mark.
