# crates/ledge-native

Win32 helpers shared by Ledge Desktop and its island: autostart, browser opening, the daemon token, desktop
integration, PTYs (`portable-pty`), shells, Windows Terminal focus and opening (`wt.exe`), WSL keep-alive.

## Build and test

- The `windows` crate sits behind `cfg(windows)`. `cargo test -p ledge-native` runs off Windows: 49 tests passed on
  Linux with rustc 1.100.1.
- `rust-toolchain.toml` at the root pins Rust 1.100.1; rustup installs it on first use. The locked crates need 1.90 or
  later (`tauri-plugin-autostart` 2.7 and the rest of Tauri 2.10 use Cargo edition 2024).
- `cargo test --workspace` also builds `apps/desktop/src-tauri`. The release workflow runs it on `windows-latest`, with
  the pinned version, after `pnpm tauri build`. When that crate was not built, say so.
- `pnpm --filter desktop tauri dev|build` is the Windows app. It does not run from WSL.

## Rules

- Everything that crosses into WSL (`wsl.exe`, paths, the daemon token) handles a stopped or slow WSL without hanging
  the app.
- No token value in a log or an error.
