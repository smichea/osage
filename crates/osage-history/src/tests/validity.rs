// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

use super::*;

// Index civil days by enumeration, without using Period::bounds or successor.
// A missing end is represented by the slot just beyond the test year.
fn positions(days: &[Date], period: Period) -> Vec<usize> {
    days.iter()
        .enumerate()
        .filter_map(|(i, d)| {
            (period.month.is_none_or(|m| m == d.month) && period.day.is_none_or(|n| n == d.day)).then_some(i)
        })
        .collect()
}

fn enumerate(starts: &[usize], ends: &[usize], request: &[usize]) -> Option<Coverage> {
    let (mut absent, mut full, mut partial) = (false, false, false);
    for &s in starts {
        for &e in ends {
            if s >= e {
                continue;
            }
            let n = e.min(request[request.len() - 1] + 1).saturating_sub(s.max(request[0]));
            match n {
                0 => absent = true,
                n if n == request.len() => full = true,
                _ => partial = true,
            }
        }
    }
    Some(match (absent, full, partial) {
        (false, false, false) => return None,
        (true, false, false) => Coverage::Absent,
        (false, true, false) => Coverage::Certain,
        (false, false, true) => Coverage::Partial,
        _ => Coverage::Uncertain { can_cover: full, can_omit: absent },
    })
}

#[test]
fn compare_every_nonempty_interval_with_both_rounding_rules() {
    let (mut total, mut invalid, mut uncertain) = (0, 0, 0);
    let mut false_definite = [0, 0];
    let mut false_invalid = [0, 0];
    for calendar in [Calendar::Julian, Calendar::Gregorian] {
        for year in [i32::MIN, 0, 1500, 1900, 2000, i32::MAX] {
            let days: Vec<_> = (1..=12)
                .flat_map(|month| (1..=31).map(move |day| Date { year, month, day }))
                .filter(|date| date.is_valid(calendar))
                .collect();
            let mut periods = vec![Period { year, month: None, day: None }];
            for month in [1, 2, 3, 12] {
                periods.push(Period { year, month: Some(month), day: None });
                let m: Vec<_> = days.iter().copied().filter(|d| d.month == month).collect();
                for d in [m[0], m[1], m[m.len() - 2], m[m.len() - 1]] {
                    periods.push(d.into());
                }
            }
            let rows: Vec<_> = periods.into_iter().map(|p| (p, positions(&days, p))).collect();
            let limit = [days.len()];
            let ends = rows.iter().map(|(p, ix)| (Some(*p), ix.as_slice())).chain([(None, limit.as_slice())]);
            let mut a = claim(1);
            for (end, end_days) in ends {
                a.valid_until = end;
                for (start, start_days) in &rows {
                    a.valid_from = *start;
                    for (request, request_days) in &rows {
                        total += 1;
                        let actual = a.coverage(calendar, *request);
                        let expected = enumerate(start_days, end_days, request_days);
                        assert_eq!(actual.ok(), expected, "{calendar:?} [{start}, {end:?}) vs {request}");
                        let Some(reference) = expected else {
                            invalid += 1;
                            continue;
                        };
                        uncertain += usize::from(matches!(reference, Coverage::Uncertain { .. }));
                        for last in [false, true] {
                            let choose = |ix: &[usize]| if last { ix[ix.len() - 1] } else { ix[0] };
                            let exact = |ix: &[usize]| Period::from(days[choose(ix)]);
                            let rounded = Assertion {
                                valid_from: exact(start_days),
                                valid_until: end.map(|_| exact(end_days)),
                                ..a.clone()
                            };
                            let i = usize::from(last);
                            match rounded.coverage(calendar, *request) {
                                Ok(c @ (Coverage::Certain | Coverage::Absent)) if c != reference => {
                                    false_definite[i] += 1
                                }
                                Err(_) => false_invalid[i] += 1,
                                _ => {}
                            }
                        }
                    }
                }
            }
        }
    }
    println!(
        "{total} cases, {invalid} invalid, {uncertain} ambiguous, first/last false certainty {false_definite:?}, false rejection {false_invalid:?}"
    );
    assert!(false_definite.iter().all(|n| *n > 0));
    assert!(false_invalid.iter().all(|n| *n > 0));
}

fn march() -> Period {
    Period { year: 1521, month: Some(3), day: None }
}

fn decision(present: bool) -> Presence {
    Presence {
        assertion: 10,
        period: day(16).into(),
        present,
        rationale: "Test the reported change before or after the visit".into(),
        approved: true,
    }
}

#[test]
fn only_feasible_intervals_count_even_at_the_change_of_year() {
    let mut a = claim(10);
    a.valid_from = march();
    a.valid_until = Some(day(2).into());
    let cal = Calendar::Gregorian;
    assert_eq!(a.coverage(cal, day(1).into()), Ok(Coverage::Certain));
    assert_eq!(a.coverage(cal, day(2).into()), Ok(Coverage::Absent));
    a.valid_from = day(30).into();
    a.valid_until = Some(march());
    assert_eq!(a.coverage(cal, day(30).into()), Ok(Coverage::Certain));
    assert_eq!(a.coverage(cal, day(31).into()), Ok(Coverage::Absent));
    a.valid_from = Period { year: 0, month: Some(12), day: None };
    a.valid_until = Some(Date { year: 1, month: 1, day: 1 }.into());
    assert_eq!(a.coverage(cal, Date { year: 0, month: 12, day: 31 }.into()), Ok(Coverage::Certain));
    assert_eq!(a.coverage(cal, a.valid_from), Ok(Coverage::Uncertain { can_cover: true, can_omit: false }));
    a.valid_until = Some(Period { year: 1, month: Some(1), day: None });
    assert_eq!(
        a.coverage(cal, Date { year: 1, month: 1, day: 1 }.into()),
        Ok(Coverage::Uncertain { can_cover: true, can_omit: true })
    );
}

#[test]
fn assumptions_are_local_and_cannot_remove_a_requirement_or_replace_a_choice() {
    let mut h = case();
    h.assertions[0].valid_from = march();
    assert!(matches!(
        resolve(&h).unwrap_err().as_slice(),
        [Diagnostic::UncertainCoverage { id: 10, can_cover: true, can_omit: true, .. }]
    ));
    for present in [true, false] {
        let row = decision(present);
        let slice = resolve_with(&h, std::slice::from_ref(&row)).unwrap();
        assert_eq!(slice.contains(10), present);
        assert_eq!(slice.gaps.is_empty(), present);
        assert_eq!(
            slice.assumptions[&10],
            Assumption { decision: row, valid_from: march(), valid_until: Some(day(18).into()) }
        );
        assert_eq!(slice.dated_status(10), present.then_some(Status::Invented));
    }
    h.assertions.push(claim(11));
    assert!(matches!(resolve_with(&h, &[decision(true)]).unwrap_err().as_slice(), [Diagnostic::Conflict { .. }]));
    h.choices.push(Choice { selected: 10, rationale: "Follow report A".into() });
    let slice = resolve_with(&h, &[decision(true)]).unwrap();
    assert_eq!(slice.selected[&10], h.assertions[0]);
    assert_eq!(slice.alternatives[&10], [11]);
    assert!(resolve_with(&h, &[decision(false)]).is_err());
}

#[test]
fn stale_duplicate_infeasible_and_unapproved_decisions_fail() {
    let mut h = case();
    assert!(resolve_with(&h, &[decision(true)]).is_err());
    h.assertions[0].valid_from = march();
    h.assertions[0].valid_until = None;
    for row in [
        Presence { assertion: 99, ..decision(true) },
        Presence { period: march(), ..decision(true) },
        Presence { approved: false, ..decision(true) },
        Presence { rationale: " ".into(), ..decision(false) },
    ] {
        assert!(resolve_with(&h, &[row]).unwrap_err().iter().any(|e| matches!(e, Diagnostic::InvalidPresence { .. })));
    }
    h.assertions[0].source.as_mut().unwrap().approved = false;
    for present in [true, false] {
        assert!(matches!(
            resolve_with(&h, &[decision(present)]).unwrap_err().as_slice(),
            [Diagnostic::InvalidAssertion { .. }]
        ));
    }
    h.assertions[0].source.as_mut().unwrap().approved = true;
    h.revision = 1;
    assert!(resolve_with(&h, &[decision(true)]).is_err());
    assert!(resolve(&h).unwrap().selected.is_empty());
    h.revision = 2;
    h.date = march();
    let include = Presence { period: march(), ..decision(true) };
    let omit = Presence { present: false, ..include.clone() };
    assert!(resolve_with(&h, std::slice::from_ref(&include)).unwrap().contains(10));
    assert!(resolve_with(&h, std::slice::from_ref(&omit)).is_err());
    let mut both = [include, omit];
    let errors = resolve_with(&h, &both).unwrap_err();
    both.reverse();
    assert_eq!(errors, resolve_with(&h, &both).unwrap_err());
    h.assertions[0].valid_until = Some(day(18).into());
    assert!(matches!(resolve(&h).unwrap_err().as_slice(), [Diagnostic::PartialCoverage { .. }]));
    for row in both {
        assert!(resolve_with(&h, &[row]).is_err());
    }
}
