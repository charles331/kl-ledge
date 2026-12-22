//! Voice dictation for Ledge Desktop. Transcription runs on the PC only.

pub mod audio;
#[cfg(feature = "engine")]
pub mod capture;
pub mod catalogue;
pub mod cpu;
pub mod download;
#[cfg(feature = "engine")]
pub mod engine;
pub mod listen;
pub mod models;
pub mod probe;
pub mod text;
#[cfg(feature = "engine")]
mod vulkan_guard;

pub use audio::{rms, to_mono_16k, SAMPLE_RATE};
#[cfg(feature = "engine")]
pub use capture::{devices, Capture, CaptureError, DeviceInfo};
pub use catalogue::{missing_space, spec, ModelId, ModelSpec, MARGIN};
pub use cpu::missing_cpu_features;
pub use download::{download, download_with_stall, Control, DownloadEnd, DownloadError, Progress};
#[cfg(feature = "engine")]
pub use engine::{Accel, Engine};
pub use listen::{Lang, ListenEvent, Listener, Transcriber};
pub use models::{delete, free_space, models_dir, present};
pub use probe::{gpu_name, metered};
pub use text::{build_prompt, shorten_prompt, split_stable, PROMPT_MAX};
