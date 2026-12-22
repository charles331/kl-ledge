# Tableau Missions : masquer la colonne Livré, archiver les livrées

**État : validée par Guillaume le 2026-12-22**, après avoir vu la page : « Validée, avec les 4 choix proposés ». Transmis par pilot-lead : (a) à chaque point, l'entrée étant le bouton « Archives » (demande du 2026-12-22, ligne 62d3c7af, transmise par pilot-lead, ligne 9a292d93).

Demande, mot pour mot : « Pour ledge j'aimerais changer un peu la facon dont fonctionne le hide delivered dans le tableau des
missions. Ici pour le moment il cache les card mais il ne cache pas la collone donc on se retrouve avec une colonne tout le temps vide.
donc il faut que quand je clique sur ce bouton alors il cache aussi la colonne. et deuxième dans le cas où on a pas coché ce bouton
j'aimerais qu'on mette en place un hide des delivered si plus de 1 jour présent (ou configurable) et qu'il passe en archive »

Maquette : `ledge-openrig-board-archive.html` (le vrai Desktop sur un daemon simulé ; seul `Board.tsx` change, par les remplacements
de `board-archive/build.mjs`). Captures `ledge-openrig-board-archive-*.png`, sombre et clair, deux en anglais. Langage visuel :
`ledge-openrig-gate-board-flow.html` (approuvé). Noms, titres et sièges inventés.

## 1. « Masquer les livrées » retire aussi la colonne

- Activé : la colonne Livré disparaît avec ses cartes, son en-tête et son compteur ; À toi, En attente et En cours se partagent la
  largeur. Désactivé : elle revient. Captures `masque-*` (et `tableau-*` pour comparer).
- Rien d'autre ne change : le bouton garde son libellé et son état pressé.
- **Une mission sans carte à montrer perd sa bande** (question de review-qa, transmise par pilot-lead) : quand toutes ses cartes sont
  livrées ou annulées et que « Masquer les livrées » est activé, la bande de la mission disparaît au lieu de rester vide. Même chose
  quand ses dernières cartes partent aux archives. Elle revient dès qu'une carte de cette mission est à montrer (bouton désactivé, ou
  nouvelle demande). La bande « Coordinateur » reste toujours : c'est là qu'arrivent les nouvelles demandes. Dans la maquette, la
  mission « Site · version 0.82 » n'a qu'une tâche livrée : visible dans `tableau-*` (tout en bas), absente de `masque-*`. Ses tâches
  archivées restent dans les archives, avec le nom de la mission.
- **Point tranché (1), (a)** : aujourd'hui le choix se perd quand on quitte la page. Je recommande **(a) que Desktop s'en souvienne**,
  par machine ; (b) le laisser repartir à chaque ouverture.

## 2. Les livrées partent aux archives après un délai

Ce qui existe déjà : le daemon ne met dans Livré que les tâches finies depuis moins de 24 h (`DELIVERED_MS`,
`packages/ledge/src/daemon/openrigBoard.ts`) ; au-delà, elles disparaissent du tableau sans qu'on puisse les revoir. La proposition
rend ce délai réglable et permet de les retrouver.

**Proposition (recommandée) :**
- **Où s'ouvrent les archives** : un bouton « Archives » dans la barre du tableau, entre « Masquer les livrées » et
  « + Nouvelle demande ». Il est là que la colonne Livré soit masquée ou non. Pressé, il remplace la grille par les archives ;
  « ← Tableau » ou un second clic sur « Archives » ramène la grille.
- **Ce qu'on y voit** (`archives-*`) : les tâches sorties de Livré, les plus récentes d'abord, rangées par jour de livraison
  (« Hier », « Dimanche 20 décembre »…), avec leur nombre par jour. Une ligne : l'état (✓ Livré, Refusée, Annulée, comme sur la
  carte, titre barré pour les deux derniers avec leur raison), le titre, la mission (ou « Coordinateur »), le siège, l'heure.
  « Plus anciennes » charge la suite, 50 à la fois.
- **Ce qu'on y fait** :
  - chercher : le champ de recherche du tableau filtre aussi les archives (`recherche-dark`) ;
  - ouvrir : une ligne ouvre le tiroir de la carte, le même que sur le tableau (Fil, Preuves, Historique ; « Commenter » et
    « Relancer », comme une carte de Livré aujourd'hui) (`carte-*`) ;
  - pas de « remettre dans Livré » : pour reprendre un travail, « Relancer » crée une nouvelle demande liée.
- **Où se règle le délai** : en tête des archives, « Archiver après [1 jour ▾] », choix 12 heures, 1 jour (par défaut), 3 jours,
  1 semaine. Sous la tête : « Une tâche livrée quitte la colonne Livré après ce délai. Rien n'est effacé dans OpenRig. » C'est un
  réglage de la machine (son daemon) : chaque Desktop qui regarde ce tableau voit le même Livré. Allonger le délai fait revenir dans
  Livré les tâches plus jeunes que lui.
- **Ce qui compte encore** : rien. Une tâche archivée ne compte ni dans les compteurs des colonnes, ni dans « répartit N demandes »,
  ni dans « N à toi », ni dans le badge de l'activité. Seule la tête des archives dit combien elles sont (« 10 tâches sorties de
  Livré »).
- L'archivage n'est qu'un affichage : les lignes de la queue OpenRig ne sont ni modifiées ni effacées, et le délai compte depuis la
  livraison (la fermeture de la ligne), pas depuis la création.

**Points tranchés : (a) à chaque fois (validation ci-dessus).**
2. L'entrée des archives : (a) le bouton « Archives » de la barre ; (b) un lien au pied de la colonne Livré (introuvable quand la
   colonne est masquée).
3. Remettre une tâche archivée dans Livré : (a) non, « Relancer » suffit ; (b) un bouton « Remettre dans Livré ».
4. Les choix du délai : (a) 12 heures, 1 jour, 3 jours, 1 semaine ; (b) une durée libre en jours.
5. Une mission dont aucune carte n'est à montrer : (a) sa bande disparaît, avec le bouton comme avec les archives ; (b) elle
   reste, vide, comme aujourd'hui.

## Textes

| Où | FR | EN |
|---|---|---|
| Bouton de la barre | Archives | Archive |
| Retour | ← Tableau | ← Board |
| Titre | Archives | Archive |
| Sous-titre | N tâche(s) sortie(s) de Livré | N task(s) out of Delivered |
| Délai | Archiver après | Archive after |
| Choix | 12 heures · 1 jour · 3 jours · 1 semaine | 12 hours · 1 day · 3 days · 1 week |
| Explication | Une tâche livrée quitte la colonne Livré après ce délai. Rien n'est effacé dans OpenRig. | A delivered task leaves the Delivered column after this delay. Nothing is erased in OpenRig. |
| Jours | Aujourd'hui · Hier · « Dimanche 20 décembre » | Today · Yesterday · « Sunday 20 December » |
| Suite | Plus anciennes | Older |
| Vide | Rien aux archives pour l'instant. | Nothing archived yet. |
| Recherche sans résultat | Aucune tâche archivée ne correspond. | No archived task matches. |
| Liste (lecteur d'écran) | Tâches archivées | Archived tasks |
| Sous-titre, lecture partielle (compléments du 2026-12-22, questions de dev-front) | au moins N tâche(s) sortie(s) de Livré | at least N task(s) out of Delivered |
| Délai refusé ou non enregistré | Délai non enregistré. | Delay not saved. |

Compléments du 2026-12-22 (questions de dev-front, sans nouvelle capture), **validés par Guillaume le 2026-12-22** (« ok », transmis par pilot-lead) :
- Le daemon lit au plus 1 000 lignes finies pour les archives. Au-delà, le total n'est qu'un minimum : le sous-titre dit « au moins
  N tâches sorties de Livré ». « Plus anciennes » reste proposé tant que le daemon en a d'autres.
- Si le daemon refuse ou n'enregistre pas le délai (`invalid`, `not_saved`), la liste revient à la valeur de la machine et
  « Délai non enregistré. » s'affiche en rouge sous la tête des archives, jusqu'au prochain choix. Machine hors ligne : la liste revient
  aussi à sa valeur, sans ligne, puisque le tableau affiche déjà « hors ligne ».

Repris tels quels : les états des cartes (« ✓ Livré », « Refusée », « Annulée »), « Chargement… », les erreurs du tableau
(hors ligne, trop ancien), le tiroir.

## Vidéo « What's up ? » (histoire, environ 25 s, sous-titres FR)

1. Le tableau, la colonne Livré pleine. « Les tâches livrées restent dans Livré »
2. Clic sur « Masquer les livrées » : la colonne disparaît, les trois autres s'élargissent. « Masquer les livrées retire maintenant
   toute la colonne »
3. Second clic, la colonne revient. « Après un jour, une tâche livrée part d'elle-même aux archives »
4. Clic sur « Archives » : les tâches par jour. « Archives : retrouve-les, rangées par jour »
5. Taper « hold » dans la recherche, ouvrir « Miniatures en tâche de fond » : le tiroir et son fil. « Cherche une tâche, ouvre-la :
   son fil, ses preuves, son historique »
6. Ouvrir « Archiver après » et choisir « 3 jours ». « Le délai se règle ici : 1 jour par défaut »

## Pour les devs (rien de visible en plus)

- Le délai remplace `DELIVERED_MS` du daemon ; il est réglé par machine et lu par chaque client. Valeur par défaut : 24 h.
- Les archives sont une lecture nouvelle, à la demande (à l'ouverture et sur « Plus anciennes ») : les chaînes finies avant le délai,
  les plus récentes d'abord, par pages de 50, avec le même calcul de carte que Livré. Nouveau champ ou message dans `@ledge/protocol`
  d'abord, optionnel ; un daemon plus ancien répond « trop ancien » et le bouton « Archives » affiche l'erreur habituelle du tableau.
- La recherche des archives porte sur ce qui est chargé (titre, mission, siège, raison).
- Le téléphone n'a pas de colonne Livré : il ne change pas.
