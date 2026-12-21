# Carte de décision dans le fil, et mode de l'agent dans le pied du champ — maquette (issue #64)

**État : validée par Guillaume le 2026-12-21** (« ok », transmis par l'opérateur) : (a) aux cinq questions du §7, soit la
provenance toujours affichée, la carte grise, le mode en deux temps, la confirmation avant Auto depuis la liste, le
téléphone et la TUI plus tard. Ligne de queue `qitem-20261221125156-a9bbdc11e588130f`, branche
`design/decision-card-mode` (depuis origin/main d31bdf79, qui contient le mode auto de #159).

Page : `ledge-decision-mode.html`, le vrai Desktop de main sur un daemon simulé dans la page, avec quatre sessions :

| Session | Agent | Ce qu'elle montre |
|---|---|---|
| Rex | Claude, mode Manuel | Toutes les sortes de carte : toujours autorisé depuis le téléphone, toujours autorisé pour les modifications, refusé avec une note, répondu dans le terminal, une longue commande repliée |
| Mila | Claude, mode Plan | Les lignes de changement de mode (depuis ce PC, dans le terminal), un plan à revoir avec la note, puis approuvé depuis le téléphone ; la liste des modes ouverte |
| Ivo | Claude, mode Auto | « Autoriser et passer en mode auto » (#159) dans la carte, la ligne « Mode passé à Auto » qui suit, puis le refus du mode auto tel qu'aujourd'hui |
| Nova | Codex | Le mode lu mais pas modifiable depuis Ledge |

Les boutons en haut changent de session, de thème et de langue. Le nom de session, les commandes, les notes et le nom
« iPhone de Sam » sont inventés. L'ancienne maquette citée par l'issue (`ledge-approvals-thread.html`) n'existe nulle
part sur la machine : celle-ci part du texte de l'issue.

Captures (sombre et clair, quelques-unes en anglais) : `ledge-decision-mode-*.png`.

## 1. La carte de décision (lot 1)

Elle remplace la petite pastille d'aujourd'hui (`cw-decision-chip`). Elle se place du côté de la personne, à droite, avec
le coin des bulles et l'heure dessous (`cartes-*`, `rex-*`).

- **En-tête** : la décision et son signe, ce qui était demandé, d'où vient la réponse.
  - « Autorisé » ✓, « Toujours autorisé » ✓✓, « Refusé » ✕, « Refusé par la fermeture », « Répondu dans le terminal » `>_`,
    « Autorisé · mode auto » (la jauge de #159).
  - « une commande » (Bash), « une modification » (Write, Edit…), « une action » (le reste).
  - « depuis ce PC » ou « depuis iPhone de Sam » : le nom que l'appareil portait au moment de la réponse (`by` de l'élément).
    Sans `by` (une ancienne décision), rien n'est écrit.
- **Milieu** : la commande ou le fichier en chasse fixe, sur deux lignes au plus. Au-delà, « Tout voir » déplie, « Replier »
  referme (`deplie-*`).
- **Note d'un refus** : sous la commande, titrée « Votre note, lue par Rex ».
- **Pied** : la portée en mots, puis « Voir le résultat → » qui mène à l'action exécutée (absent d'un refus).

  | Décision | Portée |
  |---|---|
  | Autorisé | « Une fois » |
  | Toujours, une commande (Claude) | « Dans ce projet : aussi pour ses prochaines sessions » |
  | Toujours, une modification (Claude) | « Pour cette session : Rex ne redemandera pas pour les modifications » |
  | Toujours, un autre agent | « Pour cette session : Nova ne redemandera pas » |
  | Mode auto (#159) | « Toute la session de Ivo est passée en mode auto », avec la jauge |
  | Refus, terminal | pas de portée |

- **Plan** : la même carte, « Plan approuvé » (ou « Plan approuvé · mode automatique », texte existant) ou « Plan à
  revoir », avec le titre du plan entre guillemets et « Lire le plan ».
- **Couleurs** : vert pour autorisé et approuvé, rouge pour refusé, aucune pour « Répondu dans le terminal » (carte grise).
- **Inchangé** : la demande en attente (carte d'aujourd'hui) et la ligne jaune « Le mode auto a refusé » de #159.

## 2. Le mode dans le pied du champ de réponse (lot 2)

Après le modèle et la jauge de contexte : un petit signe et le nom du mode, sans couleur (`pied-*`).

| Mode | Signe | Ligne de la liste |
|---|---|---|
| Manuel | bulle avec un point d'interrogation | Demande avant chaque écriture et chaque commande. |
| Modifications auto | crayon | Écrit les fichiers sans demander, demande avant les commandes. |
| Plan | liste | Lit et propose un plan. N'écrit rien avant votre accord. |
| Auto | jauge (celle de #159) | Décide seul, ne demande presque plus rien. |

(L'issue écrit « avant ton accord » : la maquette vouvoie, comme le reste de Desktop.)

- Le mode suit ce que dit le daemon, y compris un changement fait dans le terminal (Shift+Tab).
- **Un agent dont Ledge sait lire le mode mais pas le changer** (Codex) : le nom s'affiche, sans flèche ; la liste ne
  s'ouvre pas, et le survol dit « Le mode de Codex se change dans son terminal. » (`nova-*`).
- **Un agent dont Ledge ne sait pas lire le mode** (Cursor, agy) : rien. Aucun mode inventé.

### 2 bis. Ce que le daemon envoie, et deux modes de plus (complément du 2026-12-21, question de dev-front)

Le daemon donne le mode dans les mots des hooks (`permissionMode`). Correspondance :

| Agent | Valeur | Affiché |
|---|---|---|
| Claude Code | `default` | Manuel |
| Claude Code | `acceptEdits` | Modifications auto |
| Claude Code | `plan` | Plan |
| Claude Code | `auto` | Auto |
| Claude Code, Codex | `bypassPermissions` | **Sans contrôle** |
| Claude Code | `dontAsk` | **Sans demande** |
| Codex | `default` | Manuel (lecture seule, comme Nova) |
| toute autre valeur, ou rien | | rien |

- **Lot 2, avant le lot 3** : le mode de Claude s'affiche aussi en lecture seule (signe et nom, sans flèche), avec au survol
  « Le mode de Claude Code se change dans son terminal. » / « Claude Code's mode is changed in its terminal. ». Le lot 3
  en fait le bouton avec la flèche et « Mode de {nom} : cliquez pour le changer ».
- **Sans contrôle** (`bypassPermissions`, lancé avec `--dangerously-skip-permissions` ou l'équivalent de Codex) : bouclier
  barré, « Sans contrôle » / « No checks ». Au survol : « Exécute tout sans rien demander : rien n'est vérifié. » suivi de
  la phrase de lecture seule. EN : « Runs everything without asking: nothing is checked. »
- **Sans demande** (`dontAsk`) : bulle barrée, « Sans demande » / « Don't ask ». Au survol : « Refuse tout ce qui n'est pas
  déjà autorisé, sans demander. » EN : « Denies anything not already allowed, without asking. »
- Ces deux modes sont toujours en lecture seule et n'entrent pas dans la liste du lot 3 : Ledge ne les propose pas.
- Captures : `sans-controle-*`, `sans-demande-*` (sombre et clair). Le survol est une bulle d'aide du système, non capturée.
- **Validé par Guillaume le 2026-12-21** (« 1a 2 ok ainsi », transmis par l'opérateur) : ces deux modes s'affichent comme
  dessinés, en lecture seule.

## 3. Changer de mode (lot 3)

- Un clic sur le mode ouvre la liste au-dessus : signe, nom, ligne, ✓ sur le mode actuel (`liste-*`).
- Manuel, Modifications auto, Plan : le changement est immédiat.
- Auto : une confirmation d'abord (`confirmer-*`) : « Passer Rex en mode auto ? », le texte de la ligne de #159, puis
  « Annuler » et « Passer en mode auto ».
- **Chaque changement** laisse une ligne centrée dans le fil, comme « Rattaché à Ledge » aujourd'hui :
  « Mode passé à Plan · depuis ce PC · 10:42 », « … · dans le terminal · … », « … · depuis iPhone de Sam · … » (`mila-*`).
- **Pendant le changement** (quelques secondes : le terminal reçoit un ou plusieurs Shift+Tab) : la liste, ou la
  confirmation, se ferme tout de suite ; le pied garde le mode actuel, signe, nom et flèche estompés, sans roue, et ne
  s'ouvre pas avant la réponse (`aria-busy`). Le champ de réponse reste utilisable. Puis le nouveau mode et sa ligne dans
  le fil, ou la phrase d'échec. Aucun texte nouveau (complément du 2026-12-21, question de dev-front).
- **Un changement qui échoue** (le terminal ne suit pas) : un message sous le champ, « Le mode de Rex n'a pas changé : son
  terminal affiche toujours Manuel. », et le pied garde l'ancien mode. Ce cas n'a pas de capture.
- **Un changement arrêté en route** (complément du 2026-12-21, question de dev-back ; textes validés par Guillaume le
  2026-12-21, « 2 ok ainsi »).
  Ledge appuie sur Shift+Tab une fois par mode traversé et s'arrête si l'agent pose une question (un appui y répondrait)
  ou si le terminal ne suit plus. Le pied montre ce qu'affiche le terminal, et le fil garde la ligne du mode réellement
  atteint (« Mode passé à Modifications auto · depuis ce PC »). Ledge ne revient pas en arrière. La phrase sous le champ
  dépend du cas :

  | Cas | FR | EN |
  |---|---|---|
  | Mode changé, puis l'agent demande quelque chose (`busy`) | Le mode de Rex s'est arrêté sur Modifications auto : Rex vous demande quelque chose. | Rex's mode stopped on Auto edits: Rex is asking you something. |
  | Mode changé, puis le terminal ne suit plus (`not_changed`) | Le mode de Rex s'est arrêté sur Modifications auto. | Rex's mode stopped on Auto edits. |
  | Rien changé, une question était déjà ouverte (`busy`) | Le mode de Rex n'a pas changé : Rex vous demande quelque chose. | Rex's mode did not change: Rex is asking you something. |
  | Rien changé, le terminal ne suit pas (`not_changed`) | la phrase ci-dessus (« … son terminal affiche toujours … ») | |

  « Changé » se lit en comparant le mode affiché avec celui du départ.
- **Un plan approuvé** : Claude quitte le mode Plan de lui-même (Manuel ou Modifications auto selon le choix). La ligne du
  fil porte la provenance de la décision : « Mode passé à Manuel · depuis iPhone de Sam » quand le plan a été approuvé
  depuis le téléphone, « · dans le terminal » s'il l'a été là. La scène de Mila est corrigée en ce sens.

## 4. Avec le mode auto de #159

#159 a ajouté « Autoriser et passer en mode auto » dans la demande. Ici, ce choix laisse trois traces (`ivo-*`) :
1. la carte « Autorisé · mode auto », avec la portée « Toute la session de Ivo est passée en mode auto » ;
2. la ligne « Mode passé à Auto · depuis ce PC » juste après ;
3. « Auto » dans le pied du champ.

Le bouton de #159 reste un seul geste, sans confirmation, comme validé. Seul le passage à Auto depuis la liste demande une
confirmation (question 4).

## 5. Textes

| FR | EN |
|---|---|
| Autorisé · Toujours autorisé · Refusé · Refusé par la fermeture · Répondu dans le terminal · Autorisé · mode auto | Allowed · Always allowed · Denied · Denied by closing · Answered in the terminal · Allowed · auto mode |
| une commande · une modification · une action | a command · an edit · an action |
| depuis ce PC · depuis {appareil} · dans le terminal | from this PC · from {device} · in the terminal |
| Tout voir · Replier · Voir le résultat → | Show all · Fold · See the result → |
| Une fois | Once |
| Dans ce projet : aussi pour ses prochaines sessions | In this project: for its next sessions too |
| Pour cette session : {nom} ne redemandera pas pour les modifications | For this session: {name} will not ask again for edits |
| Pour cette session : {nom} ne redemandera pas | For this session: {name} will not ask again |
| Toute la session de {nom} est passée en mode auto | {name}'s whole session switched to auto mode |
| Votre note, lue par {nom} | Your note, read by {name} |
| Plan approuvé · Plan à revoir · Lire le plan | Plan approved · Plan to revise · Read the plan |
| Manuel · Modifications auto · Plan · Auto (et les quatre lignes du §2) | Manual · Auto edits · Plan · Auto |
| Mode de {nom} : cliquez pour le changer | {name}'s mode: click to change it |
| Le mode de {agent} se change dans son terminal. | {agent}'s mode is changed in its terminal. |
| Mode passé à {mode} | Mode switched to {mode} |
| Passer {nom} en mode auto ? | Switch {name} to auto mode? |
| Claude Code décidera seul des prochaines demandes de {nom}, commandes comprises. Ledge ne vous les présentera plus. | Claude Code will decide {name}'s next requests on its own, commands included. Ledge will no longer show them to you. |
| Annuler · Passer en mode auto | Cancel · Switch to auto mode |
| Le mode de {nom} n'a pas changé : son terminal affiche toujours {mode}. | {name}'s mode did not change: its terminal still shows {mode}. |

Les noms des textes déjà au catalogue (« Plan approuvé · mode automatique », la ligne du mode auto) sont repris tels quels.

## 6. Pour l'équipe (notes techniques, pas des écrans)

- **Note d'un refus** : la maquette la range dans `reason`. Dans l'app, c'est la consigne que la personne a tapée avec le
  refus ; dev-back dira comment la rattacher à la décision.
- **Répondu dans le terminal** : une demande sans décision enregistrée, sauf celle qui attend encore une réponse.
- **Le mode** : il faut un champ sur la session (lu dans `permission_mode` des hooks de Claude, lu chez Codex, absent
  ailleurs) et un élément de fil pour le changement (`by` : ce PC, l'appareil, ou le terminal). La maquette les simule ; un
  champ nouveau est optionnel, et un lecteur ignore une valeur qu'il ne connaît pas.
- **Changer le mode** : Claude, Shift+Tab jusqu'au mode voulu ; OMP, une reprise avec un autre mode ; Codex, pas de
  moyen connu (d'où la lecture seule) ; Cursor, jamais (Shift+Tab mène à « Run Everything »).

## 7. Questions pour Guillaume (réponse : (a) partout)

1. **D'où vient la réponse** : (a) toujours, « depuis ce PC » compris, ou (b) seulement quand ce n'est pas ce PC ?
   Je recommande **(a)**, comme l'issue : le fil se lit pareil sur toutes les machines.
2. **Demandes répondues hors de Ledge** : (a) carte grise « Répondu dans le terminal », ou (b) rien ?
   Je recommande **(a)** : le fil ne perd pas une commande qui a tourné.
3. **Le mode** : (a) en deux temps, l'afficher (lot 2) puis le changer (lot 3), ou (b) tout d'un coup ?
   Je recommande **(a)** : l'affichage seul est sûr, le changement passe par le terminal et doit être éprouvé.
4. **Passer en Auto depuis Ledge** : (a) confirmation partout, (b) seulement sur le PC, ou (c) jamais ?
   Je recommande **(a)** pour la liste des modes ; le bouton de #159 reste sans confirmation, comme validé.
5. **Téléphone et `ledge tui`** : l'issue ne parle que de Desktop. (a) Plus tard, par une maquette à part, ou (b) maintenant ?
   Je recommande **(a)**.
