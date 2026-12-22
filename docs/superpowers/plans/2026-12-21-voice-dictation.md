# Voice dictation (local Whisper) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Dictate into Ledge Desktop's reply field (and later the launch field) with whisper.cpp running on the PC's GPU, managed from a new Settings › Dictée section, replacing Windows voice typing (Win+H).

**Architecture:** A new Rust crate `crates/ledge-voice` holds the engine: pure logic (text, audio, prompt, download, listening loop) testable on Linux, and a Windows-only `engine` feature (whisper-rs + Vulkan, cpal capture, GPU/metered probes). `apps/desktop/src-tauri/src/voice.rs` exposes it as Tauri commands and events. On the web side, `apps/desktop/src/voice/` holds prefs, a status store, the insertion logic and the `useDictation` hook that `MicButton` and the fields use; `settings/Dictation.tsx` is the new Settings section.

**Tech Stack:** Rust 1.100.1 (workspace), whisper-rs (feature `vulkan`), cpal, ureq, sha2, fs4, windows 0.58; Tauri 2.10; React + TypeScript strict; vitest + jsdom; Playwright.

**Spec:** `docs/superpowers/specs/2026-12-21-voice-dictation-design.md`. Mockup: `docs/mockups/voice-dictation/` (boards 1–5 and 4b), also https://claude.ai/artifact/3jzey3qAqdeE2mrdtGa6DS.

## Global Constraints

- Transcription runs on the PC only; no audio written to disk or sent anywhere (spec §2).
- Off by default; nothing loaded, no audio device opened, no GPU memory used while off (spec §2 anti-goals).
- The model is never in the installer; downloaded to `%LOCALAPPDATA%\Ledge\models\`, `<file>.part` while downloading (spec §5.5).
- Models: `turbo` = `ggml-large-v3-turbo.bin` (~1.6 GB, « Précis », recommended), `small` = `ggml-small.bin` (~490 MB, « Léger ») from `https://huggingface.co/ggerganov/whisper.cpp/resolve/main/<file>`; SHA-256 pinned in code.
- Free space needed = model size + 1 GiB margin (spec §5.1).
- Hold shortcut default `Ctrl+Space`; click mode default `toggle`; language default `auto`; send-on-release default off (spec §4).
- Dictation targets only fields that carry the mic button (reply field; launch field in Task 11). Never terminals (xterm) or password inputs; there Ctrl+Space is untouched (spec §5.2).
- Partial pass about every 500 ms, skipped while the previous one runs; utterances over ~25 s commit the stable part and keep the last ~5 s (spec §5.4).
- Visible strings in `apps/desktop/src/i18n/fr.ts` (typed source) and `en.ts`. Copy is the mockup's, word for word.
- The only Desktop file that calls Tauri `invoke`/`listen` for voice is `apps/desktop/src/tauri/bridge.ts`.
- Linux CI (`cargo test --workspace`, `pnpm typecheck`, tests) must pass without the Vulkan SDK: whisper/cpal only under the `engine` feature, enabled only for `cfg(windows)` by the Tauri crate.
- `cargo fmt --all` before each Rust commit. Commits `type(scope): summary`, English, ending with the Co-Authored-By line. No push, PR or release dry run without the owner's go.

## Review Focus

1. **The field changes while listening** (the user clicks elsewhere in the text or types): partials must keep replacing only the dictation range, never what was typed before it. Test in Task 8: `keeps text typed before the range when a partial arrives`.
2. **Ctrl+Z after a dictation** must remove the whole dictation in one step in WebView2 (execCommand path), not word by word. Test in Task 12 e2e: `one undo removes the whole dictation`.
3. **A vocabulary word or session title with a NUL or control character** must not crash Rust (`set_initial_prompt` panics on NUL). Test in Task 1: `build_prompt strips NUL and control characters`.
4. **The app quits or dictation is turned off during a download or while listening**: the `.part` file stays resumable, the mic stream is closed, the model is unloaded. Test in Task 3: `resume continues from an existing part file`; Task 5: `turning off while listening stops capture and unloads`.
5. **Window loses focus while the shortcut is held** (Alt+Tab): listening stops as a release, never stays on. Test in Task 8: `window blur while held acts as release`.

---

### Task 1: `ledge-voice` crate, model catalogue, text helpers

**Files:**
- Create: `crates/ledge-voice/Cargo.toml`, `crates/ledge-voice/src/lib.rs`, `crates/ledge-voice/src/catalogue.rs`, `crates/ledge-voice/src/text.rs`
- Modify: `Cargo.toml` (workspace members), `scripts/set-version.mjs` (stamp the new crate like `ledge-native`), `test/` script test for set-version if it lists crates
- Test: `crates/ledge-voice/src/text.rs` (`#[cfg(test)]`), `crates/ledge-voice/src/catalogue.rs`

**Interfaces:**
- Produces:
  - `pub enum ModelId { Turbo, Small }` (serde `rename_all = "lowercase"`: `"turbo"`, `"small"`)
  - `pub struct ModelSpec { pub id: ModelId, pub file: &'static str, pub url: &'static str, pub size: u64, pub sha256: &'static str }`, `pub fn spec(id: ModelId) -> &'static ModelSpec`
  - `pub const MARGIN: u64 = 1 << 30;` `pub fn missing_space(free: u64, id: ModelId) -> u64` (0 when it fits)
  - `pub fn split_stable(prev: &str, cur: &str) -> (String, String)` — longest common prefix *in whole words* of `prev` and `cur`; returns `(stable, tail)` of `cur`, `stable + tail == cur`
  - `pub fn build_prompt(user: &[String], names: &[String], max_chars: usize) -> String` — user words first, then names, deduplicated case-insensitively, NUL and control chars removed, joined with `", "`, never longer than `max_chars` (stop before the word that overflows). Default caller value `PROMPT_MAX: usize = 600`.

- [ ] **Step 1:** Get the real size and SHA-256 of both files: `curl -sIL https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-large-v3-turbo.bin | grep -i -E 'x-linked-etag|x-linked-size'`, same for `ggml-small.bin`. The etag is the SHA-256. Put them in `catalogue.rs`.
- [ ] **Step 2: Write failing tests**
  - `split_stable("relance les tests", "relance les tests vitest")` → `("relance les tests", " vitest")`
  - `split_stable("relance le", "relance les tests")` → `("relance", " les tests")` (a changed word is not stable)
  - `split_stable("", "bonjour")` → `("", "bonjour")`
  - `build_prompt(&["kl-ledge".into(), "OpenRig".into()], &["openrig".into(), "Iris".into()], 600)` → `"kl-ledge, OpenRig, Iris"`
  - `build_prompt strips NUL and control characters`: `&["a\0b\u{7}c".into()]` → `"abc"`
  - `build_prompt` with 100 words of 10 chars and `max_chars = 50` → length ≤ 50, ends with a whole word
  - `missing_space(spec(Small).size + MARGIN, Small) == 0`, `missing_space(0, Small) == spec(Small).size + MARGIN`
- [ ] **Step 3:** Run `cargo test -p ledge-voice` → FAIL (not defined).
- [ ] **Step 4:** Implement. `Cargo.toml`: `edition = "2021"`, `version` = workspace version as `ledge-native`, deps `serde` (derive); features `engine = []` (filled in Task 4).
- [ ] **Step 5:** `cargo test -p ledge-voice` → PASS; `cargo fmt --all`; commit `feat(desktop): add the ledge-voice crate with model catalogue and text helpers`.

### Task 2: Audio helpers and the listening loop (engine-agnostic)

**Files:**
- Create: `crates/ledge-voice/src/audio.rs`, `crates/ledge-voice/src/listen.rs`
- Test: in-file `#[cfg(test)]`

**Interfaces:**
- Consumes: `split_stable` (Task 1)
- Produces:
  - `pub fn to_mono_16k(input: &[f32], channels: u16, rate: u32) -> Vec<f32>` (average channels, linear resample)
  - `pub fn rms(samples: &[f32]) -> f32`
  - `pub const SAMPLE_RATE: usize = 16_000;`
  - `pub enum Lang { Auto, Fr, En }` (serde lowercase)
  - `pub trait Transcriber: Send + Sync { fn transcribe(&self, samples: &[f32], lang: Lang, prompt: &str) -> Result<String, String>; }`
  - `pub enum ListenEvent { Partial { stable: String, tail: String }, Final { text: String } }`
  - `pub struct Listener` with `pub fn new(t: Arc<dyn Transcriber>, lang: Lang, prompt: String) -> Self`, `pub fn tick(&mut self, buffer: &[f32]) -> Option<ListenEvent>` (one partial pass on the uncommitted audio; returns `Partial` where `stable` includes all committed text), `pub fn finish(&mut self, buffer: &[f32]) -> Result<ListenEvent, String>` (final pass, returns `Final` with committed + last text, trimmed). Long utterance: when uncommitted audio > `25 * SAMPLE_RATE`, the current stable text is committed and the uncommitted start moves to `len - 5 * SAMPLE_RATE`. Cadence and "skip while busy" live in the Tauri thread (Task 5), not here.
  - Silence: `finish` on a buffer whose `rms < 0.005` returns `Final { text: "" }` without calling the transcriber.

- [ ] **Step 1: Write failing tests** with a `FakeTranscriber` returning scripted strings per call:
  - `to_mono_16k` of 48 kHz stereo 4800 frames → 1600 samples; constant 0.5 stays 0.5
  - `rms(&[0.5; 100])` ≈ 0.5
  - `tick` twice with scripted `"relance les"`, `"relance les tests"` → second event `Partial { stable: "relance les", tail: " tests" }`
  - `long utterance commits stable text`: buffer of 26 s, scripted texts; after the tick, the next `transcribe` call receives ≤ 5 s + new audio and the event's `stable` starts with the committed text
  - `silence gives empty final`: buffer of zeros → `Final { text: "" }`, fake called 0 times
- [ ] **Step 2:** `cargo test -p ledge-voice` → FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** PASS; fmt; commit `feat(desktop): add the dictation listening loop`.

### Task 3: Model download (resume, pause, cancel, checksum) and the model folder

**Files:**
- Create: `crates/ledge-voice/src/download.rs`, `crates/ledge-voice/src/models.rs`
- Modify: `crates/ledge-voice/Cargo.toml` (deps `ureq` with default TLS, `sha2`, `fs4`)
- Test: `crates/ledge-voice/tests/download.rs` (local `std::net::TcpListener` HTTP server answering `Range`)

**Interfaces:**
- Consumes: `ModelSpec` (Task 1)
- Produces:
  - `pub struct Progress { pub done: u64, pub total: u64, pub bps: u64 }`
  - `pub enum Control { Run, Pause, Cancel }` read through `&AtomicU8` (0, 1, 2)
  - `pub enum DownloadEnd { Done, Paused, Cancelled }`, `pub enum DownloadError { Network(String), Checksum, Disk(String) }`
  - `pub fn download(url: &str, dir: &Path, file: &str, sha256: &str, control: &AtomicU8, on_progress: &mut dyn FnMut(Progress)) -> Result<DownloadEnd, DownloadError>` — writes `dir/file.part`, sends `Range: bytes=<len>-` when it exists, progress at most every 250 ms, on completion hashes the file, renames to `dir/file` or deletes it and returns `Checksum`; `Cancel` deletes the part; `Pause` keeps it. Honours `HTTPS_PROXY` (ureq env proxy).
  - `pub fn models_dir() -> PathBuf` (`%LOCALAPPDATA%\Ledge\models` on Windows, `$XDG_DATA_HOME/ledge/models` else), `pub fn present(dir: &Path, id: ModelId) -> bool` (final file exists with the catalogue size), `pub fn delete(dir: &Path, id: ModelId) -> io::Result<()>` (file and part), `pub fn free_space(dir: &Path) -> io::Result<u64>` (fs4, on the nearest existing ancestor).

- [ ] **Step 1: Write failing tests**: `downloads and verifies`, `checksum mismatch deletes the file`, `resume continues from an existing part file` (server asserts the `Range` header and serves the rest), `pause keeps the part`, `cancel deletes the part`, `progress reaches total`.
- [ ] **Step 2:** `cargo test -p ledge-voice --test download` → FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** PASS; fmt; commit `feat(desktop): download whisper models with resume and checksum`.

### Task 4: The Windows engine (`engine` feature): whisper, capture, probes

**Files:**
- Create: `crates/ledge-voice/src/engine.rs`, `crates/ledge-voice/src/capture.rs`, `crates/ledge-voice/src/probe.rs`
- Modify: `crates/ledge-voice/Cargo.toml`: `engine = ["dep:whisper-rs", "dep:cpal"]`, `whisper-rs = { version = <latest>, features = ["vulkan"], optional = true }`, `cpal = { optional = true }`; `[target.'cfg(windows)'.dependencies] windows = { version = "0.58", features = ["Win32_Graphics_Dxgi", "Networking_Connectivity", "Foundation"] }`
- Test: `crates/ledge-voice/tests/engine.rs` (`#![cfg(feature = "engine")]`, `#[ignore]` tests run by hand on Windows)

**Interfaces:**
- Consumes: `Transcriber`, `Lang`, `to_mono_16k`, `rms` (Task 2)
- Produces:
  - `pub enum Accel { Gpu, Cpu }`; `pub struct Engine`; `pub fn Engine::load(path: &Path, want_gpu: bool) -> Result<(Engine, Accel, Option<String>), String>` — GPU first when `want_gpu`; on failure loads on CPU and returns the reason as the third value. `impl Transcriber for Engine` (no timestamps, `set_language` `None` for Auto, `set_initial_prompt(prompt)` only when non-empty, single segment text concatenated).
  - `pub struct DeviceInfo { pub id: String, pub name: String }`, `pub fn devices() -> Vec<DeviceInfo>`
  - `pub enum CaptureError { NoDevice, Blocked, Other(String) }` (`Blocked` when opening the stream fails with access denied, HRESULT `0x80070005`)
  - `pub struct Capture`; `pub fn Capture::start(device: Option<&str>, on_level: Box<dyn Fn(f32) + Send>) -> Result<Capture, CaptureError>` (mono 16 kHz buffer, level callback ≤ 20 Hz), `pub fn Capture::buffer(&self) -> Arc<Mutex<Vec<f32>>>`, dropping it closes the stream.
  - `pub fn gpu_name() -> Option<String>` (first DXGI hardware adapter's description, `None` off Windows), `pub fn metered() -> bool` (connection cost `Fixed` or `Variable`, false off Windows).

- [ ] **Step 1:** Write `tests/engine.rs`: `#[ignore] loads_tiny_model_on_gpu` (needs `LEDGE_VOICE_TEST_MODEL` path to `ggml-tiny.bin`; asserts `Accel::Gpu` on the owner's PC and that 2 s of silence transcribes without error), `#[ignore] lists_devices` (non-empty on the owner's PC).
- [ ] **Step 2:** Implement. Check on Linux: `cargo check -p ledge-voice` (no feature) passes; `cargo test --workspace` passes.
- [ ] **Step 3: Windows check.** Fetch the branch into the Windows clone (memory recipe: `C:\Users\Desan\Workspace\ledge`, fetch from the WSL path), then via `powershell.exe`: `cargo test -p ledge-voice --features engine -- --ignored` with `LEDGE_VOICE_TEST_MODEL` set to a downloaded `ggml-tiny.bin`. Expected: 2 passed, `Gpu`. Record the GPU load time in the commit message.
- [ ] **Step 4:** fmt; commit `feat(desktop): whisper engine with Vulkan, mic capture and probes`.

### Task 5: Tauri commands and events; Win+H removed

**Files:**
- Create: `apps/desktop/src-tauri/src/voice.rs`
- Modify: `apps/desktop/src-tauri/Cargo.toml` (`ledge-voice = { path = "../../../crates/ledge-voice" }` and under `[target.'cfg(windows)'.dependencies]` the same with `features = ["engine"]`), `apps/desktop/src-tauri/src/main.rs` (manage `voice::VoiceState`, register commands, drop `voice_typing`), `crates/ledge-native/src/voice.rs` + `lib.rs` (delete the Win+H module), `apps/desktop/src-tauri/capabilities/*` if events need permission
- Test: `#[cfg(test)]` in `voice.rs` for the pure parts (status building, config mirror)

**Interfaces:**
- Consumes: Tasks 1–4.
- Produces (commands, args/results camelCase JSON):
  - `voice_status() -> VoiceStatus { available: bool, models: { turbo: bool, small: bool }, loaded: Option<ModelId>, accel: Option<"gpu"|"cpu">, accelReason: Option<String>, download: Option<VoiceDownload> }` (`available` false without the `engine` feature)
  - `voice_probe(model: ModelId) -> VoiceProbe { gpu: Option<String>, freeBytes: u64, needBytes: u64, metered: bool, folder: String }`
  - `voice_configure(config: VoiceConfig { model, accel: "gpu"|"cpu", lang: Lang, deviceId: Option<String>, vocabulary: Vec<String>, names: Vec<String> })`
  - `voice_load()`, `voice_unload()` — load the configured model (emits `loading` then `idle`); unload frees it and closes any capture
  - `voice_start()`, `voice_stop()`, `voice_cancel()`
  - `voice_devices() -> Vec<DeviceInfo>`
  - `voice_meter(on: bool)` — a level-only capture for Settings' meter (emits `voice-level`, keeps no audio); refused while dictation is off
  - `open_mic_privacy()` — opens `ms-settings:privacy-microphone`
  - `voice_download_start(model)`, `voice_download_pause()`, `voice_download_cancel()`, `voice_model_delete(model)`
  - Events: `ledge://voice-state` `{ phase: "idle"|"loading"|"listening"|"transcribing"|"error", error?: "mic-blocked"|"no-device"|"model-missing"|"engine", detail?: string }`; `ledge://voice-level` `{ rms: number }`; `ledge://voice-partial` `{ stable, tail }`; `ledge://voice-final` `{ text }`; `ledge://voice-download` = `VoiceDownload { model, done, total, bps, state: "running"|"paused"|"verifying"|"done"|"error", error?: "network"|"checksum"|"disk" }`.
  - Listening thread: every 500 ms, if no pass is running, `Listener::tick` on a copy of the buffer → emit partial; `voice_stop` → `finish` → emit `final`, phase `idle`. `voice_cancel` drops capture and buffer, no final.
  - Switching model: when a download of the non-loaded model ends `done`, load it, then delete the previous model's file (spec §5.1 board 4b).

- [ ] **Step 1: Write failing tests**: `status without engine is unavailable` (Linux build), `turning off while listening stops capture and unloads` (state machine test with a fake transcriber injected through a `#[cfg(test)]` constructor), `download done of the other model swaps and deletes the old one` (fake dir).
- [ ] **Step 2:** `cargo test -p ledge-desktop` → FAIL.
- [ ] **Step 3:** Implement; delete Win+H Rust code.
- [ ] **Step 4:** `cargo test --workspace` → PASS; fmt; commit `feat(desktop): voice commands and events, drop Windows voice typing`.

### Task 6: Bridge functions

**Files:**
- Modify: `apps/desktop/src/tauri/bridge.ts` (remove `canVoiceType`, `voiceTyping`; add the voice API and doc lines in the header comment)
- Create: `apps/desktop/src/voice/types.ts` (the TS mirror of Task 5's shapes: `ModelId`, `VoiceStatus`, `VoiceProbe`, `VoiceConfig`, `VoiceDownload`, `VoicePhase`, `VoiceError`, `VoiceStateEvent`, `VoicePartial`, `VoiceFinal`, `DeviceInfo`)
- Test: `apps/desktop/test/bridge.test.ts`

**Interfaces:**
- Produces: `voiceAvailable(): boolean` (= `isTauri()`), `voiceStatus(): Promise<VoiceStatus | null>`, `voiceProbe(model): Promise<VoiceProbe | null>`, `voiceConfigure(c: VoiceConfig): void`, `voiceLoad()`, `voiceUnload()`, `voiceStart()`, `voiceStop()`, `voiceCancel()`, `voiceDevices(): Promise<DeviceInfo[]>`, `voiceMeter(on: boolean): void`, `openMicPrivacy(): void`, `voiceDownload(action: 'start'|'pause'|'cancel', model?: ModelId)`, `voiceDeleteModel(model)`, `onVoice<K extends keyof VoiceEvents>(event: K, cb: (p: VoiceEvents[K]) => void): () => void` where `VoiceEvents = { state: VoiceStateEvent; level: { rms: number }; partial: VoicePartial; final: VoiceFinal; download: VoiceDownload }` maps to `ledge://voice-<key>`. Outside Tauri: null / [] / no-op / unsubscribe no-op.

- [ ] **Step 1:** Tests: `outside the app every voice call is a quiet no-op`; `voiceProbe sends the model with the Rust argument name`; `onVoice listens on ledge://voice-partial and unsubscribes` (mock `@tauri-apps/api/event`).
- [ ] **Step 2:** `pnpm --filter desktop exec vitest run test/bridge.test.ts` → FAIL. **Step 3:** implement. **Step 4:** PASS + `pnpm --filter desktop typecheck` (MicButton import breaks until Task 9: keep a temporary `MicButton` that renders disabled). **Step 5:** commit `feat(desktop): voice bridge`.

### Task 7: Prefs, status store, config sync

**Files:**
- Create: `apps/desktop/src/voice/prefs.ts`, `apps/desktop/src/voice/store.ts`, `apps/desktop/src/voice/VoiceSync.tsx`
- Modify: `apps/desktop/src/App.tsx` (mount `<VoiceSync sessions projects />` once)
- Test: `apps/desktop/test/voice-prefs.test.ts`, `apps/desktop/test/voice-store.test.ts`

**Interfaces:**
- Produces:
  - `interface DictationPrefs { enabled: boolean; model: ModelId; accel: 'gpu'|'cpu'; holdKey: string; clickMode: 'toggle'|'hold'; lang: 'auto'|'fr'|'en'; deviceId: string | null; sendOnRelease: boolean; vocabulary: string[]; seen: boolean }`, `DEFAULT_DICTATION = { enabled: false, model: 'turbo', accel: 'gpu', holdKey: 'Ctrl+Space', clickMode: 'toggle', lang: 'auto', deviceId: null, sendOnRelease: false, vocabulary: [], seen: false }`, `useDictationPrefs(): { prefs, setPrefs(patch) }` (localStorage key `ledge.dictation`, unknown keys ignored, bad JSON = defaults, shared across hooks in the window).
  - `useVoice(): { status: VoiceStatus | null; phase: VoicePhase; error?: VoiceError; level: number; download: VoiceDownload | null; refresh(): void }` — one subscription per window, `refresh` on mount and after each `download` event ending.
  - `VoiceSync`: when `prefs.enabled`, calls `voiceConfigure` with prefs + `names` (session titles, then project names, max 50, most recent sessions first) on change and `voiceLoad()` once, and again when `model` or `accel` changes (reload); when turned off, `voiceUnload()`.

- [ ] **Step 1:** Tests: `defaults when storage is empty or corrupt`, `setPrefs persists and notifies other hooks`, `store applies download events and refreshes on done`, `VoiceSync configures then loads when enabled and unloads when disabled`, `changing accel reloads the model`, `names are capped at 50`.
- [ ] **Steps 2–4:** fail, implement, pass (`pnpm --filter desktop exec vitest run test/voice-*.test.ts`). **Step 5:** commit `feat(desktop): dictation prefs and voice status store`.

### Task 8: Insertion range and `useDictation`

**Files:**
- Create: `apps/desktop/src/voice/range.ts`, `apps/desktop/src/voice/useDictation.ts`
- Test: `apps/desktop/test/voice-range.test.ts`, `apps/desktop/test/voice-dictation.test.tsx`

**Interfaces:**
- Consumes: bridge (Task 6), `useDictationPrefs`, `useVoice` (Task 7)
- Produces:
  - `interface DictRange { before: string; after: string; original: string; selStart: number; selEnd: number }`; `openRange(value: string, selStart: number, selEnd: number): DictRange` (selected text is replaced by the dictation); `fill(r: DictRange, text: string): { value: string; caret: number }` (adds one space before `text` when `before` is non-empty and does not end in whitespace); `cancelRange(r): string` (= `original`).
  - `useDictation(field: RefObject<HTMLTextAreaElement>, opts: { value: string; setValue(v: string): void; onSubmit(): void; disabled?: boolean }): Dictation` with `interface Dictation { state: 'off'|'preparing'|'idle'|'listening'|'error'; progress?: number; error?: VoiceError; elapsedMs: number; level: number; onKeyDown(e: KeyboardEvent<HTMLTextAreaElement>): boolean /* true = handled */; micClick(): void; micDown(): void; micUp(): void; stable: string; tail: string }`.
  - Behaviour: `holdKey` keydown in the field (no repeat) → open range at the current selection, `voiceStart`; keyup of either key of the combo → `voiceStop`; `window` blur while held → `voiceStop`; Escape while listening → `voiceCancel`, value restored, handled (Reply must not blur); partial → `setValue(fill(range, stable + tail).value)`; final → restore `before+after`, set the selection to the range and `document.execCommand('insertText', false, text)`; if that returns false (jsdom), `setValue(fill(...))`; then range dropped; `sendOnRelease` → `onSubmit()` after final. `clickMode` `toggle`: `micClick` starts/stops; `hold`: `micDown`/`micUp`. While `state` is `off` or `preparing`, key and click do nothing (the button handles navigation).

- [ ] **Step 1: Write failing tests** (range: pure; hook: render a controlled textarea, mock bridge):
  - `fill adds a space after a word`: `fill(openRange("Bonjour", 7, 7), "relance")` → `"Bonjour relance"`
  - `selected text is replaced`
  - `keeps text typed before the range when a partial arrives`
  - `Ctrl+Space starts and release stops`, `key repeat is ignored`
  - `window blur while held acts as release`
  - `Escape cancels and restores the value`, returns handled
  - `final falls back to setValue without execCommand`
  - `send on release submits after the final`
  - `nothing happens while preparing`
  - `Ctrl+Space in a password input or outside the field is untouched` (no `preventDefault`)
- [ ] **Steps 2–4:** fail, implement, pass. **Step 5:** commit `feat(desktop): dictation insertion and shortcut`.

### Task 9: MicButton states, notice, reply field

**Files:**
- Modify: `apps/desktop/src/voice/MicButton.tsx` (rewrite), `apps/desktop/src/session/Reply.tsx` (use `useDictation`, pass it to `MicButton`, call `dictation.onKeyDown` first in `onKeyDown`, listening row in `cw-tools`), `apps/desktop/src/styles/thread-cowork.css` (`.cw-mic.live`, `.cw-mic-ring`, `.cw-listen`, `.cw-wave`, `.cw-tail`, reduced motion), i18n `fr.ts`/`en.ts` (`session.reply.dictate*` replaced)
- Create: `apps/desktop/src/voice/DictationNotice.tsx`
- Test: `apps/desktop/test/ide/reply-composer.test.tsx`

**Interfaces:**
- Consumes: `Dictation` (Task 8), `NavAction` `{ type: 'settings', section: 'dictation' }` (section added in Task 10; add the id to `SectionId` here if Task 10 is not merged yet).
- Produces: `MicButton({ dictation, onOpenSettings, disabled })`; `DictationNotice({ error, onOpenWindowsSettings, onOpenSettings })`.

Copy (fr, board 5 and 4): tooltip idle « Dicter · maintenir Ctrl Espace » (keys from `holdKey`); listening hint « Relâchez pour finir · Échap annule »; preparing « Dictée : préparation du modèle, {n} % »; off « Dictée désactivée · l’activer dans Réglages »; blocked « Windows ne laisse pas les applications de bureau utiliser le micro. » + « Ouvrir les réglages de Windows » (`openMicPrivacy()`, Task 6; `openUrl` stays http-only). no-device: « Aucun micro trouvé. Branchez-en un ou choisissez-en un dans Réglages › Dictée. » English equivalents in `en.ts`.

- [ ] **Step 1:** Tests: `idle mic shows the shortcut tooltip and keeps focus in the field`, `listening shows the timer, the waveform and the hint`, `revisable tail is rendered in secondary ink` (`.cw-tail`), `preparing shows the ring with the percent and is disabled`, `off mic opens Settings › Dictée`, `blocked notice opens Windows settings`.
- [ ] **Steps 2–4:** fail, implement, pass. **Step 5:** Playwright screenshots of the reply field states (light and dark, zoomed) compared with board 5. Commit `feat(desktop): mic states in the reply field`.

### Task 10: Settings › Dictée

**Files:**
- Modify: `apps/desktop/src/nav/state.ts` (`'dictation'` in `SectionId` and `SECTIONS` after `'sounds'`), `apps/desktop/src/settings/SettingsPage.tsx` (icon = MIC paths, body, « nouveau » pill while `!prefs.seen`, set `seen` on first visit), i18n (`sections.dictation: 'Dictée'`, intro, `settings.dictation.*`), `apps/desktop/src/styles/settings.css`
- Create: `apps/desktop/src/settings/Dictation.tsx`, `apps/desktop/src/settings/DictationConfirm.tsx`
- Test: `apps/desktop/test/settings-dictation.test.tsx`, `apps/desktop/test/nav-state.test.ts`

**Interfaces:**
- Consumes: `useDictationPrefs`, `useVoice`, bridge `voiceProbe`, `voiceDownload`, `voiceDeleteModel`, `voiceDevices`, Island's shortcut capture (`settings/Island.tsx` key naming) for « Modifier ».
- Produces: the section per boards 1, 2, 3, 4, 4b; copy word for word from the mockup files.

Rules: switch on → `voiceProbe(prefs.model)`; if the model is present → enable directly; else open `DictationConfirm` (model radio, space after, folder, acceleration, metered warning, disabled « Télécharger et activer » with « Il manque {x} Go » when `needBytes > freeBytes`). Confirm → `setPrefs({ enabled: true, model })`, `voiceDownload('start', model)`. Annuler during download → `voiceDownload('cancel')`, `enabled: false`. Error `checksum`/`network`/`disk` → row error text + « Réessayer ». « Supprimer le modèle » → `voiceDeleteModel`, `enabled: false`. « Changer » → `DictationConfirm` with the other model; download shown under the Modèle row (board 4b), Changer/Supprimer disabled, `prefs.model` set when the download is done. Micro row: device select from `voiceDevices()` with « Micro par défaut de Windows » first; level meter from `useVoice().level`, fed by `voiceMeter(true)` while the ready section is mounted and `voiceMeter(false)` on unmount (never while dictation is off). Each change → `ctx.saved(...)`.

- [ ] **Step 1:** Tests: `off shows the warnings with probe values`, `switch on opens the confirm with the recommended model`, `not enough space disables the download and says how much is missing`, `metered connection shows the warning`, `present model turns on without a dialog`, `downloading shows percent, MB, speed and time left; Pause and Annuler call the bridge`, `checksum error offers Réessayer`, `ready shows the options and saves each change`, `Changer reopens the confirm with the other model and shows the switch progress`, `Supprimer le modèle turns dictation off`, `nouveau pill disappears after the first visit`, nav: `dictation sits between sounds and machines`.
- [ ] **Steps 2–4:** fail, implement, pass. **Step 5:** Playwright screenshots of each board state, light and dark, zoomed, compared with boards 1–4b. Commit `feat(desktop): Settings › Dictée`.

### Task 11: Launch field mic (gated on a mockup)

**Files:**
- Modify: `docs/mockups/voice-dictation/` (new board: the launch field with its mic, idle and listening), then `apps/desktop/src/launch/LaunchComposer.tsx`, `apps/desktop/src/styles/launch.css`
- Test: `apps/desktop/test/ide/launch-modal.test.tsx`

- [ ] **Step 1:** Add the board to the canvas and ask the owner (task to `ledge`) to approve it. **Do not continue without the owner's approval.**
- [ ] **Step 2:** Tests: `launch field dictates into the prompt`, `Escape while listening does not close the modal`.
- [ ] **Steps 3–4:** implement, pass, screenshots light/dark. **Step 5:** commit `feat(desktop): dictate the launch prompt`.

### Task 12: e2e with a fake engine, release build, « What's up ? »

**Files:**
- Modify: `apps/desktop/e2e/fixtures.ts` (a fake `__TAURI_INTERNALS__` voice that answers `voice_*` and emits scripted events), `.github/workflows/release.yml` (Windows job: install the Vulkan SDK before `pnpm tauri build`, e.g. `jakoch/install-vulkan-sdk-action` pinned by SHA; CMake is on `windows-latest`), `CONTRIBUTING.md` or the build doc the recipe lives in (prerequisites: Vulkan SDK, CMake)
- Create: `apps/desktop/e2e/dictation.spec.ts`, `docs/whats-up/<next version>/dictation.spec.ts` + clip + `whats-up.json` entry

- [ ] **Step 1:** e2e tests: `dictation flow from settings to text`, `one undo removes the whole dictation` (Chromium execCommand path), `Escape cancels`.
- [ ] **Step 2:** Run `pnpm --filter desktop exec playwright test e2e/dictation.spec.ts` (heavy suite: one at a time) → PASS.
- [ ] **Step 3:** Record the clip per `docs/whats-up/README.md` (story from spec §5.8). Fake data, French UI.
- [ ] **Step 4:** Commit `test(desktop): dictation e2e, release build prerequisites and what's up clip`. A `release.yml` dry run waits for the owner's go.

### Task 13: Owner's PC check

- [ ] **Step 1:** Build the NSIS installer from the Windows clone (memory recipe), with the branch fetched from WSL.
- [ ] **Step 2:** With the owner: enable in Settings (warnings correct: GPU name, free space), download turbo, dictate a 10 s French sentence with English terms in the reply field. Target: final text < 1 s after release. Windows mic permission off → notice. No mic → notice. Ctrl+Space in a terminal still reaches the agent.
- [ ] **Step 3:** Report results to the owner; push/PR only on their go.
