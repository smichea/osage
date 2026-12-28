// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

use osage_scenario::{
    run::{Run, first_difference},
    *,
};

fn manuscript() -> Draft {
    let mut d = Draft::from_json(include_str!("data/verse.json")).unwrap();
    // The listener must wait one more tick for the lender to be ready.
    d.agreements[0].start = 6;
    d
}

fn start(d: &Draft) -> Run<Package> {
    Run::new(1, compile(d).unwrap())
}

fn events(r: &Run<Package>) -> Vec<(u64, u64, u64)> {
    r.commits().flat_map(|c| &c.receipt.events).map(|e| (e.tick, e.actor, e.verb)).collect()
}

#[test]
fn the_recipient_can_accept_a_standing_offer_and_only_that_retires_the_goal() {
    let d = manuscript();
    let mut r = start(&d);
    let initial = r.checkpoint();
    simulate_until(&mut r, 6).unwrap();
    assert_eq!(events(&r), [(5, 10, 1), (5, 10, 2)]);
    assert_eq!(r.state().holder(77), Some(10));
    assert_eq!(r.state().outstanding(10), Some(Cause::Event(2)));
    assert_eq!(r.state().unfinished(10, 2), Some(true));
    let pending = r.checkpoint();
    simulate_until(&mut r, 8).unwrap();
    assert_eq!(events(&r), [(5, 10, 1), (5, 10, 2), (6, 50, 3)]);
    assert_eq!(r.state().holder(77), Some(50));
    assert_eq!(r.state().outstanding(10), None);
    assert_eq!(r.state().unfinished(10, 2), Some(false));
    assert_eq!(r.state().unfinished(10, 1), Some(true));
    let proof = explain(&r, Cause::Event(3)).unwrap();
    assert_eq!(proof.steps[&Cause::Event(3)].parents, [Cause::Event(2)]);
    assert_eq!(proof.steps[&Cause::Event(2)].tick, 5);
    assert_eq!(r.restore(&pending, 8).unwrap().state(), r.state());
    for cut in 0..=r.cut() {
        let replay = r.restore(&initial, cut).unwrap();
        let mut continuation = replay.fork_writer(3, "Replay the rest.").unwrap();
        simulate_until(&mut continuation, 8).unwrap();
        assert_eq!(first_difference(r.commits(), continuation.commits()), None);
        assert_eq!(continuation.state(), r.state());
    }
    let mut immediate = d.clone();
    immediate.cast[0].offer.as_mut().unwrap().goal = None;
    let mut old = start(&immediate);
    simulate_until(&mut old, 8).unwrap();
    assert_eq!(events(&old), [(5, 10, 1), (5, 10, 2)]);
    assert_eq!(old.state().holder(77), Some(10));
    assert_eq!(old.commits().nth(5).unwrap().receipt.failed_exchanges, [(10, Refusal::Declined)]);
}

#[test]
fn a_reader_and_the_lender_sharing_a_location_cannot_turn_a_visit_into_an_automatic_return() {
    let mut d = manuscript();
    d.agreements[0].start = 0;
    d.space.people[4].at = 2;
    let mut r = start(&d);
    simulate_until(&mut r, 8).unwrap();
    let other = branch_at(
        &r,
        1,
        2,
        "Follow one attribution",
        Frame { changes: vec![Change { signal: 5, adjustment: Adjustment::Miss }], ..Frame::default() },
        Continuation::Autonomous,
    )
    .unwrap();
    assert_eq!(events(&other), [(5, 10, 1)]);
    assert_eq!(other.state().holder(77), Some(10));
    assert_eq!(other.state().unfinished(10, 1), Some(false));
    assert_eq!(other.state().unfinished(10, 2), Some(true));
    assert_eq!(r.state().unfinished(10, 2), Some(true));
    assert_eq!(r.commits().nth(5).unwrap().receipt.failed_exchanges, [(10, Refusal::NoRecipient)]);
}

#[test]
fn starting_together_requires_no_fake_journey_and_repeated_wakes_do_not_duplicate_the_offer() {
    let mut d = manuscript();
    d.space.people[0].at = 4;
    d.cast[0].goals[1].estimated_ticks = 0;
    d.cast[0].goals[0].before = 6;
    let mut r = start(&d);
    simulate_until(&mut r, 8).unwrap();
    assert_eq!(events(&r), [(3, 10, 2), (6, 50, 3)]);
    let trace = explain(&r, Cause::Event(1)).unwrap();
    assert_eq!(trace.steps[&Cause::Event(1)].parents, [Cause::Attempt { tick: 3, actor: 10 }]);
    assert_eq!(r.state().holder(77), Some(50));
    assert_eq!(r.state().unfinished(10, 2), Some(false));
}

#[test]
fn either_person_leaving_cancels_the_contact_before_acceptance() {
    for (actor, i, why) in [(10, 0, Refusal::Withdrawal), (50, 4, Refusal::NoRecipient)] {
        let mut d = manuscript();
        d.cast[i].mobile = true;
        d.cast[i].playable = true;
        d.space.links.push(spatial::Link {
            clearance: None,
            id: 5,
            from: 4,
            to: 2,
            ticks: 1,
            opens: 0,
            closes: 8,
            openings: None,
            pass: None,
            passage: None,
            evidence: vec![10],
        });
        let mut r = start(&d);
        simulate_until(&mut r, 8).unwrap();
        let other = branch_at(
            &r,
            6,
            2,
            "Walk away before any transfer",
            Frame {
                control: vec![Control { actor, manual: true }],
                orders: vec![Order::travel(actor, 2)],
                ..Frame::default()
            },
            Continuation::Resubmit,
        )
        .unwrap();
        assert_eq!(other.commits().nth(6).unwrap().receipt.failed_exchanges, [(10, why)]);
        assert_eq!(other.state().outstanding(10), None);
        assert_eq!(other.state().holder(77), Some(10));
        assert_eq!(other.state().unfinished(10, 2), Some(true));
        assert_eq!(r.state().holder(77), Some(50));
    }
}

#[test]
fn incompatible_commitments_are_rejected_and_an_unaccepted_offer_expires() {
    let mut d = manuscript();
    d.cast[0].offer.as_mut().unwrap().goal = Some(97);
    assert!(matches!(compile(&d),Err(BuildError::Invalid{path,..}) if path.starts_with("cast")));
    d.cast[0].offer.as_mut().unwrap().goal = Some(2);
    d.agreements[0].start = 7;
    d.agreements[0].end = 8;
    let mut r = start(&d);
    simulate_until(&mut r, 8).unwrap();
    assert_eq!(events(&r), [(5, 10, 1), (5, 10, 2)]);
    assert_eq!(r.commits().nth(6).unwrap().receipt.failed_exchanges, [(10, Refusal::OfferExpired)]);
    assert_eq!(r.state().outstanding(10), None);
    assert_eq!(r.state().holder(77), Some(10));
    assert_eq!(r.state().unfinished(10, 2), Some(true));
}

fn act(order: Order) -> Frame {
    Frame { control: vec![Control { actor: order.actor, manual: true }], orders: vec![order], ..Frame::default() }
}

#[test]
fn the_same_trip_can_be_a_visit_or_a_players_deliberate_return() {
    let mut d = manuscript();
    d.cast[0].playable = true;
    // The autonomous listener would prefer to investigate the attribution.
    d.memories[1].observation.value = 701;
    let mut autonomous = start(&d);
    let initial = autonomous.checkpoint();
    simulate_until(&mut autonomous, 8).unwrap();
    let chosen = &autonomous.commits().nth(3).unwrap().receipt.attempts[0];
    assert_eq!(chosen.goal, Some(1));
    assert_eq!(chosen.player_result(), None);
    let free = Order::travel(10, 4);
    let purpose = Order::pursue(10, 4, 2);
    let mut runs = Vec::new();
    for order in [free, purpose] {
        let run =
            branch_at(&autonomous, 3, 2, "Choose a different errand", act(order), Continuation::Resubmit).unwrap();
        let attempt = &run.commits().nth(3).unwrap().receipt.attempts[0];
        assert_eq!(attempt.player_result(), Some(Ok(())));
        assert_eq!(attempt.order, order);
        assert_eq!(attempt.goal, order.pursue);
        assert_eq!(attempt.proposal.as_ref().map(|p| p.evidence.clone()), order.pursue.map(|_| vec![3]));
        for cut in 0..=run.cut() {
            let origin = if cut < run.branch().unwrap().after { &autonomous } else { &run };
            let at = origin.restore(&initial, cut).unwrap();
            let bytes = archive::save(&at).unwrap();
            let recovered =
                archive::load(run.model().clone(), &bytes, archive::Limits { bytes: bytes.len(), ticks: 8 }).unwrap();
            assert_eq!(first_difference(at.commits(), recovered.commits()), None);
            assert_eq!(at.state(), recovered.state());
        }
        runs.push(run);
    }
    assert_eq!(events(&runs[0]), [(5, 10, 1)]);
    assert_eq!(runs[0].state().holder(77), Some(10));
    assert_eq!(runs[0].state().unfinished(10, 2), Some(true));
    assert_eq!(events(&runs[1]), [(5, 10, 1), (5, 10, 2), (6, 50, 3)]);
    assert_eq!(runs[1].state().holder(77), Some(50));
    assert_eq!(runs[1].state().unfinished(10, 2), Some(false));
    let reason = explain(&runs[1], Cause::Event(3)).unwrap();
    assert!(reason.steps.contains_key(&Cause::Observation(3)));
    assert!(!reason.steps.contains_key(&Cause::Observation(4)));
    assert_eq!(serde_json::to_string(&free).unwrap(), r#"{"actor":10,"target":4}"#);
    assert_eq!(serde_json::to_string(&purpose).unwrap(), r#"{"actor":10,"target":4,"pursue":2}"#);
}

#[test]
fn an_order_to_return_a_book_here_has_no_arrival_and_can_lose_contact() {
    for lender in [4, 2] {
        let mut d = manuscript();
        d.cast[0].playable = true;
        d.space.people[0].at = 4;
        d.space.people[4].at = lender;
        d.cast[0].goals[1].estimated_ticks = 0;
        let mut r = start(&d);
        simulate_until(&mut r, 3).unwrap();
        let attempted = &r.advance(act(Order::pursue(10, 4, 2))).unwrap().receipt.attempts[0];
        assert_eq!(attempted.result, Err(Refusal::AlreadyThere));
        assert_eq!(attempted.player_result(), Some(Ok(())));
        simulate_until(&mut r, 6).unwrap();
        assert_eq!(r.state().holder(77), Some(10));
        assert_eq!(r.state().unfinished(10, 2), Some(true));
        simulate_until(&mut r, 8).unwrap();
        if lender == 4 {
            assert_eq!(events(&r), [(3, 10, 2), (6, 50, 3)]);
            assert_eq!(r.state().holder(77), Some(50));
            assert_eq!(r.state().unfinished(10, 2), Some(false));
        } else {
            assert!(events(&r).is_empty());
            assert_eq!(r.commits().nth(3).unwrap().receipt.failed_exchanges, [(10, Refusal::NoRecipient)]);
            assert_eq!(r.state().holder(77), Some(10));
            assert_eq!(r.state().unfinished(10, 2), Some(true));
        }
    }
}

#[test]
fn a_player_cannot_retire_a_goal_by_guessing_an_id_or_travelling_to_the_wrong_place() {
    for (tick, target, goal) in [(2, 4, 2), (3, 2, 1), (3, 4, 99), (3, 1, 2), (3, 2, 2), (5, 4, 2)] {
        let mut d = manuscript();
        d.cast[0].playable = true;
        let mut r = start(&d);
        r.advance(Frame { control: vec![Control { actor: 10, manual: true }], ..Frame::default() }).unwrap();
        simulate_until(&mut r, tick).unwrap();
        let receipt =
            &r.advance(Frame { orders: vec![Order::pursue(10, target, goal)], ..Frame::default() }).unwrap().receipt;
        assert_eq!(receipt.attempts.len(), 1);
        let attempt = &receipt.attempts[0];
        assert_eq!(attempt.player_result(), Some(Err(Refusal::UnsupportedGoal)));
        assert_eq!(attempt.goal, None);
        assert_eq!(attempt.proposal, None);
        simulate_until(&mut r, 8).unwrap();
        assert!(events(&r).is_empty());
        assert_eq!(r.state().unfinished(10, 1), Some(true));
        assert_eq!(r.state().unfinished(10, 2), Some(true));
        assert_eq!(r.state().holder(77), Some(10));
    }
}
