// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

//! The listener decides whose directions to follow after personally
//! checking a different claim. The disputed directions remain disputed.

use osage_scenario::{
    archive::{Limits, load, save},
    library::{Library, ProductKeys},
    minds::{Belief, WaitReason},
    mission::Status,
    run::{Run, first_difference},
    *,
};

fn exercise() -> Draft {
    Draft::from_json(include_str!("data/directions.json")).unwrap()
}

fn destination(target: u64) -> Frame {
    Frame {
        control: vec![Control { actor: 40, manual: true }],
        orders: vec![Order::travel(40, target)],
        ..Default::default()
    }
}

fn play(d: &Draft, first: Frame) -> Run<Package> {
    let mut r = Run::new(1, compile(d).unwrap());
    r.advance(first).unwrap();
    simulate_until(&mut r, 130).unwrap();
    r
}

fn intent(r: &Run<Package>, tick: usize) -> &minds::Proposal {
    r.commits()
        .nth(tick)
        .unwrap()
        .receipt
        .attempts
        .iter()
        .find(|a| a.order.actor == 10)
        .unwrap()
        .proposal
        .as_ref()
        .unwrap()
}

fn no_claim(r: &Run<Package>) {
    assert_eq!(r.state().belief(10, 50), Some(Belief::Conflict));
    assert_eq!(r.commits().nth(13).unwrap().receipt.dispatches, [Dispatch::UnknownOrDisputed(60)]);
    assert!(explain(r, Cause::Dispatch(60)).is_none());
}

#[test]
fn same_advice_opposite_actions_after_a_personal_check_and_no_invented_fact() {
    let d = exercise();
    let original = play(&d, destination(2));
    let other = branch_at(&original, 0, 2, "Take the other route", destination(3), Continuation::Resubmit).unwrap();
    assert!(heard_by(&original, 10).eq(heard_by(&other, 10)));
    for (r, check, sight, chosen, rival, target) in [(&original, 20, 41, 21, 31, 3), (&other, 30, 42, 31, 21, 2)] {
        no_claim(r);
        let receipt = &r.commits().nth(13).unwrap().receipt;
        assert_eq!(receipt.assessments.len(), 2);
        for row in &receipt.assessments {
            assert_eq!(row.matched, row.report == check);
            assert_eq!(row.sight, sight);
        }
        let decision = intent(r, 13);
        assert_eq!((decision.target, decision.reason), (target, minds::Reason::Observation));
        assert_eq!(decision.evidence, [chosen]);
        let preference = decision.preference.as_ref().unwrap();
        assert_eq!(preference.other_reports, [rival]);
        assert_eq!(preference.checks, [20, 30]);
        assert!(r.commits().take(13).all(|c| c.receipt.attempts.iter().all(|a| a.order.actor != 10)));
        let attempt = Cause::Attempt { actor: 10, tick: 13 };
        let proof = explain(r, attempt).unwrap();
        assert_eq!(
            proof.steps[&attempt].parents,
            [Cause::Observation(chosen), Cause::Observation(rival), Cause::Assessment(20), Cause::Assessment(30)]
        );
        assert_eq!(
            proof.steps[&Cause::Assessment(check)].parents,
            [Cause::Observation(check), Cause::Observation(sight)]
        );
        assert!(proof.steps.contains_key(&Cause::Attempt { actor: 40, tick: 0 }));
    }
    assert!(matches!(diagnose(&original, 100).unwrap().outcome.status, Status::Met { tick: 25, .. }));
    assert_eq!(diagnose(&other, 100).unwrap().outcome.status, Status::Expired);
    assert_eq!(compare(&original, &other).unwrap().changed_objectives, [100]);
}

#[test]
fn hidden_missed_ignored_and_late_evidence_cannot_substitute_for_a_check() {
    for case in 0..6 {
        let mut d = exercise();
        let mut input = destination(2);
        match case {
            0 => d.looks[0].radius_cm = 10,
            1 => input.changes.push(Change { signal: 20, adjustment: Adjustment::Miss }),
            2 => input.changes.push(Change { signal: 20, adjustment: Adjustment::Ignore }),
            3 => input.changes.push(Change { signal: 20, adjustment: Adjustment::Delay { extra: 12 } }),
            4 => d.signals[0].check = None,
            _ => input = Frame::default(),
        }
        let r = play(&d, input);
        no_claim(&r);
        let checks = &r.commits().nth(13).unwrap().receipt.assessments;
        assert!(checks.iter().all(|row| row.report == 30 && !row.matched));
        if case == 0 || case == 5 {
            assert!(checks.is_empty())
        }
        assert!(r.commits().all(|c| c.receipt.attempts.iter().all(|a| a.order.actor != 10)));
        assert!(explain(&r, Cause::Assessment(20)).is_none());
    }
}

#[test]
fn comparison_scores_the_listeners_interpretation_even_when_the_original_was_right() {
    let mut d = exercise();
    d.signals[0].language = Some(7);
    d.vocabulary = serde_json::from_str(
        r#"[
      {"actor":20,"language":7,"topic":40,"value":2,"form":700,"speak":true,"understand":false,"evidence":[10]},
      {"actor":10,"language":7,"topic":40,"value":3,"form":700,"speak":false,"understand":true,"evidence":[10]}]"#,
    )
    .unwrap();
    let r = play(&d, destination(2));
    no_claim(&r);
    let assessment = r.commits().nth(13).unwrap().receipt.assessments[0];
    assert!(!assessment.matched);
    assert_eq!(r.state().belief(20, 40), Some(Belief::Known(2)));
    assert!(r.commits().all(|c| c.receipt.attempts.iter().all(|a| a.order.actor != 10)));
    d.vocabulary.pop();
    let r = play(&d, destination(2));
    assert!(explain(&r, Cause::Sound(20)).is_some());
    assert!(explain(&r, Cause::Assessment(20)).is_none());
}

#[test]
fn a_personal_check_is_never_an_extra_independent_origin() {
    let mut d = exercise();
    let m = &mut d.cast[0];
    m.requirements.push(minds::Requirement { goal: 7, minimum: 2 });
    for id in [20, 21, 31, 41] {
        m.attributions.push(minds::Attribution { observation: id, stated_origin: id });
    }
    let r = play(&d, destination(2));
    let at = &r.commits().nth(13).unwrap().receipt;
    assert_eq!(at.assessments.len(), 2);
    assert!(at.attempts.is_empty());
    assert_eq!(at.waiting, [(10, 7, WaitReason::Uncorroborated { known: 1, required: 2 })]);
    no_claim(&r);
}

#[test]
fn the_earlier_comparison_survives_compaction_rebuild_and_restart() {
    let mut d = exercise();
    d.cast[0].goals[0].opens = 25;
    let mut later = d.looks[0].clone();
    later.id = 43;
    later.revision = 2;
    later.tick = 18;
    d.looks.push(later);
    let reference = play(&d, destination(2));
    let (c, r) = d.clone().into_library("reports", ProductKeys::named("school", 1)).unwrap();
    let bytes = serde_json::to_vec(&c).unwrap();
    let l = Library::new(serde_json::from_slice(&bytes).unwrap()).unwrap();
    let mut run = Run::new(1, l.compile(&r).unwrap());
    run.advance(destination(2)).unwrap();
    for cut in [1, 2, 13, 14, 19, 25, 26, 38, 130] {
        simulate_until(&mut run, cut).unwrap();
        let bytes = save(&run).unwrap();
        let reader = load(run.model().clone(), &bytes, Limits { bytes: bytes.len(), ticks: 130 }).unwrap();
        let mut replay = reader.fork_writer(3, "Continue at this cut").unwrap();
        simulate_until(&mut replay, 130).unwrap();
        assert_eq!(first_difference(reference.commits(), replay.commits()), None);
        assert_eq!(intent(&replay, 25).target, 3);
        assert_eq!(intent(&replay, 25).reason, minds::Reason::Memory);
        let reason = explain(&replay, Cause::Objective(100)).unwrap();
        assert!(reason.steps.contains_key(&Cause::Observation(41)));
        assert!(!reason.steps.contains_key(&Cause::Observation(43)));
    }
}

#[test]
fn the_author_cannot_grade_a_report_on_another_persons_behalf_or_repeat_an_episode() {
    for case in 0..7 {
        let mut d = exercise();
        match case {
            0 => d.looks[0].actor = 20,
            1 => d.looks[0].topic = 50,
            2 => d.looks[0].tick = 1,
            3 => d.signals[0].check.as_mut().unwrap().goal = 90,
            4 => d.signals[0].check.as_mut().unwrap().sights = vec![90],
            5 => d.signals[0].check.as_mut().unwrap().evidence = vec![],
            _ => {
                let mut repeat = d.signals[0].clone();
                repeat.id = 61;
                d.signals.push(repeat);
            }
        }
        assert!(matches!(compile(&d),Err(BuildError::Invalid{path,..}) if path.ends_with(".check")), "case {case}");
    }
}

#[test]
fn evaluation_order_does_not_decide_what_a_person_saw() {
    let reference = play(&exercise(), destination(2));
    let mut d = exercise();
    d.signals.reverse();
    d.looks.reverse();
    for check in d.signals.iter_mut().filter_map(|s| s.check.as_mut()) {
        check.sights.reverse();
    }
    let reordered = play(&d, destination(2));
    assert_eq!(first_difference(reference.commits(), reordered.commits()), None);
    for case in 0..7 {
        let mut d = exercise();
        let rows = &mut d.signals[0].check.as_mut().unwrap().sights;
        match case {
            0 => rows.clear(),
            1 => rows.push(41),
            2 => {
                rows.pop();
            }
            3 => d.looks[1].subject = None,
            4 => d.looks[1].revision += 1,
            5 => d.looks[1].target = 2,
            _ => d.looks[1].tick += 1,
        }
        assert!(matches!(compile(&d),Err(BuildError::Invalid{path,..}) if path.ends_with(".check")), "case {case}");
    }
}

#[test]
fn a_witness_found_in_the_declared_choices_replays_without_telling_the_courier_the_answer() {
    use osage_scenario::run::feasibility::Verdict;
    let d = exercise();
    let p = compile(&d).unwrap();
    let mut trial = Trial {
        objectives: vec![100],
        attempts: 500,
        choices: vec![Alternatives { tick: 0, frames: vec![Frame::default(), destination(3)] }],
    };
    assert_eq!(p.assess(&trial).unwrap().verdict, Verdict::Contradiction);
    trial.choices[0].frames.push(destination(2));
    let Verdict::Witness(inputs) = p.assess(&trial).unwrap().verdict else { panic!("missing witness") };
    assert_eq!(inputs.len(), 26);
    assert_eq!(inputs[0], destination(2));
    assert!(inputs.iter().skip(1).all(|f| f == &Frame::default()));
    let mut r = Run::new(1, p);
    for f in inputs {
        r.advance(f).unwrap();
    }
    no_claim(&r);
    assert!(matches!(diagnose(&r, 100).unwrap().outcome.status, Status::Met { tick: 25, .. }));
}

#[test]
fn the_roles_briefing_can_be_rebuilt_without_the_authors_log_or_a_future_sighting() {
    use minds::{Briefing, Claim, Tally};
    let d = exercise();
    let mut other = d.clone();
    other.objectives[0].place = Some(2);
    other.history.assertions[1].value = "A different private explanation".into();
    other.signals.reverse();
    other.looks.reverse();
    for look in &mut other.looks {
        look.radius_cm = 10;
    }
    let mut visible = Run::new(1, compile(&d).unwrap());
    let saved = visible.checkpoint();
    visible.advance(destination(2)).unwrap();
    simulate_until(&mut visible, d.duration).unwrap();
    let unseen = play(&other, destination(2));
    let stationary = play(&d, Frame::default());
    let mut x = Run::new(2, visible.model().clone());
    let mut y = Run::new(3, unseen.model().clone());
    let mut z = Run::new(4, stationary.model().clone());
    for cut in 0..=visible.cut() {
        let replay = visible.restore(&saved, cut).unwrap();
        let courier = role_briefing(&replay, 10).unwrap();
        assert_eq!(role_briefing(&x, 10).unwrap(), courier);
        assert_eq!(role_briefing(&replay, 40).unwrap(), Briefing::default());
        assert_eq!(role_briefing(&replay, 404), None);
        assert_eq!(role_briefing(&y, 10), role_briefing(&z, 10));
        if cut <= 13 {
            assert_eq!(Some(&courier), role_briefing(&y, 10).as_ref());
        }
        match cut {
            0 | 1 => assert_eq!(courier, Briefing::default()),
            2..=13 => {
                assert_eq!(courier.claims.len(), 4);
                assert!(courier.goals[0].tallies.is_empty());
                assert_eq!(courier.goals[0].response, Err(WaitReason::Conflict));
            }
            14..=25 => {
                assert_eq!(
                    courier.claims,
                    [
                        Claim { topic: 40, source: 10, value: 2, cited_origin: None },
                        Claim { topic: 40, source: 20, value: 2, cited_origin: None },
                        Claim { topic: 40, source: 30, value: 3, cited_origin: None },
                        Claim { topic: 50, source: 20, value: 3, cited_origin: None },
                        Claim { topic: 50, source: 30, value: 2, cited_origin: None },
                    ]
                );
                assert_eq!(
                    courier.goals[0].tallies,
                    [Tally { source: 20, matches: 1, trials: 1 }, Tally { source: 30, matches: 0, trials: 1 }]
                );
                assert_eq!(courier.goals[0].response, Ok(3));
                assert_eq!(x.state().belief(10, 50), Some(Belief::Conflict));
            }
            _ => assert!(courier.goals.is_empty()),
        }
        if cut < visible.cut() {
            let frame = if cut == 0 { destination(2) } else { Frame::default() };
            x.advance(frame.clone()).unwrap();
            y.advance(frame).unwrap();
            z.advance(Frame::default()).unwrap();
        }
    }
    assert_eq!(first_difference(x.commits(), visible.commits()), None);
    assert_eq!(first_difference(y.commits(), unseen.commits()), None);
    assert_eq!(first_difference(z.commits(), stationary.commits()), None);
}
