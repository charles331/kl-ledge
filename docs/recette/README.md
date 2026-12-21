# Recettes

Une recette est un test fait à la main, sur la machine du propriétaire, avec une version installée de Ledge (Windows pour Desktop et l'encoche, WSL pour le daemon, un vrai téléphone pour la PWA) : ce que les tests automatiques ne voient pas.

Une note par passage, `docs/recette/<sujet>.md`, en français :

- la version ou le commit testé, et comment il a été installé ;
- les scénarios, en cases `[ ]` à cocher : comment provoquer la situation, ce qui doit se passer ;
- ce qui a été mesuré, ce qui a échoué, ce qui reste à voir.

Les captures restent en local, hors git, sauf celles qu'une PR cite.

| Recette | Sujet |
|---|---|
| [island.md](island.md) | L'île (devenue l'encoche de Desktop, ADR 0001) : guide de recette manuelle complet, écrit pour la v0.2.1 |
