// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

use osage_scenario::{
    archive::{Limits, load, save},
    mission::Status,
    run::{Run, first_difference},
    spatial::{Anchor, Link},
    *,
};

fn landing() -> Draft {
    let mut d = Draft::from_json(include_str!("data/ferry.json")).unwrap();
    d.space.anchors.push(Anchor { clearance: None, id: 3, position_cm: [0, 80, 0], evidence: vec![10] });
    d.space.links.push(Link { id: 6, to: 3, ticks: 2, pass: None, ..d.space.links[0].clone() });
    d
}

fn control(order: Order) -> Frame {
    Frame { control: vec![Control { actor: order.actor, manual: true }], orders: vec![order], ..Default::default() }
}

#[test]
fn replacing_a_wait_is_valid_only_up_to_the_last_stationary_tick() {
    let p = compile(&landing()).unwrap();
    let mut original = Run::new(1, p.clone());
    simulate_until(&mut original, 20).unwrap();
    let old = Cause::Attempt { tick: 1, actor: 10 };
    for tick in 2..20 {
        for to in [1, 2, 3, 99] {
            let switch = Order::travel(10, to).instead_of_wait(1);
            let branch =
                branch_at(&original, tick, 2, "A later choice on the quay", control(switch), Continuation::Resubmit)
                    .unwrap();
            let receipt = &branch.commits().nth(tick as usize).unwrap().receipt;
            let response = &receipt.attempts[0];
            let replaced = tick < 10 && to != 99;
            assert_eq!(response.replaced, replaced.then_some(1));
            let expected = if tick >= 10 {
                Err(Refusal::StaleWait)
            } else if to == 99 {
                Err(Refusal::NoPath)
            } else {
                Ok(())
            };
            assert_eq!(response.player_result(), Some(expected));
            let proof = explain(&branch, Cause::Attempt { tick, actor: 10 }).unwrap();
            assert_eq!(proof.steps.contains_key(&old), replaced);
            let events =
                branch.commits().flat_map(|c| &c.receipt.events).map(|e| (e.tick, e.place)).collect::<Vec<_>>();
            assert_eq!(
                events,
                match (replaced, to) {
                    (true, 1) => vec![],
                    (true, 3) => vec![(tick + 2, 3)],
                    _ => vec![(13, 2)],
                }
            );
            assert_eq!(diagnose(&branch, 100).unwrap().outcome.status == Status::Expired, replaced && to != 2);
            let bytes = save(&branch).unwrap();
            let loaded = load(p.clone(), &bytes, Limits { bytes: bytes.len(), ticks: 20 }).unwrap();
            assert_eq!(first_difference(loaded.commits(), branch.commits()), None);
            assert_eq!(loaded.state(), branch.state());
        }
    }
}

#[test]
fn replacement_is_conditional_on_the_original_instruction_and_survives_every_replay_cut() {
    let mut r = Run::new(1, compile(&landing()).unwrap());
    let mut checkpoints = vec![r.checkpoint()];
    for now in 0..20 {
        let input = match now {
            0 => control(Order::travel(10, 2).instead_of_wait(0)),
            1 => control(Order::travel(10, 2)),
            2 => control(Order::travel(10, 1)),
            3 => control(Order::travel(10, 2).instead_of_wait(1)),
            4 => control(Order::travel(10, 1).instead_of_wait(1)),
            5 => control(Order::pursue(10, 3, 27).instead_of_wait(3)),
            6 => control(Order::travel(10, 3).instead_of_wait(3)),
            _ => Frame::default(),
        };
        let step = &r.advance(input).unwrap().receipt;
        if now <= 6 {
            let expected = match now {
                0 | 4 => Err(Refusal::StaleWait),
                2 => Err(Refusal::InTransit),
                5 => Err(Refusal::UnsupportedGoal),
                _ => Ok(()),
            };
            assert_eq!(step.attempts[0].player_result(), Some(expected));
        }
        let view = role_view(&r, 10).unwrap();
        assert_eq!(
            view.waiting_since,
            match now {
                1 | 2 => Some(1),
                3..=5 => Some(3),
                _ => None,
            }
        );
        assert_eq!(
            view.at,
            match now {
                0..=5 => Some(1),
                6 | 7 => None,
                _ => Some(3),
            }
        );
        checkpoints.push(r.checkpoint());
    }
    let proof = explain(&r, Cause::Event(1)).unwrap();
    for tick in [1, 3, 6] {
        assert!(proof.steps.contains_key(&Cause::Attempt { tick, actor: 10 }));
    }
    assert_eq!(r.commits().flat_map(|c| &c.receipt.events).count(), 1);
    for cut in &checkpoints {
        let replay = r.restore(cut, r.cut()).unwrap();
        assert_eq!(first_difference(replay.commits(), r.commits()), None);
        assert_eq!(replay.state(), r.state());
    }
}

#[test]
fn many_reservations_in_one_bucket_can_stop_or_change_without_ghost_arrivals() {
    let mut d = landing();
    let template = d.space.people[0].clone();
    let role = d.cast[0].clone();
    d.signals.clear();
    let mut start = Frame::default();
    let mut revise = Frame::default();
    for actor in 100..612 {
        let mut p = template.clone();
        p.id = actor;
        d.space.people.push(p);
        let mut m = role.clone();
        m.policy.actor = actor;
        d.cast.push(m);
        start.control.push(Control { actor, manual: true });
        start.orders.push(Order::travel(actor, 2));
        if actor % 4 != 0 {
            revise.orders.push(Order::travel(actor, actor % 4).instead_of_wait(0));
        }
    }
    let p = compile(&d).unwrap();
    let mut r = Run::new(1, p.clone());
    let mut reverse = Run::new(1, p);
    r.advance(start.clone()).unwrap();
    r.advance(revise.clone()).unwrap();
    start.orders.reverse();
    start.control.reverse();
    revise.orders.reverse();
    reverse.advance(start).unwrap();
    reverse.advance(revise).unwrap();
    for run in [&mut r, &mut reverse] {
        simulate_until(run, 20).unwrap();
        let endpoints =
            run.commits().flat_map(|c| &c.receipt.events).map(|e| (e.actor, e.tick, e.place)).collect::<Vec<_>>();
        assert_eq!(endpoints.len(), 384);
        assert!(endpoints.iter().all(|&(actor, time, place)| match actor % 4 {
            0 | 2 => (time, place) == (13, 2),
            3 => (time, place) == (3, 3),
            _ => false,
        }));
        let distinct = endpoints.into_iter().map(|e| e.0).collect::<std::collections::BTreeSet<_>>();
        assert_eq!(distinct.len(), 384);
    }
    assert_eq!(r.state(), reverse.state());
    assert!(r.commits().zip(reverse.commits()).all(|(a, b)| a.receipt == b.receipt));
}

#[test]
fn an_intermediate_stop_cannot_undo_a_crossing_already_made() {
    let mut d = landing();
    d.space.links[0].from = 3;
    d.space.links[1].ticks = 1;
    // The threshold between anchor 3 and the deck permits the same stop.
    d.boarding[0].max_gap_cm = 130;
    let mut r = Run::new(1, compile(&d).unwrap());
    r.advance(control(Order::travel(10, 2))).unwrap();
    simulate_until(&mut r, 4).unwrap();
    let view = role_view(&r, 10).unwrap();
    assert_eq!(view.at, Some(3));
    assert_eq!(view.waiting_since, None);
    let stale = &r.advance(control(Order::travel(10, 1).instead_of_wait(0))).unwrap().receipt.attempts[0];
    assert_eq!(stale.result, Err(Refusal::StaleWait));
    simulate_until(&mut r, 20).unwrap();
    assert_eq!(role_view(&r, 10).unwrap().at, Some(2));
    assert_eq!(r.commits().flat_map(|c| &c.receipt.events).count(), 1);
}

fn revised_landing(delivery: u64) -> Draft {
    let mut d = landing();
    let mut policy = d.history.assertions[0].clone();
    policy.id = 13;
    policy.property = "interruption".into();
    policy.value = "Reconsider new directions while on the quay".into();
    d.history.assertions.push(policy);
    d.cast[0].reconsider_wait = Some(ReconsiderWait { evidence: vec![13] });
    d.looks.push(Look {
        id: 2,
        actor: 20,
        target: 3,
        search: None,
        subject: None,
        tick: 3,
        radius_cm: 500,
        topic: 50,
        revision: 2,
        evidence: vec![10],
    });
    d.signals.push(Signal { id: 3, dispatch: 3, delay: delivery - 3, revision: 2, ..d.signals[0].clone() });
    d
}

fn decisions(r: &Run<Package>) -> Vec<(u64, u64, Option<u64>)> {
    r.commits().flat_map(|c| c.receipt.attempts.iter().map(|a| (c.stamp.tick, a.order.target, a.replaced))).collect()
}

fn arrivals(r: &Run<Package>) -> Vec<(u64, u64)> {
    r.commits().flat_map(|c| &c.receipt.events).map(|e| (e.tick, e.place)).collect()
}

fn play(d: &Draft) -> Run<Package> {
    let mut r = Run::new(1, compile(d).unwrap());
    simulate_until(&mut r, 20).unwrap();
    r
}

#[test]
fn the_same_correction_can_redirect_a_wait_but_cannot_interrupt_a_crossing() {
    for tick in 4..20 {
        let d = revised_landing(tick);
        let mut baseline = d.clone();
        baseline.cast[0].reconsider_wait = None;
        let uninterrupted = play(&baseline);
        assert_eq!(arrivals(&uninterrupted), [(13, 2)]);
        let mut r = Run::new(1, compile(&d).unwrap());
        let mut cuts = vec![r.checkpoint()];
        for _ in 0..20 {
            r.advance(Frame::default()).unwrap();
            cuts.push(r.checkpoint());
        }
        assert_eq!(r.state().belief(10, 50), Some(minds::Belief::Known(3)));
        if tick < 10 {
            assert_eq!(decisions(&r), [(1, 2, None), (tick, 3, Some(1))]);
            assert_eq!(arrivals(&r), [(tick + 2, 3)]);
            let change = &r.commits().nth(tick as usize).unwrap().receipt.attempts[0];
            assert_eq!(change.proposal.as_ref().unwrap().evidence, [3]);
            assert_eq!(change.player_result(), None);
            let graph = explain(&r, Cause::Event(1)).unwrap();
            let decision = &graph.steps[&Cause::Attempt { tick, actor: 10 }];
            assert_eq!(decision.assertions, [10, 13]);
            assert!(decision.parents.contains(&Cause::Attempt { tick: 1, actor: 10 }));
            for id in [1, 2, 3] {
                assert!(graph.steps.contains_key(&Cause::Observation(id)));
            }
            assert_eq!(diagnose(&r, 100).unwrap().outcome.status, Status::Expired);
        } else {
            assert_eq!(first_difference(r.commits(), uninterrupted.commits()), None);
            assert_eq!(arrivals(&r), [(13, 2)]);
        }
        for cut in &cuts {
            let restored = r.restore(cut, r.cut()).unwrap();
            assert_eq!(restored.state(), r.state());
            assert_eq!(first_difference(restored.commits(), r.commits()), None);
        }
    }
}

#[test]
fn attempts_use_admitted_changes_once_and_retain_the_original_trip_on_rejection() {
    let d = revised_landing(4);
    let r = play(&d);
    for adjustment in [Adjustment::Miss, Adjustment::Ignore] {
        let reply = Frame { changes: vec![Change { signal: 3, adjustment }], ..Frame::default() };
        let child = branch_at(&r, 3, 2, "The passenger missed the correction", reply, Continuation::Resubmit).unwrap();
        assert_eq!(decisions(&child), [(1, 2, None)]);
        assert_eq!(arrivals(&child), [(13, 2)]);
        assert_eq!(child.state().belief(10, 50), Some(minds::Belief::Known(2)));
    }
    for case in 0..5 {
        let mut d = d.clone();
        match case {
            0 => d.looks[0].target = 2,
            1 => d.signals[0].revision = 2,
            2 => d.signals[0].revision = 3,
            3 => {
                let mut other = d.cast[1].clone();
                other.policy.actor = 30;
                other.policy.trusted = vec![30];
                d.cast.push(other);
                d.space.people.push(spatial::Person { id: 30, ..d.space.people[1].clone() });
                d.looks[0].actor = 30;
                d.signals[1].source = 30;
            }
            _ => d.space.links[1].pass = Some(999),
        }
        let r = play(&d);
        assert_eq!(arrivals(&r), [(13, 2)]);
        let correction = &r.commits().nth(4).unwrap().receipt;
        if case < 4 {
            assert_eq!(decisions(&r), [(1, 2, None)]);
            let expected = match case {
                0 | 1 => Reception::Admitted,
                2 => Reception::Superseded,
                _ => Reception::Untrusted,
            };
            assert_eq!(correction.heard[0].reception, expected);
            if case == 1 {
                assert_eq!(r.state().belief(10, 50), Some(minds::Belief::Conflict));
            }
        } else {
            assert_eq!(decisions(&r), [(1, 2, None), (4, 3, None)]);
            assert_eq!(correction.attempts[0].result, Err(Refusal::NoPath));
            let graph = explain(&r, Cause::Attempt { tick: 4, actor: 10 }).unwrap();
            assert!(graph.steps.contains_key(&Cause::Attempt { tick: 1, actor: 10 }));
            assert!(graph.steps.contains_key(&Cause::Observation(3)));
        }
    }
}

#[test]
fn a_controller_suspends_review_and_a_free_order_never_implies_a_purpose() {
    let d = revised_landing(4);
    for (free, release, expected) in [(false, 6, (8, 3)), (false, 10, (13, 2)), (true, 6, (13, 2))] {
        let mut r = Run::new(1, compile(&d).unwrap());
        if free {
            r.advance(control(Order::travel(10, 2))).unwrap();
        } else {
            simulate_until(&mut r, 2).unwrap();
            r.advance(Frame { control: vec![Control { actor: 10, manual: true }], ..Frame::default() }).unwrap();
        }
        simulate_until(&mut r, release).unwrap();
        assert_eq!(decisions(&r).len(), 1);
        assert_eq!(r.state().belief(10, 50), Some(minds::Belief::Known(3)));
        r.advance(Frame { control: vec![Control { actor: 10, manual: false }], ..Frame::default() }).unwrap();
        simulate_until(&mut r, 20).unwrap();
        assert_eq!(arrivals(&r), [expected]);
        if expected.1 == 3 {
            assert_eq!(decisions(&r), [(1, 2, None), (6, 3, Some(1))]);
        }
    }
}

#[test]
fn a_deliberately_selected_obligation_keeps_its_identity_through_a_correction() {
    let mut d = revised_landing(4);
    let g = minds::Goal {
        id: 7,
        topic: 50,
        priority: 1,
        opens: 0,
        before: 19,
        estimated_ticks: 2,
        targets: vec![],
        evidence: vec![10],
    };
    d.cast[0].goals = vec![minds::Goal { id: 8, priority: 9, ..g.clone() }, g];
    let mut r = Run::new(1, compile(&d).unwrap());
    r.advance(Frame { control: vec![Control { actor: 10, manual: true }], ..Frame::default() }).unwrap();
    r.advance(control(Order::pursue(10, 2, 7))).unwrap();
    simulate_until(&mut r, 5).unwrap();
    let reply =
        &r.advance(Frame { control: vec![Control { actor: 10, manual: false }], ..Frame::default() }).unwrap().receipt;
    assert_eq!(reply.attempts[0].goal, Some(7));
    assert_eq!(reply.attempts[0].replaced, Some(1));
    assert_eq!(reply.attempts[0].order.target, 3);
    simulate_until(&mut r, 8).unwrap();
    assert_eq!(r.state().unfinished(10, 7), Some(false));
    assert_eq!(r.state().unfinished(10, 8), Some(true));
    assert_eq!(arrivals(&r), [(7, 3)]);
    let bytes = save(&r).unwrap();
    let restored = load(compile(&d).unwrap(), &bytes, Limits { bytes: bytes.len(), ticks: 8 }).unwrap();
    assert_eq!(first_difference(r.commits(), restored.commits()), None);
}

#[test]
fn a_world_must_support_its_reconsideration_policy() {
    for ids in [vec![], vec![21], vec![999]] {
        let mut d = revised_landing(4);
        d.cast[0].reconsider_wait = Some(ReconsiderWait { evidence: ids });
        assert!(compile(&d).unwrap_err().to_string().contains("reconsider_wait"));
    }
    let mut d = revised_landing(4);
    d.cast[1].reconsider_wait = d.cast[0].reconsider_wait.clone();
    assert!(compile(&d).is_err());
}
