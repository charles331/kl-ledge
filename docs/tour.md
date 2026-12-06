# Ledge, a tour

Ledge follows the coding agents you start from WSL2 with `ledge claude`, or from Ledge Desktop, and tells you when one needs you. On Windows it is two things in one app: Ledge Desktop, the main window, and the island at the top of the screen. Nothing shows there at rest; when an agent needs you, the island comes out of the top edge with its request, and you answer from there or open the session in Ledge Desktop.

All captures below are the real app, in French (its default language, English is one toggle away), running against simulated sessions. Dark theme "Signal" unless noted; the light theme is "Galet".

## Ledge Desktop

Ledge Desktop is the main window, a workspace in the manner of VS Code: an activity bar on the left (« Projets », « Rigs », « MR et PR », « Routines », « Tâches », then the atelier and the settings, which open as tabs), the sidebar it drives, groups of tabs side by side (a session, an OpenRig seat, a merge or pull request, a rig, the atelier) and a bottom panel of terminals. A tab dragged out of the window opens in a window of its own. What waits for you shows where you answer it: a session's request on its row and tab, OpenRig's asks in a « Demandes » block at the top of Rigs, a decision a session puts to you in « Tâches » (`Ctrl+/`). There is no chat with Ledge any more (#40).

The atelier, a tab, gives each project a table: the agents sit around it, their topics lie on it as sheets, their subagents stand at the ends. When an agent writes to another, a bubble opens over the sender and a dotted line runs to the receiver's seat.

<p>
  <img src="screens/desktop-atelier-dark.png" alt="The IDE on its Atelier tab: the Projects view on the left, Ledge and Website tables with eight agents, Otto writing to Nova" width="720">
  <img src="screens/desktop-atelier-light.png" alt="The same atelier in light theme" width="720">
</p>

A session opens in a tab, on its thread: each exchange folds into one line, the current one shows its actions, and a request waiting for you is pinned above the reply field, with « Toujours autoriser dans ce projet » beside Autoriser and Refuser.

<p>
  <img src="screens/desktop-session-dark.png" alt="Otto's session in a tab beside the Atelier, npm test waiting for approval" width="720">
  <img src="screens/desktop-session-light.png" alt="The same session in light theme" width="720">
</p>

`N` opens « Nouvelle session »: the project, where to work (a new branch in a worktree, or the project's folder), the agent and its model, the permissions, the first message, and where the tab opens.

<img src="screens/desktop-launch-dark.png" alt="New session: project Ledge on main, Claude Code, Codex, Cursor Agent or OMP, default model, first message, opened in the active group" width="720">

The sections below are the island, at the top of the screen.

## The island

Nothing is on screen at rest. When something needs you, a small pill (72 × 36 px) comes out of the top edge and stops 8 px under it, with the agent's logo (Ledge's own on Ledge's cards) and the sign of what happened; then it opens into a card 420 px wide. When the card is done, the island closes back to the pill and leaves, or opens again at once on the next card if another one waits. Under reduced motion it fades in already open and fades out. The island speaks to you with « tu ».

<p>
  <img src="screens/island-permission-dark.png" alt="The island open on a request: « Ton accord », Pim veut exécuter une commande, pnpm up --latest && pnpm test, Autoriser, Refuser, Ouvrir dans Ledge, Plus tard" width="468">
  <img src="screens/island-permission-light.png" alt="The same card in light theme" width="468">
</p>

**What a card shows.** A badge, who it is about, the project and the branch, then:

- « Ton accord »: the agent « veut exécuter une commande », with the command and its tool. « Autoriser » (`Y`) or « Refuser » (`N`).
- « Une question »: the agent « te pose une question », with its proposed answers (`1` to `9`), or « Ou répondre en quelques mots… » and « Répondre ». A few words of your own reach Claude Code, and OMP when its dialog asks for text; Codex and Cursor Agent take only one of the proposed answers, and the daemon refuses free text for them: pick an option, or answer in the terminal.
- « Plan à approuver » and « À relire » (changes to review): these are read in Ledge Desktop, with « Relire dans Ledge ».
- « Terminé » and « Erreur »: a session that finished its turn, with the start of its reply, or that stopped on an error, with its message.
- Ledge's own cards: « Question d'un rig » (a rig's question, answered on the island with its proposed answers, or « Répondre dans Ledge »), « Décision » (someone « te demande une décision », « Voir »), « Routine » (a routine to approve, « Activer » or « Refuser », or one that could not run, « Relancer ») and « Hors ligne » (« Une machine est hors ligne », « Reconnexion automatique », « Ouvrir les machines dans Ledge »).

A request also opens in Ledge Desktop with `O` (« Ouvrir dans Ledge », « Répondre dans Ledge » on a rig's question, « Voir » on a decision) and has « Plus tard » (`Esc`), which reads « Plus tard, suivante » when another card waits; « +2 autres » counts what waits behind the card shown.

<p>
  <img src="screens/island-question-dark.png" alt="« Une question »: Bix asks which migration to run, two proposed answers, a field to answer in a few words, Répondre" width="468">
  <img src="screens/island-ledge-rig-dark.png" alt="« Question d'un rig »: pilot-lead asks whether to ship 0.62 tonight or wait for Codex's review, with Répondre dans Ledge and Plus tard" width="468">
  <img src="screens/island-finished-dark.png" alt="« Terminé »: Otto finished, with the start of its reply and the ring of the 6 s notice around the logo" width="468">
</p>

**After your answer.** The card says « Envoyé, en attente du terminal » until the daemon confirms the agent took it, then « Reçu » for 900 ms, and the island closes. If the terminal did not take it, the card says why and its buttons come back. No timer ever decides that an answer went through.

<img src="screens/island-sent-dark.png" alt="The permission card after Autoriser: its buttons locked, « Envoyé, en attente du terminal »" width="468">

**Requests and notices.** A request waits for you: it stays until you answer it, set it aside with « Plus tard », or it is answered elsewhere. « Terminé », « Erreur » and « Hors ligne » are notices: they stay 6 s, a ring around the logo counting down, held while the pointer is on the island or the focus inside it; `Esc` dismisses one, a click opens it in Ledge Desktop. Requests always come before notices, the oldest first. A request set aside does not come back by itself: « Rouvrir la plus ancienne demande » (`Ctrl+Alt+L`, or the combination set in Settings › Île › « Raccourci pour rouvrir une demande »), from anywhere in Windows, reopens the oldest request still waiting, set aside or not, and gives the island the keyboard until it leaves. Nothing else on the island takes your focus: you keep typing where you were.

**When it stays quiet.** During « Ne pas déranger » (Ledge Desktop, or `D` on an open card), nothing opens and notices are dropped; requests wait in line, and the oldest opens when it ends (the reopen shortcut still opens one). `D` folds the island; turn « Ne pas déranger » off from the title bar's bell or the notification area icon. A session started without Ledge is read-only: its card says « Lecture seule : lancée sans Ledge, réponds dans son terminal ». Without the daemon the card says « Hors connexion : reconnexion au daemon ». With « Autoriser et répondre depuis l'île » off, a session's request is answered in Ledge Desktop only (« Ouvrir dans Ledge »); a rig's question and a routine keep their buttons on the island.

The island's window takes the mouse only over the island itself: every other click goes through to the windows beneath.

## Starting a session

The island has no form of its own: `Ctrl+Alt+N`, from anywhere, opens « Nouvelle session » in Ledge Desktop (see above).

## Answering in Ledge Desktop

Everything the island no longer shows lives in Ledge Desktop: a session's thread, its request pinned above the reply field, its terminal, its subagents (see « Ledge Desktop » above). « Ouvrir dans Ledge » on a card opens the session there.

A session started with plain `claude`, without the launcher, is still visible through its hooks, read-only.

## In a terminal

`ledge tui` is the same Ledge in a terminal: a WSL tab, a server over SSH, a tmux pane. The projects by branch take the left column, a session that waits marked in its row; the selected session's card has its request and the keys that answer it, with the last lines of its terminal under it (a 100-column terminal, the sessions simulated). `y` allows, `n` denies, digits pick a question's option, `↵` opens the thread, `a` puts the terminal on the session's pane and comes back when tmux detaches. `tab` jumps to the next session that waits, `+` starts a session, `,` opens the settings (French or English); a decision a session puts to you is answered on its Session screen with `D`.

```text
 ◖ ledge  4 sessions · 1 machine · 2 t’attendent                                            Local ●
╭─ PROJETS ────────────────────────────────╮╭─ OTTO · CÂBLER LA LISTE DES SESSIONS ────────────────╮
│ ■ Ledge 3 sessions                       ││ ◆ Votre accord  Claude Code · opus · high · Local ·… │
│   ⎇ release/LEDGE-42-v0.5.0              ││   ↳ Explore · Lire le code                           │
│ ▌  ◆ Otto   Câbler la… Votre accord +1   ││                                                      │
│   ⎇ fix/LEDGE-42-ssh-reconnect           ││ Veut exécuter : npm test  Bash                       │
│    ● Nova   Reconnexi… Au travail        ││                                                      │
│   ⎇ docs/protocol                        ││  Autoriser y    Refuser n    Toujours A              │
│    ○ Bix    Documente… Disponible        ││  Refuser en expliquant r                             │
│ ■ Website 1 session                      │╰──────────────────────────────────────────────────────╯
│   ⎇ feat/WEB-18-homepage                 │╭─ TERMINAL · LEDGE-OTTO ──────────────────────────────╮
│    ? Luna   Nouvelle … Une question      ││   ✓ Read src/App.tsx                                 │
│                                          ││   ✓ Edit src/App.tsx  +12 −3                         │
│                                          ││   ✗ npm test  2 échecs                               │
│                                          ││                                                      │
│                                          ││   Je relance les tests après correction.             │
│                                          ││                                                      │
│                                          │╰──────────────────────────────────────────────────────╯
│                                          │╭─ ÉCHANGES ───────────────────────────────────────────╮
│                                          ││ 16:42 Otto → Nova  Les tests passent, tu peux rebas… │
│                                          ││                                                      │
│                                          ││                                                      │
╰──────────────────────────────────────────╯╰──────────────────────────────────────────────────────╯
  j k  naviguer   ↵  ouvrir   tab  suivante en attente   y n  répondre   a  attacher (tmux)
```

## Settings

The island has no settings of its own: they live in Ledge Desktop's Settings (`Ctrl+,`), whose sections are Général, Espace de travail, Apparence, Île, Notifications, Sons, Machines, Accès mobile, Projets, Notes, Raccourcis clavier and À propos. Île holds what concerns the island: « Afficher l'île », an « Aperçu de l'île », « Écran », « Position de l'île » (À gauche, Centre or À droite), « Taille de l'île » (Auto, then 100 % to 200 %), and under « Ce que fait l'île », « Autoriser et répondre depuis l'île », « Avis quand un agent a terminé » (the 6 s « Terminé » card) and « Raccourci pour rouvrir une demande ». Apparence has the theme (Galet or Signal), the interface scale and reduced motion; Notifications, do-not-disturb and what happens when an agent finishes.

**Shortcuts.** Raccourcis clavier lists, « Partout dans Windows », « Rouvrir la plus ancienne demande » (set in Île: a new combination applies at once), « Nouvelle session » (`Ctrl+Alt+N`) and « Thème de l'île, clair ou sombre » (`Ctrl+Alt+T`, the island's theme only); Ledge reserves these combinations across Windows, so other apps no longer receive them. « Dans l'île », on an open card that has the focus: `Y` / `N`, `1`…`9`, `O`, `D` (« Activer Ne pas déranger ») and `Échap`. A combination Ledge already uses, or that Windows or another app already holds, is refused when you set it; one taken at startup shows « Inactif » on its row, with a dot on the section.

**Sounds.** Eight short synthesised cues, one family: asks rise or knock, results fall, your own decisions tick. Settings › Sounds has the switch, the volume with a Test button, one checkbox per category, and "Only when the terminal is behind", which keeps Ledge quiet while Windows Terminal is the front window. Do not disturb silences everything.

## Updating

Ledge never updates without your click. Ledge Desktop looks for a new release at startup, then every six hours (Settings › Général › « Rechercher les mises à jour » turns that off). When one is out, the settings button carries a dot, Settings › Général says « Ledge x.y.z est disponible » with « Installer », and « Nouveautés » shows its release notes with « Mettre à jour » and « Plus tard ».

Settings › À propos shows the version of Ledge Desktop and of each machine's daemon, marks those behind « À mettre à jour », and updates one with « Mettre à jour le daemon · <machine> »: the new version installs, then the daemon restarts, and the page follows the steps. It refuses when a restart would close sessions running in the daemon's service (« Vos sessions tournent dans le service du daemon : un redémarrage les fermerait. »), and a daemon running from a git clone is left to you.

## Refreshing these captures

Ledge Desktop's captures (`desktop-*.png`) come from `apps/desktop/e2e/screenshots.spec.ts`, which drives the real app against the fake daemon used by the end-to-end tests:

```sh
LEDGE_SCREENSHOTS=1 pnpm --filter desktop exec playwright test e2e/screenshots.spec.ts
```

The island's captures (`island-*.png`) come from `apps/overlay/e2e/island-shots.spec.ts`, which draws every card of the island against the overlay's fake daemon, in French and English, dark and light, at a device scale factor of 2; the shots land in `LEDGE_SHOTS`:

```sh
LEDGE_SHOTS=/tmp/island-shots pnpm --filter overlay exec playwright test e2e/island-shots.spec.ts
```

Set `LEDGE_CHROMIUM=/path/to/chrome` when the Playwright build pinned by the project is not installed. The web fonts are fetched for real, so it needs network access.
