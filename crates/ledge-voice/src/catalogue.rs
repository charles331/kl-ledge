//! The two Whisper models Ledge can download, with their pinned size and checksum.

use serde::{Deserialize, Serialize};

/// Free space kept on top of the model so the disk is never filled to the brim.
pub const MARGIN: u64 = 1 << 30;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum ModelId {
    Turbo,
    Small,
}

#[derive(Debug, PartialEq, Eq)]
pub struct ModelSpec {
    pub id: ModelId,
    pub file: &'static str,
    pub url: &'static str,
    pub size: u64,
    pub sha256: &'static str,
}

const SPECS: [ModelSpec; 2] = [
    ModelSpec {
        id: ModelId::Turbo,
        file: "ggml-large-v3-turbo.bin",
        url: "https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-large-v3-turbo.bin",
        size: 1_624_555_275,
        sha256: "1fc70f774d38eb169993ac391eea357ef47c88757ef72ee5943879b7e8e2bc69",
    },
    ModelSpec {
        id: ModelId::Small,
        file: "ggml-small.bin",
        url: "https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-small.bin",
        size: 487_601_967,
        sha256: "1be3a9b2063867b937e64e2ec7483364a79917e157fa98c5d94b5c1fffea987b",
    },
];

pub fn spec(id: ModelId) -> &'static ModelSpec {
    match id {
        ModelId::Turbo => &SPECS[0],
        ModelId::Small => &SPECS[1],
    }
}

/// Bytes still missing for the download to fit with the margin; 0 when it fits.
pub fn missing_space(free: u64, id: ModelId) -> u64 {
    (spec(id).size + MARGIN).saturating_sub(free)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn missing_space_is_zero_when_it_fits() {
        assert_eq!(
            missing_space(spec(ModelId::Small).size + MARGIN, ModelId::Small),
            0
        );
    }

    #[test]
    fn missing_space_reports_the_whole_need_on_an_empty_disk() {
        assert_eq!(
            missing_space(0, ModelId::Small),
            spec(ModelId::Small).size + MARGIN
        );
    }

    #[test]
    fn missing_space_reports_the_shortfall() {
        let need = spec(ModelId::Turbo).size + MARGIN;
        assert_eq!(missing_space(need - 7, ModelId::Turbo), 7);
    }

    #[test]
    fn ids_serialize_in_lowercase() {
        assert_eq!(serde_json::to_string(&ModelId::Turbo).unwrap(), "\"turbo\"");
        assert_eq!(
            serde_json::from_str::<ModelId>("\"small\"").unwrap(),
            ModelId::Small
        );
    }

    #[test]
    fn specs_are_consistent() {
        for id in [ModelId::Turbo, ModelId::Small] {
            let s = spec(id);
            assert_eq!(s.id, id);
            assert!(s.url.ends_with(s.file));
            assert!(s
                .url
                .starts_with("https://huggingface.co/ggerganov/whisper.cpp/resolve/main/"));
            assert_eq!(s.sha256.len(), 64);
            assert!(s
                .sha256
                .bytes()
                .all(|b| b.is_ascii_hexdigit() && !b.is_ascii_uppercase()));
        }
    }
}
