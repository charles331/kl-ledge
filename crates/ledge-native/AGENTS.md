# crates/ledge-native

Win32 helpers shared by Ledge Desktop and its island: autostart, browser opening, the daemon token, desktop
integration, PTYs (`portable-pty`), shells, Windows Terminal focus and opening (`wt.exe`), WSL keep-alive.

## Build and test

- The `windows` crate sits behind `cfg(windows)`. `cargo test -p ledge-native` runs off Windows: 49 tests passed on
  Linux with rustc 1.83.
- `cargo test --workspace` also builds `apps/desktop/src-tauri`. rustc 1.83 stops on `tauri-plugin-autostart` 2.7, which
  needs Cargo edition 2024. CI uses `dtolnay/rust-toolchain@stable` on `windows-latest`, after `pnpm tauri build`. There
  is no `rust-toolchain` file. When that crate was not built, say so.
- `pnpm --filter desktop tauri dev|build` is the Windows app. It does not run from WSL.

## Rules

- Everything that crosses into WSL (`wsl.exe`, paths, the daemon token) handles a stopped or slow WSL without hanging
  the app.
- No token value in a log or an error.
