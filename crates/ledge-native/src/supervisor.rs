//! Desktop keeps Ledge's daemon running on Windows without WSL (lot 3, mockup `ledge-windows-native` §3): at launch it
//! adopts the daemon that already answers, or starts one; after the daemon ends it starts it again, 2 s after the first
//! end, doubling up to 60 s, back to 2 s once a daemon held a minute. Closing Desktop leaves the daemon running. After
//! an update (lot 4), the daemon of the build Desktop replaced is stopped over the protocol and this build's started at
//! once; the agents stay in the pane host, which the new daemon finds again.

use std::sync::{Arc, Condvar, Mutex};
use std::time::Duration;

/// What the page shows above the editor (`ledge://native-daemon`).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum DaemonState {
    /// Desktop started the daemon and waits for its port.
    Starting,
    Running,
    /// The daemon ended (or could not start); the next try is at `retry_at`, epoch milliseconds.
    Stopped {
        retry_at: u64,
    },
}

/// A daemon process the supervisor waits on.
pub trait Proc: Send {
    /// Blocks until the process ends.
    fn wait(&mut self);
    /// Whether it has ended, without blocking.
    fn ended(&mut self) -> bool;
    fn pid(&self) -> u32;
}

/// What the supervisor does to the world; tests replace it.
pub trait Ops: Send + Sync {
    /// Whether the daemon's port answers as Ledge.
    fn answers(&self) -> bool;
    /// The process of the daemon that answers, from its pid file, when it is one Desktop can wait on.
    fn adopt(&self) -> Option<Box<dyn Proc>>;
    /// Starts a daemon.
    fn spawn(&self) -> std::io::Result<Box<dyn Proc>>;
    /// Time since the supervisor started (a monotonic clock).
    fn now(&self) -> Duration;
    /// The wall clock, epoch milliseconds: what `retry_at` is given in.
    fn epoch_ms(&self) -> u64;
    fn sleep(&self, d: Duration);
    /// One line of Desktop's journal (`desktop.log`). Never a token.
    fn log(&self, line: &str);
    /// The state changed.
    fn emit(&self, state: DaemonState);
    /// Before anything else: makes the runtime ready (its copy, the agents' hooks). May take a while. False when it
    /// failed in a way worth trying again (a copy a scanner held): it is then called again before each later start.
    fn prepare(&self) -> bool {
        true
    }
    /// Whether the adopted daemon `pid` runs from a build this Desktop replaced (`runtime::outdated`).
    fn outdated(&self, _pid: u32) -> bool {
        false
    }
    /// Asks the running daemon to stop (`daemon.stop`); true once it was sent.
    fn stop(&self) -> bool {
        false
    }
}

/// The restart waits: the first, the longest, and the run that counts as held.
#[derive(Debug, Clone, Copy)]
pub struct Backoff {
    pub min: Duration,
    pub max: Duration,
    pub stable: Duration,
    /// How often the port of a starting daemon, or of one adopted without its process, is checked.
    pub poll: Duration,
    /// How long a live daemon may stay silent on its port before the journal says so (once).
    pub silent: Duration,
}

/// Consecutive failed probes that end the adoption of a daemon whose process Desktop could not open. One is not enough: a
/// daemon whose event loop stalls (resume from sleep, an antivirus scan, a loaded PC) misses a probe and is still there.
pub const MISSES: u32 = 3;

pub const BACKOFF: Backoff = Backoff {
    min: Duration::from_secs(2),
    max: Duration::from_secs(60),
    stable: Duration::from_secs(60),
    poll: Duration::from_secs(2),
    silent: Duration::from_secs(60),
};

impl Backoff {
    /// The wait after a run of `ran_for` that followed a wait of `prev` (`None` for the first end).
    pub fn next(&self, ran_for: Duration, prev: Option<Duration>) -> Duration {
        match prev {
            Some(p) if ran_for < self.stable => (p * 2).min(self.max),
            _ => self.min,
        }
    }
}

struct Shared {
    state: Option<DaemonState>,
    restart: bool,
}

/// The running supervisor: its thread runs for the life of Desktop.
#[derive(Clone)]
pub struct Supervisor {
    shared: Arc<(Mutex<Shared>, Condvar)>,
}

impl Supervisor {
    /// Starts the supervisor's thread and returns at once.
    pub fn start(ops: Arc<dyn Ops>, backoff: Backoff) -> Supervisor {
        let shared = Arc::new((
            Mutex::new(Shared {
                state: None,
                restart: false,
            }),
            Condvar::new(),
        ));
        let s = Supervisor {
            shared: shared.clone(),
        };
        let run = s.clone();
        std::thread::spawn(move || run.run(ops, backoff));
        s
    }

    /// The current state; `None` before the first check.
    pub fn state(&self) -> Option<DaemonState> {
        self.shared.0.lock().unwrap().state
    }

    /// « Relancer maintenant »: ends the wait of a stopped daemon. Nothing in any other state.
    pub fn restart_now(&self) {
        let (lock, cv) = &*self.shared;
        let mut s = lock.lock().unwrap();
        if matches!(s.state, Some(DaemonState::Stopped { .. })) {
            s.restart = true;
            cv.notify_all();
        }
    }

    fn set(&self, ops: &dyn Ops, state: DaemonState) {
        let mut s = self.shared.0.lock().unwrap();
        if s.state != Some(state) {
            s.state = Some(state);
            drop(s);
            ops.emit(state);
        }
    }

    fn run(&self, ops: Arc<dyn Ops>, backoff: Backoff) {
        // A first install copies the runtime before any daemon can start: that wait is « starting ». A daemon already
        // running (an update) keeps the page as it is meanwhile.
        if !ops.answers() {
            self.set(&*ops, DaemonState::Starting);
        }
        let mut ready = ops.prepare();
        let mut prev: Option<Duration> = None;
        // Whether the first adopted daemon was checked for a move: once per launch, a later adoption is left as it is.
        let mut checked = false;
        loop {
            if !ready {
                ready = ops.prepare();
            }
            let started = ops.now();
            // A planned move is not a crash: this build's daemon starts at once, and the backoff is not touched.
            if self.once(&*ops, backoff, &mut checked) {
                continue;
            }
            let delay = backoff.next(ops.now().saturating_sub(started), prev);
            prev = Some(delay);
            ops.log(&format!(
                "starting the daemon again in {} s",
                delay.as_secs()
            ));
            let (lock, cv) = &*self.shared;
            // The state and the cleared request are one step: a « Relancer maintenant » from before this stop is not
            // carried over, one during the wait ends it.
            let mut s = lock.lock().unwrap();
            s.restart = false;
            let state = DaemonState::Stopped {
                retry_at: ops.epoch_ms() + delay.as_millis() as u64,
            };
            s.state = Some(state);
            drop(s);
            ops.emit(state);
            let s = lock.lock().unwrap();
            let (mut s, _) = cv.wait_timeout_while(s, delay, |s| !s.restart).unwrap();
            if s.restart {
                ops.log("restart asked from Desktop");
            }
            s.restart = false;
        }
    }

    /// One life of a daemon: adopted or started, until it ends or fails to start. A daemon whose process lives is never
    /// given a second one beside it: that one's startup would settle the first one's terminals before failing on the port.
    /// True when the daemon ended because Desktop moved it to this build.
    fn once(&self, ops: &dyn Ops, backoff: Backoff, checked: &mut bool) -> bool {
        if ops.answers() {
            self.set(ops, DaemonState::Running);
            match ops.adopt() {
                // Its process decides: a probe that fails while it lives is a stall, not an end.
                Some(mut p) => {
                    ops.log(&format!("adopted the running daemon (pid {})", p.pid()));
                    let first = !std::mem::replace(checked, true);
                    let moving = first && ops.outdated(p.pid()) && {
                        ops.log("it runs from an older build: moving it to this one (daemon.stop)");
                        let sent = ops.stop();
                        if !sent {
                            ops.log("daemon.stop could not be sent: the daemon is kept");
                        }
                        sent
                    };
                    p.wait();
                    ops.log("the daemon ended");
                    return moving;
                }
                None => {
                    *checked = true;
                    ops.log("adopted the running daemon (watching its port)");
                    let mut misses = 0;
                    while misses < MISSES {
                        ops.sleep(backoff.poll);
                        misses = if ops.answers() { 0 } else { misses + 1 };
                    }
                }
            }
            ops.log("the daemon ended");
            return false;
        }
        self.set(ops, DaemonState::Starting);
        // A daemon already alive (in its startup, or stalled) is waited for, not doubled: its pid file names it.
        let mut p = match ops.adopt() {
            Some(p) => {
                ops.log(&format!(
                    "waiting for the running daemon (pid {}) to answer",
                    p.pid()
                ));
                p
            }
            None => match ops.spawn() {
                Ok(p) => {
                    ops.log(&format!("started the daemon (pid {})", p.pid()));
                    p
                }
                Err(e) => {
                    ops.log(&format!("could not start the daemon: {e}"));
                    return false;
                }
            },
        };
        let since = ops.now();
        let mut said = false;
        loop {
            if ops.answers() {
                self.set(ops, DaemonState::Running);
                p.wait();
                break;
            }
            if p.ended() {
                break;
            }
            if !said && ops.now().saturating_sub(since) >= backoff.silent {
                said = true;
                ops.log(&format!(
                    "the daemon (pid {}) has not answered in {} s",
                    p.pid(),
                    backoff.silent.as_secs()
                ));
            }
            ops.sleep(backoff.poll.min(Duration::from_millis(250)));
        }
        ops.log("the daemon ended");
        false
    }
}

/// Whether an HTTP answer is the daemon's: plain HTTP to its port gets a 401 whose body is `Unauthorized`
/// (`unauthorized` in `packages/ledge/src/daemon/server.ts`).
pub fn is_ledge_answer(answer: &[u8]) -> bool {
    let text = String::from_utf8_lossy(answer);
    let Some((head, body)) = text.split_once("\r\n\r\n") else {
        return false;
    };
    head.starts_with("HTTP/1.1 401 ") && body.trim_end() == "Unauthorized"
}

/// Desktop's journal line: the seconds since 1970, then the line.
pub fn log_line(epoch_secs: u64, line: &str) -> String {
    format!("{epoch_secs} {line}\n")
}

/// The journal's size past which it starts over (the previous one kept as `desktop.log.old`).
pub const LOG_MAX: u64 = 1024 * 1024;

/// Appends one line to `<home>\desktop.log`; a journal that cannot be written loses the line, never Desktop.
pub fn append_log(home: &std::path::Path, line: &str) {
    use std::io::Write;
    let path = home.join("desktop.log");
    if std::fs::metadata(&path)
        .map(|m| m.len() > LOG_MAX)
        .unwrap_or(false)
    {
        let _ = std::fs::rename(&path, home.join("desktop.log.old"));
    }
    let secs = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0);
    let _ = std::fs::create_dir_all(home);
    if let Ok(mut f) = std::fs::OpenOptions::new()
        .create(true)
        .append(true)
        .open(&path)
    {
        let _ = f.write_all(log_line(secs, line).as_bytes());
    }
}

#[cfg(windows)]
pub use win::windows_ops;

#[cfg(windows)]
mod win {
    use super::*;
    use crate::native::{Runtime, RuntimeSource};
    use crate::runtime;
    use std::io::{Read, Write};
    use std::net::{SocketAddr, TcpStream};
    use std::os::windows::process::CommandExt;
    use std::path::PathBuf;
    use std::process::{Child, Command, Stdio};
    use std::sync::Mutex;
    use std::time::Instant;
    use windows::Win32::Foundation::{CloseHandle, HANDLE, WAIT_OBJECT_0};
    use windows::Win32::System::Threading::{
        OpenProcess, QueryFullProcessImageNameW, WaitForSingleObject, INFINITE, PROCESS_NAME_WIN32,
        PROCESS_QUERY_LIMITED_INFORMATION, PROCESS_SYNCHRONIZE,
    };

    const CREATE_NO_WINDOW: u32 = 0x0800_0000;
    const CREATE_NEW_PROCESS_GROUP: u32 = 0x0000_0200;
    const CREATE_BREAKAWAY_FROM_JOB: u32 = 0x0100_0000;

    struct Spawned(Child);
    impl Proc for Spawned {
        fn wait(&mut self) {
            let _ = self.0.wait();
        }
        fn ended(&mut self) -> bool {
            !matches!(self.0.try_wait(), Ok(None))
        }
        fn pid(&self) -> u32 {
            self.0.id()
        }
    }

    /// A daemon Desktop did not start, by its process handle.
    struct Opened {
        handle: HANDLE,
        pid: u32,
    }
    // The handle is only waited on and closed, from the supervisor's one thread.
    unsafe impl Send for Opened {}
    impl Proc for Opened {
        fn wait(&mut self) {
            unsafe {
                WaitForSingleObject(self.handle, INFINITE);
            }
        }
        fn ended(&mut self) -> bool {
            unsafe { WaitForSingleObject(self.handle, 0) == WAIT_OBJECT_0 }
        }
        fn pid(&self) -> u32 {
            self.pid
        }
    }
    impl Drop for Opened {
        fn drop(&mut self) {
            unsafe {
                let _ = CloseHandle(self.handle);
            }
        }
    }

    struct WinOps {
        source: Option<RuntimeSource>,
        /// `<local app data>\runtime`, where the installer's runtime is copied; none when Windows gives no such folder.
        root: Option<PathBuf>,
        /// The runtime `prepare` made ready, and the copy it runs from (none for a developer's runtime).
        ready: Mutex<Option<(Runtime, Option<PathBuf>)>>,
        home: PathBuf,
        port: u16,
        started: Instant,
        emit: Box<dyn Fn(DaemonState) + Send + Sync>,
    }

    impl WinOps {
        fn command(&self, rt: &Runtime, breakaway: bool) -> Command {
            let mut c = Command::new(&rt.node);
            // Desktop's environment, LEDGE_HOME and LEDGE_PORT included, is the daemon's: both compute the same folder
            // and port.
            c.arg(&rt.cli)
                .arg("daemon")
                .current_dir(&self.home)
                .stdin(Stdio::null())
                .stdout(Stdio::null())
                .stderr(Stdio::null());
            // The installer's Git Bash for Claude Code, its git first on PATH.
            for (k, v) in runtime::daemon_env(&std::env::vars().collect::<Vec<_>>(), rt) {
                c.env(k, v);
            }
            // No console, its own process group, and out of any job Desktop is in: it outlives Desktop.
            c.creation_flags(
                CREATE_NO_WINDOW
                    | CREATE_NEW_PROCESS_GROUP
                    | if breakaway {
                        CREATE_BREAKAWAY_FROM_JOB
                    } else {
                        0
                    },
            );
            c
        }
    }

    /// The full path of process `pid`'s program.
    fn image_of(pid: u32) -> Option<PathBuf> {
        let handle = unsafe { OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid) }.ok()?;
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
        named.then(|| PathBuf::from(String::from_utf16_lossy(&buf[..len as usize])))
    }

    impl WinOps {
        /// `node <cli> setup`, its output in the journal: the agents' hooks follow the runtime in use. A failure is logged
        /// and the daemon starts all the same.
        fn setup(&self, rt: &Runtime) {
            let _ = std::fs::create_dir_all(&self.home);
            let out = Command::new(&rt.node)
                .arg(&rt.cli)
                .arg("setup")
                .current_dir(&self.home)
                .stdin(Stdio::null())
                .creation_flags(CREATE_NO_WINDOW)
                .output();
            match out {
                Ok(o) => {
                    let text = format!(
                        "{}{}",
                        String::from_utf8_lossy(&o.stdout),
                        String::from_utf8_lossy(&o.stderr)
                    );
                    for line in text.lines().filter(|l| !l.trim().is_empty()) {
                        self.log(&format!("setup: {line}"));
                    }
                    if !o.status.success() {
                        self.log(&format!("setup failed ({})", o.status));
                    }
                }
                Err(e) => self.log(&format!("setup could not start: {e}")),
            }
        }

        /// The daemon's WebSocket, signed in with its token, once its first snapshot came.
        fn connect(&self) -> Option<tungstenite::WebSocket<TcpStream>> {
            use tungstenite::client::IntoClientRequest;
            use tungstenite::Message;
            let crate::daemon_token::TokenRead::Token(token) =
                crate::native::read_token_file(&self.home.join("token"))
            else {
                return None;
            };
            let mut req = format!("ws://127.0.0.1:{}/", self.port)
                .into_client_request()
                .ok()?;
            req.headers_mut()
                .insert("Authorization", format!("Bearer {token}").parse().ok()?);
            let addr = SocketAddr::from(([127, 0, 0, 1], self.port));
            let stream = TcpStream::connect_timeout(&addr, Duration::from_secs(2)).ok()?;
            stream.set_read_timeout(Some(Duration::from_secs(2))).ok()?;
            stream
                .set_write_timeout(Some(Duration::from_secs(2)))
                .ok()?;
            let (mut ws, _) = tungstenite::client(req, stream).ok()?;
            let deadline = Instant::now() + Duration::from_secs(5);
            while Instant::now() < deadline {
                if let Message::Text(t) = ws.read().ok()? {
                    if is_snapshot(t.as_ref()) {
                        return Some(ws);
                    }
                }
            }
            None
        }
    }

    impl Ops for WinOps {
        fn prepare(&self) -> bool {
            let ready = match &self.source {
                // Nothing to try again: Desktop was installed without its runtime.
                None => {
                    self.log("no runtime: neither LEDGE_DESKTOP_NODE and LEDGE_DESKTOP_CLI nor the installer's");
                    return true;
                }
                Some(RuntimeSource::Override(rt)) => {
                    self.log("runtime: LEDGE_DESKTOP_NODE and LEDGE_DESKTOP_CLI");
                    (rt.clone(), None)
                }
                Some(RuntimeSource::Bundled(bundle)) => {
                    let Some(root) = &self.root else {
                        self.log(
                            "no local app data folder: the installer's runtime cannot be copied",
                        );
                        return true;
                    };
                    let t = Instant::now();
                    match runtime::stage(bundle, root) {
                        Ok(staged) => {
                            for c in &staged.copied {
                                self.log(&format!("runtime {c} copied"));
                            }
                            if !staged.copied.is_empty() {
                                self.log(&format!(
                                    "runtime copied in {} ms",
                                    t.elapsed().as_millis()
                                ));
                            }
                            self.log(&format!("runtime: {}", staged.core.display()));
                            let mut keep = vec![staged.core.as_path()];
                            if let Some(g) = &staged.git {
                                keep.push(g.as_path());
                            }
                            for (name, err) in
                                runtime::prune(root, &keep, &runtime::running_images())
                            {
                                match err {
                                    None => self.log(&format!("runtime {name} removed")),
                                    Some(e) => {
                                        self.log(&format!("runtime {name} not removed: {e}"))
                                    }
                                }
                            }
                            (staged.runtime.clone(), Some(staged.core.clone()))
                        }
                        Err(e) => {
                            self.log(&format!(
                                "the installer's runtime could not be copied: {e} (tried again before the next start)"
                            ));
                            return false;
                        }
                    }
                }
            };
            self.setup(&ready.0);
            *self.ready.lock().unwrap() = Some(ready);
            true
        }
        fn outdated(&self, pid: u32) -> bool {
            let ready = self.ready.lock().unwrap();
            let (Some(root), Some((_, Some(current)))) = (&self.root, &*ready) else {
                return false;
            };
            image_of(pid).is_some_and(|image| runtime::outdated(&image, root, current))
        }
        fn stop(&self) -> bool {
            use tungstenite::Message;
            let Some(mut ws) = self.connect() else {
                return false;
            };
            if ws.send(Message::Text(STOP_MESSAGE.into())).is_err() {
                return false;
            }
            // Read on until the daemon closes the connection as it stops (5 s at most): closing first, with its messages
            // unread, makes Windows reset the connection, and the daemon may never read the stop.
            let until = Instant::now() + Duration::from_secs(5);
            while Instant::now() < until {
                if ws.read().is_err() {
                    break;
                }
            }
            let _ = ws.close(None);
            true
        }
        fn answers(&self) -> bool {
            let addr = SocketAddr::from(([127, 0, 0, 1], self.port));
            let Ok(mut s) = TcpStream::connect_timeout(&addr, Duration::from_millis(500)) else {
                return false;
            };
            let _ = s.set_read_timeout(Some(Duration::from_secs(1)));
            let _ = s.set_write_timeout(Some(Duration::from_secs(1)));
            let req = format!(
                "GET / HTTP/1.1\r\nHost: 127.0.0.1:{}\r\nConnection: close\r\n\r\n",
                self.port
            );
            if s.write_all(req.as_bytes()).is_err() {
                return false;
            }
            let mut buf = Vec::new();
            let _ = s.take(4096).read_to_end(&mut buf);
            is_ledge_answer(&buf)
        }
        fn adopt(&self) -> Option<Box<dyn Proc>> {
            let pid: u32 = std::fs::read_to_string(self.home.join("daemon.pid"))
                .ok()?
                .trim()
                .parse()
                .ok()?;
            let handle = unsafe {
                OpenProcess(
                    PROCESS_SYNCHRONIZE | PROCESS_QUERY_LIMITED_INFORMATION,
                    false,
                    pid,
                )
            }
            .ok()?;
            let opened = Opened { handle, pid };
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
            // A pid file left by a daemon that ended may name another program now.
            let image = String::from_utf16_lossy(&buf[..len as usize]);
            (named && is_node_image(&image)).then(|| Box::new(opened) as Box<dyn Proc>)
        }
        fn spawn(&self) -> std::io::Result<Box<dyn Proc>> {
            let ready = self.ready.lock().unwrap().clone();
            let rt = ready.as_ref().map(|(rt, _)| rt).ok_or_else(|| {
                std::io::Error::new(
                    std::io::ErrorKind::NotFound,
                    "no runtime: neither LEDGE_DESKTOP_NODE and LEDGE_DESKTOP_CLI nor the installer's",
                )
            })?;
            std::fs::create_dir_all(&self.home)?;
            // The user's environment as the registry has it now, for the daemon's first read (regenv.rs).
            refresh_registry(&self.home);
            // A job that forbids breaking away refuses the flag: then the daemon starts inside it.
            let child = match self.command(rt, true).spawn() {
                Ok(c) => c,
                Err(_) => self.command(rt, false).spawn()?,
            };
            Ok(Box::new(Spawned(child)))
        }
        fn now(&self) -> Duration {
            self.started.elapsed()
        }
        fn epoch_ms(&self) -> u64 {
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .map(|d| d.as_millis() as u64)
                .unwrap_or(0)
        }
        fn sleep(&self, d: Duration) {
            std::thread::sleep(d)
        }
        fn log(&self, line: &str) {
            append_log(&self.home, line)
        }
        fn emit(&self, state: DaemonState) {
            (self.emit)(state)
        }
    }

    /// How often Desktop reads the registry's environment again for the daemon (only a change is written).
    const REGISTRY_EVERY: Duration = Duration::from_secs(30);

    /// Writes the registry's environment for the daemon if it changed; a failure is logged once until it changes, without
    /// any value.
    fn refresh_registry(home: &std::path::Path) {
        static LAST: Mutex<String> = Mutex::new(String::new());
        let said = match crate::regenv::refresh(home) {
            Ok(_) => String::new(),
            Err(e) => format!(
                "registry environment: {} not written ({e})",
                crate::regenv::FILE
            ),
        };
        let mut last = LAST.lock().unwrap();
        if *last != said {
            if !said.is_empty() {
                append_log(home, &said);
            }
            *last = said;
        }
    }

    /// The Windows operations for the daemon in `home` on `port`, run from `source`, the installer's runtime copied under
    /// `root` (`<local app data>\runtime`).
    pub fn windows_ops(
        source: Option<RuntimeSource>,
        root: Option<PathBuf>,
        home: PathBuf,
        port: u16,
        emit: Box<dyn Fn(DaemonState) + Send + Sync>,
    ) -> Arc<dyn Ops> {
        // The registry's environment, copied for the daemon while Desktop runs (regenv.rs): a variable an installer sets
        // reaches the next agent within REGISTRY_EVERY.
        let watched = home.clone();
        std::thread::spawn(move || loop {
            refresh_registry(&watched);
            std::thread::sleep(REGISTRY_EVERY);
        });
        Arc::new(WinOps {
            source,
            root,
            ready: Mutex::new(None),
            home,
            port,
            started: Instant::now(),
            emit,
        })
    }
}

/// `daemon.stop`, sent once the daemon's first snapshot came, as every client of the daemon does.
pub const STOP_MESSAGE: &str = r#"{"type":"daemon.stop"}"#;

/// Whether a text frame from the daemon is its snapshot.
pub fn is_snapshot(text: &str) -> bool {
    serde_json::from_str::<serde_json::Value>(text)
        .ok()
        .and_then(|v| {
            v.get("type")
                .and_then(|t| t.as_str())
                .map(|t| t == "snapshot")
        })
        .unwrap_or(false)
}

/// Whether a process image is Node's (`…\node.exe`), the program a daemon runs as.
pub fn is_node_image(image: &str) -> bool {
    image
        .rsplit(['\\', '/'])
        .next()
        .is_some_and(|f| f.eq_ignore_ascii_case("node.exe"))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::{AtomicBool, AtomicU32, Ordering};
    use std::time::Instant;

    const FAST: Backoff = Backoff {
        min: Duration::from_millis(20),
        max: Duration::from_millis(80),
        stable: Duration::from_millis(500),
        poll: Duration::from_millis(5),
        silent: Duration::from_millis(60),
    };

    /// A daemon that ends when the test says so.
    struct FakeProc {
        ended: Arc<AtomicBool>,
    }
    impl Proc for FakeProc {
        fn wait(&mut self) {
            while !self.ended.load(Ordering::SeqCst) {
                std::thread::sleep(Duration::from_millis(2));
            }
        }
        fn ended(&mut self) -> bool {
            self.ended.load(Ordering::SeqCst)
        }
        fn pid(&self) -> u32 {
            7
        }
    }

    struct Fake {
        answering: Arc<AtomicBool>,
        ended: Arc<AtomicBool>,
        /// A daemon process exists (its pid file names it).
        alive: AtomicBool,
        /// Probes that fail from now on, whatever the port does.
        fail_next: AtomicU32,
        adoptable: bool,
        spawn_fails: bool,
        /// Started daemons answer at once.
        answers_when_started: bool,
        spawns: AtomicU32,
        started: Instant,
        events: Mutex<Vec<(DaemonState, Duration)>>,
        lines: Mutex<Vec<String>>,
        /// The running daemon is from a build Desktop replaced.
        outdated: AtomicBool,
        /// `daemon.stop` reaches the daemon, which then ends.
        stop_works: AtomicBool,
        stops: AtomicU32,
        /// How long `prepare` takes (a first copy), and whether it is done.
        prepare_ms: u64,
        prepared: AtomicBool,
        /// Prepares that fail before one succeeds.
        prepare_fails: AtomicU32,
        prepares: AtomicU32,
    }
    impl Fake {
        fn new() -> Arc<Fake> {
            Arc::new(Fake {
                answering: Arc::new(AtomicBool::new(false)),
                ended: Arc::new(AtomicBool::new(false)),
                alive: AtomicBool::new(false),
                fail_next: AtomicU32::new(0),
                adoptable: true,
                spawn_fails: false,
                answers_when_started: true,
                spawns: AtomicU32::new(0),
                started: Instant::now(),
                events: Mutex::new(Vec::new()),
                lines: Mutex::new(Vec::new()),
                outdated: AtomicBool::new(false),
                stop_works: AtomicBool::new(true),
                stops: AtomicU32::new(0),
                prepare_ms: 0,
                prepared: AtomicBool::new(false),
                prepare_fails: AtomicU32::new(0),
                prepares: AtomicU32::new(0),
            })
        }
        fn states(&self) -> Vec<DaemonState> {
            self.events
                .lock()
                .unwrap()
                .iter()
                .map(|(s, _)| *s)
                .collect()
        }
        /// The daemon ends: its port closes, its process exits.
        fn crash(&self) {
            self.answering.store(false, Ordering::SeqCst);
            self.alive.store(false, Ordering::SeqCst);
            self.ended.store(true, Ordering::SeqCst);
        }
        /// A daemon that runs and answers, started before Desktop.
        fn running() -> Arc<Fake> {
            let f = Fake::new();
            f.alive.store(true, Ordering::SeqCst);
            f.answering.store(true, Ordering::SeqCst);
            f
        }
    }
    impl Ops for Fake {
        fn answers(&self) -> bool {
            if self
                .fail_next
                .try_update(Ordering::SeqCst, Ordering::SeqCst, |n| n.checked_sub(1))
                .is_ok()
            {
                return false;
            }
            self.answering.load(Ordering::SeqCst)
        }
        fn adopt(&self) -> Option<Box<dyn Proc>> {
            (self.adoptable && self.alive.load(Ordering::SeqCst)).then(|| {
                Box::new(FakeProc {
                    ended: self.ended.clone(),
                }) as Box<dyn Proc>
            })
        }
        fn prepare(&self) -> bool {
            self.prepares.fetch_add(1, Ordering::SeqCst);
            std::thread::sleep(Duration::from_millis(self.prepare_ms));
            if self
                .prepare_fails
                .try_update(Ordering::SeqCst, Ordering::SeqCst, |n| n.checked_sub(1))
                .is_ok()
            {
                return false;
            }
            self.prepared.store(true, Ordering::SeqCst);
            true
        }
        fn outdated(&self, _pid: u32) -> bool {
            self.outdated.load(Ordering::SeqCst)
        }
        fn stop(&self) -> bool {
            self.stops.fetch_add(1, Ordering::SeqCst);
            let works = self.stop_works.load(Ordering::SeqCst);
            if works {
                // This build's daemon is not outdated.
                self.outdated.store(false, Ordering::SeqCst);
                self.crash();
            }
            works
        }
        fn spawn(&self) -> std::io::Result<Box<dyn Proc>> {
            // As Desktop's: no runtime ready, no daemon.
            if !self.prepared.load(Ordering::SeqCst) {
                return Err(std::io::Error::new(
                    std::io::ErrorKind::NotFound,
                    "no runtime",
                ));
            }
            self.spawns.fetch_add(1, Ordering::SeqCst);
            if self.spawn_fails {
                return Err(std::io::Error::new(
                    std::io::ErrorKind::NotFound,
                    "no runtime",
                ));
            }
            self.ended.store(false, Ordering::SeqCst);
            self.alive.store(true, Ordering::SeqCst);
            if self.answers_when_started {
                self.answering.store(true, Ordering::SeqCst);
            }
            Ok(Box::new(FakeProc {
                ended: self.ended.clone(),
            }))
        }
        fn now(&self) -> Duration {
            self.started.elapsed()
        }
        fn epoch_ms(&self) -> u64 {
            1_000_000 + self.started.elapsed().as_millis() as u64
        }
        fn sleep(&self, d: Duration) {
            std::thread::sleep(d)
        }
        fn log(&self, line: &str) {
            self.lines.lock().unwrap().push(line.to_string());
        }
        fn emit(&self, state: DaemonState) {
            self.events
                .lock()
                .unwrap()
                .push((state, self.started.elapsed()));
        }
    }

    fn until(what: &str, f: impl Fn() -> bool) {
        let t = Instant::now();
        while !f() {
            assert!(
                t.elapsed() < Duration::from_secs(5),
                "timed out waiting for {what}"
            );
            std::thread::sleep(Duration::from_millis(2));
        }
    }

    #[test]
    fn a_daemon_that_answers_is_adopted_with_no_starting_state() {
        let f = Fake::running();
        let s = Supervisor::start(f.clone(), FAST);
        until("running", || s.state() == Some(DaemonState::Running));
        assert_eq!(f.states(), vec![DaemonState::Running]);
        assert_eq!(f.spawns.load(Ordering::SeqCst), 0);
        f.crash();
        until("restarted", || {
            f.spawns.load(Ordering::SeqCst) == 1 && s.state() == Some(DaemonState::Running)
        });
        let st = f.states();
        assert!(matches!(st[1], DaemonState::Stopped { .. }), "{st:?}");
        assert_eq!(&st[2..], &[DaemonState::Starting, DaemonState::Running]);
    }

    #[test]
    fn an_adopted_daemon_whose_process_lives_is_kept_whatever_its_port_says() {
        let f = Fake::running();
        let s = Supervisor::start(f.clone(), FAST);
        until("running", || s.state() == Some(DaemonState::Running));
        // A stall: the port is silent for many polls, the process lives.
        f.answering.store(false, Ordering::SeqCst);
        std::thread::sleep(Duration::from_millis(100));
        assert_eq!(s.state(), Some(DaemonState::Running));
        assert_eq!(f.spawns.load(Ordering::SeqCst), 0);
        f.crash();
        until("stopped", || {
            matches!(s.state(), Some(DaemonState::Stopped { .. }))
        });
    }

    #[test]
    fn an_adopted_daemon_without_its_process_survives_two_failed_probes_not_three() {
        let f = Arc::new(Fake {
            adoptable: false,
            ..Arc::try_unwrap(Fake::running()).ok().unwrap()
        });
        let s = Supervisor::start(f.clone(), FAST);
        until("running", || s.state() == Some(DaemonState::Running));
        f.fail_next.store(MISSES - 1, Ordering::SeqCst);
        until("probes spent", || f.fail_next.load(Ordering::SeqCst) == 0);
        std::thread::sleep(Duration::from_millis(30));
        assert_eq!(s.state(), Some(DaemonState::Running));
        f.fail_next.store(MISSES, Ordering::SeqCst);
        until("stopped", || {
            matches!(s.state(), Some(DaemonState::Stopped { .. }))
        });
    }

    #[test]
    fn a_live_daemon_that_does_not_answer_yet_is_waited_for_never_doubled() {
        let f = Fake::new();
        // Started by hand or before Desktop, still in its startup: alive, port silent.
        f.alive.store(true, Ordering::SeqCst);
        let s = Supervisor::start(f.clone(), FAST);
        until("starting", || s.state() == Some(DaemonState::Starting));
        until("said silent", || {
            f.lines
                .lock()
                .unwrap()
                .iter()
                .any(|l| l.ends_with("has not answered in 0 s"))
        });
        assert_eq!(f.spawns.load(Ordering::SeqCst), 0);
        f.answering.store(true, Ordering::SeqCst);
        until("running", || s.state() == Some(DaemonState::Running));
        assert_eq!(f.spawns.load(Ordering::SeqCst), 0);
        assert_eq!(
            f.lines
                .lock()
                .unwrap()
                .iter()
                .filter(|l| l.contains("has not answered"))
                .count(),
            1
        );
    }

    #[test]
    fn an_adopted_daemon_without_its_process_is_watched_by_its_port() {
        let f = Arc::new(Fake {
            adoptable: false,
            ..Arc::try_unwrap(Fake::running()).ok().unwrap()
        });
        let s = Supervisor::start(f.clone(), FAST);
        until("running", || s.state() == Some(DaemonState::Running));
        f.answering.store(false, Ordering::SeqCst);
        until("stopped", || {
            matches!(s.state(), Some(DaemonState::Stopped { .. }))
        });
        assert!(f
            .lines
            .lock()
            .unwrap()
            .iter()
            .any(|l| l.contains("watching its port")));
    }

    #[test]
    fn a_daemon_that_keeps_ending_waits_twice_as_long_each_time_up_to_the_cap() {
        let f = Fake::new();
        let s = Supervisor::start(f.clone(), FAST);
        let mut waits = Vec::new();
        for n in 1..=4 {
            until("running", || {
                f.spawns.load(Ordering::SeqCst) == n && s.state() == Some(DaemonState::Running)
            });
            let before = f.epoch_ms();
            f.crash();
            until("stopped", || {
                matches!(s.state(), Some(DaemonState::Stopped { .. }))
            });
            let Some(DaemonState::Stopped { retry_at }) = s.state() else {
                unreachable!()
            };
            waits.push(retry_at.saturating_sub(before));
        }
        // 20, 40, 80, 80 ms, give or take the few ms between the crash and the stop.
        for (w, expected) in waits.iter().zip([20u64, 40, 80, 80]) {
            assert!(*w >= expected && *w < expected + 60, "{waits:?}");
        }
    }

    #[test]
    fn restart_now_ends_the_wait_and_does_nothing_otherwise() {
        let f = Fake::new();
        let slow = Backoff {
            min: Duration::from_secs(30),
            ..FAST
        };
        let s = Supervisor::start(f.clone(), slow);
        until("running", || s.state() == Some(DaemonState::Running));
        // Asked while running: not kept for the next stop.
        s.restart_now();
        f.crash();
        until("stopped", || {
            matches!(s.state(), Some(DaemonState::Stopped { .. }))
        });
        std::thread::sleep(Duration::from_millis(50));
        assert_eq!(f.spawns.load(Ordering::SeqCst), 1);
        s.restart_now();
        until("restarted", || f.spawns.load(Ordering::SeqCst) == 2);
        until("running", || s.state() == Some(DaemonState::Running));
    }

    #[test]
    fn a_daemon_that_cannot_start_is_stopped_and_tried_again() {
        let f = Arc::new(Fake {
            spawn_fails: true,
            ..Arc::try_unwrap(Fake::new()).ok().unwrap()
        });
        let s = Supervisor::start(f.clone(), FAST);
        until("two tries", || f.spawns.load(Ordering::SeqCst) >= 2);
        assert_eq!(f.states()[..2], [DaemonState::Starting, f.states()[1]]);
        assert!(matches!(f.states()[1], DaemonState::Stopped { .. }));
        assert!(f
            .lines
            .lock()
            .unwrap()
            .iter()
            .any(|l| l == "could not start the daemon: no runtime"));
        drop(s);
    }

    #[test]
    fn a_started_daemon_stays_starting_until_its_port_answers() {
        let f = Arc::new(Fake {
            answers_when_started: false,
            ..Arc::try_unwrap(Fake::new()).ok().unwrap()
        });
        let s = Supervisor::start(f.clone(), FAST);
        until("starting", || s.state() == Some(DaemonState::Starting));
        std::thread::sleep(Duration::from_millis(30));
        assert_eq!(s.state(), Some(DaemonState::Starting));
        f.answering.store(true, Ordering::SeqCst);
        until("running", || s.state() == Some(DaemonState::Running));
    }

    #[test]
    fn only_the_daemon_s_401_counts_as_ledge() {
        let ledge = b"HTTP/1.1 401 Unauthorized\r\nContent-Type: text/plain; charset=utf-8\r\nContent-Length: 13\r\n\r\nUnauthorized\n";
        assert!(is_ledge_answer(ledge));
        assert!(!is_ledge_answer(b"HTTP/1.1 200 OK\r\n\r\nUnauthorized\n"));
        assert!(!is_ledge_answer(
            b"HTTP/1.1 401 Unauthorized\r\n\r\n<html>nope</html>"
        ));
        assert!(!is_ledge_answer(b""));
        assert!(!is_ledge_answer(b"SSH-2.0-OpenSSH_9.5\r\n"));
    }

    #[test]
    fn a_pid_is_adopted_only_when_it_runs_node() {
        assert!(is_node_image(
            r"C:\Users\ana\AppData\Local\Ledge\runtime\node.exe"
        ));
        assert!(is_node_image(r"C:\Program Files\nodejs\NODE.EXE"));
        assert!(!is_node_image(r"C:\Windows\System32\notepad.exe"));
        assert!(!is_node_image(""));
    }

    #[test]
    fn the_journal_starts_over_past_its_cap() {
        let d = std::env::temp_dir().join(format!("ledge-native-log-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        append_log(&d, "first");
        let text = std::fs::read_to_string(d.join("desktop.log")).unwrap();
        assert!(text.ends_with(" first\n"), "{text}");
        std::fs::write(d.join("desktop.log"), vec![b'x'; (LOG_MAX + 1) as usize]).unwrap();
        append_log(&d, "after");
        assert!(std::fs::read_to_string(d.join("desktop.log"))
            .unwrap()
            .ends_with(" after\n"));
        assert_eq!(
            std::fs::metadata(d.join("desktop.log.old")).unwrap().len(),
            LOG_MAX + 1
        );
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn a_daemon_from_a_replaced_build_is_moved_to_this_one_at_once() {
        let f = Fake::running();
        f.outdated.store(true, Ordering::SeqCst);
        let s = Supervisor::start(f.clone(), FAST);
        until("moved", || {
            f.spawns.load(Ordering::SeqCst) == 1 && s.state() == Some(DaemonState::Running)
        });
        assert_eq!(f.stops.load(Ordering::SeqCst), 1);
        // A planned move is no crash: no « stopped », no countdown, straight to starting this build's daemon.
        let st = f.states();
        assert!(
            !st.iter().any(|x| matches!(x, DaemonState::Stopped { .. })),
            "{st:?}"
        );
        assert_eq!(
            st,
            vec![
                DaemonState::Running,
                DaemonState::Starting,
                DaemonState::Running
            ]
        );
        assert!(f
            .lines
            .lock()
            .unwrap()
            .iter()
            .any(|l| l.contains("moving it to this one")));
    }

    #[test]
    fn a_daemon_of_this_build_or_from_elsewhere_is_kept() {
        let f = Fake::running();
        let s = Supervisor::start(f.clone(), FAST);
        until("running", || s.state() == Some(DaemonState::Running));
        std::thread::sleep(Duration::from_millis(40));
        assert_eq!(f.stops.load(Ordering::SeqCst), 0);
        assert_eq!(f.spawns.load(Ordering::SeqCst), 0);
    }

    #[test]
    fn a_stop_that_cannot_be_sent_keeps_the_daemon() {
        let f = Fake::running();
        f.outdated.store(true, Ordering::SeqCst);
        f.stop_works.store(false, Ordering::SeqCst);
        let s = Supervisor::start(f.clone(), FAST);
        until("tried", || f.stops.load(Ordering::SeqCst) == 1);
        std::thread::sleep(Duration::from_millis(40));
        assert_eq!(s.state(), Some(DaemonState::Running));
        assert_eq!(f.spawns.load(Ordering::SeqCst), 0);
        assert!(f
            .lines
            .lock()
            .unwrap()
            .iter()
            .any(|l| l.contains("could not be sent: the daemon is kept")));
    }

    #[test]
    fn the_move_is_checked_once_per_launch() {
        let f = Fake::running();
        f.outdated.store(true, Ordering::SeqCst);
        let s = Supervisor::start(f.clone(), FAST);
        until("moved", || {
            f.spawns.load(Ordering::SeqCst) == 1 && s.state() == Some(DaemonState::Running)
        });
        // Whatever a later adoption looks like, Desktop does not stop it again.
        f.outdated.store(true, Ordering::SeqCst);
        f.crash();
        until("restarted", || {
            f.spawns.load(Ordering::SeqCst) == 2 && s.state() == Some(DaemonState::Running)
        });
        assert_eq!(f.stops.load(Ordering::SeqCst), 1);
    }

    #[test]
    fn a_first_copy_shows_starting_and_no_daemon_starts_before_it_ends() {
        let f = Arc::new(Fake {
            prepare_ms: 60,
            ..Arc::try_unwrap(Fake::new()).ok().unwrap()
        });
        let s = Supervisor::start(f.clone(), FAST);
        until("starting", || s.state() == Some(DaemonState::Starting));
        assert!(!f.prepared.load(Ordering::SeqCst));
        assert_eq!(f.spawns.load(Ordering::SeqCst), 0);
        until("running", || s.state() == Some(DaemonState::Running));
        assert_eq!(f.spawns.load(Ordering::SeqCst), 1);
        assert_eq!(
            f.states(),
            vec![DaemonState::Starting, DaemonState::Running]
        );
    }

    #[test]
    fn a_copy_made_while_a_daemon_runs_leaves_the_page_as_it_is() {
        let f = Arc::new(Fake {
            prepare_ms: 60,
            ..Arc::try_unwrap(Fake::running()).ok().unwrap()
        });
        let s = Supervisor::start(f.clone(), FAST);
        std::thread::sleep(Duration::from_millis(30));
        assert_eq!(s.state(), None);
        until("running", || s.state() == Some(DaemonState::Running));
        assert_eq!(f.states(), vec![DaemonState::Running]);
    }

    #[test]
    fn a_copy_that_failed_is_tried_again_before_the_next_start() {
        let f = Fake::new();
        f.prepare_fails.store(1, Ordering::SeqCst);
        let s = Supervisor::start(f.clone(), FAST);
        until("running", || s.state() == Some(DaemonState::Running));
        assert_eq!(f.prepares.load(Ordering::SeqCst), 2);
        assert_eq!(f.spawns.load(Ordering::SeqCst), 1);
        // Ready once: never prepared again, whatever happens next.
        f.crash();
        until("restarted", || {
            f.spawns.load(Ordering::SeqCst) == 2 && s.state() == Some(DaemonState::Running)
        });
        assert_eq!(f.prepares.load(Ordering::SeqCst), 2);
    }
}
