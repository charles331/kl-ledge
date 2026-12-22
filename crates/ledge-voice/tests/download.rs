//! Download tests against a local HTTP/1.1 server; nothing here touches the network.

use std::io::{BufRead, BufReader, Write};
use std::net::TcpListener;
use std::path::PathBuf;
use std::sync::atomic::{AtomicU8, Ordering};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::{Duration, Instant};

use ledge_voice::{download, download_with_stall, DownloadEnd, DownloadError, Progress};
use sha2::{Digest, Sha256};

const FILE: &str = "model.bin";

fn payload() -> Vec<u8> {
    (0..300_000u32).map(|i| (i % 251) as u8).collect()
}

fn sha(bytes: &[u8]) -> String {
    Sha256::digest(bytes)
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect()
}

fn temp_dir(name: &str) -> PathBuf {
    let dir = std::env::temp_dir().join(format!("ledge-dl-{}-{name}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).unwrap();
    dir
}

/// Serves `body` to every request; the `Range` header values seen are pushed to the returned log. With `slow`, the body
/// is split in two with a pause so the client has time to report progress in between.
fn serve(body: Vec<u8>, slow: bool) -> (String, Arc<Mutex<Vec<String>>>) {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let url = format!("http://{}/{FILE}", listener.local_addr().unwrap());
    let ranges = Arc::new(Mutex::new(Vec::new()));
    let log = ranges.clone();
    thread::spawn(move || {
        for stream in listener.incoming() {
            let Ok(mut stream) = stream else { continue };
            let mut reader = BufReader::new(stream.try_clone().unwrap());
            let mut start = 0usize;
            let mut line = String::new();
            while reader.read_line(&mut line).is_ok() && line.trim() != "" {
                if let Some(v) = line.to_ascii_lowercase().strip_prefix("range: bytes=") {
                    log.lock().unwrap().push(v.trim().to_string());
                    start = v.trim().trim_end_matches('-').parse().unwrap();
                }
                line.clear();
            }
            let rest = &body[start..];
            let head = if start > 0 {
                format!(
                    "HTTP/1.1 206 Partial Content\r\nContent-Range: bytes {start}-{}/{}\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
                    body.len() - 1,
                    body.len(),
                    rest.len()
                )
            } else {
                format!(
                    "HTTP/1.1 200 OK\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
                    rest.len()
                )
            };
            let _ = stream.write_all(head.as_bytes());
            if slow {
                let (a, b) = rest.split_at(rest.len() / 2);
                let _ = stream.write_all(a);
                let _ = stream.flush();
                thread::sleep(Duration::from_millis(400));
                let _ = stream.write_all(b);
            } else {
                let _ = stream.write_all(rest);
            }
        }
    });
    (url, ranges)
}

fn run(
    url: &str,
    dir: &std::path::Path,
    sha256: &str,
    control: &AtomicU8,
) -> (Result<DownloadEnd, DownloadError>, Vec<Progress>) {
    let mut seen = Vec::new();
    let result = download(url, dir, FILE, sha256, control, &mut |p| seen.push(p));
    (result, seen)
}

#[test]
fn downloads_and_verifies() {
    let body = payload();
    let (url, _) = serve(body.clone(), false);
    let dir = temp_dir("ok");
    let (result, _) = run(&url, &dir, &sha(&body), &AtomicU8::new(0));
    assert_eq!(result, Ok(DownloadEnd::Done));
    assert_eq!(std::fs::read(dir.join(FILE)).unwrap(), body);
    assert!(!dir.join("model.bin.part").exists());
}

#[test]
fn checksum_mismatch_deletes_the_file() {
    let body = payload();
    let (url, _) = serve(body, false);
    let dir = temp_dir("bad");
    let (result, _) = run(&url, &dir, &sha(b"something else"), &AtomicU8::new(0));
    assert_eq!(result, Err(DownloadError::Checksum));
    assert!(!dir.join(FILE).exists());
    assert!(!dir.join("model.bin.part").exists());
}

#[test]
fn resume_continues_from_an_existing_part_file() {
    let body = payload();
    let (url, ranges) = serve(body.clone(), false);
    let dir = temp_dir("resume");
    std::fs::write(dir.join("model.bin.part"), &body[..100_000]).unwrap();
    let (result, seen) = run(&url, &dir, &sha(&body), &AtomicU8::new(0));
    assert_eq!(result, Ok(DownloadEnd::Done));
    assert_eq!(ranges.lock().unwrap().as_slice(), ["100000-"]);
    assert_eq!(std::fs::read(dir.join(FILE)).unwrap(), body);
    assert_eq!(seen.last().unwrap().total, body.len() as u64);
}

#[test]
fn pause_keeps_the_part() {
    let body = payload();
    let (url, _) = serve(body.clone(), true);
    let dir = temp_dir("pause");
    let control = AtomicU8::new(0);
    let result = download(&url, &dir, FILE, &sha(&body), &control, &mut |_| {
        control.store(1, Ordering::Relaxed)
    });
    assert_eq!(result, Ok(DownloadEnd::Paused));
    let kept = std::fs::metadata(dir.join("model.bin.part")).unwrap().len();
    assert!(kept > 0 && kept < body.len() as u64);
    assert!(!dir.join(FILE).exists());
}

#[test]
fn cancel_deletes_the_part() {
    let body = payload();
    let (url, _) = serve(body.clone(), true);
    let dir = temp_dir("cancel");
    let control = AtomicU8::new(0);
    let result = download(&url, &dir, FILE, &sha(&body), &control, &mut |_| {
        control.store(2, Ordering::Relaxed)
    });
    assert_eq!(result, Ok(DownloadEnd::Cancelled));
    assert!(!dir.join("model.bin.part").exists());
    assert!(!dir.join(FILE).exists());
}

#[test]
fn progress_reaches_total() {
    let body = payload();
    let (url, _) = serve(body.clone(), true);
    let dir = temp_dir("progress");
    let (result, seen) = run(&url, &dir, &sha(&body), &AtomicU8::new(0));
    assert_eq!(result, Ok(DownloadEnd::Done));
    let last = seen.last().unwrap();
    assert_eq!(
        (last.done, last.total),
        (body.len() as u64, body.len() as u64)
    );
    assert!(seen.windows(2).all(|w| w[0].done <= w[1].done));
}

/// How a test server sends the body after the headers.
#[derive(Clone, Copy)]
enum Pace {
    /// `pieces` equal pieces with `gap` between them: slow overall, but never silent for long.
    Steady { pieces: usize, gap: Duration },
    /// Half the body, then silence with the connection kept open.
    StallHalfway,
    /// Half the body, then the connection is closed; later requests get the rest.
    CutHalfwayOnce,
}

/// Like [`serve`], with control over the pace of the body.
fn serve_paced(body: Vec<u8>, pace: Pace) -> (String, Arc<Mutex<Vec<String>>>) {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let url = format!("http://{}/{FILE}", listener.local_addr().unwrap());
    let ranges = Arc::new(Mutex::new(Vec::new()));
    let log = ranges.clone();
    thread::spawn(move || {
        let mut first = true;
        for stream in listener.incoming() {
            let Ok(mut stream) = stream else { continue };
            let mut reader = BufReader::new(stream.try_clone().unwrap());
            let mut start = 0usize;
            let mut line = String::new();
            while reader.read_line(&mut line).is_ok() && line.trim() != "" {
                if let Some(v) = line.to_ascii_lowercase().strip_prefix("range: bytes=") {
                    log.lock().unwrap().push(v.trim().to_string());
                    start = v.trim().trim_end_matches('-').parse().unwrap();
                }
                line.clear();
            }
            let rest = body[start..].to_vec();
            let head = if start > 0 {
                format!(
                    "HTTP/1.1 206 Partial Content\r\nContent-Range: bytes {start}-{}/{}\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
                    body.len() - 1,
                    body.len(),
                    rest.len()
                )
            } else {
                format!(
                    "HTTP/1.1 200 OK\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
                    rest.len()
                )
            };
            let _ = stream.write_all(head.as_bytes());
            let cut_now = first;
            first = false;
            // Each answer runs on its own thread so a stalled one does not block the next request.
            thread::spawn(move || match pace {
                Pace::Steady { pieces, gap } => {
                    for piece in rest.chunks(rest.len().div_ceil(pieces)) {
                        let _ = stream.write_all(piece);
                        let _ = stream.flush();
                        thread::sleep(gap);
                    }
                }
                Pace::StallHalfway => {
                    let _ = stream.write_all(&rest[..rest.len() / 2]);
                    let _ = stream.flush();
                    thread::sleep(Duration::from_secs(10));
                }
                Pace::CutHalfwayOnce => {
                    let send = if cut_now {
                        &rest[..rest.len() / 2]
                    } else {
                        &rest[..]
                    };
                    let _ = stream.write_all(send);
                    let _ = stream.flush();
                }
            });
        }
    });
    (url, ranges)
}

#[test]
fn a_steady_download_longer_than_the_stall_timeout_finishes() {
    let body = payload();
    // About 1.2 s of body against a 300 ms stall timeout, with never more than 100 ms of silence.
    let (url, _) = serve_paced(
        body.clone(),
        Pace::Steady {
            pieces: 12,
            gap: Duration::from_millis(100),
        },
    );
    let dir = temp_dir("steady");
    let started = Instant::now();
    let result = download_with_stall(
        &url,
        &dir,
        FILE,
        &sha(&body),
        &AtomicU8::new(0),
        Duration::from_millis(300),
        &mut |_| {},
    );
    assert_eq!(result, Ok(DownloadEnd::Done));
    assert!(started.elapsed() > Duration::from_millis(300));
    assert_eq!(std::fs::read(dir.join(FILE)).unwrap(), body);
}

#[test]
fn a_stalled_server_fails_after_the_stall_timeout_and_keeps_the_part() {
    let body = payload();
    let (url, _) = serve_paced(body.clone(), Pace::StallHalfway);
    let dir = temp_dir("stall");
    let started = Instant::now();
    let result = download_with_stall(
        &url,
        &dir,
        FILE,
        &sha(&body),
        &AtomicU8::new(0),
        Duration::from_millis(300),
        &mut |_| {},
    );
    assert!(
        matches!(result, Err(DownloadError::Network(_))),
        "{result:?}"
    );
    assert!(started.elapsed() < Duration::from_secs(5));
    assert!(dir.join("model.bin.part").exists());
}

#[test]
fn a_cut_connection_fails_then_the_next_run_resumes() {
    let body = payload();
    let (url, ranges) = serve_paced(body.clone(), Pace::CutHalfwayOnce);
    let dir = temp_dir("cut");
    let (first, _) = run(&url, &dir, &sha(&body), &AtomicU8::new(0));
    assert!(matches!(first, Err(DownloadError::Network(_))), "{first:?}");
    let kept = std::fs::metadata(dir.join("model.bin.part")).unwrap().len();
    assert!(kept > 0 && kept < body.len() as u64);
    let (second, _) = run(&url, &dir, &sha(&body), &AtomicU8::new(0));
    assert_eq!(second, Ok(DownloadEnd::Done));
    assert_eq!(ranges.lock().unwrap().as_slice(), [format!("{kept}-")]);
    assert_eq!(std::fs::read(dir.join(FILE)).unwrap(), body);
}
