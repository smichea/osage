// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

use super::*;
use osage_scenario::{Dispatch, Inquiry, Medium, heard_by};
use osage_scenario_client::{TELL, Tell};

const CLAIM: Tell = Tell { recipient: 20, topic: 50, value: 3 };

fn question(rate: u32, contact: bool, corrected: bool) -> (ScenarioHost, Reader) {
    let mut d = Draft::from_json(include_str!("../../../../osage-scenario/tests/data/sighting.json")).unwrap();
    d.cast[0].playable = true;
    d.cast[0].mobile = true;
    let answer = &mut d.signals[0];
    answer.before = Some(7);
    answer.inquiry = Some(Inquiry {
        wait: false,
        opens: 0,
        delay: 1,
        medium: Medium::Radius { cm: 400 },
        goal: None,
        evidence: vec![10],
    });
    if !contact {
        answer.medium = Medium::Together;
    }
    if corrected {
        d.looks.push(Look { id: 3, tick: 2, revision: 2, target: 2, ..d.looks[0].clone() });
    }
    let mut host = ScenarioHost::new(Run::new(1, compile(&d).unwrap()), rate).unwrap();
    host.assign_player(&human(11), 10).unwrap();
    for tick in 0..u64::from(rate) {
        host.step(&Tick(tick)).unwrap();
    }
    let mut reader = Reader::default();
    let first = one(step(&mut host, &[reader.watch(1)], limits(9, 8)));
    let update = reader.accept(1, &first).unwrap();
    assert!(update.observations.iter().any(|o| o.input == Visible::Asked { by: 20, about: 50 }));
    assert_eq!(update.current.unwrap().accounts[0].content, Meaning { topic: 50, value: 3, cited_origin: None });
    (host, reader)
}

fn send(host: &mut ScenarioHost, requests: &[ActionRequest], permitted: bool) -> Vec<ActionResult> {
    let actions: Vec<_> = requests.iter().map(|r| WorldAction { request: r.clone(), ..role_request() }).collect();
    let t = Tick(host.previous.unwrap() + 1);
    host.exchange_with_speech(
        &t,
        &actions,
        limits(9, 8),
        |_, _, _| true,
        |actor, action, claim| {
            assert_eq!((actor, action.session, action.request.action.as_str()), (10, 11, TELL));
            permitted && claim.recipient == 20
        },
    )
    .unwrap()
    .into_iter()
    .map(|r| {
        assert_eq!(r.session, 11);
        r.result
    })
    .collect()
}

fn unavailable(reply: &ActionResult) {
    assert_eq!(reply.status(), ActionStatus::Rejected);
    assert_eq!(reply.reason, "unavailable");
    assert!(reply.result.is_empty());
}

fn walk(reader: &Reader, id: u64) -> ActionRequest {
    reader.choose(id, Choice { destination: 3, commitment: None, replace_since: None }).unwrap()
}

#[test]
fn one_attempt_across_rates_and_retries_with_no_remote_information_in_the_reply() {
    let mut baseline = None;
    let mut ack = None;
    for contact in [true, false] {
        for rate in [1, 30, 60] {
            let (mut host, reader) = question(rate, contact, false);
            let request = reader.tell(2, CLAIM).unwrap();
            let mut replies = send(&mut host, std::slice::from_ref(&request), true);
            if rate > 1 {
                assert!(replies.is_empty());
                assert!(send(&mut host, std::slice::from_ref(&request), true).is_empty());
                unavailable(&one(send(&mut host, &[walk(&reader, 2)], true)));
                unavailable(&one(send(&mut host, &[walk(&reader, 3)], true)));
                while host.run().cut() == 2 {
                    replies.extend(send(&mut host, &[], true));
                }
            }
            let accepted = one(replies);
            assert_eq!(accepted.status(), ActionStatus::Ok);
            assert!(accepted.reason.is_empty() && accepted.result.is_empty());
            assert_eq!(ack.get_or_insert_with(|| accepted.clone()), &accepted);
            unavailable(&one(send(&mut host, std::slice::from_ref(&request), false)));
            assert_eq!(one(send(&mut host, std::slice::from_ref(&request), true)), accepted);
            unavailable(&one(send(&mut host, &[walk(&reader, 2)], true)));
            while host.run().cut() < 9 {
                assert!(send(&mut host, &[], true).is_empty());
            }
            assert_eq!(one(send(&mut host, &[request], true)), accepted);
            assert_eq!(host.run().commits().flat_map(|c| &c.input.statements).count(), 1);
            let observed: Vec<_> = heard_by(host.run(), 20).map(|h| (h.report.delivered, h.report.value)).collect();
            if contact {
                assert_eq!(observed, [(4, 3)]);
                let bytes = osage_scenario::archive::save(host.run()).unwrap();
                assert_eq!(baseline.get_or_insert_with(|| bytes.clone()), &bytes);
            } else {
                assert!(observed.is_empty());
            }
        }
    }
}

#[test]
fn a_new_occupant_never_inherits_a_pending_statement_or_its_assignment() {
    let (mut host, old) = question(30, true, false);
    let stale = old.tell(2, CLAIM).unwrap();
    assert!(send(&mut host, std::slice::from_ref(&stale), true).is_empty());
    host.leave(&Left { session: 11 });
    host.assign_player(&human(11), 10).unwrap();
    while host.run().cut() < 3 {
        assert!(send(&mut host, &[], true).is_empty());
    }
    assert_eq!(host.run().commits().nth(2).unwrap().receipt.dispatches, [Dispatch::UnderControl(2)]);
    let mut fresh = Reader::default();
    let first = one(send(&mut host, &[fresh.poll(3)], true));
    fresh.accept(3, &first).unwrap();
    unavailable(&one(send(&mut host, &[stale], true)));
    assert!(send(&mut host, &[fresh.tell(2, CLAIM).unwrap()], true).is_empty());
    while host.run().cut() < 4 {
        let replies = send(&mut host, &[], true);
        if !replies.is_empty() {
            assert_eq!(one(replies).status(), ActionStatus::Ok);
        }
    }
    assert_eq!(host.run().commits().nth(3).unwrap().receipt.dispatches, [Dispatch::Sent(2)]);
}

#[test]
fn the_world_approves_each_address_and_the_seat_supplies_the_speaker() {
    let (mut host, reader) = question(30, true, false);
    let good = reader.tell(2, CLAIM).unwrap();
    unavailable(&one(step(&mut host, std::slice::from_ref(&good), limits(9, 8))));
    let mut forged = good.clone();
    let mut json: serde_json::Value = serde_json::from_slice(&forged.arguments).unwrap();
    json["choice"]["actor"] = 20.into();
    forged.arguments = serde_json::to_vec(&json).unwrap();
    for bad in [
        forged,
        ActionRequest { target: 10, ..good.clone() },
        ActionRequest { action: TELL.into(), ..walk(&reader, 2) },
        reader.tell(2, Tell { value: 2, ..CLAIM }).unwrap(),
        reader.tell(2, Tell { topic: 11, ..CLAIM }).unwrap(),
        reader.tell(2, Tell { recipient: 30, ..CLAIM }).unwrap(),
    ] {
        unavailable(&one(send(&mut host, &[bad], true)));
    }
    assert!(send(&mut host, &[good], true).is_empty());
}

#[test]
fn a_correction_rejects_the_queued_answer_and_the_player_can_choose_again() {
    let (mut host, reader) = question(1, true, true);
    let first = reader.tell(2, CLAIM).unwrap();
    let rejected = one(send(&mut host, std::slice::from_ref(&first), true));
    unavailable(&rejected);
    assert_eq!(host.belief(11, 50), Some(Belief::Known(2)));
    let fresh = Tell { value: 2, ..CLAIM };
    unavailable(&one(send(&mut host, &[reader.tell(2, fresh).unwrap()], true)));
    assert_eq!(one(send(&mut host, &[first], true)), rejected);
    assert_eq!(one(send(&mut host, &[reader.tell(3, fresh).unwrap()], true)).status(), ActionStatus::Ok);
    for _ in 0..2 {
        assert!(send(&mut host, &[], true).is_empty());
    }
    assert_eq!(heard_by(host.run(), 20).map(|h| h.report.value).collect::<Vec<_>>(), [2]);
}

#[test]
fn only_the_carriers_page_unlocks_the_actual_result_for_two_independent_readers() {
    use osage_scenario::{OutcomeMemory, Signal};
    let mut d = Draft::from_json(include_str!("../../../../osage-scenario/tests/data/verse.json")).unwrap();
    let carrier = &mut d.cast[0];
    carrier.playable = true;
    carrier.goals[1].opens = 2;
    carrier.outcome_memories.push(OutcomeMemory {
        goal: 2,
        id: 101,
        topic: 52,
        met: 71,
        missed: 72,
        revision: 1,
        evidence: vec![10],
    });
    let listener = &mut d.cast[1];
    listener.playable = true;
    listener.mobile = true;
    listener.policy.trusted.push(10);
    d.signals = vec![Signal {
        source: 10,
        recipient: 20,
        dispatch: 6,
        topic: 52,
        medium: Medium::Directed { from: 4, to: 1 },
        ..d.signals[0].clone()
    }];
    for share in [true, false] {
        let mut host = assigned(compile(&d).unwrap());
        host.assign_player(&human(12), 20).unwrap();
        let mut carrier = Reader::default();
        let mut listener = Reader::default();
        let mut claim = None;
        let mut choice = None;
        for tick in 0..8 {
            let id = tick + 1;
            let mut requests = vec![
                WorldAction { request: carrier.poll(id), ..role_request() },
                WorldAction { session: 12, request: listener.poll(id), ..role_request() },
            ];
            if tick == 3 {
                requests.push(WorldAction { request: carrier.choose(20, choice.unwrap()).unwrap(), ..role_request() });
            }
            if tick == 6 && share {
                requests.push(WorldAction { request: carrier.tell(21, claim.unwrap()).unwrap(), ..role_request() });
            }
            let replies = host
                .exchange_with_speech(
                    &Tick(tick),
                    &requests,
                    limits(2, 8),
                    |actor, _, c| actor == 10 && c.commitment == Some(2),
                    |actor, _, c| actor == 10 && c.recipient == 20 && c.topic == 52,
                )
                .unwrap();
            assert_eq!(replies.len(), requests.len());
            for r in replies {
                assert_eq!(r.result.status(), ActionStatus::Ok, "tick {tick}, reply {:?}", r.result);
                if r.result.request_id != id {
                    assert_eq!(r.session, 11);
                    assert!(r.result.result.is_empty());
                    continue;
                }
                let reader = if r.session == 11 { &mut carrier } else { &mut listener };
                let update = reader.accept(id, &r.result).unwrap();
                let page = update.current.unwrap();
                let account = page.accounts.iter().find(|c| c.content.topic == 52);
                if r.session == 11 {
                    if tick == 2 {
                        let goal = page.commitments.iter().find(|c| c.key == 2).unwrap();
                        let osage_scenario_client::Advice::Destination(destination) = goal.advice else {
                            panic!("missing appointment");
                        };
                        choice = Some(Choice { destination, commitment: Some(goal.key), replace_since: None });
                    }
                    assert_eq!(account.is_some(), tick >= 5);
                    assert!(update.observations.is_empty());
                    if let Some(c) = account {
                        assert_eq!((c.from, c.content.value), (10, 71));
                        claim = Some(Tell { recipient: 20, topic: c.content.topic, value: c.content.value });
                    }
                } else {
                    assert_eq!(account.is_some(), share && tick == 7);
                    if let Some(c) = account {
                        assert_eq!((c.from, c.content.value), (10, 71));
                        assert_eq!(update.observations.len(), 1);
                        assert_eq!(update.observations[0].input, Visible::Received { from: 10, content: c.content });
                    } else {
                        assert!(update.observations.is_empty());
                    }
                }
            }
        }
    }
}
