// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

// A deliberately finite recognizer. Numeric material must be explained
// by one expression. Never discard an unexpected second date, missing
// year or numeric time and retain a shorter apparent match.

use super::{BuildError, Period, Span, Window, error};

fn month(word: &str) -> Option<u8> {
    Some(match word {
        "janvier" | "january" => 1,
        "février" | "fevrier" | "february" => 2,
        "mars" | "march" => 3,
        "avril" | "april" => 4,
        "mai" | "may" => 5,
        "juin" | "june" => 6,
        "juillet" | "july" => 7,
        "août" | "aout" | "august" => 8,
        "septembre" | "september" => 9,
        "octobre" | "october" => 10,
        "novembre" | "november" => 11,
        "décembre" | "decembre" | "december" => 12,
        _ => return None,
    })
}

fn numeric(token: &str) -> bool {
    token.chars().any(char::is_numeric)
}

fn ambiguous() -> BuildError {
    error("give one absolute date or one explicit range with a year, or use the structured planner")
}

struct Input<'a> {
    text: &'a str,
    words: &'a [(String, Span)],
}

#[derive(Clone, Copy, PartialEq)]
enum Era {
    Bce,
    Ce,
}

struct Point {
    number: u64,
    month: Option<u8>,
    day: Option<u8>,
    era: Option<Era>,
}

impl Point {
    fn period(&self, era: Option<Era>) -> Result<Period, BuildError> {
        if self.number == 0 {
            return Err(error("use 1 BCE or 1 CE, civil year zero is ambiguous"));
        }
        let n = i128::from(self.number);
        let year = if era == Some(Era::Bce) { 1 - n } else { n };
        Ok(Period {
            year: i32::try_from(year).map_err(|_| error("year out of range"))?,
            month: self.month,
            day: self.day,
        })
    }
}

impl Input<'_> {
    fn token(&self, index: usize) -> &str {
        self.words.get(index).map_or("", |(s, _)| s)
    }

    fn gap(&self, left: usize) -> &str {
        let Some((_, right)) = self.words.get(left + 1) else { return "" };
        &self.text[self.words[left].1.end..right.start]
    }

    fn number(&self, index: usize) -> Result<u64, BuildError> {
        self.token(index).parse().map_err(|_| ambiguous())
    }

    fn day(&self, i: usize) -> Result<u8, BuildError> {
        if self.token(i) == "1er" {
            return Ok(1);
        }
        self.token(i).parse().map_err(|_| ambiguous())
    }

    fn era(&self, i: usize) -> Result<(Option<Era>, usize), BuildError> {
        use Era::{Bce, Ce};
        let (era, len) = match (self.token(i), self.token(i + 1), self.token(i + 2)) {
            ("bce" | "bc", _, _) => (Bce, 1),
            ("ce" | "ad", _, _) => (Ce, 1),
            ("b", "c", "e") => (Bce, 3),
            ("b", "c", _) => (Bce, 2),
            ("c", "e", _) => (Ce, 2),
            ("a", "d", _) => (Ce, 2),
            ("av" | "avant", "j", "c") | ("avant", "jésus" | "jesus", "christ") | ("avant", "notre", "ère" | "ere") => {
                (Bce, 3)
            }
            ("ap" | "après" | "apres", "j", "c")
            | ("après" | "apres", "jésus" | "jesus", "christ")
            | ("de", "notre", "ère" | "ere") => (Ce, 3),
            ("av" | "avant", "jc", _) => (Bce, 2),
            ("ap" | "après" | "apres", "jc", _) => (Ce, 2),
            ("av" | "ap" | "avant" | "après" | "apres" | "b", _, _) => return Err(ambiguous()),
            _ => return Ok((None, i)),
        };
        if !self.gap(i - 1).trim().is_empty()
            || (i..i + len - 1)
                .any(|k| !self.gap(k).chars().all(|c| c.is_whitespace() || matches!(c, '.' | '-' | '‑' | '–' | '‐')))
        {
            return Err(ambiguous());
        }
        Ok((Some(era), i + len))
    }

    fn point(&self, first: usize) -> Result<(Point, usize), BuildError> {
        let (_, span) = self.words.get(first).ok_or_else(ambiguous)?;
        let prefix = self.text[..span.start].trim_end();
        if prefix.ends_with(['-', '+', '−', '–', '/', '~', '<', '>', '≈', '≤', '≥']) {
            return Err(ambiguous());
        }
        let mut day = None;
        let mut m = None;
        let (year, next) = if let Some(value) = month(self.token(first)) {
            // "May 1664" or "May 8, 1664".
            if !self.gap(first).trim().is_empty() {
                return Err(ambiguous());
            }
            m = Some(value);
            let mut year = first + 1;
            if numeric(self.token(year + 1)) {
                if !matches!(self.gap(year).trim(), "" | ",") {
                    return Err(ambiguous());
                }
                day = Some(self.day(year)?);
                year += 1;
            }
            (self.number(year)?, year + 1)
        } else if let Some(value) = month(self.token(first + 1)) {
            // "8 mai 1664".
            if !(first..=first + 1).all(|i| self.gap(i).trim().is_empty()) {
                return Err(ambiguous());
            }
            day = Some(self.day(first)?);
            m = Some(value);
            (self.number(first + 2)?, first + 3)
        } else {
            let year =
                if self.token(first) == "1er" && self.token(first + 1) == "au" { 1 } else { self.number(first)? };
            let mut next = first + 1;
            if self.gap(first) == "-" {
                if self.token(first).len() != 4 || self.token(next).len() != 2 {
                    return Err(ambiguous());
                }
                m = Some(self.token(next).parse().map_err(|_| ambiguous())?);
                if self.gap(next) == "-" {
                    next += 1;
                    if self.token(next).len() != 2 {
                        return Err(ambiguous());
                    }
                    day = Some(self.token(next).parse().map_err(|_| ambiguous())?);
                }
                next += 1;
            }
            (year, next)
        };
        let (era, end) = self.era(next)?;
        if m.is_some() && day.is_none() && year <= 31 && era.is_none() {
            // "May 8" is not a request for the entire month in year 8.
            return Err(ambiguous());
        }
        Ok((Point { number: year, month: m, day, era }, end))
    }
}

fn range(start: Point, end: Point, short_day: bool) -> Result<Window, BuildError> {
    // "du 16 au 18 mars 1521" and "between 333 and 331 BCE".
    // Never infer the missing era on the right of a marked year.
    if start.era.is_some() && end.era.is_none() {
        return Err(ambiguous());
    }
    let first =
        if start.month.is_none() && start.era.is_none() && (short_day || start.number <= 31) && end.day.is_some() {
            if !short_day {
                return Err(ambiguous());
            }
            Period { day: Some(u8::try_from(start.number).map_err(|_| ambiguous())?), ..end.period(end.era)? }
        } else {
            start.period(start.era.or(end.era))?
        };
    Ok(Window::Between { start: first, end: end.period(end.era)? })
}

fn qualified(word: &str) -> bool {
    super::super::negation_or_alternative(word)
        || matches!(word, "environ" | "vers" | "circa" | "around" | "approximately" | "about")
        || matches!(word, "depuis" | "since" | "until" | "jusqu" | "dès" | "by")
        || matches!(word, "julien" | "julian" | "grégorien" | "gregorian" | "gregorien")
        || matches!(word, "début" | "debut" | "fin" | "early" | "late" | "milieu" | "middle")
        || matches!(
            word,
            "printemps" | "été" | "automne" | "hiver" | "winter" | "summer" | "spring" | "autumn" | "fall"
        )
}

pub(super) fn parse(text: &str, words: &[(String, Span)]) -> Result<Option<(Window, Span)>, BuildError> {
    let Some(number) = words.iter().position(|(word, _)| numeric(word)) else {
        if words.windows(2).any(|pair| {
            matches!(pair[0].0.as_str(), "en" | "in" | "before" | "after" | "avant" | "après" | "apres")
                && month(&pair[1].0).is_some()
        }) {
            return Err(error("supply a year with the month"));
        }
        return Ok(None);
    };
    let input = Input { text, words };
    // Reject unsupported modifiers instead of treating a qualified
    // date as an exact one. A source may be browsed without dates.
    if words.iter().any(|(word, _)| qualified(word)) {
        return Err(ambiguous());
    }
    let mut at = number;
    if at > 0 && month(input.token(at - 1)).is_some() {
        at -= 1;
    }
    let (left, mut next) = input.point(at)?;
    let mut begin = at;
    // Articles can separate the operator and its argument, e.g.
    // "avant le 8 mai" and "after the year 1500".
    while begin > 0
        && matches!(input.token(begin - 1), "le" | "l" | "the" | "an" | "année" | "annee" | "year" | "on" | "en" | "in")
    {
        begin -= 1;
    }
    let op = if begin == 0 { "" } else { input.token(begin - 1) };
    let separator = match op {
        "entre" => &["et"][..],
        "between" => &["and"][..],
        "du" if input.token(next) == "au" => &["au"][..],
        "de" if matches!(input.token(next), "à" | "a") => &["à", "a"][..],
        "from" => &["to", "through"][..],
        _ => &[][..],
    };
    let window = if !separator.is_empty() {
        begin -= 1;
        if !separator.contains(&input.token(next)) {
            return Err(ambiguous());
        }
        next += 1;
        if matches!(input.token(next), "le" | "the") {
            next += 1;
        }
        let (right, after) = input.point(next)?;
        next = after;
        range(left, right, op == "du")?
    } else {
        let period = left.period(left.era)?;
        match op {
            "avant" | "before" => {
                begin -= 1;
                Window::Before { period }
            }
            "après" | "apres" | "after" => {
                begin -= 1;
                Window::After { period }
            }
            _ => {
                if left.month.is_none() && left.era.is_none() && begin == at && input.token(at).len() < 4 {
                    return Err(ambiguous());
                }
                Window::During { period }
            }
        }
    };
    if words[..at].iter().chain(&words[next..]).any(|(w, _)| month(w).is_some())
        || words[next..].iter().any(|(w, _)| numeric(w))
        || matches!(input.token(next), "to" | "through" | "bce" | "bc" | "ad" | "ce" | "jc")
    {
        return Err(ambiguous());
    }
    let mut end = words[next - 1].1.end;
    if matches!(input.token(next - 1), "c" | "d" | "e") && text[end..].starts_with('.') {
        end += 1;
    }
    if text[end..].trim_start().starts_with(['-', '/', '−', '–', '~', '+', '%']) {
        return Err(ambiguous());
    }
    Ok(Some((window, Span { start: words[begin].1.start, end })))
}
