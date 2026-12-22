//! What the processor must offer before whisper.cpp may run on it. The engine is compiled for AVX2 (`GGML_NATIVE` in
//! `.cargo/config.toml`): on an older processor its first instruction would end the whole app, with no error to catch.

/// The instruction sets the engine's build uses that `has` does not report, by name.
fn lacking(has: &[(&'static str, bool)]) -> Vec<&'static str> {
    has.iter().filter(|(_, on)| !on).map(|(n, _)| *n).collect()
}

/// The instruction sets the engine needs and this processor, or its Windows, does not offer. Empty when it can run.
#[cfg(target_arch = "x86_64")]
pub fn missing_cpu_features() -> Vec<&'static str> {
    use std::arch::is_x86_feature_detected as has;
    lacking(&[
        ("SSE4.2", has!("sse4.2")),
        ("AVX", has!("avx")),
        ("AVX2", has!("avx2")),
        ("FMA", has!("fma")),
        ("F16C", has!("f16c")),
        ("BMI1", has!("bmi1")),
        ("BMI2", has!("bmi2")),
        ("LZCNT", has!("lzcnt")),
    ])
}

/// Only the x64 build asks for more than its architecture's baseline.
#[cfg(not(target_arch = "x86_64"))]
pub fn missing_cpu_features() -> Vec<&'static str> {
    lacking(&[])
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_processor_with_everything_lacks_nothing() {
        assert!(lacking(&[("AVX", true), ("AVX2", true)]).is_empty());
    }

    #[test]
    fn what_is_missing_is_named() {
        assert_eq!(
            lacking(&[("AVX", true), ("AVX2", false), ("FMA", false)]),
            ["AVX2", "FMA"]
        );
    }
}
