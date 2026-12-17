# Fil « Cowork » : complément « résumé vide » (2026-12-17)

Ce complément de la maquette `ledge-thread-cowork.html` répond à un bug que Guillaume a signalé en vue partagée : au-delà de
1068 px, une session dont le résumé est vide garde quand même la colonne du résumé (288 px et son espace). Le fil et le champ de
réponse sont alors décalés d'environ 169 px à gauche du centre du panneau. Guillaume demande un fil centré à toutes les largeurs.

Captures : `ledge-thread-cowork-cplt-resume-vide-dark.png`, `…-light.png` (paramètres `?s=ida&resume=vide`).

**Validé par Guillaume le 2026-12-17** (« ok », après avoir ouvert la maquette interactive), tel que proposé ci-dessous.

## Ce que disait la maquette approuvée

Rien. Toutes ses captures larges (Pim, Nova, Ida) ont au moins une carte dans le résumé. Son CSS pose les deux colonnes
sans regarder si le résumé a une carte, mais c'est un effet du code, pas un choix dessiné.

## Ce que je propose

- **Un résumé vide n'est pas dessiné et ne garde aucune place.** Un résumé est vide quand il n'a ni « Progression », ni
  « Fichiers modifiés », ni « Sous-agents » au travail.
- **Le fil et le champ de réponse restent alors centrés**, à 760 px de large, alignés l'un sur l'autre, comme dans la vue
  étroite. Dans la capture, Ida a seulement lu et répondu : le fil va de 571 à 1331 px, centré sur le panneau.
- **Dès qu'une carte apparaît**, le résumé s'affiche à droite et le fil passe à gauche, comme dans la maquette approuvée. Cela
  arrive quand l'agent écrit son plan, modifie un fichier ou lance un sous-agent. Le passage se fait d'un coup, sans animation.
- **Si la dernière carte disparaît**, le fil revient au centre. Cela n'arrive qu'avec les « Sous-agents » : la carte disparaît
  quand le dernier sous-agent finit. Le plan et les fichiers modifiés restent jusqu'à la fin de la session.
- Rien ne change sous 1020 px (vue étroite, deux groupes) ni quand le résumé a une carte.
- Aucun texte nouveau.

## Pour dev-front

- `Summary` (`apps/desktop/src/session/Thread.tsx`) ne rend pas l'`aside` quand il n'a aucune carte.
- `thread-cowork.css` : la grille à deux colonnes ne s'applique qu'à `.cw:has(> .cw-side)`. La règle du champ de réponse à partir
  de 1068 px ne s'applique qu'à `.session-main:has(.cw-side)` ; sinon c'est la règle centrée à partir de 784 px qui s'applique.
- La maquette fait exactement cela : `docs/mockups/thread-cowork/Thread.tsx` et `cowork.css`.

## Note sur la reconstruction

`ledge-thread-cowork.html` est reconstruit avec le code d'aujourd'hui, car la maquette monte les vrais composants de Desktop.
Les captures déjà approuvées ne sont pas refaites. Le Desktop d'aujourd'hui dessine lui-même la rangée du bas du champ de
réponse ; la maquette masque sa propre copie, qui sinon apparaissait en double.
