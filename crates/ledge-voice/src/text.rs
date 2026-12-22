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

/// Builds the Whisper prompt from the user's own words, then the names of the sessions and projects, so that the words
/// the user cares about win the budget. Stops before the word that would overflow rather than cutting it. The words
/// are written in reverse order of importance, the user's first word last: whisper.cpp keeps only the end of a prompt
/// that is too long for it (224 tokens), so the end is where the words that matter must sit. Words are separated by
/// spaces: Whisper imitates its prompt's punctuation, and a comma list made it write commas and drop the final full stop.
pub fn build_prompt(user: &[String], names: &[String], max_chars: usize) -> String {
    let mut seen = std::collections::HashSet::new();
    let mut kept: Vec<String> = vec![];
    let mut len = 0;
    for word in user.iter().chain(names) {
        let clean: String = word.chars().filter(|c| !c.is_control()).collect();
        let clean = clean.trim();
        if clean.is_empty() || !seen.insert(clean.to_lowercase()) {
            continue;
        }
        let added = clean.chars().count() + if kept.is_empty() { 0 } else { 1 };
        if len + added > max_chars {
            break;
        }
        kept.push(clean.to_string());
        len += added;
    }
    kept.reverse();
    kept.join(" ")
}

/// The prompt with about its first half dropped, cut after a space so no word is split: the end of a prompt holds its
/// most important words. Empty when nothing is left to drop.
pub fn shorten_prompt(prompt: &str) -> &str {
    let mid = prompt.len() / 2;
    let mut seps = prompt.match_indices(' ').map(|(i, _)| i);
    let first = seps.next();
    let cut = first
        .into_iter()
        .chain(seps)
        .take_while(|&i| i <= mid)
        .last()
        .or(first);
    cut.map(|i| &prompt[i + 1..]).unwrap_or("")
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
    fn prompt_puts_user_words_last_and_dedups_case_insensitively() {
        assert_eq!(
            build_prompt(&s(&["kl-ledge", "OpenRig"]), &s(&["openrig", "Iris"]), 600),
            "Iris OpenRig kl-ledge"
        );
    }

    #[test]
    fn prompt_is_not_a_comma_list() {
        // A comma-separated prompt makes Whisper write commas and drop the final full stop (« ?, »), measured on
        // large-v3-turbo with French speech; words separated by spaces do not.
        assert!(!build_prompt(&s(&["Otto", "Ledge"]), &s(&["Hold"]), 600).contains(','));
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
        let mut first: Vec<&str> = words[..4].iter().map(String::as_str).collect();
        first.reverse();
        assert_eq!(p, first.join(" "));
    }

    #[test]
    fn prompt_skips_empty_words() {
        assert_eq!(build_prompt(&s(&["", "  ", "a"]), &[], 600), "a");
    }

    #[test]
    fn shortening_keeps_the_end_of_the_prompt_on_a_word_boundary() {
        let p = "aaaa bbbb cccc dddd";
        assert_eq!(shorten_prompt(p), "cccc dddd");
        assert_eq!(shorten_prompt("cccc dddd"), "dddd");
        assert_eq!(shorten_prompt("dddd"), "");
    }

    #[test]
    fn shortening_never_splits_a_multibyte_word() {
        let p = "été 日本語 ü";
        let short = shorten_prompt(p);
        assert!(p.ends_with(short));
        assert!(short.len() < p.len());
    }
}
