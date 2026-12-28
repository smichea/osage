// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

//! Regressions at boundaries between the planner, private minds and authority.

use osage_scenario::{
    archive::{Limits, load, save},
    library::{Catalogue, Library, Recipe},
    planning::Request,
    run::{Model, Run},
    *,
};

fn draft() -> Draft {
    Draft::from_json(include_str!("data/score.json")).unwrap()
}
fn catalogue() -> Catalogue {
    serde_json::from_str(include_str!("data/library.json")).unwrap()
}

fn approved() -> Recipe {
    let request: Request = serde_json::from_str(include_str!("data/request.json")).unwrap();
    let plan = Library::new(catalogue()).unwrap().plan(&request).unwrap();
    let chosen = plan.choose(3, "Inspect the road").unwrap();
    serde_json::from_slice(&serde_json::to_vec(&chosen).unwrap()).unwrap()
}

#[test]
fn the_approved_date_cannot_change_calendars() {
    let r = approved();
    let mut c = catalogue();
    c.settings[1].data.history.calendar = history::Calendar::Julian;
    let l = Library::new(c).unwrap();
    assert!(l.compile(&r).is_err());
    assert!(l.review(&r, 3).is_err());
    assert!(l.resolve_history(&r, 3).is_err());
}

#[test]
fn a_new_product_under_a_reused_name_requires_fresh_review() {
    let r = approved();
    for variant in 0..5 {
        let mut c = catalogue();
        let mut r = r.clone();
        match variant {
            0 => c.settings[1].data.links[0].ticks += 1,
            1 => c.populations[0].data.cast[2].policy.trusted.clear(),
            2 => c.missions[0].data.objectives[0].end = 8,
            3 => r.brief.readings[2].when = r.brief.readings[1].when,
            _ => r.brief.intent.push_str(" Alternative."),
        }
        let l = Library::new(c).unwrap();
        assert!(l.compile(&r).is_err(), "reused input {variant}");
        assert!(l.preview(&r, 3).is_err());
        assert!(l.link(&r, &[Producer { actor: 30, verb: 7, recipient: None, object: None }]).is_err());
    }
    let mut c = catalogue();
    c.settings.reverse();
    c.missions.reverse();
    c.settings[1].data.frame.push_str(" Unrelated edit.");
    let model = Library::new(c).unwrap().compile(&r).unwrap();
    assert_eq!(model, Library::new(catalogue()).unwrap().compile(&r).unwrap());
}

#[test]
fn invalid_assignment_is_atomic_outside_the_run_wrapper() {
    let model = compile(&draft()).unwrap();
    let mut state = model.start();
    let before = state.clone();
    let control = Control { actor: 10, manual: true };
    let invalid = Frame { control: vec![control, control], ..Default::default() };
    assert!(model.apply(&mut state, &invalid).is_err());
    assert_eq!(state.manual_roles().count(), 0);
    assert_eq!(state, before);
}

#[test]
fn failed_order_cannot_consume_the_only_pending_message() {
    let model = compile(&draft()).unwrap();
    let mut state = model.start();
    for _ in 0..40 {
        model.apply(&mut state, &Frame::default()).unwrap();
    }
    let mut clean = state.clone();
    let order = Frame { orders: vec![Order::travel(10, 3)], ..Default::default() };
    let editing = Frame { changes: vec![Change { signal: 99, adjustment: Adjustment::Miss }], ..Default::default() };
    for frame in [order, editing] {
        assert!(model.apply(&mut state, &frame).is_err());
        assert!(state == clean, "a refused frame changed the state");
    }
    let result = model.apply(&mut state, &Frame::default()).unwrap();
    assert_eq!(result, model.apply(&mut clean, &Frame::default()).unwrap());
    assert_eq!(result.1.heard[0].report.id, 3);
    assert_eq!(state, clean);
}

#[test]
fn a_person_cannot_revive_an_expiring_belief_by_sending_it_to_themselves() {
    let mut d = draft();
    d.signals[0].recipient = d.signals[0].source;
    d.signals[0].revision = 3;
    d.memories[1].observation.expires = Some(40);
    assert!(matches!(compile(&d),Err(BuildError::Invalid{path,..}) if path=="signals[3]"));
}

#[test]
fn missed_mission_expires_on_the_same_boundary_in_the_journal_and_author_view() {
    let model = compile(&draft()).unwrap();
    let mut run = Run::new(1, model.clone());
    simulate_until(&mut run, 39).unwrap();
    run.advance(Frame { changes: vec![Change { signal: 3, adjustment: Adjustment::Miss }], ..Default::default() })
        .unwrap();
    for n in [129, 130] {
        simulate_until(&mut run, n).unwrap();
        let tape = save(&run).unwrap();
        let restored = load(model.clone(), &tape, Limits { bytes: tape.len(), ticks: 130 }).unwrap();
        for r in [&run, &restored] {
            for o in &r.commits().next_back().unwrap().receipt.outcomes {
                assert_eq!(diagnose(r, o.objective).unwrap().outcome, *o, "cut {n}");
            }
        }
    }
}

#[test]
fn a_supported_drawing_with_an_invented_dependency_is_still_synthetic() {
    use history::{
        lineage::Record,
        place::{Error, Kind},
    };
    let mut d = Draft::from_json(include_str!("data/messenger.json")).unwrap();
    let mut claim = d.history.assertions[1].clone();
    claim.id = 4;
    claim.subject = 500;
    claim.property = "coordinate".into();
    claim.value = "Reference to the invented diagram".into();
    d.history.assertions.push(claim);
    d.lineage.push(Record { assertion: 4, origin: None, requires: vec![3], corroborated: false });
    let point = &mut d.sites[1].points[0];
    point.kind = Kind::Surveyed;
    point.evidence = vec![4];
    assert!(matches!(d.review(2), Err(BuildError::Place(Error::UnsupportedKind { point: 1, kind: Kind::Surveyed }))));
    d.sites[1].points[0].kind = Kind::Synthetic;
    let r = d.review(2).unwrap();
    assert_eq!(r.map.lineage.weakest_status(4), Some(history::Status::Invented));
    assert_eq!(r.map.space.anchors()[&1].evidence, [2, 4]);
}

#[test]
fn presentation_order_is_a_change_even_if_every_rule_is_the_same() {
    let mut d = draft();
    let id = d.brief.choice.as_ref().unwrap().selected;
    let review = d.review(id).unwrap();
    d.objectives.reverse();
    let edits = review.changes_to(&d.review(id).unwrap()).unwrap();
    assert!(edits.objective_order && edits.objectives.is_empty());
}

#[test]
fn disclosures_follow_the_admitted_observation_and_its_lifetime() {
    let mut d = draft();
    d.cast[0].attributions = vec![
        minds::Attribution { observation: 1, stated_origin: 5 },
        minds::Attribution { observation: 3, stated_origin: 6 },
    ];
    d.memories[0].observation.expires = Some(20);
    let mut r = Run::new(1, compile(&d).unwrap());
    assert_eq!(stated_origins(&r, 10, 50), Some(1));
    simulate_until(&mut r, 21).unwrap();
    assert_eq!(stated_origins(&r, 10, 50), Some(0));
    simulate_until(&mut r, 39).unwrap();
    let mut ignored = r
        .fork(
            2,
            "Ignore update",
            Frame { changes: vec![Change { signal: 3, adjustment: Adjustment::Ignore }], ..Default::default() },
        )
        .unwrap();
    for run in [&mut r, &mut ignored] {
        simulate_until(run, 41).unwrap();
    }
    assert_eq!(stated_origins(&r, 10, 50), Some(1));
    assert_eq!(stated_origins(&ignored, 10, 50), Some(0));
    assert_eq!(stated_origins(&r, 999, 50), None);
}
