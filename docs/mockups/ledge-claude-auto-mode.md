# « Oui, et passer en mode auto » dans les demandes de Claude — maquette

**État : validée par Guillaume le 2026-12-21** (« ok pour les deux maquette 1. a 2. a 3. a », transmis par l'opérateur) :
le choix n'apparaît que si le dialogue le propose, à côté de « Toujours », et l'île reste inchangée. Ligne de queue `qitem-20261221075902-d00e035bfd8e4803`, branche `design/claude-auto-mode`
(depuis origin/main b1bd2162).

Pages :
- `ledge-claude-auto-mode.html` : le vrai Desktop sur un daemon simulé, avec trois sessions (Rex, Mila, Ivo) ;
- `ledge-claude-auto-mode-phone-tui.html` : le téléphone (vrais composants de l'app) et `ledge tui`.

Toutes les pages et captures existent en sombre et en clair, en français, et quelques-unes en anglais.

## 1. Ce que Claude Code propose vraiment

Relevé sur Claude Code 2.1.353, lancé en mode « demander » (`--permission-mode default`) dans un dossier jetable. Rien n'a
été approuvé.

| Demande | Options du dialogue |
|---|---|
| Une commande (Bash) | 1. Yes · 2. Yes, and always allow access to `<dossier>` from this project · **3. Yes, and switch to auto mode** (« auto mode handles these prompts for you ») · 4. No |
| Créer ou modifier un fichier (Write, Edit) | 1. Yes · 2. Yes, and switch to accept edits (…) for this session · 3. No — **pas de mode auto** |
| Un plan | « Approuver en mode automatique » existe déjà dans Ledge : inchangé |

Aujourd'hui, Ledge ne choisit jamais la ligne du mode auto sur une demande d'autorisation : « Toujours » prend l'autre ligne
(`alwaysOption` dans `packages/ledge/src/adapters/claude.ts` l'écarte exprès).

**Les autres harnais n'ont pas d'équivalent à proposer :**
- Codex : seulement « don't ask again for commands that start with … », déjà le « Toujours » de Ledge ;
- Cursor : « Run Everything (shift+tab) » ouvre tout, sans le contrôle du mode auto de Claude ; Ledge ne l'envoie jamais et
  je recommande de continuer ainsi ;
- Antigravity (agy) : son mode auto se choisit par shift+tab hors de tout dialogue, pas en répondant à une demande ;
- OMP : répond par son propre protocole et n'a pas de mode.

Le nouveau choix concerne donc **Claude seul**.

## 2. Proposition

- **Quand :** seulement quand le dialogue à l'écran propose la ligne « switch to auto mode ». Une demande de fichier n'en a pas,
  et une version de Claude sans mode auto non plus : rien ne change alors.
- **Où :** à côté de « Toujours », après lui. Il ne le remplace pas : « Toujours » reste le choix étroit (une règle pour ce
  dossier), le mode auto le choix large (toute la session).
- **Ce qu'il dit :** le bouton s'appelle « Autoriser et passer en mode auto ». Une ligne, toujours visible avec lui, dit que
  **toute la session** passe en mode auto, que Claude Code décidera seul des demandes suivantes, commandes comprises, et que
  Ledge ne les présentera plus. Le mode auto n'est pas une permission de plus, mais un changement de session : on ne le cache pas
  dans une infobulle.
- **Pas de confirmation :** comme « Toujours », un seul geste. La ligne visible suffit à prévenir.
- **Pas de raccourci clavier sur Desktop et le téléphone :** Y et N ne changent pas. Dans la TUI, la touche `M` (voir §2.4).

### 2.1 Desktop

- Rex demande une commande dont le dialogue propose le mode auto. La carte affiche Autoriser `Y`, Refuser `N`,
  « Toujours autoriser dans ce projet », puis « Autoriser et passer en mode auto » avec une petite jauge à la couleur de la
  demande. Dessous, une ligne discrète : « Mode auto : Claude Code décidera seul des prochaines demandes de Rex, commandes
  comprises. Ledge ne vous les présentera plus. » L'infobulle du bouton répète la phrase complète.
  Captures : `-rex-*`, `-carte-*` (zoom), `-carte-dark-en`.
- Mila demande à créer un fichier : son dialogue n'a pas de mode auto, la carte reste celle d'aujourd'hui.
  Capture : `-mila-carte-*`.
- Ivo a choisi le mode auto : dans le fil, sa décision se lit « Autorisé · mode auto ». Les commandes suivantes passent sans
  demande. Si le mode auto refuse quelque chose, Ledge l'affiche comme aujourd'hui (« Le mode auto a refusé · … »).
  Captures : `-ivo-*`, `-ivo-fil-*` (zoom), `-ivo-fil-dark-en`.

### 2.2 L'île

**Inchangée.** L'île n'offre aujourd'hui qu'Autoriser et Refuser, pas même « Toujours ». Un choix qui change toute la session
se fait dans Desktop, le téléphone ou la TUI, où la ligne d'explication tient. Pas de capture : rien ne change. C'est la
question 3 du §6.

### 2.3 Le téléphone

- **Écran de la demande :** sous Refuser / Autoriser, « Toujours dans ce projet » puis « Autoriser et passer en mode auto »,
  chacun sur toute la largeur. Sous les boutons, la ligne de « Toujours » d'aujourd'hui, puis celle du mode auto, en entier :
  « Autorise cette demande et passe toute la session de Rex en mode auto : Claude Code décidera seul des demandes suivantes.
  Ledge ne te les présentera plus. »
  Captures : `-tel-rex-*`, `-tel-rex-dark-en`.
- **Sans mode auto (fichier) :** inchangé. Capture : `-tel-mila-*`.
- **Après le choix :** l'écran « Demande traitée » d'aujourd'hui, avec une ligne de plus : « Rex est maintenant en mode
  auto : Claude Code décidera seul de ses prochaines demandes, qui ne passeront plus par Ledge. »
  Capture : `-tel-fait-*`.
- **Écran large (tablette, téléphone à plat) :** le bouton suit « Toujours… » sur la rangée, et sa ligne suit celle de
  « Toujours ». Il passe à la ligne si la rangée est pleine. Capture : `-tel-large-*`.
- **Une demande à fort impact,** qui se confirme sur le PC, ne montre ni « Toujours » ni le mode auto, comme aujourd'hui.
- **La vérification de l'appareil** (complément du 2026-12-21, sans texte nouveau). Le PC exige la vérification de l'appareil
  (Face ID, empreinte, code, la même que pour un accord à fort impact) pour passer en mode auto, quel que soit le risque de la
  demande. Le bouton reste un seul geste : le toucher ouvre directement la vérification du téléphone, sans carte Ledge en plus.
  - La vérification se prépare à l'ouverture de l'écran, comme pour un accord à fort impact ; le bouton est désactivé pendant
    ce temps, bien moins d'une seconde.
  - Les échecs affichent sous les boutons les textes qui existent déjà : « Vérification annulée. Rien n'a été envoyé. »,
    « La vérification de l'appareil n'a pas abouti. Rien n'a été envoyé. Réessaie. », « La vérification a expiré.
    Recommence. » (une nouvelle se prépare au toucher suivant).
  - Un téléphone qui ne peut pas signer (pas de passkey, pas de vérification intégrée, ou un PC qui ne vérifie pas l'appareil)
    n'affiche ni le bouton ni sa ligne : on passe alors en mode auto depuis Desktop ou la TUI.
  - Desktop et la TUI ne changent pas.
- **Un téléphone en portrait trop court** (complément du 2026-12-21, sans texte nouveau). Avec le mode auto, le bas de l'écran
  (boutons, lignes, « Voir le fil », la phrase d'aide) fait environ 387 px ; sur un iPhone 13 dans Safari (664 px visibles), il
  ne laissait que la carte de la session au-dessus, et la commande était hors de l'écran.
  - Règle : quand ce bas d'écran prendrait plus de la moitié de la hauteur visible, il n'est plus fixé en bas ; tout l'écran
    défile d'un bloc, dans l'ordre de la maquette (session, « Ton accord », titre, commande, branche et heure, Refuser /
    Autoriser, « Toujours », le mode auto, leurs lignes, « Voir le fil », la phrase d'aide). L'écran s'ouvre en haut.
  - Sur un iPhone 13, le premier écran montre la commande et Refuser / Autoriser ; « Toujours », le mode auto et leurs lignes
    sont juste en dessous.
  - La règle dépend de la hauteur du bas d'écran, pas de la longueur de la commande : la mise en page ne change pas d'une
    demande à l'autre sur un même téléphone.
  - Ailleurs (téléphones plus hauts, iPad, téléphone couché qui a déjà sa règle), rien ne change.

### 2.4 `ledge tui`

- Dans la boîte de la demande, après « Toujours `A` » : « Mode auto `M` ». Une ligne discrète sous les touches :
  « M : Claude Code décidera seul des prochaines demandes de Rex, commandes comprises. Ledge ne les verra plus. »
  La barre du bas passe de « y n A répondre » à « y n A M répondre ».
  Captures : `-tui-rex-*`, `-tui-rex-dark-en`.
- `M` majuscule, comme `A` : `m` minuscule reste « modèle ». Sans mode auto dans le dialogue, il n'y a ni bouton, ni ligne,
  ni `M`. Un `M` sans offre affiche un message comme `A` aujourd'hui : « Rex ne propose pas le mode auto ici. »
- Après `M` : le message « ✓ Rex : autorisé, session en mode auto » ; dans le fil, la décision se lit
  « → autorisé · mode auto ». Capture : `-tui-apres-*`.

## 3. Textes

| Où | Français | English |
|---|---|---|
| Bouton (Desktop, téléphone) | Autoriser et passer en mode auto | Allow and switch to auto mode |
| Bouton TUI | Mode auto `M` | Auto mode `M` |
| Ligne sous les boutons (Desktop) | Mode auto : Claude Code décidera seul des prochaines demandes de {nom}, commandes comprises. Ledge ne vous les présentera plus. | Auto mode: Claude Code will decide {name}’s next requests on its own, commands included. Ledge will no longer show them to you. |
| Infobulle du bouton (Desktop) | Autorise cette demande et passe toute la session de {nom} en mode auto : Claude Code décidera seul des demandes suivantes, commandes comprises. Ledge ne vous les présentera plus. | Allows this request and switches {name}’s whole session to auto mode: Claude Code will decide the next requests on its own, commands included. Ledge will no longer show them to you. |
| Ligne sous les boutons (téléphone) | Autorise cette demande et passe toute la session de {nom} en mode auto : Claude Code décidera seul des demandes suivantes. Ledge ne te les présentera plus. | Allows this request and switches {name}’s whole session to auto mode: Claude Code will decide the next requests on its own. Ledge will no longer show them to you. |
| Après le choix (téléphone) | {nom} est maintenant en mode auto : Claude Code décidera seul de ses prochaines demandes, qui ne passeront plus par Ledge. | {name} is now in auto mode: Claude Code will decide its next requests on its own; they will no longer go through Ledge. |
| Ligne TUI | M : Claude Code décidera seul des prochaines demandes de {nom}, commandes comprises. Ledge ne les verra plus. | M: Claude Code will decide {name}’s next requests on its own, commands included. Ledge will no longer see them. |
| `M` sans offre (TUI) | {nom} ne propose pas le mode auto ici. | {name} does not offer auto mode here. |
| Décision dans le fil (Desktop) | Autorisé · mode auto | Allowed · auto mode |
| Décision dans le fil (TUI) | → autorisé · mode auto | → allowed · auto mode |
| Message TUI | ✓ {nom} : autorisé, session en mode auto | ✓ {name}: allowed, session in auto mode |

Les textes d'exemple (sessions, commandes, branches) sont inventés.

## 4. Pour l'équipe (technique, sans effet visible de plus)

- **L'offre vient du dialogue lu à l'écran.** L'adaptateur Claude pose un champ facultatif sur la demande (par exemple
  `autoMode: true`) quand le dialogue a la ligne « switch to auto mode ». Desktop, le téléphone et la TUI n'affichent le
  choix que s'il est là. Une demande venue du hook seul, sans dialogue lu, ne l'a pas.
- **Une nouvelle décision.** Un front plus récent qu'un daemon ne doit pas pouvoir l'envoyer à un daemon qui ne la connaît
  pas : c'est le champ ci-dessus, posé par le seul daemon qui sait la taper, qui fait apparaître le bouton. Le daemon tape le
  chiffre de la ligne lue à l'écran (comme `alwaysOption`) et vérifie que la ligne est toujours là.
- **Dans le fil,** garder `decision: 'accept'` avec un champ facultatif nouveau (par exemple `toAuto: true`) plutôt qu'une
  valeur de plus dans l'énumération : un Desktop plus ancien refuserait le message entier (le schéma est strict à la
  réception). Un ancien lecteur lit alors simplement « Autorisé ».
- **La maquette marque cette décision autrement** (par le champ `reason`), seulement parce que le schéma d'aujourd'hui efface
  un champ inconnu. Ce n'est pas à reprendre.

## 5. Hors de cette maquette

- Comment sortir du mode auto (shift+tab dans le terminal, ou relancer la session avec une autre posture). Ledge n'affiche
  pas aujourd'hui le mode en cours d'une session ; ce serait une autre maquette, si Guillaume le veut.
- Le plan : « Approuver en mode automatique » existe et ne change pas.

## 6. Questions pour Guillaume — tranchées le 2026-12-21 : 1 a, 2 a, 3 a

1. **Quand montrer le choix ?** (a) seulement quand le dialogue de Claude le propose (recommandé : jamais un bouton qui ne
   peut rien faire) ; (b) toujours pour Claude.
2. **À côté de « Toujours » ou à sa place ?** (a) à côté, après lui (recommandé : ce sont deux choix différents, l'un pour un
   dossier, l'autre pour toute la session) ; (b) à sa place.
3. **L'île ?** (a) inchangée, Autoriser et Refuser seulement (recommandé : elle n'a pas « Toujours » non plus, et la ligne
   d'explication n'y tient pas) ; (b) l'ajouter. Si (b), je dessine l'île.
