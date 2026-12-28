// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

use super::*;

fn day(day: u8) -> Date {
    Date { year: 1521, month: 3, day }
}

fn claim(id: u64) -> Assertion {
    Assertion {
        id,
        subject: 4,
        property: "place".into(),
        value: format!("reading {id}"),
        valid_from: day(16).into(),
        valid_until: Some(day(18).into()),
        known_from: 2,
        known_until: None,
        status: Status::Supported,
        source: Some(Source {
            locator: "log p.1".into(),
            revision: "edition 2".into(),
            rights: "CC0".into(),
            approved: true,
        }),
        rationale: None,
        approved: false,
    }
}

fn case() -> History {
    History {
        date: day(16).into(),
        calendar: Calendar::Julian,
        original_expression: Some("at daybreak".into()),
        revision: 2,
        assertions: vec![claim(10)],
        transitions: vec![],
        choices: vec![],
        required: vec![Gap { subject: 4, property: "place".into() }],
    }
}

#[test]
fn both_axes_are_half_open_and_late_corrections_do_not_rewrite_early_catalogues() {
    let mut h = case();
    h.assertions[0].known_until = Some(5);
    h.assertions.push(Assertion { known_from: 5, ..claim(11) });
    for date in 15..=18 {
        h.date = day(date).into();
        for revision in 1..=6 {
            h.revision = revision;
            let slice = resolve(&h).unwrap();
            let covered = (16..18).contains(&date) && revision >= 2;
            assert_eq!(slice.contains(10), covered && revision < 5);
            assert_eq!(slice.contains(11), covered && revision >= 5);
            assert_eq!(slice.gaps.is_empty(), covered);
            assert_eq!(slice.original_expression, h.original_expression);
        }
    }
    h.date = day(17).into();
    h.revision = 2;
    assert_eq!(resolve(&h).unwrap().selected[&10], h.assertions[0]);
}

#[test]
fn reject_invalid_target_and_inactive_claim_dates() {
    let mut h = case();
    for (year, gregorian, julian) in
        [(0, true, true), (-100, false, true), (1500, false, true), (1600, true, true), (1901, false, false)]
    {
        h.date = Date { year, month: 2, day: 29 }.into();
        h.calendar = Calendar::Gregorian;
        assert_eq!(resolve(&h).is_ok(), gregorian);
        h.calendar = Calendar::Julian;
        assert_eq!(resolve(&h).is_ok(), julian);
    }
    for (month, d) in [(0, 1), (3, 0), (4, 31), (2, 30), (13, 1)] {
        let bad = Date { year: 1521, month, day: d };
        let mut h = case();
        h.date = bad.into();
        assert_eq!(resolve(&h).unwrap_err(), [Diagnostic::InvalidDate(bad)]);
        h.date = day(16).into();
        h.assertions[0].known_from = 50;
        h.assertions[0].valid_until = Some(bad.into());
        assert!(resolve(&h).is_err());
    }
    let mut h = case();
    h.assertions[0].valid_until = Some(day(16).into());
    assert!(resolve(&h).is_err());
    h.assertions[0].valid_until = None;
    h.assertions[0].known_until = Some(2);
    assert!(resolve(&h).is_err());
}

#[test]
fn conflicts_need_exactly_one_current_choice_and_retain_the_reason() {
    let mut h = case();
    h.assertions.extend([claim(40), claim(20)]);
    let errors = resolve(&h).unwrap_err();
    assert_eq!(errors, [Diagnostic::Conflict { subject: 4, property: "place".into(), candidates: vec![10, 20, 40] }]);
    h.assertions.reverse();
    assert_eq!(resolve(&h).unwrap_err(), errors);
    let choice = Choice { selected: 20, rationale: "closer survey".into() };
    h.choices.push(choice.clone());
    let slice = resolve(&h).unwrap();
    assert_eq!(slice.selected.len(), 1);
    assert!(slice.contains(20));
    assert_eq!(slice.alternatives[&20], [10, 40]);
    assert_eq!(slice.choices[&20], choice);
    h.assertions.rotate_left(1);
    assert_eq!(resolve(&h).unwrap(), slice);
    for id in [10, 20, 99] {
        h.choices.push(Choice { selected: id, ..choice.clone() });
        assert!(resolve(&h).is_err());
        h.choices.pop();
    }
    h.choices[0].rationale = " ".into();
    assert!(resolve(&h).is_err());
    h.choices[0] = choice;
    h.date = day(18).into();
    assert!(resolve(&h).is_err());
}

#[test]
fn rights_and_justifications_are_independent() {
    let mut h = case();
    h.assertions[0].approved = true;
    h.assertions[0].source.as_mut().unwrap().approved = false;
    assert!(resolve(&h).is_err());
    for field in ["locator", "revision", "rights"] {
        let mut h = case();
        let source = h.assertions[0].source.as_mut().unwrap();
        match field {
            "locator" => source.locator.clear(),
            "revision" => source.revision.clear(),
            _ => source.rights.clear(),
        }
        assert!(resolve(&h).is_err());
    }
    h.assertions[0] = claim(12);
    h.assertions[0].status = Status::Inferred;
    assert!(resolve(&h).is_err());
    h.assertions[0].rationale = Some("inferred from a nearby survey".into());
    assert!(resolve(&h).is_ok());
    h.assertions[0].source = None;
    assert!(resolve(&h).is_err());
    h.assertions[0].status = Status::Invented;
    assert!(resolve(&h).is_err());
    h.assertions[0].approved = true;
    assert!(resolve(&h).is_ok());
    h.assertions[0].rationale = Some("  ".into());
    assert!(resolve(&h).is_err());
}

#[test]
fn distinct_subjects_and_properties_resolve_independently() {
    let mut h = case();
    h.assertions.push(Assertion { subject: 8, ..claim(11) });
    h.assertions.push(Assertion { property: "height".into(), ..claim(12) });
    h.required.push(Gap { subject: 8, property: "height".into() });
    let result = resolve(&h).unwrap();
    assert_eq!(result.selected.len(), 3);
    assert_eq!(result.gaps, [h.required[1].clone()]);
    h.assertions.push(claim(12));
    assert_eq!(resolve(&h).unwrap_err(), [Diagnostic::DuplicateId(12)]);
}

#[test]
fn incomplete_or_invalid_months_fail() {
    let mut h = case();
    for (month, day) in [(None, Some(1)), (Some(0), None), (Some(13), None)] {
        h.date = Period { year: 1521, month, day };
        assert!(!h.date.is_valid(h.calendar));
        assert_eq!(resolve(&h).unwrap_err(), [Diagnostic::InvalidPeriod(h.date)]);
    }
}

#[test]
fn changes_require_more_precision_only_at_the_relevant_revision() {
    let mut h = case();
    h.date = Period { year: 1521, month: Some(3), day: None };
    h.assertions[0].valid_from = day(1).into();
    h.assertions[0].valid_until = None;
    h.assertions.push(Assertion { known_from: 3, known_until: Some(4), ..claim(11) });
    let stable = resolve(&h).unwrap();
    assert_eq!(stable.date, h.date);
    assert!(stable.contains(10));
    h.revision = 3;
    let partial = Diagnostic::PartialCoverage {
        id: 11,
        period: h.date,
        valid_from: day(16).into(),
        valid_until: Some(day(18).into()),
    };
    assert_eq!(resolve(&h).unwrap_err(), std::slice::from_ref(&partial));
    h.assertions.reverse();
    h.choices.push(Choice { selected: 10, rationale: "prefer the older record".into() });
    assert_eq!(resolve(&h).unwrap_err(), [partial]);
    h.choices.clear();
    h.revision = 4;
    assert!(resolve(&h).unwrap().contains(10));
    h.revision = 1;
    assert_eq!(resolve(&h).unwrap().gaps, h.required);
}

#[test]
fn bounds_match_daily_membership_at_month_and_year_edges() {
    // Independent civil-day lists, including Gregorian and Julian century exceptions.
    let mut h = case();
    let mut cases = 0;
    for (year, gregorian, julian) in
        [(i32::MIN, 29, 29), (-100, 28, 29), (0, 29, 29), (1500, 28, 29), (1600, 29, 29), (i32::MAX, 28, 28)]
    {
        for (calendar, feb) in [(Calendar::Gregorian, gregorian), (Calendar::Julian, julian)] {
            h.calendar = calendar;
            let mut days = Vec::new();
            for (month, length) in (1..=12).zip([31, feb, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31]) {
                days.extend((1..=length).map(|day| Date { year, month, day }));
            }
            for month in std::iter::once(None).chain((1..=12).map(Some)) {
                h.date = Period { year, month, day: None };
                let target: Vec<_> = days.iter().copied().filter(|d| month.is_none_or(|m| m == d.month)).collect();
                let mut edges = vec![days[0], target[0], target[1], *target.last().unwrap(), *days.last().unwrap()];
                if let Some(after) = days.iter().find(|d| *d > target.last().unwrap()) {
                    edges.push(*after);
                }
                edges.sort();
                edges.dedup();
                for &start in &edges {
                    for end in edges.iter().copied().filter(|d| *d > start).map(Some).chain([None]) {
                        h.assertions[0].valid_from = start.into();
                        h.assertions[0].valid_until = end.map(Into::into);
                        cases += 1;
                        let count = target.iter().filter(|&&d| d >= start && end.is_none_or(|e| d < e)).count();
                        if count == 0 || count == target.len() {
                            let slice = resolve(&h).unwrap();
                            assert_eq!(slice.date, h.date);
                            assert_eq!(slice.contains(10), count != 0);
                            assert_eq!(slice.gaps.is_empty(), count != 0);
                        } else {
                            assert_eq!(
                                resolve(&h).unwrap_err(),
                                [Diagnostic::PartialCoverage {
                                    id: 10,
                                    period: h.date,
                                    valid_from: start.into(),
                                    valid_until: end.map(Into::into)
                                }]
                            );
                        }
                    }
                }
            }
        }
    }
    assert_eq!(cases, 2892);
}

mod civil;
mod lineage;
mod place;
mod transitions;
mod validity;
