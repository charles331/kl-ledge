//! « Ouvrir le dossier » (ouvrir les maquettes, carte 5): a WSL folder in the Windows Explorer, through `\\wsl.localhost\<distro>`.

/// The Explorer's path for a WSL folder: `/home/x/docs` → `\\wsl.localhost\Ubuntu\home\x\docs`. `None` for anything but an
/// absolute Linux path (a Windows path, `..`, a NUL, an empty distro).
pub fn unc(distro: &str, path: &str) -> Option<String> {
    if distro.is_empty()
        || distro.contains(['\\', '/'])
        || !path.starts_with('/')
        || path.contains(['\0', '\\'])
    {
        return None;
    }
    let segs: Vec<&str> = path.split('/').filter(|s| !s.is_empty()).collect();
    if segs.iter().any(|s| *s == "." || *s == "..") {
        return None;
    }
    Some(format!("\\\\wsl.localhost\\{distro}\\{}", segs.join("\\")))
}

/// The path Windows opens for a WSL file: a mounted drive's own (`/mnt/c/x` → `C:\x`), else its share (`unc`).
pub fn windows(distro: &str, path: &str) -> Option<String> {
    let share = unc(distro, path)?;
    let mut segs = path.split('/').filter(|s| !s.is_empty());
    if let (Some("mnt"), Some(drive)) = (segs.next(), segs.next()) {
        if drive.len() == 1 && drive.chars().all(|c| c.is_ascii_alphabetic()) {
            let rest: Vec<&str> = segs.collect();
            return Some(format!(
                "{}:\\{}",
                drive.to_ascii_uppercase(),
                rest.join("\\")
            ));
        }
    }
    Some(share)
}

/// « Copier le chemin »: `path`, a file in WSL, as Windows opens it. `None` when it has no such form, or WSL gave no distribution name.
#[tauri::command]
pub async fn windows_path(path: String) -> Option<String> {
    // Not a WSL path (a daemon on Windows): WSL is not asked for its name.
    if !path.starts_with('/') {
        return None;
    }
    tauri::async_runtime::spawn_blocking(move || windows(&crate::editor::distro(), &path))
        .await
        .unwrap_or(None)
}

/// Opens `path`, a folder in WSL, in the Windows Explorer. `Err("path")` for a path it refuses, `Err("distro")` when WSL gave no
/// distribution name, `Err("spawn")` when the Explorer did not start.
#[tauri::command]
pub async fn open_folder(path: String) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        let distro = crate::editor::distro();
        if distro.is_empty() {
            return Err("distro".to_string());
        }
        let target = unc(&distro, &path).ok_or_else(|| "path".to_string())?;
        // A folder only: on a file, explorer.exe would run its associated program (a .bat, an .exe).
        #[cfg(windows)]
        let is_dir = std::fs::metadata(&target)
            .map(|m| m.is_dir())
            .unwrap_or(false);
        #[cfg(not(windows))]
        let is_dir = std::fs::metadata(&path)
            .map(|m| m.is_dir())
            .unwrap_or(false);
        if !is_dir {
            return Err("path".to_string());
        }
        #[cfg(windows)]
        let spawned = std::process::Command::new("explorer.exe")
            .arg(&target)
            .spawn();
        #[cfg(not(windows))]
        let spawned = std::process::Command::new("xdg-open").arg(&path).spawn();
        spawned.map(|_| ()).map_err(|_| "spawn".to_string())
    })
    .await
    .unwrap_or_else(|_| Err("spawn".to_string()))
}

#[cfg(test)]
mod tests {
    use super::{unc, windows};

    #[test]
    fn a_linux_folder_becomes_its_wsl_share() {
        assert_eq!(
            unc("Ubuntu", "/home/x/docs/mockups/lot-5/").as_deref(),
            Some("\\\\wsl.localhost\\Ubuntu\\home\\x\\docs\\mockups\\lot-5")
        );
    }

    #[test]
    fn a_file_is_copied_as_windows_opens_it() {
        assert_eq!(
            windows("Ubuntu", "/home/x/docs/mockups/réglages v2.html").as_deref(),
            Some("\\\\wsl.localhost\\Ubuntu\\home\\x\\docs\\mockups\\réglages v2.html")
        );
        assert_eq!(
            windows("Ubuntu", "/mnt/c/Users/x/a.html").as_deref(),
            Some("C:\\Users\\x\\a.html")
        );
        assert_eq!(
            windows("Ubuntu", "/mnt/wsl/a.html").as_deref(),
            Some("\\\\wsl.localhost\\Ubuntu\\mnt\\wsl\\a.html")
        );
        assert_eq!(windows("Ubuntu", "docs/a.html"), None);
        assert_eq!(windows("", "/home/x/a.html"), None);
    }

    #[test]
    fn anything_else_is_refused() {
        assert_eq!(unc("Ubuntu", "C:\\Users"), None);
        assert_eq!(unc("Ubuntu", "docs/mockups"), None);
        assert_eq!(unc("Ubuntu", "/home/../etc"), None);
        assert_eq!(unc("Ubuntu", "/home/x\0"), None);
        assert_eq!(unc("", "/home/x"), None);
        assert_eq!(unc("a\\b", "/home/x"), None);
    }
}
