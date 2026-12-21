//! Audio helpers: whatever the microphone delivers is brought to the mono 16 kHz Whisper expects.

/// Sample rate Whisper expects, in Hz.
pub const SAMPLE_RATE: usize = 16_000;

/// Averages the channels of interleaved `input` and resamples to 16 kHz by linear interpolation. Linear is enough for
/// speech and avoids a resampling dependency.
pub fn to_mono_16k(input: &[f32], channels: u16, rate: u32) -> Vec<f32> {
    let channels = channels.max(1) as usize;
    let mono: Vec<f32> = input
        .chunks_exact(channels)
        .map(|frame| frame.iter().sum::<f32>() / channels as f32)
        .collect();
    if rate == 0 || rate as usize == SAMPLE_RATE || mono.is_empty() {
        return mono;
    }
    let out_len = (mono.len() as u64 * SAMPLE_RATE as u64 / rate as u64) as usize;
    let step = rate as f64 / SAMPLE_RATE as f64;
    (0..out_len)
        .map(|i| {
            let pos = i as f64 * step;
            let idx = pos as usize;
            let frac = (pos - idx as f64) as f32;
            let a = mono[idx.min(mono.len() - 1)];
            let b = mono[(idx + 1).min(mono.len() - 1)];
            a + (b - a) * frac
        })
        .collect()
}

/// Root mean square of `samples`, used to tell silence from speech.
pub fn rms(samples: &[f32]) -> f32 {
    if samples.is_empty() {
        return 0.0;
    }
    (samples.iter().map(|s| s * s).sum::<f32>() / samples.len() as f32).sqrt()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn stereo_48k_becomes_mono_16k() {
        let out = to_mono_16k(&vec![0.5; 4800 * 2], 2, 48_000);
        assert_eq!(out.len(), 1600);
        assert!(out.iter().all(|s| (s - 0.5).abs() < 1e-6));
    }

    #[test]
    fn channels_are_averaged() {
        assert_eq!(
            to_mono_16k(&[1.0, 0.0, 0.0, 1.0], 2, 16_000),
            vec![0.5, 0.5]
        );
    }

    #[test]
    fn rms_of_a_constant_is_that_constant() {
        assert!((rms(&[0.5; 100]) - 0.5).abs() < 1e-6);
        assert_eq!(rms(&[]), 0.0);
    }
}
