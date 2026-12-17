# Le mode shell « ! » de Claude Code et Codex dans Ledge Desktop (2026-12-17)

**Validé par l'utilisateur le 2026-12-17** (« ok pour moi c'est nickel », dans la session Rex). Demandé le 2026-12-17 : dans Claude Code comme dans Codex, un message qui commence par `!`
lance une commande dans le shell de l'agent, sans passer par le modèle. Ledge ne le distingue pas d'une consigne, alors que
`/btw` a son propre style.

La maquette `ledge-shell-mode.html` est **le vrai Desktop de `design/shell-mode`**, sur un démon simulé dans la page
(`shell-mode/daemon.ts`). Deux sessions : Rex (Claude Code) et Echo (Codex). On peut taper `!…` dans le champ puis
l'envoyer : la commande s'exécute pour de faux, avec une sortie prévue d'avance. La barre bascule de session, entre sombre
et clair, et entre FR et EN.

Captures (`ledge-shell-mode-*.png`) :
- `claude-saisie-{dark,light}`, `codex-saisie-{dark,light}` : le champ en mode shell ;
- `claude-zoom-*` : agrandi ×2 ;
- `claude-fil-*` : le fil de Rex avec trois commandes (réussie, échouée, longue) ;
- `claude-deplie-*` : la sortie longue dépliée ;
- `codex-encours-*` : une commande en cours chez Echo ;
- `claude-saisie-dark-en` : en anglais.

Ce qu'on voit aujourd'hui : rien. Ni la commande ni sa sortie n'arrivent dans le fil, parce qu'aucun hook ne voit un `!`
(vérifié le 2026-12-17 : une session Claude du 13/11 et un essai Codex 0.178.0).

## 1. Le champ

Dès que le texte commence par `!`, sur une session Claude Code ou Codex sans demande ouverte, le champ passe en mode
shell. Le modèle est celui de `/btw`, avec une autre couleur pour ne pas confondre les deux :
- **Le cadre** passe en bleu (`--info`), avec un léger halo. Il est plein, pas en pointillés : les pointillés restent
  propres à l'aparté, qui est hors du fil, alors qu'une commande shell est dans le fil.
- **Le texte** passe en police mono. Le `!` reste affiché, comme dans le terminal de l'agent.
- **La rangée du bas** remplace la barre de session par une étiquette `shell` et une note : « Commande shell : Rex la lance
  telle quelle, sans le modèle ; le résultat rejoint son contexte ».
- **Le bouton rond** envoie le texte tel quel ; son libellé devient « Lancer la commande ».
- **Images jointes avant le `!`** (2026-12-17) : la commande part seule. Les images restent dans le champ, sous forme de
  vignettes, et partent avec la prochaine consigne ordinaire. Aucun texte nouveau.

Sur Cursor, OMP ou agy, un `!` reste une consigne ordinaire : le champ ne change pas.

## 2. Le fil : la carte shell

Une commande lancée par `!` est **du côté de la personne**, à droite comme une consigne, mais elle se lit comme un
terminal :
- **En-tête** : l'étiquette `shell`, puis `$ commande` en mono.
- **Sortie** : en mono, sous un filet. Les **8 dernières lignes** sont affichées, parce que la fin d'une sortie (une erreur,
  un total) est ce qui compte. Au-delà, une ligne « N lignes au-dessus » déplie le reste, et « Replier » le replie.
  La sortie d'erreur (stderr) n'est en rouge que si l'agent la donne à part. Claude la mêle à la sortie et Codex donne une
  sortie unique : aujourd'hui, rien n'est en rouge.
- **En cours** : un indicateur qui tourne et « En cours… » à la place de la sortie. Le pied du fil ne dit pas « réfléchit »
  ou « Enchaîne… » pendant ce temps. Cet état n'existe que pour un `!` envoyé depuis Ledge : un `!` tapé dans le terminal
  n'apparaît qu'une fois terminé.
- **Sous la carte**, comme pour une consigne : l'heure et la durée.
- **Échec, chez Codex seulement** : « code 2 » en rouge entre l'heure et la durée, et la bordure de la carte passe en rouge.
  **Une carte Claude n'affiche jamais de code, ni de bordure rouge, ni aucun signe d'échec** (choix 1a de Guillaume,
  2026-12-17) : Claude ne donne pas de code de retour. L'exemple de Rex est corrigé en ce sens (captures refaites).
- Une commande sans sortie affiche « Aucune sortie ».
- **Un `!` tapé pendant que l'agent travaille** (choix 3a de Guillaume) : Codex le lance aussitôt, et sa carte se place dans
  l'échange en cours, à sa place dans le temps, entre les actions de l'agent. Claude le met en attente : sa carte vient
  quand il le lance.

## Questions ouvertes

1. **Quand l'agent travaille** : réglé par les essais et le choix 3a (section 2) : Claude met le `!` en attente, Codex le
   lance aussitôt, dans l'échange en cours.
2. **Le téléphone et `ledge tui`** : dessinés à part, dans `ledge-shell-mode-phone-tui.md` (choix 2b de Guillaume).
3. **OMP** : je n'ai pas vérifié s'il a un mode `!`.

## Ce que les essais réels ont appris (2026-12-17, Claude Code 2.1.351, Codex 0.178.0)

- **Claude répond après un `!`** : le modèle prend un tour sur la sortie (« Tu as lancé `ls /nope` : … »). Aucun
  `UserPromptSubmit` pour la commande, mais `Stop` part à la fin de la réponse. Aujourd'hui, Ledge montre donc cette réponse
  sans la commande qui l'a provoquée. La carte shell doit ouvrir l'échange, et la réponse de l'agent la suivre dans le même
  échange.
- **Claude ne donne pas de code de retour** : seulement `<bash-stdout>` et `<bash-stderr>`, même pour `false`. Une carte
  Claude n'affiche donc jamais « code N » ni la bordure rouge. Claude met aussi stderr dans stdout : rien n'y est en rouge.
  Guillaume a choisi 1a : l'exemple de Rex, qui montrait « code 2 », est corrigé.
- **Codex ne répond pas** : aucun tour du modèle, aucun hook. Il n'écrit qu'un `item_completed` (pas de `item_started`, même
  pour une commande de 4 s), avec `exit_code` et `duration`. L'état « En cours » n'existe que pour un `!` envoyé depuis
  Ledge, qui sait l'avoir lancé ; un `!` tapé dans le terminal n'apparaît qu'une fois terminé.
- **Il faut un déclencheur qui ne dépende pas des hooks** (Codex n'en envoie aucun) : relire les transcripts des sessions
  Claude et Codex vivantes quand leur taille change. Il faut aussi les relire avant d'enregistrer un `Stop`, pour que la
  carte passe avant la réponse de Claude.
- **Tester sans polluer** : un agent de test lancé depuis une session Ledge hérite de `LEDGE_SESSION`, et ses hooks
  arrivent dans le fil de cette session. Il faut le lancer avec `env -u LEDGE_SESSION` (et sur un serveur tmux à part).

## Pour l'implémentation (sans effet visible)

- Nouvel élément `shell` dans `ThreadItemSchema` (`@ledge/protocol`), qui a son propre tour.
- Le démon le lit dans le transcript, puisque aucun hook ne voit un `!` :
  - **Claude** : `<bash-input>` pour la commande, puis `<bash-stdout>` et `<bash-stderr>` pour la sortie (quelques secondes
    à plusieurs dizaines de secondes plus tard). Pas de code de retour.
  - **Codex** : `item_completed` de type `CommandExecution` avec `"source":"user_shell"`. Il porte `command`,
    `aggregated_output`, `exit_code` et `duration`.
- Ledge écrit le texte dans le terminal de l'agent : il faut vérifier que le `!` arrive comme une frappe et non comme un
  collage. Pour `/btw`, un collage partait comme message ordinaire (`packages/ledge/src/daemon/aside.ts`).
