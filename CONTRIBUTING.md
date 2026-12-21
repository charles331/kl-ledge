# Contributing to Ledge

Ledge is its owner's personal project: they decide what gets built. Open an issue before a large change, so we can
agree on it first. `README.md` explains the whole, and each project has its own `AGENTS.md` with the details that
matter there.

## Set up

- **Node 24** builds and runs the tests. What runs Ledge is lower: the CLI supports Node 22.13 or later, the relay Node 22
  (`engines`; CI checks both). pnpm comes from the root `packageManager`
  field (pnpm 10.12.1): `corepack enable`, then `pnpm install`.
- **tmux** for the daemon's tests (`packages/ledge`), with `TERM` set (tmux will not attach without it).
- **Rust** only for Ledge Desktop and `ledge-native`: `rust-toolchain.toml` pins the version, and rustup picks it up.
  Desktop builds only on Windows.

## Work

- **One git worktree per task**, from an up-to-date `main`:
  `git worktree add -b fix/issue82-update-restart ../ledge-issue82 origin/main`. Branch names look like
  `fix/…`, `feat/…`, `chore/…`, `docs/…`, with the issue number when there is one.
- **A screen changes only from an approved mockup.** Any visible change to Desktop, the island, the phone app or
  `ledge tui` starts from a mockup in `docs/mockups/` that the owner approved. A state, text or interaction the
  mockup does not show is asked for, not invented. A fix with no visible effect needs none.
- **English** in code, comments, commit messages and docs. Every visible text goes through the project's catalogue,
  in French and English.
- **A new field on the wire** is a zod schema in `@ledge/protocol` first, optional or with a default: parts of
  different versions talk to each other.
- **Tests sit next to their project**, in `test/` (vitest) or `e2e/` (Playwright). A bug fix comes with the test that
  would have caught it.
- **No secret** in code, logs, commits or messages: see `SECURITY.md`.

## Check

```sh
pnpm typecheck
pnpm lint                                    # Biome, linter only: the opt-in bug rules in biome.jsonc
pnpm test                                    # every project, then the release scripts' tests
pnpm --filter @paradow/ledge test            # one project's tests
pnpm --filter @paradow/ledge typecheck       # one project's typecheck
pnpm --filter desktop test:e2e               # one project's Playwright tests
```

The project names are in `AGENTS.md`'s table: `@paradow/ledge`, `@ledge/protocol`, `@ledge/fleet`, `@ledge/ui`,
`@ledge/seal`, `desktop`, `overlay`, `@ledge/mobile`, `@paradow/ledge-relay`.

There is no formatter: keep the style of the file you edit. `pnpm lint` checks only rules that catch real bugs; CI
fails on any finding. A rule is added to `biome.jsonc` on purpose, in its own pull request.

## Commit

`type(scope): summary (#n)`, in English and the imperative, saying why:

```
fix(ledge): start even when an ended session left an open task (#100)
docs(agents): record the fixed composer case collision (#96)
```

Types seen: `feat`, `fix`, `docs`, `test`, `chore`. Scopes: `ledge`, `daemon`, `desktop`, `mobile`, `protocol`,
`relay`, `site`, `setup`, and others.

### Git hooks

Opt-in, once per clone, after `pnpm install`:

```sh
git config core.hooksPath .githooks
```

The scripts in `.githooks/` run `lefthook.yml` with the worktree's own `node_modules/.bin/lefthook`. The setting covers
every worktree of the clone: a worktree whose branch has no `.githooks/` runs no hook, and one that has it but no
`node_modules` refuses the commit until you run `pnpm install` there. Do not run `lefthook install`: it writes into
`.git/hooks`, which all worktrees share (its install script is off in `pnpm-workspace.yaml` for that reason).

- `pre-commit`: `cargo fmt --all -- --check` when `cargo` is on `PATH`, and `biome lint` (the rules CI runs) on the
  staged TypeScript, JavaScript and JSON files.
- `commit-msg`: commitlint (`commitlint.config.mjs`, Conventional Commits, scope optional). `pnpm exec commitlint
  --from kl/main` checks a whole branch.

Skip the hooks for one command with `LEFTHOOK=0 git commit …`, and run the checks before pushing.

## Pull request

The template asks for **Why**, **What**, **Tests** and **Not verified**. Say what you could not check, for example the
Windows build from Linux. The owner merges.

Dependabot's weekly pull requests (one per ecosystem, minor and patch updates) go through the same CI. A Cargo update
also needs a release dry run, the only build of Ledge Desktop. Tauri is not among them: its Rust crates and its
`@tauri-apps/*` packages must share their major.minor, so a Tauri bump moves both lockfiles in one pull request.

## Releasing

Only with the owner's go. The contract is the one Berth and Hold follow ([ADR 0005](docs/adr/0005-shared-release-contract.md)).

1. On an up-to-date `main`, check that every user-facing feature since the previous final release has its « What's up ? »
   clip in `docs/whats-up/<x.y.z>/` (`AGENTS.md`, « What's up ? » video). A release of fixes only has none.
2. When the release carries Rust or Cargo changes, run the dry run on `main` first:
   `gh workflow run release.yml -R kl-ledge/ledge --ref main`, and wait for it to pass. `ci.yml` does not build the
   Windows app.
3. On a branch, run `pnpm version:set <x.y.z>`. Besides the version, it prepends the `## X.Y.Z - <date>` section of
   `CHANGELOG.md`, grouped into Features, Fixes and Other from the Conventional Commit subjects since the last final
   tag, and refuses a version that already has one. Read that section and fix any line a reader would not follow: it is
   the GitHub release's notes and what Desktop's « Quoi de neuf » shows. Commit `chore: release vX.Y.Z`, open the pull
   request, let CI pass, and merge it.
4. Tag that commit of `main`: `git tag -a vX.Y.Z -m "Ledge X.Y.Z"`, then `git push kl vX.Y.Z`. The tag's text is not
   the notes any more; the release is titled « Ledge vX.Y.Z ».
5. Watch `release.yml`. It refuses a tag that differs from `packages/ledge/package.json` or whose version has no
   `CHANGELOG.md` section, publishes npm, then the
   GitHub release with the signed installer and `latest-desktop.json`, reads that manifest back and checks its
   installer URL, and fast-forwards `production` for Railway.
6. A failed run after npm published is never fixed by moving the tag: cut the next patch release.

A tag with a `-` makes a pre-release (below): same steps, the repository stays at `X.Y.Z`.

### Versions and releases

- A release starts with a pull request `chore: release vX.Y.Z` that runs `pnpm version:set X.Y.Z`. Once it is merged,
  the owner pushes the annotated tag `vX.Y.Z` on that commit of main. The notes are the version's `CHANGELOG.md`
  section. The workflow never stamps a version; it refuses a tag that differs from `packages/ledge/package.json`.
- A tag with a `-` (`v1.2.3-rc.1` on a repository at `1.2.3`) is a pre-release: npm under the dist-tag `next`, a GitHub
  pre-release without `latest-desktop.json`, whose notes are the section of its base version, never marked latest, and `production` left alone.
- `workflow_dispatch` is a dry run of the repository's version: it builds and checks everything, keeps the installer as
  an artifact for 7 days, and publishes nothing.
- `pnpm version:set` writes one version into everything that ships: the daemon and the relay on npm, Desktop and the
  island, the three crates and `Cargo.lock`, and the site.
- The internal packages stay at `0.1.0`: `@ledge/protocol`, `@ledge/fleet`, `@ledge/ui`, `@ledge/seal` and
  `@ledge/mobile`. Each is private, is never published, and ships only inside a released artifact, which carries the
  version. The phone app's `build.json`, for example, takes the daemon's version. Stamping them would change five files
  per release for no reader.
