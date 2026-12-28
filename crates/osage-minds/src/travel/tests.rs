// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

use super::*;
use crate::{Agenda, Goal, Observation, Policy, Target, WaitReason};

fn traveller() -> Mind {
    person(10)
}

fn person(actor: u64) -> Mind {
    let mut mind = Mind::new(Policy { actor, trusted: vec![20], topic: 4, verb: 8 });
    let report = Observation {
        id: 8,
        recipient: actor,
        source: 20,
        topic: 4,
        value: 7,
        revision: 1,
        observed: 0,
        delivered: 0,
        expires: None,
    };
    assert!(mind.observe(&report, 0).unwrap());
    mind
}

fn goal(estimated_ticks: u64, before: u64) -> Goal {
    Goal {
        id: 1,
        topic: 4,
        priority: 1,
        opens: 0,
        before,
        estimated_ticks,
        targets: vec![Target { value: 7, target: 2 }],
        evidence: vec![1],
    }
}

fn trip(from: u64, to: u64, began: u64, arrived: u64) -> CompletedTrip {
    CompletedTrip { actor: 10, from, to, began, arrived }
}

#[test]
fn only_personal_contiguous_completions_advance_the_window() {
    let mut mind = traveller();
    let first = trip(1, 2, 0, 5);
    let limit = NonZeroU8::new(2).unwrap();
    assert!(mind.remember_trip_live(first, 5, limit));
    let checkpoint = mind.clone();
    for invalid in [
        first,
        trip(2, 1, 4, 8),
        trip(1, 2, 6, 8),
        trip(2, 1, 8, 8),
        trip(2, 2, 6, 8),
        CompletedTrip { actor: 20, ..trip(2, 1, 6, 8) },
    ] {
        assert!(!mind.remember_trip_live(invalid, invalid.arrived, limit));
        assert_eq!(mind, checkpoint);
    }
    let next = trip(2, 1, 6, 8);
    assert!(!mind.remember_trip_live(next, 7, limit));
    assert!(!mind.remember_trip_live(next, 8, NonZeroU8::MIN));
    assert!(mind.remember_trip_live(next, 8, limit));
    let agenda = Agenda::new(&[goal(2, 13)]).unwrap();
    assert_eq!(agenda.evaluate(1, &mind, 8, None), Some(Err(WaitReason::TooLate)));
    assert!(agenda.response(1, &checkpoint, 8, None).is_some());
    let future = Agenda::new(&[goal(9, u64::MAX)]).unwrap();
    assert_eq!(future.appraise(1, &mind, 8, None).unwrap().forecast.unwrap().estimated_ticks, 9);
    assert_eq!(future.evaluate(1, &mind, u64::MAX - 3, None), Some(Err(WaitReason::TooLate)));
}

#[test]
fn full_and_live_histories_match_sorted_personal_samples_at_every_cut() {
    let agenda = Agenda::new(&[goal(2, u64::MAX)]).unwrap();
    let mut trips = Vec::new();
    let mut now = 0;
    for i in 0..300 {
        let target = [2, 3, 2, 2, 4, 3, 2][i % 7];
        let arrival = now + 1 + (i as u64 * 73 % 23);
        trips.push(trip(1, target, now, arrival));
        trips.push(trip(target, 1, arrival + 1, arrival + 19));
        now = arrival + 20;
    }
    for cap in [1, 2, 4, 5, 6, 11, 64, 255] {
        let limit = NonZeroU8::new(cap).unwrap();
        let mut full = traveller();
        for &t in &trips {
            assert!(full.remember_trip(t, t.arrived, limit));
        }
        let mut live = traveller();
        for (i, &t) in trips.iter().enumerate() {
            assert_eq!(agenda.deliberate(&full, t.arrived - 1, None), agenda.deliberate(&live, t.arrived - 1, None));
            assert!(live.remember_trip_live(t, t.arrived, limit));
            assert_eq!(live.trips.as_ref().unwrap().entries.len(), (i + 1).min(usize::from(cap)));
            let actual = agenda.appraise(1, &live, t.arrived, None).unwrap();
            assert_eq!(actual, agenda.appraise(1, &full, t.arrived, None).unwrap());
            let mut matching: Vec<_> = trips[..=i]
                .iter()
                .rev()
                .take(usize::from(cap))
                .filter(|s| s.from == t.to && s.to == 2)
                .copied()
                .collect();
            matching.reverse();
            let mut times: Vec<_> = matching.iter().map(|sample| sample.arrived - sample.began).collect();
            times.sort_unstable();
            let expected = 2.max(times.get(times.len() / 2).copied().unwrap_or(0));
            assert_eq!(actual.forecast.map(|f| f.samples).unwrap_or_default(), matching);
            let briefing = live.briefing(t.arrived, Some(&agenda), None);
            assert_eq!(briefing.goals[0].estimated_ticks, expected);
        }
    }
}

#[test]
fn a_future_fast_trip_cannot_make_a_delayed_answer_affordable() {
    let mut mind = traveller();
    let limit = NonZeroU8::new(2).unwrap();
    let fallback = goal(1, 19);
    let better = Goal { id: 2, topic: 5, priority: 2, before: 31, ..fallback.clone() };
    let agenda = Agenda::new(&[fallback, better]).unwrap();
    for t in [trip(1, 2, 0, 7), trip(2, 1, 8, 9), trip(1, 2, 10, 11), trip(2, 1, 11, 12)] {
        assert!(mind.remember_trip(t, t.arrived, limit));
    }
    let decision = agenda.decide(&mind, 9);
    assert!(agenda.can_wait_for(9, &mind, None, &decision, 2, 11));
    assert!(!agenda.can_wait_for(9, &mind, None, &decision, 2, 12));
    assert!(agenda.response(1, &mind, 12, None).is_some());
}

#[test]
fn compare_duration_errors_on_delays_spikes_and_changes_of_regime() {
    // All estimators see only completed trips. Use the same five matching
    // outward trips (ten recent completions including the returns).
    let limit = NonZeroU8::new(10).unwrap();
    let agenda = Agenda::new(&[goal(3, u64::MAX)]).unwrap();
    for (name, series) in [
        ("steady", vec![8; 36]),
        ("spikes", [8, 8, 8, 8, 8, 23].repeat(6)),
        ("step", [vec![8; 18], vec![3; 18]].concat()),
        ("alternating", [3, 9].repeat(18)),
    ] {
        let mut mind = traveller();
        let mut now = 0;
        let mut errors = [0; 5];
        for (i, &duration) in series.iter().enumerate() {
            let recent = &series[i.saturating_sub(5)..i];
            let last = recent.last().copied().unwrap_or(3);
            let mean = if recent.is_empty() {
                3
            } else {
                (recent.iter().sum::<u64>() + recent.len() as u64 / 2) / recent.len() as u64
            };
            let smoothed = recent.iter().copied().reduce(|a, b| (a + b).div_ceil(2)).unwrap_or(3);
            let forecast = mind.briefing(now, Some(&agenda), None).goals[0].estimated_ticks;
            for (e, guess) in errors.iter_mut().zip([3, last, mean, smoothed, forecast]) {
                *e += duration.abs_diff(guess);
            }
            for t in [trip(1, 2, now, now + duration), trip(2, 1, now + duration + 1, now + duration + 2)] {
                assert!(mind.remember_trip_live(t, t.arrived, limit));
            }
            now += duration + 3;
        }
        eprintln!("{name} fixed last mean half median {errors:?}");
        if name == "spikes" {
            assert!(errors[..4].iter().all(|other| *other > errors[4]));
        }
        if name == "step" {
            assert!(errors[1] < errors[4]);
        }
    }
}

#[test]
#[ignore = "release measurement of a simultaneous review of 512 private agendas"]
fn measure_travel_recall() {
    use std::{hint::black_box, time::Instant};

    let agenda = Agenda::new(&[goal(3, 10_000)]).unwrap();
    let mut people = Vec::new();
    for cap in [0u8, 10, 255] {
        let mut crowd = Vec::new();
        for i in 0..512 {
            let actor = 1000 + i;
            let mut mind = person(actor);
            if let Some(limit) = NonZeroU8::new(cap) {
                for j in 0..128 {
                    let t = 20 * j;
                    let arrived = t + 3 + (i + j) % 12;
                    assert!(mind.remember_trip_live(CompletedTrip { actor, ..trip(1, 2, t, arrived) }, arrived, limit));
                    assert!(mind.remember_trip_live(
                        CompletedTrip { actor, ..trip(2, 1, arrived + 1, t + 19) },
                        t + 19,
                        limit
                    ));
                }
            }
            crowd.push(mind);
        }
        people.push(crowd);
    }
    let mut elapsed = [vec![], vec![], vec![]];
    let mut counts = [0; 3];
    for round in 0..101 {
        for offset in 0..3 {
            let i = (round + offset) % 3;
            let tick = Instant::now();
            let decisions: Vec<_> =
                people[i].iter().map(|mind| black_box(agenda.deliberate(mind, 2560, None))).collect();
            elapsed[i].push(tick.elapsed().as_nanos());
            assert!(decisions.iter().all(|(d, _)| d.chosen.is_some()));
            counts[i] = decisions.iter().flat_map(|(_, fs)| fs).map(|f| f.samples.len()).sum::<usize>();
        }
    }
    assert_eq!(counts, [0, 512 * 5, 512 * 127]);
    for (i, times) in elapsed.iter_mut().enumerate() {
        times.sort_unstable();
        eprintln!("samples {} median {} p95 {} max {} ns", counts[i], times[50], times[95], times[100]);
    }
}
