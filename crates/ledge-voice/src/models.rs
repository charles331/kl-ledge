//! Where the models live on disk and what is already there.

use std::io;
use std::path::{Path, PathBuf};

use crate::catalogue::{spec, ModelId};

/// `%LOCALAPPDATA%\Ledge\models` on Windows, `$XDG_DATA_HOME/ledge/models` elsewhere.
pub fn models_dir() -> PathBuf {
    if cfg!(windows) {
        if let Some(base) = std::env::var_os("LOCALAPPDATA") {
            return PathBuf::from(base).join("Ledge").join("models");
        }
    }
    let base = std::env::var_os("XDG_DATA_HOME")
        .filter(|v| !v.is_empty())
        .map(PathBuf::from)
        .or_else(|| {
            std::env::var_os("HOME")
                .or_else(|| std::env::var_os("USERPROFILE"))
                .map(|h| PathBuf::from(h).join(".local").join("share"))
        })
        .unwrap_or_else(std::env::temp_dir);
    base.join("ledge").join("models")
}

/// The model counts as present only when the final file has the catalogue size, so a truncated copy is not mistaken for it.
pub fn present(dir: &Path, id: ModelId) -> bool {
    let s = spec(id);
    std::fs::metadata(dir.join(s.file)).is_ok_and(|m| m.is_file() && m.len() == s.size)
}

/// Removes the model and any partial download; a file that is already gone is not an error.
pub fn delete(dir: &Path, id: ModelId) -> io::Result<()> {
    let file = spec(id).file;
    for name in [file.to_string(), format!("{file}.part")] {
        match std::fs::remove_file(dir.join(name)) {
            Err(e) if e.kind() != io::ErrorKind::NotFound => return Err(e),
            _ => {}
        }
    }
    Ok(())
}

/// Free bytes on the disk holding `dir`, measured on its nearest existing ancestor since the folder may not exist yet.
pub fn free_space(dir: &Path) -> io::Result<u64> {
    let mut probe = dir;
    while !probe.exists() {
        match probe.parent() {
            Some(p) if !p.as_os_str().is_empty() => probe = p,
            _ => {
                probe = Path::new(".");
                break;
            }
        }
    }
    fs4::available_space(probe)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn present_needs_the_catalogue_size() {
        let dir = std::env::temp_dir().join(format!("ledge-models-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(dir.join(spec(ModelId::Small).file), b"short").unwrap();
        assert!(!present(&dir, ModelId::Small));
        delete(&dir, ModelId::Small).unwrap();
        assert!(!dir.join(spec(ModelId::Small).file).exists());
        delete(&dir, ModelId::Small).unwrap();
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn free_space_works_on_a_missing_folder() {
        let missing = std::env::temp_dir().join("ledge-nope").join("deeper");
        assert!(free_space(&missing).unwrap() > 0);
    }
}
