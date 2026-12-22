//! The engine-agnostic listening loop. The caller owns the cadence and skips ticks while a pass is running.

use std::sync::Arc;

use serde::{Deserialize, Serialize};

use crate::audio::{rms, SAMPLE_RATE};
use crate::text::split_stable;

/// Below this RMS the audio is treated as silence and never sent to the engine, which tends to hallucinate on it.
const SILENCE_RMS: f32 = 0.005;
/// Uncommitted audio longer than this is cut, since Whisper works on windows of about 30 s.
const MAX_UNCOMMITTED: usize = 25 * SAMPLE_RATE;
/// Audio kept after a cut so the next pass has context for the words in progress.
const KEEP_AFTER_COMMIT: usize = 5 * SAMPLE_RATE;

/// Spoken language handed to the engine.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Lang {
    Auto,
    Fr,
    En,
}

/// A speech-to-text engine; implemented with Whisper in the engine task.
pub trait Transcriber: Send + Sync {
    fn transcribe(&self, samples: &[f32], lang: Lang, prompt: &str) -> Result<String, String>;
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum ListenEvent {
    /// `stable` holds everything confirmed so far, `tail` what may still change.
    Partial {
        stable: String,
        tail: String,
    },
    Final {
        text: String,
    },
}

pub struct Listener {
    transcriber: Arc<dyn Transcriber>,
    lang: Lang,
    prompt: String,
    /// Text of the audio before `start`, already committed.
    committed: String,
    /// Index in the caller's buffer where uncommitted audio begins.
    start: usize,
    /// Text of the previous pass over the uncommitted audio.
    prev: String,
}

fn join(head: &str, tail: &str) -> String {
    match (head.is_empty(), tail.is_empty()) {
        (true, _) => tail.to_string(),
        (_, true) => head.to_string(),
        _ => format!("{head} {tail}"),
    }
}

fn norm(word: &str) -> String {
    word.trim_matches(|c: char| !c.is_alphanumeric())
        .to_lowercase()
}

/// Shorter runs are kept: a single repeated word such as "non non" is more likely speech than an echo.
const MIN_OVERLAP: usize = 2;

/// Drops from the start of `text` the longest run of words that repeats the end of `committed`: after a commit the
/// kept audio window is heard again, and those words must not be added twice.
fn strip_overlap(committed: &str, text: &str) -> String {
    let done: Vec<String> = committed.split_whitespace().map(norm).collect();
    let new: Vec<(usize, String)> = {
        let mut out = vec![];
        let mut rest = text;
        let mut base = 0;
        while let Some(i) = rest.find(|c: char| !c.is_whitespace()) {
            let w = &rest[i..];
            let len = w.find(char::is_whitespace).unwrap_or(w.len());
            out.push((base + i + len, norm(&w[..len])));
            base += i + len;
            rest = &rest[i + len..];
        }
        out
    };
    let max = done.len().min(new.len());
    let k = (MIN_OVERLAP..=max)
        .rev()
        .find(|&k| {
            done[done.len() - k..]
                .iter()
                .eq(new[..k].iter().map(|(_, w)| w))
        })
        .unwrap_or(0);
    if k == 0 {
        text.trim().to_string()
    } else {
        text[new[k - 1].0..].trim().to_string()
    }
}

impl Listener {
    pub fn new(t: Arc<dyn Transcriber>, lang: Lang, prompt: String) -> Self {
        Self {
            transcriber: t,
            lang,
            prompt,
            committed: String::new(),
            start: 0,
            prev: String::new(),
        }
    }

    fn uncommitted<'a>(&self, buffer: &'a [f32]) -> &'a [f32] {
        &buffer[self.start.min(buffer.len())..]
    }

    /// Runs one partial pass over the uncommitted audio. A failed pass, silence, or an empty pass while words are
    /// already shown yields nothing, so the text on screen is never blanked: the next tick tries again.
    pub fn tick(&mut self, buffer: &[f32]) -> Option<ListenEvent> {
        let audio = self.uncommitted(buffer);
        let heard = if rms(audio) < SILENCE_RMS {
            None
        } else {
            self.transcriber
                .transcribe(audio, self.lang, &self.prompt)
                .ok()
                .map(|t| strip_overlap(&self.committed, &t))
        };
        let text = match heard {
            Some(text) if !(text.is_empty() && !self.prev.is_empty()) => text,
            _ => {
                self.drop_stale(buffer);
                return None;
            }
        };
        let (mut stable, mut tail) = split_stable(&self.prev, &text);
        // The last word of a pass may be cut mid-word, so it is never stable even when the previous pass agrees.
        if tail.trim().is_empty() {
            if let Some(cut) = stable.trim_end().rfind(char::is_whitespace) {
                tail = stable.split_off(cut);
            } else {
                tail = std::mem::take(&mut stable);
            }
        }
        let stable_all = join(&self.committed, stable.trim());
        let tail = if stable.is_empty()
            && !tail.is_empty()
            && !self.committed.is_empty()
            && !tail.starts_with(' ')
        {
            format!(" {tail}")
        } else {
            tail
        };
        let too_long = audio.len() > MAX_UNCOMMITTED;
        if too_long {
            // The whole pass is committed, tail included: words spoken before the new window would be lost otherwise,
            // and strip_overlap removes the ones heard again inside it.
            self.committed = join(&self.committed, &text);
            self.start = buffer.len().saturating_sub(KEEP_AFTER_COMMIT);
            self.prev.clear();
        } else {
            self.prev = text;
        }
        Some(ListenEvent::Partial {
            stable: stable_all,
            tail,
        })
    }

    /// Only a pass that hears something commits, so while passes keep failing (or hear only silence) the oldest
    /// uncommitted audio is dropped: Whisper would choke on more than its 30 s window. The words already shown are
    /// committed first, as a long pass does, so they stay in the final text; those heard again are stripped later.
    fn drop_stale(&mut self, buffer: &[f32]) {
        if buffer.len().saturating_sub(self.start) > MAX_UNCOMMITTED {
            self.committed = join(&self.committed, &std::mem::take(&mut self.prev));
            self.start = buffer.len() - MAX_UNCOMMITTED;
        }
    }

    /// Final pass over the uncommitted audio; the result is the committed text plus the last text, trimmed.
    pub fn finish(&mut self, buffer: &[f32]) -> Result<ListenEvent, String> {
        let audio = self.uncommitted(buffer);
        let last = if rms(audio) < SILENCE_RMS {
            String::new()
        } else {
            self.transcriber
                .transcribe(audio, self.lang, &self.prompt)?
        };
        Ok(ListenEvent::Final {
            text: join(&self.committed, &strip_overlap(&self.committed, &last))
                .trim()
                .to_string(),
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::Mutex;

    struct Fake {
        script: Mutex<Vec<&'static str>>,
        lens: Mutex<Vec<usize>>,
    }

    impl Fake {
        fn new(script: &[&'static str]) -> Arc<Self> {
            Arc::new(Self {
                script: Mutex::new(script.iter().rev().copied().collect()),
                lens: Mutex::new(vec![]),
            })
        }
    }

    impl Transcriber for Fake {
        fn transcribe(&self, samples: &[f32], _: Lang, _: &str) -> Result<String, String> {
            self.lens.lock().unwrap().push(samples.len());
            self.script
                .lock()
                .unwrap()
                .pop()
                .map(String::from)
                .ok_or("script exhausted".into())
        }
    }

    fn listener(f: &Arc<Fake>) -> Listener {
        Listener::new(f.clone(), Lang::Auto, String::new())
    }

    fn speech(seconds: usize) -> Vec<f32> {
        vec![0.1; seconds * SAMPLE_RATE]
    }

    #[test]
    fn second_pass_confirms_the_words_both_passes_agree_on() {
        let f = Fake::new(&["relance les", "relance les tests"]);
        let mut l = listener(&f);
        let buf = speech(2);
        l.tick(&buf);
        assert_eq!(
            l.tick(&buf),
            Some(ListenEvent::Partial {
                stable: "relance les".into(),
                tail: " tests".into()
            })
        );
    }

    #[test]
    fn the_last_word_is_never_stable_even_when_repeated() {
        let f = Fake::new(&["relance les", "relance les"]);
        let mut l = listener(&f);
        let buf = speech(2);
        l.tick(&buf);
        assert_eq!(
            l.tick(&buf),
            Some(ListenEvent::Partial {
                stable: "relance".into(),
                tail: " les".into()
            })
        );
    }

    #[test]
    fn long_utterance_commits_the_whole_pass_so_tail_words_survive() {
        let f = Fake::new(&["relance les tests", "relance les tests vitest", "et plus"]);
        let mut l = listener(&f);
        l.tick(&speech(10));
        let ev = l.tick(&speech(26));
        assert_eq!(
            ev,
            Some(ListenEvent::Partial {
                stable: "relance les tests".into(),
                tail: " vitest".into()
            })
        );
        let ev = l.tick(&speech(27));
        assert_eq!(*f.lens.lock().unwrap().last().unwrap(), 6 * SAMPLE_RATE);
        match ev {
            Some(ListenEvent::Partial { stable, tail }) => {
                assert!(stable.starts_with("relance les tests"));
                assert_eq!(
                    format!("{stable}{tail}"),
                    "relance les tests vitest et plus"
                );
            }
            other => panic!("unexpected {other:?}"),
        }
    }

    #[test]
    fn re_heard_words_after_a_commit_are_not_duplicated() {
        let f = Fake::new(&[
            "relance les tests",
            "relance les tests vitest",
            "Les tests, vitest",
            "les tests vitest ok",
        ]);
        let mut l = listener(&f);
        l.tick(&speech(10));
        l.tick(&speech(26));
        match l.tick(&speech(27)) {
            Some(ListenEvent::Partial { stable, tail }) => {
                assert_eq!(format!("{stable}{tail}"), "relance les tests vitest");
            }
            other => panic!("unexpected {other:?}"),
        }
        assert_eq!(
            l.finish(&speech(28)),
            Ok(ListenEvent::Final {
                text: "relance les tests vitest ok".into()
            })
        );
    }

    #[test]
    fn a_single_repeated_word_is_kept() {
        assert_eq!(strip_overlap("tu lui dis non", "non merci"), "non merci");
        assert_eq!(strip_overlap("tu lui dis non", "dis non merci"), "merci");
    }

    #[test]
    fn an_empty_pass_after_a_commit_has_an_empty_tail() {
        let f = Fake::new(&["relance les tests", "relance les tests vitest", ""]);
        let mut l = listener(&f);
        l.tick(&speech(10));
        l.tick(&speech(26));
        assert_eq!(
            l.tick(&speech(27)),
            Some(ListenEvent::Partial {
                stable: "relance les tests vitest".into(),
                tail: String::new()
            })
        );
    }

    #[test]
    fn finish_joins_committed_and_last_text() {
        let f = Fake::new(&["relance les tests", "relance les tests vitest", " et plus "]);
        let mut l = listener(&f);
        l.tick(&speech(10));
        l.tick(&speech(26));
        assert_eq!(
            l.finish(&speech(27)),
            Ok(ListenEvent::Final {
                text: "relance les tests vitest et plus".into()
            })
        );
    }

    #[test]
    fn silence_gives_empty_final() {
        let f = Fake::new(&[]);
        let mut l = listener(&f);
        assert_eq!(
            l.finish(&vec![0.0; SAMPLE_RATE]),
            Ok(ListenEvent::Final {
                text: String::new()
            })
        );
        assert!(f.lens.lock().unwrap().is_empty());
    }

    #[test]
    fn failing_passes_keep_at_most_the_last_25_s() {
        let f = Fake::new(&[]);
        let mut l = listener(&f);
        assert_eq!(l.tick(&speech(30)), None);
        f.script.lock().unwrap().push("bonjour");
        assert_eq!(
            l.finish(&speech(31)),
            Ok(ListenEvent::Final {
                text: "bonjour".into()
            })
        );
        assert_eq!(*f.lens.lock().unwrap().last().unwrap(), 26 * SAMPLE_RATE);
    }

    #[test]
    fn words_shown_before_failing_passes_stay_in_the_final_text() {
        let f = Fake::new(&["relance les tests"]);
        let mut l = listener(&f);
        l.tick(&speech(10));
        assert_eq!(l.tick(&speech(30)), None);
        f.script.lock().unwrap().push("vitest");
        assert_eq!(
            l.finish(&speech(31)),
            Ok(ListenEvent::Final {
                text: "relance les tests vitest".into()
            })
        );
    }

    #[test]
    fn long_silence_is_dropped_too() {
        let f = Fake::new(&["bonjour"]);
        let mut l = listener(&f);
        assert_eq!(l.tick(&vec![0.0; 40 * SAMPLE_RATE]), None);
        let mut buf = vec![0.0; 40 * SAMPLE_RATE];
        buf.extend(speech(1));
        l.tick(&buf);
        assert_eq!(*f.lens.lock().unwrap().last().unwrap(), 26 * SAMPLE_RATE);
    }

    #[test]
    fn an_empty_pass_does_not_blank_the_words_shown() {
        let f = Fake::new(&["relance les", "", "relance les tests"]);
        let mut l = listener(&f);
        let buf = speech(2);
        l.tick(&buf);
        assert_eq!(l.tick(&buf), None);
        assert_eq!(
            l.tick(&buf),
            Some(ListenEvent::Partial {
                stable: "relance les".into(),
                tail: " tests".into()
            })
        );
    }

    #[test]
    fn a_failed_pass_gives_no_partial_and_a_failed_final_is_an_error() {
        let f = Fake::new(&[]);
        let mut l = listener(&f);
        assert_eq!(l.tick(&speech(1)), None);
        assert!(l.finish(&speech(1)).is_err());
    }
}
