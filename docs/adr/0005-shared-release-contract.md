# 0005 — Ledge follows the release contract shared with Berth and Hold

Status: accepted (2026-12-21), merged in kl-ledge/ledge#173. Amended the same day, on the owner's decision: the notes come from `CHANGELOG.md`, as in Berth.

## Context

Berth, Hold and Ledge each had their own release workflow. Ledge's stamped the version from the tag into the repository during the release, so the tagged commit did not hold the version it published, and the signing key sat in the same job that published.

## Decision

- **The version lives in the repository.** A `chore: release X.Y.Z` pull request runs `pnpm version:set X.Y.Z`; once merged, an annotated `vX.Y.Z` tag on that commit starts the release. The workflow refuses a tag that differs from `packages/ledge/package.json`.
- **A tag with a `-` is a pre-release**: the repository stays at `X.Y.Z`, only the packed npm packages get `X.Y.Z-rc.N`, published under `next`; the GitHub release is marked pre-release and never latest, writes no `latest-desktop.json`, and `production` does not move.
- **The signing key stays in a read-only job** (the Windows build); the jobs that publish (npm, GitHub release) never see it.
- **The notes come from `CHANGELOG.md`.** `pnpm version:set X.Y.Z` prepends a `## X.Y.Z - <date>` section built from the Conventional Commit subjects since the last final tag (Features, Fixes, Other; `scripts/changelog.mjs`, ported from Berth), and refuses a version that already has one; the `chore: release` pull request is where it is read and fixed. The workflow publishes that section as the GitHub release's notes and as `latest-desktop.json`'s, titles the release « Ledge vX.Y.Z », and refuses a tag whose version has no section before npm publishes. A pre-release reads its base version's section. The history before 0.81.0 stays on the GitHub releases.
- **Actions are pinned by commit**, checkouts use `persist-credentials: false` (except the `production` push, which needs its token), one run per ref at a time.
- **`workflow_dispatch` is a dry run**: everything is built and signed, nothing is published.
- After publishing, the workflow reads `latest-desktop.json` back and checks the installer URL it points to.

## Consequences

- A release needs a merged pull request before its tag.
- The URL check reports a broken manifest; it does not prevent it.
- The three projects can share one release checklist (CONTRIBUTING.md › Releasing).
