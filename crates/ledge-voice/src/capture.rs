//! Microphone capture: the chosen input device, brought to mono 16 kHz in a shared buffer while the stream is open.

use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use cpal::traits::{DeviceTrait, HostTrait, StreamTrait};
use cpal::{
    DeviceId, FromSample, SampleFormat, SizedSample, StreamConfig, SupportedStreamConfig,
    SupportedStreamConfigRange, I24, U24,
};

use crate::audio::{rms, to_mono_16k};

/// The level callback fires at most this often, about 20 times a second.
const LEVEL_EVERY: Duration = Duration::from_millis(50);

/// Windows' E_ACCESSDENIED as cpal prints it: `std::io::Error::from_raw_os_error` of the HRESULT 0x80070005, so the
/// text ends in "(os error -2147024891)" whatever the system language.
const ACCESS_DENIED_HRESULT: &str = "-2147024891";

/// Rates tried, in this order, on a configuration range the device offers besides its default: the speech model's own,
/// then the usual headset and desk rates.
const PREFERRED_RATES: [u32; 3] = [16_000, 48_000, 44_100];

/// Type-erased level callback, shared so each configuration tried gets its own sink.
type OnLevel = Arc<Mutex<Box<dyn Fn(f32) + Send>>>;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct DeviceInfo {
    /// cpal's device id as text (`wasapi:{…}`), stable across restarts, so it can be saved in the settings.
    pub id: String,
    pub name: String,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum CaptureError {
    NoDevice,
    /// Windows refuses the microphone to desktop apps (Settings › Privacy › Microphone).
    Blocked,
    Other(String),
}

/// Input devices of the default host, those whose id or name cannot be read left out.
pub fn devices() -> Vec<DeviceInfo> {
    let Ok(list) = cpal::default_host().input_devices() else {
        return vec![];
    };
    list.filter_map(|d| {
        Some(DeviceInfo {
            id: d.id().ok()?.to_string(),
            name: d.description().ok()?.name().to_string(),
        })
    })
    .collect()
}

fn classify(e: cpal::Error) -> CaptureError {
    let text = e.to_string();
    if e.kind() == cpal::ErrorKind::PermissionDenied || text.contains(ACCESS_DENIED_HRESULT) {
        CaptureError::Blocked
    } else if e.kind() == cpal::ErrorKind::DeviceNotAvailable {
        CaptureError::NoDevice
    } else {
        CaptureError::Other(text)
    }
}

/// What the audio callback owns: it appends to the buffer, when audio is kept, and reports the level.
struct Sink {
    buffer: Option<Arc<Mutex<Vec<f32>>>>,
    on_level: OnLevel,
    channels: u16,
    rate: u32,
    last_level: Instant,
    /// Audio heard since the last level report.
    since_level: Vec<f32>,
}

impl Sink {
    fn push<T>(&mut self, data: &[T])
    where
        T: SizedSample,
        f32: FromSample<T>,
    {
        let samples: Vec<f32> = data.iter().map(|s| s.to_sample::<f32>()).collect();
        let mono = to_mono_16k(&samples, self.channels, self.rate);
        if let Some(Ok(mut buffer)) = self.buffer.as_ref().map(|b| b.lock()) {
            buffer.extend_from_slice(&mono);
        }
        self.since_level.extend_from_slice(&mono);
        if self.last_level.elapsed() >= LEVEL_EVERY {
            if let Ok(on_level) = self.on_level.lock() {
                (on_level)(rms(&self.since_level));
            }
            self.since_level.clear();
            self.last_level = Instant::now();
        }
    }
}

pub struct Capture {
    /// Held only to keep the stream open: dropping it closes the microphone.
    _stream: cpal::Stream,
    buffer: Arc<Mutex<Vec<f32>>>,
    lost: Arc<AtomicBool>,
}

fn build<T>(
    device: &cpal::Device,
    config: StreamConfig,
    mut sink: Sink,
    lost: Arc<AtomicBool>,
) -> Result<cpal::Stream, cpal::Error>
where
    T: SizedSample,
    f32: FromSample<T>,
{
    device.build_input_stream::<T, _, _>(
        config,
        move |data: &[T], _| sink.push(data),
        // A stream error (device unplugged, for instance) stops the audio: the flag lets the caller tell a lost
        // microphone from silence.
        move |e| {
            eprintln!("ledge-voice: capture stream error: {e}");
            lost.store(true, Ordering::Relaxed);
        },
        None,
    )
}

impl Capture {
    /// Opens `device` (a `DeviceInfo::id`), or the default input when `None`, and starts filling the buffer.
    pub fn start(
        device: Option<&str>,
        on_level: Box<dyn Fn(f32) + Send>,
    ) -> Result<Capture, CaptureError> {
        Capture::open(device, on_level, true)
    }

    /// Opens the device for its level only, as Settings' meter does: no audio is kept and the buffer stays empty.
    pub fn meter(
        device: Option<&str>,
        on_level: Box<dyn Fn(f32) + Send>,
    ) -> Result<Capture, CaptureError> {
        Capture::open(device, on_level, false)
    }

    fn open(
        device: Option<&str>,
        on_level: Box<dyn Fn(f32) + Send>,
        keep_audio: bool,
    ) -> Result<Capture, CaptureError> {
        let host = cpal::default_host();
        let device = find(&host, device).ok_or(CaptureError::NoDevice)?;
        let candidates = candidates(
            device.default_input_config(),
            device
                .supported_input_configs()
                .map(|list| list.collect())
                .unwrap_or_default(),
        )
        .map_err(classify)?;
        let on_level: OnLevel = Arc::new(Mutex::new(on_level));
        let buffer = Arc::new(Mutex::new(Vec::new()));
        let mut first: Option<CaptureError> = None;
        // The device's own format first; a headset whose default the stream refuses may still open in another one.
        for supported in candidates {
            let lost = Arc::new(AtomicBool::new(false));
            match open_with(
                &device,
                supported,
                keep_audio.then(|| buffer.clone()),
                on_level.clone(),
                lost.clone(),
            ) {
                Ok(stream) => {
                    return Ok(Capture {
                        _stream: stream,
                        buffer,
                        lost,
                    })
                }
                Err(e) => {
                    // A refusal by Windows is the same for every format: no use trying the others.
                    if e == CaptureError::Blocked {
                        return Err(e);
                    }
                    first.get_or_insert(e);
                }
            }
        }
        Err(first.unwrap_or(CaptureError::NoDevice))
    }

    /// The captured audio, mono 16 kHz, from the start of the stream.
    pub fn buffer(&self) -> Arc<Mutex<Vec<f32>>> {
        self.buffer.clone()
    }

    /// Set once the stream has failed after it started (the device was unplugged, for instance): no more audio comes.
    pub fn lost(&self) -> Arc<AtomicBool> {
        self.lost.clone()
    }
}

/// The saved device (a `DeviceInfo::id`), or the default input when none is saved or the saved one is gone: a headset
/// plugged into another port comes back under another id, and dictation should still hear the default microphone.
fn find(host: &cpal::Host, device: Option<&str>) -> Option<cpal::Device> {
    let saved = device
        .and_then(|id| id.parse::<DeviceId>().ok())
        .and_then(|id| host.device_by_id(&id));
    saved.or_else(|| host.default_input_device())
}

/// The configurations to try, in order: the device's default, then one per range it offers (at a preferred rate when the
/// range has one, else its highest), each once. An error only when there is none at all, the default's own then.
fn candidates<E>(
    default: Result<SupportedStreamConfig, E>,
    ranges: Vec<SupportedStreamConfigRange>,
) -> Result<Vec<SupportedStreamConfig>, E> {
    let mut out = Vec::new();
    let default_error = match default {
        Ok(c) => {
            out.push(c);
            None
        }
        Err(e) => Some(e),
    };
    for range in ranges {
        let c = PREFERRED_RATES
            .iter()
            .find_map(|&rate| range.try_with_sample_rate(rate))
            .unwrap_or_else(|| range.with_max_sample_rate());
        if !out.contains(&c) {
            out.push(c);
        }
    }
    match default_error {
        Some(e) if out.is_empty() => Err(e),
        _ => Ok(out),
    }
}

/// Opens one configuration and starts it, whatever its sample format: every one cpal knows is brought to f32.
fn open_with(
    device: &cpal::Device,
    supported: SupportedStreamConfig,
    buffer: Option<Arc<Mutex<Vec<f32>>>>,
    on_level: OnLevel,
    lost: Arc<AtomicBool>,
) -> Result<cpal::Stream, CaptureError> {
    let config = supported.config();
    let sink = Sink {
        buffer,
        on_level,
        channels: config.channels,
        rate: config.sample_rate,
        last_level: Instant::now(),
        since_level: vec![],
    };
    let stream = match supported.sample_format() {
        SampleFormat::F32 => build::<f32>(device, config, sink, lost),
        SampleFormat::F64 => build::<f64>(device, config, sink, lost),
        SampleFormat::I8 => build::<i8>(device, config, sink, lost),
        SampleFormat::I16 => build::<i16>(device, config, sink, lost),
        SampleFormat::I24 => build::<I24>(device, config, sink, lost),
        SampleFormat::I32 => build::<i32>(device, config, sink, lost),
        SampleFormat::I64 => build::<i64>(device, config, sink, lost),
        SampleFormat::U8 => build::<u8>(device, config, sink, lost),
        SampleFormat::U16 => build::<u16>(device, config, sink, lost),
        SampleFormat::U24 => build::<U24>(device, config, sink, lost),
        SampleFormat::U32 => build::<u32>(device, config, sink, lost),
        SampleFormat::U64 => build::<u64>(device, config, sink, lost),
        other => {
            return Err(CaptureError::Other(format!(
                "unsupported sample format {other}"
            )))
        }
    }
    .map_err(classify)?;
    stream.play().map_err(classify)?;
    Ok(stream)
}

#[cfg(test)]
mod tests {
    use super::*;
    use cpal::SupportedBufferSize;

    fn range(min: u32, max: u32, format: SampleFormat) -> SupportedStreamConfigRange {
        SupportedStreamConfigRange::new(1, min, max, SupportedBufferSize::Unknown, format)
    }

    fn config(rate: u32, format: SampleFormat) -> SupportedStreamConfig {
        SupportedStreamConfig::new(1, rate, SupportedBufferSize::Unknown, format)
    }

    #[test]
    fn default_first_then_each_range_once() {
        let got = candidates::<()>(
            Ok(config(48_000, SampleFormat::F32)),
            vec![
                range(8_000, 48_000, SampleFormat::I16),
                range(48_000, 48_000, SampleFormat::F32),
                range(96_000, 96_000, SampleFormat::I24),
            ],
        )
        .unwrap();
        assert_eq!(
            got,
            vec![
                config(48_000, SampleFormat::F32),
                config(16_000, SampleFormat::I16),
                config(96_000, SampleFormat::I24),
            ]
        );
    }

    #[test]
    fn a_default_that_fails_still_leaves_the_ranges() {
        let got = candidates(
            Err("mix format"),
            vec![range(16_000, 16_000, SampleFormat::I16)],
        )
        .unwrap();
        assert_eq!(got, vec![config(16_000, SampleFormat::I16)]);
    }

    #[test]
    fn nothing_to_try_gives_the_default_error() {
        assert_eq!(candidates(Err("mix format"), vec![]), Err("mix format"));
    }
}
