//! Voice dictation for Ledge Desktop. Transcription runs on the PC only.

pub mod audio;
pub mod catalogue;
pub mod download;
pub mod listen;
pub mod models;
pub mod text;

pub use audio::{rms, to_mono_16k, SAMPLE_RATE};
pub use catalogue::{missing_space, spec, ModelId, ModelSpec, MARGIN};
pub use download::{download, Control, DownloadEnd, DownloadError, Progress};
pub use listen::{Lang, ListenEvent, Listener, Transcriber};
pub use models::{delete, free_space, models_dir, present};
pub use text::{build_prompt, split_stable, PROMPT_MAX};
