# Ledge Desktop · Missions: several requests on one mission, permissions written by hand (complement to #217)

Status: **approved** by the owner, 2026-12-28 08:17Z (« Oui, validée »: qitem-human-answer-55073ad245e1341130d7, in answer to
qitem-20261228073801-e1926947747d8a16). His answers: no button stands out on a request written by hand; « lu à 07:42:15 » with the
seconds; yes to the clip with the story below. His approval covers question 3 too: pilot-lead's row said « La demande choisie reste choisie tant que Ledge tourne, même panneau fermé ».
The rule of §1 was tightened after his approval, with no change on screen (dev-front, 08:24Z): a cut, masked or truncated permission
keeps today's state. Asked by pilot-lead (qitem-20261228071537-d7dce51919dca7dc).
It starts from the approved board
`ledge-missions-answer.html` (#217, 75d0bc9f5) and changes only what is below. The endless « Chargement… » is fixed apart, with no new
screen: it is not drawn here.

Page: `ledge-openrig-board-asks.html`, the real Desktop of this branch on a simulated daemon. The top bar switches the theme, the
language, and « OpenRig répond / OpenRig rame ».
- Build: `node docs/mockups/board-asks/build.mjs`.
- Captures: `node docs/mockups/board-asks/shots.mjs <playwright-core path>`.
- What changes, by file: `board-asks/asks.tsx` and `asks.css`, swapped into `Card.tsx`, `Need.tsx` and `Board.tsx` by `build.mjs`.
- Texts: `board-asks/words.ts`.

The scenario is the case of 28 Dec, with made-up names: the mission `hold-sources-distantes` has seven requests from its lead
`pilot-lead@hold-app`. Six are written by hand with « Oui, autorisé / Non ». One (the 4th) is an OpenRig permission with its exact
command. Beside it, « Migration des index » holds a permission with no choice at all.

## 1. A permission written by hand: its own buttons

Some seats write a request themselves with OpenRig's question id `permission`, in prose, with their own choices, and without OpenRig's
« **The exact action:** » block. Today Desktop takes it for a permission whose command is unknown: no button. The phone shows the choices.

The rule, in `AskNeed`: a permission (`isPermissionAsk`) is « written by hand » when all of these hold:
- it has no runner header (`runnerRequest` is null);
- its body has **no** « **The exact action:** » block at all (`exactAction` is null);
- the body arrived whole (`bodyTruncated` is false);
- it has **at least one option**.

An OpenRig permission whose action was cut (« cut at N characters »), masked (`[REDACTED]`) or truncated is not one. It stays as today:
« La commande exacte n’est pas connue ici », no button. What cannot be read is not to be allowed (dev-front, 2026-12-28 08:24Z).

A request written by hand shows:
- the head « Autorisation requise · pilot-lead ↗ » and the question, as today;
- under it, one line: « pilot-lead décrit l’action en ses propres mots : il n’y a pas de commande exacte. Lis le détail avant de répondre. »;
- its choices, with **the labels the agent wrote** (« Oui, autorisé », « Non »). **None stands out**: what is allowed isn't an exact command;
- no « Répondre autrement… »: it stays a yes or a no;
- « Détails » unfolded at once, since the body is the action itself.

How you tell the two apart at a glance:

| Request | What it shows |
|---|---|
| OpenRig permission with its command | the command in its box, and « **Autoriser une fois** » (stands out) / « Refuser » |
| written by hand | no box, the line « décrit l’action en ses propres mots », and the agent's own labels, none standing out |
| no option at all (« vague ») | **unchanged**: « La commande exacte n’est pas connue ici. Ouvre la session pour la lire et répondre. », no button |

An option that would allow for good (`always`, « toujours »…) stays left out, as for any permission (`isAlways`).

Captures:
- `ledge-openrig-board-asks-ecrite-{dark,light}.png`, `…-ecrite-dark-en.png`;
- the command case: `…-commande-dark.png` (request 4 of 7);
- the vague one: `…-vague-dark.png`.

## 2. Several requests on one card: « 1 sur 7 »

The card shows one request, the oldest, as today. Beside « AUTORISATION » it now says which of how many: a pill « 1 sur 7 » in the
label's own mono and coral. The tooltip says « 7 demandes t’attendent sur cette mission. La carte et le panneau montrent la même. ».
With a single request, nothing is added.

In the panel, above the request:
- « **Demande 1 sur 7** · la plus ancienne »;
- on the right, « ‹ » and « › » (« Demande précédente », « Demande suivante »). Each is greyed at its end.

The counter counts the mission's requests still open (`card.asks`, oldest first).

Captures: `…-tableau-{dark,light}.png`, `…-tableau-dark-en.png`, and the panel in `…-ecrite-*`.

## 3. The card and the panel show the same request

There is one shown request per mission, for the card and its panel alike:
- the oldest open one;
- or the one the person went to with ‹ ›;
- once answered, the oldest left.

The card's line is that request's words, and its « n sur N » follows. The choice holds while Ledge runs, panel closed or not.

After an answer, the panel goes to the next request by itself, with a green line « Réponse envoyée à pilot-lead. Voici la suivante. »
above it. The counter reads « 1 sur 6 », and the card says the same.

Capture: `…-suivante-{dark,light}.png`, the board and the panel after « Oui, autorisé » on the first request.

## 4. The request's own number

At the end of « Détails », two named lines replace the bare `evidenceRef`:
- « Numéro de la demande » `qitem-…` (the ask's `id`), with « Copier »;
- « Elle cite » `…` (its `evidenceRef`), only when it has one.

What 28 Dec showed was the cited review, taken for the request.

Capture: `…-citee-dark.png` (request 2 of 7, which cites its review).

## 5. When the board was last read

The line next to the gateway no longer gives the gateway's last event (« dernier événement il y a 2 h »). It gives the board's last read:

| State | Line |
|---|---|
| reads come through | « en direct · lu à 07:42:15 », to the second, so that it visibly moves every 15 s |
| the last reads were partial | « lecture partielle · dernière lecture complète à 07:12 », in the warning colour |
| partial, and no full read yet (the daemon just started while OpenRig is slow) | « lecture partielle · pas encore de lecture complète », warning colour, same tooltip; no « peut-être réglée » mark, since no full read kept anything |
| hors ligne (unchanged meaning) | « hors ligne · dernière lecture à 07:12 » |

The tooltip says « Ledge relit le tableau toutes les 15 secondes et à chaque changement dans OpenRig. ». When reads are partial it says
« OpenRig répond lentement : les dernières lectures n’ont pas tout rapporté. Ce qui n’a pas été relu reste affiché. ».

The gateway's last event stays in the Overview's « Passerelle » panel (« Dernier événement »), where it already is.

Captures: `…-bandeau-dark.png`, `…-bandeau-partielle-dark.png`.

## 6. A request that may already be settled

Ledge marks an open request that the last full read saw and the partial reads since did not bring back. It marks it on the card and in
the panel:
- **card**: a dashed grey pill « peut-être réglée » after « n sur N », when the request it shows is one. The tooltip says « Pas revue
  depuis 07:12 : elle a peut-être été réglée ou close entre-temps. »;
- **panel**: under the question, « Peut-être déjà réglée : OpenRig n’a pas pu tout relire depuis 07:12. Tu peux répondre ; si elle
  l’était, Ledge te le dira. »;
- **the counter**: « Demande 1 sur 7 · la plus ancienne · dont 2 peut-être réglées ».

The buttons stay. If the request was settled, the answer comes back `already`, and the existing « Déjà réglée ailleurs » says it. The
mark goes at the first full read.

Captures: `…-partielle-{dark,light}.png`, `…-partielle-dark-en.png`.

## For dev-back and dev-front

- **5 and 6 need the daemon.**
  - The board read's time, and that of its last full read: today there is only `gate.lastEventAt`.
  - Per ask, a mark « kept from the last full read, not seen since ».
  - Both are new optional fields, in `@ledge/protocol` first. Their names are dev-back's.
  - An older daemon shows today's line, with no mark.
- **1 is in the front alone:** `isPermissionAsk`, `AskNeed` and `permissionOptions`.
- **2 and 3** are in the front. They need the board's shown request shared between `Card` and `Need`, held by mission (by card id).
  `Need` already keeps the one it shows (`current`).
- **What is unchanged:**
  - the « vague » permission;
  - the OpenRig permission with its command;
  - the questions and team choices;
  - the auto-mode refusal (#196);
  - the order of the columns.

## Texts, French and English

Every new text is in `board-asks/words.ts`, French and English. The English is mine: to reread.

## « What's up ? » clip

**Yes**, I recommend one: 1 and 2 change what the person does on the board. Here is the story (French captions, one sentence each,
about 15 s):

1. The board: the card « hold-sources-distantes », « AUTORISATION · 1 sur 7 ». Caption: « Plusieurs demandes sur une mission : la carte
   dit combien. »
2. Click: the panel, « Demande 1 sur 7 · la plus ancienne », the agent's own buttons. Caption: « Une autorisation écrite par l’agent se
   règle ici, avec ses propres réponses. »
3. Click « Oui, autorisé »: « Réponse envoyée à pilot-lead. Voici la suivante. », the card reads « 1 sur 6 ». Caption: « Répondu : la
   suivante arrive, la carte suit. »
4. « › » twice, then the number in « Détails ». Caption: « Passe de l’une à l’autre, et retrouve le numéro de chacune. »

Point 6 is not in it: it only shows when OpenRig is slow.

Its entry in `whats-up.json` (id `missions-asks`, asked by dev-front 2026-12-28 08:42Z):
- title: « Plusieurs demandes sur une mission » / « Several requests on one mission »;
- text: « Une carte de mission dit combien de demandes t’attendent : réponds-y l’une après l’autre depuis son panneau. Une autorisation
  écrite par l’agent s’y règle avec ses propres réponses. » / « A mission’s card says how many requests wait for you: answer them one
  after the other from its panel. A permission the agent wrote itself is settled there with its own answers. »

## Questions put to the owner (settled above)

1. Request written by hand: none of its buttons stands out, and there is no « Répondre autrement… ». Is that right, or should « Oui »
   stand out as on the phone?
2. « lu à 07:42:15 » with the seconds (it visibly moves), or « lu il y a 12 s »?
3. The shown request holds while Ledge runs: should it go back to the oldest when the panel closes?
4. Clip: yes, with the story above?
