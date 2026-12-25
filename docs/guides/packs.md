# Créer un pack

Un pack change l'apparence de Ledge avec des couleurs et des images. C'est un dossier : un fichier `pack.json` et des images à côté. Il ne contient jamais de code.

Il se choisit dans Ledge Desktop, Réglages › Apparence › Pack. L'île et le téléphone gardent l'apparence de Ledge.

## Commencer

1. Copier le dossier [`pack-modele`](pack-modele/) dans `~/.ledge/packs/`, sur la machine où tourne Ledge.
2. Le renommer : minuscules, chiffres et tirets seulement (`mon-pack`).
3. Changer le nom et les deux couleurs dans `pack.json`. C'est déjà un pack complet.
4. Dans Réglages › Apparence, cliquer sur « Actualiser », puis choisir le pack. « Ouvrir le dossier des packs » mène au bon endroit.
5. Ajouter des images une par une, et « Actualiser » à chaque fois. Tout est facultatif : ce qui manque garde l'apparence de Ledge.

## Les couleurs

`palette.dark` et `palette.light` habillent chacun leur thème. `base` est le fond, `coral` la couleur de la marque, au format `#rrggbb`.

- Le fond doit laisser lire le texte : très foncé pour `dark`, très clair pour `light`. Sinon le pack est refusé.
- Un thème sans couleurs ne prend du pack que les mascottes et les icônes.
- Les couleurs d'état (accord, question, au travail…) ne changent jamais.

## Les images

PNG, WebP ou JPEG, posées à côté de `pack.json`. 2 Mo et 4096 pixels de côté au plus par image, 12 Mo pour tout le pack. Un nom d'image n'a ni espace ni accent. Les tailles ci-dessous sont des conseils.

Derrière du texte (`surfaces`), Ledge limite la clarté des images pour que tout reste lisible. Des images sombres pour le thème sombre, claires pour le clair, gardent tout leur détail.

| Dans `pack.json` | Ce que c'est | Taille conseillée |
|---|---|---|
| `icons.claude`, `.codex`, `.cursor`, `.omp`, `.agy` | Le logo de l'outil dans les listes et les onglets. Une forme simple : il est affiché très petit | 128 × 128 |
| `surfaces.frame` | Autour des panneaux, répété | 536 de large |
| `surfaces.explorer` | Derrière la liste des projets | 536 × 2680 |
| `surfaces.thread` | Derrière une conversation | 1600 × 1000 |
| `surfaces.terminal` | Derrière un terminal | 1600 × 1000 |
| `atelier.floor` | Le sol de l'Atelier | 3200 × 2134 |
| `atelier.clouds` | Passe au-dessus du sol. Fond transparent, ombre dessinée dans l'image, et les quatre bords doivent se raccorder | 1600 × 1200 |
| `atelier.zone` | La place d'un projet. Elle s'étire : les coins gardent leur forme | 1280 × 860 |
| `atelier.table` | La table d'un projet. Elle s'étire : les deux bouts gardent leur forme | 1140 × 380 |
| `atelier.plaque` | Le panneau avec le nom du projet. Il s'étire, sauf ses deux bouts | 1008 × 128 |
| `atelier.note` | Le papier des fiches sur la table | 336 × 196 |
| `atelier.message` | Ce qui vole d'un agent à l'autre avec un message, dessiné pointé vers la droite | 420 × 117 |

Deux réglages plus riches :

- `mascots.<outil>` : `{ "rest": "a.png", "working": "b.png", "backdrop": "c.png" }`. `rest` suffit ; `working` la remplace quand l'agent travaille ; `backdrop` va derrière sa conversation. Une liste de 1 à 8 mascottes les partage entre les agents de l'outil. Taille conseillée : 352 × 176, fond transparent.
- `atelier.props` : jusqu'à 8 images à la place des plantes (260 × 260). `atelier.ink` : la couleur du texte sur `note`. `atelier.walls` et `atelier.chairs` à `false` retirent les murs et les chaises.

## Quand ça ne marche pas

| Ce que dit Ledge (et son code) | Que faire |
|---|---|
| Son dossier doit avoir un nom en minuscules, chiffres et tirets (`bad_folder`) | Renommer le dossier : minuscules, chiffres et tirets |
| Il n'y a pas de pack.json (`no_manifest`) | Mettre `pack.json` directement dans le dossier du pack |
| Son pack.json est mal écrit, ou un champ n'est pas valable (`bad_manifest`) | Corriger le champ indiqué. Sans champ indiqué, le JSON est mal écrit : souvent une virgule en trop ou un guillemet manquant |
| Le texte serait illisible (`hard_to_read`) | Foncer le fond de `dark`, ou éclaircir celui de `light` |
| Il demande une version plus récente (`newer`) | Mettre Ledge à jour |
| Une image manque (`missing_image`) | Vérifier le nom de l'image, majuscules comprises |
| Un fichier n'est pas une image (`not_image`) | Réenregistrer l'image en PNG, WebP ou JPEG |
| Une image est trop lourde ou trop grande, ou toutes ensemble (`image_too_large`, `image_too_wide`, `pack_too_large`) | Réduire l'image, ou la passer en WebP |
| Son dossier n'a pas pu être lu (`unreadable`) | Vérifier les droits de lecture du fichier |
| Champs ignorés (`atelier.flor`) | Le pack marche, mais ce champ n'existe pas : corriger son orthographe |
