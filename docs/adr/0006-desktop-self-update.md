# 0006 — Desktop's self-update is driven from Rust, on the Berth model

Status: proposed (2026-12-21), on branch `feat/desktop-self-update`. Accepted once merged. Model: kl-ledge/berth `docs/adr/0014-self-update.md`.

## Context

Desktop's updater ran in the view (`@tauri-apps/plugin-updater` from JavaScript): a check at start and every six hours, then the download only after the user's click, with a progress bar. The main window held `updater:default` and `process:allow-restart`. A check at logon often failed because the network was not up, and a hanging connection could hold the check until Desktop restarted.

## Decision

- **Rust drives the updater** (`apps/desktop/src-tauri/src/update.rs`). No window may call the plugin nor restart the app: the views read the state (`update_state`, the `update://state` event) and send `update_check`, `update_install` and `update_set_auto`.
- **First check two minutes after start, then every six hours**; after a failure, retries after five minutes, then thirty, then six hours. Every request, the download included, gives up after five minutes. A debug build never checks by itself.
- **Download and verify in the background**: the view says an update is ready only once its installer is in memory. **Nothing installs without the user's click.**
- **`requireSignedVersion: true`**: the `.sig` that `tauri build` writes carries `version:<x.y.z>` in its signed trusted comment (seen on v0.80.0), so a tampered manifest cannot pair a new version number with an older installer.
- The plugin exits with `std::process::exit`, which skips `RunEvent::Exit`: its `on_before_exit` hook closes the terminals instead; if the installer then cannot start, Desktop restarts itself.
- The automatic-check switch, the « Vérifier » button and « Quoi de neuf » stay as they are.

## Consequences

- The installing state has no percentage any more: the download is done before the button appears.
- The daemon's npm update (ADR 0002) is unchanged.
- To check on the bench once a release with this code is out: the update shows as ready a few minutes after start, the install restarts Desktop with its notch, and no terminal process is left behind.
