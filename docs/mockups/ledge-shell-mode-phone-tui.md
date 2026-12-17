# Le mode shell « ! » sur le téléphone et dans `ledge tui` (2026-12-17)

**À valider par Guillaume.** Il a choisi 2b le 2026-12-17 : le téléphone et `ledge tui` se font maintenant, d'après cette
maquette, une fois qu'il l'a validée. Elle suit la maquette Desktop validée (`ledge-shell-mode.html`,
`ledge-shell-mode.md`) et ses deux autres choix :
- **1a :** une carte Claude n'affiche ni code, ni bordure rouge, ni aucun signe d'échec. Claude met aussi stderr dans la
  sortie, donc rien n'y est jamais rouge.
- **3a :** un `!` tapé dans Codex pendant qu'il travaille se place dans l'échange en cours, à son moment.

La maquette `ledge-shell-mode-phone-tui.html` réunit :
- **le téléphone**, avec ses vrais composants et sa feuille de style (en-tête, champ, boutons, réponses, textes). La carte
  shell et le mode shell du champ sont ce que la maquette propose ;
- **`ledge tui`**, sous forme de rendu de ses lignes, dans sa palette.

La barre en haut bascule entre sombre et clair, et entre FR et EN. On peut déplier la longue sortie du téléphone.

Captures `ledge-shell-mode-<écran>-{dark,light}.png`, plus `tel-saisie-dark-en` et `tui-saisie-dark-en` :

| Écran | Ce qu'il montre |
|---|---|
| `tel-claude` | Rex (Claude Code) : une commande réussie, puis une commande en erreur sans aucun signe d'échec, et la réponse de Claude qui suit |
| `tel-long`, `tel-deplie` | une longue sortie repliée sur ses 8 dernières lignes, puis dépliée |
| `tel-codex` | Echo (Codex) : un échec avec « code 1 », puis un `!` tapé dans le terminal pendant son travail (3a) |
| `tel-saisie` | le champ en mode shell |
| `tel-envoi`, `tel-encours` | un `!` envoyé du téléphone : en route vers le PC, puis en cours |
| `tui-claude`, `tui-codex` | les mêmes cas dans `ledge tui` |
| `tui-saisie`, `tui-encours` | le champ de la TUI en mode shell, puis la commande envoyée et en cours |

## 1. Le téléphone

### La carte shell

La carte reprend la carte Desktop, à la largeur d'une bulle du téléphone :
- **Côté droit**, comme une consigne : 94 % de la largeur, avec le coin d'une bulle de la personne.
- **En-tête :** l'étiquette `shell` et `$ commande`, en mono. La commande passe à la ligne au lieu d'être coupée.
- **Sortie :** en mono 12 px, sous un filet. Elle passe à la ligne, comme sur Desktop.
- **Longue sortie :** les **8 dernières lignes** s'affichent. Au-dessus, une ligne « N lignes au-dessus », haute de 36 px
  pour le doigt, déplie le reste ; « Replier » revient aux 8 dernières lignes.
- **Sous la carte :** la durée seule, sans l'heure, puisque les bulles du téléphone n'en ont pas.
- **Échec, chez Codex seulement :** « code N » en rouge devant la durée, et la bordure rouge. Une carte Claude n'en a jamais
  (1a).
- **Aucune sortie :** « Aucune sortie ».
- **Sortie raccourcie par le PC :** le texte habituel « Message raccourci » apparaît sous la carte.

### Le champ

Le champ passe en mode shell quand le texte commence par `!` et que la session est un Claude Code ou un Codex libre, comme
sur Desktop :
- **Cadre et texte :** le cadre du champ passe en bleu avec un léger halo, et le texte en mono.
- **Sous le champ :** l'étiquette `shell` et la note de Desktop : « Commande shell : Rex la lance telle quelle, sans le
  modèle ; le résultat rejoint son contexte ».
- **Bouton d'envoi :** son libellé devient « Lancer la commande ».
- **Consignes rapides :** elles se retirent, puisqu'elles remplaceraient la commande ; la liste « / » les retire de la même
  façon.
- **Bouton d'image :** il est désactivé, puisqu'une commande shell n'emporte pas d'image.
- **Images jointes avant le `!`** (2026-12-17) : la commande part seule. Les images restent dans le champ, sous forme de
  vignettes, et partent avec la prochaine consigne ordinaire. Aucun texte nouveau : les vignettes restent visibles.
- Sur Cursor, OMP ou agy, un `!` reste une consigne ordinaire.

Le champ du téléphone ne s'ouvre que quand l'agent est libre. Un `!` ne part donc jamais du téléphone pendant le travail de
l'agent. Un `!` tapé sur le PC pendant ce travail s'affiche, lui, à son moment dans le fil (`tel-codex`, 3a).

### L'envoi depuis le téléphone

1. **En route :** la carte montre la commande seule, avec « Envoi au PC… » dessous. C'est le texte qu'a déjà une consigne
   en route.
2. **Prise par le terminal, avant que le PC ne la montre** (une ou deux secondes) : la carte reste sans sortie, avec dessous
   ce qu'une consigne prise affiche déjà : « Pris par le terminal · à l'instant », ou « Réception non confirmée » si le lien
   a coupé avant la réponse du PC.
3. **Montrée par le PC :** la carte du PC la remplace, avec « En cours… » jusqu'à la sortie. La ligne d'état du champ dit
   « Consigne reçue · l'agent reprend », comme pour une consigne.
4. **Terminée :** la sortie s'affiche. Chez Claude, sa réponse suit.

Seul un `!` envoyé depuis Ledge a l'état « En cours » : un `!` tapé dans le terminal n'apparaît qu'une fois terminé.

## 2. `ledge tui`

- **En-tête :** « Vous  11:56  shell ». C'est l'en-tête d'une consigne, avec `shell` en bleu.
- **Commande :** `  $ commande`, le `$` en bleu, et la durée à droite, comme une action.
- **Sortie :** chaque ligne est précédée d'un filet `│`. Une ligne trop longue continue sous `↪`, comme un diff.
- **Longue sortie :** les 8 dernières lignes, sous « … N lignes au-dessus · espace déplier ». Espace la déplie quand la
  commande est sélectionnée ; c'est la touche qui déplie déjà les échanges.
- **Échec, Codex seulement :** « code 1 » en rouge, à droite, devant la durée. Ni code ni rouge chez Claude.
- **En cours :** la durée tourne en bleu à droite. La ligne de sortie dit « En cours… », précédée de la roue de la TUI.
- **`!` tapé pendant le travail de Codex (3a) :** son en-tête et sa sortie s'insèrent entre les actions de l'agent, à leur
  moment.
- **Le champ (touche `r`) :** quand il commence par `!` (Claude Code, Codex), son cadre passe en bleu. Il porte le titre
  `shell` et, en pied, « Rex la lance telle quelle, sans le modèle ». Dans la barre des touches, `↵` dit « lancer la
  commande » au lieu de « envoyer ». Le reste de la barre ne change pas.
- **Images jointes (alt+v) avec un `!`** (2026-12-17) : la même règle que le téléphone et Desktop. La commande part seule ;
  les images restent dans le champ et partent avec la prochaine consigne ordinaire. Un alt+v en mode shell ajoute l'image,
  qui attend de même. Aucun texte nouveau.

## 3. Les textes (FR / EN)

Ceux de la carte et du champ sont ceux de Desktop (`apps/desktop/src/i18n`, `shell`), copiés dans les catalogues du
téléphone et de la TUI.

| Où | Français | English |
|---|---|---|
| Étiquette | shell | shell |
| En cours | En cours… | Running… |
| Sans sortie | Aucune sortie | No output |
| Déplier | N lignes au-dessus (1 ligne au-dessus) | N lines above (1 line above) |
| Replier | Replier | Fold |
| Échec (Codex) | code N | exit N |
| Note du champ (téléphone) | Commande shell : {nom} la lance telle quelle, sans le modèle ; le résultat rejoint son contexte | Shell command: {name} runs it as typed, without the model; the output joins its context |
| Bouton d'envoi (téléphone) | Lancer la commande | Run the command |
| Pied du champ (TUI) | {nom} la lance telle quelle, sans le modèle | {name} runs it as typed, without the model |
| Touche ↵ (TUI) | lancer la commande | run the command |
| Ligne repliée (TUI) | … N lignes au-dessus · espace déplier | … N lines above · space unfolds |

« Envoi au PC… », « Consigne reçue · l'agent reprend » et « Message raccourci » existent déjà dans le téléphone.

## 4. Pour l'implémentation (sans effet visible)

- **Ce que le téléphone reçoit déjà.** `toPhoneItem` envoie la commande, la sortie et stderr, chacun limité à 2 048
  caractères (`TOOL_TEXT_MAX`), avec le statut, le code et la durée. Pour une sortie shell, c'est la **fin** qui compte :
  il faut garder ses 2 048 derniers caractères, pas les premiers.
- **Le `!` envoyé du téléphone.** Il ne devient pas un `prompt` dans le fil du PC, mais un élément `shell`. La consigne du
  téléphone en route (`messagesOf`) doit donc se rapprocher de l'élément `shell` dont la commande est son texte sans le `!`.
  Sinon elle resterait affichée en double.
- **Le téléphone.** `threadItems` gagne un genre `shell`, rendu par la carte. Les actions avant et après une carte shell
  restent dans des blocs séparés, comme autour d'une consigne.
- **La TUI.** `itemLines` dessine le cas `shell` (aujourd'hui `return []`). Le champ lit `draft.startsWith('!')` avec le
  même test que Desktop : session Claude Code ou Codex, aucune demande ouverte.

## Question pour Guillaume

1. **La sortie dans la TUI** : je la montre toujours (8 dernières lignes), comme sur Desktop et le téléphone, puisque c'est
   ce que tu as demandé à voir. L'autre choix serait de la cacher derrière `d`, comme les diffs. Je recommande de la montrer
   toujours.
