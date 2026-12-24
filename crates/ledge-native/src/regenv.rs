//! The three registry keys Windows builds a new process's environment from, copied for the daemon on Windows without WSL:
//! the machine's (`HKLM\SYSTEM\CurrentControlSet\Control\Session Manager\Environment`), the logon's
//! (`HKCU\Volatile Environment`) and the user's (`HKCU\Environment`). Desktop reads them through the Win32 API and writes
//! them to `registry-env.json` in the Ledge folder; the daemon reads that file (`packages/ledge/src/shell-path.ts`)
//! instead of starting `reg.exe`, which antivirus software blocks when a script starts it (Kaspersky, 2026-12-24).
//! The file holds the string values only, is readable by its owner only, and its values are never logged.

use std::collections::BTreeMap;
use std::path::Path;

/// The file's name in the Ledge folder (the daemon's `REGISTRY_FILE`).
pub const FILE: &str = "registry-env.json";

/// One key's string values by name: `true` for `REG_EXPAND_SZ` (its `%NAME%` are expanded by the daemon).
pub type Values = BTreeMap<String, (bool, String)>;

/// The three keys, in the order Windows applies them.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct Snapshot {
    pub machine: Values,
    pub logon: Values,
    pub user: Values,
}

/// The file's text: version 1, each key's values as `{ "type": "REG_SZ" | "REG_EXPAND_SZ", "value": … }`.
pub fn to_json(s: &Snapshot) -> String {
    let key = |v: &Values| {
        serde_json::Value::Object(
            v.iter()
                .map(|(name, (expand, value))| {
                    let kind = if *expand { "REG_EXPAND_SZ" } else { "REG_SZ" };
                    (
                        name.clone(),
                        serde_json::json!({ "type": kind, "value": value }),
                    )
                })
                .collect(),
        )
    };
    serde_json::json!({ "version": 1, "machine": key(&s.machine), "logon": key(&s.logon), "user": key(&s.user) })
        .to_string()
}

/// Writes the snapshot to `home`'s file when its text differs from what is there: the daemon reads it again only when the
/// file changes. The new text goes to a file of its own, made readable by its owner only before anything is written to
/// it, then takes the old one's place. `Ok(true)` when it was written.
pub fn write_if_changed(home: &Path, s: &Snapshot) -> std::io::Result<bool> {
    // Desktop writes from two threads (the daemon's start and the 30 s refresh), which share the temporary file's name:
    // one write at a time.
    static WRITING: std::sync::Mutex<()> = std::sync::Mutex::new(());
    let _one = WRITING.lock().unwrap_or_else(|e| e.into_inner());
    let text = to_json(s);
    let path = home.join(FILE);
    if std::fs::read_to_string(&path).ok().as_deref() == Some(text.as_str()) {
        return Ok(false);
    }
    std::fs::create_dir_all(home)?;
    let tmp = home.join(format!("{FILE}.{}.tmp", std::process::id()));
    let written = (|| {
        let mut f = owner_only_file(&tmp)?;
        std::io::Write::write_all(&mut f, text.as_bytes())?;
        f.sync_all()?;
        drop(f);
        std::fs::rename(&tmp, &path)
    })();
    if written.is_err() {
        let _ = std::fs::remove_file(&tmp);
    }
    written.map(|()| true)
}

/// A new, empty file only its owner may open (mode 0600 elsewhere).
#[cfg(not(windows))]
fn owner_only_file(path: &Path) -> std::io::Result<std::fs::File> {
    use std::os::unix::fs::OpenOptionsExt;
    std::fs::OpenOptions::new()
        .write(true)
        .create(true)
        .truncate(true)
        .mode(0o600)
        .open(path)
}

/// A new, empty file only the user and SYSTEM may open, as Ledge's token (`packages/ledge/src/auth.ts`): a protected DACL
/// with those two entries, so the profile's inherited ones (Administrators, other accounts) do not apply.
#[cfg(windows)]
fn owner_only_file(path: &Path) -> std::io::Result<std::fs::File> {
    use std::os::windows::ffi::OsStrExt;
    use windows::core::PCWSTR;
    use windows::Win32::Foundation::{CloseHandle, HANDLE};
    use windows::Win32::Security::{
        AddAccessAllowedAce, CreateWellKnownSid, GetTokenInformation, InitializeAcl,
        InitializeSecurityDescriptor, SetFileSecurityW, SetSecurityDescriptorDacl, TokenUser,
        WinLocalSystemSid, ACL, ACL_REVISION, DACL_SECURITY_INFORMATION,
        PROTECTED_DACL_SECURITY_INFORMATION, PSECURITY_DESCRIPTOR, PSID, SECURITY_DESCRIPTOR,
        TOKEN_QUERY, TOKEN_USER,
    };
    use windows::Win32::System::Threading::{GetCurrentProcess, OpenProcessToken};
    const FILE_ALL_ACCESS: u32 = 0x001F_01FF;
    const SECURITY_DESCRIPTOR_REVISION: u32 = 1;
    let file = std::fs::OpenOptions::new()
        .write(true)
        .create(true)
        .truncate(true)
        .open(path)?;
    let wide: Vec<u16> = path.as_os_str().encode_wide().chain(Some(0)).collect();
    let fail = |e: windows::core::Error| std::io::Error::other(e.message());
    unsafe {
        // The user this process runs as, from its token.
        let mut token = HANDLE::default();
        OpenProcessToken(GetCurrentProcess(), TOKEN_QUERY, &mut token).map_err(fail)?;
        let mut user = [0u64; 64];
        let mut len = 0u32;
        let got = GetTokenInformation(
            token,
            TokenUser,
            Some(user.as_mut_ptr().cast()),
            std::mem::size_of_val(&user) as u32,
            &mut len,
        );
        let _ = CloseHandle(token);
        got.map_err(fail)?;
        let user_sid = (*user.as_ptr().cast::<TOKEN_USER>()).User.Sid;
        let mut system = [0u8; 68];
        let mut system_len = system.len() as u32;
        let system_sid = PSID(system.as_mut_ptr().cast());
        CreateWellKnownSid(WinLocalSystemSid, None, system_sid, &mut system_len).map_err(fail)?;
        let mut acl = [0u64; 32];
        let pacl = acl.as_mut_ptr().cast::<ACL>();
        InitializeAcl(pacl, std::mem::size_of_val(&acl) as u32, ACL_REVISION).map_err(fail)?;
        AddAccessAllowedAce(pacl, ACL_REVISION, FILE_ALL_ACCESS, user_sid).map_err(fail)?;
        AddAccessAllowedAce(pacl, ACL_REVISION, FILE_ALL_ACCESS, system_sid).map_err(fail)?;
        let mut sd = SECURITY_DESCRIPTOR::default();
        let psd = PSECURITY_DESCRIPTOR((&mut sd as *mut SECURITY_DESCRIPTOR).cast());
        InitializeSecurityDescriptor(psd, SECURITY_DESCRIPTOR_REVISION).map_err(fail)?;
        SetSecurityDescriptorDacl(psd, true, Some(pacl), false).map_err(fail)?;
        if !SetFileSecurityW(
            PCWSTR(wide.as_ptr()),
            DACL_SECURITY_INFORMATION | PROTECTED_DACL_SECURITY_INFORMATION,
            psd,
        )
        .as_bool()
        {
            return Err(std::io::Error::last_os_error());
        }
    }
    Ok(file)
}

/// The three keys as they are now. A key that cannot be opened is empty: the daemon then has what the others give.
#[cfg(windows)]
pub fn read() -> Snapshot {
    use windows::core::w;
    use windows::Win32::System::Registry::{HKEY_CURRENT_USER, HKEY_LOCAL_MACHINE};
    Snapshot {
        machine: read_key(
            HKEY_LOCAL_MACHINE,
            w!("SYSTEM\\CurrentControlSet\\Control\\Session Manager\\Environment"),
        ),
        logon: read_key(HKEY_CURRENT_USER, w!("Volatile Environment")),
        user: read_key(HKEY_CURRENT_USER, w!("Environment")),
    }
}

/// The `REG_SZ` and `REG_EXPAND_SZ` values of one key, as written (not expanded).
#[cfg(windows)]
pub fn read_key(
    root: windows::Win32::System::Registry::HKEY,
    path: windows::core::PCWSTR,
) -> Values {
    use windows::core::PWSTR;
    use windows::Win32::Foundation::ERROR_MORE_DATA;
    use windows::Win32::System::Registry::{
        RegCloseKey, RegEnumValueW, RegOpenKeyExW, HKEY, KEY_READ, REG_EXPAND_SZ, REG_SZ,
        REG_VALUE_TYPE,
    };
    let mut values = Values::new();
    let mut key = HKEY::default();
    if unsafe { RegOpenKeyExW(root, path, 0, KEY_READ, &mut key) }.is_err() {
        return values;
    }
    // A value name holds at most 16 383 characters; a value is read again with the size the registry gave if it is longer.
    let mut name = vec![0u16; 16_384];
    let mut data = vec![0u8; 64 * 1024];
    let mut index = 0;
    loop {
        let mut name_len = name.len() as u32;
        let mut kind = REG_VALUE_TYPE::default();
        let mut size = data.len() as u32;
        let got = unsafe {
            RegEnumValueW(
                key,
                index,
                PWSTR(name.as_mut_ptr()),
                &mut name_len,
                None,
                Some(&mut kind.0),
                Some(data.as_mut_ptr()),
                Some(&mut size),
            )
        };
        if got == ERROR_MORE_DATA && size as usize > data.len() {
            data.resize(size as usize, 0);
            continue;
        }
        if got.is_err() {
            break;
        }
        index += 1;
        if kind != REG_SZ && kind != REG_EXPAND_SZ {
            continue;
        }
        let units: Vec<u16> = data[..size as usize]
            .chunks_exact(2)
            .map(|c| u16::from_le_bytes([c[0], c[1]]))
            .collect();
        let end = units.iter().position(|&u| u == 0).unwrap_or(units.len());
        values.insert(
            String::from_utf16_lossy(&name[..name_len as usize]),
            (
                kind == REG_EXPAND_SZ,
                String::from_utf16_lossy(&units[..end]),
            ),
        );
    }
    unsafe {
        let _ = RegCloseKey(key);
    }
    values
}

/// Reads the three keys and writes the file if they changed. Errors name the file, never a value.
#[cfg(windows)]
pub fn refresh(home: &Path) -> std::io::Result<bool> {
    write_if_changed(home, &read())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn snap() -> Snapshot {
        let mut s = Snapshot::default();
        s.machine
            .insert("Path".into(), (true, "%SystemRoot%\\system32".into()));
        s.user.insert(
            "IntelliJ IDEA".into(),
            (false, "C:\\JetBrains \"x\"".into()),
        );
        s.logon.insert("USERNAME".into(), (false, "u".into()));
        s
    }

    #[test]
    fn the_file_is_version_1_with_each_value_typed() {
        let j: serde_json::Value = serde_json::from_str(&to_json(&snap())).unwrap();
        assert_eq!(j["version"], 1);
        assert_eq!(j["machine"]["Path"]["type"], "REG_EXPAND_SZ");
        assert_eq!(j["machine"]["Path"]["value"], "%SystemRoot%\\system32");
        assert_eq!(j["user"]["IntelliJ IDEA"]["value"], "C:\\JetBrains \"x\"");
        assert_eq!(j["logon"]["USERNAME"]["type"], "REG_SZ");
    }

    #[test]
    fn written_only_when_it_changed_and_for_its_owner_only() {
        let home = std::env::temp_dir().join(format!("ledge-regenv-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&home);
        assert!(write_if_changed(&home, &snap()).unwrap());
        assert!(!write_if_changed(&home, &snap()).unwrap());
        let mut other = snap();
        other
            .user
            .insert("HTTPS_PROXY".into(), (false, "http://proxy:8080".into()));
        assert!(write_if_changed(&home, &other).unwrap());
        assert_eq!(
            std::fs::read_to_string(home.join(FILE)).unwrap(),
            to_json(&other)
        );
        // No temporary file is left beside it.
        assert_eq!(std::fs::read_dir(&home).unwrap().count(), 1);
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let mode = std::fs::metadata(home.join(FILE))
                .unwrap()
                .permissions()
                .mode();
            assert_eq!(mode & 0o777, 0o600);
        }
        #[cfg(windows)]
        {
            // The user and SYSTEM, full control; nothing inherited from the profile (icacls marks inherited entries (I)).
            let out = std::process::Command::new("icacls")
                .arg(home.join(FILE))
                .output()
                .unwrap();
            let text = String::from_utf8_lossy(&out.stdout).to_uppercase();
            let user = std::env::var("USERNAME").unwrap().to_uppercase();
            assert!(text.contains(&format!("{user}:(F)")), "{text}");
            assert!(text.contains("SYSTEM:(F)"), "{text}");
            assert!(!text.contains("(I)"), "{text}");
            assert!(!text.contains("ADMINISTRATORS"), "{text}");
            assert!(!text.contains("USERS:"), "{text}");
        }
        let _ = std::fs::remove_dir_all(&home);
    }

    #[test]
    fn two_threads_writing_at_once_both_succeed() {
        let home = std::env::temp_dir().join(format!("ledge-regenv-race-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&home);
        for round in 0..100 {
            let mut s = snap();
            s.user.insert("ROUND".into(), (false, round.to_string()));
            let writers: Vec<_> = (0..2)
                .map(|_| {
                    let (home, s) = (home.clone(), s.clone());
                    std::thread::spawn(move || write_if_changed(&home, &s))
                })
                .collect();
            for w in writers {
                w.join().unwrap().unwrap();
            }
            assert_eq!(
                std::fs::read_to_string(home.join(FILE)).unwrap(),
                to_json(&s)
            );
        }
        assert_eq!(std::fs::read_dir(&home).unwrap().count(), 1);
        let _ = std::fs::remove_dir_all(&home);
    }

    #[cfg(windows)]
    #[test]
    fn reads_the_machine_and_user_environment_from_the_registry() {
        let s = read();
        assert!(
            s.machine.keys().any(|k| k.eq_ignore_ascii_case("Path")),
            "{:?}",
            s.machine.keys()
        );
        assert!(s.machine.keys().any(|k| k.eq_ignore_ascii_case("ComSpec")));
        assert!(s.machine.values().all(|(_, v)| !v.contains('\0')));
    }
}
