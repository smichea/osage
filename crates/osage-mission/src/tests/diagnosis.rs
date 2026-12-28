// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

use super::*;

#[test]
fn distinguishes_early_late_and_missing_at_the_time_of_the_event() {
    let goals = [
        objective(10, 8, &[30, 20]),
        Objective { end: 15, ..objective(20, 7, &[]) },
        Objective { place: Some(5), end: 15, ..objective(30, 7, &[]) },
    ];
    let mission = build(&goals).unwrap();
    let events = [
        event(0, 4, 8),
        event(2, 5, 8),
        event(3, 5, 7),
        event(7, 10, 8),
        Event { place: 5, ..event(8, 10, 7) },
        event(9, 10, 8),
    ];
    let pending = mission.diagnose(10, &events[..3], 8).unwrap();
    assert_eq!(pending.outcome.status, Status::Pending);
    assert_eq!(pending.unmet, [30]);
    let closed = mission.diagnose(10, &events[..3], 9).unwrap();
    assert_eq!(closed.outcome.status, Status::Expired);
    assert_eq!(closed.unmet, pending.unmet);
    assert_eq!(closed.candidates, pending.candidates);
    let result = mission.diagnose(10, &events, 20).unwrap();
    assert_eq!(result.outcome.status, Status::Expired);
    assert_eq!((result.start, result.end), (5, 10));
    assert!(result.unmet.is_empty());
    assert_eq!(
        result.candidates,
        [
            Miss { event: 0, tick: 4, timing: Timing::Early, missing: vec![30, 20] },
            Miss { event: 2, tick: 5, timing: Timing::InWindow, missing: vec![30, 20] },
            Miss { event: 7, tick: 10, timing: Timing::Late, missing: vec![30] },
            Miss { event: 9, tick: 10, timing: Timing::Late, missing: vec![] },
        ]
    );
}

#[test]
fn exact_filters_success_and_full_validation() {
    let mission = build(&[objective(10, 8, &[20]), objective(20, 8, &[])]).unwrap();
    let mut events = vec![
        Event { actor: 2, ..event(0, 5, 8) },
        Event { recipient: None, ..event(1, 5, 8) },
        Event { object: Some(6), ..event(2, 5, 8) },
        Event { place: 5, ..event(3, 5, 8) },
        event(4, 5, 7),
    ];
    let no_match = mission.diagnose(10, &events, 20).unwrap();
    assert!(no_match.candidates.is_empty());
    assert_eq!(no_match.unmet, [20]);
    events.extend([event(5, 5, 8), event(6, 5, 8), event(7, 12, 8)]);
    let report = mission.diagnose(10, &events, 20).unwrap();
    assert_eq!(report.candidates, [Miss { event: 5, tick: 5, timing: Timing::InWindow, missing: vec![20] }]);
    assert_eq!(report.outcome.status, Status::Met { event: 6, tick: 5 });
    assert!(mission.diagnose(99, &events, 20).is_err());
    assert!(mission.diagnose(10, &events, 11).is_err());
    events.push(event(7, 13, 8));
    assert_eq!(mission.diagnose(10, &events, 20).unwrap_err(), mission.evaluate(&events, 20).unwrap_err());
}

#[test]
fn all_cuts_agree_with_repeated_evaluation_before_each_candidate() {
    let goal = Objective { actor: None, recipient: None, object: None, place: None, ..objective(10, 8, &[20]) };
    let mission = build(&[goal, objective(20, 7, &[])]).unwrap();
    let mut checked = 0;
    for mask in 0..256 {
        let events: Vec<_> = [4, 5, 5, 6, 9, 10, 10, 11]
            .into_iter()
            .enumerate()
            .map(|(i, tick)| {
                let id = i as u64 * 3;
                if mask & (1 << i) == 0 {
                    event(id, tick, 7)
                } else {
                    Event { actor: 2, place: 5, recipient: None, object: None, ..event(id, tick, 8) }
                }
            })
            .collect();
        for end in 0..=events.len() {
            let prefix = &events[..end];
            let now = prefix.last().map_or(2, |e| e.tick);
            let report = mission.diagnose(10, prefix, now).unwrap();
            let current = mission.progress().advance(prefix, now).unwrap();
            assert_eq!(report.outcome, current[0]);
            assert_eq!(report.unmet.is_empty(), matches!(current[1].status, Status::Met { .. }));
            let mut expected = vec![];
            for (i, e) in prefix.iter().enumerate() {
                if e.verb != 8 {
                    continue;
                }
                let prior = mission.evaluate(&prefix[..i], e.tick).unwrap();
                let missing = if matches!(prior[1].status, Status::Met { .. }) { vec![] } else { vec![20] };
                let timing = match e.tick {
                    0..=4 => Timing::Early,
                    5..=9 => Timing::InWindow,
                    _ => Timing::Late,
                };
                if timing == Timing::InWindow && missing.is_empty() {
                    break;
                }
                expected.push(Miss { event: e.id, tick: e.tick, timing, missing });
            }
            assert_eq!(report.candidates, expected);
            checked += 1;
        }
    }
    assert_eq!(checked, 2304);
}

#[test]
fn dense_misses_need_one_scan_after_common_evaluation() {
    let mission = build(&[objective(10, 8, &[20]), objective(20, 7, &[])]).unwrap();
    let events: Vec<_> = (0..256).map(|id| event(id, 7, 8)).collect();
    let mut visits = 0;
    for i in 0..events.len() {
        let prior = mission.evaluate(&events[..i], 7).unwrap();
        assert_eq!(prior[1].status, Status::Pending);
        visits += i;
    }
    let report = mission.diagnose(10, &events, 10).unwrap();
    assert_eq!((visits, report.candidates.len()), (32640, 256));
    assert!(report.candidates.iter().all(|m| m.missing == [20]));
    println!("repeated-prefix visits={visits}, candidates={}", report.candidates.len());
}
