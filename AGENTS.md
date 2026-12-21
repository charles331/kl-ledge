# Ledge — guidance for agents

Ledge is one person's workshop for coding agents (Claude Code, Codex, Cursor Agent, Antigravity CLI, OMP) across projects and machines: a Node daemon and `ledge` CLI in WSL (tmux), Ledge Desktop (Tauri 2, with the island in its notch window), an end-to-end encrypted phone PWA, a relay that cannot read what it carries, and a static marketing site. `README.md` is the product tour. Read the nested `AGENTS.md` before editing that project.

Talk to the owner in French. Code, comments, commit messages and these files stay in English. The owner decides what gets built.

## Repo map

| Path | Package | What it is |
|---|---|---|
| `packages/ledge` | `@paradow/ledge` | Daemon, CLI, Ink TUI. Published to npm. Has a build (`tsup`) |
| `packages/protocol` | `@ledge/protocol` | Zod schemas every part speaks. No build; consumers import `src/*.ts` |
| `packages/fleet` | `@ledge/fleet` | Client of several daemons. No build. React is a peer |
| `packages/ui` | `@ledge/ui` | Shared React UI (mascots, documents, themes, i18n). No build |
| `packages/seal` | `@ledge/seal` | Phone↔PC end-to-end crypto. No dependency, no build |
| `apps/desktop` | `desktop` | Ledge Desktop: Tauri 2 + React. Hosts the notch window |
| `apps/overlay` | `overlay` | The island's web app, built into Desktop's notch |
| `apps/mobile` | `@ledge/mobile` | Phone/tablet PWA |
| `apps/relay` | `@paradow/ledge-relay` | Relay. Docker image from the repo root. Node ≥22 |
| `apps/site` | `@ledge/site` | Marketing site (Astro), English at `/`, French at `/fr/` |
| `crates/ledge-native` | `ledge-native` | Win32 helpers shared by Desktop and the island |
| `crates/ledge-voice` | `ledge-voice` | Local dictation: whisper.cpp behind the `engine` feature, model download, microphone |
| `apps/desktop/src-tauri` | `ledge-desktop` | The Tauri shell. Member of the Cargo workspace |
| `openrig/` | | The `ledge-dev` rig spec. Not a package. See below |
| `scripts/`, `test/` | | Release scripts and their vitest files (`vitest.scripts.config.ts`) |
| `docs/` | | `adr/` (architecture decisions), `recette/` (tests by hand on the owner's machine), `contracts/` (phone↔daemon contracts), `guides/` (the user guide, multi-machine), `ide-workspace/`, `superpowers/{specs,plans}`, `mockups/`, `whats-up/`, the tour |

Workspace: `pnpm-workspace.yaml` (`packages/*`, `apps/*`). Package manager is `pnpm@10.12.1` (`packageManager` in the root `package.json`). Internal packages (`protocol`, `fleet`, `ui`, `seal`, `mobile`) are private and stay at `0.1.0`. `pnpm version:set` does not stamp them: they ship only inside a released artifact, which carries the version (`CONTRIBUTING.md`, `scripts/set-version.mjs`).

## Setup

Node **24** is what CI (`.github/workflows/ci.yml`, `release.yml`) and Amplify (`amplify.yml`) install to build and test, and what the owner uses through nvm. Check `node -v` before testing: another `node` earlier on `PATH` will silently be 22. What runs Ledge is lower, and `engines` says so: `@paradow/ledge` `>=22.13` (`node:sqlite` unflagged; CI starts the CLI on 22.13.0), the relay `>=22` (its image is `node:22`; CI runs its tests and image builds on Node 22). There is no root `engines`: the relay's image installs the workspace on Node 22.

```sh
nvm use 24
corepack enable
pnpm install --frozen-lockfile
```

`pnpm install` runs esbuild's install script, which `onlyBuiltDependencies` in `pnpm-workspace.yaml` allows (pnpm 10.12 ignores the later name `allowBuilds`). lefthook's is in `ignoredBuiltDependencies`: it would write into `.git/hooks`, shared by every worktree.

`pnpm --filter @ledge/protocol build` does not fail: that package has no `build` script, and pnpm exits 0 with "None of the selected packages has a build script".

## Commands

Root scripts (`package.json`):

| Command | What it runs |
|---|---|
| `pnpm test` | `pnpm -r --workspace-concurrency=1 test` (one project at a time: side by side, timing-bound tests time out), then `vitest run --config vitest.scripts.config.ts` (`test/*.test.ts`) |
| `pnpm typecheck` | `pnpm -r typecheck` |
| `pnpm build` | `pnpm -r build` (skips packages with no `build` script) |
| `pnpm version:set <x.y.z>` | `node scripts/set-version.mjs` |

One project: `pnpm --filter <name> test`, `typecheck`, and `build` or `test:e2e` only where that script exists. Names are the package names in the table, not the folder (`@paradow/ledge`, `desktop`, `overlay`, `@ledge/mobile`, `@paradow/ledge-relay`, `@ledge/site`).

TypeScript has no formatter (no Prettier, and Biome's formatter is off) and no ESLint or Clippy config. `pnpm lint` runs Biome as a linter only (`biome.jsonc`): an opt-in list of rules that catch real bugs, no preset. CI's `lint` job shows its findings as annotations and fails the run on any of them. Do not add a rule or a formatter as a drive-by. `pnpm typecheck` is the main static check. The crates keep rustfmt's default style: run `cargo fmt --all` before committing Rust.

CI (`.github/workflows/ci.yml`) runs on every pull request (on its merge with the base branch) and on pushes to main, on Linux: `pnpm typecheck`, the tests (Desktop's in their own job), `cargo fmt --all --check` with the pinned Rust's rustfmt, the CLI's bundle started on Node 22.13, and the relay's tests and image builds on Node 22. Playwright (`e2e.yml`) and the Windows build are not in it.

Verified on Node 24.23.0, from a clean tree:

- `@ledge/protocol` test (442) and typecheck
- `@ledge/seal` test (38) and typecheck
- `@ledge/fleet` test (332) and typecheck
- `@ledge/ui` test (201) and typecheck
- `@ledge/site` typecheck (`astro check`, 0 errors). No `test` script
- `@paradow/ledge` typecheck, `build` (tsup), and `vitest run test/tmux.test.ts` (14, tmux 3.5a)
- `@paradow/ledge-relay` typecheck and `test` (216 passed, 8 skipped). `apps/relay/vitest.config.ts` forces `TERM=xterm`, because under `TERM=dumb` Node 22 and 24 both use readline `_ttyWriteDumb` and leave `\x7f` in the line.
- `overlay`, `desktop`, `@ledge/mobile` typecheck
- `cargo test -p ledge-native`: 49 passed on Linux, rustc 1.100.1 (the version `rust-toolchain.toml` pins)
- root `vitest run --config vitest.scripts.config.ts`: passes (7 files, 26 tests). The reply-field module is `docs/mockups/thread-cowork/composer-state.ts`, so it no longer collides with `Composer.tsx`

Not run here: `pnpm --filter desktop|overlay|@ledge/mobile test` (large jsdom suites), every `test:e2e` (Playwright), `pnpm --filter desktop tauri dev|build`, and a full `pnpm build`. Dev servers (`vite`, `astro dev`, `tsx src/main.ts`) were not started.

`cargo test --workspace` also builds `apps/desktop/src-tauri`. `rust-toolchain.toml` pins Rust 1.100.1 (the locked crates need 1.90 or later: Tauri 2.10, edition 2024); rustup picks it up, and the release workflow installs that version on `windows-latest`, then runs it after `pnpm tauri build`. That Windows build also compiles dictation's engine (whisper.cpp, CMake, libclang, the Vulkan SDK 1.4.341.1, Ninja) into a short `CARGO_TARGET_DIR`; README.md › Install lists the prerequisites. Say so when the Tauri crate was not built. `pnpm --filter desktop tauri dev|build` is the Windows app (WebView2, NSIS); it does not run from a Linux checkout.

Other commands that exist and were not started:

- `pnpm --filter @paradow/ledge dev -- <args>` — CLI from sources (`tsx`)
- `pnpm --filter overlay dev` — port 1420, strict. Real daemon: `VITE_LEDGE_TOKEN=$(cat ~/.ledge/token) pnpm --filter overlay dev`. Fake daemon: `pnpm --filter overlay exec tsx test/devMock.ts`
- `pnpm --filter desktop dev` — port 1421. `dev:all` also starts the notch dev server
- `pnpm --filter @ledge/mobile dev`, `serve:local` (`tsx e2e/harness.ts`)
- `pnpm --filter @ledge/site dev` — port 4321. Set `ASTRO_TELEMETRY_DISABLED=1` if you do not want Astro's anonymous ping
- `pnpm --filter @ledge/ui dev:mascots` — opens `/mascots-logos.html`
- `pnpm --filter @paradow/ledge-relay dev` — port 8787 unless `PORT`. Without `DATABASE_URL` it needs `LEDGE_RELAY_DEV_TOKENS`
- `pnpm --filter @paradow/ledge-relay vapid-keys` — generates push keys. Do not commit them
- Screenshots: `LEDGE_SCREENSHOTS=1 pnpm --filter desktop exec playwright test e2e/screenshots.spec.ts`

`@paradow/ledge` tests need `tmux`. Each file gets its own `LEDGE_HOME` (`packages/ledge/test/isolate-home.ts`). CI sets `TERM=xterm` because tmux will not attach without it. Do not point tests at the real `~/.ledge` or restart `ledge-daemon.service`.

## Architecture boundaries

The daemon (`packages/ledge`) is the source of truth for sessions. Desktop, the island, the TUI and the phone render what it pushes and send commands back. They do not talk to tmux or to the agent.

- A new field on the wire is a zod schema in `@ledge/protocol` first. Parts of different versions talk (Desktop on Windows, daemon in WSL, a phone, another machine). A new field is optional or has a default. A reader tolerates values it does not know. Never rename or remove a field in one step. After a schema change, test the daemon and the apps that speak the message.
- `@ledge/fleet` is the multi-machine client Desktop and the island share. A remote daemon may be older or offline.
- `@ledge/ui` exports are explicit subpaths in its `package.json`. A new module is added there.
- `@ledge/seal` is WebCrypto only. No dependency. A key, message or pairing format change must keep reading the old format. Failures are refusals, with a test. No key, secret or plaintext in a log or an error.
- The relay routes opaque bodies on `/ws`. It never decrypts, stores or logs a body, and never logs a token. `NODE_ENV=production` without `DATABASE_URL` is refused. `docker build -f apps/relay/Dockerfile .` from the repo root.
- The island has no native shell. The only file that may call Tauri `invoke` is `apps/overlay/src/tauri/bridge.ts` (no-ops in a browser). `src/surface/` keeps logic in the state machine, tested without a DOM.
- `src/cli/index.ts` imports nothing statically. A hook must exit 0: agents keep calling `ledge hook` while npm rewrites the package.
- Processes are `execFile` / `spawn` with an argument list. No shell.
- `apps/site` does not talk to the daemon. It is a static Astro page. Amplify builds it (`amplify.yml`, `AMPLIFY_MONOREPO_APP_ROOT=apps/site`).

## Code style

Match the file you are in. Do not reformat an unrelated file: nothing enforces format.

- `tsconfig.base.json`: `strict`, `noUncheckedIndexedAccess`, `module`/`moduleResolution` `NodeNext`, target ES2022. Relative imports end in `.js`.
- `packages/ledge` overrides that to `Bundler` plus the DOM lib, because the TUI bundles `@ledge/fleet` and parts of `@ledge/ui`. Sources still import with `.js`. tsup `noExternal` is only `@ledge/protocol` and `@ledge/seal` (not fleet or ui). Target `node22`.
- `apps/site` extends `astro/tsconfigs/strict`, adds `noUncheckedIndexedAccess`, and imports `./en.ts` with the `.ts` suffix.
- Comments are prose: one full sentence saying what a thing is for or why, not what the next line does.
- Visible text goes through the project's catalogue, French and English. French is the typed source (`typeof fr`, `Messages`, `Copy` or `Catalogue`); a missing or extra English key fails typecheck. The phone's strings live in `apps/mobile/src/copy.ts` (decision D13). The site's French is the approved mockup, word for word; English is the default locale at `/`, French at `/fr/`.
- Tests sit in that project's `test/` (vitest) or `e2e/` (Playwright), not beside the source file. A bug fix comes with the test that would have caught it.

## Screens

Any visible change to Desktop, the island, the phone app or `ledge tui` starts from a mockup in `docs/mockups/` that **the owner** approved. Another agent's approval does not count. A state, text or interaction the mockup does not show is asked for, not invented. A purely technical fix with no visible effect needs no mockup. Before saying a Desktop screen is done: zoomed Playwright screenshots, alignment included, light and dark.

## « What's up ? » video

Every new user-facing feature (a new screen, action or visible flow on Desktop, the island, the phone or the TUI) ships with a « What's up ? » clip: the short video Ledge Desktop shows at its first start after the update that brings it. A purely technical fix needs none. The clip is made in the same PR as the feature, and its story is part of the mockup the owner approves; the owner approves the clip with the PR.

- One folder per release: `docs/whats-up/<version>/` holds `whats-up.json` (`{ "version", "items": [{ "id", "title", "text", "video", "poster"? }] }`, French text, English optional under `en`), the clips (`<id>.mp4` or `.webm`, 1440×900, no sound, as short as the story allows and 45 s at most, with no minimum: never pad a clip to reach a length; explanatory French captions burned in, one short sentence per step) and the Playwright story that records each one (`<id>.spec.ts`, master copy).
- Record with the marketing site's pipeline: `apps/site/capture/zz-rec.ts` (`installCursor`, `Pointer`, `record(page, '<id>')` writes `<id>.mp4` and `<id>-poster.png` into `ZZ_OUT`). Copy it and the story into `apps/desktop/e2e/`, run `ZZ_OUT=$PWD/docs/whats-up/<version>/ pnpm --filter desktop exec playwright test e2e/zz-whats-up-<id>.spec.ts --workers=1`, then delete the copies, as `apps/site/capture/run-rig.sh` does. Fake data only (the simulated daemon), French UI.

`docs/whats-up/README.md` has the full contract, the spec skeleton and the rules. It is a proposal the owner may amend.

## Security

- No secret in code, logs, commits or messages: `~/.ledge/token`, `LEDGE_RELAY_DEV_TOKENS`, VAPID keys, OAuth client secrets, `PRODUCTION_PUSH_TOKEN`, `TAURI_SIGNING_PRIVATE_KEY`. Config errors name the variable, never its value.
- The daemon listens on loopback only, checks `Host` and `Origin`, and requires the token (`Authorization: Bearer` or the `ledge.<token>` subprotocol). The token file is mode `0600`. It is not put in a URL, logged, or stored on the Windows side.
- A hook never fails the agent (100 ms budget, errors swallowed).
- The relay and `@ledge/seal` rules above are security boundaries, not style.

## Commits, PRs, releases

History uses `type(scope): summary`, often with an issue: `fix(ledge): … (#82)`, `fix(daemon): #66 — …`, `chore(site): …`, `test(desktop): …`, `feat/…`. Scopes seen: `ledge`, `daemon`, `desktop`, `mobile`, `protocol`, `site`, `setup`, `agy`. Messages are English, imperative, and say why. commitlint checks the format in the opt-in `commit-msg` hook (`CONTRIBUTING.md` › Git hooks); CI does not.

GitHub merges show up as `Merge pull request #N`. Branch names look like `fix/issue82-update-restart`. `CONTRIBUTING.md` and `SECURITY.md` sit at the root, the PR and issue templates in `.github/`. There is no CODEOWNERS. Dependabot (`.github/dependabot.yml`) opens weekly grouped minor and patch updates for npm, Cargo and the actions; majors are ignored for now. Tauri is left out on both sides (`tauri*` crates, `@tauri-apps/*`): its crates and npm packages must share their major.minor, so a Tauri bump is made by hand, `Cargo.lock` and `pnpm-lock.yaml` together. A Cargo update is not compiled by `ci.yml`: a release dry run proves it. Three workflows: `.github/workflows/ci.yml` on pull requests and main (see Commands), `e2e.yml` (the island's Playwright on pull requests and main that touch it, Desktop's and the phone's by hand), and `.github/workflows/release.yml` (`v*` tags and `workflow_dispatch`, whose dry run builds the Windows app). Run the tests yourself before pushing all the same.

A release is a pull request `chore: release vX.Y.Z` (`pnpm version:set X.Y.Z`, which also writes the version's `CHANGELOG.md` section: the release's notes), then an annotated `vX.Y.Z` tag on its merged commit, only with the owner's go. The workflow refuses a tag that differs from `packages/ledge/package.json` (a `-` suffix makes a pre-release: npm `next`, no `latest-desktop.json`, no `production`), publishes `@paradow/ledge` and the relay (`scripts/relay-pack.mjs` still refuses to publish a relay whose licence is `UNLICENSED`; the npm package needs its first version published by hand and its Trusted Publisher, see `apps/relay/README.md`), builds the Windows installer, and fast-forwards `production` for Railway. `pnpm version:set` writes the same version into Desktop, the notch, the three crates, `Cargo.lock`, the CLI, the relay and the site. It does not touch `protocol`, `fleet`, `ui`, `seal` or `mobile`.

## Hard rules

- One git worktree per task. Never work in the checkout the `ledge-dev` rig is launched from: the owner often has uncommitted work there.
- No push, PR, merge, release or destructive git operation without the owner's explicit go for that action.
- Do not commit `CLAUDE.local.md` or anything between `<!-- BEGIN OpenRig MANAGED BLOCK: … -->` markers. OpenRig writes those locally.
- Do not restart or replace the installed daemon to try a change. Use the tests, or `dev` with a separate `LEDGE_HOME`.
- Ledge's agents use `tmux -L ledge`. `realTmux(null)` is the owner's default server, where OpenRig seats run: read and attach there, never change its global options or environment.
- `rig` is started without `NO_COLOR` / `FORCE_COLOR` (`packages/ledge/src/daemon/openrig.ts`). Strip escapes from its output instead.
- There is no chat with Ledge (#40). A decision for the user is a task (`ledge task give ledge`).

## This machine (WSL behind a corporate proxy)

- Never let Docker pick a subnet. `192.168.40.0/24` is the proxy, `172.17.192.0/20` the WSL interface. Every `docker compose up` / `docker network create` sets an explicit subnet (for example `10.80.x.0/24`) after listing existing networks.
- An HTTP 503 or `UNHEALTHY` from `rig` can be the proxy answering for `127.0.0.1`. Run it with `http_proxy` and `https_proxy` unset.

## OpenRig

`openrig/rig.yaml` is the `ledge-dev` rig (lead, UX, two developers, a Codex reviewer). Culture: `openrig/CULTURE.md`. Seats start in the checkout the rig is launched from (`cwd: ".."` is the repo root next to the spec). Launch `rig up openrig/rig.yaml` from that checkout, not from a library copy of the spec. Claude seats get their blocks in `CLAUDE.local.md`, which git ignores.
