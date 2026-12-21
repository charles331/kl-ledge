//! Download tests against a local HTTP/1.1 server; nothing here touches the network.

use std::io::{BufRead, BufReader, Write};
use std::net::TcpListener;
use std::path::PathBuf;
use std::sync::atomic::{AtomicU8, Ordering};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::Duration;

use ledge_voice::{download, DownloadEnd, DownloadError, Progress};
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
