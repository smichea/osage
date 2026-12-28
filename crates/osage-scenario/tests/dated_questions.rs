// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

use osage_scenario::{
    BuildError, Draft,
    history::{
        Calendar::{self, Gregorian, Julian},
        Date, Period,
    },
    library::{Catalogue, Library, ProductKeys, Recipe},
    questions::{DateConstraint, Fit, Index, Window::*, parse_date},
};

fn year(year: i32) -> Period {
    Period { year, month: None, day: None }
}
fn month(year: i32, m: u8) -> Period {
    Period { month: Some(m), ..self::year(year) }
}
fn day(year: i32, month: u8, day: u8) -> Period {
    Date { year, month, day }.into()
}

#[test]
fn absolute_dates_and_ranges_preserve_the_words_and_civil_precision() {
    let a = day(1521, 3, 16);
    let b = day(1521, 3, 18);
    for (phrase, window) in [
        ("en 1664", During { period: year(1664) }),
        ("en l'an 30", During { period: year(30) }),
        ("8 mai 1664", During { period: day(1664, 5, 8) }),
        ("in May 1664", During { period: month(1664, 5) }),
        ("le 1er août 1300", During { period: day(1300, 8, 1) }),
        ("on May 8, 1664", During { period: day(1664, 5, 8) }),
        ("en 1664-05", During { period: month(1664, 5) }),
        ("1521-03-16", During { period: a }),
        ("entre le 16 mars 1521 et le 18 mars 1521", Between { start: a, end: b }),
        ("du 16 au 18 mars 1521", Between { start: a, end: b }),
        ("du 1er au 18 mars 1521", Between { start: day(1521, 3, 1), end: b }),
        ("from March 16, 1521 through March 18, 1521", Between { start: a, end: b }),
        ("de 1460 à 1461", Between { start: year(1460), end: year(1461) }),
        ("entre 333 et 331 av. J.-C.", Between { start: year(-332), end: year(-330) }),
        ("between 1 BCE and 1 CE", Between { start: year(0), end: year(1) }),
        ("en 333 avant notre ère", During { period: year(-332) }),
        ("12 février 2 avant Jésus-Christ", During { period: day(-1, 2, 12) }),
        ("331 B.C.E.", During { period: year(-330) }),
        ("avant le 8 mai 1664", Before { period: day(1664, 5, 8) }),
        ("before March 1521", Before { period: month(1521, 3) }),
        ("après 333 av. J.‑C.", After { period: year(-332) }),
        ("after the year 1500", After { period: year(1500) }),
        ("en 2147483649 BCE", During { period: year(i32::MIN) }),
        ("2147483647 CE", During { period: year(i32::MAX) }),
    ] {
        let q = format!("À Versailles, {phrase} ?");
        let (actual, span) = parse_date(&q, Gregorian).unwrap_or_else(|e| panic!("{phrase} · {e}")).unwrap();
        assert_eq!(&q[span.start..span.end], phrase);
        assert_eq!(actual, DateConstraint { calendar: Gregorian, window }, "{phrase}");
    }
    assert!(parse_date("Une journée avec François Villon", Julian).unwrap().is_none());
    assert!(parse_date("le 29 février 1500", Julian).unwrap().is_some());
    assert!(parse_date("le 29 février 1500", Gregorian).is_err());
    assert!(parse_date("le 29 février 1 av. J.-C.", Gregorian).unwrap().is_some());
}

#[test]
fn refuse_a_partial_numeric_match_when_the_question_needs_review() {
    for phrase in [
        "en 0",
        "31 avril 1521",
        "29 février 1501",
        "2019-13",
        "1521-1-2",
        "2019-01-00",
        "en 2147483648",
        "2147483650 BCE",
        "-330",
        "+1664",
        "16/03/1521",
        "entre 333 et 331",
        "entre 333 et -331 BCE",
        "entre 331 et 333 avant notre ère",
        "entre 1 BCE et 5",
        "entre 16 et 18 mars 1521",
        "mars ou mai 1664",
        "du 32 au 3 août 1360",
        "le 16 mars",
        "May 8",
        "entre 1521 et",
        "en 1664 à 18h",
        "avant ou après 1664",
        "before or after May 1664",
        "spring 1664",
        "en mai",
        "entre mars et mai 1664",
        "au printemps 1664",
        "en 1664-",
        "après -333",
        "entre 333 et 331 av. J-C et en 1670",
        "entre 333 et 331 av. J-C et en mai",
        "de 331 à 333 avant notre ère",
        "après 331 av.",
        "in 1664 or 1665",
        "1664-",
        "en 1664/1665",
        "pas en 1664",
        "vers 1664",
        "début 1664",
        "1664 julien",
        "avant le 31 février 1664",
        "en 1664--05",
        "autour de 1500 et 1600",
        "en 331 av. J.",
        "1664/",
        "en 9999999999999999999999999999999999999",
    ] {
        assert!(parse_date(phrase, Julian).is_err(), "{phrase}");
    }
}

// Enumerate civil days by hand, independently of Period::bounds. Each row
// names a contiguous slice, including every day, month and whole year.
#[derive(Clone, Copy)]
struct Row {
    period: Period,
    first: usize,
    last: usize,
}

fn grid(calendar: Calendar, middle: i32) -> (Vec<Row>, Vec<Row>) {
    let mut readings = vec![];
    let mut limits = vec![];
    let mut next = 0;
    for y in middle - 1..=middle + 1 {
        let start = next;
        // Only the middle years 0 and 1500 can be leap years here.
        let feb = if y == 0 || y == 1500 && calendar == Julian { 29 } else { 28 };
        for (m, len) in (1..=12).zip([31, feb, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31]) {
            let from = next;
            for d in 1..=len {
                let row = Row { period: day(y, m, d), first: next, last: next };
                readings.push(row);
                if d == 1 || d == len {
                    limits.push(row);
                }
                next += 1;
            }
            let row = Row { period: month(y, m), first: from, last: next - 1 };
            readings.push(row);
            limits.push(row);
        }
        let row = Row { period: year(y), first: start, last: next - 1 };
        readings.push(row);
        limits.push(row);
    }
    (readings, limits)
}

#[test]
fn check_the_complete_reading_against_each_permitted_day() {
    let (mut hits, mut partial, mut outside, mut coarse_extra, mut coarse_lost) = (0, 0, 0, 0, 0);
    for calendar in [Julian, Gregorian] {
        for middle in [0, 1500] {
            let (readings, limits) = grid(calendar, middle);
            for (i, &bound) in limits.iter().enumerate() {
                let period = bound.period;
                let end = limits[(i + 7).min(limits.len() - 1)];
                for window in
                    [During { period }, Before { period }, After { period }, Between { start: period, end: end.period }]
                {
                    let query = DateConstraint { calendar, window };
                    for row in &readings {
                        let y = row.period.year;
                        let by_year = match window {
                            During { .. } => y == period.year,
                            Before { .. } => y < period.year,
                            After { .. } => y > period.year,
                            Between { .. } => (period.year..=end.period.year).contains(&y),
                        };
                        let count = (row.first..=row.last)
                            .filter(|&j| match window {
                                During { .. } => (bound.first..=bound.last).contains(&j),
                                Before { .. } => j < bound.first,
                                After { .. } => j > bound.last,
                                Between { .. } => (bound.first..=end.last).contains(&j),
                            })
                            .count();
                        let expected = if count == 0 {
                            outside += 1;
                            Fit::Outside
                        } else if count == row.last - row.first + 1 {
                            hits += 1;
                            Fit::Within
                        } else {
                            partial += 1;
                            Fit::Partial
                        };
                        coarse_extra += usize::from(by_year && expected != Fit::Within);
                        coarse_lost += usize::from(!by_year && expected == Fit::Within);
                        assert_eq!(query.classify(row.period).unwrap(), expected, "{query} for {}", row.period);
                    }
                }
            }
        }
    }
    println!(
        "{} cases · {hits} inside · {partial} partial · {outside} outside · year-only {coarse_extra} extra / {coarse_lost} lost · any overlap {partial} extra",
        hits + partial + outside
    );
    assert!(coarse_extra > 0 && coarse_lost > 0 && partial > 0);
    for (period, window) in
        [(year(i32::MIN), Before { period: year(i32::MIN) }), (year(i32::MAX), After { period: year(i32::MAX) })]
    {
        assert_eq!(DateConstraint { calendar: Julian, window }.classify(period).unwrap(), Fit::Outside);
    }
}

const BATTLE: &str = include_str!("data/messenger.json");
const LAND: &str = include_str!("data/sighting.json");
const SCORE: &str = include_str!("data/score.json");
const POET: &str = include_str!("data/verse.json");
const WITNESS: &str = include_str!("data/witness.json");

fn index() -> Index {
    Index::new(serde_json::from_str(include_str!("data/questions.json")).unwrap()).unwrap()
}
fn proposal(query: &str, data: &str) -> Result<(Catalogue, Recipe), BuildError> {
    index().propose(query, Draft::from_json(data).unwrap(), "local", ProductKeys::named("control", 1))
}

fn blocked<T>(result: Result<T, BuildError>, expected: &str) {
    let Err(BuildError::Invalid { path, reason }) = result else {
        panic!("expected a date check for {expected}");
    };
    assert_eq!(path, "question.date");
    assert!(reason.contains(expected), "{reason}");
}

#[test]
fn the_date_constrains_every_author_path_even_after_reopening_a_saved_proposal() {
    for (q, data, id, reason) in [
        ("La bataille entre Alexandre le Grand et Darius en 333 av. J.-C.", BATTLE, 2, "outside"),
        ("Lully à Versailles avant le 8 mai 1664", SCORE, 2, "outside"),
        ("Magellan à Samar le 17 mars 1521", LAND, 1, "outside"),
        ("Une journée avec François Villon le 11 février 1461", POET, 1, "partly overlaps"),
        ("La crucifixion du Christ après 30", WITNESS, 2, "outside"),
        ("Lully à Versailles en juin 1664", SCORE, 2, "outside"),
        ("Alexandre et Darius après octobre 331 BCE", BATTLE, 2, "partly overlaps"),
    ] {
        let (c, p) = proposal(q, data).unwrap();
        assert_eq!(p.brief.readings, Draft::from_json(data).unwrap().brief.readings);
        assert!(p.brief.choice.is_none());
        let serialized = serde_json::to_string(&p).unwrap();
        assert!(!serialized.contains(q));
        let mut r: Recipe = serde_json::from_str(&serialized).unwrap();
        let l = Library::new(c).unwrap();
        blocked(l.review(&r, id), reason);
        blocked(l.resolve_history(&r, id), reason);
        blocked(l.preview(&r, id), reason);
        blocked(l.choose(&r, id, "A new assumption."), reason);
        r.brief.choice = Some(osage_scenario::history::Choice { selected: id, rationale: "Choose directly".into() });
        blocked(l.compile(&r), reason);
        blocked(l.link(&r, &[]), reason);
        // Hand-written recipes also obey their requested dates.
        r.reviewed = None;
        blocked(l.compile(&r), reason);
    }
    blocked(proposal("Lully à Versailles le 31 février 1664", SCORE), "invalid");
}

#[test]
fn all_seven_compatible_choices_keep_the_same_run_and_the_same_documentary_questions() {
    use osage_scenario::{archive::save, run::Run, simulate_until};
    let mut count = 0;
    for (plain, phrase, data) in [
        ("Alexandre et Darius", "entre 333 et 331 av. J.-C.", BATTLE),
        ("Lully à Versailles", "en mai 1664", SCORE),
        ("Magellan à Samar", "du 16 au 18 mars 1521", LAND),
        ("Une journée avec François Villon", "en 1461", POET),
        ("La crucifixion du Christ", "en 30", WITNESS),
    ] {
        let (c, old) = proposal(plain, data).unwrap();
        let (catalogue, dated) = proposal(&format!("{plain} {phrase}"), data).unwrap();
        assert_eq!(catalogue, c);
        assert_eq!(dated.brief, old.brief);
        assert_ne!(dated.reviewed, old.reviewed);
        assert!(!serde_json::to_string(&old).unwrap().contains("requested_date"));
        let library = Library::new(c).unwrap();
        let duration = Draft::from_json(data).unwrap().duration;
        for row in &dated.brief.readings {
            let before = library.choose(&old, row.id, "Test the selected reading.");
            let next = library.choose(&dated, row.id, "Test the selected reading.");
            match (before, next) {
                (Ok(a), Ok(b)) => {
                    let play = |recipe: &Recipe| {
                        let mut r = Run::new(1, library.compile(recipe).unwrap());
                        simulate_until(&mut r, duration).unwrap();
                        save(&r).unwrap()
                    };
                    assert_eq!(play(&a), play(&b));
                    count += 1;
                }
                (Err(a), Err(b)) => assert_eq!(a, b),
                _ => panic!("a compatible question changed the source on {plain}"),
            }
        }
    }
    assert_eq!(count, 7);
    let (c, p) = proposal("Magellan à Samar le 17 mars 1521", LAND).unwrap();
    let l = Library::new(c).unwrap();
    assert!(l.resolve_history(&p, 2).is_ok());
    assert!(matches!(l.choose(&p, 2, "A landing."), Err(BuildError::Place(_))));
}

#[test]
fn a_new_period_or_calendar_needs_a_fresh_review_even_if_it_keeps_the_same_event() {
    let (catalogue, r) = proposal("Alexandre et Darius en 333 av. J.-C.", BATTLE).unwrap();
    let library = Library::new(catalogue.clone()).unwrap();
    let chosen = library.choose(&r, 1, "Inspect Issus.").unwrap();
    assert_eq!(library.resolve_history(&r, 1).unwrap().date, year(-332));
    assert_eq!(library.compile(&chosen).unwrap().reading().id, 1);
    let date = r.requested_date.unwrap();
    for change in [
        None,
        Some(DateConstraint { calendar: Gregorian, ..date }),
        Some(DateConstraint { window: Between { start: year(-332), end: year(-330) }, ..date }),
    ] {
        let mut tampered = r.clone();
        tampered.requested_date = change;
        assert!(matches!(library.choose(&tampered,1,"Try again."),Err(BuildError::Invalid{path,..}) if path=="review"));
        assert!(matches!(library.resolve_history(&tampered,1), Err(BuildError::Invalid{path,..}) if path=="review"));
        tampered.brief.choice = chosen.brief.choice.clone();
        assert!(matches!(library.compile(&tampered),Err(BuildError::Invalid{path,..}) if path=="review"));
    }
    let mut revised = catalogue;
    revised.settings[0].data.history.calendar = Gregorian;
    let other = Library::new(revised).unwrap();
    assert!(matches!(other.resolve_history(&r,1), Err(BuildError::Invalid{path,..}) if path=="review"));
    let mut manual = chosen;
    manual.reviewed = None;
    blocked(other.compile(&manual), "requested Julian");
}

#[test]
fn five_dated_questions_preserve_the_source_cues_before_assembly() {
    let questions = [
        ("La bataille entre Alexandre le Grand et Darius", "entre 333 et 331 av. J.-C.", Julian),
        ("Magellan à Samar", "le 16 mars 1521", Julian),
        ("Lully à Versailles", "en mai 1664", Gregorian),
        ("Une journée avec François Villon", "après 1460", Julian),
        ("La crucifixion du Christ", "en 30", Julian),
    ];
    let guide = index();
    let dated = questions.map(|(plain, phrase, calendar)| {
        let text = format!("{plain} {phrase}");
        assert_eq!(guide.suggest(&text), guide.suggest(plain));
        let (_, span) = parse_date(&text, calendar).unwrap().unwrap();
        assert_eq!(&text[span.start..span.end], phrase);
        (text, calendar)
    });
    if !cfg!(debug_assertions) {
        use std::{hint::black_box, time::Instant};
        let mut samples = [vec![], vec![]];
        for i in 0..21 {
            for dates in [i % 2 == 0, i % 2 != 0] {
                let t = Instant::now();
                for _ in 0..1000 {
                    for (text, calendar) in &dated {
                        if dates {
                            black_box(parse_date(black_box(text), *calendar).unwrap());
                        } else {
                            black_box(guide.suggest(black_box(text)));
                        }
                    }
                }
                samples[usize::from(dates)].push(t.elapsed().as_micros());
            }
        }
        for (i, mut row) in samples.into_iter().enumerate() {
            row.sort_unstable();
            println!(
                "{} · 5000 queries · 21 samples µs min/median/max {}/{}/{}",
                ["cues", "dates"][i],
                row[0],
                row[10],
                row[20]
            );
        }
    }
}
