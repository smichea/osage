// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

use osage_scenario::{
    Adjustment, BranchError, Change, Continuation, Control, Draft, Frame, Order, Package, Refusal, branch_at, compare,
    compile,
    run::{Branch, Run, RunError},
    simulate_until,
};

fn draft() -> Draft {
    Draft::from_json(include_str!("data/score.json")).unwrap()
}

fn run() -> Run<Package> {
    Run::new(1, compile(&draft()).unwrap())
}

fn control(manual: bool) -> Frame {
    Frame { control: vec![Control { actor: 10, manual }], ..Frame::default() }
}

fn order(target: u64) -> Frame {
    Frame { orders: vec![Order::travel(10, target)], ..Frame::default() }
}

fn delay() -> Frame {
    Frame { changes: vec![Change { signal: 3, adjustment: Adjustment::Delay { extra: 10 } }], ..Frame::default() }
}

#[test]
fn the_cursor_bounds_both_comparison_and_intervention() {
    let mut full = run();
    let start = full.checkpoint();
    simulate_until(&mut full, 130).unwrap();
    let partial = full.restore(&start, 39).unwrap();
    assert_eq!(compare(&partial, &full), Err(RunError::InvalidCut));
    let mut alternative = draft();
    alternative.revision.push('x');
    let other = Run::new(3, compile(&alternative).unwrap());
    assert_eq!(compare(&partial, &other), Err(RunError::WrongModel));
    for (reference, tick) in [(&full, 130), (&partial, 39), (&partial, u64::MAX), (&other, 0)] {
        assert_eq!(
            branch_at(reference, tick, 2, "outside", Frame::default(), Continuation::Resubmit).err(),
            Some(BranchError::NoRecordedTick { tick, end: reference.state().next_tick() })
        );
    }
    for policy in [Continuation::Autonomous, Continuation::Resubmit] {
        let same = branch_at(&partial, 38, 2, "same", Frame::default(), policy).unwrap();
        assert_eq!(same.state().next_tick(), 39);
        assert_eq!(same.state(), partial.state());
        assert_eq!(compare(&partial, &same).unwrap().shared_commits, 39);
        assert!(partial.is_replay());
        assert!(!same.is_replay());
    }
}

#[test]
fn branch_records_the_preceding_cut_and_refuses_known_id_reuse() {
    let mut reference = run();
    simulate_until(&mut reference, 130).unwrap();
    let child = branch_at(&reference, 39, 2, "delay", delay(), Continuation::default()).unwrap();
    assert_eq!(child.id(), 2);
    assert_eq!(child.branch(), Some(&Branch { parent: 1, after: 39, reason: "delay".into() }));
    let diff = compare(&reference, &child).unwrap();
    assert_eq!(diff.shared_commits, 39);
    assert_eq!(diff.changed_objectives, [102]);
    assert_eq!(diff.first_event.unwrap().right.unwrap().tick, 120);
    for (id, reason) in [(1, "parent"), (2, "self"), (3, " ")] {
        assert_eq!(
            branch_at(&child, 39, id, reason, delay(), Continuation::Resubmit).err(),
            Some(BranchError::InvalidRun(RunError::InvalidBranch))
        );
    }
}

#[test]
fn later_author_changes_require_an_explicit_script() {
    let mut reference = run();
    simulate_until(&mut reference, 39).unwrap();
    reference.advance(delay()).unwrap();
    simulate_until(&mut reference, 51).unwrap();
    assert_eq!(
        branch_at(&reference, 2, 2, "idle", Frame::default(), Continuation::default()).err(),
        Some(BranchError::LaterInput { tick: 39 })
    );
    let same = branch_at(&reference, 2, 2, "script", Frame::default(), Continuation::Resubmit).unwrap();
    assert!(same.commits().eq(reference.commits()));
    assert_eq!(same.state(), reference.state());
}

#[test]
fn a_manual_role_cannot_silently_idle_after_the_replacement() {
    let mut reference = run();
    reference.advance(control(true)).unwrap();
    simulate_until(&mut reference, 4).unwrap();
    assert_eq!(
        branch_at(&reference, 1, 2, "idle", Frame::default(), Continuation::default()).err(),
        Some(BranchError::ManualControl { tick: 2, actor: 10 })
    );
    let released = branch_at(&reference, 1, 2, "release", control(false), Continuation::Autonomous).unwrap();
    assert_eq!(released.state().manual_roles().next(), None);
    assert_eq!(reference.state().manual_roles().next(), Some(10));
    let same = branch_at(&reference, 1, 3, "script", Frame::default(), Continuation::Resubmit).unwrap();
    assert!(same.commits().eq(reference.commits()));
}

#[test]
fn later_commands_are_rechecked_and_their_receipts_are_recomputed() {
    let mut reference = run();
    reference.advance(control(true)).unwrap();
    reference.advance(Frame::default()).unwrap();
    reference.advance(order(3)).unwrap();
    let original = reference.state().clone();
    assert_eq!(
        branch_at(&reference, 1, 2, "idle", Frame::default(), Continuation::default()).err(),
        Some(BranchError::LaterInput { tick: 2 })
    );
    let child = branch_at(&reference, 1, 2, "depart early", order(2), Continuation::Resubmit).unwrap();
    let before = reference.commits().next_back().unwrap();
    let after = child.commits().next_back().unwrap();
    assert_eq!(after.stamp.tick, 2);
    assert_eq!(before.input, after.input);
    assert!(before.receipt.attempts[0].result.is_ok());
    assert_eq!(after.receipt.attempts[0].result, Err(Refusal::InTransit));
    for (replacement, expected) in [(order(3), 0), (Frame::default(), 2)] {
        let error = branch_at(&reference, 0, 3, "no control", replacement, Continuation::Resubmit).err().unwrap();
        assert!(error.to_string().contains(&format!("tick {expected}")));
        assert!(matches!(error, BranchError::Rejected { tick, error: RunError::Rejected(_) } if tick == expected));
    }
    assert_eq!(reference.state(), &original);
    assert_eq!(reference.cut(), 3);
}
