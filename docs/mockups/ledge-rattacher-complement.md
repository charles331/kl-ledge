# Rattacher à Ledge : complément (questions de dev-front, 2026-12-01)

Ce document complète la maquette `ledge-rattacher.html`, que Guillaume a validée le 2026-12-01 à 07:50 (commit `5ec62a76`, nom
anglais « Bring into Ledge » au commit `eec49ef1`). Il ne change rien de ce qui est dessiné. Il répond aux dix questions de
dev-front (ligne `qitem-20261201075407-28a83a7f727248b8`) en donnant les états et les textes qui manquaient. Une seule réponse
corrige la fiche de la maquette : la question 1, qui suit le choix de Guillaume.

Registres : Desktop et TUI vouvoient, le téléphone tutoie.

## 1. Session lancée hors de Ledge et déjà terminée

**Bouton présent.** Guillaume a choisi qu'un agent arrêté dont la conversation est connue soit repris, et `adoptPlan` renvoie
`resume` pour une session terminée. La ligne « Hors portée : … sessions terminées (pas de bouton) » de la fiche est donc fausse
pour une session `hook_only` terminée. Elle reste vraie pour une session hors ligne.

Le texte sous le bouton change, puisqu'il n'y a ni pause à attendre ni terminal à rendre au shell. La note se dessine comme en
carte 1 B : cadenas, titre, phrase, puis bouton.

| Où | FR | EN |
|---|---|---|
| Desktop, titre (inchangé) | Lancée hors de Ledge, lecture seule. | Started outside Ledge, read only. |
| Desktop, phrase (`adopt.hintEnded`) | Elle est arrêtée : rattachez-la pour la reprendre dans Ledge, sur la même conversation, dans un nouvel onglet. | It has stopped: bring it into Ledge to resume the same conversation in a new tab. |
| Téléphone (`adopt.bodyEnded`) | Elle est arrêtée : rattache-la pour la reprendre dans Ledge, sur la même conversation. | It has stopped: bring it into Ledge to resume the same conversation. |
| TUI, confirmation | Rattacher {n} ? Reprise dans Ledge sur la même conversation. | Bring {n} into Ledge? Resumed there on the same conversation. |

Après le clic, l'état passe directement à `resuming`. Les étapes affichent « Pause » et « Arrêt » comme faites (pastilles
vertes) et « Reprise dans Ledge » en cours. On ne masque pas d'étape : la ligne garde la même forme dans tous les cas.

## 2. `no_conversation` (refus immédiat)

C'est une note comme `not_located`, à la même place, avec le cadenas, sans bouton et sans couleur d'alerte, car rien n'a été
tenté. Elle arrive après le clic et remplace la note de lecture seule jusqu'à ce que la session change d'état (voir 5).

| | FR | EN |
|---|---|---|
| Titre (`adopt.refused.no_conversation`) | Ledge ne trouve pas la conversation de {n}. | Ledge cannot find {n}’s conversation. |
| Phrase, Desktop | Sans elle, impossible de la reprendre ailleurs : répondez dans son terminal. | Without it, it cannot be resumed elsewhere: answer in its terminal. |
| Phrase, téléphone | Sans elle, impossible de la reprendre ailleurs : réponds dans son terminal, sur le PC. | Without it, it cannot be resumed elsewhere: answer in its terminal, on the PC. |
| TUI (ligne ↪, rouge) | rattachement refusé : conversation introuvable | bringing in refused: conversation not found |

## 3. Menu : la raison grisée d'« Arrêter »

**Une ligne visible, comme dessiné.** Elle reprend le style de la ligne existante `session-menu-note` du même menu (celle des
sous-agents), sous l'entrée grisée. Seule la raison « Lancée hors de Ledge : rattachez-la d'abord. » prend cette ligne ; les
autres raisons grisées (hors ligne, siège de rig) restent dans l'infobulle, comme aujourd'hui. Mets aussi le même texte en `title`
pour le lecteur d'écran.

## 4. L'adresse tmux d'un volet rattaché

Pied de l'agent et onglet terminal de l'IDE : **« tmux · {serveur} · {volet} »**, où {serveur} est le nom du fichier de la socket
(`default` pour `/tmp/tmux-1000/default`) et {volet} l'identifiant du volet. Exemple : « tmux · default · %12 ». On ne montre jamais
le chemin complet de la socket. Une session lancée par Ledge garde son affichage d'aujourd'hui (« tmux · {tmuxSession} »).

## 5. Durée de vie des notes d'échec

**D'accord avec ta proposition.** La note reste jusqu'à la prochaine tentative, un changement d'état de la session ou un
redémarrage de l'app. Pas de croix : la note remplace la note de lecture seule, qui de toute façon occupe cette place, et la
fermer ne laisserait rien de mieux à montrer. `resume_failed` fait exception : la session est terminée, donc la note suit l'état
de la session et reste tant qu'elle n'est pas reprise.

## 6. « Réessayer »

**Confirmé** : c'est la même action, renvoyée telle quelle, pour `stop_failed` comme pour `pane_not_found`. Si le volet est
revenu, ça marche ; sinon on retombe sur la même note.

## 7. Plusieurs fronts

**Les notifications (« rattachée », « annulé ») ne s'affichent que sur le front qui a lancé l'action.** Les autres fronts
montrent l'état dans la note, qui suit `session.adopting.step`. À la fin, ils voient la session redevenir normale (champ, repère
dans le fil), sans notification. Les échecs, eux, s'affichent partout dans la note, puisque la note dit l'état de la session.

## 8. Téléphone : textes au tutoiement

Les textes déjà dessinés (lecture seule, attente, `resume_failed`) restent tels quels. Pour les autres :

| État | FR (tu) | EN |
|---|---|---|
| stopping | Arrêt de {n} dans son terminal… · Sa conversation est enregistrée ; il est trop tard pour annuler. | Stopping {n} in its terminal… · Its conversation is saved; too late to cancel. |
| resuming | Reprise de {n} dans Ledge… · Même conversation, dans le tmux de Ledge. | Resuming {n} in Ledge… · Same conversation, in Ledge’s tmux. |
| attaching (tmux) | bouton « Rattachement… » | button “Bringing into Ledge…” |
| cancelled (toast) | Rattachement de {n} annulé : rien n’a changé. | Bringing {n} into Ledge cancelled: nothing changed. |
| done (toast) | {n} est rattachée à Ledge. | {n} is in Ledge now. |
| process_gone | {n} s’est arrêtée et sa conversation ne peut pas être reprise. · Son fil reste lisible ici. | {n} stopped and its conversation cannot be resumed. · Its thread stays readable here. |
| stop_failed | {n} ne s’est pas arrêtée. · Elle tourne toujours dans son terminal ; rien n’a changé. [Réessayer] | {n} did not stop. · It still runs in its terminal; nothing changed. [Try again] |
| pane_not_found | Le volet tmux de {n} est introuvable. · Il a été fermé, ou son serveur tmux ne répond plus ; {n} reste en lecture seule. [Réessayer] | {n}’s tmux pane cannot be found. · It was closed, or its tmux server does not answer; {n} stays read only. [Try again] |
| not_located | Ledge ne sait pas où tourne {n}. · Elle a été lancée avant la mise à jour de Ledge, ou par l’app Codex : réponds dans son terminal, sur le PC. | Ledge does not know where {n} runs. · It was started before Ledge’s update, or by the Codex app: answer in its terminal, on the PC. |
| no_conversation | voir 2 | see 2 |
| busy (toast) | Un rattachement de {n} est déjà en cours. | {n} is already being brought into Ledge. |
| pendingDropped | {n} attend une réponse dans son terminal : rattachée, elle est arrêtée tout de suite. La demande en attente sera abandonnée : dis-lui de continuer après la reprise. | (same as Desktop) |

Les phrases de Desktop sans « vous » (stopping, resuming, process_gone, stop_failed, pane_not_found) sont reprises telles quelles,
sauf « ici, en lecture seule » de process_gone, qui devient « ici » sur le téléphone : la carte du fil le dit déjà.

## 9. TUI : les autres états

Tout s'affiche sur la ligne ↪ de la carte, comme dessiné : jaune pendant le rattachement, rouge pour un échec. Les toasts passent par
le toast habituel de la TUI.

| État | Ligne ↪ ou toast, FR | EN | Touche |
|---|---|---|---|
| process_gone | rattachement échoué : arrêtée, conversation non reprenable | bringing in failed: stopped, conversation not resumable | aucune |
| stop_failed | rattachement échoué : elle ne s’est pas arrêtée, rien n’a changé | bringing in failed: it did not stop, nothing changed | `a · Réessayer` / `a · Try again` |
| pane_not_found | rattachement échoué : volet tmux introuvable | bringing in failed: tmux pane not found | `a · Réessayer` / `a · Try again` |
| not_located | rattachement impossible : Ledge ne sait pas où elle tourne | cannot bring in: Ledge does not know where it runs | aucune (et pas de bouton « a · Rattacher » sur la carte) |
| no_conversation | rattachement refusé : conversation introuvable | bringing in refused: conversation not found | aucune |
| busy (toast) | Un rattachement de {n} est déjà en cours. | {n} is already being brought into Ledge. | |
| cancelled (toast) | Rattachement de {n} annulé : rien n’a changé. | Bringing {n} into Ledge cancelled: nothing changed. | |

**Après `process_gone`, aucune touche** : il n'y a rien à reprendre. La carte garde « lecture seule » et la ligne rouge.
`a · Reprendre dans Ledge` ne s'affiche qu'après `resume_failed`, comme dessiné.

## 10. Le commit anglais

`eec49ef1` sur `design/rattacher` (« Bring into Ledge »).

## 11. Téléphone : envoi non parti, envoi non confirmé

Question de dev-front (ligne `qitem-20261201091940-cfb35778e84768fb`, constat review-qa). Ces deux cas n'existent que sur le
téléphone. Sur Desktop et dans la TUI, rien de nouveau : une reconnexion remet la note ou la carte dans l'état que montre le
daemon.

Une ligne en orange (le ton d'avertissement du téléphone, pas le rouge des échecs) s'ajoute dans la carte, sous la phrase. Le
bouton reste « Rattacher à Ledge » et reste actif. Renvoyer ne fait pas de mal : si le PC avait déjà reçu le premier envoi, le
second reçoit `busy` et son toast. La ligne disparaît dès que l'état de la session change (rattachement en cours visible ou
nouvel état) ou au clic suivant.

| Cas | FR | EN |
|---|---|---|
| (a) Pas parti : le lien est tombé avant l'envoi | Pas envoyé : le PC ne répond pas. | Not sent: the PC is not responding. |
| (b) Envoyé sans réponse avant le délai | Réception non confirmée : si le PC l’a reçu, la carte le montrera d’elle-même. | Receipt not confirmed: if the PC got it, this card will show it by itself. |

(a) reprend tel quel le texte qui existe déjà (`copy.rigs.ts`, `unsent`), plutôt qu'une variante avec « injoignable ». (b) ne
renvoie pas vers le PC : la carte suit `session.adopting.step`, donc si le PC a pris la demande, elle passe d'elle-même à « En
attente… » dès que le lien revient.
