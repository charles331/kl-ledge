//! The CPU path on a PC without Vulkan, run by hand on Windows: `cargo test -p ledge-voice --features engine --test
//! no_vulkan -- --ignored`, with `LEDGE_VOICE_TEST_MODEL` set to `ggml-tiny.bin`. It sits in its own test binary
//! because ggml starts its backends once per process: the GPU test must not have loaded Vulkan before.
#![cfg(all(feature = "engine", windows))]

use std::path::PathBuf;

use ledge_voice::{Accel, Engine, Lang, Transcriber, SAMPLE_RATE};
use windows::core::w;
use windows::Win32::System::LibraryLoader::GetModuleHandleW;

#[test]
#[ignore]
fn loads_on_cpu_when_vulkan_is_missing() {
    // Makes the delay-load helper see vulkan-1.dll as missing, as on a PC without a Vulkan driver.
    std::env::set_var("LEDGE_VOICE_FORCE_NO_VULKAN", "1");
    let path = PathBuf::from(
        std::env::var("LEDGE_VOICE_TEST_MODEL")
            .expect("LEDGE_VOICE_TEST_MODEL points to ggml-tiny.bin"),
    );
    let (engine, accel, reason) = Engine::load(&path, true).expect("model loads on the CPU");
    eprintln!("loaded on {accel:?} (reason: {reason:?})");
    assert_eq!(accel, Accel::Cpu);
    assert_eq!(
        reason.as_deref(),
        Some("Vulkan is not available on this PC")
    );
    let started = std::time::Instant::now();
    engine
        .transcribe(&vec![0.0; 2 * SAMPLE_RATE], Lang::Auto, "")
        .expect("a pass runs on the CPU");
    eprintln!("CPU pass in {:?}", started.elapsed());
    // SAFETY: only asks whether the module is loaded.
    let loaded = unsafe { GetModuleHandleW(w!("vulkan-1.dll")) }.is_ok();
    assert!(!loaded, "vulkan-1.dll was loaded");
}
