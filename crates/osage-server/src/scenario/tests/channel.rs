// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

use super::*;
use crate::scenario::channel::{Choice, Limits};
use osage_proto::v0::{ActionResult, ActionStatus};
use osage_scenario_client::{self as client, Input as Heard, Meaning, ReadError, Reader, wire::Page};

fn player(session: u64) -> Joined {
    Joined { session, kind: SessionKind::Human, role: Role::Player, controller: default() }
}

fn travel_to(destination: u64) -> Choice {
    Choice { destination, commitment: None, replace_since: None }
}

fn exchange(host: &mut ScenarioHost, session: u64, req: ActionRequest, events: usize) -> ActionResult {
    let limits = Limits { ticks: NonZeroUsize::MAX, observations: NonZeroUsize::new(events).unwrap() };
    let t = Tick(host.previous.map_or(0, |tick| tick + 1));
    let request_id = req.request_id;
    let action = WorldAction { session, request: req, ..role_request() };
    let replies = host.exchange(&t, [&action], limits, |actor, _, c| actor == 10 && c.destination <= 4).unwrap();
    assert_eq!(replies.len(), 1);
    let reply = replies.into_iter().next().unwrap();
    assert_eq!((reply.session, reply.result.request_id), (session, request_id));
    reply.result
}

fn denied(reply: &ActionResult) {
    assert_eq!(reply.status(), ActionStatus::Rejected);
    assert_eq!(reply.reason, "unavailable");
    assert!(reply.result.is_empty());
}

#[test]
fn retry_keeps_the_bytes_and_split_speech_exposes_only_the_listeners_interpretation() {
    let mut host = ScenarioHost::new(Run::new(1, perceptions::with_correction()), 7).unwrap();
    host.assign_player(&player(11), 10).unwrap();
    for tick in 0..40 {
        host.step(&Tick(tick)).unwrap();
    }
    let mut reader = Reader::default();
    let first = reader.poll(1);
    let one = exchange(&mut host, 11, first.clone(), 1);
    assert_eq!(reader.accept(2, &one), Err(ReadError::WrongRequest));
    let partial = reader.accept(1, &one).unwrap();
    assert_eq!(partial, client::Update { observations: vec![], current: None });
    for tick in 41..62 {
        host.step(&Tick(tick)).unwrap();
    }
    assert_eq!(exchange(&mut host, 11, first.clone(), 9), one);
    assert_eq!(reader.accept(1, &one), Err(ReadError::OutOfSequence));
    let two = exchange(&mut host, 11, reader.poll(2), 1);
    let partial = reader.accept(2, &two).unwrap();
    assert!(partial.observations.is_empty() && partial.current.is_none());
    denied(&exchange(&mut host, 11, first, 9));
    let three = exchange(&mut host, 11, reader.poll(3), 2);
    let tick40 = reader.accept(3, &three).unwrap();
    assert!(tick40.current.is_none());
    assert!(tick40.observations.iter().all(|o| o.tick == 40));
    let inputs = tick40.observations.into_iter().map(|o| o.input).collect::<Vec<_>>();
    assert_eq!(
        inputs,
        [
            Heard::Received { from: 20, content: Meaning { topic: 50, value: 3, cited_origin: None } },
            Heard::Heard { from: 20, language: 7, form: 91, understood: None },
            Heard::Saw(Meaning { topic: 70, value: 2, cited_origin: None }),
        ]
    );
    let four = exchange(&mut host, 11, reader.poll(4), 2);
    let tick61 = reader.accept(4, &four).unwrap();
    assert_eq!(tick61.observations.len(), 2);
    assert!(tick61.observations.iter().all(|o| o.tick == 61));
    assert_eq!(
        tick61.observations[1].input,
        Heard::Heard {
            from: 20,
            language: 7,
            form: 92,
            understood: Some(Meaning { topic: 80, value: 9, cited_origin: None })
        }
    );
    let present = tick61.current.unwrap();
    assert_eq!(present.tick + 1, host.run().state().next_tick());
    assert_eq!(present.person, 10);
    assert!(present.accounts.iter().any(|a| a.content == Meaning { topic: 50, value: 2, cited_origin: None }));
    let page: Page = serde_json::from_slice(&four.result).unwrap();
    assert_eq!(page.stamp.page, 4);
}

#[test]
fn reject_cross_seat_continuations_actions_and_old_assignments_even_with_the_same_ids() {
    let mut d = Draft::from_json(include_str!("../../../../osage-scenario/tests/data/score.json")).unwrap();
    d.cast[1].playable = true;
    d.cast[1].mobile = true;
    let mut host = ScenarioHost::new(Run::new(1, compile(&d).unwrap()), 1).unwrap();
    host.assign_player(&player(11), 10).unwrap();
    host.assign_player(&player(12), 20).unwrap();
    let mut old = Reader::default();
    assert!(old.choose(1, travel_to(2)).is_none());
    let mine = exchange(&mut host, 11, old.poll(1), 1);
    let other = exchange(&mut host, 12, old.poll(1), 1);
    assert_eq!(old.accept(1, &mine).unwrap().current.unwrap().possessions, [77]);
    let mut second = Reader::default();
    let their_view = second.accept(1, &other).unwrap().current.unwrap();
    assert_eq!(their_view.person, 20);
    assert!(their_view.possessions.is_empty());
    let stale = old.choose(3, travel_to(2)).unwrap();
    denied(&exchange(&mut host, 12, old.poll(2), 1));
    denied(&exchange(&mut host, 12, stale.clone(), 1));
    denied(&exchange(&mut host, 11, second.choose(4, travel_to(2)).unwrap(), 1));
    denied(&exchange(&mut host, 11, old.choose(5, travel_to(5)).unwrap(), 1));

    let mut directed = old.poll(6);
    directed.target = 20;
    denied(&exchange(&mut host, 11, directed, 1));
    for raw in [br#"{"after":null,"actor":20}"#.to_vec(), vec![b' '; client::MAX_ARGUMENT_BYTES + 1], vec![255]] {
        let request = ActionRequest { arguments: raw, ..old.poll(7) };
        denied(&exchange(&mut host, 11, request, 1));
    }
    host.leave(&Left { session: 11 });
    host.assign_player(&player(11), 10).unwrap();
    let mut new = Reader::default();
    let fresh = exchange(&mut host, 11, new.poll(1), 1);
    new.accept(1, &fresh).unwrap();
    denied(&exchange(&mut host, 11, old.poll(2), 1));
    denied(&exchange(&mut host, 11, stale, 1));
    assert!(host.run().commits().all(|c| c.input.orders.is_empty()));
    let accepted = exchange(&mut host, 11, new.choose(3, travel_to(3)).unwrap(), 1);
    assert_eq!(accepted.status(), ActionStatus::Ok);
    denied(&exchange(&mut host, 11, new.choose(3, travel_to(2)).unwrap(), 1));
}

#[test]
fn final_order_can_be_reconciled_without_accepting_more_orders() {
    let mut host = ScenarioHost::new(Run::new(1, package()), 1).unwrap();
    host.assign_player(&player(11), 10).unwrap();
    let mut reader = Reader::default();
    let initial = exchange(&mut host, 11, reader.poll(1), 1);
    reader.accept(1, &initial).unwrap();
    for t in 1..129 {
        host.step(&Tick(t)).unwrap();
    }
    let order = reader.choose(2, travel_to(3)).unwrap();
    let outcome = exchange(&mut host, 11, order.clone(), 1);
    assert_ne!(outcome.reason, "unavailable");
    assert_eq!(host.run().cut(), 130);
    assert_eq!(exchange(&mut host, 11, order, 1), outcome);
    denied(&exchange(&mut host, 11, reader.choose(3, travel_to(3)).unwrap(), 1));
    let final_read = exchange(&mut host, 11, reader.poll(4), 2);
    assert_eq!(reader.accept(4, &final_read).unwrap().current.unwrap().tick, 129);
    assert_eq!(host.run().cut(), 130);
    assert_eq!(host.assign_player(&player(12), 10), Err(Rejection::Unavailable));
}

pub(super) fn burst(count: u64) -> Draft {
    let mut d = Draft::from_json(include_str!("../../../../osage-scenario/tests/data/score.json")).unwrap();
    let signal = d.signals[0].clone();
    d.signals = (3..3 + count).map(|id| osage_scenario::Signal { id, ..signal.clone() }).collect();
    d
}

#[test]
fn byte_limit_splits_a_burst_and_preserves_receipts_and_world_limits() {
    let mut host = ScenarioHost::new(Run::new(1, compile(&burst(1024)).unwrap()), 1).unwrap();
    host.assign_player(&player(11), 10).unwrap();
    let mut reader = Reader::default();
    let first = exchange(&mut host, 11, reader.poll(1), 1);
    reader.accept(1, &first).unwrap();
    for t in 1..40 {
        host.step(&Tick(t)).unwrap();
    }
    let request = reader.poll(2);
    let split = exchange(&mut host, 11, request.clone(), usize::MAX);
    assert!(split.result.len() <= client::MAX_PAGE_BYTES);
    let prefix: Page = serde_json::from_slice(&split.result).unwrap();
    assert!(prefix.unfinished && !prefix.observations.is_empty());
    assert_eq!(exchange(&mut host, 11, request, 1), split);
    assert_eq!(reader.accept(2, &split).unwrap(), client::Update { observations: vec![], current: None });
    let mut total = 0;
    for id in 3..=12 {
        let reply = exchange(&mut host, 11, reader.poll(id), 128);
        assert!(reply.result.len() <= client::MAX_PAGE_BYTES);
        let wire: Page = serde_json::from_slice(&reply.result).unwrap();
        assert!(wire.observations.len() <= 128);
        let update = reader.accept(id, &reply).unwrap();
        if !update.observations.is_empty() {
            assert_eq!(update.observations.len(), 1024);
            assert!(update.observations.iter().all(|o| o.tick == 40));
            total += update.observations.len();
        }
        if update.current.is_some() {
            assert_eq!(total, 1024);
            return;
        }
    }
    panic!("reader did not catch up");
}

#[test]
fn byte_limit_refuses_an_indivisible_situation_without_consuming_the_previous_receipt() {
    let mut d = burst(2);
    let object = d.objects[0].clone();
    d.objects.extend((0..3300).map(|i| osage_scenario::Object { id: u64::MAX - i, ..object.clone() }));
    let mut host = ScenarioHost::new(Run::new(1, compile(&d).unwrap()), 1).unwrap();
    host.assign_player(&player(11), 10).unwrap();
    for t in 0..40 {
        host.step(&Tick(t)).unwrap();
    }
    let mut reader = Reader::default();
    let request = reader.poll(1);
    let first = exchange(&mut host, 11, request.clone(), 1);
    assert!(reader.accept(1, &first).unwrap().current.is_none());
    let failed = exchange(&mut host, 11, reader.poll(2), 8);
    assert_eq!(reader.accept(2, &failed), Err(ReadError::Status(ActionStatus::Failed)));
    assert_eq!(failed.reason, "page too large");
    assert!(failed.result.is_empty());
    assert_eq!(exchange(&mut host, 11, request, 1), first);
}

#[test]
fn choose_a_personal_commitment_and_replace_a_wait_from_the_delivered_view() {
    let mut d = Draft::from_json(include_str!("../../../../osage-scenario/tests/data/verse.json")).unwrap();
    d.cast[0].playable = true;
    d.agreements[0].start = 6;
    let mut host = ScenarioHost::new(Run::new(1, compile(&d).unwrap()), 1).unwrap();
    host.assign_player(&player(11), 10).unwrap();
    for tick in 0..3 {
        host.step(&Tick(tick)).unwrap();
    }
    let mut reader = Reader::default();
    let page = exchange(&mut host, 11, reader.poll(1), 32);
    let current = reader.accept(1, &page).unwrap().current.unwrap();
    let goal = current.commitments.iter().find(|g| g.key == 2).unwrap();
    let client::Advice::Destination(destination) = goal.advice else { panic!("expected advice") };
    let choice = Choice { destination, commitment: Some(goal.key), replace_since: None };
    let order = reader.choose(2, choice).unwrap();
    let accepted = exchange(&mut host, 11, order, 32);
    assert_eq!(accepted.status(), ActionStatus::Ok, "{accepted:?}");
    assert_eq!(host.run().commits().next_back().unwrap().input.orders, [Order::pursue(10, 4, 2)]);

    let d = Draft::from_json(include_str!("../../../../osage-scenario/tests/data/ferry.json")).unwrap();
    let mut host = ScenarioHost::new(Run::new(1, compile(&d).unwrap()), 1).unwrap();
    host.assign_player(&player(11), 10).unwrap();
    let mut reader = Reader::default();
    let initial = exchange(&mut host, 11, reader.poll(1), 32);
    reader.accept(1, &initial).unwrap();
    let order = reader.choose(2, travel_to(2)).unwrap();
    let action = WorldAction { request: order.clone(), ..role_request() };
    let limits = Limits { ticks: NonZeroUsize::MAX, observations: NonZeroUsize::MAX };
    assert!(matches!(host.exchange(&Tick(2), [&action], limits, |_, _, _| true), Err(HostError::DiscontinuousClock)));
    assert!(host.step(&Tick(1)).unwrap().is_empty());
    assert_eq!(exchange(&mut host, 11, order, 32).status(), ActionStatus::Ok);
    let reply = exchange(&mut host, 11, reader.poll(3), 32);
    let current = reader.accept(3, &reply).unwrap().current.unwrap();
    assert_eq!(current.waiting_since, Some(2));
    let choice = Choice { replace_since: current.waiting_since, ..travel_to(current.place.unwrap()) };
    let request = reader.choose(4, choice).unwrap();
    assert_eq!(exchange(&mut host, 11, request, 32).status(), ActionStatus::Ok);
    assert_eq!(host.run().commits().next_back().unwrap().input.orders, [Order::travel(10, 1).instead_of_wait(2)]);
}

#[test]
fn cited_names_follow_the_listeners_seat_across_split_pages_and_reassignment() {
    use osage_scenario::{
        Citation, OriginName,
        minds::{Attribution, language::Entry},
    };
    // Two disclosed origin names, one per account. A legacy reader
    // sees just one current claim by the same speaker on the same topic.
    let mut d = burst(2);
    let mut second = d.memories[1].clone();
    second.observation.id = 10;
    d.memories.push(second);
    for (i, (observation, origin, cited_as)) in [(2, 8118331, 0), (10, 8118332, u64::MAX)].into_iter().enumerate() {
        d.cast[1].attributions.push(Attribution { observation, stated_origin: origin });
        d.signals[i].citation = Some(Citation { names: vec![OriginName { origin, cited_as }], evidence: vec![10] });
    }
    let voice = Entry {
        actor: 20,
        language: 7,
        topic: 50,
        value: 3,
        form: 91,
        speak: true,
        understand: false,
        evidence: vec![10],
    };
    d.signals[1].language = Some(7);
    d.vocabulary = vec![voice.clone(), Entry { actor: 10, speak: false, understand: true, ..voice }];

    let mut host = ScenarioHost::new(Run::new(1, compile(&d).unwrap()), 1).unwrap();
    host.assign_player(&player(11), 10).unwrap();
    for tick in 0..40 {
        host.step(&Tick(tick)).unwrap();
    }
    let mut reader = Reader::default().with_meetings().with_citations();
    let mut legacy = Reader::default().with_meetings();
    let start = reader.watch(1);
    let first = exchange(&mut host, 11, start.clone(), 1);
    assert_eq!(legacy.accept(1, &first), Err(ReadError::InvalidPage));
    assert_eq!(reader.accept(1, &first).unwrap(), client::Update { observations: vec![], current: None });
    denied(&exchange(&mut host, 11, legacy.poll(2), 2));
    assert_eq!(exchange(&mut host, 11, start, 10), first);
    let second = exchange(&mut host, 11, reader.poll(3), 1);
    for reply in [&first, &second] {
        let wire = std::str::from_utf8(&reply.result).unwrap();
        assert!(wire.contains("cited_origin") && !wire.contains("811833"));
    }
    let update = reader.accept(3, &second).unwrap();
    let direct = Meaning { topic: 50, value: 3, cited_origin: Some(0) };
    let spoken = Meaning { cited_origin: Some(u64::MAX), ..direct };
    assert_eq!(update.observations.len(), 2);
    assert_eq!(update.observations[0].input, Heard::Received { from: 20, content: direct });
    assert_eq!(
        update.observations[1].input,
        Heard::Heard { from: 20, language: 7, form: 91, understood: Some(spoken) }
    );
    // The second full page stopped at tick 40. Only the next poll can
    // include the present situation after the intervening silent ticks.
    assert!(update.current.is_none());
    let latest = exchange(&mut host, 11, reader.poll(4), 2);
    let current = reader.accept(4, &latest).unwrap().current.unwrap();
    assert_eq!(current.accounts.iter().map(|a| a.content).collect::<Vec<_>>(), [direct, spoken]);
    assert_eq!(host.stated_origins(11, 50), Some(2));
    assert_eq!(host.stated_origins(12, 50), None);

    host.leave(&Left { session: 11 });
    host.assign_player(&player(12), 10).unwrap();
    denied(&exchange(&mut host, 12, reader.poll(5), 2));
    let fresh = exchange(&mut host, 12, legacy.poll(1), 2);
    assert!(!std::str::from_utf8(&fresh.result).unwrap().contains("cited_origin"));
    let plain = legacy.accept(1, &fresh).unwrap();
    assert!(plain.observations.is_empty());
    let accounts = plain.current.unwrap().accounts;
    assert_eq!(accounts.len(), 1);
    assert_eq!(accounts[0].content, Meaning { cited_origin: None, ..direct });

    host.leave(&Left { session: 12 });
    host.assign_player(&player(11), 10).unwrap();
    let mut replacement = Reader::default().with_citations();
    let fresh = exchange(&mut host, 11, replacement.poll(1), 2);
    let private = replacement.accept(1, &fresh).unwrap();
    assert!(private.observations.is_empty());
    assert_eq!(private.current.unwrap().accounts, current.accounts);
}
