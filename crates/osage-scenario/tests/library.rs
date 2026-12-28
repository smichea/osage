// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

use osage_scenario::{
    BuildError, Cause, Dispatch, Draft, Package, Reception, Refusal, compile, explain, heard_by,
    history::lineage::Record,
    library::{Catalogue, Library, Recipe},
    minds::Belief,
    mission::Status,
    run::{Run, RunError, first_difference},
    simulate_until, sounds_for,
    spatial::sight::Visibility,
};

const CATALOGUE: &str = include_str!("data/library.json");
const RECIPE: &str = include_str!("data/recipe.json");

fn catalogue() -> Catalogue {
    serde_json::from_str(CATALOGUE).unwrap()
}

fn recipe() -> Recipe {
    serde_json::from_str(RECIPE).unwrap()
}

fn play(model: Package) -> Run<Package> {
    let end = model.duration();
    let mut run = Run::new(1, model);
    simulate_until(&mut run, end).unwrap();
    run
}

fn run(catalogue: Catalogue, id: u64) -> Run<Package> {
    let mut r = recipe();
    r.brief.choice.as_mut().unwrap().selected = id;
    play(Library::new(catalogue).unwrap().compile(&r).unwrap())
}

// Explicit expansion is a separate oracle. The flat draft does not know
// about catalogue references and omits the private revision pins.
fn direct() -> Draft {
    let c: serde_json::Value = serde_json::from_str(CATALOGUE).unwrap();
    let r: serde_json::Value = serde_json::from_str(RECIPE).unwrap();
    let s = &c["settings"][0]["data"];
    let p = &c["populations"][0]["data"];
    let m = &c["missions"][0]["data"];
    serde_json::from_value(serde_json::json!({
        "version":1,"revision":r["revision"],"brief":r["brief"],"duration":24,"ticks_per_second":1,
        "history":s["history"], "lineage":s["lineage"], "layout":s["layout"],
        "space":{"frame":s["frame"],"anchors":[],"links":[],"people":p["people"]},
        "cast":p["cast"], "vocabulary":p["vocabulary"], "looks":m["looks"],
        "signals":m["signals"], "objectives":m["objectives"]
    }))
    .unwrap()
}

#[test]
fn the_same_products_can_serve_two_missions_and_a_different_date() {
    let ready = run(catalogue(), 2);
    let explicit = play(compile(&direct()).unwrap());
    assert_eq!(first_difference(ready.commits(), explicit.commits()), None);
    // The full authority state also carries the distinct library binding.
    for id in [10, 20, 30] {
        assert_eq!(ready.state().belief(id, 50), explicit.state().belief(id, 50));
        assert_eq!(osage_scenario::role_view(&ready, id), osage_scenario::role_view(&explicit, id));
    }
    assert_eq!(ready.model().program().sources().unwrap().selection.mission.name, "relay");
    assert_eq!(ready.commits().next_back().unwrap().receipt.outcomes[0].status, Status::Met { event: 1, tick: 8 });
    let watch = run(catalogue(), 3);
    assert_eq!(watch.model().space(), ready.model().space());
    assert_eq!(watch.state().belief(10, 50), Some(Belief::Known(2)));
    assert_eq!(watch.state().belief(20, 50), Some(Belief::Unknown));
    assert!(watch.commits().all(|c| c.receipt.outcomes.is_empty() && c.receipt.events.is_empty()));
    let earlier = run(catalogue(), 1);
    assert_eq!(earlier.model().space().anchors(), ready.model().space().anchors());
    assert!(earlier.model().space().links().is_empty());
    assert_eq!(earlier.commits().nth(1).unwrap().receipt.sights[0].visibility, Visibility::Blocked(2));
    assert_eq!(earlier.state().belief(10, 50), Some(Belief::Unknown));
    assert!(earlier.commits().all(|c| c.receipt.sounds.is_empty() && c.receipt.events.is_empty()));
    assert_eq!(earlier.commits().next_back().unwrap().receipt.outcomes[0].status, Status::Expired);
}

#[test]
fn access_can_be_denied_even_when_everyone_understands_the_report() {
    let mut c = catalogue();
    c.populations[0].data.people[2].passes.clear();
    let result = run(c, 2);
    assert_eq!(result.commits().nth(1).unwrap().receipt.sights[0].visibility, Visibility::Clear);
    assert_eq!(result.state().belief(30, 50), Some(Belief::Known(2)));
    assert_eq!(result.commits().nth(4).unwrap().receipt.attempts[0].result, Err(Refusal::NoPath));
    assert!(result.commits().all(|c| c.receipt.events.is_empty()));
}

#[test]
fn the_listener_cannot_query_the_speakers_intended_meaning() {
    let mut c = catalogue();
    c.populations[0].data.vocabulary.remove(1);
    let unknown = run(c, 2);
    assert_eq!(sounds_for(&unknown, 20).next().unwrap().utterance.form, 100);
    assert_eq!(heard_by(&unknown, 20).count(), 0);
    assert_eq!(unknown.state().belief(20, 50), Some(Belief::Unknown));
    assert_eq!(sounds_for(&unknown, 30).count(), 0);
    assert!(explain(&unknown, Cause::Sound(2)).is_some());
    assert!(explain(&unknown, Cause::Observation(2)).is_none());
    let mut c = catalogue();
    c.populations[0].data.cast[1].policy.trusted.clear();
    let distrust = run(c, 2);
    assert_eq!(heard_by(&distrust, 20).next().unwrap().reception, Reception::Untrusted);
    assert_eq!(distrust.state().belief(20, 50), Some(Belief::Unknown));
    assert_eq!(sounds_for(&distrust, 30).count(), 0);
    let mut c = catalogue();
    c.populations[0].data.vocabulary.remove(0);
    let silent = run(c, 2);
    assert_eq!(silent.commits().nth(2).unwrap().receipt.dispatches, [Dispatch::Inexpressible(2)]);
    assert_eq!(sounds_for(&silent, 20).count(), 0);
}

#[test]
fn a_mistaken_interpretation_can_be_faithfully_relayed() {
    let mut c = catalogue();
    c.populations[0].data.vocabulary[1].value = 1;
    let mistaken = run(c, 2);
    assert_eq!(mistaken.state().belief(10, 50), Some(Belief::Known(2)));
    assert_eq!(mistaken.state().belief(20, 50), Some(Belief::Known(1)));
    assert_eq!(mistaken.state().belief(30, 50), Some(Belief::Known(1)));
    assert_eq!(sounds_for(&mistaken, 30).next().unwrap().utterance.form, 201);
    assert_eq!(heard_by(&mistaken, 30).next().unwrap().report.source, 20);
    assert_eq!(mistaken.commits().nth(4).unwrap().receipt.attempts[0].result, Err(Refusal::AlreadyThere));
    let proof = explain(&mistaken, Cause::Observation(3)).unwrap();
    assert_eq!(proof.steps[&Cause::Observation(3)].parents, [Cause::Sound(3)]);
    assert_eq!(proof.steps[&Cause::Sound(3)].parents, [Cause::Dispatch(3)]);
    assert_eq!(proof.steps[&Cause::Dispatch(3)].parents, [Cause::Observation(2)]);
    assert_eq!(proof.steps[&Cause::Observation(2)].assertions, [10]);
    assert!(proof.steps.contains_key(&Cause::Observation(1)));
}

#[test]
fn an_unselected_product_may_be_missing_and_a_changed_pin_requires_a_new_history() {
    let c = catalogue();
    let mut recipe = recipe();
    let library = Library::new(c.clone()).unwrap();
    let original = library.compile(&recipe).unwrap();
    recipe.brief.choice = None;
    assert!(matches!(library.compile(&recipe), Err(BuildError::Unresolved(_))));
    assert_eq!(library.preview(&recipe, 1).unwrap().space.links().len(), 0);
    assert_eq!(library.preview(&recipe, 2).unwrap().space.links().len(), 2);
    let mut partial = c.clone();
    partial.missions.clear();
    let partial = Library::new(partial).unwrap();
    assert!(partial.resolve_history(&recipe, 2).is_ok());
    assert!(partial.preview(&recipe, 2).is_err());
    let mut c = c;
    c.missions.pop();
    let mut r: Recipe = serde_json::from_str(RECIPE).unwrap();
    let a = Library::new(c.clone()).unwrap().compile(&r).unwrap();
    assert_eq!(a, original);
    c.missions[0].key.revision += 1;
    let b = Library::new(c).unwrap();
    assert!(b.compile(&r).is_err());
    r.selections[1].mission.revision += 1;
    let second = play(b.compile(&r).unwrap());
    let first = play(a);
    assert_eq!(first_difference(first.commits(), second.commits()), None);
    assert!(matches!(second.restore(&first.checkpoint(), second.cut()), Err(RunError::WrongModel)));
}

#[test]
fn no_silent_overrides_or_unit_and_namespace_mismatches() {
    let mut c = catalogue();
    c.missions.push(c.missions[0].clone());
    assert!(Library::new(c).is_err());
    let mut r = recipe();
    r.selections.push(r.selections[1].clone());
    assert!(Library::new(catalogue()).unwrap().compile(&r).is_err());
    let r = recipe();
    for change in 0..6 {
        let mut c = catalogue();
        match change {
            0 => c.populations[0].contract.namespace = "another world".into(),
            1 => c.settings[0].contract.ticks_per_second = 60,
            2 => c.missions[0].contract.duration = 25,
            3 => c.missions[0].data.signals[0].recipient = 777,
            4 => c.populations[0].data.vocabulary[0].evidence = vec![55],
            _ => c.missions[0].data.objectives[0].verb = 999,
        }
        assert!(Library::new(c).unwrap().compile(&r).is_err(), "change {change}");
    }
}

#[test]
fn the_impact_of_a_source_stops_at_the_selected_claims_and_lists_their_direct_users() {
    let current = run(catalogue(), 2);
    let program = current.model().program();
    let affected = program.impact(80);
    assert_eq!(affected.assertions, [1, 12].into());
    assert!(affected.inputs.contains("links[11]"));
    assert!(affected.inputs.contains("barriers[9]"));
    assert!(!affected.inputs.contains("people[30]"));
    assert!(program.lineage().complete(1));
    assert!(!program.lineage().complete(12));
    let earlier = run(catalogue(), 1);
    let affected = earlier.model().program().impact(80);
    assert_eq!(affected.assertions, [1].into());
    assert!(!affected.inputs.contains("links[11]"));
    let mut c = catalogue();
    c.settings[0].data.lineage.push(Record { assertion: 10, origin: None, requires: vec![12], corroborated: false });
    let library = Library::new(c).unwrap();
    assert!(library.resolve_history(&recipe(), 1).is_err());
    assert!(library.resolve_history(&recipe(), 2).is_ok());
}

#[test]
fn inactive_layouts_still_reserve_ids_and_require_recorded_sources() {
    let mut d = direct();
    d.brief.choice.as_mut().unwrap().selected = 1;
    d.space.links.push(
        serde_json::from_str(r#"{"id":11,"from":1,"to":2,"opens":0,"closes":24,"ticks":1,"evidence":[10]}"#).unwrap(),
    );
    assert!(compile(&d).is_err());
    d.space.links[0].id = 99;
    for selected in [1, 2] {
        d.brief.choice.as_mut().unwrap().selected = selected;
        assert!(matches!(compile(&d), Err(BuildError::Invalid {path, ..}) if path == "layout"));
    }
    d.space.links.clear();
    d.layout.as_mut().unwrap().doors[0].evidence.push(404);
    assert!(compile(&d).is_err());
    let mut d = direct();
    d.motion = serde_json::from_str(r#"[{"id":5,"anchors":[1],"keys":[{"tick":0,"offset_cm":[0,0,0]},{"tick":23,"offset_cm":[1,0,0]}],"evidence":[10]}]"#).unwrap();
    assert!(compile(&d).is_err());
}

fn crossing(id: u64) -> Recipe {
    let mut r: Recipe = serde_json::from_str(include_str!("data/channel.json")).unwrap();
    r.brief.choice.as_mut().unwrap().selected = id;
    r
}

#[test]
fn replace_only_the_setting_and_recompute_visibility_travel_and_deadlines() {
    use osage_scenario::{diagnose, mission::Timing, spatial::terrain::Surface};
    let library = Library::new(catalogue()).unwrap();
    let indoors = library.compile(&recipe()).unwrap();
    let reference = &indoors.program().sources().unwrap().selection;
    let variants = [
        (1, Surface::Water {}, Visibility::Clear, None),
        (2, Surface::Land { ticks: 4 }, Visibility::Clear, Some(11)),
        (3, Surface::Road { ticks: 1 }, Visibility::Clear, Some(8)),
        (4, Surface::Rock {}, Visibility::Blocked(301), None),
    ];
    for (id, surface, visibility, arrival) in variants {
        let r = crossing(id);
        let preview = library.preview(&r, id).unwrap();
        let package = library.compile(&r).unwrap();
        let p = package.program();
        let selection = &p.sources().unwrap().selection;
        assert_ne!(selection.setting, reference.setting);
        assert_eq!(selection.population, reference.population);
        assert_eq!(selection.mission, reference.mission);
        assert_eq!(p.site().unwrap().place, 202);
        assert_eq!(p.terrain(), preview.terrain.as_ref());
        assert_eq!(p.terrain().unwrap().cells[1].surface, surface);
        assert_eq!(p.dependencies()["terrain[1,0]"], [1, 10, id + 10]);
        assert_eq!(p.dependencies()["barriers[301]"], [1, 10, id + 10]);
        assert_eq!(p.visibility(1, 2, 1, 500), visibility);
        let scope = package.scope(Default::default()).unwrap();
        assert_eq!(scope.reachable.contains(&2), arrival.is_some());
        assert_eq!(scope.remote.contains(&2), arrival.is_none());
        assert_eq!(scope.reachable.contains(&101), arrival.is_some());
        let run = play(package);
        let sight = &run.commits().nth(1).unwrap().receipt.sights[0];
        assert_eq!(sight.visibility, visibility);
        let attempt = &run.commits().nth(4).unwrap().receipt.attempts;
        let diagnosis = diagnose(&run, 5).unwrap();
        match arrival {
            None if id == 1 => {
                assert_eq!(attempt[0].result, Err(Refusal::NoPath));
                assert_eq!(run.state().belief(30, 50), Some(Belief::Known(2)));
                assert!(diagnosis.candidates.is_empty());
            }
            None => {
                assert!(attempt.is_empty());
                assert_eq!(run.state().belief(30, 50), Some(Belief::Unknown));
                assert!(diagnosis.candidates.is_empty());
            }
            Some(tick) => {
                assert_eq!(attempt[0].result.as_ref().unwrap().arrival, tick);
                assert_eq!(run.commits().flat_map(|c| &c.receipt.events).next().unwrap().tick, tick);
                if tick >= 9 {
                    assert_eq!(diagnosis.candidates[0].timing, Timing::Late);
                }
            }
        }
        let status = if id == 3 { Status::Met { tick: 8, event: 1 } } else { Status::Expired };
        assert_eq!(diagnosis.outcome.status, status);
    }
}

#[test]
fn the_grid_keeps_its_inactive_ids_and_forbids_internal_shortcuts() {
    use osage_scenario::spatial::frames::Track;
    for variant in 0..10 {
        let mut c = catalogue();
        let rooms = c.settings[0].data.layout.clone();
        let s = &mut c.settings[1].data;
        let p = s.terrain.as_mut().unwrap();
        match variant {
            0 => s.sites[0].points[0].id = 101, // water has no anchor today
            1 => s.links[0].id = 204,
            2 => {
                let mut bypass = s.links[0].clone();
                bypass.id = 9;
                bypass.from = 100;
                bypass.to = 102;
                s.links.push(bypass);
            }
            3 => s.motion.push(Track { id: 1, anchors: vec![100], keys: vec![], evidence: vec![10] }),
            4 => p.frame = "wrong grid".into(),
            5 => p.cells[2].evidence.push(404), // absent from this reading
            6 => {
                p.cells.remove(1);
            }
            7 => p.cells.push(p.cells[1].clone()),
            8 => {
                let mut rooms = rooms.unwrap();
                rooms.rooms[0].id = 5;
                rooms.rooms[1].id = 6;
                rooms.doors[0].fragments[1] = 301;
                s.layout = Some(rooms);
            }
            _ => s.barriers.push(osage_scenario::spatial::sight::Barrier {
                id: 301,
                min_cm: [0; 3],
                max_cm: [2; 3],
                evidence: vec![10],
            }),
        }
        let result = Library::new(c).unwrap().preview(&crossing(1), 1);
        assert!(
            matches!(&result,Err(BuildError::Invalid{path,..}) if path==if variant==3 {"motion"} else {"terrain"}),
            "case {variant} · {result:?}"
        );
    }
}

#[test]
fn an_unselected_surface_does_not_change_the_approved_program() {
    let mut c = catalogue();
    let r = crossing(3);
    let original = Library::new(c.clone()).unwrap().compile(&r).unwrap();
    let p = c.settings[1].data.terrain.as_mut().unwrap();
    p.cells[1].height_cm = 55;
    p.cells.reverse();
    assert_eq!(Library::new(c.clone()).unwrap().compile(&r).unwrap(), original);
    let changed = c.settings[1].data.terrain.as_mut().unwrap().cells.iter_mut().find(|c| c.evidence == [13]).unwrap();
    changed.height_cm = 55;
    assert_ne!(Library::new(c).unwrap().compile(&r).unwrap(), original);
}

#[test]
fn the_runner_takes_the_selected_door_without_obtaining_early_contact() {
    use osage_scenario::{Control, Frame, Order, body_position, body_sample, role_view};
    let mut d = direct();
    d.layout.as_mut().unwrap().doors[0].span_cm = [310, 390];
    let mut r = Run::new(1, compile(&d).unwrap());
    let root = r.checkpoint();
    let mut input = Frame {
        control: vec![Control { actor: 30, manual: true }],
        orders: vec![Order::travel(30, 2)],
        ..Default::default()
    };
    for (tick, expected) in
        [[100, 200, 160], [200, 275, 160], [300, 350, 160], [400, 275, 160], [500, 200, 160]].into_iter().enumerate()
    {
        r.advance(std::mem::take(&mut input)).unwrap();
        let position = body_position(&r, 30, |link| link == 11);
        assert_eq!(position, Some(expected), "tick {tick}");
        let sampled = body_sample(&r, 30, |_| true).unwrap();
        assert_eq!(sampled.waypoint, tick == 2);
        let replay = r.restore(&root, tick + 1).unwrap();
        assert_eq!(body_sample(&replay, 30, |_| true), Some(sampled));
        assert_eq!(body_position(&r, 30, |_| false), (tick == 4).then_some(expected));
        assert_eq!(role_view(&r, 30).unwrap().at, (tick == 4).then_some(2));
    }
}

#[test]
fn the_date_and_the_actual_plan_control_both_directions_of_a_door() {
    use osage_scenario::{Control, Frame, Order, body_position, spatial::rooms::DoorCourse};
    let mut d = direct();
    let earlier = d.review(1).unwrap();
    let aligned = d.review(2).unwrap();
    assert!(earlier.map.door_paths.is_empty());
    assert_eq!(earlier.changes_to(&aligned).unwrap().door_paths.added, [11, 12].into());
    assert_eq!(aligned.map.door_paths[&11].course(), DoorCourse::Direct);
    d.layout.as_mut().unwrap().doors[0].span_cm = [310, 390];
    let offset = d.review(2).unwrap();
    let edits = aligned.changes_to(&offset).unwrap();
    assert_eq!(edits.door_paths.modified, [11, 12].into());
    // Narrowing the opening changes both clearances. Point access is unchanged.
    assert_eq!(edits.links.modified, [11, 12].into());
    assert!(edits.access.is_empty());
    assert_eq!(offset.map.door_paths, d.preview(2).unwrap().door_paths);
    let package = compile(&d).unwrap();
    assert_eq!(&offset.map.door_paths, package.program().door_paths());
    assert!(package.report().contains("Door link 11 · wall 2 · turn at [300, 350, 160] cm on elapsed tick 2 of 4"));
    let automatic = play(package.clone());
    assert_eq!(automatic.state().belief(30, 50), Some(Belief::Unknown));
    assert!(automatic.commits().all(|c| c.receipt.attempts.is_empty()));
    assert_eq!(automatic.commits().next_back().unwrap().receipt.outcomes[0].status, Status::Expired);
    assert_eq!(package.dependencies()["links[11]"], [1, 12]);

    // Vary the drawing independently of the observer's command stream.
    let walk = |plan: &Draft| {
        let mut r = Run::new(1, compile(plan).unwrap());
        r.advance(Frame {
            control: vec![Control { actor: 30, manual: true }],
            orders: vec![Order::travel(30, 2)],
            ..Default::default()
        })
        .unwrap();
        simulate_until(&mut r, 3).unwrap();
        let p = body_position(&r, 30, |_| true);
        simulate_until(&mut r, 24).unwrap();
        (p, r)
    };
    let (a, first) = walk(&d);
    d.layout.as_mut().unwrap().doors[0].span_cm = [225, 305];
    let (same_side, middle) = walk(&d);
    assert_eq!(same_side, Some([300, 265, 160]));
    assert_eq!(first_difference(first.commits(), middle.commits()), None);

    // Across the sight line the other panel blocks the observer.
    // The audit identifies it, while the perceived inputs stay the same.
    d.layout.as_mut().unwrap().doors[0].span_cm = [10, 90];
    let (b, second) = walk(&d);
    assert_eq!(a, Some([300, 350, 160]));
    assert_eq!(b, Some([300, 50, 160]));
    assert_eq!(first_difference(first.commits(), second.commits()).unwrap().index, 1);
    assert_eq!(first.commits().nth(1).unwrap().receipt.sights[0].visibility, Visibility::Blocked(2));
    assert_eq!(second.commits().nth(1).unwrap().receipt.sights[0].visibility, Visibility::Blocked(8));
    let roles = [(10, 0..24), (20, 0..24), (30, 0..24)].into();
    assert_eq!(
        osage_scenario::project_perceptions(&first, &roles).unwrap(),
        osage_scenario::project_perceptions(&second, &roles).unwrap()
    );
    for (a, b) in first.commits().zip(second.commits()) {
        assert_eq!(a.receipt.attempts, b.receipt.attempts);
        assert_eq!(a.receipt.events, b.receipt.events);
        assert_eq!(a.receipt.outcomes, b.receipt.outcomes);
    }
    d.layout.as_mut().unwrap().doors[0].span_cm = [10, 11];
    let (hidden, third) = walk(&d);
    assert_eq!(hidden, None);
    assert!(third.model().report().contains("no interior centimetre across the opening"));
    assert_eq!(first_difference(second.commits(), third.commits()), None);
}

#[test]
fn the_same_report_can_send_only_the_smaller_load_through_the_door() {
    // Serialization is part of the author's contract. Old inputs omit size.
    let mut json = serde_json::to_value(direct()).unwrap();
    assert!(json["space"]["people"][2].get("size").is_none());
    let point = play(compile(&direct()).unwrap());
    assert_eq!(point.commits().next_back().unwrap().receipt.outcomes[0].status, Status::Met { event: 1, tick: 8 });
    for (width, height, fits) in [(99, 209, true), (100, 209, false), (99, 210, false), (101, 180, false)] {
        json["space"]["people"][2]["size"] = serde_json::json!({"width_cm": width,"height_cm":height});
        let d: Draft = serde_json::from_value(json.clone()).unwrap();
        let package = compile(&d).unwrap();
        assert_eq!(package.space().route(30, 1, 2, 4).is_some(), fits);
        assert_eq!(package.space().route(30, 2, 1, 4).is_some(), fits);
        let mut r = Run::new(1, package);
        let root = r.checkpoint();
        simulate_until(&mut r, 24).unwrap();
        assert_eq!(r.state().belief(30, 50), Some(Belief::Known(2)));
        assert_eq!(first_difference(r.commits().take(4), point.commits().take(4)), None);
        if fits {
            assert_eq!(first_difference(r.commits(), point.commits()), None);
        } else {
            assert_eq!(r.commits().nth(4).unwrap().receipt.attempts[0].result, Err(Refusal::NoPath));
            assert_eq!(r.commits().next_back().unwrap().receipt.outcomes[0].status, Status::Expired);
            assert!(r.commits().all(|c| c.receipt.events.is_empty()));
        }
        for cut in 0..=24 {
            let mut restored = r.restore(&root, cut).unwrap();
            simulate_until(&mut restored, 24).unwrap();
            assert_eq!(first_difference(r.commits(), restored.commits()), None);
        }
    }
}

fn add_rooms(d: &mut Draft) {
    use osage_scenario::spatial::rooms::Room;
    let l = d.layout.as_mut().unwrap();
    // Two additional rooms above the direct passage. The middle
    // opening in the longer route requires two turns with this load.
    for (id, x, walls) in [(3, 0, [20, 21, 4, 22]), (4, 300, [21, 23, 7, 24])] {
        l.rooms.push(Room {
            id,
            min_cm: [x, 400],
            max_cm: [x + 300, 800],
            position_cm: [if x == 0 { 100 } else { 500 }, 600, 160],
            walls,
            evidence: vec![1],
        });
    }
    for (wall, span_cm, first) in [(4, [40, 160], 13), (21, [655, 775], 15), (7, [440, 560], 17)] {
        let mut door = l.doors[0].clone();
        door.wall = wall;
        door.span_cm = span_cm;
        door.links = [first, first + 1];
        door.fragments = [first + 20, first + 21];
        l.doors.push(door);
    }
}

#[test]
fn the_larger_load_changes_the_route_and_deadline_without_changing_the_message() {
    use osage_scenario::{archive, body_sample, role_view, spatial::Size};
    let mut d = direct();
    add_rooms(&mut d);
    d.space.people[2].size = Size::new(60, 185);
    let smaller = d.review(2).unwrap();
    let direct = play(compile(&d).unwrap());
    assert_eq!(direct.commits().next_back().unwrap().receipt.outcomes[0].status, Status::Met { event: 1, tick: 8 });
    d.space.people[2].size = Size::new(100, 185);
    let earlier = d.review(1).unwrap();
    assert!(earlier.scope.links.is_empty());
    let larger = d.review(2).unwrap();
    let diff = smaller.changes_to(&larger).unwrap();
    assert!(diff.anchors.is_empty() && diff.links.is_empty() && diff.minds.is_empty());
    assert_eq!(diff.people.modified, [30].into());
    assert!(diff.access.iter().any(|change| change.actor == 30
        && change.anchor == 2
        && change.before == Some(4)
        && change.after == Some(12)));
    assert!(!larger.scope.links.contains(&11));
    let path = larger.map.space.route(30, 1, 2, 4).unwrap();
    assert_eq!(path.crossings.iter().map(|s| s.link).collect::<Vec<_>>(), [13, 15, 18]);
    assert_eq!(path.arrival, 16);
    let package = compile(&d).unwrap();
    let report = package.report();
    assert!(report.contains("100 × 185 cm · Door link 11 · crossing barred by clearance"));
    assert!(report.contains("100 × 185 cm · Door link 15 · wall 21 · turns at"));
    for line in larger.map.door_reports() {
        assert!(report.contains(&line));
    }
    let mut r = Run::new(1, package.clone());
    let mut turns = 0;
    for t in 0..=16 {
        r.advance(Default::default()).unwrap();
        let p = body_sample(&r, 30, |id| matches!(id, 13 | 15 | 18)).unwrap();
        if (8..12).contains(&t) {
            assert!(body_sample(&r, 30, |id| id != 15).is_none());
            assert_eq!(role_view(&r, 30).unwrap().at, None);
            turns += usize::from(p.waypoint);
            let bytes = archive::save(&r).unwrap();
            let limits = archive::Limits { bytes: bytes.len(), ticks: 24 };
            let replay = archive::load(package.clone(), &bytes, limits).unwrap();
            assert_eq!(body_sample(&replay, 30, |_| true), Some(p));
            assert!(matches!(archive::load(direct.model().clone(), &bytes, limits), Err(archive::Error::WrongBuild)));
        }
    }
    assert_eq!(turns, 2);
    assert_eq!(first_difference(r.commits().take(4), direct.commits().take(4)), None);
    assert_eq!(r.state().belief(30, 50), Some(Belief::Known(2)));
    assert_eq!(role_view(&r, 30).unwrap().at, Some(2));
    assert_eq!(r.commits().next_back().unwrap().receipt.outcomes[0].status, Status::Expired);
    d.objectives[0].end = 17;
    let longer = play(compile(&d).unwrap());
    assert_eq!(longer.commits().next_back().unwrap().receipt.outcomes[0].status, Status::Met { event: 1, tick: 16 });
}

#[path = "library/passages.rs"]
mod passages;
