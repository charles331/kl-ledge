/// The marker left once launch at login was switched on by default, so a later "off" in Settings sticks across restarts
/// and upgrades. It lives in the app's config dir (`%APPDATA%\<app identifier>`; the island's is `be.paradow.ledge`).
pub const MARKER: &str = "autostart-default";

/// Whether this start should switch launch at login on: the first start of an installed build only.
pub fn by_default(debug: bool, marker_exists: bool) -> bool {
    !debug && !marker_exists
}

/// The version of the last start, beside the marker: a start into another version follows an install or an update.
pub const LAST_VERSION: &str = "last-version";

/// Whether the login item's `--minimized` start stays in the tray. The updater restarts the app with the arguments of the
/// process it replaces, so an update installed from a window opened by the login item comes back with `--minimized` too:
/// a start into a version that is not the last one run (or with no record yet) follows an install, and shows the window.
pub fn stays_in_tray(minimized: bool, last_version: Option<&str>, current: &str) -> bool {
    minimized && last_version.map(str::trim) == Some(current)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn launch_at_login_is_switched_on_once_by_an_installed_build() {
        assert!(by_default(false, false));
        assert!(!by_default(false, true));
        assert!(!by_default(true, false));
    }
    #[test]
    fn only_a_login_start_into_the_version_already_run_stays_in_the_tray() {
        assert!(stays_in_tray(true, Some("0.79.3"), "0.79.3"));
        assert!(stays_in_tray(true, Some("0.79.3\n"), "0.79.3"));
        // The updater's restart carries the replaced process's `--minimized`: the new version shows its window.
        assert!(!stays_in_tray(true, Some("0.79.2"), "0.79.3"));
        // No record yet: the first start of this build, from an install or an update by a build without the record.
        assert!(!stays_in_tray(true, None, "0.79.3"));
        assert!(!stays_in_tray(false, Some("0.79.3"), "0.79.3"));
    }
}
