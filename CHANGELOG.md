# Changelog

Newest first. `pnpm version:set <x.y.z>` adds a section from the Conventional Commit subjects since the last final tag; edit it in the `chore: release` pull request if a line needs it. The release's notes and Ledge Desktop's « Quoi de neuf » come from this file.

Releases up to 0.80.0: see https://github.com/kl-ledge/ledge/releases.

## 0.81.1 - 2026-12-21

La 0.81.0 n'a jamais été publiée (sa publication a échoué) : ses nouveautés arrivent avec cette version.

### Nouveautés

- **Chaque décision devient une carte dans le fil.** Elle dit ce qui a été autorisé ou refusé, s'il s'agit d'une commande ou d'une modification, d'où vient la réponse (ce PC ou ton téléphone) et jusqu'où elle vaut. Un refus garde ta note, et « Voir le résultat » te mène à l'action qui a tourné. Une demande à laquelle tu as répondu dans le terminal a sa carte grise.
- **Le mode de l'agent s'affiche au pied du champ de réponse** : Manuel, Modifications auto, Plan ou Auto. « Sans contrôle » et « Sans demande » s'affichent aussi, en lecture seule.
- **Change le mode d'une session Claude Code depuis Ledge.** Clique le mode et choisis : le terminal suit, et le fil garde une ligne datée. Le mode Auto demande d'abord ta confirmation. Si le changement s'arrête en route, Ledge dit où et pourquoi.
- **Les projets d'une autre machine apparaissent sur le PC.** Les projets créés dans le Ledge de ta VM s'affichent dans l'arbre, marqués de leur machine. D'un clic droit, tu les modifies, les reprends sur ce PC ou les masques.
- **Un même dépôt sur deux machines, un seul projet.** Ledge reconnaît les copies d'un dépôt à leur origine Git et range leurs sessions ensemble ; « Réunir » rassemble le projet de la VM et celui du PC quand ils suivent le même dépôt.
- **Les sous-agents actifs restent au-dessus du champ de saisie.** Un clic sur une ligne ouvre son fil dans le volet latéral, sans quitter la session.
- **OpenRig : Ledge peut remplacer le kernel.** Depuis OpenRig › Rigs, « Remplacer le kernel » met un seul coordinateur, Ledge, à la place de Max et de ses sièges. Tu le règles et tu lui écris depuis Ledge ; « Revenir au kernel » défait tout. Le TUI et le téléphone l'affichent sous le nom « Coordination ».

### Améliorations

- **Mise à jour de Ledge Desktop** : la nouvelle version est téléchargée et vérifiée en arrière-plan, et « Installer » n'apparaît qu'une fois qu'elle est prête. Rien ne s'installe sans ton clic.

### Corrections

- L'île prend le thème de Desktop, et Ctrl Alt T change les deux.

## 0.81.0 - 2026-12-21

Jamais publiée : sa publication a échoué. Ses nouveautés sont dans la 0.81.1.
