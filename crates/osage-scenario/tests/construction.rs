// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

use osage_scenario::{
    Backstory, Cause, Draft, Frame, Trial, compile, explain, heard_by,
    minds::{Belief, prelude::Outcome},
    mission::Status,
    run::{Run, RunError, feasibility::Verdict, first_difference},
    simulate_until,
    spatial::scope::{Dependencies, Incoming},
};

fn score() -> Draft {
    Draft::from_json(include_str!("data/score.json")).unwrap()
}

fn prior() -> Backstory {
    // At -8 the attendant knows A. At -6 they tell the copyist,
    // who hears at -5. At -2 the attendant learns of B privately.
    serde_json::from_str(r#"{
        "prelude": {
            "start": 10,
            "observations": [
                {"id": 2, "recipient": 20, "source": 20, "topic": 50, "value": 3, "revision": 2, "observed": 8, "delivered": 8},
                {"id": 4, "recipient": 20, "source": 20, "topic": 50, "value": 2, "revision": 1, "observed": 2, "delivered": 2}
            ],
            "encounters": [
                {"id": 1, "speaker": 20, "observer": 10, "topic": 50, "revision": 1, "dispatch": 4, "delivered": 5, "admitted": true}
            ]
        },
        "basis": [
            {"event": 4, "evidence": [10]},
            {"event": 1, "evidence": [10]},
            {"event": 2, "evidence": [10, 12]}
        ]
    }"#).unwrap()
}

fn generated() -> Draft {
    let mut d = score();
    d.memories.clear();
    d.backstory = Some(prior());
    d
}

#[test]
fn the_earlier_conversation_only_carries_what_the_speaker_knew_then() {
    let mut run = Run::new(1, compile(&generated()).unwrap());
    assert_eq!(run.state().belief(10, 50), Some(Belief::Known(2)));
    assert_eq!(run.state().belief(20, 50), Some(Belief::Known(3)));
    assert_eq!(run.state().belief(30, 50), Some(Belief::Unknown));
    let proof = explain(&run, Cause::Observation(1)).unwrap();
    assert_eq!(proof.steps[&Cause::Observation(1)].parents, [Cause::Observation(4)]);
    assert_eq!(proof.steps[&Cause::Observation(1)].tick, -5);
    assert_eq!(proof.steps[&Cause::Observation(4)].tick, -8);
    assert!(!proof.steps.contains_key(&Cause::Observation(2)));
    assert_eq!(heard_by(&run, 10).count(), 0);
    let mut direct = Run::new(2, compile(&score()).unwrap());
    let saved = run.checkpoint();
    simulate_until(&mut direct, 130).unwrap();
    simulate_until(&mut run, 130).unwrap();
    assert_eq!(first_difference(direct.commits(), run.commits()), None);
    assert_eq!(run.state().belief(10, 50), Some(Belief::Known(3)));
    let proof = explain(&run, Cause::Objective(102)).unwrap();
    assert_eq!(proof.steps[&Cause::Observation(2)].tick, -2);
    assert!(!proof.steps.contains_key(&Cause::Observation(4)));
    assert!(matches!(direct.restore(&saved, 130), Err(RunError::WrongModel)));
    assert_eq!(run.restore(&saved, 130).unwrap().state(), run.state());
}

#[test]
fn historical_admission_is_required_and_an_unknown_source_cannot_predict_the_future() {
    for (admitted, dispatch, expected) in [(false, 4, Outcome::NoContact), (true, 1, Outcome::Unknown)] {
        let mut d = generated();
        let event = &mut d.backstory.as_mut().unwrap().prelude.encounters[0];
        event.admitted = admitted;
        event.dispatch = dispatch;
        let run = Run::new(1, compile(&d).unwrap());
        assert_eq!(run.state().belief(10, 50), Some(Belief::Unknown));
        assert!(run.model().prior_outcomes().any(|(&id, &outcome)| id == 1 && outcome == expected));
        assert!(explain(&run, Cause::Observation(1)).is_none());
    }
}

#[test]
fn verify_all_prior_ids_sources_and_unchanged_build_identity() {
    let mut d = score();
    d.backstory = Some(prior());
    assert!(compile(&d).is_err());
    let mut d = generated();
    d.backstory.as_mut().unwrap().basis[0].evidence = vec![11];
    assert!(compile(&d).is_err());
    let mut d = generated();
    d.backstory.as_mut().unwrap().basis.pop();
    assert!(compile(&d).is_err());
    let mut d = generated();
    d.signals[0].id = 4;
    assert!(compile(&d).is_err());
    let first = compile(&generated()).unwrap();
    let mut d = generated();
    d.backstory.as_mut().unwrap().prelude.encounters[0].dispatch = 3;
    assert_ne!(compile(&d).unwrap(), first);
}

#[test]
fn the_coast_is_needed_without_granting_a_route_or_a_sighting() {
    let d = Draft::from_json(include_str!("data/sighting.json")).unwrap();
    let model = compile(&d).unwrap();
    let scope = model.scope(Dependencies::default()).unwrap();
    assert_eq!(scope.visible, [3].into());
    assert_eq!(scope.pinned, [1, 2].into());
    assert_eq!(scope.anchors(), [1, 2, 3].into());
    assert!(scope.reachable.is_empty() && scope.links.is_empty());
    let run = Run::new(1, model);
    assert_eq!(run.state().belief(10, 50), Some(Belief::Unknown));
    let model = compile(&score()).unwrap();
    let extra = Dependencies { incoming: vec![Incoming { id: 1, at: 1, tick: 40 }], ..Default::default() };
    let scope = model.scope(extra).unwrap();
    assert_eq!(scope.arrivals[&10][&3], 70);
    assert_eq!(scope.incoming[&1].tick, 40);
    assert!(scope.pinned.contains(&3));
    assert!(!scope.anchors().contains(&4));
}

fn alternatives() -> Trial {
    serde_json::from_str(
        r#"{
        "objectives": [100, 102], "attempts": 500,
        "choices": [{"tick": 39, "frames": [
            {"changes": [{"signal": 3, "adjustment": {"kind": "delay", "extra": 10}}]},
            {}
        ]}]
    }"#,
    )
    .unwrap()
}

#[test]
fn a_concrete_trial_produces_a_witness_replayable_by_the_actual_authority() {
    let model = compile(&generated()).unwrap();
    let mut trial = alternatives();
    let report = model.assess(&trial).unwrap();
    assert_eq!(report.attempts, 130 + 111 - 39);
    let Verdict::Witness(inputs) = report.verdict else { panic!("no witness") };
    assert_eq!(inputs.len(), 111);
    assert_eq!(inputs[39], Frame::default());
    let mut run = Run::new(1, model);
    for input in inputs {
        run.advance(input).unwrap();
    }
    let final_receipt = &run.commits().next_back().unwrap().receipt;
    assert_eq!(final_receipt.outcomes[2].status, Status::Met { event: 3, tick: 110 });
    trial.attempts = report.attempts - 1;
    assert_eq!(run.model().assess(&trial).unwrap().verdict, Verdict::Unknown);
    // Restricting the menu to the late option changes the question.
    trial.choices[0].frames.pop();
    assert_eq!(run.model().assess(&trial).unwrap().verdict, Verdict::Contradiction);
}

#[test]
fn a_bad_menu_never_proves_a_mission_impossible() {
    let model = compile(&score()).unwrap();
    let mut trial = alternatives();
    trial.choices[0].tick = 50;
    trial.choices[0].frames.pop();
    let report = model.assess(&trial).unwrap();
    assert_eq!(report.verdict, Verdict::Unknown);
    assert_eq!(report.rejected, 1);
    trial.choices.push(trial.choices[0].clone());
    assert!(model.assess(&trial).is_err());
    for objectives in [vec![], vec![100, 100], vec![103]] {
        assert!(model.assess(&Trial { objectives, ..alternatives() }).is_err());
    }
}
