//! The runtime Ledge Desktop's Windows installer carries (lot 4, `scripts/windows-runtime/`), as Desktop runs it: copied
//! from the installer's folder to `<local app data>\runtime\`, once per build for node.exe and Ledge (`core-<build>`)
//! and once per Git version for PortableGit (`git-<version>`). The installer's folder is never run from: an update
//! rewrites it while the daemon, the pane host and Git Bash hold their files open. A copy stays while a process runs
//! from it (the pane host of agents started before an update); later launches remove the others.

use std::io;
use std::path::{Path, PathBuf};

use crate::native::Runtime;

/// The file a finished copy holds: a copy without it was cut short and is made again.
const COMPLETE: &str = ".complete";

/// The file in a `core-<build>` copy that names the `git-<version>` copy its daemon gives the agents: that Git stays as
/// long as the core copy does, since agents started under it call its Git Bash for every command.
const GIT_OF: &str = "GIT";

/// Runs `f` again while Windows answers that another program (an antivirus, the indexer) holds a file: 6 tries, 50 ms
/// then doubling, as `packages/ledge/src/fs-retry.ts` does. Any other error, or the last one, is returned.
fn held<T>(mut f: impl FnMut() -> io::Result<T>) -> io::Result<T> {
    let mut delay = std::time::Duration::from_millis(50);
    for i in 1.. {
        match f() {
            Err(e) if i < 6 && is_held(&e) => {
                std::thread::sleep(delay);
                delay *= 2;
            }
            r => return r,
        }
    }
    unreachable!()
}

/// Access denied, a sharing or a lock violation (Windows' 5, 32, 33), or a busy resource.
fn is_held(e: &io::Error) -> bool {
    matches!(
        e.kind(),
        io::ErrorKind::PermissionDenied | io::ErrorKind::ResourceBusy
    ) || (cfg!(windows) && matches!(e.raw_os_error(), Some(5 | 32 | 33)))
}

/// node.exe and the CLI in a `core` folder, as `scripts/windows-runtime/pins.mjs` lays it out.
pub fn core_runtime(core: &Path) -> Runtime {
    Runtime {
        node: core.join("node.exe"),
        cli: core.join("ledge").join("dist").join("cli").join("index.js"),
        git_bash: None,
        git_cmd: None,
    }
}

/// A stamp (`core\BUILD`, `git\VERSION`): its first line, when it is a safe folder name part (`[0-9A-Za-z.+-]`, at
/// most 100 characters, not only dots).
pub fn stamp(text: &str) -> Option<String> {
    let s = text.lines().next()?.trim();
    let ok = !s.is_empty()
        && s.len() <= 100
        && s.chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '+' | '-'))
        && !s.chars().all(|c| c == '.');
    ok.then(|| s.to_string())
}

fn read_stamp(path: &Path) -> io::Result<String> {
    let text = std::fs::read_to_string(path)?;
    stamp(&text).ok_or_else(|| {
        io::Error::new(
            io::ErrorKind::InvalidData,
            format!("{} holds no valid stamp", path.display()),
        )
    })
}

/// The copies Desktop runs from, and the runtime in them.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Staged {
    pub runtime: Runtime,
    /// `runtime\core-<build>`.
    pub core: PathBuf,
    /// `runtime\git-<version>`, when the installer carries Git.
    pub git: Option<PathBuf>,
    /// The copies made now (the others were there already): the journal says how long they took.
    pub copied: Vec<String>,
}

/// Copies the installer's runtime folder `bundle` (`core\`, `git\`) under `root` where it is not yet, and returns the
/// runtime in the copies.
pub fn stage(bundle: &Path, root: &Path) -> io::Result<Staged> {
    std::fs::create_dir_all(root)?;
    let mut copied = Vec::new();
    let build = read_stamp(&bundle.join("core").join("BUILD"))?;
    let core = root.join(format!("core-{build}"));
    if copy_once(&bundle.join("core"), &core, root)? {
        copied.push(format!("core-{build}"));
    }
    let mut runtime = core_runtime(&core);
    let git = match read_stamp(&bundle.join("git").join("VERSION")) {
        Ok(version) => {
            let git = root.join(format!("git-{version}"));
            if copy_once(&bundle.join("git"), &git, root)? {
                copied.push(format!("git-{version}"));
            }
            runtime.git_bash = Some(git.join("bin").join("bash.exe"));
            runtime.git_cmd = Some(git.join("cmd"));
            std::fs::write(core.join(GIT_OF), format!("git-{version}\n"))?;
            Some(git)
        }
        Err(e) if e.kind() == io::ErrorKind::NotFound => None,
        Err(e) => return Err(e),
    };
    Ok(Staged {
        runtime,
        core,
        git,
        copied,
    })
}

/// Copies `src` to `dst` unless a finished copy is there. Through a temporary folder renamed at the end, so a copy cut
/// short (Desktop closed, a full disk) is never run. True when it copied.
fn copy_once(src: &Path, dst: &Path, root: &Path) -> io::Result<bool> {
    if dst.join(COMPLETE).is_file() {
        return Ok(false);
    }
    let name = dst
        .file_name()
        .map(|n| n.to_string_lossy().to_string())
        .unwrap_or_default();
    let tmp = root.join(format!(".tmp-{name}-{}", std::process::id()));
    if tmp.exists() {
        held(|| std::fs::remove_dir_all(&tmp))?;
    }
    copy_dir(src, &tmp)?;
    std::fs::write(tmp.join(COMPLETE), b"")?;
    if dst.exists() {
        held(|| std::fs::remove_dir_all(dst))?;
    }
    // Freshly written programs are what a scanner holds for a moment.
    held(|| std::fs::rename(&tmp, dst))?;
    Ok(true)
}

fn copy_dir(src: &Path, dst: &Path) -> io::Result<()> {
    std::fs::create_dir_all(dst)?;
    for entry in std::fs::read_dir(src)? {
        let entry = entry?;
        let to = dst.join(entry.file_name());
        let kind = entry.file_type()?;
        if kind.is_dir() {
            copy_dir(&entry.path(), &to)?;
        } else if kind.is_file() {
            std::fs::copy(entry.path(), &to)?;
        }
        // Links are not followed: the installer's runtime has none.
    }
    Ok(())
}

/// Whether `path` lies in `dir`, the way Windows compares paths: case aside, `/` as `\`.
pub fn under(path: &Path, dir: &Path) -> bool {
    let norm = |p: &Path| p.to_string_lossy().replace('/', "\\").to_lowercase();
    let mut d = norm(dir);
    if !d.ends_with('\\') {
        d.push('\\');
    }
    norm(path).starts_with(&d)
}

/// Whether a daemon whose `node.exe` is `image` runs from one of Desktop's copies other than `current`: the daemon of
/// a build this Desktop replaces, which it moves to its own. A daemon run from anywhere else (a developer's node, a
/// hand-started one) is never moved.
pub fn outdated(image: &Path, root: &Path, current: &Path) -> bool {
    under(image, root) && !under(image, current)
}

/// Removes the copies under `root` other than `keep` that no running program (`images`, their full paths) runs from,
/// and copies cut short. A `git-<version>` copy also stays while a `core-<build>` copy that stays names it (`GIT`):
/// the agents of that build call its Git Bash between two running commands. Returns what it removed, and what it could
/// not with why.
pub fn prune(root: &Path, keep: &[&Path], images: &[PathBuf]) -> Vec<(String, Option<String>)> {
    let mut out = Vec::new();
    let Ok(entries) = std::fs::read_dir(root) else {
        return out;
    };
    let ours: Vec<(String, PathBuf)> = entries
        .flatten()
        .map(|e| (e.file_name().to_string_lossy().to_string(), e.path()))
        .filter(|(n, p)| {
            (n.starts_with("core-") || n.starts_with("git-") || n.starts_with(".tmp-"))
                && p.is_dir()
        })
        .collect();
    let stays = |path: &Path| {
        keep.iter().any(|k| under(k, path) || *k == path) || images.iter().any(|i| under(i, path))
    };
    let named: Vec<String> = ours
        .iter()
        .filter(|(n, p)| n.starts_with("core-") && stays(p))
        .filter_map(|(_, p)| std::fs::read_to_string(p.join(GIT_OF)).ok())
        .filter_map(|t| stamp(&t))
        .collect();
    for (name, path) in ours {
        if stays(&path) || (name.starts_with("git-") && named.contains(&name)) {
            continue;
        }
        let err = std::fs::remove_dir_all(&path).err().map(|e| e.to_string());
        out.push((name, err));
    }
    out
}

/// The full paths of the programs running now, as far as this user may read them.
#[cfg(windows)]
pub fn running_images() -> Vec<PathBuf> {
    use windows::Win32::Foundation::CloseHandle;
    use windows::Win32::System::ProcessStatus::EnumProcesses;
    use windows::Win32::System::Threading::{
        OpenProcess, QueryFullProcessImageNameW, PROCESS_NAME_WIN32,
        PROCESS_QUERY_LIMITED_INFORMATION,
    };
    let mut pids = vec![0u32; 4096];
    let mut needed = 0u32;
    loop {
        let size = (pids.len() * std::mem::size_of::<u32>()) as u32;
        if unsafe { EnumProcesses(pids.as_mut_ptr(), size, &mut needed) }.is_err() {
            return Vec::new();
        }
        // A full buffer may have cut the list: try again, larger.
        if needed < size {
            pids.truncate(needed as usize / std::mem::size_of::<u32>());
            break;
        }
        pids = vec![0u32; pids.len() * 2];
    }
    let mut out = Vec::new();
    for pid in pids.into_iter().filter(|p| *p != 0) {
        let Ok(handle) = (unsafe { OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid) })
        else {
            continue;
        };
        let mut buf = [0u16; 1024];
        let mut len = buf.len() as u32;
        let named = unsafe {
            QueryFullProcessImageNameW(
                handle,
                PROCESS_NAME_WIN32,
                windows::core::PWSTR(buf.as_mut_ptr()),
                &mut len,
            )
        }
        .is_ok();
        unsafe {
            let _ = CloseHandle(handle);
        }
        if named {
            out.push(PathBuf::from(String::from_utf16_lossy(
                &buf[..len as usize],
            )));
        }
    }
    out
}

/// What the daemon's environment gains from the installer's runtime: `CLAUDE_CODE_GIT_BASH_PATH` to its Git Bash
/// (unless the environment already names one) and its `git\cmd` first on `PATH`. Nothing for a developer's runtime.
pub fn daemon_env(base: &[(String, String)], rt: &Runtime) -> Vec<(String, String)> {
    let get = |k: &str| {
        base.iter()
            .find(|(a, _)| a.eq_ignore_ascii_case(k))
            .map(|(_, v)| v.clone())
    };
    let mut out = Vec::new();
    if let Some(bash) = &rt.git_bash {
        if get("CLAUDE_CODE_GIT_BASH_PATH")
            .filter(|v| !v.is_empty())
            .is_none()
        {
            out.push((
                "CLAUDE_CODE_GIT_BASH_PATH".to_string(),
                bash.to_string_lossy().to_string(),
            ));
        }
    }
    if let Some(cmd) = &rt.git_cmd {
        let path = get("PATH").unwrap_or_default();
        let cmd = cmd.to_string_lossy().to_string();
        out.push((
            "PATH".to_string(),
            if path.is_empty() {
                cmd
            } else {
                format!("{cmd};{path}")
            },
        ));
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    fn scratch(name: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!("ledge-runtime-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        std::fs::create_dir_all(&d).unwrap();
        d
    }

    fn bundle(dir: &Path, build: &str, git: Option<&str>) -> PathBuf {
        let b = dir.join("bundle");
        let cli = b.join("core").join("ledge").join("dist").join("cli");
        std::fs::create_dir_all(&cli).unwrap();
        std::fs::write(b.join("core").join("node.exe"), b"node").unwrap();
        std::fs::write(cli.join("index.js"), b"cli").unwrap();
        std::fs::write(b.join("core").join("BUILD"), format!("{build}\n")).unwrap();
        if let Some(v) = git {
            std::fs::create_dir_all(b.join("git").join("bin")).unwrap();
            std::fs::write(b.join("git").join("bin").join("bash.exe"), b"bash").unwrap();
            std::fs::write(b.join("git").join("VERSION"), format!("{v}\n")).unwrap();
        }
        b
    }

    #[test]
    fn a_stamp_is_one_safe_line() {
        assert_eq!(
            stamp("0.84.0+g1a2b3c+r55\n"),
            Some("0.84.0+g1a2b3c+r55".into())
        );
        assert_eq!(stamp("2.56.1.windows.2"), Some("2.56.1.windows.2".into()));
        for bad in ["", "..", "a/b", r"a\b", "a b", "x:y", &"9".repeat(101)] {
            assert_eq!(stamp(bad), None, "{bad}");
        }
    }

    #[test]
    fn the_runtime_is_copied_once_per_build_and_git_once_per_version() {
        let d = scratch("stage");
        let root = d.join("runtime");
        let s = stage(&bundle(&d, "1.0.0+r1", Some("2.56")), &root).unwrap();
        assert_eq!(s.core, root.join("core-1.0.0+r1"));
        assert_eq!(s.git, Some(root.join("git-2.56")));
        assert_eq!(
            s.copied,
            vec!["core-1.0.0+r1".to_string(), "git-2.56".to_string()]
        );
        assert!(s.runtime.node.is_file() && s.runtime.cli.is_file());
        assert_eq!(
            s.runtime.git_bash,
            Some(root.join("git-2.56").join("bin").join("bash.exe"))
        );
        assert_eq!(s.runtime.git_cmd, Some(root.join("git-2.56").join("cmd")));
        // The core copy names its Git, which stays as long as it does.
        assert_eq!(
            std::fs::read_to_string(s.core.join("GIT")).unwrap(),
            "git-2.56\n"
        );
        // The same build again copies nothing.
        assert!(stage(&d.join("bundle"), &root).unwrap().copied.is_empty());
        // A new build with the same Git copies the core alone.
        std::fs::remove_dir_all(d.join("bundle")).unwrap();
        let s = stage(&bundle(&d, "1.0.0+r2", Some("2.56")), &root).unwrap();
        assert_eq!(s.copied, vec!["core-1.0.0+r2".to_string()]);
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn a_copy_cut_short_is_made_again_and_never_run() {
        let d = scratch("cut");
        let root = d.join("runtime");
        let b = bundle(&d, "1.0.0", None);
        // A copy without its mark: what Desktop closed mid-copy leaves.
        std::fs::create_dir_all(root.join("core-1.0.0")).unwrap();
        std::fs::write(root.join("core-1.0.0").join("half"), b"").unwrap();
        let s = stage(&b, &root).unwrap();
        assert_eq!(s.copied, vec!["core-1.0.0".to_string()]);
        assert!(!root.join("core-1.0.0").join("half").exists());
        assert!(s.runtime.node.is_file());
        assert_eq!(s.git, None);
        assert_eq!(s.runtime.git_bash, None);
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn a_bundle_without_a_valid_build_stamp_is_refused() {
        let d = scratch("stamp");
        let b = bundle(&d, "../x", None);
        assert!(stage(&b, &d.join("runtime")).is_err());
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn paths_compare_as_windows_does() {
        let root = Path::new(r"C:\Users\u\AppData\Local\app\runtime");
        assert!(under(
            Path::new(r"c:\users\U\appdata\local\APP\runtime\core-1\node.exe"),
            root
        ));
        assert!(under(
            Path::new("C:/Users/u/AppData/Local/app/runtime/core-1/node.exe"),
            root
        ));
        assert!(!under(
            Path::new(r"C:\Users\u\AppData\Local\app\runtime-old\node.exe"),
            root
        ));
        assert!(!under(root, root));
    }

    #[test]
    fn only_a_daemon_from_another_copy_of_desktop_s_is_outdated() {
        let root = Path::new(r"C:\L\runtime");
        let current = Path::new(r"C:\L\runtime\core-2");
        assert!(outdated(
            Path::new(r"C:\L\runtime\core-1\node.exe"),
            root,
            current
        ));
        assert!(!outdated(
            Path::new(r"C:\L\runtime\core-2\node.exe"),
            root,
            current
        ));
        // A developer's or a hand-started node is never moved.
        assert!(!outdated(
            Path::new(r"C:\Program Files\nodejs\node.exe"),
            root,
            current
        ));
        assert!(!outdated(
            Path::new(r"C:\L\runtimes\core-1\node.exe"),
            root,
            current
        ));
    }

    #[test]
    fn old_copies_go_unless_something_runs_from_them() {
        let d = scratch("prune");
        let root = d.join("runtime");
        for n in [
            "core-1",
            "core-2",
            "core-3",
            "git-1",
            ".tmp-core-4-99",
            "other",
        ] {
            std::fs::create_dir_all(root.join(n)).unwrap();
        }
        let keep = [root.join("core-3"), root.join("git-1")];
        let keep: Vec<&Path> = keep.iter().map(|p| p.as_path()).collect();
        // The pane host of agents from before an update runs from core-1.
        let images = vec![
            root.join("core-1").join("node.exe"),
            PathBuf::from(r"C:\Windows\explorer.exe"),
        ];
        let mut removed: Vec<String> = prune(&root, &keep, &images)
            .into_iter()
            .map(|(n, e)| {
                assert_eq!(e, None);
                n
            })
            .collect();
        removed.sort();
        assert_eq!(
            removed,
            vec![".tmp-core-4-99".to_string(), "core-2".to_string()]
        );
        for n in ["core-1", "core-3", "git-1", "other"] {
            assert!(root.join(n).exists(), "{n}");
        }
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn the_daemon_finds_the_bundled_git_bash_unless_one_is_named() {
        let rt = Runtime {
            node: "n".into(),
            cli: "c".into(),
            git_bash: Some(r"C:\r\git\bin\bash.exe".into()),
            git_cmd: Some(r"C:\r\git\cmd".into()),
        };
        let base = vec![("Path".to_string(), r"C:\Windows".to_string())];
        assert_eq!(
            daemon_env(&base, &rt),
            vec![
                (
                    "CLAUDE_CODE_GIT_BASH_PATH".to_string(),
                    r"C:\r\git\bin\bash.exe".to_string()
                ),
                ("PATH".to_string(), r"C:\r\git\cmd;C:\Windows".to_string()),
            ]
        );
        let named = vec![(
            "CLAUDE_CODE_GIT_BASH_PATH".to_string(),
            r"D:\git\bash.exe".to_string(),
        )];
        assert_eq!(
            daemon_env(&named, &rt),
            vec![("PATH".to_string(), r"C:\r\git\cmd".to_string())]
        );
        let dev = Runtime {
            git_bash: None,
            git_cmd: None,
            ..rt
        };
        assert!(daemon_env(&base, &dev).is_empty());
    }

    #[test]
    fn the_git_of_a_kept_build_stays_with_it() {
        let d = scratch("prune-git");
        let root = d.join("runtime");
        for n in ["core-old", "git-2.56", "core-new", "git-2.57"] {
            std::fs::create_dir_all(root.join(n)).unwrap();
        }
        std::fs::write(root.join("core-old").join("GIT"), "git-2.56\n").unwrap();
        std::fs::write(root.join("core-new").join("GIT"), "git-2.57\n").unwrap();
        let keep = [root.join("core-new"), root.join("git-2.57")];
        let keep: Vec<&Path> = keep.iter().map(|p| p.as_path()).collect();
        // Agents of the old build: their pane host runs from core-old, no bash.exe runs at this instant.
        let images = vec![root.join("core-old").join("node.exe")];
        assert!(prune(&root, &keep, &images).is_empty());
        assert!(root.join("git-2.56").exists());
        // Once nothing runs from core-old, both go.
        let mut removed: Vec<String> = prune(&root, &keep, &[])
            .into_iter()
            .map(|(n, _)| n)
            .collect();
        removed.sort();
        assert_eq!(
            removed,
            vec!["core-old".to_string(), "git-2.56".to_string()]
        );
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn a_held_file_is_tried_again_and_another_error_is_not() {
        let mut n = 0;
        let r = held(|| {
            n += 1;
            if n < 3 {
                Err(io::Error::from(io::ErrorKind::PermissionDenied))
            } else {
                Ok(n)
            }
        });
        assert_eq!(r.unwrap(), 3);
        let mut m = 0;
        let r: io::Result<()> = held(|| {
            m += 1;
            Err(io::Error::from(io::ErrorKind::NotFound))
        });
        assert!(r.is_err());
        assert_eq!(m, 1);
        let mut k = 0;
        let r: io::Result<()> = held(|| {
            k += 1;
            Err(io::Error::from(io::ErrorKind::PermissionDenied))
        });
        assert!(r.is_err());
        assert_eq!(k, 6);
    }
}
