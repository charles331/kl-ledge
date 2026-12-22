//! Ledge Desktop on Windows without WSL (lot 3, mockup `ledge-windows-native`): which mode Desktop runs in, where the
//! daemon's folder, port and runtime are, and the token read straight from its file.

use std::path::{Path, PathBuf};

use crate::daemon_token::{valid_token, TokenRead};

/// How Desktop reaches its daemon: started by Desktop on this PC, or in WSL as before.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Mode {
    Native,
    Wsl,
}

impl Mode {
    pub fn as_str(self) -> &'static str {
        match self {
            Mode::Native => "native",
            Mode::Wsl => "wsl",
        }
    }
}

/// Docker Desktop's own distributions: they run Docker, not a Linux a user works in, so they never make Desktop use WSL.
const NOT_A_WORKSPACE: [&str; 2] = ["docker-desktop", "docker-desktop-data"];

/// Whether a WSL distribution is one Ledge could run in.
pub fn counts_as_wsl(name: &str) -> bool {
    !NOT_A_WORKSPACE
        .iter()
        .any(|d| d.eq_ignore_ascii_case(name.trim()))
}

/// The mode: `LEDGE_DESKTOP_MODE` (`native` or `wsl`, for tests on a PC that has WSL) when set, else WSL when one of
/// `distros` counts, else native. Outside Windows there is no native mode.
pub fn choose_mode(windows: bool, override_: Option<&str>, distros: &[String]) -> Mode {
    if !windows {
        return Mode::Wsl;
    }
    match override_.map(str::trim) {
        Some(m) if m.eq_ignore_ascii_case("native") => Mode::Native,
        Some(m) if m.eq_ignore_ascii_case("wsl") => Mode::Wsl,
        _ if distros.iter().any(|d| counts_as_wsl(d)) => Mode::Wsl,
        _ => Mode::Native,
    }
}

/// The WSL distributions registered for this user, by name, from the registry (`HKCU\…\Lxss`): no `wsl.exe` is run, so a
/// PC without the WSL feature shows no console and no install prompt. Empty when the key is missing.
#[cfg(windows)]
pub fn wsl_distros() -> Vec<String> {
    use windows::core::{w, PCWSTR, PWSTR};
    use windows::Win32::System::Registry::{
        RegCloseKey, RegEnumKeyExW, RegGetValueW, RegOpenKeyExW, HKEY, HKEY_CURRENT_USER, KEY_READ,
        RRF_RT_REG_SZ,
    };
    let mut key = HKEY::default();
    let opened = unsafe {
        RegOpenKeyExW(
            HKEY_CURRENT_USER,
            w!("Software\\Microsoft\\Windows\\CurrentVersion\\Lxss"),
            0,
            KEY_READ,
            &mut key,
        )
    };
    if opened.is_err() {
        return Vec::new();
    }
    let mut names = Vec::new();
    // A distribution is a subkey named by its GUID; its name is the subkey's `DistributionName`.
    for index in 0..256 {
        let mut sub = [0u16; 128];
        let mut sub_len = sub.len() as u32;
        let listed = unsafe {
            RegEnumKeyExW(
                key,
                index,
                PWSTR(sub.as_mut_ptr()),
                &mut sub_len,
                None,
                PWSTR::null(),
                None,
                None,
            )
        };
        if listed.is_err() {
            break;
        }
        let subkey: Vec<u16> = sub[..sub_len as usize]
            .iter()
            .copied()
            .chain(Some(0))
            .collect();
        let mut value = [0u16; 256];
        let mut size = (value.len() * 2) as u32;
        let read = unsafe {
            RegGetValueW(
                key,
                PCWSTR(subkey.as_ptr()),
                w!("DistributionName"),
                RRF_RT_REG_SZ,
                None,
                Some(value.as_mut_ptr().cast()),
                Some(&mut size),
            )
        };
        if read.is_ok() {
            let chars = (size as usize / 2).saturating_sub(1).min(value.len());
            names.push(String::from_utf16_lossy(&value[..chars]));
        } else {
            // A distribution whose name cannot be read still is one: it keeps Desktop in WSL mode.
            names.push(String::new());
        }
    }
    unsafe {
        let _ = RegCloseKey(key);
    }
    names
}

#[cfg(not(windows))]
pub fn wsl_distros() -> Vec<String> {
    Vec::new()
}

fn non_empty(env: &dyn Fn(&str) -> Option<String>, k: &str) -> Option<String> {
    env(k).filter(|v| !v.is_empty())
}

/// The daemon's folder, as the CLI computes it: `LEDGE_HOME`, else `%USERPROFILE%\.ledge`.
pub fn ledge_home(env: &dyn Fn(&str) -> Option<String>) -> Option<PathBuf> {
    non_empty(env, "LEDGE_HOME")
        .map(PathBuf::from)
        .or_else(|| non_empty(env, "USERPROFILE").map(|h| PathBuf::from(h).join(".ledge")))
}

/// The protocol's port (`PROTOCOL_PORT` in `@ledge/protocol`).
pub const PROTOCOL_PORT: u16 = 47831;

/// The daemon's port, by the daemon's own rule (`packages/ledge/src/port.ts`): `LEDGE_PORT` when it is digits only and a
/// valid port, else the protocol's.
pub fn port(env: &dyn Fn(&str) -> Option<String>) -> u16 {
    env("LEDGE_PORT")
        .filter(|v| !v.is_empty() && v.bytes().all(|b| b.is_ascii_digit()))
        .and_then(|v| v.parse::<u16>().ok())
        .filter(|p| *p != 0)
        .unwrap_or(PROTOCOL_PORT)
}

/// The token from the daemon's file: `Absent` while the daemon has not written it, `Unavailable` on any other failure or
/// a file that does not hold a token.
pub fn read_token_file(path: &Path) -> TokenRead {
    match std::fs::read(path) {
        Ok(bytes) => std::str::from_utf8(&bytes)
            .ok()
            .and_then(valid_token)
            .map_or(TokenRead::Unavailable, TokenRead::Token),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => TokenRead::Absent {
            user: None,
            distro: None,
        },
        Err(_) => TokenRead::Unavailable,
    }
}

/// The Node runtime and the Ledge CLI Desktop runs the daemon with, and the Git Bash the installer brings for Claude Code.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Runtime {
    pub node: PathBuf,
    pub cli: PathBuf,
    /// PortableGit's `bin\bash.exe`, for `CLAUDE_CODE_GIT_BASH_PATH`; none for a developer's runtime.
    pub git_bash: Option<PathBuf>,
    /// PortableGit's `cmd` folder, put first on the daemon's `PATH`; none for a developer's runtime.
    pub git_cmd: Option<PathBuf>,
}

/// Which installer this Ledge Desktop came from: the normal one, or the one that carries the runtime for Windows
/// without WSL. Read from what the install holds, not from a build flag, so installing one kind over the other changes
/// it, and its updates follow (`update_feed`).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum InstallKind {
    Standard,
    NoWsl,
}

impl InstallKind {
    /// As the page reads it (`native_info.kind`).
    pub fn as_str(self) -> &'static str {
        match self {
            InstallKind::Standard => "standard",
            InstallKind::NoWsl => "no-wsl",
        }
    }
}

/// The update feed of the installer that carries the runtime; release.yml publishes it beside `latest-desktop.json`
/// (approved name, mockup `ledge-windows-native` §9; a rename changes it here and in release.yml's `NO_WSL_FEED`).
pub const NO_WSL_FEED: &str =
    "https://github.com/kl-ledge/ledge/releases/latest/download/latest-desktop-no-wsl.json";

/// No-wsl when the installer's runtime is in the resources (`runtime\core\BUILD`, the stamp `assemble.mjs` writes).
pub fn install_kind(resource_dir: Option<&Path>, exists: &dyn Fn(&Path) -> bool) -> InstallKind {
    match resource_dir {
        Some(r) if exists(&r.join("runtime").join("core").join("BUILD")) => InstallKind::NoWsl,
        _ => InstallKind::Standard,
    }
}

/// The feed an install's updates come from: its own kind's, so an update never swaps kinds. None is the endpoint in
/// tauri.conf.json (`latest-desktop.json`).
pub fn update_feed(kind: InstallKind) -> Option<&'static str> {
    match kind {
        InstallKind::Standard => None,
        InstallKind::NoWsl => Some(NO_WSL_FEED),
    }
}

/// Where the daemon's runtime comes from.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum RuntimeSource {
    /// `LEDGE_DESKTOP_NODE` + `LEDGE_DESKTOP_CLI`, both naming files: a developer's node.exe and Ledge's
    /// `dist\cli\index.js`, run as they are.
    Override(Runtime),
    /// The installer's `<resources>\runtime` folder (`core\node.exe`, `core\ledge\dist\cli\index.js`, `git\`), run
    /// from its per-build copy (`runtime::stage`).
    Bundled(PathBuf),
}

/// The developer's variables first, then the installer's runtime; none until one of them exists.
pub fn runtime_source(
    env: &dyn Fn(&str) -> Option<String>,
    resource_dir: Option<&Path>,
    exists: &dyn Fn(&Path) -> bool,
) -> Option<RuntimeSource> {
    if let (Some(node), Some(cli)) = (
        non_empty(env, "LEDGE_DESKTOP_NODE"),
        non_empty(env, "LEDGE_DESKTOP_CLI"),
    ) {
        let rt = Runtime {
            node: node.into(),
            cli: cli.into(),
            git_bash: None,
            git_cmd: None,
        };
        if exists(&rt.node) && exists(&rt.cli) {
            return Some(RuntimeSource::Override(rt));
        }
    }
    let dir = resource_dir?.join("runtime");
    let core = crate::runtime::core_runtime(&dir.join("core"));
    (exists(&core.node) && exists(&core.cli)).then_some(RuntimeSource::Bundled(dir))
}

/// The program `name` on a Windows `PATH` (`;`-separated), by the daemon's rule (`resolveCommand` in
/// `packages/ledge/src/panes/resolve.ts`): its `.exe` or `.com`, never a `.cmd` or `.bat`, which only a shell starts. A
/// name holding a folder separator is refused: the page names a program, never a path.
pub fn resolve_program(name: &str, path: &str, exists: &dyn Fn(&Path) -> bool) -> Option<PathBuf> {
    if name.is_empty() || name.contains(['\\', '/', ':']) {
        return None;
    }
    let lower = name.to_ascii_lowercase();
    let names: Vec<String> = if lower.ends_with(".exe") || lower.ends_with(".com") {
        vec![name.to_string()]
    } else {
        vec![format!("{name}.exe"), format!("{name}.com")]
    };
    path.split(';')
        .filter(|d| !d.is_empty())
        .flat_map(|d| names.iter().map(move |n| Path::new(d).join(n)))
        .find(|p| exists(p))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn env(m: &'static [(&'static str, &'static str)]) -> impl Fn(&str) -> Option<String> {
        move |k| m.iter().find(|(a, _)| *a == k).map(|(_, v)| v.to_string())
    }
    fn names(n: &[&str]) -> Vec<String> {
        n.iter().map(|s| s.to_string()).collect()
    }

    #[test]
    fn native_only_on_windows_with_no_distribution_but_docker_desktop_s() {
        assert_eq!(choose_mode(true, None, &[]), Mode::Native);
        assert_eq!(
            choose_mode(
                true,
                None,
                &names(&["docker-desktop", "Docker-Desktop-Data"])
            ),
            Mode::Native
        );
        assert_eq!(
            choose_mode(true, None, &names(&["docker-desktop", "Ubuntu"])),
            Mode::Wsl
        );
        // A distribution whose name could not be read still counts.
        assert_eq!(choose_mode(true, None, &names(&[""])), Mode::Wsl);
        assert_eq!(choose_mode(false, None, &[]), Mode::Wsl);
    }

    #[test]
    fn ledge_desktop_mode_forces_the_mode_on_windows_only() {
        assert_eq!(
            choose_mode(true, Some("native"), &names(&["Ubuntu"])),
            Mode::Native
        );
        assert_eq!(choose_mode(true, Some(" WSL "), &[]), Mode::Wsl);
        assert_eq!(choose_mode(true, Some("other"), &[]), Mode::Native);
        assert_eq!(choose_mode(false, Some("native"), &[]), Mode::Wsl);
    }

    #[test]
    fn the_folder_and_port_follow_the_daemon_s_rules() {
        assert_eq!(
            ledge_home(&env(&[("USERPROFILE", r"C:\Users\ana")])),
            Some(PathBuf::from(r"C:\Users\ana").join(".ledge"))
        );
        assert_eq!(
            ledge_home(&env(&[
                ("LEDGE_HOME", r"D:\l"),
                ("USERPROFILE", r"C:\Users\ana")
            ])),
            Some(PathBuf::from(r"D:\l"))
        );
        assert_eq!(ledge_home(&env(&[("LEDGE_HOME", "")])), None);
        assert_eq!(port(&env(&[])), 47831);
        assert_eq!(port(&env(&[("LEDGE_PORT", "47900")])), 47900);
        for bad in ["0", "65536", " 47900", "4790x", "-1", ""] {
            let v: &'static str = Box::leak(bad.to_string().into_boxed_str());
            let e = move |k: &str| (k == "LEDGE_PORT").then(|| v.to_string());
            assert_eq!(port(&e), 47831, "{bad:?}");
        }
    }

    fn tmp(name: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!("ledge-native-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        std::fs::create_dir_all(&d).unwrap();
        d
    }

    #[test]
    fn the_token_is_read_from_its_file() {
        let d = tmp("token");
        let f = d.join("token");
        assert_eq!(
            read_token_file(&f),
            TokenRead::Absent {
                user: None,
                distro: None
            }
        );
        let hex = "0123456789abcdef".repeat(4);
        std::fs::write(&f, format!("{hex}\n")).unwrap();
        assert_eq!(read_token_file(&f), TokenRead::Token(hex.clone()));
        std::fs::write(&f, hex.to_uppercase()).unwrap();
        assert_eq!(read_token_file(&f), TokenRead::Unavailable);
        // A folder where the file should be: unavailable, not absent.
        assert_eq!(read_token_file(&d), TokenRead::Unavailable);
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn a_program_is_found_on_the_path_as_its_exe_never_its_cmd() {
        let on = |files: &'static [&'static str]| {
            move |p: &Path| files.iter().any(|f| Path::new(f) == p)
        };
        let path = r"C:\npm;C:\Windows\System32\OpenSSH";
        let ssh = Path::new(r"C:\Windows\System32\OpenSSH").join("ssh.exe");
        let both = on(&[r"C:\npm/ssh.cmd", r"C:\Windows\System32\OpenSSH/ssh.exe"]);
        let found = resolve_program("ssh", path, &|p| both(p) || p == ssh);
        assert_eq!(found, Some(ssh.clone()));
        assert_eq!(
            resolve_program("ssh.exe", path, &|p| p == ssh),
            Some(ssh.clone())
        );
        assert_eq!(
            resolve_program("codex", r"C:\npm", &|p| p.ends_with("codex.cmd")),
            None
        );
        for bad in [r"C:\x\ssh", "../ssh", "C:ssh", ""] {
            assert_eq!(resolve_program(bad, path, &|_| true), None, "{bad}");
        }
    }

    #[test]
    fn an_install_that_carries_the_runtime_follows_the_no_wsl_feed() {
        let res = Path::new(r"C:\app");
        let build = res.join("runtime").join("core").join("BUILD");
        let carries = |p: &Path| p == build;
        assert_eq!(install_kind(Some(res), &carries), InstallKind::NoWsl);
        assert_eq!(install_kind(Some(res), &|_| false), InstallKind::Standard);
        assert_eq!(install_kind(None, &|_| true), InstallKind::Standard);
        assert_eq!(update_feed(InstallKind::NoWsl), Some(NO_WSL_FEED));
        assert_eq!(update_feed(InstallKind::Standard), None);
        assert_eq!(InstallKind::NoWsl.as_str(), "no-wsl");
        assert_eq!(InstallKind::Standard.as_str(), "standard");
        assert!(NO_WSL_FEED.starts_with("https://"));
    }

    #[test]
    fn the_runtime_comes_from_the_developer_s_variables_then_the_installer_s() {
        let all = |_: &Path| true;
        let none = |_: &Path| false;
        let dev = env(&[
            ("LEDGE_DESKTOP_NODE", r"C:\n\node.exe"),
            ("LEDGE_DESKTOP_CLI", r"C:\l\index.js"),
        ]);
        assert_eq!(
            runtime_source(&dev, Some(Path::new(r"C:\app")), &all),
            Some(RuntimeSource::Override(Runtime {
                node: r"C:\n\node.exe".into(),
                cli: r"C:\l\index.js".into(),
                git_bash: None,
                git_cmd: None,
            }))
        );
        let res = Path::new(r"C:\app");
        assert_eq!(
            runtime_source(&env(&[]), Some(res), &all),
            Some(RuntimeSource::Bundled(res.join("runtime")))
        );
        // The installer's runtime counts once its node.exe and CLI are there.
        let core = res.join("runtime").join("core");
        let only = |p: &Path| {
            p == core.join("node.exe")
                || p == core.join("ledge").join("dist").join("cli").join("index.js")
        };
        assert_eq!(
            runtime_source(&env(&[]), Some(res), &only),
            Some(RuntimeSource::Bundled(res.join("runtime")))
        );
        // Variables naming missing files fall back to the installer's; nothing anywhere is no runtime.
        assert_eq!(runtime_source(&dev, Some(res), &none), None);
        assert_eq!(runtime_source(&dev, None, &none), None);
        assert_eq!(
            runtime_source(
                &env(&[("LEDGE_DESKTOP_NODE", r"C:\n\node.exe")]),
                None,
                &all
            ),
            None
        );
    }
}
