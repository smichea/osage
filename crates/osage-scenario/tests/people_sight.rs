// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

use osage_scenario::{
    minds::Belief,
    run::{Run, first_difference},
    spatial::sight::{Barrier, Visibility},
    *,
};

fn score() -> Draft {
    let mut d = Draft::from_json(include_str!("data/score.json")).unwrap();
    // The attendant has to see the musician before sending a correction.
    d.memories.retain(|m| m.observation.recipient != 20);
    d.looks.push(Look {
        id: 4,
        actor: 20,
        target: 3,
        search: None,
        subject: Some(30),
        tick: 39,
        radius_cm: 8000,
        topic: 50,
        revision: 2,
        evidence: vec![10],
    });
    d
}

fn play(d: &Draft) -> Run<Package> {
    let mut r = Run::new(1, compile(d).unwrap());
    simulate_until(&mut r, d.duration).unwrap();
    r
}

#[test]
fn an_empty_location_or_obstructed_view_cannot_locate_the_musician() {
    for case in 0..7 {
        let mut d = score();
        let body = &mut d.space.people[2];
        let expected = match case {
            0 => {
                body.at = 2;
                Visibility::Unavailable
            }
            1 => {
                body.enters = 40;
                Visibility::Unavailable
            }
            2 => {
                body.leaves = 39;
                Visibility::Unavailable
            }
            3 => {
                d.barriers.push(Barrier {
                    id: 14,
                    min_cm: [3500, -100, 0],
                    max_cm: [3500, 100, 250],
                    evidence: vec![10],
                });
                Visibility::Blocked(14)
            }
            4 => {
                d.looks[0].radius_cm = 6999;
                Visibility::OutsideRange
            }
            5 => {
                body.enters = 39;
                Visibility::Clear
            }
            _ => {
                body.leaves = 40;
                Visibility::Clear
            }
        };
        // Keep the receiver's authored acceptance within their visit.
        d.agreements[0].start = body.enters;
        d.agreements[0].end = body.leaves;
        let r = play(&d);
        let receipt = &r.commits().nth(39).unwrap().receipt;
        let sight = &receipt.sights[0];
        assert_eq!(sight.visibility, expected, "case {case}");
        if expected == Visibility::Clear {
            let proof = explain(&r, Cause::Observation(3)).unwrap();
            assert_eq!(proof.steps[&Cause::Observation(4)].assertions, [10, 12]);
            assert_eq!(receipt.dispatches, [Dispatch::Sent(3)]);
            assert_eq!(r.state().belief(10, 50), Some(Belief::Known(3)));
            assert_eq!(sight.report.as_ref().unwrap().source, 20);
        } else {
            assert!(sight.report.is_none());
            assert!(explain(&r, Cause::Observation(4)).is_none());
            assert_eq!(receipt.dispatches, [Dispatch::UnknownOrDisputed(3)]);
            assert_eq!(r.state().belief(20, 50), Some(Belief::Unknown));
            assert_eq!(r.state().belief(10, 50), Some(Belief::Known(2)));
            assert_eq!(r.state().holder(77), Some(10));
        }
    }
}

#[test]
fn only_a_landmark_is_independent_of_occupancy() {
    let mut d = score();
    d.space.people[2].at = 2;
    let r = play(&d);
    assert_eq!(r.state().belief(20, 50), Some(Belief::Unknown));
    d.looks[0].subject = None;
    let r = play(&d);
    assert_eq!(r.state().belief(20, 50), Some(Belief::Known(3)));
    for actor in [20, 1234] {
        d.looks[0].subject = Some(actor);
        assert!(matches!(compile(&d),Err(BuildError::Invalid{path,..}) if path == "looks[4]"));
    }
}

#[test]
fn a_person_at_the_right_anchor_is_still_hidden_by_an_uncertain_sight_line() {
    let mut d = Draft::from_json(include_str!("data/sighting.json")).unwrap();
    d.looks[0].subject = Some(20);
    d.space.people[1].at = 3;
    d.sites[0].points[2].uncertainty_cm = 2000;
    let r = play(&d);
    let s = &r.commits().nth(1).unwrap().receipt.sights[0];
    assert_eq!(s.visibility, Visibility::Uncertain);
    assert!(s.report.is_none());
    assert_eq!(r.state().belief(10, 50), Some(Belief::Unknown));
}

#[test]
fn a_players_earlier_action_changes_a_sighting_and_its_audit_but_no_private_memory_is_copied() {
    let mut d = score();
    d.signals.clear();
    d.space.people[2].at = 1;
    d.cast[2].mobile = true;
    d.cast[2].playable = true;
    let look = d.looks.remove(0);
    for (n, tick) in [69, 70, 71].into_iter().enumerate() {
        d.looks.push(Look { id: n as u64 + 4, tick, ..look.clone() });
    }
    let idle = play(&d);
    let frame = Frame {
        control: vec![Control { actor: 30, manual: true }],
        orders: vec![Order::travel(30, 3)],
        ..Default::default()
    };
    let r = branch_at(&idle, 0, 2, "Ask the musician to move.", frame, Continuation::Resubmit).unwrap();
    assert_eq!(r.state().belief(20, 50), Some(Belief::Known(3)));
    assert_eq!(idle.state().belief(20, 50), Some(Belief::Unknown));
    assert_eq!(r.state().belief(30, 50), Some(Belief::Unknown));
    assert!(explain(&r, Cause::Observation(4)).is_none());
    let attempt = Cause::Attempt { tick: 0, actor: 30 };
    let arrival = Cause::Event(1);
    let on_arrival = explain(&r, Cause::Observation(5)).unwrap();
    assert_eq!(on_arrival.steps[&Cause::Observation(5)].parents, [attempt]);
    let after_arrival = explain(&r, Cause::Observation(6)).unwrap();
    assert_eq!(after_arrival.steps[&Cause::Observation(6)].parents, [arrival]);
    assert_eq!(after_arrival.steps[&arrival].parents, [attempt]);
    let replay = r.restore(&Run::new(2, r.model().clone()).checkpoint(), r.cut()).unwrap();
    assert_eq!(first_difference(r.commits(), replay.commits()), None);
    assert_eq!(r.state(), replay.state());
}
