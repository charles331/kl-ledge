# 0002 — The daemon is an npm package run by systemd in WSL

Status: accepted (2026-10-12). Written after the fact on 2026-12-21 from `docs/superpowers/specs/2026-10-12-auto-update-design.md` and the README.

## Context

The agents Ledge watches (Claude Code, Codex, Cursor Agent, Antigravity CLI, OMP) run in WSL, in tmux. Ledge's source of truth for sessions has to live beside them, not on Windows. Updating it used to be `git pull && pnpm install && build && systemctl --user restart` by hand.

## Decision

- **The daemon and the `ledge` CLI are one npm package, `@paradow/ledge`** (`ledge` was taken on npm), installed globally in WSL. Its version is the release's version: one tag versions the daemon and the apps together, because the protocol changes on both sides at once.
- **`ledge setup` installs a systemd user service**, `ledge-daemon.service` (`Restart=on-failure`), and enables linger, so the daemon runs from WSL boot. On Windows, Desktop keeps a hidden `wsl.exe --exec sleep infinity` so WSL stays up while Ledge runs.
- **The daemon listens on loopback only**, checks `Host` and `Origin`, and requires the token in `~/.ledge/token` (mode 0600).
- **Desktop drives the daemon's update; the daemon runs it**: `npm i -g @paradow/ledge@<version>`, then a service restart, refused when it would close live sessions or when the daemon runs from a git clone or without systemd.
- Ledge's agents run on their own tmux server, `tmux -L ledge`. The owner's default server is read and attached, never reconfigured.

## Consequences

- The tmux server can be born in the service's cgroup; with the default `KillMode=control-group` a restart kills every agent. The unit uses `KillMode=process`, and a restart is never used to try a change.
- The daemon and Desktop are deployed separately and may differ in version: every new wire field is optional or has a default (`@ledge/protocol`).
- A release publishes npm first, then the installer: when Desktop sees a version, its daemon package exists.
