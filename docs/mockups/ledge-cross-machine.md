# Mockup: sessions across machines (spec #81, §8)

- **Page.** `docs/mockups/ledge-cross-machine.html`. It opens from disk and has a scenario bar plus FR/EN and light/dark
  switches. URL parameters: `?s=<scenario>&theme=dark|light&lang=fr|en`.
- **Source.** `docs/mockups/cross-machine/` (`main.tsx`, `cross-machine.css`, `build.mjs`, `shots.mjs`). It uses Ledge
  Desktop's real stylesheet, Settings cards, buttons and toast.
  - The thread rows and task rows reuse the real classes of `MessageCard`, `NoticeLine` and `TasksPane`.
  - Rebuild with `node docs/mockups/cross-machine/build.mjs`.
  - Recapture with `node docs/mockups/cross-machine/shots.mjs <playwright-core>`.
- **Captures.** `docs/mockups/cross-machine/shots/<scenario>-<theme>-<lang>.png`: the 17 scenarios in dark FR, light FR
  and dark EN.
- **Spec.** `docs/superpowers/specs/2026-12-02-cross-machine-sessions-design.md`, §5.4–5.7 and §8, with Guillaume's
  answers: Q2 (a), Q3 (a), Q5 (b), Q7 (a).
- **Unchanged:** the island. `ledge who` is CLI text and is not mocked.

## Approved

**Guillaume approved this mockup on 2026-12-02** (operator-agent@kernel, 19:36Z), with one correction already applied:
the example session on the PC is **Nova**, an ordinary session name. No session has a role or a special label: every
remote sender shows the same « <session> (<machine>) » form, and any session can give a task.

What he settled, so no developer has to ask:
- **Phone: (a), no change.** Scenario 4 is kept for the record, marked « non retenu ». It is not to be built.
- **« lu » does not cross machines.** A message to another machine stops at « ✓ Remis ».
- **A machine name equal to an entry's label** is refused at send time (spec §5.2), with no extra warning in the
  name field.
- **Everything else is approved as drawn.** That includes the log note « expirée sur VM avant que son résultat te
  parvienne », which keeps the spec's wording.

## Points settled with the mockup

1. **The remote sender is shown as « Nova (PC) » everywhere.** The name comes first, then the machine in parentheses,
   muted. This applies to Desktop and the TUI.
   - The address to type, `PC:Nova`, is the tooltip in Desktop.
   - In the TUI, the address shows in the bottom bar when the message is selected.
   - « (PC) » appears only when the sender's machine is not the machine of the session whose thread this is. A local
     sender keeps its bare name, as today.
   - « voir son fil » appears only when Desktop knows the sender's machine and session. Bob (NAS), in scenario 1, is
     from a machine the PC does not declare, so he has no link.
2. **Tasks given to another machine show in the Tasks view only.** Desktop has had no « À toi » since #40 PR 3. On the
   phone, a task that Nova gave to VM does not enter « À toi », which lists only what waits for the user.
3. **« Nom de cette machine »:**
   - allowed characters are `[A-Za-z0-9._-]`, 1 to 32 of them, so no accent, no « : » and no space; this is the same
     rule as dev-back's lot 1;
   - an empty field falls back to the host name, reduced to those characters;
   - the new name is announced to the other machines at their next link.
4. **The phone does not change (Guillaume's choice (a)).** Today the phone does not show messages between Ledge agents
   at all: `apps/mobile/src/model/thread.ts` leaves them to the terminal, and a `<ledge-task>` has no card. So the remote
   sender is seen in Desktop and the TUI only.
   - Scenario 4 shows the variant (b) that was not chosen: a bubble for a received `<ledge-message>` and a line for a
     `<ledge-task>`. It is marked « non retenu ».

## Scenarios

| # | Scenario (`?s=`) | Where | What it shows |
|---|---|---|---|
| 1 | `threadVm` | Desktop, the page of VM-test (a VM session) seen from the PC | « De Nova (PC) · voir son fil »; « TÂCHE · Tâche de Nova (PC) » + « Voir la tâche »; the reply « À Nova (PC) · ✓ Remis, pas encore lu »; « De Bob (NAS) » without a link. **Today's links stay on remote cards** (not drawn, kept as is): « suivre la conversation » on every card, Bob (NAS) included, and the head « Échange avec Nova (PC) · N messages » with « Suivre à côté » and « Replier »; the name carries its machine in grey there too, in the conversation's tab and on the folded line (« Nova (PC) → VM-test »). The conversation is keyed by the address (`PC:Nova`), so a local Nova and Nova on PC never merge |
| 2 | `threadPc` | Desktop, the page of Nova (on the PC) | « À VM-test (VM) · ✓ Remis »; the task changes coming back (« Tâche de VM-test (VM) » · « t-41 prise », « t-41 terminée : … »); a send waiting (« … En attente : VM n'est pas joignable »); the four warning notices (dropped after 7 days, dropped at an identity acceptance, dropped by a removal, task expired) |
| 3 | `tui` | `ledge tui`, the same two threads | « reçu de **Nova** (PC) », « envoyé à **Nova** (PC) ✓ remis », « … en attente : VM n'est pas joignable », the notice lines, and the bottom bar with « PC:Nova · adresse de l'expéditeur » at its head when the selected element is a remote message. **The bar keeps today's keys and labels** (« esc retour », « r écrire », « j k défiler »…): `r` writes to this session, never a reply to the sender; the selection is today's, the lowest element in view (corrected 2026-12-02 with the lead's go; the first approved capture showed « r répondre » and « ↑↓ naviguer » by mistake) |
| 4 | `phone` | Phone, variant (b), **not chosen: not to be built** | bubble « Message · **Nova** (PC) », line « TÂCHE · Nova (PC) · t-41 … » |
| 5 | `tasks` | Desktop, Tasks view on the PC | owner with its machine (« de Nova à VM-test (VM) »); an open copy while the link is down: « sans nouvelles de VM depuis 18:40 » (orange, its own line); past the 90 days: « résultat probablement perdu · sans nouvelles de NAS depuis le 1er sept. » (red); finished; dropped |
| 6 | `taskNoNews` | the detail of t-44 | meta « … · prise · état vu à 18:40 », and an orange well that explains |
| 7 | `taskLost` | the detail of t-43 | meta « état vu à 1er sept., 09:12 », and a red well: « résultat probablement perdu » |
| 8 | `taskExpired` | the detail of t-38 | state « abandonnée »; log « Ledge : expirée sur VM avant que son résultat te parvienne » (orange) |
| 9 | `tasksVm` | Desktop opened on the VM | the task lives with its owner: « de Nova (PC) à VM-test » |
| 10 | `name` | Settings › Machines | a new card « Cette machine » › « Nom de cette machine » above « Vos machines »; the local row carries that name |
| 11 | `nameEmpty` | the same | empty field, placeholder `GCH-LAPTOP`, hint « Vide : GCH-LAPTOP, le nom d'hôte de la machine. » |
| 12 | `nameBad` | the same | `PC-Hélène` refused: red field, error text, « Enregistrer » disabled; the name in force stays `PC` |
| 13 | `nameSaved` | the same | toast « Nom enregistré : Bureau. Les autres machines le verront à leur prochain lien. » |
| 14 | `identity` | the row of VM | « Identité changée » tag; an orange well with old and new identity (name, version, 6 characters of each daemonId), the number of waiting items, « Accepter et envoyer les 3 éléments » (primary), « Accepter et jeter les 3 éléments » |
| 15 | `identityOne` | the same, 1 item | « Accepter et envoyer l'élément » / « Accepter et jeter l'élément » |
| 16 | `identityNone` | the same, nothing waiting | one button: « Accepter la nouvelle identité » |
| 17 | `identityDone` | after « Accepter et envoyer » | the well is gone; toast « Nouvelle identité de VM acceptée : 3 éléments envoyés. » |

Choosing nothing in scenario 14 leaves everything blocked, as the spec says, so there is no « Plus tard » button. The
well stays until the user chooses.

**Completions of scenarios 14–17 (2026-12-02, with the lead's go; not drawn).** These are variants of the approved toast
and the card's existing errors.

- **The toast after the choice.** It always carries the ✓ mark. N comes from the daemon's answer (`sent` / `dropped`),
  not from the count the well showed.

  | Case | FR | EN |
  |---|---|---|
  | send, N > 1 | Nouvelle identité de VM acceptée : 3 éléments envoyés. | VM's new identity accepted: 3 items sent. |
  | send, 1 | Nouvelle identité de VM acceptée : 1 élément envoyé. | VM's new identity accepted: 1 item sent. |
  | drop, N > 1 | Nouvelle identité de VM acceptée : 3 éléments jetés. | VM's new identity accepted: 3 items dropped. |
  | drop, 1 | Nouvelle identité de VM acceptée : 1 élément jeté. | VM's new identity accepted: 1 item dropped. |
  | nothing waited | Nouvelle identité de VM acceptée. | VM's new identity accepted. |

- **A failed accept.** While the request runs, both buttons are disabled, as during a save. If it fails, a red
  `set-well bad` (✕) appears inside the identity well, under its buttons, with the card's existing text. The identity
  well stays as it was, with its buttons enabled again; the red well goes at the next click.

  | Case | FR | EN |
  |---|---|---|
  | local daemon not connected | Le daemon local n'est pas connecté : réessayez dans un instant. | The local daemon is not connected: try again in a moment. |
  | no answer | Le daemon local n'a pas répondu. Rien n'a changé. | The local daemon did not answer. Nothing changed. |

  The daemon's own refusals (`identity_none`, `machine_unknown`) have no text. The `peer.state` broadcast removes the
  well or the row.

## New strings (FR / EN)

| Key (proposed) | FR | EN |
|---|---|---|
| sender's tooltip | Adresse : PC:Nova | Address: PC:Nova |
| send waiting | En attente : VM n'est pas joignable | Waiting: VM cannot be reached |
| its tooltip | Gardé par Ledge, envoyé dès que VM répond. Jeté au bout de 7 jours. | Kept by Ledge, sent as soon as VM answers. Dropped after 7 days. |
| dropped, expired | Message à VM-test (VM) jeté : VM injoignable depuis 7 jours | Message to VM-test (VM) dropped: VM unreachable for 7 days |
| dropped, identity | Message à VM-test (VM) jeté : la nouvelle identité de VM a été acceptée sans l'envoyer | Message to VM-test (VM) dropped: VM's new identity was accepted without sending it |
| dropped, removed | Message à VM-test (VM) jeté : VM a été retirée de vos machines | Message to VM-test (VM) dropped: VM was removed from your machines |
| task expired (notice) | Tâche t-38 expirée sur VM avant que son résultat te parvienne | Task t-38 expired on VM before its result reached you |
| task row, no news | sans nouvelles de VM depuis 18:40 · le 28 nov. | no news from VM since 18:40 · Nov 28 |
| task row, lost | résultat probablement perdu | result probably lost |
| detail meta | état vu à 18:40 | state seen at 18:40 |
| detail well, no news | Sans nouvelles de VM depuis 18:40. La tâche avance peut-être là-bas : son état se met à jour quand VM répond. | No news from VM since 18:40. The task may be moving there: its state updates when VM answers. |
| detail well, lost | Sans nouvelles de NAS depuis le 1er sept. NAS ne garde une tâche close que 90 jours : son résultat est probablement perdu. Le prochain lien le dira. | No news from NAS since Sept 1. NAS keeps a closed task for 90 days only: its result is probably lost. The next link will tell. |
| log note | expirée sur VM avant que son résultat te parvienne | expired on VM before its result reached you |
| card | Cette machine / Le nom que les autres machines donnent à celle-ci. | This machine / The name other machines give this one. |
| field | Nom de cette machine | Name of this machine |
| hint | Les sessions des autres machines lui écrivent à PC:Nova. Lettres sans accent, chiffres, point, tiret ou souligné ; 32 au plus. | Sessions on other machines write to it as PC:Nova. Letters without accents, digits, dot, dash or underscore; 32 at most. |
| hint, empty | Vide : GCH-LAPTOP, le nom d'hôte de la machine. | Empty: GCH-LAPTOP, the machine's host name. |
| refusal | « é » n'est pas permis : lettres sans accent, chiffres, point, tiret ou souligné, sans espace ni « : ». | "é" is not allowed: letters without accents, digits, dot, dash or underscore, no space or ":". |
| button | Enregistrer | Save |
| toast | Nom enregistré : Bureau. Les autres machines le verront à leur prochain lien. | Name saved: Bureau. Other machines will see it at their next link. |
| tag | Identité changée | Identity changed |
| well title | VM a changé d'identité. Ledge ne lui envoie plus rien tant que vous n'avez pas choisi. | VM changed identity. Ledge sends it nothing until you choose. |
| well rows | Avant / Maintenant : VM · Ledge 0.72.0 · a3f9c1 | Before / Now |
| waiting count | 3 éléments attendent d'être envoyés à VM. · 1 élément attend… · Rien n'attend d'être envoyé à VM. | 3 items are waiting to be sent to VM. · 1 item is waiting… · Nothing is waiting to be sent to VM. |
| why | Cela arrive après une réinstallation de Ledge, un ~/.ledge effacé, ou un alias SSH qui pointe vers une autre machine. Si vous ne reconnaissez pas ce changement, ne choisissez rien. | This happens after Ledge is reinstalled, ~/.ledge is wiped, or the SSH alias points to another machine. If you do not recognise this change, choose nothing. |
| buttons | Accepter et envoyer les N éléments / l'élément · Accepter et jeter les N éléments / l'élément · Accepter la nouvelle identité | Accept and send the N items / the item · Accept and drop the N items / the item · Accept the new identity |
| toast | Nouvelle identité de VM acceptée : 3 éléments envoyés. · Nouvelle identité de VM acceptée. | VM's new identity accepted: 3 items sent. · VM's new identity accepted. |

The refusals the agent gets back are CLI text from the spec. Examples: « VM a changé d'identité : à accepter dans
Réglages › Machines », « Ledge sur VM est trop ancien (0.70.1) » and « trop de messages en attente pour PC (1000) : … ».
They show in the thread as the command's output, as today, and are not drawn.

## Design choices (approved as drawn)

- **« Cette machine » is its own card, above « Vos machines ».** The local row of « Vos machines » carries the name in
  force, so the two always agree.
- **A send that waits** shows on the sent card with « … » and the orange text « En attente : VM n'est pas joignable ».
  Once delivered, it becomes « ✓ Remis » as today, and stays there: « lu » does not cross machines.
- **The PC's copy of an open task given to another machine:**
  - while the link is up, the row shows only its state;
  - while the link is down, it adds a line « sans nouvelles de VM depuis … », with the time today and the date before
    today;
  - past the 90 days, the line starts with « résultat probablement perdu ».
  - « état vu à HH:MM » goes in the detail's meta. It is not repeated on the row.
- **The four « jeté » notices and the expired task** use the warning tone of today's notices.

## Questions asked, and Guillaume's answers (2026-12-02)

1. **Phone:** (a) or (b)? → **(a), no change.**
2. **« Lu » across machines?** → **No.** The status stops at « ✓ Remis ».
3. **The log note « … te parvienne »**, the spec's wording, shown as written in Desktop's log → **approved as drawn.**
4. **A name equal to an entry's label:** should the name field warn? → **No.** The conflict is refused at send time
   (§5.2).
