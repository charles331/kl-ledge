//! Voice dictation for Ledge Desktop. Transcription runs on the PC only.

pub mod catalogue;
pub mod text;

pub use catalogue::{missing_space, spec, ModelId, ModelSpec, MARGIN};
pub use text::{build_prompt, split_stable, PROMPT_MAX};
