//! Cleaning the text riders send before anyone else sees it.

use crate::wire::{CHAT_MAX_CHARS, NAME_MAX_CHARS, ROOM_CODE_MAX_CHARS, ROOM_CODE_MIN_CHARS};

/// The name a rider gets when theirs cleans down to nothing.
pub const FALLBACK_NAME: &str = "Rider";

/// Characters that draw nothing themselves but change how the text around them is laid out
/// (zero-width marks and the controls that reverse text direction). Left in, a name could hide
/// characters or run backwards over the rest of someone's screen.
fn is_invisible(c: char) -> bool {
    matches!(c, '\u{200B}'..='\u{200F}' | '\u{202A}'..='\u{202E}' | '\u{2060}'..='\u{2069}' | '\u{FEFF}' | '\u{00AD}')
}

/// One line of visible text: control and invisible characters removed, runs of whitespace
/// (including line breaks) reduced to one space, cut to `max_chars` characters.
fn clean_line(text: &str, max_chars: usize) -> String {
    let mut out = String::new();
    let mut count = 0;
    let mut gap = false;
    for c in text.chars() {
        if c.is_whitespace() {
            gap = true;
            continue;
        }
        if c.is_control() || is_invisible(c) {
            continue;
        }
        let needed = if gap && count > 0 { 2 } else { 1 };
        if count + needed > max_chars {
            break;
        }
        if needed == 2 {
            out.push(' ');
        }
        out.push(c);
        count += needed;
        gap = false;
    }
    out
}

/// A display name fit to show to others. Never empty.
pub fn clean_name(name: &str) -> String {
    let cleaned = clean_line(name, NAME_MAX_CHARS);
    if cleaned.is_empty() { FALLBACK_NAME.to_owned() } else { cleaned }
}

/// A chat line fit to show to others, or `None` when nothing visible is left of it.
pub fn clean_chat(text: &str) -> Option<String> {
    let cleaned = clean_line(text, CHAT_MAX_CHARS);
    (!cleaned.is_empty()).then_some(cleaned)
}

/// The room a code names: letters and digits only, compared without regard to case, so a code
/// read out loud or typed on a phone still lands in the same room. `None` when it is not a code.
pub fn room_code(code: &str) -> Option<String> {
    let code = code.trim();
    let ok = (ROOM_CODE_MIN_CHARS..=ROOM_CODE_MAX_CHARS).contains(&code.len())
        && code.bytes().all(|b| b.is_ascii_alphanumeric());
    ok.then(|| code.to_ascii_uppercase())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn names_are_trimmed_cleaned_and_capped() {
        assert_eq!(clean_name("  Loran  "), "Loran");
        assert_eq!(clean_name("Mila\n\tde   Vries"), "Mila de Vries");
        assert_eq!(clean_name("a\u{0007}b\u{202E}c\u{200B}d"), "abcd");
        assert_eq!(clean_name(""), "Rider");
        assert_eq!(clean_name(" \u{200B}\n "), "Rider");
        let long = clean_name(&"é".repeat(100));
        assert_eq!(long.chars().count(), 24, "capped in characters, not bytes");
        // A cut never leaves a space at the end.
        assert_eq!(clean_name(&format!("{} tail", "x".repeat(23))), "x".repeat(23));
    }

    #[test]
    fn chat_is_one_capped_line_or_nothing() {
        assert_eq!(clean_chat(" on your   left\r\nnow ").as_deref(), Some("on your left now"));
        assert_eq!(clean_chat(" \n\u{0000} "), None);
        assert_eq!(clean_chat(&"z".repeat(500)).map(|text| text.chars().count()), Some(200));
    }

    #[test]
    fn room_codes_are_short_alphanumeric_and_case_blind() {
        assert_eq!(room_code("km7q2x").as_deref(), Some("KM7Q2X"));
        assert_eq!(room_code(" ABCD ").as_deref(), Some("ABCD"));
        assert_eq!(room_code("ABCDEFGH1234").as_deref(), Some("ABCDEFGH1234"));
        for bad in ["", "abc", "ABCDEFGH12345", "ab cd", "abc-d", "abcé", "../../x"] {
            assert_eq!(room_code(bad), None, "{bad:?}");
        }
    }
}
