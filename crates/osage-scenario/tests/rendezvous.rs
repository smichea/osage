// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

use osage_scenario::{
    archive::{self, Limits},
    mission::Status,
    run::{Run, first_difference},
    *,
};

#[path = "rendezvous/priority.rs"]
mod priority;

fn workshop() -> Draft {
    let mut d = Draft::from_json(include_str!("data/verse.json")).unwrap();
    let mut basis = d.history.assertions[0].clone();
    basis.id = 11;
    basis.subject = 10;
    basis.property = "meeting".into();
    basis.value = "Stay at the desk until the return is due".into();
    d.history.assertions.push(basis);
    d.duration = 18;
    for person in &mut d.space.people {
        person.leaves = d.duration;
    }
    for link in &mut d.space.links {
        link.closes = d.duration;
    }
    let away = spatial::Link { id: 5, from: 4, to: 2, ..d.space.links[0].clone() };
    d.space.links.push(away);
    d.space.people[4].at = 1;
    d.cast[4].mobile = true;
    d.cast[4].playable = true;
    d.cast[0].playable = true;
    d.cast[0].goals[1].before = 12;
    d.cast[0].offer.as_mut().unwrap().wait_for_recipient =
        Some(WaitForRecipient { protect_higher_priority: false, evidence: vec![11] });
    d.agreements[0].end = 12;
    d.objectives.push(Objective {
        id: 9,
        verb: 3,
        actor: Some(50),
        recipient: Some(10),
        object: Some(77),
        place: Some(4),
        start: 0,
        end: 12,
        after: vec![],
    });
    d
}

fn start(d: &Draft) -> Run<Package> {
    Run::new(1, compile(d).unwrap())
}

fn send(order: Order) -> Frame {
    Frame { control: vec![Control { actor: order.actor, manual: true }], orders: vec![order], ..Frame::default() }
}

fn events(r: &Run<Package>, verb: u64) -> Vec<u64> {
    r.commits().flat_map(|c| &c.receipt.events).filter(|e| e.verb == verb).map(|e| e.tick).collect()
}

fn run_to_meeting(d: &Draft, depart: u64) -> Run<Package> {
    let mut r = start(d);
    simulate_until(&mut r, depart).unwrap();
    r.advance(send(Order::travel(50, 4))).unwrap();
    simulate_until(&mut r, d.duration).unwrap();
    r
}

#[test]
fn waiting_records_neither_an_offer_nor_consent_and_the_offer_still_needs_both_people() {
    let mut d = workshop();
    d.agreements[0].start = 10;
    let mut r = start(&d);
    let at = RecipientWait { actor: 10, place: 4, recipient: 50, began: 5, before: 12 };
    let cause = Cause::WaitForRecipient { tick: 5, actor: 10 };
    simulate_until(&mut r, 6).unwrap();
    assert_eq!(r.commits().next_back().unwrap().receipt.recipient_waits, [at]);
    assert_eq!(r.state().awaiting_recipient(10), Some(at));
    assert_eq!(r.state().outstanding(10), None);
    assert_eq!(r.state().holder(77), Some(10));
    assert_eq!(r.state().unfinished(10, 2), Some(true));
    assert!(explain(&r, Cause::Event(2)).is_none());
    let proof = explain(&r, cause).unwrap();
    assert_eq!(proof.steps[&cause].assertions, [11]);
    assert_eq!(proof.steps[&cause].parents, [Cause::Event(1)]);
    assert!(proof.steps.contains_key(&Cause::Observation(3)));
    r.advance(send(Order::travel(50, 4))).unwrap();
    simulate_until(&mut r, 8).unwrap();
    assert_eq!(r.state().awaiting_recipient(10), Some(at));
    assert!(events(&r, 2).is_empty());
    simulate_until(&mut r, 10).unwrap();
    assert_eq!(r.state().awaiting_recipient(10), None);
    assert_eq!(r.state().outstanding(10), Some(Cause::Event(3)));
    assert_eq!(r.state().holder(77), Some(10));
    simulate_until(&mut r, 18).unwrap();
    assert_eq!(events(&r, 2), [8]);
    assert_eq!(events(&r, 3), [10]);
    assert_eq!(r.state().holder(77), Some(50));
    assert_eq!(r.state().unfinished(10, 2), Some(false));
    let proof = explain(&r, Cause::Objective(9)).unwrap();
    assert_eq!(proof.steps[&Cause::Event(3)].parents, [cause]);
    assert!(proof.steps.contains_key(&Cause::Attempt { actor: 50, tick: 6 }));
    assert_eq!(proof.positions[&Cause::Event(3)][1].support, Some(Cause::Event(2)));
    let left = branch_at(&r, 9, 2, "break contact", send(Order::travel(50, 2)), Continuation::Resubmit).unwrap();
    assert_eq!(left.commits().nth(9).unwrap().receipt.failed_exchanges, [(10, Refusal::NoRecipient)]);
    assert!(events(&left, 3).is_empty());
    assert_eq!(left.commits().flat_map(|c| &c.receipt.recipient_waits).count(), 1);
    assert_eq!(left.state().holder(77), Some(10));
}

#[test]
fn changing_the_recipients_trip_or_leaving_on_the_contact_tick_changes_only_the_suffix() {
    let d = workshop();
    let r = run_to_meeting(&d, 6);
    let absent = branch_at(&r, 6, 2, "stay elsewhere", Frame::default(), Continuation::Resubmit).unwrap();
    assert_eq!(first_difference(r.commits(), absent.commits()).unwrap().index, 6);
    assert_eq!(events(&r, 3), [8]);
    assert_eq!(absent.commits().nth(11).unwrap().receipt.failed_exchanges, [(10, Refusal::NoRecipient)]);
    assert_eq!(diagnose(&absent, 9).unwrap().outcome.status, Status::Expired);
    assert!(events(&absent, 2).is_empty());
    let refused = branch_at(&r, 7, 3, "no path", send(Order::travel(10, 3)), Continuation::Resubmit).unwrap();
    assert_eq!(refused.commits().nth(7).unwrap().receipt.attempts[0].result, Err(Refusal::NoPath));
    assert_eq!(events(&refused, 3), [8]);
    let left = branch_at(&r, 8, 4, "go away", send(Order::travel(10, 2)), Continuation::Resubmit).unwrap();
    assert_eq!(left.commits().nth(8).unwrap().receipt.failed_exchanges, [(10, Refusal::Withdrawal)]);
    assert!(events(&left, 2).is_empty());
    assert_eq!(left.state().holder(77), Some(10));
    assert_eq!(left.state().unfinished(10, 2), Some(true));
    assert_eq!(left.state().awaiting_recipient(10), None);
    assert_eq!(r.state().holder(77), Some(50));
}

#[test]
fn compare_first_contact_with_a_scan_of_both_positions_after_every_movement_phase() {
    let mut accepted = [0; 2];
    let mut cases = 0;
    for before in [6, 7, 9, 12] {
        for consent in [0, 6, 9, 11] {
            for depart in 0..=11 {
                let mut d = workshop();
                d.agreements[0].start = consent;
                d.cast[0].goals[1].before = before;
                let r = run_to_meeting(&d, depart);
                let audit = Audit::new(&r);
                let first = (5..before).find(|&tick| {
                    [10, 50]
                        .iter()
                        .all(|&id| audit.position(id, tick, Phase::AfterArrivals).is_some_and(|p| p.anchor == 4))
                });
                assert_eq!(first, (depart + 2 < before).then_some((depart + 2).max(5)));
                let expected = first.map(|tick| tick.max(consent)).filter(|&t| t < before);
                assert_eq!(events(&r, 2), first.into_iter().collect::<Vec<_>>());
                assert_eq!(events(&r, 3), expected.into_iter().collect::<Vec<_>>());
                assert_eq!(r.state().holder(77), Some(if expected.is_some() { 50 } else { 10 }));
                assert_eq!(r.state().awaiting_recipient(10), None);
                assert_eq!(r.state().unfinished(10, 2), Some(expected.is_none()));
                d.cast[0].offer.as_mut().unwrap().wait_for_recipient = None;
                let base = run_to_meeting(&d, depart);
                if first == Some(5) {
                    assert_eq!(first_difference(r.commits(), base.commits()), None);
                }
                accepted[0] += events(&base, 3).len();
                accepted[1] += events(&r, 3).len();
                cases += 1;
            }
        }
    }
    eprintln!("first contact {cases} cases, default and waiting acceptances {accepted:?}");
    assert!(accepted[1] > accepted[0]);
}

#[test]
fn an_intermediate_stop_counts_but_a_through_crossing_does_not() {
    for onward in [0, 9] {
        let mut d = workshop();
        d.space.links.retain(|l| l.id != 2);
        d.space.links.iter_mut().find(|l| l.id == 5).unwrap().opens = onward;
        let mut r = start(&d);
        simulate_until(&mut r, 6).unwrap();
        r.advance(send(Order::travel(50, 2))).unwrap();
        simulate_until(&mut r, d.duration).unwrap();
        let stop = Audit::new(&r).position(50, 8, Phase::AfterArrivals);
        assert_eq!(stop.as_ref().map(|p| p.anchor), (onward == 9).then_some(4));
        if onward == 9 {
            assert_eq!(events(&r, 3), [8]);
            assert_eq!(stop.unwrap().support, Some(Cause::Attempt { actor: 50, tick: 6 }));
        } else {
            assert!(events(&r, 2).is_empty());
            assert_eq!(r.state().holder(77), Some(10));
        }
    }
}

#[test]
fn a_redirect_cancels_the_old_meeting_check_and_can_advance_the_next_one() {
    let mut d = workshop();
    d.space.people[4].at = 3;
    for (id, to, opens) in [(7, 2, 10), (8, 4, 8)] {
        d.space.links.push(spatial::Link { id, from: 3, to, opens, ..d.space.links[0].clone() });
    }
    for (first, second, meets) in [(2, 4, true), (4, 3, false), (4, 2, false)] {
        let mut r = start(&d);
        simulate_until(&mut r, 6).unwrap();
        r.advance(send(Order::travel(50, first))).unwrap();
        let changed = r.advance(send(Order::travel(50, second).instead_of_wait(6))).unwrap();
        assert_eq!(changed.receipt.attempts[0].replaced, Some(6));
        simulate_until(&mut r, d.duration).unwrap();
        assert_eq!(events(&r, 2), meets.then_some(10).into_iter().collect::<Vec<_>>());
        assert_eq!(r.state().awaiting_recipient(10), None);
        assert_eq!(r.state().holder(77), Some(if meets { 50 } else { 10 }));
    }
}

#[test]
fn a_committed_wait_can_cost_an_errand_but_the_report_is_still_available_afterwards() {
    for before in [10, 17] {
        let mut d = workshop();
        d.cast[0].goals[0].before = before;
        d.signals.truncate(1);
        d.signals[0].delay = 6;
        let mut r = start(&d);
        simulate_until(&mut r, 8).unwrap();
        assert_eq!(r.state().belief(10, 50), Some(minds::Belief::Known(701)));
        assert!(r.state().awaiting_recipient(10).is_some());
        simulate_until(&mut r, d.duration).unwrap();
        assert_eq!(events(&r, 1), if before == 10 { vec![5] } else { vec![5, 14] });
        assert_eq!(r.state().unfinished(10, 1), Some(before == 10));
        assert_eq!(r.state().unfinished(10, 2), Some(true));
        d.cast[0].offer.as_mut().unwrap().wait_for_recipient = None;
        let mut free = start(&d);
        simulate_until(&mut free, d.duration).unwrap();
        assert_eq!(events(&free, 1), [5, 9]);
        assert_eq!(free.state().unfinished(10, 1), Some(false));
    }
}

#[test]
fn a_player_can_choose_to_stay_for_someone_entering_later_and_free_visits_never_arm_it() {
    let mut d = workshop();
    d.space.people[0].at = 4;
    d.space.people[4].at = 4;
    d.cast[0].goals[1].estimated_ticks = 0;
    for enter in [6, 8] {
        d.space.people[4].enters = enter;
        d.agreements[0].start = enter;
        for pursue in [false, true] {
            let mut r = start(&d);
            simulate_until(&mut r, 3).unwrap();
            let order = if pursue { Order::pursue(10, 4, 2) } else { Order::travel(10, 4) };
            r.advance(send(order)).unwrap();
            simulate_until(&mut r, 6).unwrap();
            assert_eq!(r.state().awaiting_recipient(10).is_some(), pursue);
            assert!(events(&r, 1).is_empty());
            let prior = role_view(&r, 10).unwrap();
            assert_eq!(prior.held, [77]);
            assert_eq!(prior.waiting_since, None);
            if pursue {
                assert_eq!(r.state().awaiting_recipient(10).unwrap().before, 12);
                r.advance(send(order)).unwrap();
            }
            simulate_until(&mut r, d.duration).unwrap();
            assert_eq!(r.commits().flat_map(|c| &c.receipt.recipient_waits).count(), usize::from(pursue));
            assert_eq!(events(&r, 2), pursue.then_some(enter).into_iter().collect::<Vec<_>>());
            assert_eq!(events(&r, 3), events(&r, 2));
            if pursue {
                let proof = explain(&r, Cause::Objective(9)).unwrap();
                let cause = Cause::WaitForRecipient { tick: 3, actor: 10 };
                assert_eq!(proof.steps[&cause].parents, [Cause::Attempt { actor: 10, tick: 3 }]);
                assert!(!proof.steps.contains_key(&Cause::Attempt { actor: 10, tick: 6 }));
            }
        }
    }
}

#[test]
fn evidence_deadline_and_custody_are_necessary() {
    let mut d = workshop();
    let path = "cast[10].offer.wait_for_recipient";
    assert_eq!(compile(&d).unwrap().dependencies()[path], [11]);
    for evidence in [vec![], vec![97]] {
        d.cast[0].offer.as_mut().unwrap().wait_for_recipient.as_mut().unwrap().evidence = evidence;
        assert!(matches!(compile(&d),Err(BuildError::Invalid{path:p,..}) if p==path));
    }
    let mut d = workshop();
    d.cast[0].offer.as_mut().unwrap().goal = None;
    assert!(matches!(compile(&d),Err(BuildError::Invalid{path:p,..}) if p==path));
    let mut d = workshop();
    d.objects[0].held_by = 20;
    let r = run_to_meeting(&d, 6);
    assert_eq!(r.commits().nth(5).unwrap().receipt.failed_exchanges, [(10, Refusal::NoCustody)]);
    assert!(r.commits().all(|c| c.receipt.recipient_waits.is_empty()));
    assert_eq!(r.state().holder(77), Some(20));
}

#[test]
fn each_cut_recovers_the_same_private_wait_and_the_other_policy_rejects_it() {
    let mut d = workshop();
    d.agreements[0].start = 10;
    let r = run_to_meeting(&d, 6);
    d.cast[0].offer.as_mut().unwrap().wait_for_recipient = None;
    let other = compile(&d).unwrap();
    assert!(!serde_json::to_string(&d).unwrap().contains("wait_for_recipient"));
    let limits = Limits { bytes: 1 << 20, ticks: 18 };
    let mut prefix = Run::new(1, r.model().clone());
    for cut in 0..=r.cut() {
        let saved = archive::save(&prefix).unwrap();
        assert!(matches!(archive::load(other.clone(), &saved, limits), Err(archive::Error::WrongBuild)));
        let restored = archive::load(r.model().clone(), &saved, limits).unwrap();
        assert_eq!(prefix.state(), restored.state());
        let mut replay = restored.fork_writer(3, "Repeat the same choices").unwrap();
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
