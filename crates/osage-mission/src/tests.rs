// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

use super::*;

fn objective(id: u64, verb: u64, after: &[u64]) -> Objective {
    Objective {
        id,
        start: 5,
        end: 10,
        after: after.to_vec(),
        verb,
        actor: Some(1),
        recipient: Some(2),
        object: Some(3),
        place: Some(4),
    }
}

fn event(id: u64, tick: u64, verb: u64) -> Event {
    Event { id, simultaneous_with: None, tick, verb, actor: 1, recipient: Some(2), object: Some(3), place: 4 }
}

fn build(goals: &[Objective]) -> Result<Mission, String> {
    Mission::compile(
        2,
        20,
        goals,
        &[1, 2],
        &[3, 6],
        &[4, 5],
        &[Emitter { actor: 1, verb: 7 }, Emitter { actor: 1, verb: 8 }, Emitter { actor: 2, verb: 8 }],
    )
}

#[test]
fn all_prefixes_match_an_independent_ordered_pair_search() {
    // The consumer precedes its prerequisite in author order.
    let m = build(&[objective(20, 8, &[10]), objective(10, 7, &[])]).unwrap();
    for bits in 0..64 {
        let events: Vec<_> = [4, 5, 5, 8, 9, 10]
            .into_iter()
            .enumerate()
            .map(|(i, t)| event(3 * i as u64, t, if bits & (1 << i) == 0 { 7 } else { 8 }))
            .collect();
        for n in 0..=events.len() {
            let prefix = &events[..n];
            let now = prefix.last().map_or(2, |e| e.tick);
            let applicable = |e: &Event| (5..10).contains(&e.tick);
            let expected = prefix.iter().enumerate().find(|(i, e)| {
                applicable(e) && e.verb == 8 && prefix[..*i].iter().any(|a| applicable(a) && a.verb == 7)
            });
            let expected = match expected {
                Some((_, e)) => Status::Met { event: e.id, tick: e.tick },
                None if !(5..10).any(|t| t > now) => Status::Expired,
                None => Status::Pending,
            };
            assert_eq!(m.evaluate(prefix, now).unwrap()[0], Outcome { objective: 20, status: expected });
        }
    }
}

#[test]
fn one_commit_cannot_witness_its_own_prerequisite() {
    for goals in [[objective(1, 7, &[]), objective(2, 7, &[1])], [objective(2, 7, &[1]), objective(1, 7, &[])]] {
        let m = build(&goals).unwrap();
        let outcomes = m.evaluate(&[event(2, 5, 7), event(3, 5, 7)], 10).unwrap();
        assert_eq!(outcomes.iter().find(|o| o.objective == 2).unwrap().status, Status::Met { event: 3, tick: 5 });
    }
}

#[test]
fn expiration_is_local_and_observation_needs_no_win_condition() {
    let events = [event(2, 10, 7), event(8, 15, 8)];
    let later = Objective { start: 10, end: 20, ..objective(2, 8, &[]) };
    let m = build(&[objective(1, 7, &[]), later]).unwrap();
    let outcomes = m.evaluate(&events, 20).unwrap();
    assert_eq!(outcomes[0].status, Status::Expired);
    assert_eq!(outcomes[1].status, Status::Met { event: 8, tick: 15 });
    assert!(build(&[]).unwrap().evaluate(&events, 20).unwrap().is_empty());
}

#[test]
fn every_filter_must_match_and_all_prerequisites_must_hold() {
    let flexible = Objective { actor: None, recipient: None, object: None, place: None, ..objective(1, 8, &[]) };
    let m = build(&[flexible, objective(2, 8, &[]), objective(3, 7, &[1, 2])]).unwrap();
    for mismatch in [
        Event { actor: 2, ..event(1, 5, 8) },
        Event { recipient: None, ..event(1, 5, 8) },
        Event { object: Some(6), ..event(1, 5, 8) },
        Event { place: 5, ..event(1, 5, 8) },
    ] {
        let outcomes = m.evaluate(&[mismatch, event(2, 6, 7)], 6).unwrap();
        assert_eq!(outcomes[0].status, Status::Met { event: 1, tick: 5 });
        assert_eq!(outcomes[1].status, Status::Pending);
        assert_eq!(outcomes[2].status, Status::Pending);
    }
    assert_eq!(m.evaluate(&[event(1, 5, 8), event(2, 5, 7)], 6).unwrap()[2].status, Status::Met { event: 2, tick: 5 });
}

#[test]
fn invalid_authoring_is_rejected() {
    let o = objective(1, 7, &[]);
    for invalid in [
        Objective { start: 1, ..o.clone() },
        Objective { end: 5, ..o.clone() },
        Objective { end: 21, ..o.clone() },
        Objective { actor: Some(2), ..o.clone() },
        Objective { recipient: Some(9), ..o.clone() },
        Objective { object: Some(9), ..o.clone() },
        Objective { place: Some(9), ..o.clone() },
        Objective { actor: None, verb: 9, ..o.clone() },
        objective(1, 7, &[2]),
    ] {
        assert!(build(&[invalid]).is_err());
    }
    assert!(build(&[o.clone(), o.clone()]).is_err());
    assert!(build(&[objective(1, 7, &[2]), objective(2, 7, &[1])]).is_err());
    assert!(build(&[o.clone(), objective(2, 7, &[1, 1])]).is_err());
    assert!(
        build(&[Objective { start: 8, ..o }, objective(2, 7, &[1]), Objective { end: 8, ..objective(3, 8, &[2]) }])
            .is_err()
    );
    assert!(Mission::compile(2, 2, &[], &[], &[], &[], &[]).is_err());
    assert!(Mission::compile(2, 3, &[], &[], &[], &[], &[Emitter { actor: 9, verb: 1 }]).is_err());
}

#[test]
fn reject_invalid_prefixes_even_in_observation_mode() {
    let m = build(&[]).unwrap();
    for invalid in
        [event(1, 6, 7), event(2, 4, 7), event(2, 9, 7), event(2, 5, 9), Event { recipient: Some(9), ..event(2, 5, 7) }]
    {
        assert!(m.evaluate(&[event(1, 5, 7), invalid], 8).is_err());
    }
    for tick in [1, 20] {
        assert!(m.evaluate(&[event(1, tick, 7)], 20).is_err());
    }
}

#[test]
fn incremental_matches_cold_at_every_tick_and_across_deadlines() {
    let m = build(&[
        objective(4, 8, &[2, 3]),
        objective(3, 7, &[1]),
        objective(2, 8, &[1]),
        objective(1, 7, &[]),
        Objective { start: 10, end: 15, ..objective(5, 8, &[4]) },
    ])
    .unwrap();
    // Exhaust both verbs at eight commits. The same tick may contain a
    // dependency chain, but a single event never satisfies its own successor.
    for mask in 0..256 {
        let events: Vec<_> = [2, 5, 5, 5, 6, 9, 10, 14]
            .into_iter()
            .enumerate()
            .map(|(i, tick)| event(3 * i as u64, tick, 7 + ((mask >> i) & 1)))
            .collect();
        let mut progress = m.progress();
        let mut previous = 0;
        for now in 0..=20 {
            let end = events.partition_point(|event| event.tick <= now);
            assert_eq!(
                progress.advance(&events[previous..end], now),
                m.evaluate(&events[..end], now),
                "mask {mask} at {now}"
            );
            previous = end;
        }
        let mut once = m.progress();
        assert_eq!(once.advance(&events, 20), m.evaluate(&events, 20));
        assert_eq!(once, progress);
    }
}

#[test]
fn invalid_batches_are_atomic_even_after_idle_ticks() {
    for objectives in [vec![], vec![objective(1, 7, &[]), objective(2, 8, &[1])]] {
        let m = build(&objectives).unwrap();
        let mut progress = m.progress();
        progress.advance(&[event(2, 3, 7)], 3).unwrap();
        progress.advance(&[], 5).unwrap();
        let before = progress.clone();
        let a = event(6, 7, 7);
        for (now, events) in [
            (5, vec![]),
            (4, vec![]),
            (6, vec![event(4, 5, 7)]),
            (7, vec![event(2, 6, 7)]),
            (7, vec![event(1, 7, 7)]),
            (8, vec![a.clone(), event(8, 6, 8)]),
            (8, vec![a.clone(), event(6, 8, 8)]),
            (8, vec![a.clone(), event(7, 9, 8)]),
            (8, vec![a.clone(), event(7, 8, 99)]),
            (8, vec![a.clone(), Event { place: 99, ..event(7, 8, 8) }]),
            (20, vec![a.clone(), event(7, 20, 8)]),
        ] {
            assert!(progress.advance(&events, now).is_err());
            assert_eq!(progress, before);
        }
        let b = event(7, 7, 8);
        let full = [event(2, 3, 7), a.clone(), b.clone()];
        assert_eq!(progress.advance(&[a, b], 7), m.evaluate(&full, 7));
    }
}

#[test]
fn forks_share_the_plan_and_keep_separate_witnesses() {
    let m = build(&[objective(1, 7, &[]), objective(2, 8, &[1])]).unwrap();
    let mut parent = m.progress();
    parent.advance(&[event(0, 5, 7)], 5).unwrap();
    let mut child = parent.clone();
    assert!(Arc::ptr_eq(&parent.mission.0, &child.mission.0));
    assert!(Arc::ptr_eq(&m.0, &m.progress().mission.0));
    let before = parent.clone();
    let branch = child.advance(&[event(u64::MAX, 9, 8)], u64::MAX).unwrap();
    assert_eq!(parent, before);
    let original = parent.advance(&[], 10).unwrap();
    assert_eq!(original[0], branch[0]);
    assert_eq!(original[1].status, Status::Expired);
    assert_eq!(branch[1].status, Status::Met { event: u64::MAX, tick: 9 });
}

#[test]
fn fixed_one_event_per_tick_control() {
    let end = 1024;
    let m = Mission::compile(
        0,
        end,
        &[Objective { start: 0, end, ..objective(1, 7, &[]) }],
        &[1, 2],
        &[3],
        &[4],
        &[Emitter { verb: 7, actor: 1 }],
    )
    .unwrap();
    let mut history = Vec::new();
    let mut progress = m.progress();
    let mut cold_events = 0;
    for tick in 0..end {
        let next = event(tick, tick, 7);
        history.push(next.clone());
        assert_eq!(progress.advance(&[next], tick), m.evaluate(&history, tick));
        cold_events += history.len();
    }
    assert_eq!(cold_events, 524800);
    assert_eq!(progress.outcomes.len(), 1);
}

mod diagnosis;

#[test]
fn every_grouping_matches_a_scan_of_strictly_prior_groups() {
    let m = build(&[objective(2, 8, &[1]), objective(1, 7, &[])]).unwrap();
    // Six simultaneous facts with every possible verb and group boundary.
    let mut checked = 0;
    for verbs in 0..64 {
        for boundaries in 0..32 {
            let mut rows = Vec::new();
            let mut group = 0;
            let mut prior = false;
            let mut witnessed = false;
            let mut misses = Vec::new();
            let mut proof = None;
            for i in 0..6 {
                let mut row = event(i * 3, 5, if verbs & (1 << i) == 0 { 7 } else { 8 });
                if i == 0 || boundaries & (1 << (i - 1)) != 0 {
                    prior |= witnessed;
                    group = row.id;
                } else {
                    row.simultaneous_with = Some(group);
                }
                if row.verb == 7 {
                    witnessed = true;
                } else if proof.is_none() {
                    if prior {
                        proof = Some(row.id);
                    } else {
                        misses.push(row.id);
                    }
                }
                rows.push(row);
            }
            let expected = proof.map_or(Status::Pending, |event| Status::Met { event, tick: 5 });
            let cold = m.evaluate(&rows, 5).unwrap();
            assert_eq!(cold[0].status, expected);
            assert_eq!(m.progress().advance(&rows, 5).unwrap(), cold);
            let d = m.diagnose(2, &rows, 5).unwrap();
            assert_eq!(d.outcome, cold[0]);
            assert_eq!(d.candidates.iter().map(|e| e.event).collect::<Vec<_>>(), misses);
            assert!(d.candidates.iter().all(|e| e.missing == [1]));
            checked += 1;
        }
    }
    assert_eq!(checked, 2048);
}

#[test]
fn no_group_can_be_orphaned_reopened_chained_or_split_over_ticks() {
    let m = build(&[objective(1, 7, &[])]).unwrap();
    let mut cursor = m.progress();
    cursor.advance(&[event(2, 4, 7)], 4).unwrap();
    let initial = cursor.clone();
    let join = |id, tick, leader| Event { simultaneous_with: Some(leader), ..event(id, tick, 7) };
    let a = event(6, 5, 7);
    for broken in [
        vec![join(4, 5, 2)],
        vec![join(4, 5, 4)],
        vec![a.clone(), join(9, 5, 7)],
        vec![a.clone(), join(9, 6, 6)],
        vec![a.clone(), event(8, 5, 7), join(9, 5, 6)],
        vec![a.clone(), join(8, 5, 6), join(9, 5, 8)],
    ] {
        assert!(m.evaluate(&broken, 6).is_err());
        assert!(m.diagnose(1, &broken, 6).is_err());
        assert!(cursor.advance(&broken, 6).is_err());
        assert_eq!(cursor, initial);
    }
    assert!(cursor.advance(&[a, join(17, 5, 6), join(18, 5, 6)], 5).is_ok());
}

#[test]
fn the_only_tick_of_a_window_can_still_prove_success_at_the_integer_limit() {
    for tick in [0, u64::MAX - 1] {
        let m = Mission::compile(
            0,
            u64::MAX,
            &[Objective { start: tick, end: tick + 1, ..objective(1, 7, &[]) }],
            &[1, 2],
            &[3],
            &[4],
            &[Emitter { verb: 7, actor: 1 }],
        )
        .unwrap();
        let mut cursor = m.progress();
        if tick > 0 {
            assert_eq!(cursor.advance(&[], tick - 1).unwrap()[0].status, Status::Pending);
        }
        let mut missed = cursor.clone();
        let witnessed = [event(7, tick, 7)];
        let hit = cursor.advance(&witnessed, tick).unwrap();
        assert_eq!(hit[0].status, Status::Met { event: 7, tick });
        assert_eq!(hit, m.evaluate(&witnessed, tick).unwrap());
        assert_eq!(missed.advance(&[], tick).unwrap()[0].status, Status::Expired);
        assert_eq!(m.diagnose(1, &[], tick).unwrap().outcome.status, Status::Expired);
        assert!(missed.advance(&witnessed, tick + 1).is_err());
        assert_eq!(cursor.advance(&[], tick + 1).unwrap(), hit);
    }
}
