# Ledge Desktop — « Diviser en bas » (a group split downward)

**Status: approved by Guillaume on 2026-12-23, all (a)** (via pilot-lead): « ok pour la maquette il manque juste le drag d'une
fenetre qui permet le split horizontal ». The drag he asked for is §7 (scenes 6 and 7); it uses no new text.

Guillaume, 2026-12-23 13:23Z: « Dans ledge pour le moment quand on split la fenetre on peut faire q'un split vertical mais
j'aimerais pouvoir faire un split horizonatal ». Today a group splits only **to the right** (side by side). He wants the other
direction: **the new group below**, stacked. This sheet names directions by where the new group goes (« à droite », « en bas »),
never « vertical / horizontal », which people read both ways.

- Page: `ledge-split-down.html` (the real Desktop of this checkout, simulated daemon; scenes 1-7, dark/light, FR/EN).
- Sources: `split-down/` (`build.mjs` swaps the proposal into Desktop; `shots.mjs` makes the captures).
- What the model can do: dev-front's reading of `workspace/model.ts` and `ide/DockHost.tsx` (rows `78338a25` / `8acff300`).

## 1. Where to choose « en bas »

| Surface | Today | Proposed |
|---|---|---|
| Group's tab strip (scene 1) | `+`, then the split button « Diviser à droite (Ctrl+\\) » | a second button right after it, the same icon turned a quarter (its line across), tooltip « Diviser en bas » |
| Tab menu (scene 2) | « Diviser à droite · Ctrl \\ » | « Diviser en bas » right under it, same icon turned |
| Palette, `>` (scene 3) | « Diviser le groupe à droite » | « Diviser le groupe en bas » right under it |
| Shortcut | `Ctrl \` splits right | **none** for « en bas » (see question 2) |
| Detached window | no split | no split either way (one group there, unchanged) |

Captures: `ledge-split-down-boutons-*` (and `-boutons-zoom-*`), `-menu-*`, `-palette-*`.

## 2. Texts

| | FR | EN |
|---|---|---|
| Button tooltip, menu entry | Diviser en bas | Split down |
| Palette | Diviser le groupe en bas | Split the group down |
| Shortcut help (« Onglets et groupes »), if question 3 is (a) | Ctrl Alt ↑ / ↓ · Déplacer l'onglet vers le groupe du haut / du bas | Ctrl Alt ↑ / ↓ · Move the tab to the group above / below |

Today's texts do not change (« Diviser à droite », « Diviser le groupe à droite », `Ctrl \`).

## 3. The result

- « Diviser en bas » makes an **empty group below** the focused one, exactly as « Diviser à droite » makes one to its right today: it offers
  « Démarrer » and the Terminal / Changes of the session left, and takes the focus. Scene 4 shows it after a session was opened in it.
- The two groups share the column's height half and half; the **handle between them** drags up and down (dockview's own, as the
  handle between columns today). Sizes are not saved, as today.
- The bottom panel (Ctrl+J, terminals) stays under all the groups, as today.
- Closing a group: the one above or below takes its space.

Captures `ledge-split-down-resultat-*`.

## 4. Nesting (what the model allows)

Today a window's groups are **one row**: a flat list, no direction, no tree. dockview can draw any shape; the limit is Ledge's model.

- **Recommended, (a) one level:** each column may be split down. Scene 5: a column of two (Rex above Mila) and Ivo to its right;
  « Diviser à droite » from a stacked group adds a **column** to the right. What it cannot do: a right split **inside** a stacked
  group (two groups side by side above, one below them both). About 1-2 days. It keeps the workspace `version: 1`; an older Desktop
  or an older saved « Disposition » reads it as one row, without migration.
- **(b) a full grid** (as VS Code: any nesting). A workspace `version: 2`, every « right of » in the code rewritten, sizes worth
  saving. Several days.

Under (a):
- `Ctrl 1…9` follows reading order: columns left to right, top to bottom inside a column.
- `Ctrl Alt ← / →` moves the tab to the previous / next column (unchanged meaning).
- Linked groups follow their colour, not their place: unchanged.
- `Ctrl Alt ↑ / ↓` mirrors `← / →` (completion asked by dev-front, 2026-12-23, no new text): `↓` on the lowest group of a column
  opens a new group below it holding the tab, unless the tab is its group's only one (as `→` at the right end today); `↑` on the
  top group does nothing (as `←` at the left end).

Captures `ledge-split-down-colonnes-*`.

## 5. Questions for Guillaume — answered: all (a)

1. **The entry:** (a) a second button beside today's split, plus the tab menu and the palette; (b) one split button that opens a small
   menu « à droite / en bas ».
2. **A shortcut for « en bas »:** (a) none: `Ctrl ⇧ \` cannot be typed sensibly on AZERTY (`\` is AltGr+8 there), and `Ctrl Alt ↓`
   belongs with question 3; (b) `Ctrl ⇧ \` all the same (the key right of `ù` on AZERTY).
3. **Moving a tab up / down:** (a) `Ctrl Alt ↑ / ↓` moves the tab to the group above / below, as `← / →` do between columns (some Intel
   graphics drivers turn the screen on Ctrl Alt arrows, outside Ledge); (b) no such keys.
4. **Nesting:** (a) one level (columns, each split down), about 1-2 days; (b) a full grid, several days.

## 7. Dragging a tab to the bottom of a group (Guillaume's addition)

Today a drag already opens a group **to the right**, two ways, with no text of its own but « Déposer ici : nouveau groupe »:
- the group's **right part**: dockview's preview, the right half of the group outlined dashed, then a new group right of it
  (`arrivalOf`, `content` / `right`);
- the **« Déposer ici : nouveau groupe »** strip that appears at the dock's right end while a tab is dragged.

Proposed, the same for « en bas »:
- **A group's bottom part** (the lowest part of its content, dockview's own bottom zone) is accepted: the **bottom half of that group
  is outlined dashed** as the preview, exactly as the right half is today. Dropping there opens a **new group below it** holding the
  tab, focused. Scene 6: Mila dragged to the bottom of the only group → Rex above, Mila below.
- Same refusals as the right part: a group's only tab dropped on its own group; a detached window.
- **The one-level rule (a):** dropping on the bottom of a **lower** group adds one more group in **the same column**, below it (scene 7:
  Rex / Ivo / Mila stacked). Dropping on the **right** part of a stacked group opens a new **column** to the right of that column,
  as « Diviser à droite » does from there; nothing ever goes side by side inside a column.
- The top and left parts stay refused, as today (one way per direction, as the buttons).
- No bottom strip like « Déposer ici : nouveau groupe »: the bottom panel sits there; the right strip stays as it is.
- A terminal tile dragged from the bottom panel follows the same rules (the same `arrivalOf`).

Captures `ledge-split-down-glisser-*` (mid-drag, the preview) and `-glisser-pose-*` (after the drop); `-glisser-bas-*` and
`-glisser-bas-pose-*` for the lower group.

## 6. Other surfaces that split one way only (not in scope)

- Desktop's bottom panel: its terminals sit side by side in columns; « stack » puts a terminal as a tab in the same column, not one
  above the other.
- `ledge tui` has no split view at all (one screen at a time).
- Not changed by this proposal; say if you want them too.

## 8. What's up clip — story, approved by Guillaume on 2026-12-23 (« oui go », via pilot-lead)

Item `split-down`, in the next release's folder. About 20 seconds. Starts on a window with one group (Rex), the screen people know.

| Step | What happens | Caption FR | Caption EN |
|---|---|---|---|
| 1 | The pointer goes to the new button after today's split, clicks it; an empty group opens below | Clique « Diviser en bas » : un groupe s'ouvre en dessous | Click « Split down »: a group opens below |
| 2 | A click on Ivo in the sidebar opens it in the new group | Ouvre une session dedans : les deux se lisent l'une sous l'autre | Open a session in it: the two read one above the other |
| 3 | The handle between them is dragged up a little | Tire la poignée pour régler leurs hauteurs | Drag the handle to set their heights |
| 4 | Mila is opened as a tab above, then dragged to the bottom of Ivo's group; its bottom half is outlined | Ou glisse un onglet vers le bas d'un groupe | Or drag a tab to the bottom of a group |
| 5 | The drop: three groups stacked, Mila at the bottom | Lâche-le : il s'ouvre dans un nouveau groupe en dessous | Let go: it opens in a new group below |

Manifest item:
- FR: title « Divise un groupe vers le bas »; text « Le bouton à côté de « Diviser à droite », le menu de l'onglet ou la palette ouvrent un groupe en dessous. Tu peux aussi glisser un onglet vers le bas d'un groupe. »
- EN: title « Split a group down »; text « The button next to « Split right », the tab menu or the palette open a group below. You can also drag a tab to the bottom of a group. »
