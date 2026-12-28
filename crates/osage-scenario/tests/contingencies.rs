// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

#[path = "contingencies/feedback.rs"]
mod feedback;

use osage_scenario::{
    archive::{self, Limits},
    minds::{
        Contingency, Goal,
        GoalOutcome::{self, Met, Missed},
        Target,
    },
    run::{Run, first_difference},
    *,
};

fn follow(goal: u64, when: GoalOutcome) -> Contingency {
    Contingency { goal, after: 2, when, evidence: vec![11] }
}

// Return copy 77 before 8, then go to desk 2 if returned and 3 otherwise.
// The only evidence naming a destination is the listener's own memory.
fn workshop(consent: u64) -> Draft {
    let mut d = Draft::from_json(include_str!("data/verse.json")).unwrap();
    let mut policy = d.history.assertions[0].clone();
    policy.id = 11;
    policy.subject = 10;
    policy.property = "next errand".into();
    policy.value = "After the appointment go to desk 2 with empty hands or desk 3 with the copy".into();
    d.history.assertions.push(policy);
    d.duration = 16;
    d.signals.clear();
    for p in &mut d.space.people {
        p.leaves = d.duration;
    }
    for link in &mut d.space.links {
        link.closes = d.duration;
    }
    for to in [2, 3] {
        d.space.links.push(spatial::Link { id: 4 + to, from: 4, to, ..d.space.links[0].clone() });
    }
    d.agreements[0].start = consent;
    d.agreements[0].end = d.duration;
    let role = &mut d.cast[0];
    role.playable = true;
    role.offer.as_mut().unwrap().wait_for_recipient =
        Some(WaitForRecipient { protect_higher_priority: false, evidence: vec![11] });
    let parent = Goal { before: 8, ..role.goals[1].clone() };
    let next = |id, target| Goal {
        id,
        opens: 0,
        before: 15,
        priority: 12,
        targets: vec![Target { value: 4, target }],
        ..parent.clone()
    };
    role.goals = vec![next(1, 2), next(3, 3), parent];
    role.contingencies = vec![follow(1, Met), follow(3, Missed)];
    d
}

fn start(d: &Draft) -> Run<Package> {
    Run::new(1, compile(d).unwrap())
}

fn finish(d: &Draft) -> Run<Package> {
    let mut r = start(d);
    simulate_until(&mut r, d.duration).unwrap();
    r
}

fn visits(r: &Run<Package>) -> Vec<(u64, u64)> {
    r.commits().flat_map(|c| &c.receipt.events).filter(|e| e.verb == 1).map(|e| (e.tick, e.place)).collect()
}

fn results(r: &Run<Package>) -> Vec<(u64, u64, GoalOutcome, Vec<u64>)> {
    r.commits()
        .flat_map(|c| {
            c.receipt.resolutions.iter().map(|(actor, res)| {
                assert_eq!(*actor, 10);
                (c.stamp.tick, res.goal, res.outcome, res.activated.clone())
            })
        })
        .collect()
}

fn result(goal: u64) -> Cause {
    Cause::GoalResult { actor: 10, goal }
}

#[test]
fn the_same_person_can_choose_both_follow_ups_but_a_fixed_destination_cannot() {
    let mut scores = [0; 3];
    let mut cases = 0;
    for consent in 5..=10 {
        for entry in [0, 5, consent] {
            for walk in 1..=4 {
                let mut d = workshop(consent);
                d.space.people[4].enters = entry;
                for link in &mut d.space.links[3..] {
                    link.ticks = walk;
                }
                let success = consent < 8;
                let tick = consent.min(7);
                let (goal, target, status) = if success { (1, 2, Met) } else { (3, 3, Missed) };
                let planned = finish(&d);
                assert_eq!(visits(&planned), [(5, 4), (tick + 1 + walk, target)]);
                assert_eq!(results(&planned), [(tick, 2, status, vec![goal]), (tick + 1 + walk, goal, Met, vec![])]);
                assert_eq!(planned.state().holder(77), Some(if success { 50 } else { 10 }));
                assert_eq!(planned.state().unfinished(10, 2), Some(!success));
                assert_eq!(planned.state().unfinished(10, 4 - goal), None);
                let proof = explain(&planned, result(goal)).unwrap();
                assert!(proof.steps[&Cause::Attempt { actor: 10, tick: tick + 1 }].parents.contains(&result(2)));
                assert!(proof.steps[&Cause::Attempt { actor: 10, tick: tick + 1 }].assertions.contains(&11));
                assert!(proof.steps.contains_key(&Cause::Observation(3)));
                if success {
                    let accept = planned.commits().flat_map(|c| &c.receipt.events).find(|e| e.verb == 3).unwrap();
                    assert_eq!(proof.steps[&result(2)].parents, [Cause::Event(accept.id)]);
                }
                scores[2] += 1;
                // Both fixed policies wait until the appointment closes,
                // leaving ample time to reach either of the same two desks.
                for (i, chosen) in [1, 3].into_iter().enumerate() {
                    let mut fixed = d.clone();
                    let role = &mut fixed.cast[0];
                    role.contingencies.clear();
                    role.goals.retain(|g| g.id == 2 || g.id == chosen);
                    role.goals.iter_mut().find(|g| g.id == chosen).unwrap().opens = 8;
                    let r = finish(&fixed);
                    assert_eq!(r.state().holder(77), planned.state().holder(77));
                    assert_eq!(visits(&r)[1].0, 8 + walk);
                    scores[i] += usize::from(visits(&r)[1].1 == target);
                }
                cases += 1;
            }
        }
    }
    eprintln!("{cases} meetings · fixed 2 / fixed 3 / conditional · correct visits {scores:?}");
    assert_eq!(scores, [36, 36, 72]);
}

#[test]
fn expiry_can_precede_arrival_but_cannot_rewrite_the_trip() {
    for travel in 3..=7 {
        let mut d = workshop(7);
        d.cast[0].offer = None;
        d.cast[0].travel_memory = Some(TravelMemory { journeys: 4.try_into().unwrap(), evidence: vec![10] });
        d.agreements.clear();
        d.space.links[2].ticks = travel;
        let arrival = 3 + travel;
        let mut r = start(&d);
        simulate_until(&mut r, 8).unwrap();
        let status = if arrival < 8 { Met } else { Missed };
        assert_eq!(r.state().goal_outcome(10, 2), Some(status));
        if arrival >= 8 {
            assert!(visits(&r).is_empty());
            let proof = explain(&r, result(2)).unwrap();
            assert_eq!(proof.steps[&result(2)].parents, [Cause::Attempt { tick: 3, actor: 10 }]);
        }
        simulate_until(&mut r, d.duration).unwrap();
        assert_eq!(r.state().unfinished(10, 2), Some(arrival >= 8));
        assert_eq!(visits(&r), [(arrival, 4), (arrival + 3, if arrival < 8 { 2 } else { 3 })]);
        assert_eq!(results(&r).len(), 2);
        // Unlinked location goals retain the original retirement contract.
        d.cast[0].contingencies.clear();
        d.cast[0].goals.retain(|g| g.id == 2);
        let old = finish(&d);
        assert!(results(&old).is_empty());
        assert_eq!(old.state().unfinished(10, 2), Some(false));
        assert_eq!(visits(&old), [(arrival, 4)]);
    }
}

fn manual(value: bool) -> Frame {
    Frame { control: vec![Control { actor: 10, manual: value }], ..Frame::default() }
}

#[test]
fn the_controller_cannot_select_a_future_branch_and_control_never_freezes_time() {
    let d = workshop(7);
    let mut r = start(&d);
    simulate_until(&mut r, 3).unwrap();
    assert!(role_briefing(&r, 10).unwrap().goals.is_empty());
    let guess = Frame { orders: vec![Order::pursue(10, 3, 3)], ..manual(true) };
    let rejected = &r.advance(guess).unwrap().receipt;
    assert_eq!(rejected.attempts[0].result, Err(Refusal::UnsupportedGoal));
    assert!(rejected.resolutions.is_empty());
    assert_eq!(role_briefing(&r, 10).unwrap().goals.iter().map(|g| g.id).collect::<Vec<_>>(), [2]);
    simulate_until(&mut r, 9).unwrap();
    assert_eq!(role_briefing(&r, 10).unwrap().goals.iter().map(|g| g.id).collect::<Vec<_>>(), [3]);
    assert!(visits(&r).is_empty());
    let mut other = branch_at(&r, 4, 2, "resume early", manual(false), Continuation::Resubmit).unwrap();
    simulate_until(&mut other, d.duration).unwrap();
    let guess = Frame { orders: vec![Order::pursue(10, 2, 1)], ..Frame::default() };
    assert_eq!(r.advance(guess).unwrap().receipt.attempts[0].result, Err(Refusal::UnsupportedGoal));
    r.advance(manual(false)).unwrap();
    simulate_until(&mut r, d.duration).unwrap();
    assert_eq!(visits(&r), [(12, 3)]);
    // The later player order cannot be reused after giving control back.
    assert!(branch_at(&r, 4, 3, "stale order", manual(false), Continuation::Resubmit).is_err());
    assert_eq!(other.state().goal_outcome(10, 2), Some(Met));
    assert_eq!(other.state().holder(77), Some(50));
    assert_eq!(visits(&other), [(6, 4), (10, 2)]);
    assert_eq!(r.state().goal_outcome(10, 2), Some(Missed));
}

#[test]
fn the_deadline_does_not_discard_a_late_travellers_learning() {
    let mut d = workshop(7);
    d.cast[0].offer = None;
    d.agreements.clear();
    d.cast[0].travel_memory = Some(TravelMemory { journeys: 2.try_into().unwrap(), evidence: vec![11] });
    d.space.links[2].ticks = 5;
    d.space.links.push(spatial::Link { id: 8, from: 4, to: 1, ticks: 1, ..d.space.links[0].clone() });
    let person = &mut d.cast[0];
    person.goals[1].targets[0].target = 1;
    person.goals.push(Goal { id: 4, opens: 0, before: 15, ..person.goals[2].clone() });
    person.contingencies.push(Contingency { after: 3, ..follow(4, Met) });
    let r = finish(&d);
    assert_eq!(visits(&r), [(8, 4), (10, 1)]);
    assert_eq!(results(&r), [(7, 2, Missed, vec![3]), (10, 3, Met, vec![4]), (14, 4, Missed, vec![])]);
    let at = &r.commits().nth(11).unwrap().receipt;
    assert_eq!(at.waiting, [(10, 4, minds::WaitReason::TooLate)]);
    let estimate = &at.forecasts[&10][0];
    assert_eq!((estimate.floor, estimate.estimated_ticks), (2, 5));
    assert_eq!((estimate.samples[0].began, estimate.samples[0].arrived), (3, 8));
    let proof = explain(&r, Cause::TravelEstimate { actor: 10, goal: 4, tick: 11 }).unwrap();
    assert!(proof.steps.contains_key(&result(3)));
    assert!(proof.steps.contains_key(&result(2)));
    assert!(proof.steps.contains_key(&Cause::Attempt { actor: 10, tick: 3 }));
}

#[test]
fn an_on_site_decision_unlocks_a_search_only_on_the_next_tick() {
    let mut d = workshop(7);
    d.cast[0].offer = None;
    d.agreements.clear();
    let role = &mut d.cast[0];
    role.goals[2].targets = vec![Target { value: 4, target: 1 }];
    role.goals[0].topic = 77;
    role.goals[0].targets.clear();
    role.goals[1].topic = 78;
    role.goals[1].targets.clear();
    for (id, topic, goal, target) in [(7, 77, 1, 2), (8, 78, 3, 3)] {
        d.looks.push(Look {
            id,
            actor: 10,
            target,
            subject: None,
            tick: 0,
            search: Some(Search { before: 12, goal: Some(goal) }),
            radius_cm: 500,
            topic,
            revision: 1,
            evidence: vec![10],
        });
    }
    let r = finish(&d);
    assert_eq!(visits(&r), [(6, 2)]);
    let sights: Vec<_> = r.commits().flat_map(|c| c.receipt.sights.iter().map(|s| (c.stamp.tick, s.id))).collect();
    assert_eq!(sights, [(4, 7)]);
    assert_eq!(results(&r), [(3, 2, Met, vec![1]), (6, 1, Met, vec![])]);
    let proof = explain(&r, result(1)).unwrap();
    assert_eq!(proof.steps[&result(2)].parents, [Cause::Attempt { actor: 10, tick: 3 }]);
    assert_eq!(proof.steps[&Cause::Observation(7)].parents, [result(2)]);
}

#[test]
fn refusal_does_not_activate_a_branch_and_dormant_clocks_cannot_retry_a_path() {
    let mut d = workshop(7);
    d.space.links[2].closes = 3;
    let r = finish(&d);
    assert_eq!(r.commits().nth(3).unwrap().receipt.attempts[0].result, Err(Refusal::NoPath));
    assert_eq!(results(&r), [(7, 2, Missed, vec![3]), (10, 3, Met, vec![])]);
    d.cast[0].goals[0].opens = 4;
    d.cast[0].goals[0].before = 7;
    let other = finish(&d);
    assert_eq!(first_difference(r.commits(), other.commits()), None);
    assert_eq!(r.commits().flat_map(|c| &c.receipt.attempts).count(), 2);
}

#[test]
fn approval_and_restore_cover_the_selected_condition_and_each_outcome() {
    let limits = Limits { bytes: 1 << 20, ticks: 16 };
    for consent in [7, 8] {
        let d = workshop(consent);
        let reference = finish(&d);
        assert_eq!(reference.model().dependencies()["cast[10].contingencies[1]"], [11]);
        let mut swapped = d.clone();
        swapped.cast[0].contingencies[0].when = Missed;
        let different = compile(&swapped).unwrap();
        let mut run = start(&d);
        for n in 0..=d.duration as usize {
            let bytes = archive::save(&run).unwrap();
            assert!(matches!(archive::load(different.clone(), &bytes, limits), Err(archive::Error::WrongBuild)));
            let recovered = archive::load(run.model().clone(), &bytes, limits).unwrap();
            assert_eq!(recovered.state(), run.state());
            let mut future = recovered.fork_writer(3, "continue").unwrap();
            simulate_until(&mut future, d.duration).unwrap();
            assert_eq!(first_difference(reference.commits(), future.commits()), None);
            if n < d.duration as usize {
                run.advance(Frame::default()).unwrap();
            }
        }
        let mut reversed = d.clone();
        reversed.cast[0].goals.reverse();
        reversed.cast[0].contingencies.reverse();
        reversed.cast.reverse();
        assert_eq!(first_difference(reference.commits(), finish(&reversed).commits()), None);
        for basis in [vec![], vec![9999]] {
            let mut broken = d.clone();
            broken.cast[0].contingencies[0].evidence = basis;
            assert!(compile(&broken).unwrap_err().to_string().contains("contingencies"));
        }
    }
}

#[test]
fn the_reader_hears_a_question_only_after_the_copy_was_returned() {
    for consent in [7, 8] {
        let mut d = workshop(consent);
        let source = Draft::from_json(include_str!("data/verse.json")).unwrap();
        d.cast[0].goals[0].topic = 50;
        d.cast[0].goals[0].targets = source.cast[0].goals[0].targets.clone();
        d.space.people[1].at = 4;
        let mut answer = source.signals[0].clone();
        answer.dispatch = 9;
        answer.inquiry = Some(Inquiry {
            wait: false,
            opens: 0,
            delay: 1,
            medium: Medium::Together,
            goal: Some(1),
            evidence: vec![10],
        });
        d.signals.push(answer);
        let r = finish(&d);
        let asked: Vec<_> = r.commits().filter(|c| !c.receipt.asking.is_empty()).map(|c| c.stamp.tick).collect();
        let pages = project_perceptions(&r, &[(20, 0..16), (30, 0..16)].into()).unwrap();
        assert!(pages[&30].is_empty());
        if consent == 7 {
            assert_eq!(asked, [8]);
            assert_eq!(pages[&20], [Perception::Question { tick: 9, asker: 10, topic: 50 }]);
            assert_eq!(visits(&r), [(5, 4), (12, 2)]);
            let proof = explain(&r, result(1)).unwrap();
            assert_eq!(proof.steps[&Cause::Question(4)].parents, [result(2)]);
            assert!(proof.steps[&Cause::Question(4)].assertions.contains(&11));
            assert_eq!(proof.steps[&Cause::Observation(4)].tick, 10);
        } else {
            assert!(asked.is_empty() && pages[&20].is_empty());
            assert!(explain(&r, Cause::Question(4)).is_none());
            assert_eq!(visits(&r), [(5, 4), (10, 3)]);
        }
    }
}

#[test]
fn an_authors_shorter_scoring_window_cannot_change_a_personal_outcome() {
    let mut d = workshop(7);
    d.objectives.push(Objective {
        id: 2,
        start: 0,
        end: 7,
        actor: Some(50),
        recipient: Some(10),
        object: Some(77),
        place: Some(4),
        verb: 3,
        after: vec![],
    });
    let expired = finish(&d);
    d.objectives[0].end = 8;
    let met = finish(&d);
    assert_eq!(diagnose(&expired, 2).unwrap().outcome.status, mission::Status::Expired);
    assert!(matches!(diagnose(&met, 2).unwrap().outcome.status, mission::Status::Met { tick: 7, .. }));
    assert_eq!(expired.state().goal_outcome(10, 2), Some(Met));
    assert_eq!(results(&expired), results(&met));
    assert_eq!(visits(&expired), visits(&met));
    for (a, b) in expired.commits().zip(met.commits()) {
        assert_eq!(a.receipt.attempts, b.receipt.attempts);
        assert_eq!(a.receipt.events, b.receipt.events);
    }
}
