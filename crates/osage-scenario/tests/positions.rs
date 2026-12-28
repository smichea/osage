// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

use osage_scenario::{
    Phase::{AfterArrivals, BeforeTravel},
    archive::{Limits, load, save},
    run::{Run, first_difference},
    *,
};

fn score() -> Draft {
    let mut d = Draft::from_json(include_str!("data/score.json")).unwrap();
    d.space.required.clear();
    d.agreements[0].start = 0;
    d
}

// Two people travel independently. On their meeting the copyist can
// see the attendant and ask about the score, then follow the answer.
fn meeting() -> Run<Package> {
    let mut d = score();
    d.cast[1].playable = true;
    d.cast[1].mobile = true;
    d.cast[0].policy.trusted.push(10);
    d.memories.retain(|memory| memory.observation.recipient == 20);
    d.signals[0].dispatch = 17;
    d.signals[0].inquiry =
        Some(Inquiry { opens: 16, delay: 1, medium: Medium::Together, goal: None, wait: false, evidence: vec![10] });
    d.looks.push(Look {
        id: 8,
        actor: 10,
        topic: 80,
        target: 2,
        subject: Some(20),
        tick: 16,
        search: None,
        radius_cm: 10,
        revision: 1,
        evidence: vec![10],
    });
    let mut run = Run::new(1, compile(&d).unwrap());
    for actor in [10, 20] {
        run.advance(Frame {
            control: vec![Control { actor, manual: true }],
            orders: vec![Order::travel(actor, 2)],
            ..Default::default()
        })
        .unwrap();
    }
    run.advance(Frame {
        control: vec![Control { actor: 10, manual: false }, Control { actor: 20, manual: false }],
        ..Default::default()
    })
    .unwrap();
    simulate_until(&mut run, d.duration).unwrap();
    run
}

fn evidence(proof: &Explanation, cause: Cause) -> Vec<(u64, u64, Option<Cause>)> {
    proof.positions[&cause].iter().map(|p| (p.actor, p.anchor, p.support)).collect()
}

#[test]
fn the_observer_the_subject_and_both_sides_of_the_conversation_can_move() {
    let run = meeting();
    let audit = Audit::new(&run);
    let first = Cause::Attempt { tick: 0, actor: 10 };
    let second = Cause::Attempt { tick: 1, actor: 20 };
    let next = Cause::Attempt { tick: 18, actor: 10 };
    let sight = audit.explain(Cause::Observation(8)).unwrap();
    let locations = [(10, 2, Some(Cause::Event(1))), (20, 2, Some(second))];
    assert_eq!(evidence(&sight, Cause::Observation(8)), locations);
    assert!(sight.steps.contains_key(&first) && sight.steps.contains_key(&second));
    assert!(!sight.steps.contains_key(&Cause::Event(2)));
    let proof = audit.explain(Cause::Objective(102)).unwrap();
    assert_eq!(evidence(&proof, Cause::Question(3)), locations);
    assert_eq!(evidence(&proof, Cause::Dispatch(3)), [(20, 2, Some(Cause::Event(2))), (10, 2, Some(Cause::Event(1)))]);
    assert_eq!(evidence(&proof, next), [(10, 2, Some(Cause::Event(1)))]);
    assert_eq!(evidence(&proof, Cause::Event(4)), [(10, 3, Some(Cause::Event(3))), (30, 3, None)]);
    assert_eq!(evidence(&proof, Cause::Event(5)), [(30, 3, None), (10, 3, Some(Cause::Event(3)))]);
    assert_eq!(proof.positions[&Cause::Event(5)][0].assertions, [10, 12]);
    assert!(!proof.steps.contains_key(&Cause::Observation(8)));
    assert_eq!(proof.steps[&first].tick, 0);
    assert_eq!(proof.steps[&second].tick, 1);
    // This extra information is not part of either person's inputs.
    let pages = project_perceptions(&run, &[(10, 0..130), (20, 0..130)].into()).unwrap();
    assert_eq!(pages[&20], [Perception::Question { tick: 17, asker: 10, topic: 50 }]);
    assert_eq!(
        pages[&10],
        [
            Perception::Sight { tick: 16, admitted: Answer { topic: 80, value: 2, cited_origin: None } },
            Perception::Message { tick: 18, speaker: 20, admitted: Answer { topic: 50, value: 3, cited_origin: None } },
        ]
    );
}

#[test]
fn no_later_arrival_leaks_into_a_cut_or_an_earlier_observation() {
    let run = meeting();
    let original = Audit::new(&run);
    let root = Run::new(2, run.model().clone()).checkpoint();
    for cut in 0..=run.cut() {
        let control = run.restore(&root, cut).unwrap();
        let audit = Audit::new(&control);
        assert!(audit.position(10, cut as u64, BeforeTravel).is_none());
        assert!(audit.position(99, 0, AfterArrivals).is_none());
        if cut > 0 {
            for actor in [10, 20, 30] {
                let position = audit.position(actor, cut as u64 - 1, AfterArrivals);
                assert_eq!(position.as_ref().map(|p| p.anchor), role_view(&control, actor).unwrap().at);
                assert_eq!(position, original.position(actor, cut as u64 - 1, AfterArrivals));
            }
        }
        for (cause, tick) in [
            (Cause::Observation(8), 16),
            (Cause::Question(3), 16),
            (Cause::Dispatch(3), 17),
            (Cause::Objective(102), 93),
        ] {
            let expected = (tick < cut).then(|| original.explain(cause).unwrap());
            assert_eq!(audit.explain(cause), expected);
        }
    }
    let bytes = save(&run).unwrap();
    let restored = load(run.model().clone(), &bytes, Limits { ticks: 130, bytes: bytes.len() }).unwrap();
    assert_eq!(first_difference(run.commits(), restored.commits()), None);
    assert_eq!(original.explain(Cause::Objective(102)), explain(&restored, Cause::Objective(102)));
}

#[test]
fn a_wait_at_an_intermediate_stop_still_uses_the_original_route() {
    let mut d = score();
    d.signals.clear();
    d.space.links.retain(|link| link.id != 1);
    d.space.links.iter_mut().find(|link| link.id == 3).unwrap().opens = 30;
    let mut run = Run::new(1, compile(&d).unwrap());
    run.advance(Frame {
        control: vec![Control { actor: 10, manual: true }],
        orders: vec![Order::travel(10, 3)],
        ..Default::default()
    })
    .unwrap();
    simulate_until(&mut run, 130).unwrap();
    let audit = Audit::new(&run);
    let order = Some(Cause::Attempt { tick: 0, actor: 10 });
    for tick in 0..130 {
        for phase in [BeforeTravel, AfterArrivals] {
            let expected = match tick {
                0 if phase == BeforeTravel => Some((1, None)),
                15..30 => Some((2, order)),
                105 if phase == BeforeTravel => Some((3, order)),
                105.. => Some((3, Some(Cause::Event(1)))),
                _ => None,
            };
            assert_eq!(audit.position(10, tick, phase).map(|p| (p.anchor, p.support)), expected);
        }
    }
}

#[test]
fn withdrawing_or_replacing_a_wait_changes_the_location_basis_only_after_the_order() {
    let mut d = Draft::from_json(include_str!("data/ferry.json")).unwrap();
    d.space.anchors.push(spatial::Anchor { clearance: None, id: 3, position_cm: [0, 80, 0], evidence: vec![10] });
    d.space.links.push(spatial::Link { id: 6, to: 3, ticks: 2, pass: None, ..d.space.links[0].clone() });
    for at in 2..=11 {
        for target in [1, 3, 99] {
            let mut r = Run::new(1, compile(&d).unwrap());
            simulate_until(&mut r, at).unwrap();
            r.advance(Frame {
                control: vec![Control { actor: 10, manual: true }],
                orders: vec![Order::travel(10, target).instead_of_wait(1)],
                ..Default::default()
            })
            .unwrap();
            simulate_until(&mut r, 20).unwrap();
            let audit = Audit::new(&r);
            for tick in 0..20 {
                for phase in [BeforeTravel, AfterArrivals] {
                    let before = |change| tick < change || (tick == change && phase == BeforeTravel);
                    let arrived = |anchor, when| {
                        Some((
                            anchor,
                            if before(when) {
                                Some(Cause::Attempt { tick: if anchor == 2 { 1 } else { at }, actor: 10 })
                            } else {
                                Some(Cause::Event(1))
                            },
                        ))
                    };
                    let expected = if before(1) {
                        Some((1, None))
                    } else if at < 10 && !before(at) && target != 99 {
                        if target == 1 {
                            Some((1, None))
                        } else if tick < at + 2 {
                            None
                        } else {
                            arrived(3, at + 2)
                        }
                    } else if tick < 10 {
                        Some((1, Some(Cause::Attempt { tick: 1, actor: 10 })))
                    } else if tick < 13 {
                        None
                    } else {
                        arrived(2, 13)
                    };
                    assert_eq!(audit.position(10, tick, phase).map(|p| (p.anchor, p.support)), expected);
                }
            }
        }
    }
}

#[test]
fn the_body_follows_waits_crossings_and_the_moving_deck_at_each_committed_cut() {
    let d = Draft::from_json(include_str!("data/ferry.json")).unwrap();
    let mut run = Run::new(1, compile(&d).unwrap());
    let start = run.checkpoint();
    assert_eq!(body_position(&run, 10, |_| true), None);
    simulate_until(&mut run, 20).unwrap();
    for tick in 0..20 {
        let view = run.restore(&start, tick + 1).unwrap();
        let crossing = (10..13).contains(&tick);
        let x = match tick {
            0..=10 => 0,
            11 => 30,
            12 => 60,
            13..=14 => 90,
            _ => 90 + 100 * (tick as i64 - 14),
        };
        let expected = [x, 0, 0];
        let mut asked = None;
        assert_eq!(
            body_position(&view, 10, |id| {
                asked = Some(id);
                true
            }),
            Some(expected)
        );
        assert_eq!(asked, crossing.then_some(5));
        assert_eq!(body_position(&view, 10, |_| false), (!crossing).then_some(expected));
        assert_eq!(role_view(&view, 10).unwrap().at.is_none(), crossing);
        assert_eq!(body_position(&view, 99, |_| true), None);
    }
}

#[test]
fn a_redirected_wait_never_exposes_the_replaced_trip() {
    let mut d = Draft::from_json(include_str!("data/ferry.json")).unwrap();
    d.space.anchors.push(spatial::Anchor { clearance: None, id: 3, position_cm: [0, -81, 0], evidence: vec![10] });
    d.space.links.push(spatial::Link { id: 6, to: 3, ticks: 2, pass: None, ..d.space.links[0].clone() });
    let mut run = Run::new(1, compile(&d).unwrap());
    simulate_until(&mut run, 8).unwrap();
    run.advance(Frame {
        control: vec![Control { actor: 10, manual: true }],
        orders: vec![Order::travel(10, 3).instead_of_wait(1)],
        ..Default::default()
    })
    .unwrap();
    assert_eq!(body_position(&run, 10, |id| id == 5), None);
    simulate_until(&mut run, 10).unwrap();
    assert_eq!(body_position(&run, 10, |id| id == 6), Some([0, -41, 0]));
    for cut in 11..=20 {
        simulate_until(&mut run, cut).unwrap();
        assert_eq!(body_position(&run, 10, |_| false), Some([0, -81, 0]));
    }
}
