//! Text helpers for the listening loop: what is stable in a partial transcript, and the prompt that biases Whisper.

/// Default cap, in characters, for the prompt handed to Whisper.
pub const PROMPT_MAX: usize = 600;

/// Splits `cur` into the part already confirmed by the previous pass and the part still moving. A word is stable only
/// when it is whole and identical in both texts, since the last word of a partial pass is often cut or rewritten.
pub fn split_stable(prev: &str, cur: &str) -> (String, String) {
    let mut prev_words = prev.split_whitespace();
    let mut end = 0;
    let mut rest = cur;
    let mut offset = 0;
    loop {
        let trimmed = rest.trim_start();
        let start = offset + (rest.len() - trimmed.len());
        let word_len = trimmed.find(char::is_whitespace).unwrap_or(trimmed.len());
        if word_len == 0 || prev_words.next() != Some(&trimmed[..word_len]) {
            break;
        }
        end = start + word_len;
        offset = end;
        rest = &cur[end..];
    }
    (cur[..end].to_string(), cur[end..].to_string())
}

/// Builds the Whisper prompt from the user's own words, then the names of the agents and projects, so that the words
/// the user cares about win the budget. Stops before the word that would overflow rather than cutting it.
pub fn build_prompt(user: &[String], names: &[String], max_chars: usize) -> String {
    let mut seen = std::collections::HashSet::new();
    let mut out = String::new();
    let mut len = 0;
    for word in user.iter().chain(names) {
        let clean: String = word.chars().filter(|c| !c.is_control()).collect();
        let clean = clean.trim();
        if clean.is_empty() || !seen.insert(clean.to_lowercase()) {
            continue;
        }
        let added = clean.chars().count() + if out.is_empty() { 0 } else { 2 };
        if len + added > max_chars {
            break;
        }
        if !out.is_empty() {
            out.push_str(", ");
        }
        out.push_str(clean);
        len += added;
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    fn s(v: &[&str]) -> Vec<String> {
        v.iter().map(|x| x.to_string()).collect()
    }

    #[test]
    fn split_stable_keeps_whole_matching_words() {
        assert_eq!(
            split_stable("relance les tests", "relance les tests vitest"),
            ("relance les tests".into(), " vitest".into())
        );
    }

    #[test]
    fn split_stable_drops_a_changed_word() {
        assert_eq!(
            split_stable("relance le", "relance les tests"),
            ("relance".into(), " les tests".into())
        );
    }

    #[test]
    fn split_stable_of_nothing_is_all_tail() {
        assert_eq!(split_stable("", "bonjour"), ("".into(), "bonjour".into()));
    }

    #[test]
    fn split_stable_never_cuts_inside_a_multibyte_word() {
        let (a, b) = split_stable("é", "éé tête");
        assert_eq!(format!("{a}{b}"), "éé tête");
        assert_eq!(a, "");
    }

    #[test]
    fn split_stable_of_identical_texts_is_all_stable() {
        assert_eq!(split_stable("a b", "a b"), ("a b".into(), "".into()));
    }

    #[test]
    fn prompt_puts_user_words_first_and_dedups_case_insensitively() {
        assert_eq!(
            build_prompt(&s(&["kl-ledge", "OpenRig"]), &s(&["openrig", "Iris"]), 600),
            "kl-ledge, OpenRig, Iris"
        );
    }

    #[test]
    fn prompt_strips_nul_and_control_characters() {
        assert_eq!(build_prompt(&s(&["a\0b\u{7}c"]), &[], 600), "abc");
    }

    #[test]
    fn prompt_stops_before_the_word_that_overflows() {
        let words: Vec<String> = (0..100).map(|i| format!("word{i:05}x")).collect();
        let p = build_prompt(&words, &[], 50);
        assert!(p.chars().count() <= 50);
        assert!(words.iter().any(|w| p.ends_with(w.as_str())));
        assert_eq!(p, words[..4].join(", "));
    }

    #[test]
    fn prompt_skips_empty_words() {
        assert_eq!(build_prompt(&s(&["", "  ", "a"]), &[], 600), "a");
    }
}
