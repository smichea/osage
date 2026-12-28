// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

use osage_scenario::{
    minds::Belief,
    mission::Status,
    run::{Run, RunError, first_difference},
    spatial::Entity,
    *,
};

fn draft() -> Draft {
    Draft::from_json(include_str!("data/score.json")).unwrap()
}
type HistoryRun = Run<Package>;

fn advance_to(run: &mut HistoryRun, stop: u64) {
    while run.state().next_tick() < stop {
        run.advance(Frame::default()).unwrap();
    }
}

fn last(run: &HistoryRun) -> &Receipt {
    &run.commits().next_back().unwrap().receipt
}

fn intervention(adjustment: Adjustment) -> Frame {
    Frame { changes: vec![Change { signal: 3, adjustment }], ..Default::default() }
}

fn full_run(draft: &Draft) -> HistoryRun {
    let mut run = Run::new(1, compile(draft).unwrap());
    advance_to(&mut run, draft.duration);
    run
}

#[test]
fn delay_is_a_new_cause_not_a_scripted_result() {
    let mut base = Run::new(1, compile(&draft()).unwrap());
    let start = base.checkpoint();
    advance_to(&mut base, 39);
    assert_eq!(base.state().belief(10, 50), Some(Belief::Known(2)));
    assert_eq!(base.state().belief(20, 50), Some(Belief::Known(3)));
    assert_eq!(base.state().belief(30, 50), Some(Belief::Unknown));
    advance_to(&mut base, 130);
    assert_eq!(base.state().holder(77), Some(30));
    assert_eq!(last(&base).outcomes[2].status, Status::Met { event: 3, tick: 110 });
    assert_eq!(heard_by(&base, 30).count(), 0);
    let at = base.restore(&start, 39).unwrap();
    let mut delayed = at.fork(2, "late report", intervention(Adjustment::Delay { extra: 10 })).unwrap();
    advance_to(&mut delayed, 130);
    assert_eq!(first_difference(base.commits(), delayed.commits()).unwrap().index, 39);
    assert_eq!(delayed.branch().unwrap().after, 39);
    let change = first_difference(heard_by(&base, 10), heard_by(&delayed, 10)).unwrap();
    assert_eq!(change.left.unwrap().report.delivered, 40);
    assert_eq!(change.right.unwrap().report.delivered, 50);
    assert_eq!(last(&delayed).outcomes[1].status, Status::Met { event: 2, tick: 120 });
    assert_eq!(last(&delayed).outcomes[2].status, Status::Expired);
    assert_eq!(delayed.state().holder(77), Some(30));
    assert_eq!(delayed.commits().flat_map(|c| &c.receipt.events).last().unwrap().tick, 120);
    for (id, adjustment) in [(3, Adjustment::Ignore), (4, Adjustment::Miss)] {
        let mut branch = at.fork(id, "no admission", intervention(adjustment)).unwrap();
        advance_to(&mut branch, 130);
        assert!(branch.commits().all(|c| c.receipt.events.is_empty()));
        assert_eq!(branch.state().holder(77), Some(10));
        assert_eq!(branch.state().belief(10, 50), Some(Belief::Known(2)));
        if adjustment == Adjustment::Ignore {
            assert_eq!(heard_by(&branch, 10).next().unwrap().reception, Reception::Ignored);
        } else {
            assert_eq!(heard_by(&branch, 10).count(), 0);
            assert_eq!(branch.commits().nth(40).unwrap().receipt.missed, [3]);
        }
    }
    assert_eq!(last(&base).outcomes[2].status, Status::Met { event: 3, tick: 110 });
}

#[test]
fn validate_before_starting_and_expose_each_dependency() {
    let package = compile(&draft()).unwrap();
    assert_eq!(package.space().links().len(), 3);
    assert_eq!(package.space().excluded()[&Entity::Anchor(4)], [3]);
    assert_eq!(package.space().witnesses().values().next().unwrap().arrival, 110);
    assert_eq!(package.dependencies()["memories[2]"], [10, 12]);
    let report = package.report();
    assert!(report.contains("Chosen over [11]"));
    for assertion in package.slice().selected.values() {
        assert!(report.contains(&format!("#{} ", assertion.id)));
        if let Some(reason) = &assertion.rationale {
            assert!(report.contains(reason));
        }
        if let Some(source) = &assertion.source {
            assert!(report.contains(&source.locator));
        }
    }
    let mut d = draft();
    d.brief.choice.as_mut().unwrap().selected = 1;
    assert!(matches!(compile(&d), Err(BuildError::Unresolved(_))));
    d.brief.choice = None;
    assert!(matches!(compile(&d), Err(BuildError::Unresolved(_))));
    let mut d = draft();
    d.history.choices.clear();
    assert!(matches!(compile(&d), Err(BuildError::History(_))));
    let mut d = draft();
    d.history.date.day = Some(0);
    assert!(matches!(compile(&d), Err(BuildError::History(_))));
    let mut d = draft();
    d.history.assertions[3].approved = false;
    assert!(compile(&d).unwrap_err().to_string().contains("unapproved invention"));
    let mut d = draft();
    d.space.links[0].pass = Some(8);
    assert!(matches!(compile(&d), Err(BuildError::Space(spatial::BuildError::ImpossibleTrip(_)))));
    let mut d = draft();
    d.memories[0].evidence = vec![11];
    assert!(compile(&d).unwrap_err().to_string().contains("memories[1]"));
}

#[test]
fn restore_every_cut_with_private_memory_and_pending_work() {
    let mut live = Run::new(1, compile(&draft()).unwrap());
    let mut cuts = vec![live.checkpoint()];
    for _ in 0..130 {
        live.advance(Frame::default()).unwrap();
        cuts.push(live.checkpoint());
    }
    for (i, saved) in cuts.iter().enumerate() {
        let prefix = live.restore(&cuts[0], i).unwrap();
        let resumed = live.restore(saved, i).unwrap();
        assert_eq!(prefix.state(), resumed.state());
        let end = live.restore(saved, live.cut()).unwrap();
        assert_eq!(end.state(), live.state());
        assert_eq!(first_difference(end.commits(), live.commits()), None);
    }
    let mut other = draft();
    other.space.people[2].at = 2;
    let rebuilt = full_run(&other);
    assert!(matches!(rebuilt.restore(&cuts[0], 0), Err(RunError::WrongModel)));
    assert_eq!(live.commits().nth(40).unwrap().receipt.attempts, rebuilt.commits().nth(40).unwrap().receipt.attempts);
    assert_eq!(rebuilt.state().holder(77), Some(10));
    assert_eq!(rebuilt.commits().nth(110).unwrap().receipt.failed_exchanges, [(10, Refusal::NoRecipient)]);
}

fn player(target: u64) -> Frame {
    Frame {
        control: vec![Control { actor: 10, manual: true }],
        orders: vec![Order::travel(10, target)],
        ..Default::default()
    }
}

#[test]
fn gate_wait_keeps_the_actor_visible_and_able_to_listen() {
    let mut d = draft();
    for link in &mut d.space.links {
        if link.from == 1 {
            link.opens = 45;
        }
    }
    let mut run = Run::new(1, compile(&d).unwrap());
    run.advance(player(3)).unwrap();
    for t in 0..130 {
        simulate_until(&mut run, t + 1).unwrap();
        let expected = match t {
            0..45 => Some(1),
            45..115 => None,
            _ => Some(3),
        };
        assert_eq!(role_view(&run, 10).unwrap().at, expected, "tick {t}");
    }
    assert_eq!(heard_by(&run, 10).count(), 1);
    assert_eq!(run.state().holder(77), Some(30));
}

#[test]
fn a_wait_at_an_intermediate_anchor_is_not_time_in_transit() {
    let mut d = draft();
    d.space.links[0].pass = Some(8);
    d.space.links[2].opens = 40;
    d.space.required.clear();
    d.space.people[1].at = 2;
    let mut run = Run::new(1, compile(&d).unwrap());
    run.advance(player(3)).unwrap();
    for t in 0..130 {
        simulate_until(&mut run, t + 1).unwrap();
        let expected = match t {
            15..40 => Some(2),
            115.. => Some(3),
            _ => None,
        };
        assert_eq!(role_view(&run, 10).unwrap().at, expected, "tick {t}");
    }
    assert_eq!(heard_by(&run, 10).count(), 1);
}

#[test]
fn a_current_report_can_be_reconsidered_after_a_trip() {
    let mut d = draft();
    d.space.links[2].ticks = 74;
    let mut run = Run::new(1, compile(&d).unwrap());
    simulate_until(&mut run, 39).unwrap();
    run.advance(player(2)).unwrap();
    assert!(role_view(&run, 10).unwrap().manual);
    run.advance(Frame { control: vec![Control { actor: 10, manual: false }], ..Default::default() }).unwrap();
    simulate_until(&mut run, 130).unwrap();
    let choice = run.commits().nth(55).unwrap();
    assert_eq!(choice.receipt.attempts.len(), 1);
    let intent = choice.receipt.attempts[0].proposal.as_ref().unwrap();
    assert_eq!((intent.target, intent.reason), (3, minds::Reason::Memory));
    assert_eq!(intent.evidence, [3]);
    assert_eq!(run.state().holder(77), Some(30));
}

#[test]
fn a_stay_does_not_count_as_an_arrival() {
    let mut run = Run::new(1, compile(&draft()).unwrap());
    for _ in 0..2 {
        run.advance(player(1)).unwrap();
        assert!(last(&run).attempts[0].result.is_err());
        assert!(last(&run).events.is_empty());
    }
}

#[test]
fn incompatible_acceptance_partner_has_no_producer() {
    let mut d = draft();
    d.objectives[2].recipient = Some(20);
    assert!(matches!(compile(&d), Err(BuildError::Mission(_))));
    d.objectives[2].recipient = None;
    assert!(compile(&d).is_ok());
    d.objectives[0].object = Some(77);
    assert!(matches!(compile(&d), Err(BuildError::Mission(_))));
}

#[test]
fn the_receipt_explains_the_selected_cause_chain_only() {
    use Cause::*;
    let mut live = Run::new(1, compile(&draft()).unwrap());
    simulate_until(&mut live, 39).unwrap();
    let mut late = live.fork(2, "late", intervention(Adjustment::Delay { extra: 10 })).unwrap();
    simulate_until(&mut live, 110).unwrap();
    assert!(explain(&live, Objective(102)).is_none());
    simulate_until(&mut live, 130).unwrap();
    simulate_until(&mut late, 130).unwrap();
    let proof = explain(&live, Objective(102)).unwrap();
    let attempt = Attempt { tick: 40, actor: 10 };
    assert_eq!(proof.steps[&Objective(102)].parents, [Event(3), Objective(101)]);
    assert_eq!(proof.steps[&Event(3)].parents, [Event(2)]);
    assert_eq!(proof.steps[&Event(2)].parents, [Event(1)]);
    assert_eq!(proof.steps[&Event(1)].parents, [attempt]);
    assert_eq!(proof.steps[&attempt].parents, [Observation(3)]);
    assert_eq!(proof.steps[&Observation(3)].parents, [Dispatch(3)]);
    assert_eq!(proof.steps[&Dispatch(3)].parents, [Observation(2)]);
    assert_eq!(proof.steps[&Observation(2)].assertions, [10, 12]);
    assert!(!proof.steps.contains_key(&Observation(1)));
    assert!(explain(&late, Objective(102)).is_none());
    assert_eq!(explain(&late, Event(3)).unwrap().steps[&Event(3)].tick, 120);
    let comparison = compare(&live, &late).unwrap();
    assert_eq!(comparison.shared_commits, 39);
    assert_eq!(comparison.changed_objectives, [102]);
    assert_eq!(comparison.first_outcome_difference.unwrap().left.unwrap().objective, 100);
    assert_eq!(comparison.first_heard.unwrap().right.unwrap().report.delivered, 50);
    assert_eq!(comparison.first_event.unwrap().right.unwrap().tick, 120);
}

#[test]
fn a_declined_return_offer_cannot_prove_acceptance() {
    let mut d = draft();
    d.space.people[0].at = 3;
    d.space.people[2].at = 1;
    d.space.required.clear();
    d.cast[2].mobile = true;
    d.cast[2].playable = true;
    d.cast[2].offer = Some(Offer { goal: None, wait_for_recipient: None, object: 77, recipient: 10, verb: 3 });
    d.objects[0].held_by = 30;
    d.objectives[2].after.clear();
    assert!(matches!(compile(&d), Err(BuildError::Invalid { reason, .. }) if reason.contains("return offer")));
    d.cast[2].offer.as_mut().unwrap().verb = 4;
    let mut run = Run::new(1, compile(&d).unwrap());
    advance_to(&mut run, 35);
    run.advance(Frame {
        control: vec![Control { actor: 30, manual: true }],
        orders: vec![Order::travel(30, 3)],
        ..Default::default()
    })
    .unwrap();
    advance_to(&mut run, 130);
    assert_eq!(run.commits().nth(105).unwrap().receipt.failed_exchanges, [(30, Refusal::Declined)]);
    assert_eq!(last(&run).outcomes[2].status, Status::Expired);
    assert_eq!(run.state().holder(77), Some(30));
}

#[test]
fn diagnose_only_sealed_facts_even_if_a_late_acceptance_changes_custody() {
    use mission::{Miss, Timing};
    let mut base = Run::new(1, compile(&draft()).unwrap());
    assert!(diagnose(&base, 102).is_err());
    advance_to(&mut base, 39);
    let mut delayed = base.fork(2, "late", intervention(Adjustment::Delay { extra: 10 })).unwrap();
    let mut missed = base.fork(3, "unheard", intervention(Adjustment::Miss)).unwrap();
    advance_to(&mut base, 130);
    assert_eq!(diagnose(&base, 102).unwrap().outcome.status, Status::Met { event: 3, tick: 110 });
    assert!(diagnose(&base, 999).is_err());
    advance_to(&mut delayed, 120);
    let pending = diagnose(&delayed, 102).unwrap();
    assert!(pending.candidates.is_empty());
    assert_eq!(pending.unmet, [101]);
    assert_eq!(pending.outcome, last(&delayed).outcomes[2]);
    advance_to(&mut delayed, 121);
    let late = diagnose(&delayed, 102).unwrap();
    assert_eq!(late.candidates, [Miss { event: 3, tick: 120, timing: Timing::Late, missing: vec![] }]);
    assert!(late.unmet.is_empty());
    assert_eq!(late.outcome.status, Status::Expired);
    assert!(explain(&delayed, Cause::Objective(102)).is_none());
    assert!(explain(&delayed, Cause::Event(3)).is_some());
    let bytes = archive::save(&delayed).unwrap();
    let loaded =
        archive::load(compile(&draft()).unwrap(), &bytes, archive::Limits { bytes: bytes.len(), ticks: 121 }).unwrap();
    assert_eq!(diagnose(&loaded, 102).unwrap(), late);
    let mut fake = last(&delayed).events[2].clone();
    fake.actor = 20;
    assert!(delayed.model().program().diagnose(102, &[fake], 120).is_err());
    advance_to(&mut missed, 130);
    let silent = diagnose(&missed, 102).unwrap();
    assert!(silent.candidates.is_empty());
    assert_eq!(silent.unmet, [101]);
}

#[test]
fn a_controlled_trip_cannot_discard_a_later_unhandled_report() {
    let mut d = draft();
    d.space.links[2].ticks = 74;
    let mut run = Run::new(1, compile(&d).unwrap());
    simulate_until(&mut run, 39).unwrap();
    run.advance(player(2)).unwrap();
    run.advance(Frame::default()).unwrap();
    assert_eq!(run.state().belief(10, 50), Some(Belief::Known(3)));
    assert!(last(&run).attempts.is_empty());
    run.advance(Frame { control: vec![Control { actor: 10, manual: false }], ..Frame::default() }).unwrap();
    simulate_until(&mut run, 130).unwrap();
    let choices = &run.commits().nth(55).unwrap().receipt.attempts;
    assert_eq!(choices.len(), 1);
    let intent = choices[0].proposal.as_ref().unwrap();
    assert_eq!((intent.reason, intent.target), (minds::Reason::Memory, 3));
    assert_eq!(intent.evidence, [3]);
    assert_eq!(run.state().holder(77), Some(30));
}

#[test]
fn a_satisfied_position_can_release_another_goal_without_fabricating_an_arrival() {
    let mut d = draft();
    d.cast[0].goals = [1, 3]
        .into_iter()
        .enumerate()
        .map(|(i, target)| minds::Goal {
            id: i as u64 + 1,
            priority: 10 - i as u64,
            opens: 0,
            before: 130,
            estimated_ticks: 1,
            topic: 50,
            targets: vec![minds::Target { value: 2, target }],
            evidence: vec![10],
        })
        .collect();
    let mut r = Run::new(1, compile(&d).unwrap());
    r.advance(Frame::default()).unwrap();
    assert_eq!(last(&r).attempts[0].result, Err(Refusal::AlreadyThere));
    assert!(last(&r).events.is_empty());
    r.advance(Frame::default()).unwrap();
    assert_eq!(last(&r).attempts.len(), 1);
    assert_eq!(last(&r).attempts[0].goal, Some(2));
    assert_eq!(last(&r).attempts[0].order.target, 3);
}

#[test]
fn the_players_response_handles_the_current_report_without_auto_retry() {
    let mut run = Run::new(1, compile(&draft()).unwrap());
    simulate_until(&mut run, 40).unwrap();
    // The correction now names 3. A deliberate trip to 2 supersedes
    // the automatic response without altering the underlying belief.
    run.advance(player(2)).unwrap();
    assert_eq!(run.state().belief(10, 50), Some(Belief::Known(3)));
    run.advance(Frame { control: vec![Control { actor: 10, manual: false }], ..Frame::default() }).unwrap();
    simulate_until(&mut run, 130).unwrap();
    assert_eq!(run.commits().flat_map(|c| &c.receipt.attempts).count(), 1);
    assert_eq!(role_view(&run, 10).unwrap().at, Some(2));
    assert_eq!(run.state().holder(77), Some(10));
}
