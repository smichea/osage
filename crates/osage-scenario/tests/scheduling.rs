// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

use osage_scenario::{
    Control, Draft, Frame, Order, compile,
    minds::{Belief, WaitReason},
    run::{Run, first_difference},
    simulate_until,
};

fn two_travellers() -> Draft {
    let mut d = Draft::from_json(include_str!("data/score.json")).unwrap();
    d.agreements.clear();
    d.signals.clear();
    d.objectives.clear();
    d.cast[0].offer = None;
    d.cast[1].mobile = true;
    d.cast[1].playable = true;
    d
}

#[test]
fn the_actor_id_breaks_an_arrival_tie_regardless_of_departure_time() {
    let mut run = Run::new(1, compile(&two_travellers()).unwrap());
    run.advance(Frame {
        control: vec![Control { actor: 20, manual: true }, Control { actor: 10, manual: true }],
        orders: vec![Order::travel(20, 3)],
        ..Default::default()
    })
    .unwrap();
    simulate_until(&mut run, 55).unwrap();
    let before = run.checkpoint();
    let mut other = run.fork(2, "do not depart", Frame::default()).unwrap();
    run.advance(Frame { orders: vec![Order::travel(10, 2)], ..Default::default() }).unwrap();
    simulate_until(&mut run, 71).unwrap();
    simulate_until(&mut other, 71).unwrap();
    let events = &run.commits().next_back().unwrap().receipt.events;
    assert_eq!(events.iter().map(|e| (e.tick, e.actor)).collect::<Vec<_>>(), [(70, 10), (70, 20)]);
    assert_eq!(other.commits().next_back().unwrap().receipt.events.len(), 1);
    assert_eq!(first_difference(run.commits(), other.commits()).unwrap().index, 55);
    assert_eq!(run.restore(&before, 71).unwrap().state(), run.state());
    assert_eq!(other.restore(&before, 71).unwrap().state(), other.state());
}

#[test]
fn expiry_can_end_a_dispute_without_a_new_message() {
    let mut d = two_travellers();
    d.cast[0].policy.trusted.push(10);
    d.cast[0].goals = serde_json::from_str(
        r#"[{"id": 5, "topic": 50, "priority": 1, "opens": 0, "before": 90, "estimated_ticks": 10, "evidence":[10]}]"#,
    )
    .unwrap();
    let mut contrary = d.memories[0].clone();
    contrary.observation.id = 4;
    contrary.observation.source = 10;
    contrary.observation.value = 3;
    contrary.observation.expires = Some(6);
    d.memories.push(contrary);
    let mut run = Run::new(1, compile(&d).unwrap());
    simulate_until(&mut run, 6).unwrap();
    assert_eq!(run.state().belief(10, 50), Some(Belief::Conflict));
    assert_eq!(run.commits().next().unwrap().receipt.waiting, [(10, 5, WaitReason::Conflict)]);
    let at = run.checkpoint();
    let result = run.advance(Frame::default()).unwrap();
    assert_eq!(result.receipt.attempts[0].order, Order::travel(10, 2));
    assert_eq!(run.state().belief(10, 50), Some(Belief::Known(2)));
    assert_eq!(run.restore(&at, 7).unwrap().state(), run.state());
}

fn move_together(d: &Draft) -> Run<osage_scenario::Package> {
    let mut run = Run::new(1, compile(d).unwrap());
    run.advance(Frame {
        control: vec![Control { actor: 20, manual: true }, Control { actor: 10, manual: true }],
        orders: vec![Order::travel(20, 3), Order::travel(10, 3)],
        ..Default::default()
    })
    .unwrap();
    simulate_until(&mut run, 70).unwrap();
    let checkpoint = run.checkpoint();
    run.advance(Frame::default()).unwrap();
    let restored = run.restore(&checkpoint, 71).unwrap();
    assert_eq!(restored.state(), run.state());
    run
}

#[test]
fn no_arrival_in_the_same_movement_phase_is_strictly_earlier() {
    use osage_scenario::{
        diagnose,
        mission::{Objective, Status},
    };
    for [first, second] in [[10, 20], [20, 10]] {
        let mut d = two_travellers();
        let start = Objective {
            id: 1,
            start: 0,
            end: 71,
            after: vec![],
            verb: 1,
            actor: Some(first),
            recipient: None,
            object: None,
            place: Some(3),
        };
        let next = Objective { id: 2, after: vec![1], actor: Some(second), ..start.clone() };
        d.objectives = vec![start, next];
        let mut run = move_together(&d);
        let diagnosis = diagnose(&run, 2).unwrap();
        assert_eq!(diagnosis.candidates.len(), 1, "first actor {first}");
        assert_eq!(diagnosis.candidates[0].missing, [1]);
        assert!(diagnosis.unmet.is_empty());
        assert_eq!(diagnosis.outcome.status, Status::Expired);
        assert!(matches!(diagnose(&run, 1).unwrap().outcome.status, Status::Met { tick: 70, .. }));
        simulate_until(&mut run, d.duration).unwrap();
        assert_eq!(diagnose(&run, 2).unwrap(), diagnosis);
    }
}

#[test]
fn closing_an_interior_window_expires_only_unmet_goals_after_the_last_witness() {
    use osage_scenario::{
        diagnose,
        mission::{Objective, Status},
    };
    let mut d = two_travellers();
    let first = Objective {
        id: 1,
        start: 70,
        end: 71,
        after: vec![],
        verb: 1,
        actor: Some(10),
        recipient: None,
        object: None,
        place: Some(3),
    };
    d.objectives = vec![first.clone(), Objective { id: 2, place: Some(2), ..first }];
    let run = move_together(&d);
    let at = |i| &run.commits().nth(i).unwrap().receipt.outcomes;
    assert!(at(69).iter().all(|o| o.status == Status::Pending));
    assert!(matches!(at(70)[0].status, Status::Met { tick: 70, .. }));
    assert_eq!(at(70)[1].status, Status::Expired);
    assert_eq!(diagnose(&run, 2).unwrap().outcome, at(70)[1]);
}

#[test]
fn simultaneous_offers_and_acceptances_follow_movement_in_two_separate_phases() {
    use osage_scenario::{diagnose, mission::Status};
    let mut d = Draft::from_json(include_str!("data/score.json")).unwrap();
    d.signals.clear();
    d.cast[1].playable = true;
    d.cast[1].mobile = true;
    let mut peer = d.cast[0].offer.clone().unwrap();
    peer.object = 78;
    d.cast[1].offer = Some(peer);
    let mut other = d.objects[0].clone();
    other.held_by = 20;
    other.id = 78;
    d.objects.push(other);
    let rule = &mut d.agreements[0];
    rule.start = 70;
    let mut second = rule.clone();
    second.from = 20;
    second.object = 78;
    d.agreements.push(second);
    // Peer offers cannot follow one another. Each can follow an arrival.
    let mut next = d.objectives[1].clone();
    next.actor = Some(20);
    next.object = Some(78);
    next.id = 103;
    next.after = vec![101];
    d.objectives.push(next);
    let mut next = d.objectives[2].clone();
    next.id = 104;
    next.object = Some(78);
    next.recipient = Some(20);
    next.after = vec![102];
    d.objectives.push(next.clone());
    next.id = 105;
    next.after = vec![101];
    d.objectives.push(next);
    let run = move_together(&d);
    let receipt = &run.commits().next_back().unwrap().receipt;
    assert_eq!(
        receipt.events.iter().map(|e| (e.verb, e.first_id())).collect::<Vec<_>>(),
        [(1, 1), (1, 1), (2, 3), (2, 3), (3, 5), (3, 5)]
    );
    assert_eq!(run.state().holder(77), Some(30));
    assert_eq!(run.state().holder(78), Some(30));
    for id in [100, 101, 102, 105] {
        assert!(matches!(diagnose(&run, id).unwrap().outcome.status, Status::Met { tick: 70, .. }));
    }
    for (id, missing) in [(103, 101), (104, 102)] {
        let report = diagnose(&run, id).unwrap();
        assert_eq!(report.outcome.status, Status::Pending);
        assert_eq!(report.candidates[0].missing, [missing]);
    }
}
