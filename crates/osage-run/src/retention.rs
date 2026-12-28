// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

use super::*;
use crate::{
    feasibility::{Choice, Limits},
    strategy,
};
use std::{cell::Cell, rc::Rc};

#[derive(Default, Eq, PartialEq)]
struct Counts {
    copies: Cell<usize>,
    live: Cell<usize>,
    peak: Cell<usize>,
}

#[derive(Eq, PartialEq)]
struct World(u8, Rc<Counts>);

#[derive(Eq, PartialEq)]
struct State(usize, Rc<Counts>);

impl Counts {
    fn new_state(self: &Rc<Self>, depth: usize) -> State {
        let live = self.live.get() + 1;
        self.live.set(live);
        self.peak.set(live.max(self.peak.get()));
        State(depth, self.clone())
    }

    fn check(&self, copies: usize, peak: usize) {
        assert_eq!((self.copies.get(), self.peak.get(), self.live.get()), (copies, peak, 0));
    }
}

impl Clone for State {
    fn clone(&self) -> Self {
        self.1.copies.set(self.1.copies.get() + 1);
        self.1.new_state(self.0)
    }
}

impl Drop for State {
    fn drop(&mut self) {
        self.1.live.set(self.1.live.get() - 1);
    }
}

impl Model for World {
    type State = State;
    type Input = bool;
    type Receipt = u8;
    type Error = ();

    fn start(&self) -> State {
        self.1.new_state(0)
    }

    fn transition(&self, mut state: State, &reject: &bool) -> Result<Transition<State, u8>, ()> {
        state.0 += 1;
        if reject && self.0 == 1 {
            return Err(());
        }
        let stamp = Stamp { tick: state.0 as u64, phase: 0 };
        Ok(Transition { state, stamp, receipt: self.0 })
    }
}

#[test]
fn compulsory_waits_retain_one_state_per_world_even_when_observations_split() {
    let c = Rc::new(Counts::default());
    let worlds = [0, 1, 2].map(|id| World(id, c.clone()));
    let horizon = 10_000;
    let wait = |i| match i {
        0 => Choice::Input(false),
        1 => Choice::Exhaustive,
        _ => panic!("read past the end marker"),
    };
    let single = feasibility::search(
        &worlds[0],
        Limits { horizon, attempts: horizon },
        |_, _, i| wait(i),
        |_, state, _| state.0 == horizon,
    );
    assert_eq!(single.verdict, feasibility::Verdict::Witness(vec![false; horizon]));
    assert_eq!(single.attempts, horizon);
    c.check(0, 1);
    let common = strategy::delayed(
        &worlds,
        Limits { horizon, attempts: 3 * horizon },
        7,
        |_, i| wait(i),
        |_, state, &cue| (cue, state.0 == horizon),
    )
    .unwrap();
    let strategy::Verdict::Witness(plan) = common.verdict else { panic!() };
    assert_eq!(plan.decisions(), 8 + 3 * (horizon - 8));
    assert_eq!(common.attempts, 3 * horizon);
    c.check(0, 3);
}

#[test]
fn one_buffered_sibling_survives_rejection_and_partial_coverage() {
    let menu = |i| match i {
        0 => Choice::Input(true),
        1 => Choice::Input(false),
        2 => Choice::Incomplete,
        _ => panic!("queried after the incomplete marker"),
    };
    for pass in [false, true] {
        let c = Rc::new(Counts::default());
        let single = feasibility::search(
            &World(1, c.clone()),
            Limits { horizon: 1, attempts: 2 },
            |_, state, i| {
                assert_eq!(state.0, 0);
                menu(i)
            },
            |_, state, _| pass && state.0 == 1,
        );
        assert_eq!((single.attempts, single.rejected), (2, 1));
        assert_eq!(
            single.verdict,
            if pass { feasibility::Verdict::Witness(vec![false]) } else { feasibility::Verdict::Unknown }
        );
        c.check(1, 2);
        // The rejected first action touches only worlds 0 and 1.
        for budget in 0..=5 {
            let c = Rc::new(Counts::default());
            let worlds = [0, 1, 2].map(|id| World(id, c.clone()));
            let report = strategy::search(
                &worlds,
                Limits { horizon: 1, attempts: budget },
                |_, i| menu(i),
                |_, state, &cue| (cue, pass && state.0 == 1),
            )
            .unwrap();
            assert_eq!((report.attempts, report.rejected), (budget, usize::from(budget >= 2)));
            if pass && budget == 5 {
                let strategy::Verdict::Witness(plan) = report.verdict else { panic!() };
                assert_eq!(plan.start().input(), Some(&false));
            } else {
                assert_eq!(report.verdict, strategy::Verdict::Unknown);
            }
            c.check(budget.min(2), 3 + budget.min(2));
        }
    }
}
