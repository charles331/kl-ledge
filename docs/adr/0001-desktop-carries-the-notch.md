# 0001 — Ledge Desktop carries the notch

Status: accepted (2026-10-18). Written after the fact on 2026-12-21 from `docs/superpowers/specs/2026-10-18-single-app-notch-design.md`.

## Context

Until October 2026 Ledge was two Windows programs, each with its installer, tray icon, login item and updater: the island (`ledge-overlay.exe`, `apps/overlay`) and Ledge Desktop (`ledge-desktop.exe`, `apps/desktop`). On 2026-10-18 the owner could no longer see the notch although Settings said it was visible: `ledge-overlay.exe` was simply not running, and nothing started it again. The owner asked for one install, one tray icon, and quitting Desktop to close the notch too.

## Decision

- **One Tauri process, Ledge Desktop**, with two windows: `main` and `notch` (transparent, always on top, off the taskbar and Alt+Tab, never focused by default).
- **`apps/overlay` stays a web app**, built into Desktop's notch window. It has no native shell of its own: the only file that calls `invoke` is `apps/overlay/src/tauri/bridge.ts`; the native side is `apps/desktop/src-tauri/src/notch.rs`.
- One tray icon, one login item (`--minimized`), one single-instance lock, one updater (`latest-desktop.json`).
- Closing `main` sends it to the tray and leaves the notch; « Quitter » closes both.
- The Desktop installer removes the old « Ledge » program if present.
- The UI says « Encoche » / « Notch »; internal names (`island`, `apps/overlay`, `~/.ledge/island.json`) are unchanged.

## Consequences

- A notch regression is a Desktop release: the island no longer ships on its own.
- The notch must never set a window region (`SetWindowRgn` turned clear pixels white in v0.3.2); click-through is the cursor poller toggling `set_ignore_cursor_events`.
- A notch window owned by a hidden window showed in Alt+Tab and was counted by Berth; it is owned by a visible 0×0 tool window instead (v0.76.1).
- Desktop's capabilities are split per window (`default.json`, `notch.json`, popouts): the notch gets only what it needs.
