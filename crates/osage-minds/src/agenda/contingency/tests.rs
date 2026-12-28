// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

use super::GoalOutcome::{Met, Missed};
use super::*;
use crate::{Observation, Policy};

fn goal(id: u64, before: u64) -> Goal {
    Goal { id, topic: 4, priority: id, opens: 0, before, estimated_ticks: 0, targets: vec![], evidence: vec![11] }
}

fn edge(after: u64, when: GoalOutcome, goal: u64) -> Contingency {
    Contingency { goal, after, when, evidence: vec![12] }
}

fn mind() -> Mind {
    let mut mind = Mind::new(Policy { actor: 8, trusted: vec![8], topic: 4, verb: 60 });
    let r = Observation {
        id: 20,
        recipient: 8,
        source: 8,
        topic: 4,
        value: 5,
        revision: 1,
        observed: 0,
        delivered: 0,
        expires: None,
    };
    assert!(mind.observe(&r, 0).unwrap());
    mind
}

#[test]
fn no_early_child_no_second_resolution_and_no_expiry_on_a_discarded_branch() {
    let goals = [goal(1, 4), goal(2, 6), goal(3, 5), goal(4, 7), goal(5, 6)];
    let rules = [edge(1, Met, 5), edge(3, Missed, 4), edge(1, Missed, 3), edge(1, Met, 2)];
    let mut a = Agenda::with_contingencies(&goals, &rules).unwrap();
    let m = mind();
    assert_eq!(a.decide(&m, 2).chosen.unwrap().0, 1);
    assert!(a.appraise(5, &m, 2, None).is_none());
    assert_eq!(m.briefing(2, Some(&a), None).goals.len(), 1);
    let mut alternate = a.clone();
    assert!(!a.complete(1));
    assert!(a.resolve(1, 2, Missed).is_none());
    assert!(a.resolve(1, 4, Met).is_none());
    assert_eq!(a, alternate);
    assert_eq!(a.resolve(1, 3, Met).unwrap().activated, [2, 5]);
    assert!(a.resolve(1, 3, Missed).is_none());
    assert!(a.resolve(3, 4, Missed).is_none());
    assert!(!a.is_pending(4));
    assert!(a.resolve(2, 3, Met).is_none());
    assert_eq!(m.briefing(3, Some(&a), None).goals[1].response, Ok(5));
    assert_eq!(a.decide(&m, 4).chosen.unwrap().0, 5);
    assert_eq!(a.outcome(1), Some(Met));
    assert_eq!(alternate.resolve(1, 3, Missed).unwrap().activated, [3]);
    assert_eq!(alternate.resolve(3, 4, Missed).unwrap().activated, [4]);
    assert_eq!(alternate.decide(&m, 5).chosen.unwrap().0, 4);
    assert_eq!(alternate.outcome(1), Some(Missed));
}

#[test]
fn reject_ambiguous_cycles_and_impossible_chains_without_requiring_all_paths_to_fit() {
    let goals = [goal(1, 4), goal(2, 7), goal(3, 5)];
    for rules in [
        vec![edge(1, Met, 4)],
        vec![edge(4, Missed, 2)],
        vec![edge(1, Missed, 2), edge(3, Met, 2)],
        vec![edge(3, Missed, 3)],
        vec![edge(2, Met, 3), edge(3, Met, 2)],
        vec![edge(1, Missed, 2), edge(2, Met, 3)],
    ] {
        assert!(Agenda::with_contingencies(&goals, &rules).is_err());
    }
    let rules = [edge(2, Met, 3), edge(1, Met, 2)];
    let mut a = Agenda::with_contingencies(&goals, &rules).unwrap();
    assert_eq!(a.resolve(1, 3, Met).unwrap().activated, [2]);
    // The branch would have worked with an earlier success.
    assert!(a.resolve(2, 4, Met).unwrap().activated.is_empty());
    assert!(!a.is_pending(3));
}

#[test]
fn the_clock_limit_and_a_long_chain_need_neither_wraparound_nor_recursion() {
    let goals = [goal(1, u64::MAX - 1), goal(2, u64::MAX)];
    let mut a = Agenda::with_contingencies(&goals, &[edge(1, Missed, 2)]).unwrap();
    assert_eq!(a.resolve(1, u64::MAX - 2, Missed).unwrap().activated, [2]);
    assert!(a.resolve(2, u64::MAX, Met).is_none());
    assert!(a.resolve(2, u64::MAX - 1, Met).is_some());
    let goals: Vec<_> = (0..4096).map(|id| goal(id, 4096)).collect();
    let rules: Vec<_> = (1..4096).rev().map(|id| edge(id - 1, Met, id)).collect();
    let mut a = Agenda::with_contingencies(&goals, &rules).unwrap();
    for tick in 0..4096 {
        assert!(a.resolve(tick, tick, Met).is_some());
    }
    assert_eq!(a.outcome(4095), Some(Met));
}

#[test]
fn one_standalone_result_needs_neither_a_dummy_successor_nor_a_second_resolution() {
    let goals = [goal(1, 4), goal(2, 6), goal(3, 7)];
    let mut a = Agenda::with_tracked_goals(&goals, &[], [1]).unwrap();
    assert!(a.tracks(1));
    assert!(!a.complete(1));
    assert!(a.complete(2));
    assert!(!a.tracks(3));
    let mut fork = a.clone();
    assert_eq!(a.resolve(1, 3, Met).unwrap().activated, []);
    assert!(a.resolve(1, 3, Missed).is_none());
    assert!(fork.resolve(1, 2, Missed).is_none());
    assert_eq!(fork.resolve(1, 3, Missed).unwrap().outcome, Missed);
    assert_eq!(a.outcome(1), Some(Met));
    assert!(Agenda::with_tracked_goals(&goals, &[], [9]).is_err());
    let mut linked = Agenda::with_tracked_goals(&goals, &[edge(1, Met, 2)], [1, 2]).unwrap();
    assert_eq!(linked.resolve(1, 3, Met).unwrap().activated, [2]);
    assert!(linked.resolve(2, 4, Met).is_some());
}
