# Raccourcis clavier rendus réels : fiche de la maquette

Maquette : `docs/mockups/ledge-shortcuts.html`, construite avec les vrais composants et styles de Ledge Desktop (habillage
Atelier) par `docs/mockups/shortcuts/build.mjs`. La barre du haut choisit l'état, la langue et le thème. On peut aussi
passer `?s=<état>&lang=en&theme=light`. Captures : `ledge-shortcuts-<état>-{dark-fr,light-fr,dark-en}.png`, prises par
`shortcuts/shots.mjs`.

La page Île ne dessine que la carte « Ce que fait l'île ». Les cartes au-dessus (affichage, aperçu, écran, position,
taille) ne changent pas.

## Décisions

1. **D devient une touche de l'île, pas un raccourci global.** Une lettre seule réservée dans tout Windows priverait toutes
   les applications de cette touche. D agit quand une carte de l'île est ouverte et a le focus, comme Y, N, 1…9, O et
   Échap qu'elle gère déjà. D active Ne pas déranger et l'île se replie. On le coupe ensuite comme aujourd'hui, depuis la
   cloche de la barre de titre ou depuis l'icône de la zone de notification : l'île repliée ne peut plus recevoir D.
2. **Ctrl Alt T devient réellement global**, enregistré comme Ctrl Alt N. Il ne bascule que le thème de l'île
   (`ledge.theme`, distinct du thème de Desktop `desktop.theme`), donc la ligne s'appelle maintenant « Thème de l'île, clair
   ou sombre ». Voir la question 1.
3. **Deux groupes au lieu d'un**, plus les deux tableaux de Desktop, qui ne changent pas :
   - « Partout dans Windows » : rouvrir la plus ancienne demande, nouvelle session, thème de l'île. La note dit maintenant
     ce que coûte un raccourci global : les autres applications ne reçoivent plus ces touches.
   - « Dans l'île » (nouveau) : Y / N, 1…9, O, D, Échap. La note dit quand ces touches agissent ; elle cite le raccourci
     d'ouverture tel qu'il est réglé.
4. **Le raccourci pour rouvrir une demande s'applique tout de suite, sans redémarrage.** L'île enregistre d'abord la
   nouvelle combinaison, puis seulement libère l'ancienne. Le toast « Réglage enregistré · Rouvrir une demande : … »
   (déjà existant) attend que l'île ait réussi à enregistrer la combinaison, pas seulement la réponse du daemon. Il n'y a
   donc pas de note de redémarrage.
5. **Conflits :**

| Cas | Où | Ce qui reste actif |
|---|---|---|
| La combinaison sert déjà à Ledge (un raccourci global, ou une touche de Ledge Desktop comme Ctrl K ou Ctrl Alt ← / →) | Erreur rouge sur la ligne du raccourci, l'enregistreur reste en écoute (état 6). Rien n'est envoyé. | L'ancienne combinaison |
| Windows ou une autre application a déjà pris la combinaison (l'enregistrement échoue) | Erreur rouge sur la ligne, l'enregistreur se referme sur l'ancienne combinaison (état 7). Le réglage n'est pas changé. | L'ancienne combinaison |
| Au démarrage, une combinaison réglée est déjà prise (Ctrl Alt L, N ou T) | Étiquette orange « Inactif » et phrase orange sur la ligne, dans Raccourcis clavier (état 2) et, pour le raccourci de réouverture, dans Île (état 8). Une pastille orange sur l'onglet Raccourcis clavier, et sur Île pour le raccourci de réouverture. Pas de toast. | Les autres raccourcis |

Le refus « Ajoutez Ctrl, Alt ou ⊞ » d'une touche sans modificateur ne change pas : c'est le toast d'aujourd'hui.

## Textes

| Clé (proposée) | FR | EN |
|---|---|---|
| `settings.shortcuts.globalNote` (changé) | Ledge réserve ces combinaisons dans tout Windows, même quand Ledge Desktop est fermé dans la zone de notification : les autres applications ne les reçoivent plus. | Ledge reserves these combinations across Windows, even when Ledge Desktop is closed to the notification area: other apps no longer receive them. |
| `settings.shortcuts.globalRows.theme` (changé) | Thème de l’île, clair ou sombre | Island theme, light or dark |
| `globalRows.dnd` | retiré du groupe global | removed from the global group |
| `settings.shortcuts.island` | Dans l’île | In the island |
| `settings.shortcuts.islandNote(keys)` | Quand une carte de l’île est ouverte et a le focus : après {keys}, ou un clic sur l’île. Les lettres n’agissent jamais pendant la saisie d’une réponse. | When an island card is open and has the focus: after {keys}, or a click on the island. Letters never act while you type an answer. |
| `islandRows.yn` | Autoriser / refuser la demande, si les réponses rapides sont activées | Allow / deny the request, when quick answers are on |
| `islandRows.digits` | Choisir une réponse proposée | Pick a suggested answer |
| `islandRows.open` | Ouvrir dans Ledge Desktop | Open in Ledge Desktop |
| `islandRows.dnd` | Activer Ne pas déranger | Turn on Do not disturb |
| `islandRows.dndHint` | L’île se replie. Coupez-le depuis la cloche de la barre de titre ou l’icône de la zone de notification. | The island folds. Turn it off from the title bar’s bell or the notification area icon. |
| `islandRows.esc` | Replier l’île ; la demande reste en attente | Fold the island; the request keeps waiting |
| `inactive` (étiquette) | Inactif | Not active |
| `inactiveHint` (raccourcis fixes) | Windows ou une autre application utilise déjà ces touches. | Windows or another app already uses these keys. |
| `navInactive` (pastille, aria-label) | Un raccourci n’est pas actif | A shortcut is not active |
| `settings.island.startupInactive(keys)` | {keys} n’est pas actif : Windows ou une autre application l’utilise déjà. Choisissez-en un autre. | {keys} is not active: Windows or another app already uses it. Choose another one. |
| `settings.island.takenByLedge(keys, what)` | {keys} sert déjà à « {what} ». Appuyez sur une autre combinaison. | {keys} is already used for “{what}”. Press another combination. |
| `settings.island.takenOutside(keys, old)` | {keys} est déjà pris par Windows ou une autre application. {old} reste actif. | {keys} is already taken by Windows or another app. {old} stays active. |

Dans `takenByLedge`, {what} est le libellé de la ligne qui utilise déjà la combinaison, tel que l'affiche Raccourcis clavier.

## Questions pour Guillaume

1. **Ctrl Alt T ne change que le thème de l'île.** Dessiné ainsi, avec un libellé qui le dit. Autre choix : le faire
   basculer aussi le thème de Ledge Desktop, ce qui serait un changement de comportement. Je recommande de garder l'île
   seule.
2. **Raccourci inactif au démarrage :** une pastille sur l'onglet des Réglages et une phrase sur la ligne, sans toast ni
   notification Windows, car le cas est rare et un toast à chaque démarrage gênerait. D'accord ?

## Non vérifié

- La maquette dessine la page des Réglages seule, sans la barre de titre ni les onglets de l'IDE, qui ne changent pas.
- Que tauri-plugin-global-shortcut renvoie bien une erreur quand une combinaison est déjà prise par une autre application :
  c'est le cas de RegisterHotKey sous Windows, à confirmer par dev-front. Il ne dit pas quelle application la tient, d'où
  « Windows ou une autre application ».
