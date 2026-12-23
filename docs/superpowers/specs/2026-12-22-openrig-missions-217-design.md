# Missions OpenRig : suivre une demande jusqu'au bout (#217)

État : validée par l’utilisateur le 2026-12-22
Maquette : `docs/mockups/ledge-missions-answer.html` (artefact « Ledge · Missions, répondre dans le panneau »). Elle complète l'issue #217 et l'emporte sur ses deux premières maquettes.

## Pourquoi

L'utilisateur fait une demande et veut voir toutes les tâches qui en viennent, savoir ce qui bloque, répondre, et suivre la demande jusqu'à sa livraison, sans ouvrir chaque session d'agent.

## Ce qu'OpenRig fait (0.8.1, lu dans son code et dans la base de ce PC)

- Une demande et une tâche sont la même chose : une ligne de la file. Une mission est une étiquette facultative `mission:<id>` sur ces lignes.
- `rig queue handoff` note l'origine (`handedOffFrom`) et recopie les étiquettes et le texte, sauf si l'agent en donne d'autres.
- `rig queue create` ne garde aucun lien. Sur 373 lignes créées entre agents, 221 n'ont ni étiquette de mission, ni attente, ni ligne citée.
- `rig queue tag <id> --add <étiquette>` ajoute une étiquette à une ligne, même close. Rien ne la retire.
- Une ligne qui porte deux missions différentes est jugée mal formée par OpenRig (`current-work.js`).
- Deviner n'est pas fiable : « le créateur ne tenait qu'une ligne, donc c'est la même mission » était faux 14 fois sur 20 cas vérifiables.

## Décisions de l'utilisateur

1. Une demande = une mission, identifiée par l'étiquette `mission:` et suivie de tâche en tâche.
2. L'artefact complète #217 : on répond dans le panneau.
3. Une tâche sans mission se repère sur le tableau. On la rattache **uniquement depuis sa carte** : ni écran, ni liste, ni action dans le panneau.

## Approches

| Approche | Pour | Contre |
|---|---|---|
| A. Lire les étiquettes posées par les agents | Aucun changement d'envoi | Aucune des 15 lignes créées au nom de l'utilisateur n'en porte ; les équipes étiquettent leurs découpages |
| **B. Ledge crée la mission à l'envoi, les agents la gardent, les liens explicites rattrapent les oublis** | Chaque demande est identifiée dès le départ | Une ligne créée sans étiquette ni lien reste à rattacher à la main |
| C. Suivre les liens seuls | Rien à demander aux agents | Perd les tâches parallèles, le cas central de #217 |

Retenue : **B**. L'utilisateur a confirmé son principe (« chaque demande doit se voir accorder une mission et cette mission serait donc suivie de tâche en tâche »).

## Règles

### Naissance de la mission
- « Nouvelle demande » sans mission choisie : le daemon crée l'identifiant et passe `--mission`, quel que soit le destinataire (coordinateur ou agent précis).
- Identifiant : `ledge-<mots du titre>-<8 caractères de l'id de la demande>`, au format accepté par OpenRig (`[A-Za-z0-9][A-Za-z0-9._-]{0,127}`). Un nouvel envoi de la même demande redonne le même identifiant.
- Avec une mission choisie : la demande rejoint sa carte, comme complément, dans « Demande ».
- Le titre affiché est celui de la première demande, jamais l'identifiant.
- Aucun dossier de mission (`rig scope`) n'est créé.

### Transmission aux agents
- Le texte de la demande se termine par la consigne : garder `--mission <id>` sur toute ligne créée pour ce travail, questions à l'utilisateur comprises ; découper avec `--slice` ; ne pas remplacer les étiquettes d'une ligne transmise. Elle remplace `MISSION_TO_CHOOSE`.
- La même règle entre dans le rôle du coordinateur (`packages/ledge/assets/openrig/coordinator`) et dans `openrig/CULTURE.md`. Les autres équipes la reçoivent par le texte de la demande et par le coordinateur.

### Appartenance d'une ligne
Dans cet ordre, sans jamais deviner :
1. Une ligne reliée à une demande étiquetée par `handedOffFrom`, ou par une délégation que le tableau suit déjà (`blockedOn`, historique compris), appartient à la mission de cette demande, même si l'équipe y a mis une autre étiquette.
2. Sinon, sa propre étiquette `mission:`.
3. Sinon, une chaîne commencée par l'utilisateur, le coordinateur ou Max garde sa carte, comme aujourd'hui.
4. Sinon, elle est **sans mission**.

Un accord demandé par un agent garde la règle actuelle : il va sur la ligne que cet agent a en cours.
Sont ignorés comme aujourd'hui : balayages (`qitem-recovery-*`), avis d'OpenRig, lignes internes du coordinateur.

### Anciennes missions
Une étiquette `mission:` sans demande de l'utilisateur donne une carte par étiquette, titrée par son identifiant.

### Colonne d'une carte
La première règle vraie l'emporte :
1. **À toi** : une question, un accord ou un choix d'équipe attend l'utilisateur.
2. **En cours** : au moins une tâche avance.
3. **En attente** : il reste une tâche ouverte. Le motif montré est le plus pressant : sans activité, à prendre, bloquée, attente prévue.
4. **Livré** : la demande et ses compléments sont clos **et** aucune tâche n'est ouverte. Une sous-tâche finie ne livre rien. Une ancienne mission est livrée quand toutes ses lignes sont closes.

L'agent affiché est celui de la tâche qui a décidé de la colonne. L'archive et « Masquer les livrées » s'appliquent à la mission entière.

### Tâches sans mission
- Une carte par tâche **ouverte**, dans la colonne de son état, avec le badge « Sans mission ▾ ». Close, elle disparaît sans passer par « Livré ». Mesuré sur ce PC : 13 au plus fort, aucune le 22 décembre.
- Le badge ouvre le choix **dans la carte** : une mission en cours, ou « Nouvelle mission » ; note « Définitif : OpenRig ne permet pas de le retirer. » ; Rattacher, Annuler. Rien n'est présélectionné.
- Rattacher ajoute l'étiquette à la ligne ouverte. Les lignes qui la précèdent dans sa chaîne suivent par la règle 1, étendue à une chaîne étiquetée après coup.
- La carte rejoint alors celle de la mission. Si elle attendait l'utilisateur, sa demande passe à la suite de celle déjà affichée.
- La ligne a reçu une mission entre-temps : rien n'est écrit, la carte le dit et le tableau est relu.

## Carte et panneau

- Quatre colonnes, sans les bandes par mission. Recherche, archive, « Masquer les livrées », « Nouvelle demande », bandeau de passerelle et barre du coordinateur restent.
- Carte : style actuel, état, titre, un fait, agent, heure. Pour une carte qui attend, le nom de l'agent ouvre sa session sur la bonne machine. Sans session connue de Ledge, le nom reste du texte.
- Panneau : titre, responsable, résumé et décision en attente au-dessus des onglets ; × ou Échap.
  - **Activité** : agents au travail, historique du plus récent au plus ancien, puis « Voir toutes les tâches (N) » groupées par état, avec référence OpenRig à la demande.
  - **Livrables** : PR, commits, preuves. Une PR ouverte se distingue d'une PR fusionnée ; un état non vérifié est dit « non vérifié », jamais déduit.
  - **Demande** : texte d'origine, compléments, réponses de l'utilisateur.
- Résumé et historique viennent des titres et notes des lignes. Aucun texte généré, aucun pourcentage.

## Agir depuis le panneau

| Situation | Geste | Moyen existant |
|---|---|---|
| Question avec choix ou texte libre | Réponse | `openrig.answer` |
| Accord mis sur la file | Autoriser une fois, Refuser | `openrig.answer` |
| Accord encore à l'écran d'une session suivie par Ledge | Autoriser une fois, Refuser, commande exacte affichée | `session.decide`, avec `expect` pour ne répondre qu'à la demande vue |
| Accord sans commande connue | Ouvrir la session, aucun bouton d'accord | — |
| Sans activité | Réveiller | `openrig.unblock` |
| Une tâche | Lever l'attente (attente prévue), Réassigner, Annuler, avec raison facultative | `openrig.unblock`, visant la ligne de la tâche |
| Écrire à un agent de la mission | Message | `openrig.note` ; un agent arrêté sur un accord n'est pas proposé |

- « Annuler la tâche » n'arrête que cette tâche, et non plus toute la demande comme le geste actuel de la carte. Son libellé le dit.
- Jamais « Toujours autoriser » ici.
- Après une réponse, la mission passe « En attente » avec « Réponse envoyée » (ou « Autorisé une fois », « Refusé », « Réveil envoyé »). Elle ne revient « En cours » que lorsqu'OpenRig ou Ledge voit l'agent travailler ou sa ligne avancer après la réponse. Un refus n'affiche jamais l'action comme faite.
- Plusieurs demandes en attente dans une mission : l'une après l'autre, la plus ancienne d'abord.

## Protocole

- Nouveaux champs **facultatifs** sur la carte et son détail (tâches, demande, livrables, « sans mission », réponse envoyée), un message pour rattacher, et la ligne visée pour les gestes par tâche.
- Un ancien Desktop garde un tableau lisible avec un daemon récent. Un nouveau Desktop avec un ancien daemon montre les anciennes cartes, sans rattachement ni gestes par tâche.
- Lecture incomplète ou OpenRig arrêté : « partiel » et « hors ligne », comme aujourd'hui. Une mission lue en partie n'est jamais annoncée « Livré ».

## Lots

0. **Essai réel**, avant tout écran : naissance de la mission et consignes, puis une vraie demande d'au moins deux tâches parallèles. On compte les lignes qui ont gardé la mission. On essaie aussi `rig queue tag` au nom de `ledge@external` et `session.decide` sur un agent OpenRig. Résultat présenté à l'utilisateur.
1. **Daemon** : appartenance, colonnes, détail, rattachement.
2. **Carte et panneau**, badge et rattachement dans la carte.
3. **Réponses et gestes** par tâche, reprise confirmée.

Une PR par lot. Le lot 0 peut faire revoir les consignes ou la règle d'appartenance.

## Essai réel

Fait le 2026-12-22 avec OpenRig 0.8.1 : une vraie demande, deux tâches en parallèle.

- **Lignes** : 7 en tout. 6 portent la mission, 1 n’est liée que par `handedOffFrom` (l’agent qui la tenait l’a rendue avec ses propres étiquettes), 0 perdue. Le tableau montre une seule carte.
- **Rattachement** : la route des étiquettes (`POST /api/queue/<id>/tags`) marche au nom de `ledge@external`.
- **Défaut trouvé** : le résultat de la demande n’apparaissait nulle part. L’agent qui finit l’écrit dans une ligne à part vers la personne (`humanIntent: update`, `replyTo` la demande). Corrigé : c’est un événement de « Historique », et son texte entier est dans « Compte rendu », en haut de « Livrables ».
- **`mission:` et `slice:` sans dossier** : les deux agents qui tenaient de telles lignes les ont prises et fermées normalement. OpenRig a seulement prévenu à la création que la mission « is unresolved (resolves to 0 directories) ». `rig queue whoami` lui-même n’a pas été lancé.
- **Pas encore essayé** : `rig queue whoami` sur ces lignes, `session.decide` sur un agent OpenRig, et les gestes signés `human@host`.

## Vérification

- Tests du daemon sur des lignes copiées des formes réelles : la demande #54 (transmissions, créations sans lien, étiquettes différentes), tâches parallèles, étiquette d'équipe sous une demande, deux demandes en attente, lecture partielle.
- Parcours d'acceptation de #217, avec autoriser et refuser, en clair, en sombre et en fenêtre étroite, sur l'application installée.

## Hors périmètre

Topologie, Spécifications, Infrastructure (#164) ; détection des accords visibles seulement dans le terminal (#196) ; téléphone et TUI ; missions partagées entre machines ; reconstitution des anciennes demandes.

## Risques

- **Discipline des agents** : le suivi en dépend pour les lignes créées. Le badge rend l'oubli visible, le lot 0 le mesure.
- **Mission sans dossier** : si une ligne porte `mission:` et `slice:` sans dossier `rig scope`, OpenRig ne peut pas en déduire le travail courant de l'agent (`queue whoami`, utilisé pour le recentrer). À observer au lot 0 ; repli : une autre étiquette de découpage.
- **`session.decide` sur un agent OpenRig** : admis par le code, jamais essayé. Repli : ouvrir la session.

## Choix faits par Otto, à relire

Format de l'identifiant ; priorité entre colonnes ; ordre des demandes multiples ; anciennes missions en une carte par étiquette ; tâches sans mission montrées seulement tant qu'elles sont ouvertes ; « Annuler » limité à la tâche ; téléphone et TUI laissés pour plus tard.
