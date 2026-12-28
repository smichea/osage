// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

use super::*;
use minds::LastChance;

fn appointment(before: u64) -> Draft {
    let mut d = workshop();
    d.cast[0].offer.as_mut().unwrap().wait_for_recipient.as_mut().unwrap().protect_higher_priority = true;
    d.cast[0].goals[0].before = before;
    d.signals.truncate(1);
    d.signals[0].delay = 6;
    d.objectives.push(Objective {
        id: 10,
        verb: 1,
        actor: Some(10),
        recipient: None,
        object: None,
        place: Some(2),
        start: 7,
        end: before,
        after: vec![],
    });
    d
}

fn enter(d: &mut Draft, tick: u64, consent: u64) {
    d.space.people[4].at = 4;
    d.space.people[4].enters = tick;
    d.agreements[0].start = consent;
}

fn finish(d: &Draft) -> Run<Package> {
    let mut r = start(d);
    simulate_until(&mut r, d.duration).unwrap();
    r
}

fn met(r: &Run<Package>, objective: u64) -> bool {
    matches!(diagnose(r, objective).unwrap().outcome.status, Status::Met { .. })
}

// The same report reaches the listener at 7. Immediate preemption
// is a supported order at that instant, before either meeting stage.
fn immediate(d: &Draft) -> Run<Package> {
    let mut r = start(d);
    simulate_until(&mut r, 7).unwrap();
    r.advance(send(Order::pursue(10, 2, 1))).unwrap();
    assert_eq!(r.commits().next_back().unwrap().receipt.attempts[0].player_result(), Some(Ok(())));
    r.advance(Frame { control: vec![Control { actor: 10, manual: false }], ..Frame::default() }).unwrap();
    simulate_until(&mut r, d.duration).unwrap();
    r
}

#[test]
fn compare_fixed_wait_immediate_preemption_and_latest_feasible_start() {
    let mut successes = [[0usize; 3]; 3];
    let mut cases = 0;
    for before in 10..=16 {
        for entry in 6..=11 {
            for consent in entry..=11 {
                let mut d = appointment(before);
                enter(&mut d, entry, consent);
                // Enumerate every timely start from the first report.
                // Movement decisions precede contact on the same tick.
                let last = (7..before).rfind(|t| t + 2 < before).unwrap();
                let guarded = finish(&d);
                assert!(met(&guarded, 10));
                assert_eq!(met(&guarded, 9), consent < last);
                let mut base = d.clone();
                base.cast[0].offer.as_mut().unwrap().wait_for_recipient.as_mut().unwrap().protect_higher_priority =
                    false;
                assert!(!serde_json::to_string(&base).unwrap().contains("protect_higher_priority"));
                for (counts, r) in successes.iter_mut().zip([finish(&base), immediate(&d), guarded]) {
                    let important = met(&r, 10);
                    let meeting = met(&r, 9);
                    counts[0] += usize::from(important);
                    counts[1] += usize::from(meeting);
                    counts[2] += usize::from(important && meeting);
                }
                cases += 1;
            }
        }
    }
    eprintln!("{cases} meetings, priority / return / both for fixed, immediate and protected {successes:?}");
    assert_eq!(successes[2][0], successes[1][0]);
    assert!(successes[2][0] > successes[0][0]);
    assert!(successes[2][2] > successes[0][2].max(successes[1][2]));
}

#[test]
fn both_meeting_stages_link_the_last_chance_to_the_report_and_obligation() {
    for entry in [6, 9, 10] {
        let mut d = appointment(12);
        enter(&mut d, entry, 10);
        let r = finish(&d);
        let action = Cause::Attempt { actor: 10, tick: 9 };
        let trigger = if entry == 6 { Cause::Event(2) } else { Cause::WaitForRecipient { actor: 10, tick: 5 } };
        let at = &r.commits().nth(9).unwrap().receipt;
        assert_eq!(
            at.interruptions[&10],
            PriorityChange {
                meeting: trigger,
                commitment: 2,
                urgent: 1,
                estimated_ticks: 2,
                reason: LastChance::Deadline,
            }
        );
        assert_eq!(at.failed_exchanges, [(10, Refusal::Withdrawal)]);
        assert_eq!(events(&r, 1), [5, 11]);
        assert_eq!(events(&r, 2), if entry == 6 { vec![6] } else { vec![] });
        let proof = explain(&r, Cause::Objective(10)).unwrap();
        assert!(proof.steps[&action].parents.contains(&trigger));
        assert!(proof.steps[&action].parents.contains(&Cause::Observation(4)));
        assert!(proof.steps[&action].assertions.contains(&11));
        assert!(proof.steps.contains_key(&Cause::Observation(3)));
        assert_eq!(r.state().holder(77), Some(10));
    }
}

#[test]
fn a_hidden_slow_route_can_defeat_the_estimate_and_a_refusal_preserves_contact() {
    let mut slow = appointment(12);
    enter(&mut slow, 10, 10);
    slow.space.links[3].ticks = 4;
    let r = finish(&slow);
    assert_eq!(events(&r, 1), [5, 13]);
    assert!(!met(&r, 9) && !met(&r, 10));
    assert!(met(&immediate(&slow), 10));
    for entry in [6, 10] {
        let mut d = appointment(12);
        enter(&mut d, entry, 10);
        d.space.links[3].closes = 8;
        let denied = finish(&d);
        let at = &denied.commits().nth(9).unwrap().receipt;
        assert_eq!(at.attempts[0].result, Err(Refusal::NoPath));
        assert!(at.failed_exchanges.is_empty());
        assert_eq!(events(&denied, 3), [10]);
        assert!(met(&denied, 9));
        if entry == 10 {
            let other = &r.commits().nth(9).unwrap().receipt;
            assert_eq!(at.interruptions, other.interruptions);
            assert_eq!(at.attempts[0].proposal, other.attempts[0].proposal);
        }
    }
}

fn promised(before: u64, expires: Option<u64>) -> Draft {
    let mut d = appointment(before);
    d.signals.clear();
    d.cast[0].goals[0].opens = 6;
    let mut memory = d.memories[2].clone();
    memory.observation = Observation { id: 8, topic: 50, value: 701, expires, ..memory.observation };
    d.memories.push(memory);
    d
}

#[test]
fn the_last_supported_departure_can_precede_the_deadline_and_a_renewal_can_cancel_it() {
    let mut d = promised(14, Some(8));
    enter(&mut d, 9, 9);
    let expired = finish(&d);
    let change = expired.commits().nth(7).unwrap().receipt.interruptions[&10];
    assert_eq!(change.reason, LastChance::Evidence);
    assert_eq!(events(&expired, 1), [5, 9]);
    assert!(met(&expired, 10) && !met(&expired, 9));
    // A dispatch is visible to the author at 1. Only a delivery can
    // change the listener's input and the choice to interrupt.
    let first_input = |other: &Run<Package>, tick| {
        assert_eq!(first_difference(other.commits(), expired.commits()).unwrap().index, 1);
        let mut a = Run::new(1, other.model().clone());
        let mut b = Run::new(1, expired.model().clone());
        for t in 0..=tick {
            let one = a.advance(Frame::default()).unwrap();
            let two = b.advance(Frame::default()).unwrap();
            let (mut x, mut y) = (Vec::new(), Vec::new());
            one.receipt.append_perceptions(10, &mut x);
            two.receipt.append_perceptions(10, &mut y);
            assert_eq!(x != y, t == tick);
            if t < tick {
                assert_eq!(one.receipt.attempts, two.receipt.attempts);
                assert_eq!(one.receipt.interruptions, two.receipt.interruptions);
                assert_eq!(role_view(&a, 10), role_view(&b, 10));
                assert_eq!(role_briefing(&a, 10), role_briefing(&b, 10));
            }
        }
    };
    d.signals.push(appointment(14).signals.remove(0));
    let renewed = finish(&d);
    first_input(&renewed, 7);
    assert!(renewed.commits().all(|c| c.receipt.interruptions.is_empty()));
    assert_eq!(events(&renewed, 1), [5, 12]);
    assert!(met(&renewed, 9) && met(&renewed, 10));
    // The same renewal a tick later cannot erase the earlier choice.
    d.signals[0].delay += 1;
    let late = finish(&d);
    first_input(&late, 8);
    assert_eq!(events(&late, 1), events(&expired, 1));
    assert_eq!(late.commits().nth(7).unwrap().receipt.interruptions[&10], change);
}

#[test]
fn a_tie_a_dispute_or_missing_independent_support_never_interrupts_the_commitment() {
    for case in 0..4 {
        let mut d = promised(12, None);
        enter(&mut d, 10, 10);
        match case {
            0 => d.cast[0].goals[0].priority = 5,
            1 => d.cast[0].goals[0].priority = 4,
            2 => {
                let mut other = d.memories[3].clone();
                other.observation = Observation { id: 9, value: 702, source: 20, ..other.observation };
                d.memories.push(other);
            }
            _ => d.cast[0].requirements = vec![minds::Requirement { goal: 1, minimum: 2 }],
        }
        let r = finish(&d);
        assert!(r.commits().all(|c| c.receipt.interruptions.is_empty()));
        assert!(met(&r, 9) && !met(&r, 10));
    }
}

fn control(manual: bool) -> Frame {
    Frame { control: vec![Control { actor: 10, manual }], ..Frame::default() }
}

#[test]
fn a_player_can_keep_waiting_or_return_control_at_the_last_opportunity() {
    let mut d = appointment(12);
    enter(&mut d, 10, 10);
    let r = finish(&d);
    let manual = branch_at(&r, 8, 2, "keep waiting", control(true), Continuation::Resubmit).unwrap();
    assert!(met(&manual, 9) && !met(&manual, 10));
    let release = branch_at(&manual, 9, 3, "release now", control(false), Continuation::Resubmit).unwrap();
    assert_eq!(events(&release, 1), events(&r, 1));
    assert!(met(&release, 10) && !met(&release, 9));
    let late = branch_at(&manual, 10, 4, "release later", control(false), Continuation::Resubmit).unwrap();
    assert!(met(&late, 9) && !met(&late, 10));
    assert!(late.commits().all(|c| c.receipt.interruptions.is_empty()));
}

fn experienced(limit: u8) -> Run<Package> {
    let mut d = promised(16, None);
    d.space.people[0].at = 4;
    d.space.links[3].opens = 3;
    d.space.links.push(spatial::Link { id: 6, from: 2, to: 4, ticks: 1, ..d.space.links[0].clone() });
    d.cast[0].goals[1].before = 14;
    d.cast[0].goals[1].estimated_ticks = 0;
    d.cast[0].travel_memory = Some(TravelMemory { journeys: limit.try_into().unwrap(), evidence: vec![10] });
    let mut r = start(&d);
    r.advance(send(Order::travel(10, 2))).unwrap();
    simulate_until(&mut r, 6).unwrap();
    r.advance(send(Order::travel(10, 4))).unwrap();
    simulate_until(&mut r, 8).unwrap();
    r.advance(send(Order::pursue(10, 4, 2))).unwrap();
    assert_eq!(r.state().awaiting_recipient(10).unwrap().began, 8);
    r.advance(control(false)).unwrap();
    simulate_until(&mut r, d.duration).unwrap();
    r
}

#[test]
fn a_remembered_queue_advances_the_alarm_and_each_replay_cut_reconstructs_it() {
    let r = experienced(2);
    let forgot = experienced(1);
    assert_eq!(events(&r, 1), [5, 7, 12]);
    assert_eq!(events(&forgot, 1), [5, 7, 15]);
    for (run, tick, estimate) in [(&r, 10, 5), (&forgot, 13, 2)] {
        let review = run.commits().nth(tick).unwrap().receipt.interruptions[&10];
        assert_eq!(review.estimated_ticks, estimate);
        assert_eq!(review.reason, LastChance::Deadline);
        assert!(met(run, 10));
    }
    let proof = explain(&r, Cause::Objective(10)).unwrap();
    assert!(proof.steps.contains_key(&Cause::TravelEstimate { actor: 10, goal: 1, tick: 10 }));
    assert!(proof.steps.contains_key(&Cause::Attempt { actor: 10, tick: 0 }));
    let limits = Limits { bytes: 1 << 20, ticks: 18 };
    let mut prefix = Run::new(1, r.model().clone());
    for cut in 0..=r.cut() {
        let bytes = archive::save(&prefix).unwrap();
        let recovered = archive::load(r.model().clone(), &bytes, limits).unwrap();
        assert_eq!(prefix.state(), recovered.state());
        assert!(matches!(archive::load(forgot.model().clone(), &bytes, limits), Err(archive::Error::WrongBuild)));
        let mut replay = recovered.fork_writer(3, "repeat").unwrap();
        for entry in r.commits().skip(cut) {
            replay.advance(entry.input.clone()).unwrap();
        }
        assert_eq!(first_difference(r.commits(), replay.commits()), None);
        assert_eq!(r.state(), replay.state());
        if let Some(entry) = r.commits().nth(cut) {
            prefix.advance(entry.input.clone()).unwrap();
        }
    }
}

#[test]
fn committing_to_a_later_crossing_withdraws_but_a_local_choice_keeps_contact() {
    for entry in [6, 10] {
        let mut d = appointment(12);
        enter(&mut d, entry, 10);
        d.space.links[3].opens = 11;
        let mut r = start(&d);
        simulate_until(&mut r, 10).unwrap();
        let decision = &r.commits().next_back().unwrap().receipt;
        assert_eq!(decision.attempts[0].result.as_ref().unwrap().crossings[0].depart, 11);
        assert_eq!(decision.failed_exchanges, [(10, Refusal::Withdrawal)]);
        assert_eq!(r.state().awaiting_recipient(10), None);
        assert_eq!(r.state().outstanding(10), None);
        simulate_until(&mut r, d.duration).unwrap();
        assert_eq!(events(&r, 1), [5, 13]);
        assert!(events(&r, 3).is_empty());
        assert_eq!(r.state().holder(77), Some(10));

        // The same evidence can instead point to the current desk.
        d.cast[0].goals[0].targets[0].target = 4;
        let local = finish(&d);
        let at = &local.commits().nth(9).unwrap().receipt;
        assert_eq!(at.attempts[0].result, Err(Refusal::AlreadyThere));
        assert!(at.failed_exchanges.is_empty());
        assert_eq!(events(&local, 1), [5]);
        assert_eq!(events(&local, 3), [10]);
        assert_eq!(local.state().unfinished(10, 1), Some(false));
    }
}

#[test]
fn the_first_free_decision_after_either_timeout_can_be_the_last_timely_start() {
    for entry in [6, 12] {
        let mut d = appointment(15);
        enter(&mut d, entry, 12);
        d.agreements[0].end = 14;
        // The public objective still has a possible producer after 11.
        // The carrier's private commitment expires first.
        d.objectives.iter_mut().find(|o| o.id == 9).unwrap().end = 14;
        let r = finish(&d);
        let reason = if entry == 6 { Refusal::OfferExpired } else { Refusal::NoRecipient };
        assert_eq!(r.commits().nth(11).unwrap().receipt.failed_exchanges, [(10, reason)]);
        assert!(r.commits().all(|c| c.receipt.interruptions.is_empty()));
        assert_eq!(events(&r, 1), [5, 14]);
        assert!(met(&r, 10) && !met(&r, 9));
    }
}
