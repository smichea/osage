// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

use osage_scenario::{
    archive::{self, Limits, load, save},
    history::{
        Date,
        civil::{Moment, Rules, Time},
        place::Range,
    },
    library::{Library, ProductKeys},
    minds::Belief,
    mission::{Status, Timing},
    run::{Run, first_difference},
    spatial::{
        Opening, Trip,
        placement::{Role, Slot},
    },
    *,
};

fn ferry() -> Draft {
    Draft::from_json(include_str!("data/ferry.json")).unwrap()
}

fn run(package: Package) -> Run<Package> {
    let mut r = Run::new(1, package);
    simulate_until(&mut r, 20).unwrap();
    r
}

fn delayed(r: &Run<Package>, extra: u64) -> Run<Package> {
    let frame =
        Frame { changes: vec![Change { signal: 1, adjustment: Adjustment::Delay { extra } }], ..Frame::default() };
    branch_at(r, 0, 2, "Later instruction", frame, Continuation::Resubmit).unwrap()
}

#[test]
fn the_passenger_can_wait_for_a_long_enough_stop_or_miss_it() {
    let d = ferry();
    let review = d.review(1).unwrap();
    assert_eq!(review.initial_belief(10, 50), Some(Belief::Unknown));
    let check = &review.map.boarding[&5];
    assert_eq!(check.contacts, 2);
    assert_eq!(check.radius_cm, Some(90));
    assert_eq!(review.scope.arrivals[&10][&2], 13);
    assert_eq!(review.map.space.links()[&5].openings, Some(vec![Opening { opens: 10, closes: 14 }]));
    assert_eq!(review.map.dependencies["links[5]"], [10, 11, 12, 20]);
    assert_eq!(review.map.dependencies["boarding[5]"], [12]);
    let p = compile(&d).unwrap();
    assert_eq!(p.program().boarding(), &review.map.boarding);
    assert!(p.report().contains("Boarding · link 5 · gap ≤ 100 cm"));
    assert_eq!(p.program().range(1, 2, 3, 100), Some(Range::Within));
    assert_eq!(p.program().range(1, 2, 5, 100), Some(Range::Outside));
    let r = run(p);
    assert_eq!(r.state().belief(10, 50), Some(Belief::Known(2)));
    let step = &r.commits().nth(1).unwrap().receipt.attempts[0];
    assert_eq!(step.proposal.as_ref().unwrap().evidence, [1]);
    let route = step.result.as_ref().unwrap();
    assert_eq!(route.crossings, [spatial::Crossing { link: 5, depart: 10, arrive: 13 }]);
    let cause = Cause::Attempt { tick: 1, actor: 10 };
    assert_eq!(explain(&r, cause).unwrap().steps[&cause].assertions, [10, 11, 12, 20]);
    assert!(matches!(diagnose(&r, 100).unwrap().outcome.status, Status::Met { tick: 13, .. }));

    for extra in 1..=18 {
        let alternative = delayed(&r, extra);
        let receipt = &alternative.commits().nth(1 + extra as usize).unwrap().receipt;
        let attempt = &receipt.attempts[0];
        let result = diagnose(&alternative, 100).unwrap();
        match extra {
            1..=9 => {
                assert_eq!(attempt.result, step.result);
                assert!(matches!(result.outcome.status, Status::Met { tick: 13, .. }));
            }
            10 => {
                assert_eq!(attempt.result.as_ref().unwrap().arrival, 14);
                assert_eq!(result.outcome.status, Status::Expired);
                assert_eq!(result.candidates[0].timing, Timing::Late);
            }
            _ => {
                assert_eq!(attempt.result, Err(Refusal::NoPath));
                assert_eq!(result.outcome.status, Status::Expired);
                assert!(result.candidates.is_empty());
            }
        }
        assert_eq!(alternative.state().belief(10, 50), Some(Belief::Known(2)));
    }
}

#[test]
fn every_departure_matches_an_independent_inclusive_check_of_the_selected_drawing() {
    let mut comparisons = 0;
    for day in [1, 2] {
        let mut d = ferry();
        d.brief.choice.as_mut().unwrap().selected = day;
        for gap in [0, 9, 10, 89, 90, 99, 100, 101, 200, 399, 400, 600, u64::MAX] {
            d.boarding[0].max_gap_cm = gap;
            for ticks in 1..=6 {
                d.space.links[0].ticks = ticks;
                let package = compile(&d).unwrap();
                let p = package.program();
                for ready in 0..20 {
                    let expected = (ready..20 - ticks)
                        .find(|&start| (start..=start + ticks).all(|t| p.range(1, 2, t, gap) == Some(Range::Within)))
                        .map(|t| (t, t + ticks));
                    let route = p.space().route(10, 1, 2, ready);
                    assert_eq!(
                        route.map(|r| (r.crossings[0].depart, r.arrival)),
                        expected,
                        "day {day} at {ready}, gap {gap}, {ticks} ticks"
                    );
                    assert_eq!(p.space().route(20, 1, 2, ready), None);
                    assert_eq!(p.space().route(10, 2, 1, ready), None);
                    comparisons += 1;
                }
            }
        }
    }
    assert_eq!(comparisons, 3120);
}

#[test]
fn a_new_trajectory_changes_access_but_never_supplies_a_passengers_instructions() {
    let mut d = ferry();
    let first = d.review(1).unwrap();
    let second = d.review(2).unwrap();
    let edits = first.changes_to(&second).unwrap();
    assert_eq!(edits.links.modified, [5].into_iter().collect());
    assert_eq!(edits.boarding.modified, [5].into_iter().collect());
    assert_eq!(edits.motion.modified, [4].into_iter().collect());
    assert!(edits.signals.is_empty() && edits.minds.is_empty() && edits.objectives.is_empty());
    assert_eq!(second.map.dependencies["links[5]"], [10, 11, 12, 21]);
    assert_eq!(second.scope.arrivals[&10][&2], 6);
    let mut pkg = compile(&d).unwrap();
    let first = run(pkg.clone());
    d.brief.choice.as_mut().unwrap().selected = 2;
    let second = run(compile(&d).unwrap());
    assert_eq!(
        first.commits().nth(1).unwrap().receipt.attempts[0].proposal,
        second.commits().nth(1).unwrap().receipt.attempts[0].proposal
    );
    d.signals.clear();
    pkg = compile(&d).unwrap();
    let uninformed = run(pkg);
    assert!(uninformed.commits().all(|c| c.receipt.attempts.is_empty()));
    assert_eq!(uninformed.state().belief(10, 50), Some(Belief::Unknown));
}

#[test]
fn a_wait_survives_every_replay_cut_and_round_trips_as_part_of_a_setting() {
    let d = ferry();
    let (catalogue, recipe) = d.clone().into_library("landing", ProductKeys::named("vessel", 1)).unwrap();
    assert_eq!(catalogue.settings[0].data.boarding, d.boarding);
    let library = Library::new(catalogue.clone()).unwrap();
    let baseline = run(compile(&d).unwrap());
    let mut r = Run::new(1, library.compile(&recipe).unwrap());
    let mut cuts = vec![r.checkpoint()];
    for _ in 0..20 {
        r.advance(Frame::default()).unwrap();
        cuts.push(r.checkpoint());
    }
    assert_eq!(first_difference(r.commits(), baseline.commits()), None);
    for saved in cuts {
        let replay = r.restore(&saved, r.cut()).unwrap();
        assert_eq!(first_difference(replay.commits(), r.commits()), None);
    }
    let bytes = save(&r).unwrap();
    let limits = Limits { bytes: bytes.len(), ticks: 20 };
    let other = load(library.compile(&recipe).unwrap(), &bytes, limits).unwrap();
    assert_eq!(first_difference(other.commits(), r.commits()), None);
    let bytes = save(&baseline).unwrap();
    let mut changed = d;
    changed.boarding[0].max_gap_cm = 101;
    assert!(matches!(
        load(compile(&changed).unwrap(), &bytes, Limits { bytes: bytes.len(), ticks: 20 }),
        Err(archive::Error::WrongBuild)
    ));
    let mut changed = catalogue;
    changed.settings[0].data.boarding[0].max_gap_cm = 101;
    assert!(Library::new(changed).unwrap().compile(&recipe).is_err());
}

#[test]
fn the_clock_motion_and_drawing_restrict_the_same_link_before_population() {
    let mut d = ferry();
    let at = |second| Moment::Local { time: Time { hour: 12, minute: 0, second }, offset_seconds: None };
    d.brief.readings[0].clock = Some(CivilPlan {
        rules: Rules {
            date: Date { year: 1900, month: 1, day: 1 },
            zone: "local control".into(),
            edition: "1".into(),
            initial_offset_seconds: 0,
            changes: vec![],
        },
        evidence: vec![10],
        at: at(0),
        cutoffs: vec![],
        access: vec![AccessHours {
            link: 5,
            intervals: vec![CivilInterval { opens: at(11), closes: at(18) }],
            evidence: vec![10],
        }],
    });
    let map = d.preview(1).unwrap();
    assert_eq!(map.timeline.unwrap().access[&5].openings, [Opening { opens: 11, closes: 14 }]);
    assert_eq!(map.space.route(10, 1, 2, 1).unwrap().arrival, 14);
    d.space.links[0].closes = 13;
    assert_eq!(d.preview(1).unwrap().space.route(10, 1, 2, 1), None);
    let journey = Trip { actor: 10, to: 2, depart: 0, before: 15 };
    d.space.required.push(journey);
    assert!(matches!(compile(&d), Err(BuildError::Space(spatial::BuildError::ImpossibleTrip(_)))));
    d.space.people.remove(0);
    d.space.placement.roles.push(Role {
        door_speed_cm_s: None,
        size: None,
        id: 10,
        enters: 0,
        leaves: 20,
        passes: vec![9],
        needs: Default::default(),
        evidence: vec![10],
    });
    d.space.placement.slots = (1..=2)
        .map(|id| Slot { id, at: id, opens: 0, closes: 20, tags: Default::default(), evidence: vec![10] })
        .collect();
    let map = d.preview(1).unwrap();
    assert_eq!(map.space.assigned()[&10], 2);
    assert_eq!(map.space.witnesses()[&journey].arrival, 0);
    d.space.links[0].closes = 14;
    let map = d.preview(1).unwrap();
    assert_eq!(map.space.assigned()[&10], 1);
    assert_eq!(map.space.witnesses()[&journey].arrival, 14);
}

#[test]
fn insufficient_accuracy_closes_the_link_and_bad_rules_block_the_reading() {
    let mut d = ferry();
    d.sites[0].points[0].uncertainty_cm = 5;
    let p = compile(&d).unwrap();
    assert_eq!(p.program().range(1, 2, 10, 100), Some(Range::Uncertain));
    assert_eq!(p.program().space().route(10, 1, 2, 1), None);
    for uncertainty in [101, u64::MAX] {
        d.sites[0].points[0].uncertainty_cm = uncertainty;
        let p = compile(&d).unwrap();
        assert_eq!(p.program().boarding()[&5].radius_cm, None);
        assert!(p.report().contains("insufficient precision"));
        assert_eq!(p.program().space().route(10, 1, 2, 1), None);
    }
    for i in 0..8 {
        let mut d = ferry();
        match i {
            0 => d.boarding[0].max_tests = 0,
            1 => d.boarding[0].max_tests = 1,
            2 => d.boarding[0].link = 9,
            3 => d.boarding[0].evidence.clear(),
            4 => d.boarding[0].evidence.push(21),
            5 => d.boarding.push(d.boarding[0].clone()),
            6 => d.space.links[0].from = 2,
            _ => d.space.links[0].evidence = vec![21],
        }
        let err = d.preview(1).unwrap_err();
        assert!(matches!(&err,BuildError::Invalid{path,..} if path.starts_with("boarding[")), "{i}: {err}");
        if i == 1 {
            assert!(err.to_string().contains("unresolved"));
        }
    }
}
