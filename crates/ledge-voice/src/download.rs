//! Resumable model download: a `.part` file that grows, then a checksum before the final rename.

use std::fs::{self, File, OpenOptions};
use std::io::{self, Read, Write};
use std::path::Path;
use std::sync::atomic::{AtomicU8, Ordering};
use std::time::{Duration, Instant};

use sha2::{Digest, Sha256};

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Progress {
    pub done: u64,
    pub total: u64,
    /// Average speed of this run, in bytes per second.
    pub bps: u64,
}

/// What the caller wants the download to do; stored as a `u8` in an `AtomicU8` so another thread can flip it.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Control {
    Run = 0,
    Pause = 1,
    Cancel = 2,
}

impl Control {
    fn read(a: &AtomicU8) -> Control {
        match a.load(Ordering::Relaxed) {
            1 => Control::Pause,
            2 => Control::Cancel,
            _ => Control::Run,
        }
    }
}

#[derive(Debug, PartialEq, Eq)]
pub enum DownloadEnd {
    Done,
    Paused,
    Cancelled,
}

#[derive(Debug, PartialEq, Eq)]
pub enum DownloadError {
    Network(String),
    Checksum,
    Disk(String),
}

const REPORT_EVERY: Duration = Duration::from_millis(250);
const CHUNK: usize = 64 * 1024;

fn disk(e: io::Error) -> DownloadError {
    DownloadError::Disk(e.to_string())
}

fn net(e: impl std::fmt::Display) -> DownloadError {
    DownloadError::Network(e.to_string())
}

/// Total size from `Content-Range: bytes a-b/total`.
fn range_total(header: Option<&str>) -> Option<u64> {
    header?.rsplit('/').next()?.trim().parse().ok()
}

fn sha256_of(path: &Path) -> io::Result<String> {
    let mut file = File::open(path)?;
    let mut hasher = Sha256::new();
    let mut buf = vec![0u8; CHUNK];
    loop {
        let n = file.read(&mut buf)?;
        if n == 0 {
            break;
        }
        hasher.update(&buf[..n]);
    }
    Ok(hasher
        .finalize()
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect())
}

/// Verifies the finished part and moves it into place, or deletes it when the checksum is wrong.
fn finish(part: &Path, target: &Path, sha256: &str) -> Result<DownloadEnd, DownloadError> {
    if sha256_of(part).map_err(disk)?.eq_ignore_ascii_case(sha256) {
        fs::rename(part, target).map_err(disk)?;
        Ok(DownloadEnd::Done)
    } else {
        let _ = fs::remove_file(part);
        Err(DownloadError::Checksum)
    }
}

/// How long the server may send nothing before the download gives up; a slow but steady line never hits it.
pub const STALL_TIMEOUT: Duration = Duration::from_secs(30);

/// Downloads `url` into `dir/file`, resuming `dir/file.part` when it exists. `Pause` keeps the part, `Cancel` deletes it.
pub fn download(
    url: &str,
    dir: &Path,
    file: &str,
    sha256: &str,
    control: &AtomicU8,
    on_progress: &mut dyn FnMut(Progress),
) -> Result<DownloadEnd, DownloadError> {
    download_with_stall(url, dir, file, sha256, control, STALL_TIMEOUT, on_progress)
}

/// [`download`] with the stall timeout given, so tests can use a short one. The timeout bounds each read and the wait
/// for the headers, never the whole body: a 1.6 GB model takes minutes on an ordinary line.
pub fn download_with_stall(
    url: &str,
    dir: &Path,
    file: &str,
    sha256: &str,
    control: &AtomicU8,
    stall: Duration,
    on_progress: &mut dyn FnMut(Progress),
) -> Result<DownloadEnd, DownloadError> {
    fs::create_dir_all(dir).map_err(disk)?;
    let target = dir.join(file);
    let part = dir.join(format!("{file}.part"));

    let stop = |part: &Path| match Control::read(control) {
        Control::Run => None,
        Control::Pause => Some(DownloadEnd::Paused),
        Control::Cancel => {
            let _ = fs::remove_file(part);
            Some(DownloadEnd::Cancelled)
        }
    };
    if let Some(end) = stop(&part) {
        return Ok(end);
    }

    let existing = fs::metadata(&part).map(|m| m.len()).unwrap_or(0);
    // A status such as 416 is handled below rather than raised, and a stalled server must not hang the thread forever.
    // The stall timeout restarts on every read (ureq's `timeout_recv_body` is a budget for the whole body, which would
    // end every download that lasts longer); it also bounds how long a pause or cancel waits on a silent server.
    let agent: ureq::Agent = ureq::Agent::config_builder()
        .http_status_as_error(false)
        .timeout_connect(Some(Duration::from_secs(15)))
        .timeout_recv_response(Some(stall))
        .timeout_per_read(Some(stall))
        .build()
        .into();
    let mut request = agent.get(url);
    if existing > 0 {
        request = request.header("Range", format!("bytes={existing}-"));
    }
    let response = request.call().map_err(net)?;

    let status = response.status().as_u16();
    if status == 416 && existing > 0 {
        // The part already holds every byte the server has; the checksum decides whether it is good.
        return finish(&part, &target, sha256);
    }
    if status != 200 && status != 206 {
        return Err(DownloadError::Network(format!("HTTP {status}")));
    }
    let resumed = status == 206;
    let content_length = response
        .headers()
        .get("content-length")
        .and_then(|v| v.to_str().ok())
        .and_then(|v| v.parse::<u64>().ok());
    let total = if resumed {
        range_total(
            response
                .headers()
                .get("content-range")
                .and_then(|v| v.to_str().ok()),
        )
        .or(content_length.map(|l| l + existing))
    } else {
        content_length
    }
    .unwrap_or(0);

    // A server that ignored the Range header sent the whole file, so the old part is replaced.
    let mut out = if resumed {
        OpenOptions::new().append(true).open(&part)
    } else {
        File::create(&part)
    }
    .map_err(disk)?;
    let mut done = if resumed { existing } else { 0 };
    let run_start = done;

    let mut reader = response.into_body().into_reader();
    let mut buf = vec![0u8; CHUNK];
    let started = Instant::now();
    let mut last_report = started;
    loop {
        if let Some(end) = stop(&part) {
            return Ok(end);
        }
        let n = reader.read(&mut buf).map_err(net)?;
        if n == 0 {
            break;
        }
        out.write_all(&buf[..n]).map_err(disk)?;
        done += n as u64;
        if last_report.elapsed() >= REPORT_EVERY {
            last_report = Instant::now();
            on_progress(report(done, total, run_start, started));
        }
    }
    out.flush().map_err(disk)?;
    drop(out);
    on_progress(report(done, total.max(done), run_start, started));

    if total > 0 && done != total {
        return Err(DownloadError::Network("connection closed early".into()));
    }
    finish(&part, &target, sha256)
}

fn report(done: u64, total: u64, run_start: u64, started: Instant) -> Progress {
    let secs = started.elapsed().as_secs_f64();
    let bps = if secs > 0.0 {
        ((done - run_start) as f64 / secs) as u64
    } else {
        0
    };
    Progress { done, total, bps }
}
