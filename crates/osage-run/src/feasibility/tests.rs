// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

use super::*;
use crate::Run;

#[derive(Eq, PartialEq)]
struct World;

impl Model for World {
    type State = usize;
    type Input = u16;
    type Receipt = usize;
    type Error = ();

    fn start(&self) -> usize {
        1
    }

    fn transition(&self, mut state: usize, input: &u16) -> Result<Transition<usize, usize>, ()> {
        state = state.wrapping_mul(2).wrapping_add(usize::from(*input));
        if *input > 2 {
            return Err(());
        }
        Ok(Transition { state, stamp: Stamp { tick: 0, phase: u16::from(*input == 2) }, receipt: state })
    }
}

fn binary(_: usize, _: &usize, index: usize) -> Choice<u16> {
    match index {
        0 => Choice::Input(0),
        1 => Choice::Input(1),
        _ => Choice::Exhaustive,
    }
}

#[test]
fn exhaustive_writer_replay_agrees_at_every_cut() {
    const DEPTH: usize = 8;
    let mut reachable = std::collections::BTreeSet::new();
    let mut cold = 0;
    for word in 0..1 << DEPTH {
        let mut run = Run::new(word, World);
        reachable.insert(*run.state());
        for shift in (0..DEPTH).rev() {
            let input = ((word >> shift) & 1) as u16;
            reachable.insert(run.advance(input).unwrap().receipt);
            cold += 1;
        }
    }

    let limits = Limits { horizon: DEPTH, attempts: 510 };
    for target in 1..=512 {
        let report = search(&World, limits, binary, |_, state, _| *state == target);
        match report.verdict {
            Verdict::Witness(inputs) => {
                assert!(reachable.contains(&target));
                let mut run = Run::new(1, World);
                for input in inputs {
                    run.advance(input).unwrap();
                }
                assert_eq!(*run.state(), target);
            }
            Verdict::Contradiction => {
                assert!(!reachable.contains(&target));
                assert_eq!((cold, report.attempts, report.peak_depth), (2048, 510, 8));
                println!(
                    "cold={cold} attempts={} peak_depth={} reachable={}",
                    report.attempts,
                    report.peak_depth,
                    reachable.len()
                );
            }
            Verdict::Unknown => panic!("incomplete search for {target}"),
        }
    }
    assert_eq!(reachable.len(), 511);
    let short = search(&World, Limits { attempts: 509, ..limits }, binary, |_, _, _| false);
    assert_eq!(short.verdict, Verdict::Unknown);
    assert_eq!(short.attempts, 509);
}

#[test]
fn missing_options_block_only_a_negative_result() {
    let choices = |depth, state: &usize, index| {
        if *state == 2 { Choice::Incomplete } else { binary(depth, state, index) }
    };
    let limits = Limits { horizon: 2, attempts: 4 };
    assert_eq!(search(&World, limits, choices, |_, _, _| false).verdict, Verdict::Unknown);
    let found = search(&World, limits, choices, |_, _, r| r == Some(&7));
    assert_eq!(found.verdict, Verdict::Witness(vec![1, 1]));
    assert_eq!(found.attempts, 4);
}

#[test]
fn errors_and_backward_phases_cannot_create_witnesses_or_poison_siblings() {
    let limits = Limits { horizon: 2, attempts: 4 };
    let choices = |depth, _: &usize, index| match (depth, index) {
        (0, 0) => Choice::Input(3), // Mutates trial, then rejects.
        (0, 1) | (1, 1) => Choice::Input(2),
        (1, 0) => Choice::Input(0), // Reverses phase after input 2.
        _ => Choice::Exhaustive,
    };
    let blocked = search(&World, limits, choices, |_, state, _| [5, 8].contains(state));
    assert_eq!(blocked, Report { verdict: Verdict::Unknown, attempts: 4, rejected: 2, peak_depth: 2 });
    let accepted = search(&World, limits, choices, |_, state, _| *state == 10);
    assert_eq!(accepted.verdict, Verdict::Witness(vec![2, 2]));
    let mut writer = Run::new(1, World);
    assert!(writer.advance(3).is_err());
    writer.advance(2).unwrap();
    assert!(writer.advance(0).is_err());
    assert_eq!(writer.advance(2).unwrap().receipt, 10);
}

#[test]
fn empty_and_zero_budget_are_distinct() {
    let limits = Limits { horizon: usize::MAX, attempts: 0 };
    assert_eq!(search(&World, limits, binary, |_, _, r| r.is_none()).verdict, Verdict::Witness(vec![]));
    assert_eq!(search(&World, limits, binary, |_, _, _| false).verdict, Verdict::Unknown);
    let empty = search(&World, limits, |_, _, _| Choice::Exhaustive, |_, _, _| false);
    assert_eq!(empty.verdict, Verdict::Contradiction);
    let zero = search(&World, Limits { horizon: 0, ..limits }, binary, |_, _, _| false);
    assert_eq!(zero.verdict, Verdict::Contradiction);
}

#[test]
fn long_idle_chain_needs_no_recursion() {
    let limits = Limits { horizon: 8100, attempts: 8100 };
    let result = search(
        &World,
        limits,
        |_, _, i| if i == 0 { Choice::Input(0) } else { Choice::Exhaustive },
        |depth, _, _| depth == limits.horizon,
    );
    assert_eq!(result.verdict, Verdict::Witness(vec![0; 8100]));
}
