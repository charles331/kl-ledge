//! Reads the daemon's token (`${LEDGE_HOME:-$HOME/.ledge}/token`) from inside WSL. The token is never logged.

/// What reading the token gave. `Absent` says who looked and where: the user and distro `wsl.exe` opened, so the app can
/// tell a distro that opens as root (made by `wsl --import`) from a daemon that never ran.
#[derive(Debug, PartialEq, Eq)]
pub enum TokenRead {
    Token(String),
    Absent {
        user: Option<String>,
        distro: Option<String>,
    },
    Unavailable,
}

/// Exit code of the read command when the token file does not exist.
pub const ABSENT_EXIT: i32 = 3;

/// The arguments after `wsl.exe`: a fixed command, nothing interpolated. Without the file it prints the user and the
/// distro, one per line, before exiting 3.
pub fn wsl_args() -> [&'static str; 4] {
    ["--exec", "sh", "-c", "f=\"${LEDGE_HOME:-$HOME/.ledge}/token\"; [ -f \"$f\" ] || { id -un; printf '%s\\n' \"$WSL_DISTRO_NAME\"; exit 3; }; cat \"$f\""]
}

/// One line of the absent answer: a plain name (letters, digits, `.`, `_`, `-`, at most 64), anything else is unknown.
fn name(line: Option<&str>) -> Option<String> {
    let l = line?.trim();
    (!l.is_empty()
        && l.len() <= 64
        && l.bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'.' | b'_' | b'-')))
    .then(|| l.to_string())
}

/// The token in `text`: exactly 64 lowercase hex chars once surrounding whitespace is trimmed.
pub fn valid_token(text: &str) -> Option<String> {
    let t = text.trim();
    (t.len() == 64 && t.bytes().all(|b| matches!(b, b'0'..=b'9' | b'a'..=b'f')))
        .then(|| t.to_string())
}

/// Maps the read command's exit code and stdout: a token is exactly 64 lowercase hex chars (surrounding whitespace
/// trimmed), exit 3 means no file (with the user and distro it printed), anything else is unavailable.
pub fn outcome(code: Option<i32>, stdout: &[u8]) -> TokenRead {
    match code {
        Some(0) => std::str::from_utf8(stdout)
            .ok()
            .and_then(valid_token)
            .map_or(TokenRead::Unavailable, TokenRead::Token),
        Some(ABSENT_EXIT) => {
            let text = String::from_utf8_lossy(stdout);
            let mut lines = text.lines();
            TokenRead::Absent {
                user: name(lines.next()),
                distro: name(lines.next()),
            }
        }
        _ => TokenRead::Unavailable,
    }
}

/// Runs the read command through `wsl.exe`, killing it after `timeout`.
#[cfg(windows)]
pub fn read(timeout: std::time::Duration) -> TokenRead {
    use std::io::Read;
    use std::os::windows::process::CommandExt;
    use std::process::{Command, Stdio};
    use std::time::Instant;
    let Ok(mut child) = Command::new("wsl.exe")
        .args(wsl_args())
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .creation_flags(0x0800_0000)
        .spawn()
    else {
        return TokenRead::Unavailable;
    };
    let Some(mut pipe) = child.stdout.take() else {
        let _ = child.kill();
        return TokenRead::Unavailable;
    };
    // Drained on its own thread so a full pipe never stalls the child; the thread ends when the child's end closes.
    // It hands its buffer over a channel, so a process that inherited stdout and holds it open cannot stall us past the deadline.
    let (tx, rx) = std::sync::mpsc::channel();
    std::thread::spawn(move || {
        let mut buf = Vec::new();
        let _ = pipe.by_ref().take(4096).read_to_end(&mut buf);
        let _ = tx.send(buf);
    });
    let deadline = Instant::now() + timeout;
    let code = loop {
        match child.try_wait() {
            Ok(Some(status)) => break status.code(),
            Ok(None) if Instant::now() < deadline => {
                std::thread::sleep(std::time::Duration::from_millis(50))
            }
            _ => {
                let _ = child.kill();
                let _ = child.wait();
                return TokenRead::Unavailable;
            }
        }
    };
    match rx.recv_timeout(deadline.saturating_duration_since(Instant::now())) {
        Ok(buf) => outcome(code, &buf),
        Err(_) => TokenRead::Unavailable,
    }
}

#[cfg(not(windows))]
pub fn read(_timeout: std::time::Duration) -> TokenRead {
    TokenRead::Unavailable
}

#[cfg(test)]
mod tests {
    use super::*;
    const HEX: &str = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
    #[test]
    fn a_token_is_64_hex_chars() {
        assert_eq!(
            outcome(Some(0), format!("{HEX}\n").as_bytes()),
            TokenRead::Token(HEX.into())
        );
    }
    #[test]
    fn exit_3_is_absent() {
        assert_eq!(
            outcome(Some(3), b""),
            TokenRead::Absent {
                user: None,
                distro: None
            }
        );
    }
    #[test]
    fn absent_says_who_looked_and_where() {
        assert_eq!(
            outcome(Some(3), b"root\nunbuntu\n"),
            TokenRead::Absent {
                user: Some("root".into()),
                distro: Some("unbuntu".into())
            }
        );
        assert_eq!(
            outcome(Some(3), b"jo\n\n"),
            TokenRead::Absent {
                user: Some("jo".into()),
                distro: None
            }
        );
        assert_eq!(
            outcome(Some(3), b"j o\nUbuntu-22.04\n"),
            TokenRead::Absent {
                user: None,
                distro: Some("Ubuntu-22.04".into())
            }
        );
    }
    #[test]
    fn anything_but_exit_3_or_a_token_is_unavailable() {
        let short = &HEX[..63];
        let upper = HEX.to_uppercase();
        let cases: [(Option<i32>, &[u8]); 6] = [
            (Some(0), b""),
            (Some(0), b"nope"),
            (Some(0), short.as_bytes()),
            (Some(0), upper.as_bytes()),
            (Some(1), b""),
            (None, b""),
        ];
        for (code, out) in cases {
            assert_eq!(
                outcome(code, out),
                TokenRead::Unavailable,
                "{code:?} {out:?}"
            );
        }
    }
    #[test]
    fn the_command_is_fixed() {
        assert_eq!(wsl_args(), ["--exec", "sh", "-c", "f=\"${LEDGE_HOME:-$HOME/.ledge}/token\"; [ -f \"$f\" ] || { id -un; printf '%s\\n' \"$WSL_DISTRO_NAME\"; exit 3; }; cat \"$f\""]);
    }
}
