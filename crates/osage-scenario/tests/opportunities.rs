// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

//! One opportunity to tell somebody when the speaker is ready.

use osage_scenario::{
    archive::{Limits, load, save},
    library::{Catalogue, Library, Recipe},
    minds::Belief,
    mission::Status,
    run::{Run, first_difference},
    *,
};

fn library_data() -> Catalogue {
    serde_json::from_str(include_str!("data/library.json")).unwrap()
}

fn package(c: Catalogue) -> Result<Package, BuildError> {
    let r: Recipe = serde_json::from_str(include_str!("data/recipe.json")).unwrap();
    Library::new(c)?.compile(&r)
}

fn relay(understood_at: u64, listener_enters: u64, before: Option<u64>) -> Catalogue {
    let mut c = library_data();
    c.populations[0].data.people[2].enters = listener_enters;
    let signals = &mut c.missions[0].data.signals;
    signals[0].delay = understood_at - 2;
    signals[1].before = before;
    signals[1].permitted = vec![Operation::Miss, Operation::Ignore, Operation::Delay];
    c
}

fn play(c: Catalogue) -> Run<Package> {
    let mut r = Run::new(1, package(c).unwrap());
    simulate_until(&mut r, 24).unwrap();
    r
}

fn sent(r: &Run<Package>) -> Vec<u64> {
    r.commits()
        .filter_map(|row| row.receipt.dispatches.contains(&Dispatch::Sent(3)).then_some(row.stamp.tick))
        .collect()
}

fn intervene(adjustment: Adjustment) -> Frame {
    Frame { changes: vec![Change { signal: 3, adjustment }], ..Default::default() }
}

#[test]
fn wait_for_a_late_translation_without_moving_the_deadline() {
    let c = relay(3, 0, Some(6));
    let r = play(c);
    assert_eq!(sent(&r), [3]);
    assert_eq!(diagnose(&r, 5).unwrap().outcome.status, Status::Met { tick: 8, event: 1 });
    let delayed = branch_at(
        &r,
        2,
        2,
        "The observer speaks later",
        Frame { changes: vec![Change { signal: 2, adjustment: Adjustment::Delay { extra: 1 } }], ..Default::default() },
        Continuation::Autonomous,
    )
    .unwrap();
    assert_eq!(sent(&delayed), [4]);
    assert_eq!(delayed.commits().nth(3).unwrap().receipt.dispatches, [Dispatch::UnknownOrDisputed(3)]);
    let heard = heard_by(&delayed, 30).next().unwrap();
    assert_eq!((heard.report.observed, heard.report.delivered), (4, 5));
    let proof = explain(&delayed, Cause::Observation(3)).unwrap();
    assert_eq!(proof.steps[&Cause::Dispatch(3)].tick, 4);
    assert_eq!(proof.steps[&Cause::Dispatch(3)].parents, [Cause::Observation(2)]);
    let report = diagnose(&delayed, 5).unwrap();
    assert_eq!(report.outcome.status, Status::Expired);
    assert_eq!(report.candidates[0].tick, 9);
    assert_eq!(compare(&r, &delayed).unwrap().shared_commits, 2);
    assert!(sent(&play(relay(4, 0, None))).is_empty());
}

#[test]
fn every_window_matches_the_first_successful_independent_one_shot() {
    let (mut checks, mut attempts_seen, mut sends) = (0, 0, 0);
    for known in 3..=7 {
        for present in 3..=7 {
            let references: Vec<_> = (3..8)
                .map(|trial| {
                    let mut c = relay(known, present, None);
                    c.missions[0].data.signals[1].dispatch = trial;
                    play(c)
                })
                .collect();
            for before in 4..=8 {
                let r = play(relay(known, present, Some(before)));
                let expected = references.iter().take((before - 3) as usize).find(|single| !sent(single).is_empty());
                assert_eq!(sent(&r), expected.map(sent).unwrap_or_default());
                let attempts = r.commits().skip(3).map(|c| c.receipt.dispatches.len()).sum::<usize>();
                assert_eq!(attempts as u64, (known.max(present) + 1).min(before) - 3);
                let reference = expected.unwrap_or(&references[0]);
                assert!(heard_by(&r, 30).eq(heard_by(reference, 30)));
                assert!(sounds_for(&r, 30).eq(sounds_for(reference, 30)));
                assert!(
                    r.commits().flat_map(|c| &c.receipt.events).eq(reference.commits().flat_map(|c| &c.receipt.events))
                );
                assert_eq!(diagnose(&r, 5).unwrap(), diagnose(reference, 5).unwrap());
                checks += 1;
                attempts_seen += attempts;
                sends += sent(&r).len();
            }
        }
    }
    assert_eq!((checks, attempts_seen, sends), (125, 325, 55));
}

#[test]
fn an_intervention_belongs_to_the_opening_even_when_delivery_is_deferred() {
    for adjustment in [Adjustment::Miss, Adjustment::Ignore, Adjustment::Delay { extra: 2 }] {
        let c = relay(5, 6, Some(9));
        let mut r = Run::new(1, package(c).unwrap());
        simulate_until(&mut r, 3).unwrap();
        r.advance(intervene(adjustment)).unwrap();
        let checkpoint = r.checkpoint();
        let state = r.state().clone();
        assert!(r.advance(intervene(Adjustment::Miss)).is_err());
        assert_eq!(*r.state(), state);
        assert!(heard_by(&r, 30).next().is_none());
        for cut in 4..=10 {
            simulate_until(&mut r, cut).unwrap();
            let bytes = save(&r).unwrap();
            let restored = load(r.model().clone(), &bytes, Limits { bytes: bytes.len(), ticks: 24 }).unwrap();
            assert_eq!(restored.state(), r.state());
            assert_eq!(first_difference(r.commits(), restored.commits()), None);
            assert_eq!(r.restore(&checkpoint, r.cut()).unwrap().state(), r.state());
        }
        simulate_until(&mut r, 24).unwrap();
        assert_eq!(sent(&r), [6]);
        let reports: Vec<_> = heard_by(&r, 30).collect();
        match adjustment {
            Adjustment::Miss => {
                assert!(reports.is_empty() && sounds_for(&r, 30).next().is_none());
                assert_eq!(r.commits().nth(7).unwrap().receipt.missed, [3]);
            }
            Adjustment::Ignore => {
                assert_eq!(reports.len(), 1);
                assert_eq!(reports[0].reception, Reception::Ignored);
                assert_eq!(r.state().belief(30, 50), Some(Belief::Unknown));
            }
            Adjustment::Delay { .. } => {
                assert_eq!(reports.len(), 1);
                assert_eq!((reports[0].report.observed, reports[0].report.delivered), (6, 9));
                assert_eq!(r.state().belief(30, 50), Some(Belief::Known(2)));
            }
        }
    }
}

#[test]
fn validation_reserves_room_for_the_last_possible_delivery_without_expanding_the_window() {
    for before in [0, 2, 3, 24, u64::MAX] {
        assert!(matches!(package(relay(5,6,Some(before))),Err(BuildError::Invalid{path,..}) if path=="signals[3]"));
    }
    let mut c = relay(5, 6, Some(7));
    c.missions[0].data.signals[1].delay = u64::MAX;
    assert!(package(c).is_err());
    let mut r = Run::new(1, package(relay(5, 6, Some(7))).unwrap());
    simulate_until(&mut r, 3).unwrap();
    for extra in [0, 17, u64::MAX] {
        assert!(r.advance(intervene(Adjustment::Delay { extra })).is_err());
    }
    r.advance(intervene(Adjustment::Delay { extra: 16 })).unwrap();
    simulate_until(&mut r, 24).unwrap();
    assert_eq!(heard_by(&r, 30).next().unwrap().report.delivered, 23);
}

#[test]
fn the_speaker_uses_the_current_private_claim_and_never_asks_an_uninformed_listener() {
    let mut c = relay(3, 6, Some(8));
    let population = &mut c.populations[0].data;
    // A replacement sighting by the observer before contact corrects the earlier claim.
    population.vocabulary.push(serde_json::from_str(r#"{"actor":10,"language":1,"topic":50,"value":1,"form":101,"speak":true,"understand":false,"evidence":[10]}"#).unwrap());
    population.vocabulary.push(serde_json::from_str(r#"{"actor":20,"language":1,"topic":50,"value":1,"form":101,"speak":false,"understand":true,"evidence":[10]}"#).unwrap());
    let m = &mut c.missions[0].data;
    let mut look = m.looks[0].clone();
    look.tick = 4;
    look.revision = 2;
    look.id = 4;
    look.target = 1;
    m.looks.push(look);
    let mut correction = m.signals[0].clone();
    correction.id = 5;
    correction.dispatch = 4;
    correction.revision = 2;
    m.signals.push(correction);
    let r = play(c.clone());
    assert_eq!(sent(&r), [6]);
    assert_eq!(heard_by(&r, 30).next().unwrap().report.value, 1);
    let proof = explain(&r, Cause::Dispatch(3)).unwrap();
    assert_eq!(proof.steps[&Cause::Dispatch(3)].parents, [Cause::Observation(5)]);
    assert!(!proof.steps.contains_key(&Cause::Observation(2)));
    c.populations[0].data.vocabulary.retain(|term| !(term.actor == 20 && term.language == 2 && term.value == 1));
    let silent = play(c);
    assert!(sent(&silent).is_empty());
    assert_eq!(silent.commits().nth(7).unwrap().receipt.dispatches, [Dispatch::Inexpressible(3)]);
    assert!(silent.commits().nth(8).unwrap().receipt.dispatches.is_empty());
    assert!(sounds_for(&silent, 30).next().is_none());
    assert!(explain(&silent, Cause::Dispatch(3)).is_none());
}

#[test]
fn the_window_does_not_authorize_reopening_a_completed_or_missed_contact() {
    // At tick 5 the listener is still there. At delivery they have left.
    let mut c = relay(5, 0, Some(12));
    c.populations[0].data.people[2].leaves = 6;
    let r = play(c);
    assert_eq!(sent(&r), [5]);
    assert_eq!(r.commits().nth(6).unwrap().receipt.missed, [3]);
    assert_eq!(heard_by(&r, 30).count(), 0);
    assert!(r.commits().skip(6).all(|c| c.receipt.dispatches.is_empty()));
}

#[test]
fn large_windows_have_one_compiled_slot_and_close_arithmetically() {
    let mut c = relay(3, 0, Some(u64::MAX - 1));
    for e in &mut c.settings {
        e.contract.duration = u64::MAX;
    }
    for e in &mut c.populations {
        e.contract.duration = u64::MAX;
    }
    for e in &mut c.missions {
        e.contract.duration = u64::MAX;
    }
    let l = Library::new(c).unwrap();
    let recipe: Recipe = serde_json::from_str(include_str!("data/recipe.json")).unwrap();
    assert_eq!(l.review(&recipe, 2).unwrap().signals.len(), 2);
    let mut r = Run::new(1, l.compile(&recipe).unwrap());
    simulate_until(&mut r, 3).unwrap();
    assert!(r.advance(intervene(Adjustment::Delay { extra: 1 })).is_err());
    simulate_until(&mut r, 10).unwrap();
    assert_eq!(sent(&r), [3]);
}
