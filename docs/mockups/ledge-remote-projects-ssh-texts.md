# Projets d'une autre machine par SSH : les messages qui nomment la bonne machine — complément de texte

**État : validé par Guillaume le 2026-12-22**, tels qu'écrits (« b », puis « ok pour ce que tu propose », lignes 05fc15b5 et
9ceac3aa, transmis par pilot-lead). Complément de `ledge-remote-projects.html` (#185), sans écran ni interaction
nouveaux : seuls des mots changent. Ligne de queue `qitem-20261222074554-17415e88272b4cd5` (dev-back), suite de la ligne
urgente de Guillaume 5321867b. Correctif : branche `fix/ssh-remote-projects`.

Aujourd'hui, trois messages accusent la mauvaise machine :
- la note sous l'arbre dit que le Ledge de la VM est trop ancien, alors que c'est parfois celui de ce PC ;
- dans la fenêtre d'un projet de la VM, l'échec d'un enregistrement parle du « daemon local », alors que c'est la VM qui est
  hors ligne ou trop ancienne.

Les deux bouts doivent avoir la version qui corrige SSH : si Desktop est à jour mais pas le daemon de ce PC (ou l'inverse),
les projets de la VM ne passent pas.

## 1. La note sous l'arbre

Même place, même titre, même style (`st-rnote warn`). Seul le texte change selon la machine en cause.

| Cas | FR | EN |
|---|---|---|
| Titre (inchangé) | Les projets de {m} ne s'affichent pas | {m}'s projects don't show |
| Le Ledge de la VM est trop ancien (inchangé) | Le Ledge de {m} est trop ancien. Mettez-le à jour. | {m}'s Ledge is too old. Update it. |
| **Le Ledge de ce PC est trop ancien** (nouveau, `outdated: 'local'`) | Le Ledge de ce PC est trop ancien pour les afficher. Mettez-le à jour. | This PC's Ledge is too old to show them. Update it. |

## 2. La fenêtre d'un projet de la VM (« Modifier (sur VM) »)

Le message d'échec, sous le formulaire, nomme la machine quand le projet vit sur une autre machine. Ceux de ce PC ne
changent pas.

| Cas | FR | EN |
|---|---|---|
| **La VM est hors ligne** (nouveau) | {m} est hors ligne : rien n'a changé. | {m} is offline: nothing changed. |
| **Le Ledge de la VM est trop ancien** (nouveau) | Le Ledge de {m} est trop ancien pour ses projets : mettez-le à jour. | {m}'s Ledge is too old for its projects: update it. |
| **Le Ledge de ce PC est trop ancien** (nouveau, `outdated: 'local'`) | Le Ledge de ce PC est trop ancien pour les projets de {m} : mettez-le à jour. | This PC's Ledge is too old for {m}'s projects: update it. |
| Pas de confirmation, refus (inchangés) | Le daemon n’a pas confirmé l’enregistrement. · Le daemon a refusé ce projet. | The daemon did not confirm the save. · The daemon refused this project. |

`{m}` est le nom de la machine tel que l'arbre l'affiche (par exemple « VM »). « Ce PC » est le vocabulaire déjà employé
dans ces écrans (« Masquer sur ce PC », « 1 masqué sur ce PC »).

## Pour dev-front

- La machine en cause se lit dans `fleet.remoteProjects().get(m).outdated` : `'local'` désigne ce PC, son absence désigne
  la VM.
- Clés proposées : `side.remote.outdated.bodyLocal` (sans argument) ; pour l'éditeur, une table `refusedRemote` (`offline`, `outdated`,
  `outdatedLocal`) à côté de `refused`.

## 3. La VM se déconnecte pendant qu'on modifie un de ses projets (complément du 2026-12-22)

**Validé par Guillaume le 2026-12-22 : (a)** (« a », transmis par pilot-lead).

Aujourd'hui (depuis #160), la fenêtre « Modifier (sur VM) » se ferme sans un mot quand la VM se déconnecte : la
modification en cours disparaît et peut sembler enregistrée.

**Proposition (a), recommandée, sans texte nouveau :**
- La fenêtre reste ouverte et garde ce qui a été tapé.
- Dès que la VM se déconnecte, la ligne approuvée au §2 s'affiche à la place des refus, près des boutons :
  « VM est hors ligne : rien n'a changé. » / « VM is offline: nothing changed. »
- « Enregistrer » reste cliquable : tant que la VM est hors ligne, un clic n'envoie rien et laisse la même ligne.
- Quand la VM revient, la ligne disparaît et « Enregistrer » enregistre normalement.
- Un enregistrement déjà parti quand le lien tombe garde le texte actuel « Le daemon n’a pas confirmé l’enregistrement. » :
  Ledge ne sait pas s'il est arrivé.
- « Annuler » et × ferment comme aujourd'hui, sans garder la modification.

**(b), écartée :** fermer la fenêtre avec un message « VM est hors ligne : rien n'a changé. ». La modification serait
perdue.

Captures : `ledge-remote-projects-ssh-offline-editor-{dark,light}-{fr,en}.png`. Le vrai Desktop de main avec la fenêtre
ouverte ; la ligne est ajoutée dans la page (`remote-projects-ssh-texts/offline-editor.spec.ts`). Le pied est montré tel
que l'app le dispose dans une fenêtre étroite, comme la capture de dev-front (c8) : seule la ligne est la proposition.

**Mise en page du pied (précision du 2026-12-22, question de dev-front) :** quand une ligne d'erreur s'affiche dans le pied
de la fenêtre d'un projet, l'aperçu (pastille, nom, dépôts) passe sur sa propre rangée, comme sur les captures, à toute
largeur. Sans ligne, le pied ne change pas. Cela vaut pour tous les refus de cette fenêtre : aujourd'hui, à 1280 px, la
ligne écrase l'aperçu (« 2 », « : »).
