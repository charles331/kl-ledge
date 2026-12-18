# Texte collé dans tes consignes : Desktop, téléphone, `ledge tui`

**Validée par Guillaume le 2026-12-18**, directement à design-ux après avoir ouvert les pages : « ok pour telephone et
TUI », puis « ok maquette » pour Desktop. La question du §6 n'a pas eu de réponse à part : la maquette est validée telle
que dessinée, donc les messages OpenRig restent comme aujourd'hui, selon la recommandation. Go de départ : « oui »,
2026-12-18 (ligne de l'opérateur 5f612b90).

## Le problème

Quand tu colles du texte dans Claude Code, Claude Code l'écrit dans sa transcription entre deux lignes
`<pasted_content id="…">` et `</pasted_content id="…">`. Ledge ne retire ces lignes que dans les messages OpenRig. Dans
une consigne à toi, elles s'affichent telles quelles dans la bulle, sur les trois écrans.

Une consigne qui commence par un collage donne aussi à la session le sujet `<pasted_content id="…">`. Ce sujet s'affiche
dans la barre latérale, le titre de l'onglet et la liste du téléphone.

## Où voir la maquette

- **Desktop** : `docs/mockups/ledge-pasted-text.html`. C'est le vrai Desktop de `main`, sur un daemon simulé dans la
  page ; seule la bulle de tes consignes est celle de la maquette. La barre du haut passe de Rex à Mila, du sombre au
  clair, du français à l'anglais.
- **Téléphone et TUI** : `docs/mockups/ledge-pasted-text-phone-tui.html`. Le téléphone est dessiné avec les vrais
  composants de l'app ; la TUI est un rendu de ses lignes, dans sa palette.
- **Captures** (`docs/mockups/`, sombre et clair) :

  | Écran | Captures |
  |---|---|
  | Desktop | `ledge-pasted-text-fil-*` (le fil entier), `-court-*`, `-long-*`, `-deplie-*`, `-plusieurs-*`, `-seul-*`, `-sujet-*` ; en anglais `-fil-dark-en`, `-long-dark-en` |
  | Téléphone | `ledge-pasted-text-tel-court-*`, `-tel-long-*`, `-tel-deplie-*`, `-tel-plusieurs-*`, `-tel-seul-*`, `-tel-coupe-*` ; en anglais `-tel-long-dark-en` |
  | TUI | `ledge-pasted-text-tui-court-*`, `-tui-fil-*`, `-tui-deplie-*` ; en anglais `-tui-fil-dark-en` |

Tous les textes d'exemple sont inventés.

## 1. Le bloc collé, sur les trois écrans

- **Ce que tu as tapé reste du texte normal**, à sa place, avant, entre ou après les collages.
- **Chaque collage devient un bloc à part dans ta bulle**, à sa place dans la consigne :
  - un libellé discret en tête, « Collé · 3 lignes », avec une petite icône de presse-papiers ;
  - le texte collé tel quel, en chasse fixe et un peu plus petit, ses retours à la ligne gardés. La chasse fixe dit « ceci
    est recopié, pas tapé » et garde l'alignement des journaux, du code et du JSON ;
  - sur Desktop et le téléphone, un fond et un filet plus calmes que la bulle ; dans la TUI, un filet « │ » à la couleur
    de « Vous ».
- **Le nombre de lignes** compte les lignes du collage, sans les lignes vides du début et de la fin.
- **Un long collage se replie** au-delà de 8 lignes ou de 800 caractères :
  - Desktop et téléphone : ses 5 premières lignes, la dernière en fondu, puis « Tout afficher ». Une fois déplié,
    « Replier ». On garde le début, car c'est le début d'un collage qui dit ce qu'il est.
  - TUI : ses 5 premières lignes, puis « … 29 lignes de plus · espace déplier ». Espace le déplie et le replie quand la
    consigne est sélectionnée, comme pour la sortie d'une commande shell.
- **Plusieurs collages dans une consigne** : un bloc chacun, chacun replié ou déplié pour son compte.
- **Une consigne qui n'est qu'un collage** : la bulle ne tient que le bloc.
- **Une consigne sans collage** ne change pas.
- **Rien d'autre n'est ajouté** : pas de bouton Copier, pas de couleur nouvelle.

## 2. Par écran

### Desktop

- La bulle garde sa couleur et sa place à droite. Elle prend la largeur de son plus long contenu, jusqu'aux 82 %
  d'aujourd'hui.
- Le bloc a un fond légèrement plus sombre que la bulle (plus clair en thème clair) et un filet fin.
- « Tout afficher » et « Replier » sont un bouton en pied de bloc, avec un chevron qui tourne en 0,15 s, sans animation si
  Windows les désactive.

### Téléphone

- Même bloc dans ta bulle, avec un bouton « Tout afficher » de 36 px de haut, facile à toucher.
- Une bulle qui contient un collage prend toute sa largeur (94 %), pour que le texte en chasse fixe garde de la place.
- **Un collage raccourci par le PC** : le PC n'envoie au téléphone que les 8 192 premiers caractères d'une consigne. Si la
  coupure tombe dans un collage :
  - le bloc va jusqu'à la coupure et se replie comme les autres ;
  - son libellé dit seulement « Collé », sans nombre de lignes, puisque le téléphone ne connaît pas la fin ;
  - « Message raccourci » suit la bulle, comme aujourd'hui (capture `tel-coupe`).
  - Si la coupure tombe avant la première ligne non vide du collage, le bloc garde le libellé « Collé » seul, sans texte ni
    bouton : ce n'est pas un collage vide, la suite est sur le PC. Il reste affiché même après des mots tapés, et « Message
    raccourci » suit la bulle (revue review-qa, 2026-12-18).

### `ledge tui`

- « Vous  hh:mm », puis tes mots, puis le collage :
  - « collé · N lignes » en tête de son filet ;
  - ses lignes **telles quelles**, sans mise en forme Markdown : un `#` ou un `*` collé reste un caractère ;
  - une ligne trop longue continue sous « ↪ », coupée à un espace.
- **La ligne d'un échange replié** remplace chaque collage par « [collé · N lignes] » :
  `▸ 09:56  Ce message sort au build du relais, tu vois d'où il vient ? [collé · 3 lignes] Je n'ai ri…`

## 3. Le sujet d'une session

La session prend son sujet dans les mots que tu as tapés dans ta première consigne. Si cette consigne n'est qu'un
collage, elle le prend dans la première ligne du collage. Les lignes `<pasted_content …>` n'en font jamais partie.
Capture `sujet-*` : Mila, dont la première consigne n'est qu'un collage, a pour sujet « Résumé de la réunion produit :
priorités de janvier ».

## 4. Les textes

| Où | Français | English |
|---|---|---|
| Libellé du bloc | Collé · 1 ligne / Collé · N lignes | Pasted · 1 line / Pasted · N lines |
| Libellé d'un collage raccourci (téléphone) | Collé | Pasted |
| Nom du bloc pour les lecteurs d'écran | Texte collé, N lignes | Pasted text, N lines |
| Nom d'un collage raccourci pour les lecteurs d'écran (téléphone) | Texte collé | Pasted text |
| Bouton, replié | Tout afficher | Show all |
| Bouton, déplié | Replier | Fold |
| TUI, en tête du filet | collé · N lignes | pasted · N lines |
| TUI, repli | … N lignes de plus · espace déplier | … N more lines · space unfolds |
| TUI, échange replié | [collé · N lignes] | [pasted · N lines] |

« Message raccourci » / « Message shortened » existe déjà sur le téléphone.

## 5. Ce qui ne change pas

- **Les messages OpenRig.** Ils arrivent eux aussi entre des lignes `<pasted_content …>`, parce qu'OpenRig les colle dans
  le terminal. Ledge les retire déjà et les affiche comme des messages OpenRig ; ce collage tient au transport, ce n'est
  pas toi qui as collé. Je recommande de ne pas leur donner le bloc (voir la question).
- **Les autres agents.** Je n'ai vu ces lignes que dans les transcriptions de Claude Code. Un agent qui ne marque pas ses
  collages de cette façon garde ses consignes comme aujourd'hui.
- **Le texte de présentation qu'OpenRig envoie à un siège au démarrage**, sans en-tête From/To, arrive lui aussi comme un
  collage. Il s'affichera dans une bulle « Vous » sous la forme d'un bloc « Collé · N lignes », replié. C'est exact, et
  plus lisible qu'aujourd'hui.

## 5 bis. Une consigne qui n'est qu'un collage vide (complément)

**Validé par Guillaume le 2026-12-18** : il a choisi le bloc « Collé · vide » (réponse « 1 a », transmise par l'opérateur au lead).

Cas rare, défensif : Claude Code écrirait un collage qui ne contient que des lignes blanches.
- **À côté de mots tapés**, le collage vide disparaît : seuls les mots s'affichent, sans bloc.
- **Si la consigne n'est que ce collage vide**, la bulle garde le bloc avec son libellé seul, « Collé · vide », sans
  contenu ni bouton. Dans la TUI : « Vous  hh:mm », puis le filet avec « collé · vide ». On voit qu'une consigne est partie
  et pourquoi elle n'a rien à montrer.
- La session ne tire pas de sujet de cette consigne.
- Textes : « Collé · vide » / « Pasted · empty » ; lecteurs d'écran « Texte collé, vide » / « Pasted text, empty » ; TUI
  « collé · vide » / « pasted · empty ».
- Captures : `ledge-pasted-text-vide-*` (Desktop), `-tel-vide-*`, `-tui-vide-*`.
- Écartés : aucune bulle (la réponse de l'agent arriverait sans ce qui l'a déclenchée) ; une bulle vide (on dirait un
  bug).

## 6. Question pour toi

1. **Les messages OpenRig** : leur collage est retiré sans rien montrer, comme aujourd'hui (**je le recommande**), ou leur
   texte prend aussi l'allure du bloc collé ? Je recommande de ne rien changer : ce n'est pas toi qui as collé, et la
   carte OpenRig dit déjà d'où vient le message.

## 7. Notes pour qui construira (dev)

- **Une seule règle, dans `@ledge/protocol`**, à côté de `parseRigPrompt` (`rigMessages.ts`) : un découpage du texte d'une
  consigne en parties « tapé » et « collé ». La maquette en donne une version, `docs/mockups/pasted-text/paste.ts`
  (`pastedParts`) :
  - une ligne d'ouverture ou de fermeture est seule sur sa ligne, une fois les espaces retirés ;
  - l'`id` ne distingue pas les collages : la même valeur revient pour tous les collages d'une session ;
  - une ouverture sans fermeture court jusqu'à la fin, et la partie porte `cut` ;
  - une fermeture sans ouverture est retirée ;
  - les lignes vides aux deux bouts de chaque partie sont retirées.
- **Aucun champ nouveau sur le fil** : chaque client découpe le texte qu'il reçoit déjà. Le daemon garde le texte brut.
  `parseRigPrompt` passe d'abord : une consigne qui contient une enveloppe OpenRig reste un message OpenRig.
- **Où brancher** :

  | Où | Fichier | Changement |
  |---|---|---|
  | Desktop | `apps/desktop/src/session/Thread.tsx` | remplacer `<p className="cw-bubble">{promptText}</p>`. La maquette remplace exactement cette ligne par `docs/mockups/pasted-text/PastedPrompt.tsx`, et son style est `pasted.css` |
  | Téléphone | `apps/mobile/src/screens/Thread.tsx` | le cas `me` de `Bubble` |
  | TUI | `packages/ledge/src/tui/model/thread.ts` | le cas `prompt` d'`itemLines`, rendu sans `markdownLines` pour les parties collées, et la ligne d'un échange replié |
  | Sujet | `cleanTopic` (`packages/protocol/src/topic.ts`), appelé par `withTopic` (`packages/ledge/src/daemon/state.ts`) | le sujet se prend sur `topicSource` de la maquette |

- **Seuils** : 8 lignes ou 800 caractères pour replier ; 5 lignes montrées une fois replié.
- **Autres lecteurs du texte de la consigne.** `taskOf` et les marqueurs Synapse (`markers.ts`) lisent aussi ce texte. Une
  balise `<pasted_content>` ne devrait pas les gêner, mais un test le confirmera.
