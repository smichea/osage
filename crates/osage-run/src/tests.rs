// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

use super::*;

#[derive(Eq, PartialEq)]
struct World(u64);

impl Model for World {
    type State = i64;
    type Input = (u64, u16, i64);
    type Receipt = i64;
    type Error = &'static str;

    fn start(&self) -> i64 {
        0
    }

    fn transition(
        &self,
        mut state: i64,
        &(tick, phase, delta): &Self::Input,
    ) -> Result<Transition<i64, i64>, Self::Error> {
        state += delta;
        if delta < 0 {
            return Err("unavailable");
        }
        Ok(Transition { state, stamp: Stamp { tick, phase }, receipt: state })
    }
}

#[test]
fn every_pair_of_cuts_replays_the_same_prefix() {
    let mut run = Run::new(1, World(3));
    let mut saved = vec![run.checkpoint()];
    for input in [(0, 1, 1), (0, 1, 2), (0, 2, 0), (4, 1, 9)] {
        run.advance(input).unwrap();
        saved.push(run.checkpoint());
    }
    for (after, snapshot) in saved.iter().enumerate() {
        for (through, expected) in saved.iter().enumerate().skip(after) {
            let at = run.restore(snapshot, through).unwrap();
            assert_eq!(at.cut(), through);
            assert_eq!(at.state(), &expected.state);
            assert_eq!(first_difference(at.commits(), run.commits().take(through)), None);
        }
    }
    assert!(matches!(run.restore(&saved[3], 2), Err(RunError::InvalidCut)));
    assert!(matches!(run.restore(&saved[0], 5), Err(RunError::InvalidCut)));
}

#[test]
fn forks_drop_suffix_and_cannot_reuse_an_unrelated_checkpoint() {
    let mut run = Run::new(7, World(3));
    run.advance((1, 1, 5)).unwrap();
    let saved = run.checkpoint();
    run.advance((2, 1, 6)).unwrap();
    let mut at = run.restore(&saved, 1).unwrap();
    assert_eq!(at.advance((2, 1, 8)), Err(RunError::NeedsFork(2)));
    assert_eq!(*at.state(), 5);
    assert!(matches!(at.fork(7, "reuse", (2, 1, 8)), Err(RunError::InvalidBranch)));
    let child = at.fork(8, "reconsider", (2, 1, 8)).unwrap();
    assert_eq!(child.branch(), Some(&Branch { parent: 7, after: 1, reason: "reconsider".into() }));
    assert_eq!((*child.state(), *run.state()), (13, 11));
    assert_eq!(first_difference(run.commits(), child.commits()).unwrap().index, 1);
    assert!(matches!(run.restore(&child.checkpoint(), 2), Err(RunError::WrongPrefix)));
    assert!(matches!(run.restore(&Run::new(7, World(4)).checkpoint(), 1), Err(RunError::WrongModel)));
    assert_eq!(child.restore(&saved, 2).unwrap().state(), child.state());
}

#[test]
fn failed_steps_and_bad_replay_have_no_effect() {
    let mut run = Run::new(1, World(1));
    let start = run.checkpoint();
    run.advance((2, 3, 7)).unwrap();
    assert_eq!(run.advance((2, 2, 1)), Err(RunError::TimeReversal));
    assert_eq!(run.advance((3, 1, -1)), Err(RunError::Rejected("unavailable")));
    assert_eq!((*run.state(), run.cut()), (7, 1));
    Arc::get_mut(&mut run.history[0]).unwrap().receipt += 1;
    assert!(matches!(run.restore(&start, 1), Err(RunError::Diverged(1))));
    assert_eq!((*run.state(), run.cut()), (7, 1));
    assert_eq!(first_difference([1, 2], [1]), Some(Difference { index: 1, left: Some(2), right: None }));
    assert_eq!(first_difference([], [3]), Some(Difference { index: 0, left: None, right: Some(3) }));
}

#[test]
fn restored_tip_cannot_be_a_second_writer() {
    let mut live = Run::new(1, World(1));
    live.advance((1, 0, 7)).unwrap();
    let mut restored = live.restore(&live.checkpoint(), live.cut()).unwrap();
    live.advance((2, 0, 1)).unwrap();
    assert_eq!(restored.advance((2, 0, 2)), Err(RunError::NeedsFork(2)));
    let branch = restored.fork(2, "new input", (2, 0, 2)).unwrap();
    assert_eq!((*live.state(), *branch.state()), (8, 9));
}

#[test]
fn the_first_intervention_can_wait_for_a_live_controller() {
    let mut run = Run::new(1, World(1));
    run.advance((1, 0, 4)).unwrap();
    let saved = run.checkpoint();
    run.advance((2, 0, 5)).unwrap();
    let replay = run.restore(&saved, 1).unwrap();
    assert!(replay.is_replay());
    assert!(matches!(replay.fork_writer(1, "new player"), Err(RunError::InvalidBranch)));
    assert!(matches!(replay.fork_writer(2, " "), Err(RunError::InvalidBranch)));
    let mut live = replay.fork_writer(2, "new player").unwrap();
    assert!(!live.is_replay());
    assert_eq!(live.cut(), 1);
    assert_eq!(first_difference(live.commits(), replay.commits()), None);
    assert_eq!(live.advance((2, 0, -1)), Err(RunError::Rejected("unavailable")));
    live.advance((2, 0, 7)).unwrap();
    assert_eq!((*live.state(), *run.state(), *replay.state()), (11, 9, 4));
    assert_eq!(live.branch().unwrap().after, 1);
}
