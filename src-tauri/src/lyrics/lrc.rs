use super::{LyricLine, Word};
use unicode_segmentation::UnicodeSegmentation;

pub fn parse_lrc(src: &str, duration_ms: u64) -> Vec<LyricLine> {
    let mut lines = Vec::new();
    let mut starts = Vec::new();
    let mut offset = 0;

    for source_line in src.lines() {
        let mut text = source_line.trim_start_matches('\u{feff}').trim_start();
        while let Some((tag, rest)) = text.strip_prefix('[').and_then(|text| text.split_once(']')) {
            if let Some(start_ms) = parse_timestamp(tag) {
                starts.push(start_ms);
            } else if let Some(value) = tag.strip_prefix("offset:") {
                if let Ok(value) = value.trim().parse::<i64>() {
                    offset = value;
                }
            } else if !matches!(
                tag.split_once(':').map(|(key, _)| key),
                Some("ar" | "ti" | "al" | "by" | "length")
            ) {
                break;
            }
            text = rest.trim_start();
        }

        for start_ms in starts.drain(..) {
            let (text, words) = parse_line_text(text, start_ms);
            let word_timed = !words.is_empty();
            lines.push(LyricLine {
                start_ms,
                end_ms: 0,
                text,
                words,
                word_timed,
            });
        }
    }

    // LRC convention: a positive offset shows lyrics sooner, so shift by -offset.
    let shift = offset.saturating_neg();
    for line in &mut lines {
        line.start_ms = line.start_ms.saturating_add_signed(shift);
        for word in &mut line.words {
            word.start_ms = word.start_ms.saturating_add_signed(shift);
        }
    }
    lines.sort_by_key(|line| line.start_ms);

    for index in 0..lines.len() {
        let end_ms = lines.get(index + 1).map_or_else(
            || duration_ms.max(lines[index].start_ms),
            |next| next.start_ms,
        );
        let line = &mut lines[index];
        line.end_ms = end_ms;
        if line.words.is_empty() {
            assign_word_times(line);
        }
    }

    lines
}

fn parse_timestamp(tag: &str) -> Option<u64> {
    fn decimal(digits: &str) -> Option<u64> {
        if digits.bytes().all(|byte| byte.is_ascii_digit()) {
            digits.parse().ok()
        } else {
            None
        }
    }

    let (minutes, seconds) = tag.split_once(':')?;
    let (seconds, millis) = match seconds.split_once('.') {
        Some((seconds, fraction)) => {
            let millis = match fraction.len() {
                2 => decimal(fraction)? * 10,
                3 => decimal(fraction)?,
                _ => return None,
            };
            (seconds, millis)
        }
        None => (seconds, 0),
    };
    let seconds = decimal(seconds)?;
    if seconds >= 60 {
        return None;
    }
    decimal(minutes)?
        .checked_mul(60_000)?
        .checked_add(seconds * 1_000 + millis)
}

fn parse_line_text(text: &str, line_start_ms: u64) -> (String, Vec<Word>) {
    let mut words = Vec::new();
    let mut tag_start = None;
    let mut segment_start = 0;
    let mut word_start_ms = line_start_ms;

    for (index, delimiter) in text.match_indices(['<', '>']) {
        if delimiter == "<" {
            tag_start = Some(index);
        } else if let Some(start) = tag_start.take()
            && let Some(timestamp) = parse_timestamp(&text[start + 1..index])
        {
            push_tagged_word(&mut words, &text[segment_start..start], word_start_ms);
            segment_start = index + 1;
            word_start_ms = timestamp;
        }
    }

    if segment_start == 0 {
        return (text.trim().into(), words);
    }
    push_tagged_word(&mut words, &text[segment_start..], word_start_ms);
    if let Some(word) = words.last_mut() {
        word.text.truncate(word.text.trim_end().len());
    }

    let text = words.iter().map(|word| word.text.as_str()).collect();
    (text, words)
}

fn push_tagged_word(words: &mut Vec<Word>, text: &str, start_ms: u64) {
    let text = if words.is_empty() {
        text.trim_start()
    } else {
        text
    };
    if text.trim().is_empty() {
        if let Some(word) = words.last_mut() {
            word.text.push_str(text);
        }
    } else {
        words.push(Word {
            start_ms,
            text: text.into(),
        });
    }
}

pub fn split_words(text: &str) -> Vec<String> {
    let mut words = Vec::new();
    let mut word_start = 0;
    let mut has_word = false;
    // Use grapheme boundaries to keep each cluster intact across word segments.
    let mut grapheme_starts = text
        .grapheme_indices(true)
        .map(|(index, _)| index)
        .peekable();
    let mut mark_boundary = |index| {
        while grapheme_starts.next_if(|start| *start < index).is_some() {}
        if grapheme_starts.peek() == Some(&index) {
            if has_word {
                words.push(text[word_start..index].into());
                word_start = index;
            }
            has_word = true;
        }
    };

    let mut segment_start = 0;
    for segment in text.split_word_bounds() {
        if segment
            .chars()
            .any(|ch| matches!(ch, '\u{3040}'..='\u{30ff}' | '\u{3400}'..='\u{9fff}'))
        {
            for (index, _) in segment.grapheme_indices(true) {
                mark_boundary(segment_start + index);
            }
        } else if segment.chars().any(|ch| {
            ch.is_alphanumeric()
                || matches!(ch, '\u{1f000}'..='\u{1faff}' | '\u{2600}'..='\u{27bf}' | '\u{fe0f}')
        }) {
            mark_boundary(segment_start);
        }
        segment_start += segment.len();
    }
    if !text.is_empty() {
        words.push(text[word_start..].into());
    }

    words
}

pub fn assign_word_times(line: &mut LyricLine) {
    // Round the reveal window and the word offsets using integer arithmetic.
    let duration = u128::from(line.end_ms.saturating_sub(line.start_ms));
    // Cap the window so a line before a long instrumental still reveals at singing pace.
    const MAX_REVEAL_MS: u128 = 6_000;
    let window = ((85 * duration + 50) / 100).min(MAX_REVEAL_MS);
    let pieces: Vec<_> = split_words(&line.text)
        .into_iter()
        .map(|text| {
            let weight = text
                .graphemes(true)
                .filter(|g| !g.trim().is_empty())
                .count()
                .max(1);
            (text, weight as u128)
        })
        .collect();
    let total: u128 = pieces.iter().map(|(_, weight)| weight).sum();
    let mut before = 0;

    line.words = pieces
        .into_iter()
        .map(|(text, weight)| {
            let elapsed = (window * before + total / 2) / total;
            before += weight;
            Word {
                start_ms: line.start_ms + elapsed as u64,
                text,
            }
        })
        .collect();
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_basic() {
        let lines = parse_lrc("[00:01.00]a b\n[00:03.50]c", 5_000);

        assert_eq!(lines.len(), 2);
        assert_eq!((lines[0].start_ms, lines[0].end_ms), (1_000, 3_500));
        assert_eq!((lines[1].start_ms, lines[1].end_ms), (3_500, 5_000));
        assert_eq!(lines[0].text, "a b");
        assert_eq!(lines[1].text, "c");
    }

    #[test]
    fn multiple_timestamps_one_line() {
        let lines = parse_lrc("[00:10.00][00:01.00]x", 5_000);

        assert_eq!(lines.len(), 2);
        assert_eq!((lines[0].start_ms, lines[0].end_ms), (1_000, 10_000));
        assert_eq!((lines[1].start_ms, lines[1].end_ms), (10_000, 10_000));
        assert!(lines.iter().all(|line| line.text == "x"));
    }

    #[test]
    fn ignores_metadata_tags_and_applies_offset() {
        let lines = parse_lrc("[ar:A]\n[ti:T]\n[offset:+500]\n[00:01.00]hi", 3_000);

        assert_eq!(lines.len(), 1);
        // LRC convention: a positive offset shows lyrics sooner (time - offset).
        assert_eq!(lines[0].start_ms, 500);

        let lines = parse_lrc("[00:00.123] hi \n[00:01] again \n[offset:-200]", 3_000);

        assert_eq!(lines.len(), 2);
        assert_eq!(lines[0].start_ms, 323);
        assert_eq!(lines[1].start_ms, 1_200);
        assert_eq!(lines[1].text, "again");
    }

    #[test]
    fn enhanced_word_tags() {
        let lines = parse_lrc("[00:01.00]<00:01.00>hey <00:01.40>you", 3_000);

        assert_eq!(lines[0].text, "hey you");
        assert_eq!(
            lines[0].words,
            [
                Word {
                    start_ms: 1_000,
                    text: "hey ".into()
                },
                Word {
                    start_ms: 1_400,
                    text: "you".into()
                },
            ]
        );

        let shifted = parse_lrc(
            "[00:00.10]<00:00.10>hey <00:00.400>you\n[offset:-200]",
            3_000,
        );
        assert_eq!(word_starts(&shifted[0]), [300, 600]);
    }

    #[test]
    fn long_gap_does_not_stretch_word_reveal() {
        // A line followed by a 30 s instrumental must still reveal at singing pace.
        let mut line = LyricLine { start_ms: 0, end_ms: 30_000, text: "aa bbbb".into(), words: Vec::new(), word_timed: false };
        line.words = split_words(&line.text).into_iter().map(|text| Word { start_ms: 0, text }).collect();
        assign_word_times(&mut line);
        assert!(line.words[1].start_ms <= 2_000, "second word at {}", line.words[1].start_ms);
    }

    fn word_starts(line: &LyricLine) -> Vec<u64> {
        line.words.iter().map(|word| word.start_ms).collect()
    }

    #[test]
    fn proportional_split() {
        let mut line = LyricLine {
            start_ms: 0,
            end_ms: 1_000,
            text: "aa bbbb".into(),
            words: Vec::new(),
            word_timed: false,
        };

        assign_word_times(&mut line);

        assert_eq!(word_starts(&line), [0, 283]);
        assert_eq!(line.words[0].text, "aa ");
    }

    #[test]
    fn empty_line_is_gap() {
        let lines = parse_lrc("[00:05.00]", 6_000);

        assert_eq!(lines.len(), 1);
        assert_eq!(lines[0].text, "");
        assert!(lines[0].words.is_empty());
    }

    #[test]
    fn split_turkish() {
        assert_eq!(
            split_words("İstanbul'da ışıklar"),
            ["İstanbul'da ", "ışıklar"]
        );
    }

    #[test]
    fn split_japanese() {
        assert_eq!(split_words("夜空に"), ["夜", "空", "に"]);
    }

    #[test]
    fn split_emoji() {
        for text in ["go 🔥🔥", "go 👩🏽‍🚀👨‍👩‍👧‍👦"] {
            let words = split_words(text);
            assert!((2..=3).contains(&words.len()));
            assert_eq!(words.concat(), text);

            let mut boundaries = text
                .grapheme_indices(true)
                .map(|(index, _)| index)
                .chain(std::iter::once(text.len()));
            let mut end = 0;
            for word in words {
                end += word.len();
                assert!(boundaries.any(|boundary| boundary == end));
            }
        }
    }

    #[test]
    fn split_roundtrip() {
        let text = "Hello, world! nasılsın?";
        let words = split_words(text);

        assert_eq!(words, ["Hello, ", "world! ", "nasılsın?"]);
        assert_eq!(words.concat(), text);
    }
}
