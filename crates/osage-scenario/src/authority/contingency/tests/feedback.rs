// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

use super::*;
use minds::{Belief, Resolution};

fn configured(together: bool) -> Package {
    let mut d = population(together);
    for role in &mut d.cast {
        let actor = role.policy.actor;
        for g in &role.goals {
            role.outcome_memories.push(OutcomeMemory {
                goal: g.id,
                id: 10000 - (actor * 3 + g.id),
                topic: 100 + g.id,
                revision: 1,
                met: 71,
                missed: 72,
                evidence: vec![10],
            });
        }
    }
    compile(&d).unwrap()
}

type Batch<'a> = Vec<(u64, &'a OutcomeMemory, GoalOutcome)>;

// Build the set of actual results, then inspect every authored mapping.
// Give this control the same early return on an empty tick.
fn scan_all<'a>(p: &'a Package, results: &[(u64, Resolution)]) -> Batch<'a> {
    if results.is_empty() {
        return Vec::new();
    }
    let current: BTreeMap<_, _> = results.iter().map(|(a, r)| ((*a, r.goal), r.outcome)).collect();
    let mut due = Vec::new();
    for (&actor, role) in &p.cast {
        for rule in &role.outcome_memories {
            if let Some(&outcome) = current.get(&(actor, rule.goal)) {
                due.push((actor, rule, outcome));
            }
        }
    }
    due.sort_unstable_by_key(|(_, rule, _)| rule.id);
    due
}

type Index = BTreeMap<(u64, u64), usize>;

fn offsets(p: &Package) -> Index {
    p.cast
        .iter()
        .flat_map(|(&actor, role)| role.outcome_memories.iter().enumerate().map(move |(i, m)| ((actor, m.goal), i)))
        .collect()
}

// The initial design. Construct offsets once, outside the measurements.
fn indexed<'a>(p: &'a Package, index: &Index, results: &[(u64, Resolution)]) -> Batch<'a> {
    let mut due = Vec::new();
    for (actor, result) in results {
        if let Some(&offset) = index.get(&(*actor, result.goal)) {
            due.push((*actor, &p.cast[actor].outcome_memories[offset], result.outcome));
        }
    }
    due.sort_unstable_by_key(|(_, rule, _)| rule.id);
    due
}

fn history(p: &Package, together: bool) -> Vec<Vec<(u64, Resolution)>> {
    let index = offsets(p);
    let mut state = p.start();
    let mut frames = vec![];
    let mut count = 0;
    for tick in 0..p.duration() {
        let (_, receipt) = p.apply(&mut state, &Frame::default()).unwrap();
        let results = &receipt.resolutions;
        let due = scan_all(p, results);
        assert_eq!(indexed(p, &index, results), due);
        assert_eq!(p.memories_due(results), due);
        assert_eq!(receipt.feedback.len(), due.len());
        for (f, (actor, m, outcome)) in receipt.feedback.iter().zip(due) {
            let start = opening(actor, together);
            let dest = if actor % 2 == 1 { 2 } else { 3 };
            let (time, goal, value) = if m.goal == 1 {
                if dest == 2 { (start + 2, 1, 71) } else { (start + 1, 1, 72) }
            } else {
                (start + 5, dest, 71)
            };
            assert_eq!(m.goal, goal);
            assert_eq!(tick, time);
            assert_eq!(outcome, if value == 71 { Met } else { Missed });
            assert_eq!(f.reception, Reception::Admitted);
            assert_eq!(
                f.observation,
                Observation {
                    id: m.id,
                    recipient: actor,
                    source: actor,
                    topic: 100 + goal,
                    value,
                    revision: 1,
                    observed: tick,
                    delivered: tick,
                    expires: None,
                }
            );
            count += 1;
        }
        frames.push(receipt.resolutions);
    }
    assert_eq!(count, 1024);
    for actor in 1..=512 {
        let dest = if actor % 2 == 1 { 2 } else { 3 };
        assert_eq!(state.belief(actor, 101), Some(Belief::Known(if dest == 2 { 71 } else { 72 })));
        assert_eq!(state.belief(actor, 100 + dest), Some(Belief::Known(71)));
        assert_eq!(state.belief(actor, 105 - dest), Some(Belief::Unknown));
    }
    frames
}

#[test]
fn the_two_active_results_for_each_of_512_people_match_a_scan_and_leave_the_other_branch_unknown() {
    for together in [false, true] {
        let p = configured(together);
        let history = history(&p, together);
        let active = history.iter().filter(|r| !r.is_empty()).count();
        eprintln!("together {together} · {active} active ticks · {} possible memories · 1024 recorded", active * 1536);
    }
}

#[test]
#[ignore = "release measurement of selection and ordering only"]
fn measure_outcome_memories() {
    use std::{hint::black_box, time::Instant};
    for together in [false, true] {
        let p = configured(together);
        let frames = history(&p, together);
        let index = offsets(&p);
        let mut samples = [vec![], vec![], vec![]];
        for round in 0..21 {
            for offset in 0..3 {
                let mode = (round + offset) % 3;
                let start = Instant::now();
                for _ in 0..16 {
                    for results in &frames {
                        let results = black_box(results);
                        black_box(match mode {
                            0 => scan_all(&p, results),
                            1 => indexed(&p, &index, results),
                            _ => p.memories_due(results),
                        });
                    }
                }
                samples[mode].push(start.elapsed().as_nanos() / 16);
            }
        }
        for (method, mut times) in ["all", "index", "local"].into_iter().zip(samples) {
            times.sort_unstable();
            eprintln!("together {together} {method} median {} p95 {} max {} ns", times[10], times[19], times[20]);
        }
    }
}
