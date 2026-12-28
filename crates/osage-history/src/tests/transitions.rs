// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

use super::*;

fn march() -> Period {
    Period { year: 1521, month: Some(3), day: None }
}

fn transition(id: u64, ends: &[u64], starts: &[u64]) -> Transition {
    Transition {
        id,
        starts: starts.into(),
        ends: ends.into(),
        known_from: 2,
        known_until: None,
        approved: true,
        rationale: "Test the reported replacement as one change".into(),
    }
}

fn replacement() -> History {
    let mut h = case();
    h.assertions = vec![
        Assertion { valid_from: day(1).into(), valid_until: Some(march()), ..claim(10) },
        Assertion { valid_from: march(), valid_until: None, ..claim(11) },
        Assertion { valid_from: march(), valid_until: None, property: "crossing".into(), ..claim(12) },
    ];
    h.transitions = vec![transition(7, &[10], &[12, 11])];
    h
}

fn decide(assertion: u64, present: bool) -> Presence {
    Presence { assertion, period: day(16).into(), present, rationale: "Test one account".into(), approved: true }
}

#[test]
fn one_hypothesis_settles_three_claims_across_properties() {
    let mut h = replacement();
    let mut independent = h.clone();
    independent.transitions.clear();
    assert_eq!(resolve(&h).unwrap_err().len(), 3);
    for old in [true, false] {
        let control = [decide(10, old), decide(11, !old), decide(12, !old)];
        let separate = resolve_with(&independent, &control).unwrap();
        assert!(resolve_with(&independent, &control[0..1]).is_err());
        let s = resolve_with(&h, &control[0..1]).unwrap();
        assert_eq!(s.selected, separate.selected);
        assert!(s.gaps.is_empty());
        assert_eq!(s.implied[&11].present, !old);
        assert_eq!(s.implied[&12].present, !old);
        assert_eq!(s.assumptions.len(), 1);
        assert_eq!(s.implied.len(), 2);
        let change = &s.transitions[&7];
        assert_eq!(change.declaration.starts, [11, 12]);
        assert_eq!((change.earliest, change.latest), if old { (day(17), day(31)) } else { (day(2), day(16)) });
        for &id in s.selected.keys() {
            assert_eq!(s.selected[&id].status, Status::Supported);
            assert_eq!(s.dated_status(id), Some(Status::Invented));
        }
        h.assertions.reverse();
        h.transitions[0].starts.reverse();
        assert_eq!(resolve_with(&h, &control[0..1]).unwrap(), s);
        // A physically mixed version fits each separate assertion.
        let mixed = [decide(10, old), decide(11, !old), decide(12, old)];
        assert!(resolve_with(&independent, &mixed).is_ok());
        assert!(matches!(
            resolve_with(&h, &mixed).unwrap_err().as_slice(),
            [Diagnostic::InconsistentChronology { .. }]
        ));
    }
}

#[test]
fn precise_current_member_constrains_the_others_without_rewriting_their_dates() {
    let mut h = replacement();
    h.assertions[2].valid_from = day(16).into();
    h.transitions[0].known_from = 3;
    h.transitions[0].known_until = Some(5);
    for revision in 2..6 {
        h.revision = revision;
        if !(3..5).contains(&revision) {
            assert_eq!(resolve(&h).unwrap_err().len(), 2);
            let earlier = resolve_with(&h, &[decide(10, true), decide(11, false)]).unwrap();
            assert!(earlier.transitions.is_empty() && earlier.implied.is_empty());
            continue;
        }
        let s = resolve(&h).unwrap();
        assert!(s.assumptions.is_empty());
        assert!(!s.implied[&10].present);
        assert!(s.implied[&11].present);
        assert_eq!(s.transitions[&7].earliest, day(16));
        assert_eq!(s.transitions[&7].latest, day(16));
        assert_eq!(s.selected[&11].valid_from, march());
        assert_eq!(s.dated_status(11), Some(Status::Invented));
        assert_eq!(s.dated_status(12), Some(Status::Supported));
        assert!(resolve_with(&h, &[decide(10, true)]).is_err());
        let records =
            [crate::lineage::Record { assertion: 11, origin: Some(50), requires: vec![], corroborated: false }];
        let graph = crate::lineage::Lineage::build(&s, &records).unwrap();
        assert!(!graph.complete(11));
        assert_eq!(graph.weakest_status(11), Some(Status::Invented));
    }
}

#[test]
fn an_absent_outer_interval_rules_out_both_inner_intervals_on_either_side() {
    let mut h = case();
    h.assertions = [10, 11, 12]
        .map(|id| Assertion {
            valid_from: march(),
            valid_until: Some(march()),
            property: format!("interval{id}"),
            ..claim(id)
        })
        .into();
    h.transitions = vec![transition(1, &[], &[10, 12]), transition(2, &[10], &[11]), transition(3, &[11, 12], &[])];
    let slice = resolve_with(&h, &[decide(12, false)]).unwrap();
    assert!(slice.selected.is_empty());
    assert_eq!(slice.gaps, h.required);
    assert_eq!(slice.implied.len(), 2);
    for id in [10, 11] {
        assert!(!slice.implied[&id].present);
        assert!(resolve_with(&h, &[decide(12, false), decide(id, true)]).is_err());
    }
    for (i, t) in slice.transitions.values().enumerate() {
        assert_eq!(t.earliest, day(i as u8 + 1));
        assert_eq!(t.latest, day(i as u8 + 29));
    }
    // A precise last date after the visit forces every boundary after it.
    h.assertions[1].valid_until = Some(day(19).into());
    let slice = resolve_with(&h, &[decide(12, false)]).unwrap();
    assert_eq!((slice.transitions[&1].earliest, slice.transitions[&1].latest), (day(17), day(17)));
    // No two other ordered dates now fit on that side.
    h.assertions[1].valid_until = Some(day(18).into());
    assert!(resolve_with(&h, &[decide(12, false)]).is_err());
}

#[test]
fn reject_invalid_links_cycles_and_inadmissible_sources_even_if_hidden() {
    for edit in 0..14 {
        let mut h = replacement();
        let row = &mut h.transitions[0];
        match edit {
            0 => row.starts.clear(),
            1 => row.ends.push(10),
            2 => row.starts.push(10),
            3 => row.ends.push(99),
            4 => row.approved = false,
            5 => row.rationale.clear(),
            6 => row.known_until = Some(row.known_from),
            7 => h.assertions[0].valid_until = None,
            8 => h.assertions[2].known_from = 3,
            9 => h.assertions[2].valid_from = Period { month: Some(4), ..march() },
            10 => h.transitions.push(transition(7, &[], &[11, 12])),
            11 => h.transitions.push(transition(8, &[], &[11, 12])),
            12 => {
                row.known_from = 7;
                row.starts.push(999);
            }
            _ => h.assertions[2].source.as_mut().unwrap().approved = false,
        }
        let why = resolve_with(&h, &[decide(11, false)]).unwrap_err();
        assert!(
            matches!(why.as_slice(), [Diagnostic::InvalidTransition { .. } | Diagnostic::InvalidAssertion { .. }]),
            "{edit} {why:?}"
        );
    }
    let mut h = replacement();
    h.assertions.truncate(2);
    for a in &mut h.assertions {
        a.valid_from = march();
        a.valid_until = Some(march());
    }
    h.transitions = vec![transition(1, &[10], &[11]), transition(2, &[11], &[10])];
    assert!(matches!(resolve(&h).unwrap_err().as_slice(), [Diagnostic::InconsistentChronology { .. }]));
}

#[test]
fn strict_date_chains_use_real_leap_days_and_do_not_recurse() {
    fn chain(n: u64, year: i32, stride: i32) -> History {
        let mut h = case();
        h.required.clear();
        let period = |i: u64| Period { year: year + (i as i32) * stride, month: None, day: None };
        h.assertions = (0..n)
            .map(|id| Assertion { valid_from: period(id), valid_until: Some(period(id + 1)), ..claim(id) })
            .collect();
        h.transitions = (1..n).map(|id| transition(id, &[id - 1], &[id])).collect();
        h
    }
    // 365 consecutive nonempty intervals need 366 distinct days.
    let mut h = chain(365, 1500, 0);
    let slice = resolve(&h).unwrap();
    let leap = Date { year: 1500, month: 2, day: 29 };
    assert_eq!((slice.transitions[&59].earliest, slice.transitions[&59].latest), (leap, leap));
    h.calendar = Calendar::Gregorian;
    assert!(resolve(&h).is_err());
    let deep = chain(8192, i32::MIN, 1);
    let slice = resolve(&deep).unwrap();
    assert_eq!(slice.transitions.len(), 8191);
    assert_eq!(slice.transitions[&8191].latest.year, i32::MIN + 8191);
    println!("{} successive shared changes, no selected assertions", slice.transitions.len());
}
