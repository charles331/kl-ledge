//! Ledge Desktop on Windows without WSL (lot 3, mockup `ledge-windows-native`): the mode chosen once at launch, the
//! daemon Desktop keeps running in that mode, and what the page asks about it (`native_info`, `native_daemon_state`,
//! `native_daemon_restart`, the event `ledge://native-daemon`). In WSL mode none of this runs.

use std::path::PathBuf;
use std::sync::OnceLock;

use ledge_native::native::{self, InstallKind, Mode};
use ledge_native::supervisor::{DaemonState, Supervisor};
use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager};

/// The event the page follows the daemon's state with.
pub const EVENT: &str = "ledge://native-daemon";

/// What the launch decided, for the life of the process.
pub struct Native {
    pub mode: Mode,
    pub port: u16,
    /// The daemon's folder (`LEDGE_HOME`, else `%USERPROFILE%\.ledge`); none without either variable.
    pub home: Option<PathBuf>,
    supervisor: OnceLock<Supervisor>,
}

fn env(k: &str) -> Option<String> {
    std::env::var(k).ok()
}

impl Native {
    /// Reads the mode once: Windows with no WSL distribution but Docker Desktop's, or `LEDGE_DESKTOP_MODE`.
    pub fn detect() -> Native {
        let mode = native::choose_mode(
            cfg!(windows),
            env("LEDGE_DESKTOP_MODE").as_deref(),
            &native::wsl_distros(),
        );
        Native {
            mode,
            port: native::port(&env),
            home: native::ledge_home(&env),
            supervisor: OnceLock::new(),
        }
    }

    pub fn is_native(&self) -> bool {
        self.mode == Mode::Native
    }
}

/// Starts the supervisor in native mode; nothing in WSL mode. Called once, from `setup`.
pub fn start(app: &AppHandle) {
    let n = app.state::<Native>();
    if !n.is_native() {
        return;
    }
    let Some(home) = n.home.clone() else {
        return;
    };
    #[cfg(windows)]
    {
        let resources = app.path().resource_dir().ok();
        let source = native::runtime_source(&env, resources.as_deref(), &|p| p.is_file());
        // The installer's runtime runs from its copy in Desktop's local app data (`%LOCALAPPDATA%\<identifier>`), which a
        // roaming profile does not carry.
        let root = app
            .path()
            .app_local_data_dir()
            .ok()
            .map(|d| d.join("runtime"));
        let emitter = app.clone();
        let ops = ledge_native::supervisor::windows_ops(
            source,
            root,
            home,
            n.port,
            Box::new(move |s| {
                let _ = emitter.emit(EVENT, payload(s));
            }),
        );
        let _ = n
            .supervisor
            .set(Supervisor::start(ops, ledge_native::supervisor::BACKOFF));
    }
    #[cfg(not(windows))]
    let _ = home;
}

/// Which installer this Desktop came from (`native::install_kind`), from its resources.
pub fn install_kind(app: &AppHandle) -> InstallKind {
    let resources = app.path().resource_dir().ok();
    native::install_kind(resources.as_deref(), &|p| p.is_file())
}

#[derive(Serialize)]
pub struct NativeInfo {
    mode: &'static str,
    port: u16,
    /// `standard` or `no-wsl`, in either mode: what À propos says, and what tells a normal install on a PC without WSL
    /// (native mode, no runtime) from a broken one.
    kind: &'static str,
}

/// The mode, the daemon's port and the install's kind, read once by the page before its first render.
#[tauri::command]
pub fn native_info(app: AppHandle, n: tauri::State<Native>) -> NativeInfo {
    NativeInfo {
        mode: n.mode.as_str(),
        port: n.port,
        kind: install_kind(&app).as_str(),
    }
}

/// What the page receives: `{ state: "starting" }`, `{ state: "running" }`, `{ state: "stopped", retryAt }`.
pub fn payload(s: DaemonState) -> serde_json::Value {
    match s {
        DaemonState::Starting => serde_json::json!({ "state": "starting" }),
        DaemonState::Running => serde_json::json!({ "state": "running" }),
        DaemonState::Stopped { retry_at } => {
            serde_json::json!({ "state": "stopped", "retryAt": retry_at })
        }
    }
}

/// The daemon's state; `null` in WSL mode and until the supervisor's first check (the event follows it).
#[tauri::command]
pub fn native_daemon_state(n: tauri::State<Native>) -> Option<serde_json::Value> {
    n.supervisor.get()?.state().map(payload)
}

/// « Relancer maintenant »: tries now when the daemon is stopped; nothing otherwise.
#[tauri::command]
pub fn native_daemon_restart(n: tauri::State<Native>) {
    if let Some(s) = n.supervisor.get() {
        s.restart_now();
    }
}

/// The token in native mode, from the daemon's own file: `{ kind: "token", token }`, `{ kind: "absent" }` until the
/// daemon writes it, `{ kind: "unavailable" }` otherwise. Never logged.
pub fn token(n: &Native) -> serde_json::Value {
    use ledge_native::daemon_token::TokenRead;
    match n
        .home
        .as_ref()
        .map(|h| native::read_token_file(&h.join("token")))
    {
        Some(TokenRead::Token(token)) => serde_json::json!({ "kind": "token", "token": token }),
        Some(TokenRead::Absent { .. }) => serde_json::json!({ "kind": "absent" }),
        _ => serde_json::json!({ "kind": "unavailable" }),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_page_gets_the_states_in_its_own_words() {
        assert_eq!(
            payload(DaemonState::Starting),
            serde_json::json!({ "state": "starting" })
        );
        assert_eq!(
            payload(DaemonState::Running),
            serde_json::json!({ "state": "running" })
        );
        assert_eq!(
            payload(DaemonState::Stopped {
                retry_at: 1_766_400_000_000
            }),
            serde_json::json!({ "state": "stopped", "retryAt": 1_766_400_000_000u64 })
        );
    }

    #[test]
    fn the_token_comes_from_the_daemon_s_folder() {
        let d = std::env::temp_dir().join(format!("ledge-desktop-native-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        std::fs::create_dir_all(&d).unwrap();
        let n = Native {
            mode: Mode::Native,
            port: 47831,
            home: Some(d.clone()),
            supervisor: OnceLock::new(),
        };
        assert_eq!(token(&n), serde_json::json!({ "kind": "absent" }));
        let hex = "ab".repeat(32);
        std::fs::write(d.join("token"), &hex).unwrap();
        assert_eq!(
            token(&n),
            serde_json::json!({ "kind": "token", "token": hex })
        );
        let none = Native { home: None, ..n };
        assert_eq!(token(&none), serde_json::json!({ "kind": "unavailable" }));
        assert_eq!(
            native_info_of(&none),
            serde_json::json!({ "mode": "native", "port": 47831, "kind": "no-wsl" })
        );
        let _ = std::fs::remove_dir_all(&d);
    }

    fn native_info_of(n: &Native) -> serde_json::Value {
        serde_json::to_value(NativeInfo {
            mode: n.mode.as_str(),
            port: n.port,
            kind: InstallKind::NoWsl.as_str(),
        })
        .unwrap()
    }
}
