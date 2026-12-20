# Desktop : fluidité des écrans (issue #126)

Date : 2026-12-20. Branche `feat/issue-126-perf`.

## Comment c'est mesuré

- Banc reproductible, hors de la suite : `pnpm -C apps/desktop exec vitest run --config vitest.bench.config.ts`
  (`apps/desktop/test/bench/fleet-messages.bench.tsx`). Il monte l'app entière (IDE, onglet Atelier) sur un faux daemon de
  40 sessions, sous un `<Profiler>` React, puis applique des messages du daemon un par un. Il compte, par message : les
  commits React, les rendus du Shell (le composant racine d'`App.tsx`) et le temps (temps « React » du Profiler, et temps
  mur, effets compris).
- jsdom est plus lent que WebView2 et la machine était chargée : les temps absolus ne valent que pour comparer avant/après,
  et varient de ±20 % d'un passage à l'autre. Les nombres de rendus, eux, sont exacts.
- Test de non-régression gardé dans la suite : `apps/desktop/test/perf-fleet-renders.test.tsx` (le Shell ne se rend pas pour
  un aperçu ni un état de navigateur, il se rend pour une mise à jour de session) et
  `packages/fleet/test/daemon.test.ts` (« the store keeps what a message does not touch »).

## Ce que reçoit Desktop

Le daemon sonde chaque volet tmux toutes les secondes. Pour chaque agent qui travaille il envoie, chaque seconde :

- un `session.preview` (les dernières lignes de son écran) ;
- un `session.updated` (au moins `lastActivityAt`, via l'événement `PaneChanged`).

S'y ajoutent les `session.thread.item` du fil des sessions ouvertes, les `browser.live`, et les autres messages (machines,
projets, usage, forge…). Avec 5 agents au travail, c'est donc au moins 10 messages par seconde.

## Constat avant correction

Chaque message, quel qu'il soit, rendait toute l'application : le store du daemon reconstruisait et retriait la liste
des sessions à chaque message, et `useFleet` (le Shell) lisait tout l'état. Un aperçu d'écran coûtait autant qu'un
changement d'état : 1 rendu du Shell, 2 commits (le second vient de dockview, qui rend le contenu des onglets à part),
la barre latérale et l'Atelier entiers (≈ 750 composants pour 40 sessions).

## Axes, classés par gain attendu et coût

| # | Axe | Gain | Coût | Statut |
|---|-----|------|------|--------|
| 1 | Le store ne recrée que ce que le message touche (aperçu, fil, navigateur ne touchent plus la liste des sessions) | Fort | Faible | **Fait** |
| 2 | `useFleet` ne lit que la partie de l'état dont le Shell a besoin | Fort | Faible | **Fait** |
| 3 | Les vues de session (écran de l'agent, fil, conversations, navigateur) lisent seulement leur part de l'état (`useDaemonSelector`) | Moyen | Faible | **Fait** |
| 4 | `Bot` (la mascotte SVG) mémoïsé : seuls les bots dont la session change se redessinent | Moyen | Faible | **Fait** |
| 5 | Daemon : ne pas diffuser un `session.updated` par seconde et par agent pour le seul `lastActivityAt` (par exemple au plus toutes les 5–10 s, ou quand l'affichage « il y a N min » change) | Fort (divise par 5–10 le reste des rendus, estimé) | Moyen (daemon + île + téléphone lisent ce champ ; à décider) | Proposé |
| 6 | Barre latérale : sortir les lignes d'agent (`Tree.tsx`, `agentRows`) en composant mémoïsé, callbacks stabilisés | Moyen (≈ 30–40 % du rendu restant d'une mise à jour, estimé) | Moyen (fichier de 670 lignes, glisser-déposer, renommage) | Proposé |
| 7 | Découper le Shell (`App.tsx`, 1 280 lignes) : la barre latérale, l'Atelier et les onglets s'abonnent eux-mêmes au store au lieu de tout recevoir du Shell ; corps d'onglet mémoïsés | Fort | Élevé | Proposé |
| 8 | Le second commit de dockview à chaque rendu du Shell (contenu des onglets rendu à part) | Moyen (estimé) | Moyen/inconnu | À étudier |
| 9 | `fleet.refresh()` refait le tableau `machines` à chaque `session.updated` : 9 hooks `useMachines` se rendent. Un sélecteur `useMachineDaemon(id)` suffirait | Faible tant que 7 n'est pas fait (ces rendus tombent dans le même commit que le Shell) | Faible | Proposé |
| 10 | Regrouper les rafales de messages en un rendu par image | Faible (le sondeur du daemon étale les mises à jour, une capture tmux après l'autre) | Moyen (timers simulés des tests) | Écarté pour l'instant |
| 11 | Spinner d'une action en cours (`ActionGroup`, `setInterval` 80 ms) : 12 rendus/s du groupe | Faible | Faible, mais visuel | Proposé (maquette ?) |
| 12 | Virtualiser la liste de la barre latérale | Faible sous ~100 sessions | Élevé | Écarté |

Déjà en place, rien à faire : les mascottes s'arrêtent hors écran et fenêtre cachée (`useBotVisibility`), xterm groupe ses
écritures lui-même et le WebGL a un budget (`webglMax`), `backdrop-filter` n'apparaît que trois fois, le fil d'une session
était déjà protégé des messages des autres (`session-renders.test.tsx`), l'horloge de 30 s du Shell est négligeable.

## Mesures avant / après (40 sessions, par message)

| Message | Avant | Après |
|---|---|---|
| `session.preview` (Atelier affiché) | 1 rendu du Shell, 2 commits, React ≈ 28 ms, mur ≈ 44 ms | **0 rendu**, 0 commit |
| `session.preview` d'une autre session (page de S0 ouverte) | 1 rendu du Shell, 2 commits, React ≈ 27 ms | **0 rendu** |
| `session.thread.item` d'une autre session (page de S0 ouverte) | 1 rendu du Shell, 2 commits, React ≈ 26 ms | **0 rendu** |
| `browser.live` | 1 rendu du Shell (mesuré par le test de non-régression) | **0 rendu** |
| `session.updated` (`lastActivityAt`), Atelier affiché | React ≈ 25 ms, mur ≈ 41 ms | React ≈ 19 ms, mur ≈ 30 ms (−20 à −25 %, axe 4) |
| `store.apply(session.preview)`, le store seul | ≈ 8 µs | ≈ 1 µs |

Mesure isolée de l'axe 4 (même passage, 4 × 50 messages) : `session.updated` React 24,5 → 18,9 ms, mur 39,5 → 29,4 ms.

En pratique : la moitié des messages qu'envoie un agent au travail (ses aperçus) ne rend plus rien ; l'autre moitié
(`session.updated`) coûte environ un quart de moins. Le reste du coût d'un `session.updated` est le rendu complet de la
barre latérale et de l'Atelier (axes 5, 6, 7).

## Commits

1. `perf(desktop): keep the session lists when a daemon message does not touch them` — axe 1 (`packages/fleet/src/store.ts`).
2. `perf(desktop): render the shell only for the daemon state it reads` — axe 2 (`apps/desktop/src/fleet/useFleet.ts`).
3. `perf(desktop): let session views read only their part of the daemon state` — axe 3 (`useDaemonSelector`).
4. `perf(desktop): draw a bot again only when what it shows changes` — axe 4 (`packages/ui/src/bots/Bot.tsx`).
5. Ce document et le banc.

Aucun changement visible ni de comportement : seuls les rendus inutiles sont évités.

## À vérifier dans l'app réelle (Windows)

- Ressenti avec plusieurs agents au travail : la barre latérale, l'Atelier et le fil défilent sans à-coups.
- L'aperçu d'écran d'une session (vue Terminal hors ligne / lecture seule) se met toujours à jour.
- Le fil d'une session ouverte reçoit toujours ses nouveaux éléments ; les conversations entre agents aussi.
- Le navigateur de l'agent (Direct) suit toujours ses états ; « Activer le direct » revient bien à la boîte si la connexion tombe.
- Les mascottes changent toujours d'expression quand l'état d'une session change (travail, accord, question, terminé).
- Les mascottes du téléphone (`Bot` est partagé) et `ledge tui` (le store de `@ledge/fleet` est partagé).
