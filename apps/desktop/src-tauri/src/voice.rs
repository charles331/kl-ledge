//! Voice dictation behind the `voice_*` commands: the model, the microphone and the downloads live here, the page
//! hears about them through `ledge://voice-*` events. Transcription runs on this PC only; no audio leaves memory.
//!
//! The engine exists on Windows only (ledge-voice's `engine` feature); elsewhere every command answers
//! « unavailable », so Linux CI builds and tests this file without the Vulkan SDK.

use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU8, Ordering};
use std::sync::mpsc::{self, Receiver, RecvTimeoutError, Sender};
use std::sync::{Arc, Condvar, Mutex};
use std::time::Duration;

use ledge_voice::{
    build_prompt, spec, Control, DownloadEnd, DownloadError, Lang, ListenEvent, Listener, ModelId,
    Progress, Transcriber, MARGIN, PROMPT_MAX,
};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

/// A partial pass about every half second, skipped while the previous one runs (spec §5.4).
const PASS_EVERY: Duration = Duration::from_millis(500);
/// How long a new dictation waits for the previous one's final pass before going ahead anyway.
const FINISH_WAIT: Duration = Duration::from_secs(30);

pub const EVENT_STATE: &str = "ledge://voice-state";
pub const EVENT_LEVEL: &str = "ledge://voice-level";
pub const EVENT_PARTIAL: &str = "ledge://voice-partial";
pub const EVENT_FINAL: &str = "ledge://voice-final";
pub const EVENT_DOWNLOAD: &str = "ledge://voice-download";
/// Settings' meter reopened by a change of microphone: `{ "refusal": null }` when it hears, else the text `meter()` refuses with.
pub const EVENT_METER: &str = "ledge://voice-meter";
/// What a meter refused with when the microphone exists but did not open; the detail follows it.
const MIC_ERROR: &str = "mic-error";
/// Past this size the log starts over, so it never grows without end.
const LOG_MAX: u64 = 64 * 1024;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Accel {
    Gpu,
    Cpu,
}

/// The settings Rust needs, mirrored from the page's dictation prefs whenever they change (spec §5.6).
#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct VoiceConfig {
    pub model: ModelId,
    pub accel: Accel,
    pub lang: Lang,
    #[serde(default)]
    pub device_id: Option<String>,
    #[serde(default)]
    pub vocabulary: Vec<String>,
    /// Session titles then project names, most recent sessions first.
    #[serde(default)]
    pub names: Vec<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum DownloadState {
    Running,
    Paused,
    Verifying,
    Done,
    Error,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct VoiceDownload {
    pub model: ModelId,
    pub done: u64,
    pub total: u64,
    pub bps: u64,
    pub state: DownloadState,
    /// `network`, `checksum` or `disk` when `state` is `error`; `engine` when the downloaded model was verified but did not
    /// load (a switch keeps the current model).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<&'static str>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Models {
    pub turbo: bool,
    pub small: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct VoiceStatus {
    /// False when this build has no engine (any OS but Windows), or when the processor cannot run it.
    pub available: bool,
    pub models: Models,
    pub loaded: Option<ModelId>,
    pub accel: Option<Accel>,
    /// Why the model runs on the CPU although the GPU was asked for, in the engine's own English words. The page maps
    /// the known reasons to its catalogue.
    pub accel_reason: Option<String>,
    pub download: Option<VoiceDownload>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct VoiceProbe {
    pub gpu: Option<String>,
    pub free_bytes: u64,
    pub need_bytes: u64,
    pub metered: bool,
    pub folder: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct DeviceInfo {
    pub id: String,
    pub name: String,
}

/// Built only by the Windows capture (and the tests' fake).
#[cfg_attr(not(windows), allow(dead_code))]
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum MicError {
    Blocked,
    NoDevice,
    Other(String),
}

/// An open input stream; dropping it closes the microphone.
pub trait Mic: Send {
    /// Mono 16 kHz audio since the stream opened.
    fn buffer(&self) -> Arc<Mutex<Vec<f32>>>;
    /// Set when the stream failed after it started.
    fn lost(&self) -> Arc<AtomicBool>;
}

pub type OnLevel = Box<dyn Fn(f32) + Send>;
pub type Loaded = (Arc<dyn Transcriber>, Accel, Option<String>);

/// What the engine feature brings: Whisper and the microphone. Tests put a fake in its place.
pub trait Backend: Send + Sync {
    fn load(&self, path: &Path, want_gpu: bool) -> Result<Loaded, String>;
    fn capture(
        &self,
        device: Option<&str>,
        on_level: OnLevel,
        keep_audio: bool,
    ) -> Result<Box<dyn Mic>, MicError>;
    fn devices(&self) -> Vec<DeviceInfo>;
}

type Emit = Arc<dyn Fn(&'static str, Value) + Send + Sync>;
type Downloader = fn(
    &str,
    &Path,
    &str,
    &str,
    &AtomicU8,
    &mut dyn FnMut(Progress),
) -> Result<DownloadEnd, DownloadError>;

struct Engine {
    model: ModelId,
    want_gpu: bool,
    transcriber: Arc<dyn Transcriber>,
    accel: Accel,
    reason: Option<String>,
}

enum End {
    Stop,
    Cancel,
}

struct Session {
    id: u64,
    tx: Sender<End>,
    /// Owned here, not by the listening thread, so stopping, cancelling or turning off closes the microphone at once.
    mic: Box<dyn Mic>,
}

struct Download {
    id: u64,
    control: Arc<AtomicU8>,
    last: VoiceDownload,
}

#[derive(Default)]
struct Inner {
    config: Option<VoiceConfig>,
    /// Dictation is on: `voice_load` was asked and `voice_unload` was not since.
    enabled: bool,
    engine: Option<Engine>,
    /// Bumped when the engine is let go, so a load that was running by then is thrown away.
    generation: u64,
    session: Option<Session>,
    /// The stopped session whose final pass is still running: its final text belongs to it, and a new session waits
    /// for it so their events never mix.
    finishing: Option<u64>,
    meter: Option<Box<dyn Mic>>,
    /// Settings asked for the meter and did not turn it off since: set even when the microphone failed to open, so a
    /// change of microphone tries again. `meter` is only whether one is open now.
    meter_wanted: bool,
    download: Option<Download>,
    /// Whether a download thread is still running, cancelled ones included: only one writes to the models at a time.
    download_alive: Option<Arc<AtomicBool>>,
    next_id: u64,
}

pub struct Voice {
    backend: Option<Arc<dyn Backend>>,
    emit: Emit,
    dir: PathBuf,
    downloader: Downloader,
    inner: Mutex<Inner>,
    /// Signalled when a final pass ends (`finishing` cleared).
    finished: Condvar,
    /// One model load at a time.
    loading: Mutex<()>,
    /// Where microphone failures are written with Windows' own words, which the page has no room to show.
    log: Option<PathBuf>,
}

/// Tauri's managed state.
pub struct VoiceState(pub Arc<Voice>);

impl VoiceState {
    pub fn new(app: tauri::AppHandle) -> Self {
        use tauri::Emitter;
        let emit: Emit = Arc::new(move |event, payload| {
            let _ = app.emit(event, payload);
        });
        let dir = ledge_voice::models_dir();
        let missing = ledge_voice::missing_cpu_features();
        let backend = runnable(&missing, real_backend());
        let mut voice = Voice::new(backend, emit, dir.clone(), ledge_voice::download);
        // `%LOCALAPPDATA%\Ledge\voice.log`, beside the models folder.
        voice.log = dir.parent().map(|d| d.join("voice.log"));
        if !missing.is_empty() {
            voice.log_line(&format!(
                "dictation is off: this processor lacks {}",
                missing.join(", ")
            ));
        }
        VoiceState(Arc::new(voice))
    }
}

/// The engine, unless the processor lacks instructions it was compiled with: loading it would then end the app, at every
/// start. Dictation answers « unavailable » instead, as in a build without the engine.
fn runnable(missing: &[&str], backend: Option<Arc<dyn Backend>>) -> Option<Arc<dyn Backend>> {
    backend.filter(|_| missing.is_empty())
}

#[cfg(windows)]
fn real_backend() -> Option<Arc<dyn Backend>> {
    Some(Arc::new(whisper::Whisper))
}

#[cfg(not(windows))]
fn real_backend() -> Option<Arc<dyn Backend>> {
    None
}

fn download_error(e: &DownloadError) -> &'static str {
    match e {
        DownloadError::Network(_) => "network",
        DownloadError::Checksum => "checksum",
        DownloadError::Disk(_) => "disk",
    }
}

fn part_size(dir: &Path, id: ModelId) -> u64 {
    std::fs::metadata(dir.join(format!("{}.part", spec(id).file)))
        .map(|m| m.len())
        .unwrap_or(0)
}

impl Voice {
    fn new(
        backend: Option<Arc<dyn Backend>>,
        emit: Emit,
        dir: PathBuf,
        downloader: Downloader,
    ) -> Self {
        Voice {
            backend,
            emit,
            dir,
            downloader,
            inner: Mutex::new(Inner::default()),
            finished: Condvar::new(),
            loading: Mutex::new(()),
            log: None,
        }
    }

    /// Appends one line to the log, best effort: a log that cannot be written never stops dictation.
    fn log_line(&self, line: &str) {
        use std::io::Write;
        let Some(path) = &self.log else { return };
        let fresh = std::fs::metadata(path).is_ok_and(|m| m.len() > LOG_MAX);
        let file = std::fs::OpenOptions::new()
            .create(true)
            .write(true)
            .append(!fresh)
            .truncate(fresh)
            .open(path);
        if let Ok(mut f) = file {
            let at = std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .map(|d| d.as_secs())
                .unwrap_or(0);
            let _ = writeln!(f, "{at} {line}");
        }
    }

    /// Writes why the microphone did not open, with the device asked for and the ones Windows lists.
    fn log_mic(&self, what: &str, device: Option<&str>, e: &MicError, devices: &[DeviceInfo]) {
        let listed: Vec<String> = devices
            .iter()
            .map(|d| format!("{} [{}]", d.name, d.id))
            .collect();
        self.log_line(&format!(
            "{what}: microphone {} did not open: {e:?}; devices: {}",
            device.unwrap_or("default"),
            if listed.is_empty() {
                "none".to_string()
            } else {
                listed.join(", ")
            }
        ));
    }

    /// The meter's refusal for a microphone that did not open. « No microphone » only when there is truly none to open:
    /// Windows lists no input, or the one chosen is not among them. A device that exists and failed is an open error,
    /// with its detail, never « no microphone ».
    fn meter_refusal(e: MicError, device: Option<&str>, devices: &[DeviceInfo]) -> String {
        let missing =
            devices.is_empty() || device.is_some_and(|id| !devices.iter().any(|d| d.id == id));
        match e {
            MicError::Blocked => "mic-blocked".into(),
            MicError::NoDevice if missing => "no-device".into(),
            MicError::NoDevice => format!("{MIC_ERROR}: the microphone is not available"),
            MicError::Other(_) if missing => "no-device".into(),
            MicError::Other(d) => format!("{MIC_ERROR}: {d}"),
        }
    }

    fn phase(&self, phase: &str) {
        (self.emit)(EVENT_STATE, json!({ "phase": phase }));
    }

    /// A state that belongs to dictation `id`: the page drops it when that dictation is no longer the one it waits on.
    fn session_phase(&self, id: u64, phase: &str) {
        (self.emit)(EVENT_STATE, json!({ "phase": phase, "session": id }));
    }

    fn fail(&self, error: &str, detail: Option<String>) {
        let mut payload = json!({ "phase": "error", "error": error });
        if let Some(d) = detail {
            payload["detail"] = d.into();
        }
        (self.emit)(EVENT_STATE, payload);
    }

    fn fail_mic(&self, e: MicError) {
        match e {
            MicError::Blocked => self.fail("mic-blocked", None),
            MicError::NoDevice => self.fail("no-device", None),
            MicError::Other(d) => self.fail("no-device", Some(d)),
        }
    }

    fn no_engine(&self) {
        self.fail(
            "engine",
            Some("dictation is not built into this version".into()),
        );
    }

    pub fn status(&self) -> VoiceStatus {
        let i = self.inner.lock().unwrap();
        VoiceStatus {
            available: self.backend.is_some(),
            models: Models {
                turbo: ledge_voice::present(&self.dir, ModelId::Turbo),
                small: ledge_voice::present(&self.dir, ModelId::Small),
            },
            loaded: i.engine.as_ref().map(|e| e.model),
            accel: i.engine.as_ref().map(|e| e.accel),
            accel_reason: i.engine.as_ref().and_then(|e| e.reason.clone()),
            download: i.download.as_ref().map(|d| d.last.clone()),
        }
    }

    pub fn probe(&self, model: ModelId) -> VoiceProbe {
        VoiceProbe {
            gpu: ledge_voice::gpu_name(),
            free_bytes: ledge_voice::free_space(&self.dir).unwrap_or(0),
            need_bytes: spec(model).size + MARGIN,
            metered: ledge_voice::metered(),
            folder: self.dir.display().to_string(),
        }
    }

    pub fn devices(&self) -> Vec<DeviceInfo> {
        self.backend
            .as_ref()
            .map(|b| b.devices())
            .unwrap_or_default()
    }

    /// Takes the page's settings. While Settings wants the meter, a change of microphone opens the new one, whether the
    /// old one was open or had failed, and says how that went (`EVENT_METER`): the page learns only once this config is in.
    pub fn configure(&self, config: VoiceConfig) {
        let reopen = {
            let mut i = self.inner.lock().unwrap();
            let moved = i.config.as_ref().map(|c| &c.device_id) != Some(&config.device_id);
            i.config = Some(config);
            moved && i.meter_wanted && i.enabled && i.session.is_none()
        };
        if reopen {
            let refusal = self.meter(true).err();
            (self.emit)(EVENT_METER, json!({ "refusal": refusal }));
        }
    }

    /// Turns dictation on and loads the configured model in the background. A model still downloading is loaded when
    /// its download ends.
    pub fn load(self: &Arc<Self>) {
        let (downloading, generation) = {
            let mut i = self.inner.lock().unwrap();
            i.enabled = true;
            let model = i.config.as_ref().map(|c| c.model);
            let downloading = i.download.as_ref().is_some_and(|d| {
                Some(d.last.model) == model
                    && matches!(
                        d.last.state,
                        DownloadState::Running | DownloadState::Paused | DownloadState::Verifying
                    )
            });
            (downloading, i.generation)
        };
        if !downloading {
            let me = self.clone();
            std::thread::spawn(move || {
                me.ensure_loaded(generation);
            });
        }
    }

    /// Turns dictation off: the model is freed and any microphone closed, with no final text.
    pub fn unload(&self) {
        let (session, meter) = {
            let mut i = self.inner.lock().unwrap();
            i.enabled = false;
            i.generation += 1;
            i.engine = None;
            i.finishing = None;
            (i.session.take(), i.meter.take())
        };
        self.finished.notify_all();
        drop(session);
        drop(meter);
        self.phase("idle");
    }

    /// The engine already holding the configured model with the configured acceleration.
    fn ready(i: &Inner) -> Option<Arc<dyn Transcriber>> {
        let c = i.config.as_ref()?;
        i.engine
            .as_ref()
            .filter(|e| e.model == c.model && e.want_gpu == (c.accel == Accel::Gpu))
            .map(|e| e.transcriber.clone())
    }

    /// Whether a request made at `generation` still stands: dictation is on and was not turned off since.
    fn still_on(i: &Inner, generation: u64) -> bool {
        i.enabled && i.generation == generation
    }

    /// The configured model, loaded first when it is not yet (or with another acceleration), for a request made at
    /// `generation`: once dictation was turned off since, nothing is loaded. Errors are emitted.
    fn ensure_loaded(&self, generation: u64) -> Option<Arc<dyn Transcriber>> {
        // A model already in memory answers at once, even while another load (a model switch) runs.
        {
            let i = self.inner.lock().unwrap();
            if !Self::still_on(&i, generation) {
                return None;
            }
            if let Some(t) = Self::ready(&i) {
                return Some(t);
            }
        }
        let _one = self.loading.lock().unwrap();
        let (model, want_gpu) = {
            let i = self.inner.lock().unwrap();
            if !Self::still_on(&i, generation) {
                return None;
            }
            if let Some(t) = Self::ready(&i) {
                return Some(t);
            }
            let Some(c) = &i.config else {
                drop(i);
                self.fail("model-missing", None);
                return None;
            };
            (c.model, c.accel == Accel::Gpu)
        };
        let Some(backend) = &self.backend else {
            self.no_engine();
            return None;
        };
        if !ledge_voice::present(&self.dir, model) {
            self.fail("model-missing", None);
            return None;
        }
        self.phase("loading");
        match backend.load(&self.dir.join(spec(model).file), want_gpu) {
            Ok((transcriber, accel, reason)) => {
                let mut i = self.inner.lock().unwrap();
                if !Self::still_on(&i, generation) {
                    return None;
                }
                i.engine = Some(Engine {
                    model,
                    want_gpu,
                    transcriber: transcriber.clone(),
                    accel,
                    reason,
                });
                let phase = if i.session.is_some() {
                    "listening"
                } else {
                    "idle"
                };
                drop(i);
                self.phase(phase);
                Some(transcriber)
            }
            Err(e) => {
                self.fail("engine", Some(e));
                None
            }
        }
    }

    /// Opens the microphone and starts the listening thread; the model is loaded first if needed, while the audio
    /// already gathers. A stopped session still on its final pass is waited for, so its final text never lands in
    /// this one. Answers the new session's id, which its partial, final and state events carry, or None when refused.
    pub fn start(self: &Arc<Self>) -> Option<u64> {
        let (mut i, _) = self
            .finished
            .wait_timeout_while(self.inner.lock().unwrap(), FINISH_WAIT, |i| {
                i.finishing.is_some()
            })
            .unwrap();
        // A final pass that never reported back is not waited for again.
        i.finishing = None;
        if i.session.is_some() || !i.enabled {
            return None;
        }
        let Some(backend) = self.backend.clone() else {
            drop(i);
            self.no_engine();
            return None;
        };
        let Some(config) = i.config.clone() else {
            drop(i);
            self.fail("model-missing", None);
            return None;
        };
        let ready = Self::ready(&i).is_some();
        if !ready && !ledge_voice::present(&self.dir, config.model) {
            drop(i);
            self.fail("model-missing", None);
            return None;
        }
        // Dictation and Settings' meter never hold the microphone together.
        i.meter = None;
        let emit = self.emit.clone();
        let on_level: OnLevel = Box::new(move |rms| emit(EVENT_LEVEL, json!({ "rms": rms })));
        let mic = match backend.capture(config.device_id.as_deref(), on_level, true) {
            Ok(mic) => mic,
            Err(e) => {
                drop(i);
                self.log_mic(
                    "dictation",
                    config.device_id.as_deref(),
                    &e,
                    &backend.devices(),
                );
                self.fail_mic(e);
                return None;
            }
        };
        let (tx, rx) = mpsc::channel();
        i.next_id += 1;
        let id = i.next_id;
        let generation = i.generation;
        let (buffer, lost) = (mic.buffer(), mic.lost());
        i.session = Some(Session { id, tx, mic });
        drop(i);
        if ready {
            self.session_phase(id, "listening");
        }
        let me = self.clone();
        std::thread::spawn(move || me.listen(id, generation, config, rx, buffer, lost));
        Some(id)
    }

    /// Lets session `id` go, whether it was listening or on its final pass.
    fn end_session(&self, id: u64) {
        let session = {
            let mut i = self.inner.lock().unwrap();
            if i.finishing == Some(id) {
                i.finishing = None;
            }
            if i.session.as_ref().is_some_and(|s| s.id == id) {
                i.session.take()
            } else {
                None
            }
        };
        self.finished.notify_all();
        drop(session);
    }

    /// Closes the microphone, then one last pass gives the final text.
    pub fn stop(&self) {
        let session = {
            let mut i = self.inner.lock().unwrap();
            let session = i.session.take();
            // A second stop, or a stop after a cancel, has no session: the final pass already running keeps its claim.
            if let Some(s) = &session {
                i.finishing = Some(s.id);
            }
            session
        };
        if let Some(Session { tx, mic, .. }) = session {
            drop(mic);
            let _ = tx.send(End::Stop);
        }
    }

    /// Closes the microphone and drops the audio: no final text. A cancel during the final pass gives up that pass's
    /// claim, so its final text is never emitted and a dictation waiting for it starts at once.
    pub fn cancel(&self) {
        let (session, finishing) = {
            let mut i = self.inner.lock().unwrap();
            (i.session.take(), i.finishing.take())
        };
        if finishing.is_some() {
            self.finished.notify_all();
        }
        if let Some(Session { id, tx, mic }) = session {
            drop(mic);
            let _ = tx.send(End::Cancel);
            self.session_phase(id, "idle");
        } else if let Some(id) = finishing {
            self.session_phase(id, "idle");
        }
    }

    /// Emits for session `id` only while it is still the one listening, under the lock, so a cancel, a stop or
    /// turning off never sees a partial from it afterwards.
    fn emit_listening(&self, id: u64, event: &'static str, payload: Value) {
        let i = self.inner.lock().unwrap();
        if i.session.as_ref().is_some_and(|s| s.id == id) {
            (self.emit)(event, payload);
        }
    }

    fn listen(
        &self,
        id: u64,
        generation: u64,
        config: VoiceConfig,
        rx: Receiver<End>,
        buffer: Arc<Mutex<Vec<f32>>>,
        lost: Arc<AtomicBool>,
    ) {
        let Some(transcriber) = self.ensure_loaded(generation) else {
            self.end_session(id);
            return;
        };
        let prompt = build_prompt(&config.vocabulary, &config.names, PROMPT_MAX);
        let mut listener = Listener::new(transcriber, config.lang, prompt);
        let snapshot = || buffer.lock().unwrap().clone();
        loop {
            match rx.recv_timeout(PASS_EVERY) {
                Ok(End::Stop) => {
                    if self.inner.lock().unwrap().finishing == Some(id) {
                        self.session_phase(id, "transcribing");
                    }
                    let result = listener.finish(&snapshot());
                    {
                        let i = self.inner.lock().unwrap();
                        // Turned off meanwhile: the final text is no longer wanted.
                        if i.finishing == Some(id) {
                            match result {
                                Ok(ListenEvent::Final { text }) => {
                                    (self.emit)(
                                        EVENT_FINAL,
                                        json!({ "text": text, "session": id }),
                                    );
                                    self.session_phase(id, "idle");
                                }
                                Ok(ListenEvent::Partial { .. }) => self.session_phase(id, "idle"),
                                Err(e) => (self.emit)(
                                    EVENT_STATE,
                                    json!({ "phase": "error", "error": "engine", "detail": e, "session": id }),
                                ),
                            }
                        }
                    }
                    self.end_session(id);
                    return;
                }
                Ok(End::Cancel) | Err(RecvTimeoutError::Disconnected) => return,
                Err(RecvTimeoutError::Timeout) => {
                    if lost.load(Ordering::Relaxed) {
                        self.emit_listening(
                            id,
                            EVENT_STATE,
                            json!({ "phase": "error", "error": "no-device", "detail": "the microphone stopped", "session": id }),
                        );
                        self.end_session(id);
                        return;
                    }
                    if let Some(ListenEvent::Partial { stable, tail }) = listener.tick(&snapshot())
                    {
                        // A pass that heard nothing would blank the field for half a second.
                        if !(stable.trim().is_empty() && tail.trim().is_empty()) {
                            self.emit_listening(
                                id,
                                EVENT_PARTIAL,
                                json!({ "stable": stable, "tail": tail, "session": id }),
                            );
                        }
                    }
                }
            }
        }
    }

    /// Settings' level meter: the configured microphone opened for its level only, no audio kept. Refused while
    /// dictation is off.
    pub fn meter(&self, on: bool) -> Result<(), String> {
        let mut i = self.inner.lock().unwrap();
        if !on {
            i.meter_wanted = false;
            let meter = i.meter.take();
            drop(i);
            drop(meter);
            return Ok(());
        }
        if !i.enabled {
            return Err("dictation is off".into());
        }
        i.meter_wanted = true;
        if i.session.is_some() {
            return Ok(());
        }
        let backend = self.backend.clone().ok_or("engine unavailable")?;
        let device = i.config.as_ref().and_then(|c| c.device_id.clone());
        // The old stream closes before the new one opens.
        i.meter = None;
        let emit = self.emit.clone();
        let on_level: OnLevel = Box::new(move |rms| emit(EVENT_LEVEL, json!({ "rms": rms })));
        match backend.capture(device.as_deref(), on_level, false) {
            Ok(mic) => {
                i.meter = Some(mic);
                Ok(())
            }
            Err(e) => {
                drop(i);
                let devices = backend.devices();
                self.log_mic("meter", device.as_deref(), &e, &devices);
                Err(Self::meter_refusal(e, device.as_deref(), &devices))
            }
        }
    }

    fn emit_download(&self, d: &VoiceDownload) {
        (self.emit)(EVENT_DOWNLOAD, serde_json::to_value(d).unwrap());
    }

    /// Starts or resumes (HTTP Range) the download of `model`. One download at a time.
    pub fn download_start(self: &Arc<Self>, model: ModelId) -> Result<(), String> {
        let mut i = self.inner.lock().unwrap();
        let alive = i
            .download_alive
            .as_ref()
            .is_some_and(|a| a.load(Ordering::SeqCst));
        if let Some(d) = &mut i.download {
            if alive && d.last.model == model {
                // A pause the thread has not acted on yet is simply taken back.
                d.control.store(Control::Run as u8, Ordering::SeqCst);
                d.last.state = DownloadState::Running;
                let last = d.last.clone();
                drop(i);
                self.emit_download(&last);
                return Ok(());
            }
        }
        if alive {
            return Err("another download is running".into());
        }
        i.next_id += 1;
        let id = i.next_id;
        let control = Arc::new(AtomicU8::new(Control::Run as u8));
        let alive = Arc::new(AtomicBool::new(true));
        let last = VoiceDownload {
            model,
            done: part_size(&self.dir, model),
            total: spec(model).size,
            bps: 0,
            state: DownloadState::Running,
            error: None,
        };
        i.download = Some(Download {
            id,
            control: control.clone(),
            last: last.clone(),
        });
        i.download_alive = Some(alive.clone());
        drop(i);
        self.emit_download(&last);
        let me = self.clone();
        std::thread::spawn(move || {
            let s = spec(model);
            let result = (me.downloader)(s.url, &me.dir, s.file, s.sha256, &control, &mut |p| {
                me.on_progress(id, p)
            });
            alive.store(false, Ordering::SeqCst);
            me.download_ended(id, model, result);
        });
        Ok(())
    }

    fn on_progress(&self, id: u64, p: Progress) {
        let mut i = self.inner.lock().unwrap();
        let Some(d) = i.download.as_mut().filter(|d| d.id == id) else {
            return;
        };
        // The last report comes once every byte is in, just before the checksum runs.
        let state = if p.total > 0 && p.done >= p.total {
            DownloadState::Verifying
        } else {
            DownloadState::Running
        };
        d.last = VoiceDownload {
            done: p.done,
            total: if p.total > 0 { p.total } else { d.last.total },
            bps: p.bps,
            state,
            ..d.last.clone()
        };
        let last = d.last.clone();
        drop(i);
        self.emit_download(&last);
    }

    fn download_ended(
        self: &Arc<Self>,
        id: u64,
        model: ModelId,
        result: Result<DownloadEnd, DownloadError>,
    ) {
        let resumed = {
            let i = self.inner.lock().unwrap();
            let Some(d) = i.download.as_ref().filter(|d| d.id == id) else {
                // Cancelled: the page already let it go.
                return;
            };
            d.control.load(Ordering::SeqCst) == Control::Run as u8
        };
        let (state, error) = match &result {
            Ok(DownloadEnd::Done) => match self.switch_to(model) {
                Ok(()) => (DownloadState::Done, None),
                Err(e) => {
                    eprintln!("ledge-voice: switching to {model:?} failed: {e}");
                    (DownloadState::Error, Some("engine"))
                }
            },
            Ok(DownloadEnd::Paused) if resumed => {
                // Resumed after the thread saw the pause: carry on from the part.
                self.inner.lock().unwrap().download = None;
                let _ = self.download_start(model);
                return;
            }
            Ok(DownloadEnd::Paused) => (DownloadState::Paused, None),
            Ok(DownloadEnd::Cancelled) => {
                self.inner.lock().unwrap().download = None;
                return;
            }
            Err(e) => (DownloadState::Error, Some(download_error(e))),
        };
        let mut i = self.inner.lock().unwrap();
        let Some(d) = i.download.as_mut().filter(|d| d.id == id) else {
            return;
        };
        d.last.state = state;
        d.last.error = error;
        d.last.bps = 0;
        if state == DownloadState::Done {
            d.last.done = d.last.total;
        }
        let last = d.last.clone();
        // A finished download is no longer news for `voice_status`; a paused or failed one is.
        if state == DownloadState::Done {
            i.download = None;
        }
        drop(i);
        self.emit_download(&last);
    }

    /// A verified model while dictation is on: it is loaded, then the model it replaces is deleted (spec §5.1 board
    /// 4b). The load is silent and the engines swap only once the new one is in memory, so dictation keeps working on
    /// the current model meanwhile. A load that fails leaves the current model in use and is answered, so the page can say so.
    fn switch_to(&self, model: ModelId) -> Result<(), String> {
        let _one = self.loading.lock().unwrap();
        let (generation, want_gpu) = {
            let i = self.inner.lock().unwrap();
            let Some(c) = i.config.as_ref().filter(|_| i.enabled) else {
                return Ok(());
            };
            if i.engine.as_ref().is_some_and(|e| e.model == model) {
                return Ok(());
            }
            (i.generation, c.accel == Accel::Gpu)
        };
        let Some(backend) = &self.backend else {
            return Ok(());
        };
        match backend.load(&self.dir.join(spec(model).file), want_gpu) {
            Ok((transcriber, accel, reason)) => {
                let mut i = self.inner.lock().unwrap();
                if !Self::still_on(&i, generation) {
                    return Ok(());
                }
                let previous = i
                    .engine
                    .as_ref()
                    .map(|e| e.model)
                    .or(i.config.as_ref().map(|c| c.model));
                i.engine = Some(Engine {
                    model,
                    want_gpu,
                    transcriber,
                    accel,
                    reason,
                });
                if let Some(c) = i.config.as_mut() {
                    c.model = model;
                }
                // Still under the lock: the engine holds the new model, so no one uses the old file any more.
                if let Some(old) = previous.filter(|&old| old != model) {
                    let _ = ledge_voice::delete(&self.dir, old);
                }
                Ok(())
            }
            Err(e) => Err(e),
        }
    }

    pub fn download_pause(&self) {
        if let Some(d) = &self.inner.lock().unwrap().download {
            d.control.store(Control::Pause as u8, Ordering::SeqCst);
        }
    }

    /// Stops the download and deletes its partial file.
    pub fn download_cancel(&self) {
        let mut i = self.inner.lock().unwrap();
        let Some(d) = i.download.take() else {
            return;
        };
        d.control.store(Control::Cancel as u8, Ordering::SeqCst);
        let alive = i
            .download_alive
            .as_ref()
            .is_some_and(|a| a.load(Ordering::SeqCst));
        drop(i);
        // A running thread deletes its part itself; a paused or failed one has no thread left to do it.
        if !alive {
            let part = self.dir.join(format!("{}.part", spec(d.last.model).file));
            let _ = std::fs::remove_file(part);
        }
    }

    /// Deletes a model and any partial download of it; the engine lets it go first when it is the one loaded.
    pub fn model_delete(&self, model: ModelId) -> Result<(), String> {
        let downloading = self
            .inner
            .lock()
            .unwrap()
            .download
            .as_ref()
            .is_some_and(|d| d.last.model == model);
        if downloading {
            self.download_cancel();
        }
        let session = {
            let mut i = self.inner.lock().unwrap();
            if i.engine.as_ref().is_some_and(|e| e.model == model) {
                i.engine = None;
                i.generation += 1;
                i.session.take()
            } else {
                None
            }
        };
        if session.is_some() {
            drop(session);
            self.phase("idle");
        }
        ledge_voice::delete(&self.dir, model).map_err(|e| e.to_string())
    }
}

#[cfg(windows)]
mod whisper {
    use super::*;

    pub struct Whisper;

    impl Mic for ledge_voice::Capture {
        fn buffer(&self) -> Arc<Mutex<Vec<f32>>> {
            ledge_voice::Capture::buffer(self)
        }
        fn lost(&self) -> Arc<AtomicBool> {
            ledge_voice::Capture::lost(self)
        }
    }

    impl Backend for Whisper {
        fn load(&self, path: &Path, want_gpu: bool) -> Result<Loaded, String> {
            let (engine, accel, reason) = ledge_voice::Engine::load(path, want_gpu)?;
            let accel = match accel {
                ledge_voice::Accel::Gpu => Accel::Gpu,
                ledge_voice::Accel::Cpu => Accel::Cpu,
            };
            Ok((Arc::new(engine), accel, reason))
        }

        fn capture(
            &self,
            device: Option<&str>,
            on_level: OnLevel,
            keep_audio: bool,
        ) -> Result<Box<dyn Mic>, MicError> {
            let open = if keep_audio {
                ledge_voice::Capture::start
            } else {
                ledge_voice::Capture::meter
            };
            match open(device, on_level) {
                Ok(c) => Ok(Box::new(c)),
                Err(ledge_voice::CaptureError::Blocked) => Err(MicError::Blocked),
                Err(ledge_voice::CaptureError::NoDevice) => Err(MicError::NoDevice),
                Err(ledge_voice::CaptureError::Other(e)) => Err(MicError::Other(e)),
            }
        }

        fn devices(&self) -> Vec<DeviceInfo> {
            ledge_voice::devices()
                .into_iter()
                .map(|d| DeviceInfo {
                    id: d.id,
                    name: d.name,
                })
                .collect()
        }
    }
}

// Commands. Those that open a device, probe the system or wait on a thread run off the main thread: WebView2's
// thread must not block, and audio wants a thread of its own COM apartment.

type St<'a> = tauri::State<'a, VoiceState>;

async fn blocking<T: Send + 'static>(
    voice: &Arc<Voice>,
    f: impl FnOnce(Arc<Voice>) -> T + Send + 'static,
) -> Result<T, String> {
    let voice = voice.clone();
    tauri::async_runtime::spawn_blocking(move || f(voice))
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn voice_status(state: St) -> VoiceStatus {
    state.0.status()
}

#[tauri::command]
pub async fn voice_probe(state: St<'_>, model: ModelId) -> Result<VoiceProbe, String> {
    blocking(&state.0, move |v| v.probe(model)).await
}

#[tauri::command]
pub async fn voice_configure(state: St<'_>, config: VoiceConfig) -> Result<(), String> {
    blocking(&state.0, move |v| v.configure(config)).await
}

#[tauri::command]
pub fn voice_load(state: St) {
    state.0.load();
}

#[tauri::command]
pub async fn voice_unload(state: St<'_>) -> Result<(), String> {
    blocking(&state.0, |v| v.unload()).await
}

#[tauri::command]
pub async fn voice_start(state: St<'_>) -> Result<Option<u64>, String> {
    blocking(&state.0, |v| v.start()).await
}

#[tauri::command]
pub async fn voice_stop(state: St<'_>) -> Result<(), String> {
    blocking(&state.0, |v| v.stop()).await
}

#[tauri::command]
pub async fn voice_cancel(state: St<'_>) -> Result<(), String> {
    blocking(&state.0, |v| v.cancel()).await
}

#[tauri::command]
pub async fn voice_devices(state: St<'_>) -> Result<Vec<DeviceInfo>, String> {
    blocking(&state.0, |v| v.devices()).await
}

#[tauri::command]
pub async fn voice_meter(state: St<'_>, on: bool) -> Result<(), String> {
    blocking(&state.0, move |v| v.meter(on)).await?
}

#[tauri::command]
pub fn voice_download_start(state: St, model: ModelId) -> Result<(), String> {
    state.0.download_start(model)
}

#[tauri::command]
pub fn voice_download_pause(state: St) {
    state.0.download_pause();
}

#[tauri::command]
pub fn voice_download_cancel(state: St) {
    state.0.download_cancel();
}

#[tauri::command]
pub async fn voice_model_delete(state: St<'_>, model: ModelId) -> Result<(), String> {
    blocking(&state.0, move |v| v.model_delete(model)).await?
}

/// Windows' microphone privacy page, where desktop apps get the microphone back.
#[tauri::command]
pub fn open_mic_privacy() -> Result<(), String> {
    #[cfg(windows)]
    {
        // The same shell handler as `browser::open_url`, which opens any registered protocol.
        std::process::Command::new("rundll32")
            .args([
                "url.dll,FileProtocolHandler",
                "ms-settings:privacy-microphone",
            ])
            .spawn()
            .map(|_| ())
            .map_err(|e| format!("open settings: {e}"))
    }
    #[cfg(not(windows))]
    {
        Err("only on Windows".into())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs::File;
    use std::time::Instant;

    type Events = Arc<Mutex<Vec<(&'static str, Value)>>>;

    struct FakeMic {
        buffer: Arc<Mutex<Vec<f32>>>,
        lost: Arc<AtomicBool>,
        closed: Arc<AtomicBool>,
    }

    impl Mic for FakeMic {
        fn buffer(&self) -> Arc<Mutex<Vec<f32>>> {
            self.buffer.clone()
        }
        fn lost(&self) -> Arc<AtomicBool> {
            self.lost.clone()
        }
    }

    impl Drop for FakeMic {
        fn drop(&mut self) {
            self.closed.store(true, Ordering::SeqCst);
        }
    }

    /// Always hears the same words, taking `1` per pass.
    struct Words(&'static str, Duration);

    impl Transcriber for Words {
        fn transcribe(&self, _: &[f32], _: Lang, _: &str) -> Result<String, String> {
            std::thread::sleep(self.1);
            Ok(self.0.to_string())
        }
    }

    /// Hands out microphones already holding a second of speech, and remembers them for the test to inspect.
    #[derive(Default)]
    struct Fake {
        mics: Mutex<Vec<(Arc<AtomicBool>, Arc<AtomicBool>)>>,
        loads: Mutex<Vec<PathBuf>>,
        /// How long a model load and a pass take.
        load_delay: Mutex<Duration>,
        pass_delay: Mutex<Duration>,
        /// Model files whose load fails, as a corrupt file of the right size would.
        broken: Mutex<Vec<PathBuf>>,
        /// Devices that refuse to open, by id (`None`: the default input), and why.
        refuse: Mutex<Vec<(Option<String>, MicError)>>,
        /// What Windows lists as inputs.
        inputs: Mutex<Vec<DeviceInfo>>,
        /// The device each open asked for.
        asked: Mutex<Vec<Option<String>>>,
    }

    impl Backend for Fake {
        fn load(&self, path: &Path, want_gpu: bool) -> Result<Loaded, String> {
            std::thread::sleep(*self.load_delay.lock().unwrap());
            if self.broken.lock().unwrap().iter().any(|b| b == path) {
                return Err("invalid model file".into());
            }
            self.loads.lock().unwrap().push(path.to_path_buf());
            let accel = if want_gpu { Accel::Gpu } else { Accel::Cpu };
            let pass = *self.pass_delay.lock().unwrap();
            Ok((Arc::new(Words("bonjour", pass)), accel, None))
        }
        fn capture(
            &self,
            device: Option<&str>,
            _: OnLevel,
            keep_audio: bool,
        ) -> Result<Box<dyn Mic>, MicError> {
            let device = device.map(str::to_string);
            self.asked.lock().unwrap().push(device.clone());
            if let Some((_, e)) = self
                .refuse
                .lock()
                .unwrap()
                .iter()
                .find(|(d, _)| *d == device)
            {
                return Err(e.clone());
            }
            let mic = FakeMic {
                buffer: Arc::new(Mutex::new(if keep_audio {
                    vec![0.1; ledge_voice::SAMPLE_RATE]
                } else {
                    vec![]
                })),
                lost: Arc::new(AtomicBool::new(false)),
                closed: Arc::new(AtomicBool::new(false)),
            };
            self.mics
                .lock()
                .unwrap()
                .push((mic.closed.clone(), mic.lost.clone()));
            Ok(Box::new(mic))
        }
        fn devices(&self) -> Vec<DeviceInfo> {
            self.inputs.lock().unwrap().clone()
        }
    }

    fn no_download(
        _: &str,
        _: &Path,
        _: &str,
        _: &str,
        _: &AtomicU8,
        _: &mut dyn FnMut(Progress),
    ) -> Result<DownloadEnd, DownloadError> {
        Err(DownloadError::Network("offline".into()))
    }

    /// Writes a sparse file of the catalogue size, which is all `present` checks.
    fn put_model(dir: &Path, id: ModelId) {
        File::create(dir.join(spec(id).file))
            .unwrap()
            .set_len(spec(id).size)
            .unwrap();
    }

    fn fake_download(
        _: &str,
        dir: &Path,
        file: &str,
        _: &str,
        _: &AtomicU8,
        on_progress: &mut dyn FnMut(Progress),
    ) -> Result<DownloadEnd, DownloadError> {
        let id = [ModelId::Turbo, ModelId::Small]
            .into_iter()
            .find(|&id| spec(id).file == file)
            .unwrap();
        let total = spec(id).size;
        on_progress(Progress {
            done: total,
            total,
            bps: 1,
        });
        put_model(dir, id);
        Ok(DownloadEnd::Done)
    }

    struct Rig {
        voice: Arc<Voice>,
        fake: Arc<Fake>,
        events: Events,
        dir: PathBuf,
    }

    impl Drop for Rig {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.dir);
        }
    }

    fn rig(name: &str, backend: bool, downloader: Downloader) -> Rig {
        let dir = std::env::temp_dir().join(format!("ledge-voice-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let events: Events = Arc::default();
        let sink = events.clone();
        let emit: Emit = Arc::new(move |e, v| sink.lock().unwrap().push((e, v)));
        let fake = Arc::new(Fake::default());
        let voice = Arc::new(Voice::new(
            backend.then(|| fake.clone() as Arc<dyn Backend>),
            emit,
            dir.clone(),
            downloader,
        ));
        Rig {
            voice,
            fake,
            events,
            dir,
        }
    }

    fn config(model: ModelId) -> VoiceConfig {
        VoiceConfig {
            model,
            accel: Accel::Gpu,
            lang: Lang::Fr,
            device_id: None,
            vocabulary: vec![],
            names: vec![],
        }
    }

    fn covers(v: &Value, payload: &Value) -> bool {
        match (v.as_object(), payload.as_object()) {
            (Some(v), Some(p)) => p.iter().all(|(k, x)| v.get(k) == Some(x)),
            _ => v == payload,
        }
    }

    impl Rig {
        fn on(&self, model: ModelId) {
            put_model(&self.dir, model);
            self.voice.configure(config(model));
            self.voice.inner.lock().unwrap().enabled = true;
            let generation = self.voice.inner.lock().unwrap().generation;
            assert!(self.voice.ensure_loaded(generation).is_some());
        }

        /// Whether `event` was emitted with at least the fields of `payload` (session ids vary from test to test).
        fn has(&self, event: &str, payload: &Value) -> bool {
            self.events
                .lock()
                .unwrap()
                .iter()
                .any(|(e, v)| *e == event && covers(v, payload))
        }

        fn wait_for(&self, event: &str, payload: Value) {
            let start = Instant::now();
            while !self.has(event, &payload) {
                assert!(
                    start.elapsed() < Duration::from_secs(5),
                    "no {event} {payload}; got {:?}",
                    self.events.lock().unwrap()
                );
                std::thread::sleep(Duration::from_millis(10));
            }
        }
    }

    #[test]
    fn status_without_engine_is_unavailable() {
        let r = rig("status", false, no_download);
        let status = r.voice.status();
        assert!(!status.available);
        assert_eq!(
            status.models,
            Models {
                turbo: false,
                small: false
            }
        );
        assert_eq!(status.loaded, None);
        assert_eq!(
            serde_json::to_value(&status).unwrap(),
            json!({
                "available": false,
                "models": { "turbo": false, "small": false },
                "loaded": null,
                "accel": null,
                "accelReason": null,
                "download": null
            })
        );
    }

    #[test]
    fn a_processor_that_cannot_run_the_engine_gets_none() {
        let fake = || Some(Arc::new(Fake::default()) as Arc<dyn Backend>);
        assert!(runnable(&["AVX2"], fake()).is_none());
        assert!(runnable(&[], fake()).is_some());
    }

    #[test]
    fn starting_without_engine_says_so() {
        let r = rig("noengine", false, no_download);
        r.voice.configure(config(ModelId::Small));
        r.voice.inner.lock().unwrap().enabled = true;
        r.voice.start();
        assert!(r.has(
            EVENT_STATE,
            &json!({ "phase": "error", "error": "engine", "detail": "dictation is not built into this version" })
        ));
    }

    #[test]
    fn config_takes_the_page_shape() {
        let c: VoiceConfig = serde_json::from_value(json!({
            "model": "turbo", "accel": "cpu", "lang": "auto", "deviceId": "wasapi:{x}",
            "vocabulary": ["OpenRig"], "names": ["Iris"]
        }))
        .unwrap();
        assert_eq!(c.accel, Accel::Cpu);
        assert_eq!(c.device_id.as_deref(), Some("wasapi:{x}"));
        assert_eq!(c.names, vec!["Iris"]);
    }

    #[test]
    fn turning_off_while_listening_stops_capture_and_unloads() {
        let r = rig("off", true, no_download);
        r.on(ModelId::Small);
        r.voice.start();
        r.wait_for(EVENT_STATE, json!({ "phase": "listening" }));
        let (closed, _) = r.fake.mics.lock().unwrap()[0].clone();
        assert!(!closed.load(Ordering::SeqCst));
        r.voice.unload();
        assert!(closed.load(Ordering::SeqCst));
        assert_eq!(r.voice.status().loaded, None);
        std::thread::sleep(PASS_EVERY * 2);
        assert!(!r
            .events
            .lock()
            .unwrap()
            .iter()
            .any(|(e, _)| *e == EVENT_FINAL));
        assert_eq!(r.voice.meter(true), Err("dictation is off".into()));
    }

    fn input(id: &str, name: &str) -> DeviceInfo {
        DeviceInfo {
            id: id.into(),
            name: name.into(),
        }
    }

    fn with_device(model: ModelId, device: Option<&str>) -> VoiceConfig {
        VoiceConfig {
            device_id: device.map(str::to_string),
            ..config(model)
        }
    }

    const JABRA: &str = "wasapi:{0.0.1.00000000}.{jabra}";

    #[test]
    fn choosing_another_microphone_after_a_failed_meter_opens_it_and_says_so() {
        let r = rig("meter-retry", true, no_download);
        r.on(ModelId::Small);
        *r.fake.inputs.lock().unwrap() = vec![input(JABRA, "Headset Microphone (2- Jabra EVO)")];
        r.fake
            .refuse
            .lock()
            .unwrap()
            .push((None, MicError::NoDevice));
        // The default input is gone while the headset is listed: that is not « no microphone ».
        assert_eq!(
            r.voice.meter(true),
            Err("mic-error: the microphone is not available".into())
        );
        assert!(r.voice.inner.lock().unwrap().meter.is_none());
        r.voice.configure(with_device(ModelId::Small, Some(JABRA)));
        assert_eq!(
            r.fake
                .asked
                .lock()
                .unwrap()
                .last()
                .cloned()
                .flatten()
                .as_deref(),
            Some(JABRA)
        );
        assert!(r.voice.inner.lock().unwrap().meter.is_some());
        assert!(r.has(EVENT_METER, &json!({ "refusal": null })));
    }

    #[test]
    fn a_change_of_microphone_that_fails_reaches_the_page_too() {
        let r = rig("meter-moved", true, no_download);
        r.on(ModelId::Small);
        *r.fake.inputs.lock().unwrap() = vec![input(JABRA, "Jabra")];
        assert_eq!(r.voice.meter(true), Ok(()));
        r.fake.refuse.lock().unwrap().push((
            Some(JABRA.into()),
            MicError::Other("AUDCLNT_E_DEVICE_IN_USE".into()),
        ));
        r.voice.configure(with_device(ModelId::Small, Some(JABRA)));
        assert!(r.has(
            EVENT_METER,
            &json!({ "refusal": "mic-error: AUDCLNT_E_DEVICE_IN_USE" })
        ));
    }

    #[test]
    fn a_meter_turned_off_is_not_reopened_by_a_change_of_microphone() {
        let r = rig("meter-off", true, no_download);
        r.on(ModelId::Small);
        assert_eq!(r.voice.meter(true), Ok(()));
        assert_eq!(r.voice.meter(false), Ok(()));
        let opened = r.fake.asked.lock().unwrap().len();
        r.voice.configure(with_device(ModelId::Small, Some(JABRA)));
        assert_eq!(r.fake.asked.lock().unwrap().len(), opened);
        assert!(!r.has(EVENT_METER, &json!({})));
        // The same microphone again opens nothing either.
        assert_eq!(r.voice.meter(true), Ok(()));
        let opened = r.fake.asked.lock().unwrap().len();
        r.voice.configure(with_device(ModelId::Small, Some(JABRA)));
        assert_eq!(r.fake.asked.lock().unwrap().len(), opened);
    }

    #[test]
    fn no_microphone_is_said_only_when_there_is_none() {
        let none: Vec<DeviceInfo> = vec![];
        let listed = vec![input(JABRA, "Jabra")];
        let refusal = Voice::meter_refusal;
        assert_eq!(refusal(MicError::NoDevice, None, &none), "no-device");
        assert_eq!(
            refusal(MicError::Other("x".into()), None, &none),
            "no-device"
        );
        assert_eq!(
            refusal(MicError::NoDevice, Some("wasapi:{gone}"), &listed),
            "no-device"
        );
        assert_eq!(
            refusal(MicError::Other("format".into()), Some(JABRA), &listed),
            "mic-error: format"
        );
        assert_eq!(
            refusal(MicError::Other("format".into()), None, &listed),
            "mic-error: format"
        );
        assert_eq!(
            refusal(MicError::Blocked, Some(JABRA), &listed),
            "mic-blocked"
        );
    }

    #[test]
    fn a_microphone_that_does_not_open_is_written_to_the_log() {
        let mut r = rig("mic-log", true, no_download);
        let log = r.dir.join("voice.log");
        Arc::get_mut(&mut r.voice).unwrap().log = Some(log.clone());
        r.on(ModelId::Small);
        *r.fake.inputs.lock().unwrap() = vec![input(JABRA, "Jabra")];
        r.voice.configure(with_device(ModelId::Small, Some(JABRA)));
        r.fake.refuse.lock().unwrap().push((
            Some(JABRA.into()),
            MicError::Other("unsupported sample format i24".into()),
        ));
        r.voice.start();
        r.wait_for(
            EVENT_STATE,
            json!({ "phase": "error", "error": "no-device", "detail": "unsupported sample format i24" }),
        );
        let text = std::fs::read_to_string(&log).unwrap();
        assert!(text.contains("dictation: microphone wasapi:{0.0.1.00000000}.{jabra} did not open"));
        assert!(text.contains("unsupported sample format i24"));
        assert!(text.contains("Jabra ["));
    }

    #[test]
    fn stopping_closes_the_mic_and_gives_the_final_text() {
        let r = rig("stop", true, no_download);
        r.on(ModelId::Small);
        r.voice.start();
        r.wait_for(EVENT_PARTIAL, json!({ "stable": "", "tail": "bonjour" }));
        r.voice.stop();
        assert!(r.fake.mics.lock().unwrap()[0].0.load(Ordering::SeqCst));
        r.wait_for(EVENT_FINAL, json!({ "text": "bonjour" }));
        r.wait_for(EVENT_STATE, json!({ "phase": "idle" }));
    }

    #[test]
    fn a_lost_microphone_is_an_error_not_silence() {
        let r = rig("lost", true, no_download);
        r.on(ModelId::Small);
        r.voice.start();
        r.fake.mics.lock().unwrap()[0]
            .1
            .store(true, Ordering::SeqCst);
        r.wait_for(
            EVENT_STATE,
            json!({ "phase": "error", "error": "no-device", "detail": "the microphone stopped" }),
        );
        assert!(r.fake.mics.lock().unwrap()[0].0.load(Ordering::SeqCst));
        assert!(r.voice.inner.lock().unwrap().session.is_none());
    }

    #[test]
    fn a_missing_model_is_reported_before_the_mic_opens() {
        let r = rig("missing", true, no_download);
        r.voice.configure(config(ModelId::Turbo));
        r.voice.inner.lock().unwrap().enabled = true;
        r.voice.start();
        assert!(r.has(
            EVENT_STATE,
            &json!({ "phase": "error", "error": "model-missing" })
        ));
        assert!(r.fake.mics.lock().unwrap().is_empty());
    }

    #[test]
    fn a_switch_whose_model_does_not_load_is_reported_and_keeps_the_current_one() {
        let r = rig("swapfail", true, fake_download);
        r.on(ModelId::Small);
        r.fake
            .broken
            .lock()
            .unwrap()
            .push(r.dir.join(spec(ModelId::Turbo).file));
        r.voice.download_start(ModelId::Turbo).unwrap();
        r.wait_for(
            EVENT_DOWNLOAD,
            json!({ "model": "turbo", "state": "error", "error": "engine" }),
        );
        assert!(!r.has(EVENT_DOWNLOAD, &json!({ "state": "done" })));
        let status = r.voice.status();
        assert_eq!(status.loaded, Some(ModelId::Small));
        assert!(status.models.small);
        assert_eq!(
            status.download.map(|d| (d.state, d.error)),
            Some((DownloadState::Error, Some("engine")))
        );
    }

    #[test]
    fn download_done_of_the_other_model_swaps_and_deletes_the_old_one() {
        let r = rig("swap", true, fake_download);
        r.on(ModelId::Small);
        r.voice.download_start(ModelId::Turbo).unwrap();
        r.wait_for(
            EVENT_DOWNLOAD,
            serde_json::to_value(VoiceDownload {
                model: ModelId::Turbo,
                done: spec(ModelId::Turbo).size,
                total: spec(ModelId::Turbo).size,
                bps: 0,
                state: DownloadState::Done,
                error: None,
            })
            .unwrap(),
        );
        let status = r.voice.status();
        assert_eq!(status.loaded, Some(ModelId::Turbo));
        assert_eq!(
            status.models,
            Models {
                turbo: true,
                small: false
            }
        );
        assert_eq!(status.download, None);
        assert_eq!(
            r.fake.loads.lock().unwrap().last().unwrap(),
            &r.dir.join(spec(ModelId::Turbo).file)
        );
    }

    #[test]
    fn a_failed_download_stays_in_the_status_with_its_reason() {
        let r = rig("fail", true, no_download);
        r.voice.download_start(ModelId::Small).unwrap();
        let start = Instant::now();
        while r.voice.status().download.map(|d| d.state) != Some(DownloadState::Error) {
            assert!(start.elapsed() < Duration::from_secs(5));
            std::thread::sleep(Duration::from_millis(10));
        }
        assert_eq!(r.voice.status().download.unwrap().error, Some("network"));
        r.voice.download_cancel();
        assert_eq!(r.voice.status().download, None);
    }

    impl Rig {
        fn slow_loads(&self, ms: u64) {
            *self.fake.load_delay.lock().unwrap() = Duration::from_millis(ms);
        }

        fn slow_passes(&self, ms: u64) {
            *self.fake.pass_delay.lock().unwrap() = Duration::from_millis(ms);
        }

        fn index_of(&self, event: &str, payload: &Value) -> Vec<usize> {
            self.events
                .lock()
                .unwrap()
                .iter()
                .enumerate()
                .filter(|(_, (e, v))| *e == event && covers(v, payload))
                .map(|(n, _)| n)
                .collect()
        }
    }

    #[test]
    fn a_load_asked_just_before_turning_off_installs_nothing() {
        let r = rig("loadoff", true, no_download);
        r.slow_loads(200);
        put_model(&r.dir, ModelId::Small);
        r.voice.configure(config(ModelId::Small));
        r.voice.load();
        r.voice.unload();
        std::thread::sleep(Duration::from_millis(500));
        assert_eq!(r.voice.status().loaded, None);
    }

    #[test]
    fn turning_off_while_a_dictation_waits_for_its_model_leaves_nothing_loaded() {
        let r = rig("queued", true, no_download);
        r.slow_loads(300);
        put_model(&r.dir, ModelId::Small);
        r.voice.configure(config(ModelId::Small));
        r.voice.load();
        // The dictation's thread queues behind the load above.
        r.voice.start();
        std::thread::sleep(Duration::from_millis(50));
        r.voice.unload();
        std::thread::sleep(Duration::from_millis(900));
        assert_eq!(r.voice.status().loaded, None);
        assert!(r.fake.loads.lock().unwrap().len() <= 1);
    }

    #[test]
    fn a_configure_during_a_switch_never_deletes_the_model_in_use() {
        let r = rig("switchcfg", true, no_download);
        r.on(ModelId::Small);
        put_model(&r.dir, ModelId::Turbo);
        // Another load holds the way, so the switch waits while the page re-sends its settings, still naming the old
        // model.
        let busy = r.voice.loading.lock().unwrap();
        let voice = r.voice.clone();
        let switch = std::thread::spawn(move || voice.switch_to(ModelId::Turbo));
        std::thread::sleep(Duration::from_millis(50));
        r.voice.configure(config(ModelId::Small));
        drop(busy);
        switch.join().unwrap().unwrap();
        let loaded = r.voice.status().loaded.unwrap();
        assert_eq!(loaded, ModelId::Turbo);
        assert!(ledge_voice::present(&r.dir, loaded));
        assert!(!ledge_voice::present(&r.dir, ModelId::Small));
    }

    #[test]
    fn dictation_keeps_the_current_model_during_a_switch() {
        let r = rig("switchlive", true, no_download);
        r.on(ModelId::Small);
        put_model(&r.dir, ModelId::Turbo);
        r.slow_loads(400);
        r.events.lock().unwrap().clear();
        let voice = r.voice.clone();
        let switch = std::thread::spawn(move || voice.switch_to(ModelId::Turbo));
        std::thread::sleep(Duration::from_millis(50));
        let asked = Instant::now();
        r.voice.start();
        r.wait_for(EVENT_STATE, json!({ "phase": "listening" }));
        assert!(asked.elapsed() < Duration::from_millis(200));
        assert_eq!(r.voice.status().loaded, Some(ModelId::Small));
        switch.join().unwrap().unwrap();
        assert!(!r.has(EVENT_STATE, &json!({ "phase": "loading" })));
        assert_eq!(r.voice.status().loaded, Some(ModelId::Turbo));
        r.wait_for(EVENT_PARTIAL, json!({ "stable": "", "tail": "bonjour" }));
    }

    #[test]
    fn a_stopped_dictation_s_final_never_lands_in_the_next_one() {
        let r = rig("restart", true, no_download);
        r.slow_passes(300);
        r.on(ModelId::Small);
        r.voice.start();
        r.voice.stop();
        r.voice.start();
        let finals = r.index_of(EVENT_FINAL, &json!({ "text": "bonjour" }));
        let listening = r.index_of(EVENT_STATE, &json!({ "phase": "listening" }));
        assert_eq!(finals.len(), 1, "{:?}", r.events.lock().unwrap());
        assert_eq!(listening.len(), 2);
        assert!(finals[0] < listening[1]);
        assert!(r.voice.inner.lock().unwrap().session.is_some());
    }

    #[test]
    fn a_pass_running_at_cancel_emits_nothing_after_idle() {
        let r = rig("cancelpass", true, no_download);
        r.slow_passes(300);
        r.on(ModelId::Small);
        r.voice.start();
        // The first pass starts at 500 ms and is still running at 600 ms.
        std::thread::sleep(Duration::from_millis(600));
        r.voice.cancel();
        std::thread::sleep(Duration::from_millis(500));
        let idle = r.index_of(EVENT_STATE, &json!({ "phase": "idle" }));
        let events = r.events.lock().unwrap();
        assert!(!events[*idle.last().unwrap()..]
            .iter()
            .any(|(e, _)| *e == EVENT_PARTIAL));
    }

    #[test]
    fn a_second_stop_during_the_final_pass_keeps_its_text() {
        let r = rig("stop2", true, no_download);
        r.slow_passes(300);
        r.on(ModelId::Small);
        r.voice.start();
        r.voice.stop();
        r.voice.stop();
        r.wait_for(EVENT_FINAL, json!({ "text": "bonjour" }));
        r.wait_for(EVENT_STATE, json!({ "phase": "idle" }));
        let finals = r.index_of(EVENT_FINAL, &json!({ "text": "bonjour" }));
        let idle = r.index_of(EVENT_STATE, &json!({ "phase": "idle" }));
        assert_eq!(finals.len(), 1);
        assert!(finals[0] < *idle.last().unwrap());
    }

    #[test]
    fn a_stop_after_a_cancel_does_nothing() {
        let r = rig("cancelstop", true, no_download);
        r.on(ModelId::Small);
        r.voice.start();
        r.voice.cancel();
        r.voice.stop();
        std::thread::sleep(PASS_EVERY * 2);
        assert!(!r
            .events
            .lock()
            .unwrap()
            .iter()
            .any(|(e, v)| *e == EVENT_FINAL
                || *e == EVENT_PARTIAL
                || v["phase"] == "transcribing"));
        // The next dictation starts at once and works.
        r.voice.start();
        r.wait_for(EVENT_PARTIAL, json!({ "stable": "", "tail": "bonjour" }));
    }

    #[test]
    fn a_cancel_during_the_final_pass_emits_no_final_and_frees_the_next_dictation() {
        let r = rig("cancelfinal", true, no_download);
        r.slow_passes(300);
        r.on(ModelId::Small);
        let first = r.voice.start().unwrap();
        r.voice.stop();
        r.wait_for(
            EVENT_STATE,
            json!({ "phase": "transcribing", "session": first }),
        );
        r.voice.cancel();
        let asked = Instant::now();
        let second = r.voice.start().unwrap();
        assert!(asked.elapsed() < Duration::from_millis(200));
        assert_ne!(first, second);
        std::thread::sleep(Duration::from_millis(600));
        let events = r.events.lock().unwrap();
        assert!(!events.iter().any(|(e, _)| *e == EVENT_FINAL), "{events:?}");
        assert!(events
            .iter()
            .any(|(e, v)| *e == EVENT_STATE && *v == json!({ "phase": "idle", "session": first })));
        // Everything the new dictation hears is marked as its own.
        assert!(events
            .iter()
            .filter(|(e, _)| *e == EVENT_PARTIAL)
            .all(|(_, v)| v["session"] == second));
        drop(events);
        assert!(r.voice.inner.lock().unwrap().session.is_some());
    }
}
