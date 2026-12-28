# Consommation Antigravity CLI (`agy`) dans Ledge — Spécification

**Statut :** Approuvée via la maquette [`docs/mockups/ledge-agy-usage.html`](../../mockups/ledge-agy-usage.html) (2026-12-28).
**Base :** `kl/main` (v0.90.0), suite à [`2026-11-05-harness-usage-design.md`](./2026-11-05-harness-usage-design.md), [`2026-11-07-cursor-usage.md`](../plans/2026-11-07-cursor-usage.md) et [`2026-11-25-antigravity-cli.md`](./2026-11-25-antigravity-cli.md).

## Objectif

Lire les limites d’usage du compte Antigravity CLI (`agy`) et les exposer dans tout Ledge avec la même ergonomie que Claude Code, Codex et Cursor Agent :
- **Daemon** (`@paradow/ledge`) : lecture périodique via la CLI officielle `agy usage --json`.
- **Protocole** (`@ledge/protocol`) & **Fleet** (`@ledge/fleet`) : nouveau harnais `agy` et deux pools dédiés aux modèles tiers (`third_party_5h`, `third_party_week`).
- **Desktop** : barre d’état IDE + popover de détail, modale « Nouvelle session » (tuile Antigravity CLI), toasts/alertes, Réglages › Général › « Comptes lus ».
- **TUI (`ledge tui`)** : ligne d’usage du pied (120 et 80 colonnes), alertes, détail dans Réglages.
- **Téléphone** (`apps/mobile`) : écran Réglages › Usage + bannière d’alerte.

## Source de données (`agy usage --json`)

Ledge ne lit ni ne rafraîchit aucun secret ou jeton d’Antigravity. Il exécute `agy usage --json` en lecture seule avec l’environnement utilisateur du démon (le même que `models.ts` pour `agy models`).

Format réel renvoyé par `agy usage --json` :
```json
{
  "status": "SUCCESS",
  "command": {
    "name": "usage",
    "data": {
      "groups": [
        {
          "name": "Gemini Models",
          "buckets": [
            { "id": "gemini-weekly", "window": "weekly", "remaining_fraction": 0.9853, "reset_time": "2027-01-04T17:12:22Z" },
            { "id": "gemini-5h", "window": "5h", "remaining_fraction": 0.9512, "reset_time": "2026-12-29T01:18:12Z" }
          ]
        },
        {
          "name": "Claude and GPT models",
          "buckets": [
            { "id": "3p-weekly", "window": "weekly", "remaining_fraction": 1 },
            { "id": "3p-5h", "window": "5h", "remaining_fraction": 1 }
          ]
        }
      ]
    }
  }
}
```

### Règles de conversion et d’interprétation

1. **Restant → Consommé** : `pct = Math.max(0, Math.min(100, Math.round((1 - remaining_fraction) * 100)))`. Tous les harnais dans Ledge affichent le pourcentage **consommé** (`0 %` → `80 %` ambre → `100 %` rouge).
2. **Mapping des buckets vers `UsageWindow`** :
   - Groupe Gemini (`id` commence par `gemini-`, ou groupe nommé `Gemini...`) :
     - `window === '5h'` → `{ kind: 'five_hour', pct, resetsAt }`
     - `window === 'weekly'` → `{ kind: 'seven_day', pct, resetsAt }`
   - Groupe tiers (`id` commence par `3p-`, ou autre groupe de modèles tiers) :
     - `window === '5h'` → `{ kind: 'pool', pool: 'third_party_5h', pct, resetsAt }`
     - `window === 'weekly'` → `{ kind: 'pool', pool: 'third_party_week', pct, resetsAt }`
   - Ordre de sortie : `five_hour` puis `seven_day` (Gemini), puis `third_party_5h` puis `third_party_week` (Claude et GPT).
   - `reset_time` absent ou invalide → `resetsAt: null` (fenêtre non entamée à `0 %`).
3. **Comptes sans quota fixe (PAYG Workspace / GCP)** : réponse `SUCCESS` valide mais aucun bucket (`groups` vide ou sans buckets numériques) → `status: 'ok'`, `windows: []` (« sans quota fixe » / « no fixed quota »).
4. **Détection & absence d’installation** :
   - Si le binaire `agy` n’est pas installé (`ENOENT` / `code === null`), le harnais `agy` n’est **pas listé** du tout (rien dans la barre, rien dans « Comptes lus »). On ne retente pas plus souvent que toutes les 10 min (`REREAD_MS`).
5. **Session déconnectée / authentification refusée** :
   - Si `agy usage --json` renvoie une erreur d’authentification explicite (`not logged in`, `unauthenticated`, `sign in`, `agy login`, `credentials`, `401`) → `status: 'expired'`, `cause: 'refused'`, `windows: []`.
   - Comme pour Claude/Cursor (#301), un compte `expired` est **masqué** de la barre d’état Desktop et signalé uniquement dans **Réglages › Général › Comptes lus** (« lancez `agy login` sur `<machine>` »), ainsi que dans le TUI et sur le téléphone.
6. **Échec réseau / timeout / JSON invalide** :
   - Timeout d’exécution : **20 s** (`agy usage` prend ~3 s nominalement).
   - En cas d’échec : `status: 'unreachable'`, conservation des dernières valeurs lues si `< 1 h` (`HIDE_MS`), backoff doublant jusqu’à 15 min (`BACKOFF_MAX_MS`).
7. **Cadence & fraîcheur** :
   - Lecture au plus toutes les **5 min** (`AGY_READ_EVERY_MS = 5 * 60_000`, comme Cursor).
   - Passage en `stale` après **15 min** sans lecture réussie (`AGY_STALE_MS = 15 * 60_000`).
   - Masquage des fenêtres après **1 h** (`HIDE_MS`).
8. **Multi-machines** :
   - `agy usage --json` n’expose pas d’identifiant de compte : `account: null` (un groupe par machine dans `@ledge/fleet`, clé `agy|@<machine>`).
   - Contrairement à Codex (N2), le nom de la machine ne s’affiche sur la puce que lorsqu’il y a **2+ machines** qui exposent `agy`.

## Protocole & Rétro-compatibilité

- `UsageHarnessSchema`: `z.enum(['claude', 'codex', 'cursor', 'agy'])`.
- `POOLS`: `['cursor', 'other', 'third_party_5h', 'third_party_week'] as const`.
- `UsageStateMessageSchema.harnesses` & `PhoneServerMessageSchema` (`usage.state`) : limite relevée de `.max(4)` à `.max(8)` (ou `.max(5)` minimum — `.max(8)` laisse de la marge pour les futurs harnais).
- `dropUnknownHarnesses` et `dropUnknownAlerts` continuent d’ignorer proprement un harnais ou pool inconnu sur un front plus ancien.
- `HARNESS_PROVIDER` dans `@ledge/ui/logos/providers.ts` ajoute `agy: 'google'`.
- `HARNESS_ORDER` (`packages/fleet/src/usage.ts`) et `ORDER` (`apps/desktop/src/usage/accounts.ts`) placent `agy` en position `3` (après `cursor`).

## Comportement par surface

### 1. Desktop — Barre d’état & Popover (`UsageFooter.tsx`)
- **Logo** : `HarnessLogo` dessine l’étincelle Gemini multicolore (`PROVIDER_MARKS.google` + `GEMINI_WASHES`, avec des IDs de gradients uniques par instance via `useId()`).
- **Puce au repos** : `5 h` + `Sem.` (Gemini) ; si l’offre n’a que `Sem.` (Free/Starter), seule `Sem.` s’affiche.
- **Puce au seuil** : si `third_party_5h` ou `third_party_week` est ≥ seuil (`s.hot`), sa mini-jauge s’ajoute à droite (`Tiers 5 h` / `Tiers sem.` en FR, `3P 5 h` / `3P wk` en EN).
- **PAYG (`ok` + `windows: []`)** : la puce affiche `sans quota fixe` / `no fixed quota` (même style `.unr` que Cursor).
- **Popover au clic** :
  - Titre `Limites · Antigravity CLI`, sous-titre `Compte connecté sur <machine> · lu il y a …` (ou `agy usage injoignable`).
  - Si des pools tiers sont présents : deux sections avec en-têtes discrets :
    1. `Modèles Gemini` (`Neon, Carbon, Helium, Hydrogen, Orchestrator`) → `Session · 5 h` et `Semaine`
    2. `Modèles Claude et GPT` (`Claude Opus 5.5, Sonnet 5.5`) → `Session · 5 h` et `Semaine` (`non entamée` / `untouched` si `resetsAt === null` et `pct === 0`)
  - Si seul Gemini est présent : lignes `Session · 5 h` / `Semaine` sans section vide.
  - Si PAYG : message explicatif, pas de ligne « Alerte à … % ».

### 2. Desktop — Modale « Nouvelle session » (`modalModel.ts`)
- `HARNESS.agy = 'agy'`, `KINDS.agy = ['five_hour', 'seven_day']`.
- La tuile Antigravity CLI affiche `Limite 5 h X % · réinit. HH:MM` (ou `Limite semaine X %` sur offre hebdomadaire seule, ou `Limite non lue` si PAYG/non lu).

### 3. Desktop — Alertes & Réglages › Général › « Comptes lus »
- `alertWindowName`:
  - `five_hour` sur `agy` → `Gemini · 5 h` (ou `fenêtre 5 h` ; si `agy`, préciser `Gemini · 5 h` / `Gemini · semaine` quand des pools existent, ou `fenêtre 5 h` / `semaine` + `Claude et GPT · 5 h` / `Claude et GPT · semaine` pour les pools `third_party_*`).
- `AccountsRead`: affiche `Antigravity CLI` avec le logo Gemini, sa machine et son état (`lu il y a …`, `reconnexion nécessaire · lancez agy login sur …`).

### 4. TUI (`ledge tui`)
- **Glyphe** : `markAgy: '✦'` (Unicode, couleur `C.blue`) et `'+'` (ASCII).
- **Ligne d’usage** :
  - 120 col : `✦ 5 h ░░░░░░ 7% ↺01:18  Semaine ░░░░░░ 2% ↺4 janv.` (+ `Tiers 5 h █████░ 84%` si chaud).
  - 80 col : `✦ 5 h 7% ↺01:18  sem 2%`.
  - PAYG : `✦ sans quota fixe` / `✦ no fixed quota`.
- **Alertes & Réglages TUI** : les pools `third_party_5h` / `third_party_week` ont leurs libellés propres dans `i18n/fr.ts` et `i18n/en.ts`.

### 5. Téléphone (`apps/mobile`)
- `HarnessLogo` gère `agy` avec l’étincelle Gemini multicolore (`GEMINI_WASHES` + `useId()`).
- `Limits.tsx` affiche Antigravity CLI dans `Réglages › Usage` :
  - Si des pools tiers existent : sous-titres discrets `Modèles Gemini` et `Modèles Claude et GPT` avec leurs fenêtres `5 h` et `Semaine`.
  - Si PAYG (`ok` + `windows: []`) : message `Compte à la demande : aucune fenêtre de quota fixe.` / `Pay-As-You-Go account: no fixed quota windows.`.
  - Alertes dans `Usage.tsx` (`windowLabel` nomme `Claude/GPT 5 h` / `Claude/GPT sem.`).
