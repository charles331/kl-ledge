# Voice dictation: Whisper on the PC, in every Ledge Desktop text field

Date: 2026-12-21. Status: **draft, mockup validated by the owner on 2026-12-21** (board 4b « Changer de modèle » added the same day after the owner agreed to the flow)
(https://claude.ai/artifact/3jzey3qAqdeE2mrdtGa6DS, five boards; copy of the boards in
`docs/mockups/voice-dictation/`, drawn in the Atelier « Établi » dark theme; light follows the same skin tokens). Approach chosen by the owner on 2026-12-21.

## 1. Why

The owner wants to talk to the agents instead of typing, with dictation as good as Claude Code's `/voice`: hold a key,
speak, and the text comes in almost live and gets technical words right (file names, tools, English inside French).

Today the reply field's mic button (`apps/desktop/src/voice/MicButton.tsx`, #39/#41) only sends Win+H to open
Windows' own voice typing (`crates/ledge-native/src/voice.rs`). On the owner's PC that does not work at all, and even
where it works Ledge cannot see whether Windows is listening, cannot tune it, and shows no state. Ledge has to
capture and transcribe the voice itself.

## 2. Goals, non-goals, anti-goals

Goals
- Dictate into any text field of Ledge Desktop: hold a shortcut or click the mic, see the text come in while speaking.
- Transcription runs **on the PC** (owner's decision: no cloud). Nothing audio is stored or sent anywhere.
- Off by default. Turned on in Settings › Dictée, which downloads the model with visible progress, and **warns first**
  (« prévention »): size, disk space, where it goes, GPU, microphone permission, privacy, metered connection.
- Good on the owner's machine: AMD Radeon RX 7900 XTX, Ryzen 7 7700X, 31 GB RAM. Sub-second per phrase on the GPU.

Non-goals
- Mobile (PWA), the TUI, the island: not in this work.
- Voice commands ("send", "new session"): dictation only writes text.
- Cloud engines. The engine sits behind one Rust interface so another could be added later, but none is built.

Anti-goals (a failure even if it technically works)
- The app becomes heavy or slow when dictation is off: no model loaded, no audio device opened, no GPU memory used.
- The installer grows by the model's size: the model is always a separate download.
- Text lands in the wrong field or the field loses focus when the mic is clicked.
- Anything recorded to disk.

## 3. Approaches considered

1. **whisper.cpp inside Desktop's Rust side** (whisper-rs crate, Vulkan backend), mic captured in Rust. **Chosen.**
   Fastest on an AMD GPU, fully integrated (state, shortcut, progress). Cost: the Windows build gains whisper.cpp
   (CMake) and the Vulkan SDK; the model is downloaded at first use.
2. Whisper in the webview (transformers.js + WebGPU in WebView2). No native build, but slower, WebGPU on AMD in
   WebView2 less reliable, and the model would live in a browser cache that can be wiped.
3. A separate whisper server process started by Desktop. One more executable to ship and update. Its best-known form
   (faster-whisper) only accelerates on NVIDIA, so CPU-only here.
- Ruled out: transcribing in the WSL daemon (no simple access to the Windows mic or GPU from WSL); cloud streaming
  (owner chose local).

## 4. What the owner decided

- Local engine, approach 1.
- Settings toggle, download with progress, warnings before activating (§5.1–5.3).
- The validated mockup, including the calls I made in it, which the owner accepted with it:
  - shortcut **hold Ctrl+Espace** (Space alone would type spaces in the field), changeable;
  - **mic click = start/stop** by default, with a « Maintenir » alternative;
  - language **Automatique** by default (French and English in the same sentence), or forced Français / English;
  - two models: **Précis** = `large-v3-turbo` (~1.6 GB, recommended) and **Léger** = `small` (~490 MB);
  - a **vocabulary** list, with the names of the owner's sessions and projects included automatically;
  - **« Envoyer en relâchant »**, off by default.

## 5. The design

### 5.1 Settings › Dictée (boards 1–4)

A new section `dictation` in `nav/state.ts` SECTIONS, between Sons and Machines, mic icon, a « nouveau » pill until
first visited. Built from `settings/controls.tsx` (Card, Row, SwitchRow, Segmented), like Sons.

- **Off** (board 1): the switch « Activer la dictée », then the card « Avant d'activer » with five facts, real values
  filled in: download size of the chosen model, free space left on the target drive afterwards, model folder
  `%LOCALAPPDATA%\Ledge\models`, the GPU found (name + Vulkan) or « Processeur » if none, the Windows mic permission,
  « Rien n'est enregistré ni envoyé ». Footnote: the mic stays visible but greyed.
- **Confirm** (board 2): switching on opens a dialog: choose Précis / Léger, see drive space, folder, acceleration;
  a warning line when Windows reports a metered connection; « Annuler » / « Télécharger et activer ». If the chosen
  model is already on disk and verified, no dialog: it turns on directly. Not enough free space (model + 1 GB margin):
  the button is disabled and the dialog says how much is missing.
- **Downloading** (board 3): switch on, progress row (percent, MB of total, MB/s, time left), Pause / Annuler. The
  Utilisation card is shown dimmed. Leaving the page does not stop the download. Annuler deletes the partial file and
  turns the switch back off. Pause keeps the partial file; a later resume (or an app restart while on) continues with an
  HTTP Range request. When it ends, the file's SHA-256 is checked against the value pinned in the code; a mismatch
  deletes it and shows an error with « Réessayer ».
- **Ready** (board 4): Modèle (name, size, Changer, Supprimer le modèle — deleting turns dictation off), Accélération
  (Carte graphique · <name> / Processeur), Maintenir pour parler (shortcut, Modifier — same capture UI as Île's
  shortcut), Clic sur le micro (Marche / arrêt, Maintenir), Langue (Automatique, Français, English), Micro (input device
  list, « Micro par défaut de Windows » first, live level meter while the page is open), Envoyer en relâchant (switch),
  Vocabulaire (chips + add field, plus a dashed chip « + N noms de sessions et projets »). Footnote on privacy and disk.

- **Changer de modèle** (board 4b): « Changer » reopens the confirm dialog (board 2) with the other model selected.
  During the download, the Modèle row says the current model is still used, with a progress block under it (percent,
  MB, speed, time left, Pause / Annuler); Changer and Supprimer are disabled. Dictation keeps working on the current
  model. Once the new file is verified, Rust loads it, then deletes the old model. Free-space check counts only the new
  model (+ 1 GB margin). Annuler deletes the partial file and keeps the current model.

Every change goes through `ctx.saved(...)` like the other sections.

### 5.2 The mic in text fields (board 5)

`MicButton` keeps its place and its rule of never taking focus (mousedown prevented). States:
1. idle — tooltip « Dicter · maintenir Ctrl Espace »;
2. listening — coral filled button with a halo; the field's bottom row shows a red dot, elapsed time, a live level
   waveform and « Relâchez pour finir · Échap annule »; text appears in the field as it is recognised, the confirmed part
   in normal ink, the still-revisable tail in secondary ink, caret after it;
3. after — the text is plain text in the field; one Ctrl+Z removes the whole dictation;
4. model downloading — progress ring on the button, disabled, tooltip with the percent;
5. off — greyed, a click or the tooltip link opens Settings › Dictée;
6. problem — a notice above the field when dictation is attempted and fails: Windows blocks desktop apps' mic access
   (button « Ouvrir les réglages de Windows » → `ms-settings:privacy-microphone`), or no input device.

Coverage (owner, 2026-12-21, option a): **only the fields that carry the mic button** in this version: the reply field
(`session/Reply.tsx`) and the session launch field (LaunchComposer). The shortcut works only while one of these has the
focus; elsewhere Ctrl+Espace does what it does today. Other fields (asks, broadcast, routines, decisions…) come later,
each with its own mockup. Terminals (xterm) and password inputs are never targets (my call): Ctrl+Espace keeps reaching
the PTY untouched.

### 5.3 How text gets into the field

The webview owns insertion. While listening, the field holds a « dictation range »: the start offset where dictation
began. Each partial result replaces the range's content; the final result replaces it one last time and the range is
dropped. Inserting goes through the field's own value setter + an `input` event, so React-controlled fields stay in
sync. The whole dictation is one undo step (the field's text before dictation is pushed once to the undo history).
Escape while listening cancels: the range is removed, the field is as before.

« Envoyer en relâchant » on: when the final result is in, the field's normal submit runs.

### 5.4 Engine (Rust, Desktop side)

A new module in `crates/ledge-native` (or a new crate `ledge-voice` if the whisper build would slow every crate user's
build — builder's call), used by `apps/desktop/src-tauri`:

- **Capture**: `cpal`, the chosen input device (default when none), resampled to 16 kHz mono f32. The stream is opened
  only while listening and closed right after.
- **Transcription**: `whisper-rs` with the Vulkan feature. The model is loaded on the first dictation after start (or
  when Settings turns dictation on) and kept in memory while dictation is on; unloaded when turned off. If Vulkan
  initialisation fails, fall back to CPU and report it to Settings (Accélération shows Processeur, with the reason).
- **Without Vulkan** (owner, 2026-12-21, priority): Ledge must start and work on a PC with no Vulkan driver
  (`vulkan-1.dll` absent). The Vulkan library is delay-loaded and probed before any GPU init; absent, the engine runs on
  the CPU, and dictation is shown unavailable only if the CPU path fails too. Nothing else in Ledge depends on it.
- **Near-live text**: while the key is held, re-transcribe the audio buffer so far about every 500 ms (skip a tick if
  the previous pass is still running); emit a `partial` event with the text, split into a stable prefix (words unchanged
  across the last two passes) and a revisable tail. On release, one final pass on the whole buffer, emit `final`.
  Utterances longer than ~25 s: commit the stable part, keep the last few seconds as context, continue (whisper's 30 s
  window).
- **Vocabulary**: passed as whisper's initial prompt, words separated by spaces: user words + current sessions'
  nicknames and names and project names, kept under whisper's prompt limit (most recent sessions first). Session titles
  and topics are left out (decided 2026-12-22 on the owner's behalf, after the PC check): they are whole sentences,
  and Whisper borrowed their words; a comma list also made it write commas and drop the final full stop.
- **Language**: `auto` / `fr` / `en` passed to whisper.
- **Silence**: no speech detected on release → no text, no error.
- **Events to the webview** (Tauri events): `voice:state` (idle / loading / listening / transcribing / error with a
  code), `voice:level` (RMS ~20 Hz while listening, for the waveform and Settings' meter), `voice:partial`, `voice:final`,
  `voice:download` (bytes, total, speed, state).
- **Commands**: `voice_status`, `voice_start`, `voice_stop`, `voice_cancel`, `voice_devices`, `voice_download_start /
  pause / cancel`, `voice_model_delete`, `voice_probe` (GPU name, free disk on the model drive, metered connection).
- **Hold shortcut**: handled in the webview (keydown/keyup of the configured combo while a text field has focus), not as
  a global OS shortcut: dictation only targets Ledge's own fields. Key repeat ignored; losing window focus while held =
  release.

### 5.5 Model download

Source: the ggml files published for whisper.cpp on Hugging Face (`ggml-large-v3-turbo.bin`, `ggml-small.bin`), URLs
and SHA-256 pinned in the code. Downloaded by Rust into `%LOCALAPPDATA%\Ledge\models\` as `<name>.part`, renamed
after the checksum passes. Resumable (Range). One download at a time. Progress events throttled (~4 Hz). Checked 2026-12-21: the owner's Windows
reaches huggingface.co directly (no system proxy, no PAC), so a plain HTTP client is enough; it still honours
`HTTPS_PROXY` if set.

### 5.6 Settings storage

Dictation prefs live where Desktop's other local prefs live (localStorage, as `notify/prefs.ts`), mirrored to Rust when
they change (device, language, model, vocabulary): `{ enabled, model: 'turbo'|'small', accel: 'gpu'|'cpu', holdKey,
clickMode: 'toggle'|'hold', lang: 'auto'|'fr'|'en', deviceId|null, sendOnRelease, vocabulary: string[] }`. Download
state and model presence are Rust's truth, asked with `voice_status`.

### 5.7 Build and release

- The Windows release job (`.github/workflows/release.yml`, `windows-latest`) installs the Vulkan SDK (and CMake if
  missing) before `pnpm tauri build`. Local build recipe updated the same way.
- The owner's PC got CMake and the Vulkan SDK through winget on 2026-12-21 (owner's go), so the local NSIS recipe can
  build the engine; the recipe notes the two prerequisites.
- Non-Windows builds (CI tests on Ubuntu): whisper and cpal behind `cfg(windows)` or a cargo feature, so the Linux CI
  and `cargo test --workspace` keep working without the SDK; the commands answer « unavailable ».
- Win+H code (`voice.rs` toggle, `voice_typing` command, `voiceTyping` bridge) is removed: the new engine replaces it.
- i18n: all strings in fr and en.

### 5.8 « What's up ? » clip

A user-facing feature: the PR carries a clip in `docs/whats-up/<version>/` (AGENTS.md contract). Story: Settings ›
Dictée off with its warnings → confirm → progress → ready; then a field, hold Ctrl+Espace, text comes in, release.
Recorded with a fake engine (scripted events), French UI. Its story is approved by the owner with the PR.

## 6. Testing

- Unit (vitest): Settings › Dictée states (off, confirm, downloading, ready, errors) from mocked `voice_*` answers;
  the insertion range logic (partial replace, final, cancel, single undo, React-controlled field); shortcut handling
  (repeat, blur = release); MicButton states.
- Rust: stable-prefix splitting, resampling, download resume + checksum, prompt building within limit.
- E2E (Playwright, existing desktop e2e) with a fake engine emitting scripted events.
- Manual on the owner's PC: real mic, French with English terms, GPU timing (target: final text < 1 s after release
  for a 10 s phrase with large-v3-turbo on the RX 7900 XTX), Windows mic permission off, no mic plugged.

## 7. Left to the builder

- Crate placement (ledge-native module vs new crate), exact Tauri event payload shapes, partial-pass cadence tuning.
- Which other Desktop fields get the visible button beyond the reply field (all get the shortcut).
- How the « nouveau » pill is remembered.
