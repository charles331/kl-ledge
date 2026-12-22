//! Checks of the Windows engine against the real Whisper and the real microphone. They are ignored by default and run
//! by hand on the owner's PC: `cargo test -p ledge-voice --features engine -- --ignored`, with
//! `LEDGE_VOICE_TEST_MODEL` set to the path of a downloaded `ggml-tiny.bin`.
#![cfg(feature = "engine")]

use std::path::PathBuf;
use std::time::Instant;

use ledge_voice::{devices, Accel, Engine, Lang, Transcriber, SAMPLE_RATE};

#[test]
#[ignore]
fn loads_tiny_model_on_gpu() {
    let path = PathBuf::from(
        std::env::var("LEDGE_VOICE_TEST_MODEL")
            .expect("LEDGE_VOICE_TEST_MODEL points to ggml-tiny.bin"),
    );
    let started = Instant::now();
    let (engine, accel, reason) = Engine::load(&path, true).expect("model loads");
    eprintln!(
        "loaded on {accel:?} in {:?} (reason: {reason:?})",
        started.elapsed()
    );
    assert_eq!(accel, Accel::Gpu, "fell back to the CPU: {reason:?}");
    assert_eq!(reason, None);

    let silence = vec![0.0; 2 * SAMPLE_RATE];
    let started = Instant::now();
    let text = engine
        .transcribe(&silence, Lang::Auto, "")
        .expect("silence transcribes");
    eprintln!("2 s of silence -> {text:?} in {:?}", started.elapsed());
    let started = Instant::now();
    engine
        .transcribe(&silence, Lang::Fr, "relance les tests")
        .expect("a pass with a language and a prompt succeeds");
    eprintln!("warm pass in {:?}", started.elapsed());
}

#[test]
#[ignore]
fn lists_devices() {
    let list = devices();
    eprintln!("{list:?}");
    assert!(!list.is_empty());
}
