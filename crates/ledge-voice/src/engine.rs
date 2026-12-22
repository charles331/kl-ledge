//! Whisper behind the `Transcriber` trait, on the GPU through Vulkan when it can, on the CPU otherwise.

use std::path::Path;
use std::sync::Mutex;

use whisper_rs::{
    FullParams, SamplingStrategy, WhisperContext, WhisperContextParameters, WhisperState,
};

use crate::listen::{Lang, Transcriber};
use crate::text::shorten_prompt;
use crate::vulkan_guard;

/// Room for the prompt's tokens; `PROMPT_MAX` characters never need more.
const PROMPT_TOKENS: usize = 1024;

/// Where the model ended up running.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Accel {
    Gpu,
    Cpu,
}

pub struct Engine {
    ctx: WhisperContext,
    /// One state is kept for the engine's life, since creating it allocates the model's buffers again. The mutex also
    /// keeps two passes from running at once on it.
    state: Mutex<WhisperState>,
}

impl Engine {
    fn open(path: &Path, gpu: bool) -> Result<Engine, String> {
        let mut params = WhisperContextParameters::default();
        params.use_gpu(gpu);
        let ctx = WhisperContext::new_with_params(path, params).map_err(|e| e.to_string())?;
        let state = ctx.create_state().map_err(|e| e.to_string())?;
        Ok(Engine {
            ctx,
            state: Mutex::new(state),
        })
    }

    /// Loads the model, on the GPU first when `want_gpu`. When the GPU cannot be used the model is loaded on the CPU
    /// and the third value says why. Works on a PC without Vulkan: see `vulkan_guard`.
    pub fn load(path: &Path, want_gpu: bool) -> Result<(Engine, Accel, Option<String>), String> {
        vulkan_guard::install();
        let mut reason = None;
        if want_gpu {
            if !vulkan_guard::present() {
                reason = Some("Vulkan is not available on this PC".to_string());
            } else if gpu_devices() == 0 {
                // whisper.cpp quietly runs on the CPU when it finds no GPU device, so the devices are counted first
                // to tell that case apart from a real GPU load.
                reason = Some("no Vulkan GPU found".to_string());
            } else {
                match Engine::open(path, true) {
                    Ok(engine) => return Ok((engine, Accel::Gpu, None)),
                    Err(e) => reason = Some(format!("GPU load failed: {e}")),
                }
            }
        }
        let engine = Engine::open(path, false)?;
        Ok((engine, Accel::Cpu, reason))
    }
}

/// GPU devices ggml registered. Its registry swallows a failed Vulkan start (old driver, no device), unlike
/// `whisper_rs::vulkan::list_devices`, whose C++ exception would abort the process.
fn gpu_devices() -> usize {
    use whisper_rs::whisper_rs_sys as sys;
    // SAFETY: read-only calls into ggml's backend registry, which initializes itself on first use.
    unsafe {
        (0..sys::ggml_backend_dev_count())
            .filter(|&i| {
                matches!(
                    sys::ggml_backend_dev_type(sys::ggml_backend_dev_get(i)),
                    sys::ggml_backend_dev_type_GGML_BACKEND_DEVICE_TYPE_GPU
                        | sys::ggml_backend_dev_type_GGML_BACKEND_DEVICE_TYPE_IGPU
                )
            })
            .count()
    }
}

impl Engine {
    /// The vocabulary only biases the transcription, so it must never fail a pass: a prompt with more tokens than
    /// `PROMPT_TOKENS` (emoji or CJK text can take several per character) is shortened from its start, where the least
    /// important words sit, until it fits, and dropped as a last resort.
    fn prompt_tokens(&self, prompt: &str) -> Vec<i32> {
        let mut prompt = prompt;
        while !prompt.is_empty() {
            if let Ok(tokens) = self.ctx.tokenize(prompt, PROMPT_TOKENS) {
                return tokens;
            }
            prompt = shorten_prompt(prompt);
        }
        vec![]
    }
}

impl Transcriber for Engine {
    fn transcribe(&self, samples: &[f32], lang: Lang, prompt: &str) -> Result<String, String> {
        // The prompt is handed over as tokens rather than with `set_initial_prompt`, which leaks its string on every
        // call; whisper.cpp tokenizes the initial prompt into the same field. A NUL byte cannot cross into C.
        let tokens = self.prompt_tokens(&prompt.replace('\0', ""));
        let mut params = FullParams::new(SamplingStrategy::Greedy { best_of: 1 });
        params.set_language(match lang {
            Lang::Auto => None,
            Lang::Fr => Some("fr"),
            Lang::En => Some("en"),
        });
        if !tokens.is_empty() {
            params.set_tokens(&tokens);
        }
        params.set_no_timestamps(true);
        params.set_single_segment(true);
        params.set_print_special(false);
        params.set_print_progress(false);
        params.set_print_realtime(false);
        params.set_print_timestamps(false);

        let mut state = self.state.lock().map_err(|e| e.to_string())?;
        state.full(params, samples).map_err(|e| e.to_string())?;
        let mut text = String::new();
        for segment in state.as_iter() {
            text.push_str(&segment.to_str_lossy().map_err(|e| e.to_string())?);
        }
        Ok(text.trim().to_string())
    }
}
