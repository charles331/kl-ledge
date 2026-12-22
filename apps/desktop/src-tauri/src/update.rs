//! Ledge Desktop's own updates, through `tauri-plugin-updater`, driven from Rust only (the model of kl-ledge/berth's
//! ADR 0014). The views never call the plugin: they read the state (`update_state`, the `update://state` event) and send
//! `update_check`, `update_install` and `update_set_auto`.
//!
//! A release build asks the feed two minutes after start (the network is often not up at logon), then every six hours;
//! after a failure it retries after five minutes, then thirty, then six hours ([`next_check_delay`]). A newer version is
//! downloaded and its signature verified at once, in the background, and kept in memory: only then does the state say
//! `ready` and the views offer to install it. Nothing installs without the user's click. While an update is on its way or
//! ready, the loop stops asking. Every request, the download included, gives up after five minutes ([`REQUEST_TIMEOUT`]).
//!
//! The plugin runs the NSIS installer (passive, it restarts Ledge Desktop when done) and ends the process with
//! `std::process::exit`, so `RunEvent::Exit` never runs: its `on_before_exit` hook closes the terminals instead, as the
//! exit does. If the installer then cannot be started, the terminals are gone, so Ledge Desktop restarts itself.
//!
//! A debug build never checks on its own: it would replace itself with the release.

use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Mutex, PoisonError};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager};
use tauri_plugin_updater::{Update, UpdaterExt};

use crate::pty;

/// Delay between the start of Ledge Desktop and its first update check.
pub const FIRST_CHECK_DELAY: Duration = Duration::from_secs(2 * 60);

/// Longest time for one request to the feed, the installer's download included.
pub const REQUEST_TIMEOUT: Duration = Duration::from_secs(5 * 60);

/// The event every window receives when the state changes.
pub const STATE_EVENT: &str = "update://state";

/// Where Ledge Desktop's own update stands, as the views read it.
#[derive(Debug, Clone, PartialEq, Eq, Default, Serialize)]
#[serde(tag = "state", rename_all = "camelCase")]
pub enum UpdateView {
    /// No check has run yet.
    #[default]
    Idle,
    /// Asking the feed for a newer version.
    Checking,
    /// The last check found nothing newer.
    UpToDate,
    /// A newer version is downloading and being verified.
    Downloading { version: String },
    /// A newer version is downloaded and verified, waiting for the user's click.
    Ready { version: String, notes: String },
    /// The installer is starting; Ledge Desktop is about to exit.
    Installing { version: String },
    /// The last check, download or install failed; Ledge Desktop tries again later.
    Failed { during: Stage },
}

/// What failed.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Stage {
    Check,
    Install,
}

impl UpdateView {
    /// Whether a check, periodic or asked for by the user, may run now: never while one runs, while an installer is on
    /// its way or ready, or while it installs.
    pub fn wants_check(&self) -> bool {
        matches!(
            self,
            UpdateView::Idle | UpdateView::UpToDate | UpdateView::Failed { .. }
        )
    }
}

/// Delay before the next check, given how many checks in a row have failed: six hours, or five minutes after a first
/// failure, then thirty, then six hours again.
pub fn next_check_delay(consecutive_failures: u32) -> Duration {
    let minutes = match consecutive_failures {
        1 => 5,
        2 => 30,
        _ => 6 * 60,
    };
    Duration::from_secs(minutes * 60)
}

/// The state the views read: where the update stands, whether the periodic check is on, and when the feed last answered
/// (milliseconds since the epoch).
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateSnapshot {
    #[serde(flatten)]
    pub view: UpdateView,
    pub auto: bool,
    pub checked_at: Option<u64>,
}

/// The update state, the downloaded installer waiting for the user, and whether the stop before the installer ran.
pub struct Updates {
    snapshot: Mutex<UpdateSnapshot>,
    ready: Mutex<Option<Downloaded>>,
    stopped: AtomicBool,
}

impl Default for Updates {
    fn default() -> Self {
        Self {
            snapshot: Mutex::new(UpdateSnapshot {
                view: UpdateView::Idle,
                auto: true,
                checked_at: None,
            }),
            ready: Mutex::new(None),
            stopped: AtomicBool::new(false),
        }
    }
}

/// An update and its verified installer.
struct Downloaded {
    update: Update,
    bytes: Vec<u8>,
}

fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

fn snapshot(app: &AppHandle) -> UpdateSnapshot {
    app.state::<Updates>()
        .snapshot
        .lock()
        .unwrap_or_else(PoisonError::into_inner)
        .clone()
}

/// Changes the state and tells every window.
fn put(app: &AppHandle, change: impl FnOnce(&mut UpdateSnapshot)) {
    let snap = {
        let state = app.state::<Updates>();
        let mut s = state
            .snapshot
            .lock()
            .unwrap_or_else(PoisonError::into_inner);
        change(&mut s);
        s.clone()
    };
    let _ = app.emit(STATE_EVENT, snap);
}

/// Starts the check loop on its own thread, in a release build. [`Updates`] is managed by the builder, before any window
/// can ask for the state.
pub fn start(app: &AppHandle) {
    if cfg!(debug_assertions) {
        return;
    }
    let app = app.clone();
    std::thread::spawn(move || {
        std::thread::sleep(FIRST_CHECK_DELAY);
        let mut failures = 0;
        loop {
            if snapshot(&app).auto && begin(&app) {
                failures = if tauri::async_runtime::block_on(check_once(&app)) {
                    0
                } else {
                    failures + 1
                };
            }
            std::thread::sleep(next_check_delay(failures));
        }
    });
}

/// Claims the check and shows it as running; `false` when none may run now.
fn begin(app: &AppHandle) -> bool {
    let state = app.state::<Updates>();
    let begun = {
        let mut s = state
            .snapshot
            .lock()
            .unwrap_or_else(PoisonError::into_inner);
        if s.view.wants_check() {
            s.view = UpdateView::Checking;
            true
        } else {
            false
        }
    };
    if begun {
        let _ = app.emit(STATE_EVENT, snapshot(app));
    }
    begun
}

/// Asks the feed once and downloads a newer version, after [`begin`] claimed the check. Returns whether it all went well.
async fn check_once(app: &AppHandle) -> bool {
    let builder = app
        .updater_builder()
        .timeout(REQUEST_TIMEOUT)
        .on_before_exit(stop_hook(app));
    // An install follows its own kind's feed, so an update never swaps kinds: the installer that carries the runtime
    // reads its own manifest, the normal one keeps tauri.conf.json's.
    let kind = crate::native::install_kind(app);
    let built = match ledge_native::native::update_feed(kind).map(tauri::Url::parse) {
        None => builder.build(),
        Some(Ok(feed)) => builder.endpoints(vec![feed]).and_then(|b| b.build()),
        Some(Err(e)) => Err(tauri_plugin_updater::Error::UrlParse(e)),
    };
    let found = match built {
        Ok(updater) => updater.check().await,
        Err(e) => Err(e),
    };
    let at = now_ms();
    let update = match found {
        Ok(Some(update)) => update,
        Ok(None) => {
            put(app, |s| {
                s.view = UpdateView::UpToDate;
                s.checked_at = Some(at);
            });
            return true;
        }
        Err(e) => {
            eprintln!("update: check: {e}");
            put(app, |s| {
                s.view = UpdateView::Failed {
                    during: Stage::Check,
                }
            });
            return false;
        }
    };
    let version = update.version.clone();
    let notes = update.body.clone().unwrap_or_default();
    put(app, |s| {
        s.view = UpdateView::Downloading {
            version: version.clone(),
        };
        s.checked_at = Some(at);
    });
    match update.download(|_, _| {}, || {}).await {
        Ok(bytes) => {
            *app.state::<Updates>()
                .ready
                .lock()
                .unwrap_or_else(PoisonError::into_inner) = Some(Downloaded { update, bytes });
            put(app, |s| s.view = UpdateView::Ready { version, notes });
            true
        }
        Err(e) => {
            eprintln!("update: download of {version}: {e}");
            put(app, |s| {
                s.view = UpdateView::Failed {
                    during: Stage::Check,
                }
            });
            false
        }
    }
}

/// The plugin's `on_before_exit`: what `RunEvent::Exit` does, which the plugin's `std::process::exit` skips.
fn stop_hook(app: &AppHandle) -> impl Fn() + Send + Sync + 'static {
    let app = app.clone();
    move || {
        app.state::<pty::PtyState>().close_all();
        app.state::<Updates>().stopped.store(true, Ordering::SeqCst);
    }
}

/// Main thread. On success the plugin exits the process and never returns.
fn install(app: &AppHandle, ready: &Downloaded) {
    if let Err(e) = ready.update.install(&ready.bytes) {
        eprintln!("update: install: {e}");
        if app.state::<Updates>().stopped.load(Ordering::SeqCst) {
            // The terminals are closed: start again rather than run on without them.
            app.restart();
        }
        put(app, |s| {
            s.view = UpdateView::Failed {
                during: Stage::Install,
            }
        });
    }
}

/// The state, for a view that starts after the last event.
#[tauri::command]
pub fn update_state(app: AppHandle) -> UpdateSnapshot {
    snapshot(&app)
}

/// Checks now, at the user's request, beside the periodic loop, whose pace it leaves alone. Does nothing while a check or
/// a download runs, once an update is ready, or in a debug build.
#[tauri::command]
pub fn update_check(app: AppHandle) {
    if cfg!(debug_assertions) {
        return;
    }
    std::thread::spawn(move || {
        if begin(&app) {
            tauri::async_runtime::block_on(check_once(&app));
        }
    });
}

/// Installs the downloaded update, on the user's click; does nothing without one.
#[tauri::command]
pub fn update_install(app: AppHandle) {
    let taken = app
        .state::<Updates>()
        .ready
        .lock()
        .unwrap_or_else(PoisonError::into_inner)
        .take();
    let Some(ready) = taken else {
        return;
    };
    let version = ready.update.version.clone();
    put(&app, |s| s.view = UpdateView::Installing { version });
    let handle = app.clone();
    if let Err(e) = app.run_on_main_thread(move || install(&handle, &ready)) {
        // The installer went with the closure: check again rather than show « prête ».
        eprintln!("update: install not posted: {e}");
        put(&app, |s| {
            s.view = UpdateView::Failed {
                during: Stage::Install,
            }
        });
    }
}

/// Turns the periodic check on or off. The view sends its saved choice at every start, so only a switch from off to on
/// (Réglages) checks at once: the start keeps its two-minute wait.
#[tauri::command]
pub fn update_set_auto(app: AppHandle, on: bool) {
    let was = snapshot(&app).auto;
    put(&app, |s| s.auto = on);
    if on && !was {
        update_check(app);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const MIN: Duration = Duration::from_secs(60);

    #[test]
    fn first_check_waits_two_minutes_and_a_request_five_at_most() {
        assert_eq!(FIRST_CHECK_DELAY, 2 * MIN);
        assert_eq!(REQUEST_TIMEOUT, 5 * MIN);
    }

    #[test]
    fn failures_retry_after_five_then_thirty_minutes_then_six_hours() {
        assert_eq!(next_check_delay(0), 6 * 60 * MIN);
        assert_eq!(next_check_delay(1), 5 * MIN);
        assert_eq!(next_check_delay(2), 30 * MIN);
        assert_eq!(next_check_delay(3), 6 * 60 * MIN);
        assert_eq!(next_check_delay(u32::MAX), 6 * 60 * MIN);
    }

    #[test]
    fn checks_only_when_nothing_is_pending() {
        assert!(UpdateView::Idle.wants_check());
        assert!(UpdateView::UpToDate.wants_check());
        assert!(UpdateView::Failed {
            during: Stage::Check
        }
        .wants_check());
        assert!(UpdateView::Failed {
            during: Stage::Install
        }
        .wants_check());
        assert!(!UpdateView::Checking.wants_check());
        let v = "0.81.0".to_owned();
        assert!(!UpdateView::Downloading { version: v.clone() }.wants_check());
        assert!(!UpdateView::Ready {
            version: v.clone(),
            notes: String::new()
        }
        .wants_check());
        assert!(!UpdateView::Installing { version: v }.wants_check());
    }

    #[test]
    fn the_snapshot_serializes_flat_with_a_state_tag() {
        let s = UpdateSnapshot {
            view: UpdateView::Ready {
                version: "0.81.0".into(),
                notes: "n".into(),
            },
            auto: true,
            checked_at: Some(5),
        };
        assert_eq!(
            serde_json::to_value(&s).unwrap(),
            serde_json::json!({"state": "ready", "version": "0.81.0", "notes": "n", "auto": true, "checkedAt": 5})
        );
        let f = UpdateSnapshot {
            view: UpdateView::Failed {
                during: Stage::Install,
            },
            auto: false,
            checked_at: None,
        };
        assert_eq!(
            serde_json::to_value(&f).unwrap(),
            serde_json::json!({"state": "failed", "during": "install", "auto": false, "checkedAt": null})
        );
    }
}
