# Raccourcis clavier : complément (questions de dev-front, 2026-12-02)

Ce document complète la maquette validée `ledge-shortcuts.html` (commit `324dc6d1`) sans rien y changer. Il répond à la
ligne `qitem-20261202185328-8a6f6d1294a5cddb` : deux états que la maquette ne montre pas, rencontrés en branchant
l'enregistreur de Réglages › Île sur l'enregistrement réel de l'île.

## 1. L'île ne répond pas à l'essai

**Comme l'état 7.** Au bout de 3 s sans réponse, le changement est abandonné. Une ligne rouge s'affiche sous la ligne du
raccourci (l'erreur de `Row`), l'enregistreur se referme sur l'ancienne combinaison, et rien n'est envoyé au daemon.

| | FR | EN |
|---|---|---|
| `settings.island.islandSilent(old)` | L’île n’a pas répondu : {old} reste actif. Réessayez dans un instant. | The island did not answer: {old} stays active. Try again in a moment. |

« Réessayez dans un instant » est ajouté, car le cas le plus probable est une île encore en train de charger. La ligne
disparaît au prochain essai, comme les autres erreurs de la ligne.

## 2. Une touche qu'aucun raccourci global ne peut prendre

**Refusée dans l'enregistreur, par un toast, comme « Ajoutez Ctrl, Alt ou ⊞ ».** L'enregistreur reste en écoute et rien
n'est enregistré. C'est le même genre de refus (la forme de la touche), donc il prend la même place. Le refus « sert déjà
à … » (état 6) reste sur la ligne, car il nomme un autre réglage.

| | FR | EN |
|---|---|---|
| `settings.island.keyNotGlobal` | Cette touche ne peut pas servir de raccourci dans tout Windows : choisissez une lettre, un chiffre ou une touche de fonction. | This key cannot be a shortcut across Windows: choose a letter, a digit or a function key. |
