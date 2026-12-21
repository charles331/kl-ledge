# 0005 — Ledge follows the release contract shared with Berth and Hold

Status: proposed (2026-12-21), in pull request kl-ledge/ledge#173. Accepted once it is merged. The source of the release notes (the tag's text or a `CHANGELOG.md`) is left open, waiting for the owner's decision.

## Context

Berth, Hold and Ledge each had their own release workflow. Ledge's stamped the version from the tag into the repository during the release, so the tagged commit did not hold the version it published, and the signing key sat in the same job that published.

## Decision

- **The version lives in the repository.** A `chore: release X.Y.Z` pull request runs `pnpm version:set X.Y.Z`; once merged, an annotated `vX.Y.Z` tag on that commit starts the release. The workflow refuses a tag that differs from `packages/ledge/package.json`.
- **A tag with a `-` is a pre-release**: the repository stays at `X.Y.Z`, only the packed npm packages get `X.Y.Z-rc.N`, published under `next`; the GitHub release is marked pre-release and never latest, writes no `latest-desktop.json`, and `production` does not move.
- **The signing key stays in a read-only job** (the Windows build); the jobs that publish (npm, GitHub release) never see it.
- **Actions are pinned by commit**, checkouts use `persist-credentials: false` (except the `production` push, which needs its token), one run per ref at a time.
- **`workflow_dispatch` is a dry run**: everything is built and signed, nothing is published.
- After publishing, the workflow reads `latest-desktop.json` back and checks the installer URL it points to.

## Consequences

- A release needs a merged pull request before its tag.
- The URL check reports a broken manifest; it does not prevent it.
- The three projects can share one release checklist (CONTRIBUTING.md › Releasing).
