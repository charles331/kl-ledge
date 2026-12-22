# Handoff: local voice dictation (feat/voice-dictation)

For an agent picking this work up. Spec: `docs/superpowers/specs/2026-12-21-voice-dictation-design.md`. Plan:
`docs/superpowers/plans/2026-12-21-voice-dictation.md` (13 tasks). Mockup: `docs/mockups/voice-dictation/` (canvas
https://claude.ai/artifact/3jzey3qAqdeE2mrdtGa6DS).

## State on 2026-12-22

- Tasks 1–12 done, each reviewed; the final whole-branch review's fix wave is in (last commit before this note:
  81a5494a), re-reviewed with no Critical or Important finding left.
- Release dry run 50918452406 (on 393a28b7) was green: Vulkan SDK, LLVM, Ninja, Tauri build, dumpbin gate, Windows
  Rust tests with the static C++ runtime. The fix wave changed Rust (`crates/ledge-voice/src/download.rs`,
  `apps/desktop/src-tauri/src/voice.rs`), so the installer must be rebuilt from this branch's head.
- Task 13 (the owner's PC check) is not done. Branch `integ/0.82.0` (main 0.81.1 + #162 + dictation) carries the
  installer for it.
- Not merged, no PR yet at the time of writing. PR, merge and release need the owner's go (or the team lead's under the
  owner's mandate).

## What the owner has not validated

- The launch field's mic (board 5b, `docs/mockups/voice-dictation/Launch.dc.html`), built from the reply field's
  approved states. Plain Entrée while listening launches the session there; « Envoyer en relâchant » launches it too.
- Seven texts added after the final review (engine failure, refusals) in « vous »; their keys:
  `settings.dictation.errors.engine`, `settings.dictation.refusals.{busy,delete,other}`,
  `settings.dictation.engineFailed`, `session.reply.dictateEngine`, `session.reply.dictateModelMissing`.
- The shortcut refusal `takenByField`, the « What's up ? » clip `docs/whats-up/0.82.0/dictation.mp4` (24 s).
- Spec §5.4's reason line after a CPU fallback is not shown (Settings selects « Processeur » only): needs owner copy.

## Prompt fix after the PC check (2026-12-22)

The PC check through the Steam virtual microphone gave bad text. Measured: the same TTS speech is transcribed right from
a file, through Ledge's conversion and through the Listener; captured from the cable (by Ledge or a raw cpal capture)
it is garbled, its high frequencies cut: the cable, not Ledge. But the prompt held whole session titles, whose words
Whisper borrowed, and its comma list made Whisper write commas and drop the final full stop. Fixed, decided by the team
lead on the owner's behalf: the prompt keeps session nicknames and names, project names and the user's words, separated
by spaces; titles and topics are left out. « vitest » is still heard as « vitesse » unless the user adds it to the
vocabulary.

## Owner decisions already given (2026-12-21)

Model loading = mic visible but disabled; missing model = « Modèle absent · le télécharger dans Réglages »; click-mode
hint « Cliquez pour finir · Échap annule »; nine extra Settings states (download errors per cause + Réessayer/Annuler,
pause, « Vérification du fichier… », no GPU, engine unavailable, names chip hidden at 0, meter refusal, board 4
subtitle); Task 10 screenshots approved; turning dictation off during a model switch cancels the download. Priority:
Ledge must start and work without Vulkan (delay-loaded `vulkan-1.dll`, CPU fallback) and without the VC++
redistributable (`.cargo/config.toml` static CRT; the release's dumpbin gate).

## Building on Windows

Vulkan SDK **1.4.341.1** (1.4.370 cannot compile whisper-rs-sys 0.15.0's shaders), LLVM (`LIBCLANG_PATH`),
`CMAKE_GENERATOR=Ninja`, a VS developer shell, and a short `CARGO_TARGET_DIR` (the Windows path limit is hit
otherwise). README › Install has the PowerShell block. Engine tests need `LEDGE_VOICE_TEST_MODEL` pointing at a
`ggml-tiny.bin`: `cargo test -p ledge-voice --features engine -- --ignored`, and with `LEDGE_VOICE_FORCE_NO_VULKAN=1`
for `--test no_vulkan`.

## Checking dictation on the installed build

Never record the room. Feed speech from the PC itself: Windows' « Mixage stéréo » (or a virtual cable, with the owner's
OK) chosen as the mic in Réglages › Dictée, and Windows' voice synthesis (`System.Speech`, fr-FR) reading a sentence
with « vitest », « worktree », « kl-ledge ». Use the click mode (start, run the speech, stop). Check one Ctrl+Z
removes the dictation, Échap cancels, the launch modal works and Échap there does not close it. If no loopback input
exists, run only the engine tests above and say end-to-end transcription was not checked.
`LEDGE_VOICE_FORCE_NO_VULKAN=1` on the installed exe stands in for a PC without Vulkan.

## Left for a follow-up

- « Réessayer » after a failed switch re-downloads a model already verified on disk.
- A first download that verifies but fails to load shows nothing in Settings until the first dictation.
- `voice_start` answering nothing without an error event leaves send waiting until Échap (a timeout would end it).
- Unmount during a final pass does not mark the session abandoned (narrow race).
- The audio device opens under the inner lock (possible 1–3 s freeze with a Bluetooth mic if a voice call coincides).
- Download URLs follow Hugging Face `main` (SHA-256 checked, revision not pinned).
- The model loads at app start while dictation is on (spec says first dictation): ~1.6 GB GPU memory held.
- `dictation.spec.ts` download step is short-lived on screen (possible flake), the README's `vswhere` may pick a VS
  without the C++ workload, the clip's captions sit top rather than bottom as `docs/whats-up/README.md` says.
- WebView2's `execCommand('insertText')` undo was checked in Chromium only.
