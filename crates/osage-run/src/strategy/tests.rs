// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

use super::*;
use crate::{Run, Transition};

#[derive(Clone, Copy, Eq, PartialEq)]
struct Build {
    id: u8,
    signs: u8,
    accepts: u8,
}

impl Model for Build {
    type State = usize;
    type Input = u8;
    type Receipt = u8;
    type Error = ();

    fn start(&self) -> usize {
        1
    }

    fn transition(&self, state: usize, input: &u8) -> Result<Transition<usize, u8>, ()> {
        if *input > 2 {
            return Err(());
        }
        let receipt = if state == 1 { (self.signs >> ((self.id + input) % 3)) & 1 } else { 0 };
        Ok(Transition {
            stamp: Stamp { tick: 0, phase: u16::from(*input == 2) },
            state: state.wrapping_mul(2).wrapping_add(usize::from(*input)),
            receipt,
        })
    }
}

fn binary(_: usize, index: usize) -> Choice<u8> {
    match index {
        0 => Choice::Input(0),
        1 => Choice::Input(1),
        _ => Choice::Exhaustive,
    }
}

fn assess(build: &Build, &state: &usize, &sign: &u8) -> (u8, bool) {
    (sign, state >= 4 && build.accepts & (1 << (state - 4)) != 0)
}

#[test]
fn compare_every_small_observation_policy_and_replay_through_fresh_writers() {
    // All three worlds have the same menu at each of two decisions.
    // The first choice selects the signal. Each world accepts an
    // arbitrary subset of the four possible action sequences.
    let limits = Limits { horizon: 2, attempts: 18 };
    let mut counts = [0; 4];
    for signs in 0..8 {
        for subset in 0_u16..4096 {
            let builds = [0, 1, 2].map(|id| Build { id, signs, accepts: ((subset >> (id * 4)) & 15) as u8 });
            // An independent table has three bits: initial decision,
            // then one response to each possible observation.
            let expected = (0_u8..8).any(|table| {
                let first = table & 1;
                builds.iter().all(|b| {
                    let signal = (signs >> ((b.id + first) % 3)) & 1;
                    let reply = (table >> (1 + signal)) & 1;
                    b.accepts & (1 << (2 * first + reply)) != 0
                })
            });
            let fixed = builds.iter().fold(15, |set, b| set & b.accepts) != 0;
            let separate = builds.iter().all(|b| b.accepts != 0);
            let report = search(&builds, limits, binary, assess).unwrap();
            assert!(report.attempts <= limits.attempts);
            assert_eq!(report.rejected, 0);
            let blind = search(&builds, limits, binary, |m, s, r| ((), assess(m, s, r).1)).unwrap();
            assert_eq!(matches!(blind.verdict, Verdict::Witness(_)), fixed);
            assert_ne!(blind.verdict, Verdict::Unknown);
            match report.verdict {
                Verdict::Witness(strategy) => {
                    assert!(expected && separate);
                    counts[usize::from(!fixed)] += 1;
                    assert_eq!(strategy.decisions(), if signs == 0 || signs == 7 { 2 } else { 3 });
                    for world in builds {
                        let mut cursor = strategy.start();
                        let mut run = Run::new(1, world);
                        while let Some(&input) = cursor.input() {
                            let sign = run.advance(input).unwrap().receipt;
                            cursor.observe(&sign).unwrap();
                        }
                        assert_eq!(run.cut(), 2);
                        assert!(assess(&world, run.state(), &0).1);
                    }
                }
                Verdict::Contradiction => {
                    assert!(!expected && !fixed);
                    counts[2 + usize::from(!separate)] += 1;
                }
                Verdict::Unknown => panic!("the complete tree fits in 18 calls"),
            }
        }
    }
    assert_eq!(counts, [13560, 3312, 10128, 5768]);
}

const PAIR: [Build; 2] = [Build { id: 0, signs: 1, accepts: 1 }, Build { id: 1, signs: 1, accepts: 2 }];

#[test]
fn two_people_retain_earlier_clues_even_if_the_current_view_coincides() {
    let limits = Limits { horizon: 3, attempts: 28 };
    let result =
        search(&PAIR, limits, binary, |m, &state, &sign| (sign, state >= 8 && (state % 2) as u8 == m.id)).unwrap();
    let Verdict::Witness(plan) = result.verdict else { panic!() };
    assert_eq!(plan.decisions(), 5);
    for build in PAIR {
        let mut cursor = plan.start();
        let initial = cursor.input();
        assert_eq!(cursor.observe(&7), Err(Unexpected::Observation));
        assert_eq!(cursor.input(), initial);
        let mut run = Run::new(1, build);
        for _ in 0..2 {
            let observation = run.advance(*cursor.input().unwrap()).unwrap().receipt;
            cursor.observe(&observation).unwrap();
        }
        assert_eq!(cursor.input(), Some(&build.id));
        cursor.observe(&0).unwrap();
        assert_eq!(cursor.input(), None);
        assert_eq!(cursor.observe(&0), Err(Unexpected::Finished));
    }
}

#[test]
fn hidden_individual_success_cannot_branch_or_finish_the_common_plan() {
    let limits = Limits { horizon: 2, attempts: 12 };
    for durable in [true, false] {
        let result = search(&PAIR, limits, binary, |m, &state, _| {
            ((), if m.id == 0 { durable || state < 4 } else { state >= 4 })
        })
        .unwrap();
        if durable {
            let Verdict::Witness(plan) = result.verdict else { panic!() };
            assert_eq!(plan.decisions(), 2);
        } else {
            assert_eq!(result.verdict, Verdict::Contradiction);
        }
    }
}

#[test]
fn an_incomplete_branch_does_not_hide_a_proven_counterexample_or_a_later_witness() {
    let menu = |step, i| match (step, i) {
        (0, 0) | (1, 0) => Choice::Input(0),
        (0, 1) => Choice::Input(1),
        _ => Choice::Exhaustive,
    };
    let limits = Limits { horizon: 2, attempts: 8 };
    // An action can be refuted by a different observation after another
    // observation was unresolved. Use a missing transition for one model.
    #[derive(PartialEq, Eq)]
    struct Partial(u8);
    impl Model for Partial {
        type State = Option<u8>;
        type Input = u8;
        type Receipt = u8;
        type Error = ();
        fn start(&self) -> Self::State {
            None
        }
        fn transition(&self, state: Self::State, input: &u8) -> Result<Transition<Self::State, u8>, ()> {
            if state == Some(0) && self.0 == 1 {
                return Err(());
            }
            Ok(Transition { state: Some(*input), stamp: Stamp { tick: 0, phase: 0 }, receipt: self.0 })
        }
    }
    for models in [[Partial(0), Partial(1)], [Partial(1), Partial(0)]] {
        for success in [true, false] {
            let result = search(&models, limits, menu, |_, s, r| (*r, success && *s == Some(1))).unwrap();
            if success {
                let Verdict::Witness(plan) = result.verdict else { panic!() };
                assert_eq!(plan.decisions(), 1);
                assert_eq!(plan.start().input(), Some(&1));
            } else {
                assert_eq!(result.verdict, Verdict::Contradiction);
            }
        }
    }
}

#[test]
fn budgets_partial_coverage_invalid_actions_and_clock_reversal() {
    let mut limits = Limits { horizon: 2, attempts: 12 };
    assert_eq!(search::<Build, _>(&[], limits, binary, assess), Err(EmptySet));
    let full = search(&PAIR, limits, binary, assess).unwrap();
    assert!(matches!(full.verdict, Verdict::Witness(_)));
    for attempts in 0..full.attempts {
        let result = search(&PAIR, Limits { attempts, ..limits }, binary, assess).unwrap();
        assert_eq!((result.attempts, result.verdict), (attempts, Verdict::Unknown));
    }
    limits.attempts = full.attempts;
    assert_eq!(search(&PAIR, limits, binary, assess).unwrap(), full);
    limits.attempts = 12;
    let impossible = |_: &Build, _: &usize, _: &u8| ((), false);
    let no = search(&PAIR, limits, binary, impossible).unwrap();
    assert_eq!((no.attempts, no.verdict), (12, Verdict::Contradiction));
    for first in [2, 3] {
        let result = search(
            &PAIR,
            limits,
            |depth, i| if i == 0 { Choice::Input(if depth == 0 { first } else { 0 }) } else { Choice::Exhaustive },
            impossible,
        )
        .unwrap();
        assert_eq!((result.rejected, result.verdict), (1, Verdict::Unknown));
    }
    assert_eq!(search(&PAIR, limits, |_, _| Choice::Incomplete, impossible).unwrap().verdict, Verdict::Unknown);
    limits.horizon = 0;
    assert_eq!(search(&PAIR, limits, binary, impossible).unwrap().verdict, Verdict::Contradiction);
}

#[test]
fn a_long_single_path_can_be_built_replayed_and_dropped_on_a_small_stack() {
    #[derive(Eq, PartialEq)]
    struct Counter;
    impl Model for Counter {
        type State = usize;
        type Input = ();
        type Receipt = ();
        type Error = ();
        fn start(&self) -> usize {
            0
        }
        fn transition(&self, state: usize, _: &()) -> Result<Transition<usize, ()>, ()> {
            Ok(Transition { state: state + 1, stamp: Stamp { tick: state as u64, phase: 0 }, receipt: () })
        }
    }
    std::thread::Builder::new()
        .stack_size(256 * 1024)
        .spawn(|| {
            let horizon = 20_000;
            for target in [horizon, horizon + 1] {
                let result = search(
                    &[Counter],
                    Limits { horizon, attempts: horizon },
                    |_, i| if i == 0 { Choice::Input(()) } else { Choice::Exhaustive },
                    |_, &state, _| ((), state == target),
                )
                .unwrap();
                assert_eq!(result.peak_depth, horizon);
                if target == horizon {
                    let Verdict::Witness(plan) = result.verdict else { panic!() };
                    assert_eq!(plan.decisions(), horizon);
                    let mut cursor = plan.start();
                    for _ in 0..horizon {
                        assert_eq!(cursor.input(), Some(&()));
                        cursor.observe(&()).unwrap();
                    }
                    assert_eq!(cursor.input(), None);
                } else {
                    assert_eq!(result.verdict, Verdict::Contradiction);
                }
            }
        })
        .unwrap()
        .join()
        .unwrap();
}

#[test]
fn delaying_a_signal_across_a_forced_wait_matches_every_policy_table() {
    // At depth zero, a move selects a sign. Depth one must wait.
    // The final answer can use that sign for delays zero and one.
    let limits = Limits { horizon: 3, attempts: 24 };
    let choice = |depth, i| if depth == 1 && i > 0 { Choice::Exhaustive } else { binary(depth, i) };
    let evaluate = |model: &Build, &state: &usize, &sign: &u8| {
        let word = ((state & 4) >> 1) | (state & 1);
        (sign, state >= 8 && (model.accepts & (1 << word)) != 0)
    };
    let mut witnesses = [0; 3];
    for signs in 0..8 {
        for subset in 0_u16..4096 {
            let builds = [0, 1, 2].map(|id| Build { id, signs, accepts: ((subset >> (id * 4)) & 15) as u8 });
            for (delay, count) in witnesses.iter_mut().enumerate() {
                let expected = (0_u8..8).any(|policy| {
                    let first = policy & 1;
                    builds.iter().all(|world| {
                        let seen = if delay < 2 { (signs >> ((world.id + first) % 3)) & 1 } else { 0 };
                        let reply = (policy >> (1 + seen)) & 1;
                        world.accepts & (1 << (2 * first + reply)) != 0
                    })
                });
                let report = delayed(&builds, limits, delay, choice, evaluate).unwrap();
                assert_eq!(report.rejected, 0);
                assert!(report.attempts <= limits.attempts);
                match report.verdict {
                    Verdict::Witness(plan) => {
                        assert!(expected);
                        *count += 1;
                        for b in builds {
                            let mut cursor = plan.start();
                            let mut run = Run::new(1, b);
                            let mut queue = std::collections::VecDeque::new();
                            while let Some(&move_id) = cursor.input() {
                                queue.push_back(run.advance(move_id).unwrap().receipt);
                                let next = if queue.len() > delay { queue.pop_front() } else { None };
                                cursor.observe(&next).unwrap();
                            }
                            assert_eq!(run.cut(), 3);
                            assert!(evaluate(&b, run.state(), &0).1);
                        }
                    }
                    Verdict::Contradiction => assert!(!expected),
                    Verdict::Unknown => panic!("all 24 calls were allowed"),
                }
            }
        }
    }
    assert_eq!(witnesses, [16872, 16872, 13560]);
}

#[test]
fn extreme_delay_does_not_allocate_the_delay_or_hide_a_rejected_choice() {
    let choices = |_: usize, i: usize| match i {
        0 => Choice::Input(3),
        1 => Choice::Input(0),
        _ => Choice::Exhaustive,
    };
    let limits = Limits { horizon: 2, attempts: 8 };
    let r = delayed(&PAIR, limits, usize::MAX, choices, assess).unwrap();
    assert_eq!(r.verdict, Verdict::Unknown);
    assert_eq!(r.rejected, 2);
    let r = delayed(&PAIR[..1], limits, usize::MAX, choices, assess).unwrap();
    let Verdict::Witness(plan) = r.verdict else { panic!() };
    assert_eq!(r.rejected, 2);
    let mut cursor = plan.start();
    for _ in 0..2 {
        assert_eq!(cursor.input(), Some(&0));
        cursor.observe(&None).unwrap();
    }
    assert_eq!(cursor.input(), None);
}

#[test]
fn adjacent_boundaries_match_all_pairs_including_different_stopping_times() {
    // Enumerate a family of finite trees with independently varying
    // branch points, repeated inputs, early stops and child order.
    type Tree = Strategy<u8, u8>;
    fn build(tree: &mut Tree, shape: u32, level: u32, address: u32, width: u8) -> usize {
        let input = if level < shape % 5 { 0 } else { ((shape >> (address % 11)) & 1) as u8 };
        let mut edges = Vec::new();
        for observation in 0..width {
            let code = shape.rotate_left((address + u32::from(observation) * 3) % 13);
            let stop = level >= 5 || (level > 0 && (code & 5) == 5);
            let next = (!stop).then(|| {
                build(
                    tree,
                    shape,
                    level + 1,
                    address * 3 + u32::from(observation) + 1,
                    if code & 8 == 0 { 1 } else { 2 },
                )
            });
            edges.push((observation, next));
        }
        let index = tree.steps.len();
        tree.steps.push(Decision { input, edges });
        index
    }

    fn enumerate(tree: &Tree, node: Option<usize>, path: &mut Vec<(u8, u8)>, leaves: &mut Vec<Vec<(u8, u8)>>) {
        let Some(i) = node else {
            leaves.push(path.clone());
            return;
        };
        for &(sign, child) in &tree.steps[i].edges {
            path.push((tree.steps[i].input, sign));
            enumerate(tree, child, path, leaves);
            path.pop();
        }
    }

    let mut pairs = 0;
    let mut margins = std::collections::BTreeSet::new();
    for shape in 0..4096 {
        let mut tree = Strategy { steps: Vec::new() };
        let root = build(&mut tree, shape, 0, 0, 3);
        let mut leaves = Vec::new();
        enumerate(&tree, Some(root), &mut Vec::new(), &mut leaves);
        let mut reference = usize::MAX;
        for (i, a) in leaves.iter().enumerate() {
            for b in &leaves[..i] {
                pairs += 1;
                let equal = a.iter().zip(b).take_while(|(x, y)| x.0 == y.0).count();
                if equal < a.len().max(b.len()) {
                    let split = a.iter().zip(b).position(|(x, y)| x.1 != y.1).unwrap();
                    reference = reference.min(equal - split - 1);
                }
            }
        }
        margins.insert(reference);
        for cap in [0, 1, 2, 4, usize::MAX] {
            assert_eq!(tree.delay_margin(cap), cap.min(reference));
            for node in &mut tree.steps {
                node.edges.rotate_left(1);
            }
            assert_eq!(tree.delay_margin(cap), cap.min(reference));
        }
    }
    assert!(margins.contains(&0) && margins.contains(&1) && margins.contains(&usize::MAX));
    eprintln!("4096 trees, {pairs} leaf pairs, margins {margins:?}");
}
