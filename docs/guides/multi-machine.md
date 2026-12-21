# Plusieurs machines dans Ledge

Design validé : une liste par projet, provenance discrète dans les sessions, sessions d'une machine masquées tant qu'elle est déconnectée. Le formulaire de lancement choisit la machine avant le dossier. (Le chat commun et son routage entre machines ont été retirés avec le chat, #40.)

## Architecture

- L'overlay possède une connexion par machine, des identités de session qualifiées et un inventaire distinct par connexion.
- Le daemon reste lié au loopback. Chaque connexion distante passe par le daemon local, qui exécute la commande applicative `ledge bridge` via SSH et échange uniquement des messages Ledge sur stdin/stdout. Il ne transfère aucun port TCP.
- Les lectures de documents et les commandes de session conservent leur machine d'origine. Un serveur indisponible ne déclenche jamais un repli silencieux vers le local.
- Les dépôts sont regroupés par origine Git normalisée quand elle existe ; sans origine commune prouvée, les chemins restent propres à chaque machine.
- Les projets appartiennent au daemon du PC (`~/.ledge/projects.json`) : les autres machines n'en envoient pas. Un projet range aussi les sessions des clones de ses dépôts sur les autres machines, reconnus par leur origine Git normalisée (`git@hôte:o/r` = `https://hôte/o/r`, casse ignorée) : Ledge les ajoute au projet comme « trouvés par leur origine » et les garde quand leur machine se déconnecte. Un fork (autre origine) ou un dossier sans origine n'est jamais rattaché tout seul. Chaque projet a un interrupteur pour couper ce rangement, et un clone peut en être exclu.
- La mise à jour automatique existante vise uniquement le daemon local. Les daemons distants se mettent à jour séparément.

## Connexion distante

Installer Node 22.13+, tmux et une version de Ledge avec `ledge bridge` sous le compte utilisateur du serveur, puis exécuter `ledge setup`. Le daemon local doit également disposer du transport SSH. Depuis le WSL utilisé par Ledge, vérifier une première fois l'accès et approuver la clé du serveur :

```sh
ssh dev-server 'bash -lc "command -v ledge"'
```

Dans **Réglages → Affichage → Machines → Ajouter une machine**, renseigner un nom et l'alias SSH. Répéter pour chaque serveur. Aucun nom de serveur n'est imposé, aucun mot de passe ou clé privée n'est stocké par le front. L'alias est résolu par la configuration SSH du compte WSL qui exécute le daemon local (identité et ProxyCommand inclus). L'accès doit fonctionner sans interaction : `BatchMode=yes` et `StrictHostKeyChecking=yes` sont imposés. Une erreur de connexion est affichée dans les réglages.

La liste des machines vit dans `~/.ledge/machines.json`, tenue par le daemon local et partagée par toutes les fenêtres Ledge ; la liste gardée par l'île dans le navigateur est remise au daemon au premier message `machines`, et seulement si la liste du daemon se réduit à `local` ; sinon, la liste du daemon l'emporte. Avec un daemon plus ancien que cette version, l'île garde sa propre liste dans le navigateur.

Une machine distante peut être **désactivée** sans être retirée (bouton « Désactiver » dans Réglages → Machines ; `"disabled": true` dans `machines.json`). Elle reste listée dans les réglages, mais Ledge ne s'y connecte plus : pas de tentative de reconnexion, pas de sessions affichées, absente des choix de lancement et du chat. « Activer » la reconnecte. La machine locale ne peut pas être désactivée.

`AllowTcpForwarding no` peut rester inchangé : le transport utilise une commande SSH distante autorisée, pas `ssh -L`/`-R`. Le daemon n'écoute jamais sur une interface publique.

L'overlay ouvre `/ssh/<alias>` sur le même WebSocket loopback que son daemon local. Les vérifications d'origine s'appliquent aussi à cet accès ; l'alias est validé, la commande distante est fixe, les trames sont validées et bornées. Les connexions distantes ne reçoivent jamais les broadcasts locaux. Une fermeture du front termine le processus SSH ; la reconnexion ne renvoie aucune commande en attente.

Maquette autonome, archivée avec le chat : `docs/archive/mockups/ledge-multi-machine-chat.html`. Les chemins affichés sont illustratifs.

## Sessions de plusieurs machines (#81)

Une session écrit à une session d'une autre machine par son adresse `<machine>:<nom>` : `ledge send VM:Otto "…"`, ou le
`SendMessage` de Claude vers `VM:Otto`, qui passe alors toujours par Ledge. Le destinataire répond à l'adresse qu'il lit
(`PC:Nova`). Spec : `docs/superpowers/specs/2026-12-02-cross-machine-sessions-design.md`.

- **Le lien.** Chaque daemon garde un lien vers chaque machine activée de sa liste : `ssh <alias> "bash -lc 'exec ledge bridge --peer'"`,
  qui ouvre `/peer` sur le daemon distant. Ce lien ne porte que des trames `peer.*` (jamais d'instantané ni de broadcast). Il se rouvre
  seul, de 2 s à 5 min d'attente. La machine déclarée répond par le même lien : rien à déclarer dans l'autre sens.
- **Mettre à jour chaque machine.** Une machine dont Ledge ne connaît pas `--peer` est vue « trop ancienne » (`ledge who` donne sa
  version) ; un Ledge à jour dont le daemon n'a pas redémarré, « daemon trop ancien : redémarre-le ».
- **Le nom de la machine.** Celui que donne `ledge who` (colonne MACHINE) : « Nom de cette machine » quand il est réglé
  (gardé dans `~/.ledge/peers.json`, pris aussitôt), sinon le nom d'hôte réduit à `[A-Za-z0-9._-]`. Le champ de Réglages ›
  Machines arrive au lot 3. Une machine déclarée est jointe par son libellé (s'il s'écrit ainsi et ne désigne rien d'autre), sinon
  par son id ; une machine qui a déclaré celle-ci, par son nom. `local:` désigne toujours cette machine.
- **Ce qui est garanti.** Un message pour une autre machine est écrit dans `~/.ledge/outbox.json` avant toute réponse. L'autre machine
  l'acquitte une fois gardé chez elle, et ignore un renvoi (`~/.ledge/peer-seen.json`). Il part au moins une fois. S'il n'y a pas de
  réponse, l'envoi dit `en attente`. Un message est jeté avec un avis à son auteur après 7 jours vers une machine déclarée, 30 jours
  vers une machine qui a déclaré celle-ci, ou au retrait de la machine.
- **Qui peut répondre (D4).** Une machine qui en a déclaré une autre lui fait confiance entière. Dans l'autre sens, une session ne
  peut écrire qu'à une session qui lui a écrit dans les 30 derniers jours. La règle est vérifiée des deux côtés, à l'heure où la
  réponse est écrite.
- **Identité.** Chaque daemon a un id fait une fois (`~/.ledge/daemon-id`). Le premier qui répond sur une entrée y est épinglé
  (`peers.json`). Si un autre daemon répond ensuite, les envois sont bloqués et `ledge who` montre « a changé d'identité ». Tant
  que Réglages › Machines n'offre pas le choix (lot 3), en sortir demande de retirer puis de rajouter la machine. Les messages en
  attente sont alors jetés, avec un avis à leurs auteurs.
- **Ce qui s'affiche.** `ledge who` ajoute la colonne MACHINE, les sessions des autres machines par leur adresse, et une ligne par
  machine sans liste fraîche. `ledge who --json` reste local (chaque ligne gagne `address` et `machine`) ; `--all-machines` ajoute
  les autres. Jusqu'au lot 3, les cartes de Desktop, du téléphone et de la TUI montrent l'adresse brute (`PC:Nova`).

## Vérification prévue

Connexions simultanées avec IDs identiques, déconnexion/reconnexion isolée, commandes envoyées à une seule machine, absence de repli implicite, séparation des dossiers et documents, puis contrôles de typage, tests et build.
