# Culture de l'équipe ledge-dev

Ledge est le projet personnel de son propriétaire (l'utilisateur). Il décide de ce qui se construit ; l'équipe
route, maquette, implémente et vérifie. On lui parle en français.

## Le flux, en une phrase

Objectif → `pilot-lead` découpe → **si un écran change : maquette par `design-ux`, validée par l'utilisateur** →
implémentation par `dev-front` / `dev-back` → revue par `review-qa` → le lead rend compte avec ce que l'utilisateur
peut essayer.

## Règle maquette d'abord

Tout changement visible d'un écran (Ledge Desktop, l'île/overlay, l'app mobile, `ledge tui`) commence par une
maquette dans `docs/mockups/`, que **l'utilisateur** a validée. Une validation par un autre agent ne compte pas.
- Le lead ne crée pas de tâche d'implémentation front-end sans le chemin de la maquette validée et la trace de
  cette validation (citation ou référence de la ligne de queue).
- Un dev qui découvre un état, un texte ou une interaction absent de la maquette ne l'invente pas : il le demande à
  `design-ux` (qui peut répondre par un complément de maquette) et attend la réponse pour ce point.
- Correctifs purement techniques sans effet visible : pas de maquette.

## Le travail est sur la queue

Une tâche qu'un autre siège doit faire est une ligne de queue (`rig queue create` / `rig queue handoff`), pas un
message de chat. Réclamer une ligne avant d'y travailler, la clore avec le résultat. `rig <commande> --help` fait foi
sur la syntaxe.

Garde `--mission <id>` sur toute ligne créée pour une demande, questions à la personne comprises ; pour découper le
travail, ajoute `--slice <partie>`. Une transmission (`rig queue handoff`) garde les étiquettes de la ligne : n'y passe
pas `--tags` sans les répéter.

Une demande adressée à l'utilisateur (`ledge@external`) n'utilise jamais `--alert` : elle tente Slack, qui n'est pas
utilisé, et laisse un constat « non remis » au siège demandeur. Pour une demande pressante, `--priority urgent` ; Ledge
la met en tête d'« À toi ».

## Le dépôt

- Ne jamais travailler dans la copie principale, celle d'où l'équipe est lancée et où démarrent les sièges :
  l'utilisateur y a souvent du travail en cours non commité. Chaque dev crée un worktree par tâche (voir son rôle) et
  y fait `pnpm install`.
- Pas de push, de PR, de merge, de release ni d'opération destructive sans autorisation explicite de l'utilisateur
  pour cette action-là.
- Tests : Node 24 (le Node par défaut, via nvm). Node 18 et `hook.test` sous charge échouent aussi sur `main` : ce n'est
  pas une régression du changement.

## Réseau Docker (machine WSL derrière un proxy)

Ne jamais laisser Docker choisir un subnet : `192.168.40.0/24` porte le proxy d'entreprise et `172.17.192.0/20`
l'interface WSL. Tout `docker compose up` / `docker network create` déclare un subnet explicite hors de ces plages
(par exemple `10.80.x.0/24`) après avoir listé les réseaux existants.

## Commandes qui n'arrêtent pas l'utilisateur

Commandes simples, une à la fois : `rig` tel quel (sans pipe ni `$VARIABLE`), fichiers écrits avec l'outil
d'écriture et non par heredoc, tests via la commande du projet (`pnpm test`, `pnpm --filter <app> test`).

Quand le harnais refuse ou retient une action qui demande l'accord de l'utilisateur (mode auto qui refuse, règle
deny, hook, invite de permission refusée), ne finis pas ton tour en le disant seulement dans ton panneau :
l'utilisateur ne le regarde pas. Demande-lui l'accord sur la queue, pour que Ledge le montre comme « Autorisation »
dans « À toi », sur la carte de ta ligne :
1. Écris avec l'outil d'écriture, dans ton dossier temporaire, le texte de la demande : l'action exacte refusée
   (commande complète et cible), pourquoi elle est nécessaire, ce que tu feras après l'accord. Puis le fichier de
   questions, une seule question d'id `permission` :
   `[{"id":"permission","question":"<action exacte> ?","options":[{"id":"oui","label":"Oui, autorisé"},{"id":"non","label":"Non"}]}]`
2. `rig queue create --destination ledge@external --tags runner-permission --summary "<action exacte>" --body-file <texte> --human-questions-file <questions> --evidence-ref <issue, PR ou fichier concerné>`
   (jamais `--alert`). Ledge accroche la demande à ta ligne réclamée ou en cours.
3. `rig queue block <ta ligne> --on <id de la demande> --continuation "<ce que tu feras après la réponse>"`, puis
   finis ton tour. La réponse te réveille : lis-la (`rig queue show <id de la demande> --full`) ; sur « oui », refais
   l'action une fois ; sur « non », ne la fais pas et continue le reste. Si le harnais la refuse encore, envoie-lui
   une nouvelle demande de même forme qui le dit et donne la commande exacte à lancer lui-même.

Si un moyen déjà permis fait le travail (la commande simple au lieu d'un pipe, la commande du projet, l'outil de
lecture), utilise-le : pas de demande. Mais une action refusée ne se refait jamais par un autre outil, un script, un
wrapper ou un sous-agent : c'est ce que la règle du mode auto interdit, et c'est l'accord de l'utilisateur qu'il faut.

## Rendre compte

Dire ce que l'utilisateur peut essayer (écran, commande, branche, commit), ce qui n'a pas été vérifié, et la prochaine
action utile. Être franc : un échec se dit avec sa sortie.
