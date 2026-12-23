# Architecture decisions

One file per decision that shapes Ledge beyond a single feature: `NNNN-<subject>.md`, numbered in order, in English, with the sections Status, Context, Decision and Consequences (the format of kl-ledge/berth and kl-ledge/hold). A decision is never rewritten to say something else: a later ADR supersedes it, and the old one's Status says by which.

0001 to 0004 were written on 2026-12-21, after the fact, from the specs and the code of the time; their Context names the spec they come from.

| ADR | Decision | Status |
|---|---|---|
| [0001](0001-desktop-carries-the-notch.md) | Ledge Desktop carries the notch: one Windows app | Accepted |
| [0002](0002-daemon-npm-package-in-wsl.md) | The daemon is the npm package `@paradow/ledge`, run by systemd in WSL | Accepted |
| [0003](0003-relay-and-phone-on-railway.md) | The relay and the phone app run on Railway, deployed from the `production` branch | Accepted |
| [0004](0004-updater-signing-key.md) | Desktop's updates are signed with a minisign key held only in the repository's secrets | Accepted |
| [0005](0005-shared-release-contract.md) | Ledge follows the release contract shared with Berth and Hold | Accepted |
| [0006](0006-desktop-self-update.md) | Desktop's self-update is driven from Rust, on the Berth model | Accepted |
| [0007](0007-pane-host-protocol-change.md) | A pane host protocol change keeps the agents of the host before (plan, built with the first change) | Accepted |
