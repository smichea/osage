// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

use osage_scenario::{
    archive::{self, Limits},
    minds::{CompletedTrip, Goal, Target, WaitReason},
    run::{Run, first_difference},
    spatial::Opening,
    *,
};

fn errands(limit: Option<u8>, next_open: u64) -> Draft {
    let mut d = Draft::from_json(include_str!("data/score.json")).unwrap();
    let mut policy = d.history.assertions.iter().find(|claim| claim.id == 10).unwrap().clone();
    policy.id = 13;
    policy.subject = 10;
    policy.property = "personal travel".into();
    policy.value = "Use recent completed journeys to estimate time".into();
    d.history.assertions.push(policy);
    d.signals.clear();
    d.objects.clear();
    d.agreements.clear();
    d.objectives.truncate(1);
    d.objectives[0].start = 10;
    d.objectives[0].end = 15;
    d.space.required.clear();
    d.space.links.truncate(3);
    let links = &mut d.space.links;
    links[0].ticks = 3;
    links[1].ticks = 3;
    links[1].openings = Some(vec![Opening { opens: 5, closes: 8 }, Opening { opens: next_open, closes: 130 }]);
    links[2].to = 1;
    links[2].ticks = 1;
    let role = &mut d.cast[0];
    role.offer = None;
    role.travel_memory = limit.map(|n| TravelMemory { journeys: n.try_into().unwrap(), evidence: vec![13] });
    let goal = |id, priority, target| Goal {
        id,
        topic: 50,
        opens: 10,
        before: 15,
        estimated_ticks: 3,
        priority,
        targets: vec![Target { value: 2, target }],
        evidence: vec![10],
    };
    role.goals = vec![goal(4, 9, 2), goal(5, 1, 3)];
    d
}

fn control(manual: bool) -> Frame {
    Frame { control: vec![Control { actor: 10, manual }], ..Default::default() }
}

fn order(order: Order) -> Frame {
    Frame { orders: vec![order], ..Default::default() }
}

// First reach 2 at tick 8, take the return link at 9 and arrive
// back at 1 at tick 10. Only the time of the request changes.
fn back(d: &Draft, began: u64) -> Run<Package> {
    let mut r = Run::new(1, compile(d).unwrap());
    for tick in 0..=10 {
        let mut frame = if tick == 0 { control(true) } else { Frame::default() };
        if tick == began {
            frame.orders.push(Order::travel(10, 2));
        } else if tick == 9 {
            frame.orders.push(Order::travel(10, 1));
        }
        r.advance(frame).unwrap();
    }
    assert_eq!(role_view(&r, 10).unwrap().at, Some(1));
    r
}

#[test]
fn the_same_arrivals_allow_different_choices_after_a_longer_wait() {
    for next in [9, 16] {
        let d = errands(Some(2), next);
        let mut slow = back(&d, 0);
        let mut fast = back(&d, 5);
        let a = role_briefing(&slow, 10).unwrap();
        let b = role_briefing(&fast, 10).unwrap();
        assert_eq!(a.claims, b.claims);
        assert_eq!(a.goals[1], b.goals[1]);
        assert_eq!((a.goals[0].estimated_ticks, a.goals[0].response), (8, Err(WaitReason::TooLate)));
        assert_eq!((b.goals[0].estimated_ticks, b.goals[0].response), (3, Ok(2)));
        assert!(!can_pursue(&slow, 10, 2, 4));
        assert!(can_pursue(&fast, 10, 2, 4));
        assert_eq!(role_briefing(&slow, 20), role_briefing(&fast, 20));
        for (r, goal) in [(&mut slow, 5), (&mut fast, 4)] {
            let receipt = &r.advance(control(false)).unwrap().receipt;
            assert_eq!(receipt.attempts[0].goal, Some(goal));
            let estimates = &receipt.forecasts[&10];
            assert_eq!(estimates.len(), 1);
            assert_eq!(estimates[0].reports, [1]);
            assert_eq!(estimates[0].goal, 4);
            let began = if goal == 5 { 0 } else { 5 };
            assert_eq!(estimates[0].samples, [CompletedTrip { actor: 10, from: 1, to: 2, began, arrived: 8 }]);
            let support = explain(r, Cause::Attempt { actor: 10, tick: 11 }).unwrap();
            let cause = Cause::TravelEstimate { actor: 10, tick: 11, goal: 4 };
            assert_eq!(support.steps[&cause].assertions, [10, 13]);
            assert!(support.steps.contains_key(&Cause::Attempt { actor: 10, tick: began }));
            simulate_until(r, 16).unwrap();
        }
        assert!(matches!(diagnose(&slow, 100).unwrap().outcome.status, mission::Status::Met { tick: 14, .. }));
        assert_eq!(diagnose(&fast, 100).unwrap().outcome.status, mission::Status::Expired);
        let arrival = fast.commits().nth(11).unwrap().receipt.attempts[0].result.as_ref().unwrap().arrival;
        assert_eq!(arrival, next.max(11) + 3);
    }
}

#[test]
fn a_controller_can_still_take_the_trip_but_cannot_claim_an_unsupported_goal() {
    let mut r = back(&errands(Some(2), 9), 0);
    let denied = &r.advance(order(Order::pursue(10, 2, 4))).unwrap().receipt;
    assert_eq!(denied.attempts[0].result, Err(Refusal::UnsupportedGoal));
    assert_eq!(denied.forecasts[&10][0].estimated_ticks, 8);
    let free = &r.advance(order(Order::travel(10, 2))).unwrap().receipt;
    assert!(free.attempts[0].result.is_ok());
    assert!(free.forecasts.is_empty());
    assert_eq!(r.state().unfinished(10, 4), Some(true));
}

#[test]
fn only_completed_journeys_count_and_old_inputs_and_archives_remain_distinct() {
    let original = errands(None, 16);
    assert!(!serde_json::to_string(&original).unwrap().contains("travel_memory"));
    let mut reference = back(&original, 0);
    let mut forget = back(&errands(Some(1), 16), 0);
    for r in [&mut reference, &mut forget] {
        r.advance(control(false)).unwrap();
        simulate_until(r, 20).unwrap();
    }
    assert_eq!(first_difference(reference.commits(), forget.commits()), None);

    let d = errands(Some(8), 16);
    let mut r = back(&d, 0);
    r.advance(control(false)).unwrap();
    simulate_until(&mut r, 20).unwrap();
    // Fork before any arrival using the original prefix.
    let alternative =
        branch_at(&r, 2, 3, "wait elsewhere", order(Order::travel(10, 1).instead_of_wait(0)), Continuation::Resubmit)
            .unwrap();
    let alternative =
        branch_at(&alternative, 5, 4, "ask again", order(Order::travel(10, 2)), Continuation::Resubmit).unwrap();
    let at = &alternative.commits().nth(11).unwrap().receipt;
    assert_eq!(at.attempts[0].goal, Some(4));
    assert_eq!(at.forecasts[&10][0].samples[0].began, 5);
    assert_eq!(at.forecasts[&10][0].samples.len(), 1);
    assert_eq!(r.commits().nth(11).unwrap().receipt.attempts[0].goal, Some(5));

    let limits = Limits { bytes: 1 << 20, ticks: 20 };
    let mut run = Run::new(1, r.model().clone());
    for n in 0..=20 {
        let saved = archive::save(&run).unwrap();
        assert!(matches!(archive::load(reference.model().clone(), &saved, limits), Err(archive::Error::WrongBuild)));
        let restored = archive::load(r.model().clone(), &saved, limits).unwrap();
        assert_eq!(restored.state(), run.state());
        let mut follow = restored.fork_writer(6, "same instructions").unwrap();
        for entry in r.commits().skip(n) {
            follow.advance(entry.input.clone()).unwrap();
        }
        assert_eq!(first_difference(r.commits(), follow.commits()), None);
        if let Some(entry) = r.commits().nth(n) {
            run.advance(entry.input.clone()).unwrap();
        }
    }
}

#[test]
fn personal_travel_needs_supported_policy_and_a_bounded_window() {
    let mut d = errands(Some(8), 9);
    assert_eq!(compile(&d).unwrap().program().dependencies()["cast[10].travel_memory"], [13]);
    let mut json = serde_json::to_value(&d).unwrap();
    for n in [0, 256] {
        json["cast"][0]["travel_memory"]["journeys"] = n.into();
        assert!(serde_json::from_value::<Draft>(json.clone()).is_err());
    }
    for evidence in [vec![], vec![999]] {
        d.cast[0].travel_memory.as_mut().unwrap().evidence = evidence;
        assert!(compile(&d).unwrap_err().to_string().contains("travel_memory"));
    }
    d.cast[0].goals.clear();
    assert!(compile(&d).unwrap_err().to_string().contains("travel_memory"));
}

#[test]
fn two_people_with_the_same_goal_do_not_share_waits() {
    let mut d = errands(Some(6), 16);
    let mut member = d.cast[0].clone();
    member.policy.actor = 20;
    d.cast[1] = member;
    d.memories[1].observation.value = 2;
    let mut r = Run::new(1, compile(&d).unwrap());
    for tick in 0..=10 {
        let mut frame = Frame::default();
        for (actor, start) in [(10, 0), (20, 5)] {
            if tick == 0 {
                frame.control.push(Control { actor, manual: true });
            }
            if tick == start {
                frame.orders.push(Order::travel(actor, 2));
            } else if tick == 9 {
                frame.orders.push(Order::travel(actor, 1));
            }
        }
        r.advance(frame).unwrap();
    }
    for (actor, ticks) in [(10, 8), (20, 3)] {
        assert_eq!(role_briefing(&r, actor).unwrap().goals[0].estimated_ticks, ticks);
    }
    let control = [20, 10].map(|actor| Control { actor, manual: false }).to_vec();
    r.advance(Frame { control, ..Default::default() }).unwrap();
    let result = &r.commits().next_back().unwrap().receipt;
    let actions: Vec<_> = result.attempts.iter().map(|a| (a.order.actor, a.order.target)).collect();
    assert_eq!(actions, [(10, 3), (20, 2)]);
    for actor in [10, 20] {
        assert_eq!(result.forecasts[&actor][0].samples[0].actor, actor);
        let audit = explain(&r, Cause::Attempt { tick: 11, actor }).unwrap();
        assert!(audit.steps.keys().all(|c| !matches!(c, Cause::Attempt {actor: other, ..} if *other != actor)));
    }
}
