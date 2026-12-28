// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

//! Synthetic transfer controls from research/17-human-decisions.md.
//! Approval covers the invented fixtures alone. No historical dialogue is used.

use osage_scenario::{
    minds::{Belief, WaitReason},
    run::Run,
    *,
};

fn finish(run: &mut Run<Package>) {
    while run.state().next_tick() < run.model().duration() {
        run.advance(Frame::default()).unwrap();
    }
}

#[test]
fn disputed_authorship_leaves_time_to_return_the_copy() {
    let draft = Draft::from_json(include_str!("data/verse.json")).unwrap();
    let mut both = Run::new(1, compile(&draft).unwrap());
    both.advance(Frame::default()).unwrap();
    let mut one = both
        .fork(
            2,
            "Miss the second attribution",
            Frame { changes: vec![Change { signal: 5, adjustment: Adjustment::Miss }], ..Default::default() },
        )
        .unwrap();
    for run in [&mut both, &mut one] {
        finish(run);
        assert!(run.commits().nth(1).unwrap().receipt.dispatches.contains(&Dispatch::NoContact(6)));
        assert_eq!(role_view(run, 40).unwrap().at, Some(1));
        assert_eq!(heard_by(run, 40).count(), 0);
        assert_eq!(run.state().belief(40, 50), Some(Belief::Unknown));
    }
    assert_eq!(both.state().belief(10, 50), Some(Belief::Conflict));
    let choice = &both.commits().nth(3).unwrap().receipt;
    assert!(choice.waiting.contains(&(10, 1, WaitReason::Conflict)));
    assert_eq!(choice.attempts[0].goal, Some(2));
    assert_eq!(choice.attempts[0].proposal.as_ref().unwrap().evidence, [3]);
    assert_eq!(role_view(&both, 10).unwrap().at, Some(4));
    assert_eq!(both.state().holder(77), Some(50));
    assert_eq!(one.state().belief(10, 50), Some(Belief::Known(701)));
    let choice = &one.commits().nth(3).unwrap().receipt;
    assert_eq!(choice.attempts[0].goal, Some(1));
    assert_eq!(choice.attempts[0].proposal.as_ref().unwrap().evidence, [4]);
    assert_eq!(role_view(&one, 10).unwrap().at, Some(2));
    assert_eq!(one.state().holder(77), Some(10));
}

fn check_hearing(draft: &Draft, heard: bool) {
    let mut run = Run::new(1, compile(draft).unwrap());
    finish(&mut run);
    assert!(run.commits().all(|c| c.receipt.events.is_empty() && c.receipt.outcomes.is_empty()));
    let dispatch = if heard { Dispatch::Sent(4) } else { Dispatch::NoContact(4) };
    assert_eq!(run.commits().nth(1).unwrap().receipt.dispatches, [dispatch]);
    assert_eq!(heard_by(&run, 10).count(), usize::from(heard));
    assert_eq!(run.state().belief(10, 50), Some(if heard { Belief::Known(1) } else { Belief::Unknown }));
}

#[test]
fn separate_readings_and_an_invented_audibility_boundary() {
    let mut draft = Draft::from_json(include_str!("data/witness.json")).unwrap();
    assert_eq!(compile(&draft).unwrap().space().assigned()[&10], 100);
    check_hearing(&draft, false); // 301 cm
    let mut ambiguous = draft.clone();
    ambiguous.brief.readings[0].evidence_choices.clear();
    assert!(matches!(compile(&ambiguous), Err(BuildError::History(_))));
    let preview = draft.preview(2).unwrap();
    assert_eq!(preview.space.people()[&10].at, 3);
    assert_eq!(draft.brief.choice.as_ref().unwrap().selected, 1);
    draft.brief.choice =
        Some(history::Choice { selected: 2, rationale: "Test the proximity motif separately.".into() });
    let near = compile(&draft).unwrap();
    assert_eq!(near.space().assigned()[&10], 101);
    assert_eq!(near.space().people()[&10].at, 3);
    assert_eq!(near.dependencies()["people[10]"], [2, 10]);
    check_hearing(&draft, true); // 300 cm
    draft.signals[0].medium = Medium::Radius { cm: 299 };
    check_hearing(&draft, false);
}

fn corroborated_copy(second: u64) -> Draft {
    let mut d = Draft::from_json(include_str!("data/verse.json")).unwrap();
    // Two readers agree. The listener knows only the origins they state.
    d.memories[1].observation.value = 701;
    d.cast[0].requirements = vec![minds::Requirement { goal: 1, minimum: 2 }];
    d.cast[0].attributions = vec![
        minds::Attribution { observation: 4, stated_origin: 80 },
        minds::Attribution { observation: 5, stated_origin: second },
    ];
    d
}

#[test]
fn agreement_alone_does_not_make_two_independent_accounts() {
    let mut copied = Run::new(1, compile(&corroborated_copy(80)).unwrap());
    let mut separate = Run::new(2, compile(&corroborated_copy(81)).unwrap());
    separate.advance(Frame::default()).unwrap();
    let mut missed = separate
        .fork(
            3,
            "Second reader inaudible",
            Frame { changes: vec![Change { signal: 5, adjustment: Adjustment::Miss }], ..Default::default() },
        )
        .unwrap();
    for r in [&mut copied, &mut separate, &mut missed] {
        finish(r);
        assert_eq!(r.state().belief(10, 50), Some(Belief::Known(701)));
        assert_eq!(r.state().belief(40, 50), Some(Belief::Unknown));
    }
    assert_eq!(heard_by(&copied, 10).collect::<Vec<_>>(), heard_by(&separate, 10).collect::<Vec<_>>());
    assert_eq!(heard_by(&missed, 10).count(), 1);
    assert_eq!(separate.commits().next(), missed.commits().next());
    for r in [&copied, &missed] {
        let choice = &r.commits().nth(3).unwrap().receipt;
        assert!(choice.waiting.contains(&(10, 1, WaitReason::Uncorroborated { known: 1, required: 2 })));
        assert_eq!(choice.attempts[0].goal, Some(2));
        assert_eq!(r.state().holder(77), Some(50));
    }
    let report = &separate.commits().nth(3).unwrap().receipt;
    assert_eq!(report.attempts[0].goal, Some(1));
    assert_eq!(report.attempts[0].proposal.as_ref().unwrap().evidence, [4, 5]);
    assert_eq!(separate.state().holder(77), Some(10));
    let proof = explain(&separate, Cause::Attempt { tick: 3, actor: 10 }).unwrap();
    assert_eq!(
        proof.steps[&Cause::Attempt { tick: 3, actor: 10 }].parents,
        [Cause::Observation(4), Cause::Observation(5)]
    );
}

#[test]
fn origins_must_be_disclosed_to_the_right_person() {
    let mut d = corroborated_copy(81);
    for other in [1, 6, 999] {
        d.cast[0].attributions[0].observation = other;
        assert!(matches!(compile(&d),Err(BuildError::Invalid {path,..}) if path=="cast[10].corroboration"));
    }
    let mut unknown = corroborated_copy(81);
    unknown.cast[0].attributions.pop();
    let mut r = Run::new(1, compile(&unknown).unwrap());
    finish(&mut r);
    // An author can trace the second report but the listener lacks an origin.
    assert!(explain(&r, Cause::Observation(5)).is_some());
    assert_eq!(r.state().holder(77), Some(50));
}
