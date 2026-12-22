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
| Pas de confirmation, refus (inchangés) | Le daemon n'a pas confirmé ce changement. · Le daemon a refusé ce changement. Rien n'a changé. | The daemon did not confirm this change. · The daemon refused this change. Nothing changed. |

`{m}` est le nom de la machine tel que l'arbre l'affiche (par exemple « VM »). « Ce PC » est le vocabulaire déjà employé
dans ces écrans (« Masquer sur ce PC », « 1 masqué sur ce PC »).

## Pour dev-front

- La machine en cause se lit dans `fleet.remoteProjects().get(m).outdated` : `'local'` désigne ce PC, son absence désigne
  la VM.
- Clés proposées : `side.remote.outdated.bodyLocal` (sans argument) ; pour l'éditeur, une table `refusedRemote` (`offline`, `outdated`,
  `outdatedLocal`) à côté de `refused`.
