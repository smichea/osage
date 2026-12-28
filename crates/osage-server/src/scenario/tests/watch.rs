// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

use super::*;

#[path = "ask.rs"]
mod ask;
#[path = "tell.rs"]
mod tell;
use crate::{scenario::channel::Limits, world::WorldActionReply};
use osage_proto::v0::{ActionResult, ActionStatus};
use osage_scenario::{Look, Memory, Observation};
use osage_scenario_client::{Choice, Input as Visible, Meaning, Reader};

fn limits(ticks: usize, observations: usize) -> Limits {
    Limits { ticks: NonZeroUsize::new(ticks).unwrap(), observations: NonZeroUsize::new(observations).unwrap() }
}

fn human(session: u64) -> Joined {
    Joined { session, kind: SessionKind::Human, role: Role::Player, controller: default() }
}

fn assigned(model: Package) -> ScenarioHost {
    let hz = model.ticks_per_second();
    let mut host = ScenarioHost::new(Run::new(1, model), hz).unwrap();
    host.assign_player(&human(11), 10).unwrap();
    host
}

fn step(host: &mut ScenarioHost, requests: &[ActionRequest], budget: Limits) -> Vec<ActionResult> {
    let actions: Vec<_> = requests.iter().map(|r| WorldAction { request: r.clone(), ..role_request() }).collect();
    let t = Tick(host.previous.map_or(0, |tick| tick + 1));
    host.exchange(&t, &actions, budget, |_, _, _| true)
        .unwrap()
        .into_iter()
        .map(|reply| {
            assert_eq!(reply.session, 11);
            reply.result
        })
        .collect()
}

fn one(mut results: Vec<ActionResult>) -> ActionResult {
    assert_eq!(results.len(), 1);
    results.pop().unwrap()
}

#[test]
fn the_same_wait_has_one_deadline_and_one_recoverable_result() {
    let mut host = assigned(package());
    let mut reader = Reader::default();
    let b = limits(4, 8);
    let initial = reader.watch(1);
    let first = one(step(&mut host, std::slice::from_ref(&initial), b));
    assert_eq!(reader.accept(1, &first).unwrap().current.unwrap().tick, 0);
    let request = reader.watch(2);
    assert!(step(&mut host, std::slice::from_ref(&request), b).is_empty());
    assert!(step(&mut host, std::slice::from_ref(&request), limits(80, 8)).is_empty());
    let conflicts = step(&mut host, &[reader.poll(3), reader.watch(4), initial], b);
    assert_eq!(conflicts.len(), 3);
    for other in &conflicts[..2] {
        assert_eq!(other.status(), ActionStatus::Rejected);
        assert!(other.result.is_empty());
    }
    assert_eq!(conflicts[2], first);
    let answer = one(step(&mut host, &[], limits(80, 8)));
    assert_eq!(reader.accept(2, &answer).unwrap().current.unwrap().tick, 4);
    assert_eq!(one(step(&mut host, &[request], b)), answer);
    // The renewal missed a commit. Serve that gap immediately.
    let gap = one(step(&mut host, &[reader.watch(5)], b));
    assert_eq!(reader.accept(5, &gap).unwrap().current.unwrap().tick, 6);
}

#[test]
fn a_departure_discards_the_watch_and_expiry_rejects_it_without_reassigning_the_reader() {
    let mut draft = Draft::from_json(include_str!("../../../../osage-scenario/tests/data/score.json")).unwrap();
    draft.space.people[0].leaves = 121;
    let mut host = assigned(compile(&draft).unwrap());
    let b = limits(150, 8);
    let mut old = Reader::default();
    let first = one(step(&mut host, &[old.watch(1)], b));
    old.accept(1, &first).unwrap();
    assert!(step(&mut host, &[old.watch(2)], b).is_empty());
    host.leave(&Left { session: 11 });
    host.assign_player(&human(11), 10).unwrap();
    let mut reader = Reader::default();
    let fresh = one(step(&mut host, &[reader.watch(3)], b));
    reader.accept(3, &fresh).unwrap();
    assert_eq!(one(step(&mut host, &[old.watch(2)], b)).status(), ActionStatus::Rejected);
    // Renew late on purpose, then leave a watch outstanding past expiry.
    for t in 4..119 {
        host.step(&Tick(t)).unwrap();
    }
    let now = one(step(&mut host, &[reader.watch(4)], b));
    assert_eq!(reader.accept(4, &now).unwrap().current.unwrap().tick, 119);
    assert!(step(&mut host, &[reader.watch(5)], b).is_empty());
    let expired = one(step(&mut host, &[], b));
    assert_eq!(expired.status(), ActionStatus::Rejected);
    assert!(expired.result.is_empty());
    assert!(host.watches.is_empty());
}

#[test]
fn a_burst_wakes_once_then_the_ordinary_continuation_drains_the_instant() {
    let mut host = assigned(perceptions::with_correction());
    let b = limits(130, 1);
    let mut reader = Reader::default();
    let first = one(step(&mut host, &[reader.watch(1)], b));
    reader.accept(1, &first).unwrap();
    assert!(step(&mut host, &[reader.watch(2)], b).is_empty());
    for _ in 2..40 {
        assert!(step(&mut host, &[], b).is_empty());
    }
    for id in 2..=4 {
        let requests = if id == 2 { vec![] } else { vec![reader.watch(id)] };
        let result = one(step(&mut host, &requests, b));
        let page = reader.accept(id, &result).unwrap();
        assert_eq!(page.observations.len(), if id == 4 { 3 } else { 0 });
        assert!(page.observations.iter().all(|o| o.tick == 40));
        assert!(page.current.is_none());
    }
    let end = one(step(&mut host, &[reader.watch(5)], b));
    let current = reader.accept(5, &end).unwrap().current.unwrap();
    assert_eq!(current.tick, 43);
    assert!(!reader.finished());
}

#[test]
fn byte_limit_reprojects_a_shared_wake_from_the_acknowledged_cursor() {
    let mut host = assigned(compile(&super::channel::burst(1024)).unwrap());
    let b = limits(130, 1024);
    let mut reader = Reader::default();
    let first = one(step(&mut host, &[reader.watch(1)], b));
    reader.accept(1, &first).unwrap();
    let request = reader.watch(2);
    assert!(step(&mut host, std::slice::from_ref(&request), b).is_empty());
    for _ in 2..40 {
        assert!(step(&mut host, &[], b).is_empty());
    }
    let split = one(step(&mut host, &[], b));
    assert!(split.result.len() <= osage_scenario_client::MAX_PAGE_BYTES);
    assert!(host.watches.is_empty());
    assert_eq!(one(step(&mut host, &[request], limits(1, 1))), split);
    let prefix = reader.accept(2, &split).unwrap();
    assert!(prefix.current.is_none() && prefix.observations.is_empty());
    let mut total = 0;
    for id in 3..=10 {
        let result = one(step(&mut host, &[reader.watch(id)], b));
        assert!(result.result.len() <= osage_scenario_client::MAX_PAGE_BYTES);
        let page = reader.accept(id, &result).unwrap();
        assert!(page.observations.iter().all(|o| o.tick == 40));
        total += page.observations.len();
        if page.current.is_some() {
            assert_eq!(total, 1024);
            return;
        }
    }
    panic!("watch did not catch up");
}

#[test]
fn byte_limit_defers_only_the_final_situation_and_resumes_at_a_stationary_cut() {
    use osage_scenario_client::{MAX_PAGE_BYTES, wire::Page};
    let mut draft = super::channel::burst(1);
    draft.signals[0].dispatch = 128;
    let b = limits(130, 8);
    // Size the terminal snapshot with the longest possible random label.
    // Each extra possession contributes 20 digits and one comma.
    let mut probe = assigned(compile(&draft).unwrap());
    for t in 0..129 {
        probe.step(&Tick(t)).unwrap();
    }
    let answer = one(step(&mut probe, &[Reader::default().watch(1)], b));
    let mut page: Page = serde_json::from_slice(&answer.result).unwrap();
    page.stamp.assignment = [255; 16];
    assert!(page.finished);
    assert_eq!(page.observations.len(), 1);
    page.observations.clear();
    let count = (MAX_PAGE_BYTES - serde_json::to_vec(&page).unwrap().len()) / 21;
    let object = draft.objects[0].clone();
    draft.objects.extend((0..count as u64).map(|i| osage_scenario::Object { id: u64::MAX - i, ..object.clone() }));
    let mut host = assigned(compile(&draft).unwrap());
    for t in 0..128 {
        host.step(&Tick(t)).unwrap();
    }
    let mut reader = Reader::default();
    let initial = one(step(&mut host, &[reader.watch(1)], b));
    reader.accept(1, &initial).unwrap();
    let request = reader.watch(2);
    let event = one(step(&mut host, std::slice::from_ref(&request), b));
    let update = reader.accept(2, &event).unwrap();
    assert_eq!(update.observations.len(), 1);
    assert!(update.current.is_none() && !reader.finished());
    assert_eq!(one(step(&mut host, &[request], b)), event);
    let end = one(step(&mut host, &[reader.watch(3)], b));
    assert!(end.result.len() <= MAX_PAGE_BYTES);
    let update = reader.accept(3, &end).unwrap();
    assert!(update.observations.is_empty());
    assert_eq!(update.current.unwrap().tick, 129);
    assert!(reader.finished());
    assert_eq!(host.run().cut(), 130);
}

#[test]
fn changing_place_or_a_wait_can_wake_a_reader_without_a_message() {
    let mut draft = Draft::from_json(include_str!("../../../../osage-scenario/tests/data/ferry.json")).unwrap();
    // Isolate the personal wait from the attendant's simultaneous report.
    draft.signals.clear();
    let mut host = assigned(compile(&draft).unwrap());
    let b = limits(30, 2);
    let mut reader = Reader::default();
    let start = one(step(&mut host, &[reader.watch(1)], b));
    reader.accept(1, &start).unwrap();
    let choice = Choice { destination: 2, commitment: None, replace_since: None };
    let request = reader.choose(3, choice).unwrap();
    let results = step(&mut host, &[reader.watch(2), request], b);
    assert_eq!(results.len(), 2);
    assert_eq!((results[0].request_id, results[0].status()), (3, ActionStatus::Ok));
    let changed = reader.accept(2, &results[1]).unwrap();
    assert!(changed.observations.is_empty());
    assert_eq!(changed.current.unwrap().waiting_since, Some(1));
}

#[test]
fn the_last_silent_tick_completes_a_wait_even_after_an_ordinary_read() {
    let mut host = assigned(package());
    for tick in 0..127 {
        host.step(&Tick(tick)).unwrap();
    }
    let b = limits(200, 8);
    let mut reader = Reader::default();
    let current = one(step(&mut host, &[reader.poll(1)], b));
    reader.accept(1, &current).unwrap();
    assert!(step(&mut host, &[reader.watch(2)], b).is_empty());
    let result = one(step(&mut host, &[], b));
    assert_eq!(reader.accept(2, &result).unwrap().current.unwrap().tick, 129);
    assert!(reader.finished());
    let end = one(step(&mut host, &[reader.watch(3)], b));
    assert_eq!(reader.accept(3, &end).unwrap().current.unwrap().tick, 129);
    assert!(host.watches.is_empty());
}

const PEOPLE: u64 = 512;
const EARLY: u64 = 319;

fn crowd() -> Package {
    let mut d = Draft::from_json(include_str!("../../../../osage-scenario/tests/data/score.json")).unwrap();
    let mut body = d.space.people[0].clone();
    let mut role = d.cast[0].clone();
    role.offer = None;
    d.space.required.clear();
    d.space.people.clear();
    d.cast.clear();
    d.memories.clear();
    d.objectives.clear();
    d.agreements.clear();
    d.signals.clear();
    d.objects.clear();
    for actor in 1..=PEOPLE {
        body.id = actor;
        role.policy.actor = actor;
        role.policy.trusted = vec![actor];
        d.space.people.push(body.clone());
        d.cast.push(role.clone());
        d.memories.push(Memory {
            observation: Observation {
                id: actor,
                source: actor,
                recipient: actor,
                topic: 99,
                value: actor,
                revision: 1,
                observed: 0,
                delivered: 0,
                expires: None,
            },
            evidence: vec![10],
        });
        // Only one person notices anything at tick 3. Everyone gets an
        // individually distinguishable sight on the same tick later.
        for tick in if actor == EARLY { &[3, 7][..] } else { &[7][..] } {
            d.looks.push(Look {
                id: PEOPLE * tick + actor,
                actor,
                target: 2,
                search: None,
                subject: None,
                tick: *tick,
                topic: PEOPLE * tick + actor,
                revision: 1,
                radius_cm: 2000,
                evidence: vec![10],
            });
        }
    }
    compile(&d).unwrap()
}

#[test]
fn one_private_change_then_512_listeners_match_every_tick_polling() {
    let model = crowd();
    // Reverse the execution order for the second pair of timing samples.
    for first in [false, true] {
        let a = listen(&model, first);
        let b = listen(&model, !first);
        let ((baseline, full), (watched, reduced)) = if first { (b, a) } else { (a, b) };
        assert_eq!(first_difference(baseline.run().commits(), watched.run().commits()), None);
        assert_eq!(baseline.run().state(), watched.run().state());
        assert!(full > 3 * reduced);
    }
}

fn listen(model: &Package, watch: bool) -> (ScenarioHost, usize) {
    let mut host = ScenarioHost::new(Run::new(1, model.clone()), 1).unwrap();
    // Session and actor IDs differ. No mapping is supplied by the viewer.
    let mut readers = BTreeMap::new();
    for actor in 1..=PEOPLE {
        let session = 10_000 - actor;
        host.assign_player(&human(session), actor).unwrap();
        readers.insert(session, Reader::default());
    }
    let mut ready: Vec<_> = readers.keys().copied().collect();
    let mut bytes = 0;
    let mut calls = 0;
    let mut micros = Vec::new();
    for tick in 0..8 {
        let actions: Vec<_> = ready
            .drain(..)
            .map(|session| {
                let r = &readers[&session];
                let request = if watch { r.watch(tick + 1) } else { r.poll(tick + 1) };
                WorldAction { session, request, ..role_request() }
            })
            .collect();
        let start = std::time::Instant::now();
        let responses = host.exchange(&Tick(tick), &actions, limits(12, 1), |_, _, _| false).unwrap();
        micros.push(start.elapsed().as_micros());
        let count = match (watch, tick) {
            (false, _) | (true, 0 | 7) => PEOPLE,
            (true, 3) => 1,
            _ => 0,
        };
        assert_eq!(responses.len() as u64, count);
        calls += responses.len();
        for WorldActionReply { session, result } in responses {
            bytes += result.result.len();
            let actor = 10_000 - session;
            let reader = readers.get_mut(&session).unwrap();
            let expected_id = match (watch, tick, actor) {
                (true, 3, _) => 2,
                (true, 7, EARLY) => 5,
                (true, 7, _) => 2,
                _ => tick + 1,
            };
            let update = reader.accept(expected_id, &result).unwrap();
            let view = update.current.unwrap();
            assert_eq!((view.tick, view.person), (tick, actor));
            assert!(view.accounts.iter().all(|c| c.from == actor));
            if tick == 7 || (tick == 3 && actor == EARLY) {
                let [event] = update.observations.as_slice() else { panic!("expected exactly one sight") };
                assert_eq!(event.tick, tick);
                assert_eq!(
                    event.input,
                    Visible::Saw(Meaning { topic: PEOPLE * tick + actor, value: 2, cited_origin: None })
                );
            } else {
                assert!(update.observations.is_empty());
            }
            ready.push(session);
        }
    }
    assert!(host.watches.is_empty());
    eprintln!("watch={watch} calls={calls} bytes={bytes} exchange_us={micros:?}");
    (host, bytes)
}

#[test]
fn an_oversize_wake_and_a_smaller_world_budget_deliver_the_same_instant() {
    fn read(initial: usize) -> Vec<osage_scenario_client::Observation> {
        let mut host = assigned(compile(&super::channel::burst(1024)).unwrap());
        let mut reader = Reader::default();
        let b = limits(100, initial);
        let first = one(step(&mut host, &[reader.watch(1)], b));
        reader.accept(1, &first).unwrap();
        let request = reader.watch(2);
        assert!(step(&mut host, std::slice::from_ref(&request), b).is_empty());
        for _ in 2..40 {
            assert!(step(&mut host, &[], b).is_empty());
        }
        let mut result = one(step(&mut host, &[], b));
        let smaller = limits(100, 128);
        for id in 2..=10 {
            let retry = reader.watch(id);
            if id != 2 {
                result = one(step(&mut host, std::slice::from_ref(&retry), smaller));
            }
            assert_eq!(one(step(&mut host, &[retry], smaller)), result);
            let update = reader.accept(id, &result).unwrap();
            if !update.observations.is_empty() {
                assert_eq!(update.observations.len(), 1024);
                assert!(update.observations.iter().all(|o| o.tick == 40));
                return update.observations;
            }
            assert!(update.current.is_none());
        }
        panic!("lost observations after reducing the budget");
    }
    assert_eq!(read(1024), read(128));
}

#[test]
fn a_reduced_tick_budget_and_a_missed_exchange_never_skip_an_observation() {
    let mut host = assigned(package());
    let b = limits(100, 1);
    let mut reader = Reader::default();
    let first = one(step(&mut host, &[reader.watch(1)], b));
    reader.accept(1, &first).unwrap();
    assert!(step(&mut host, &[reader.watch(2)], b).is_empty());
    for t in 2..=40 {
        host.step(&Tick(t)).unwrap();
    }
    let partial = one(step(&mut host, &[], limits(12, 1)));
    let update = reader.accept(2, &partial).unwrap();
    assert!(update.current.is_none() && update.observations.is_empty());
    let next = one(step(&mut host, &[reader.watch(3)], b));
    let event = reader.accept(3, &next).unwrap();
    assert_eq!(event.observations.len(), 1);
    assert_eq!(event.observations[0].tick, 40);
}

fn meeting() -> Package {
    let mut d = Draft::from_json(include_str!("../../../../osage-scenario/tests/data/verse.json")).unwrap();
    d.signals.clear();
    d.cast[0].playable = true;
    d.space.people[0].at = 4;
    d.cast[0].goals.remove(0);
    d.cast[0].goals[0].opens = 0;
    d.cast[0].goals[0].estimated_ticks = 0;
    d.cast[0].offer.as_mut().unwrap().wait_for_recipient =
        Some(osage_scenario::WaitForRecipient { protect_higher_priority: false, evidence: vec![10] });
    // The carrier cannot see the lender's decision to leave at tick 3.
    d.space.people[4].at = 1;
    d.cast[4].mobile = true;
    d.cast[4].goals = d.cast[0].goals.clone();
    d.cast[4].goals[0].opens = 3;
    let mut location = d.memories[2].clone();
    location.observation.id = 7;
    location.observation.recipient = 50;
    location.observation.source = 50;
    d.memories.push(location);
    d.agreements[0].start = 6;
    d.cast[1].mobile = true;
    d.cast[1].playable = true;
    d.space.people[1].at = 4;
    compile(&d).unwrap()
}

#[test]
fn the_meeting_wakes_only_the_opted_in_carrier_and_never_reveals_a_future_visit() {
    let b = limits(20, 8);
    let mut histories = Vec::new();
    for (enabled, watch) in [(true, true), (true, false), (false, true)] {
        let mut host = assigned(meeting());
        host.assign_player(&human(12), 20).unwrap();
        let mut reader = Reader::with_max_observations_per_tick(0);
        if enabled {
            reader = reader.with_meetings();
        }
        let first = one(step(&mut host, &[reader.poll(1)], b));
        assert_eq!(reader.accept(1, &first).unwrap().current.unwrap().meeting, None);
        let choice = Choice { destination: 4, commitment: Some(2), replace_since: None };
        let mut updates = Vec::new();
        let mut pending = None;
        for tick in 1..=6 {
            let mut asks = Vec::new();
            if tick == 1 {
                asks.push(reader.choose(10, choice).unwrap());
            }
            if pending.is_none() {
                let id = tick + 20;
                asks.push(if watch { reader.watch(id) } else { reader.poll(id) });
                pending = Some(id);
            }
            let replies = step(&mut host, &asks, b);
            assert!(host.view(12).unwrap().meeting.is_none());
            if tick == 1 {
                assert_eq!((replies[0].request_id, replies[0].status()), (10, ActionStatus::Ok));
            }
            for result in replies.into_iter().filter(|r| r.request_id != 10) {
                let page = reader.accept(pending.take().unwrap(), &result).unwrap();
                assert!(page.observations.is_empty());
                let current = page.current.unwrap();
                assert_eq!(current.tick, tick);
                assert_eq!(current.waiting_since, None);
                let value: serde_json::Value = serde_json::from_slice(&result.result).unwrap();
                if enabled && tick < 6 {
                    let info = current.meeting.unwrap();
                    assert_eq!((info.commitment, info.recipient, info.object), (2, 50, 77));
                    assert_eq!(info.offered, tick == 5);
                    assert_eq!(
                        value["current"]["meeting"],
                        serde_json::json!({
                            "commitment":2, "recipient":50, "object":77, "offered":tick == 5
                        })
                    );
                } else {
                    assert!(current.meeting.is_none());
                    assert!(value["current"].get("meeting").is_none());
                }
                assert_eq!(current.possessions.is_empty(), tick == 6);
                updates.push(tick);
            }
        }
        assert_eq!(
            updates,
            match (enabled, watch) {
                (true, true) => vec![1, 5, 6],
                (true, false) => (1..=6).collect(),
                _ => vec![6],
            }
        );
        histories.push(host);
    }
    for pair in histories.windows(2) {
        assert_eq!(first_difference(pair[0].run().commits(), pair[1].run().commits()), None);
    }
}

#[test]
fn a_retry_cannot_change_the_private_projection_and_reassignment_can_choose_again() {
    let mut host = assigned(meeting());
    let reader = Reader::default().with_meetings();
    let plain = Reader::default();
    let b = limits(20, 8);
    let first = one(step(&mut host, &[reader.poll(1)], b));
    let denied = one(step(&mut host, &[plain.poll(2)], b));
    assert_eq!(denied.status(), ActionStatus::Rejected);
    assert!(denied.result.is_empty());
    assert_eq!(one(step(&mut host, &[reader.poll(1)], b)), first);
    host.leave(&Left { session: 11 });
    host.assign_player(&human(11), 10).unwrap();
    assert_eq!(one(step(&mut host, &[plain.poll(3)], b)).status(), ActionStatus::Ok);
}

#[test]
fn the_controller_receives_only_their_own_result_in_time_to_use_the_last_decision() {
    use osage_scenario::{OutcomeMemory, minds::Target};
    use osage_scenario_client::{Account, Advice};

    for (pursue, outcome, end) in [(true, 71, 3), (false, 72, 4)] {
        let mut d = Draft::from_json(include_str!("../../../../osage-scenario/tests/data/verse.json")).unwrap();
        d.signals.clear();
        d.agreements.clear();
        d.cast[1].mobile = true;
        d.cast[1].playable = true;
        let actor = &mut d.cast[0];
        actor.playable = true;
        actor.offer = None;
        actor.outcome_memories.push(OutcomeMemory {
            goal: 2,
            id: 987654,
            topic: 52,
            met: 71,
            missed: 72,
            revision: 1,
            evidence: vec![10],
        });
        let first = &mut actor.goals[1];
        first.opens = 0;
        first.before = 5;
        let next = &mut actor.goals[0];
        next.opens = 0;
        next.topic = 52;
        next.before = end + 2;
        next.estimated_ticks = 0;
        next.targets = vec![Target { value: 71, target: 4 }, Target { value: 72, target: 4 }];
        let mut host = assigned(compile(&d).unwrap());
        host.assign_player(&human(12), 20).unwrap();
        let b = limits(12, 8);
        let mut reader = Reader::with_max_observations_per_tick(0);
        let first = one(step(&mut host, &[reader.poll(1)], b));
        let current = reader.accept(1, &first).unwrap().current.unwrap();
        assert_eq!(current.commitments[0].advice, Advice::NeedInformation);
        let choice = Choice { destination: 4, commitment: pursue.then_some(2), replace_since: None };
        let submit = reader.choose(2, choice).unwrap();
        assert_eq!(one(step(&mut host, &[submit], b)).status(), ActionStatus::Ok);
        for tick in 2..end {
            step(&mut host, &[], b);
            assert!(host.briefing(11).unwrap().claims.iter().all(|c| c.topic != 52), "tick {tick}");
        }
        let reply = one(step(&mut host, &[reader.watch(3)], b));
        let update = reader.accept(3, &reply).unwrap();
        assert!(update.observations.is_empty());
        let current = update.current.unwrap();
        assert_eq!(current.tick, end);
        assert!(
            current
                .accounts
                .contains(&Account { from: 10, content: Meaning { topic: 52, value: outcome, cited_origin: None } })
        );
        assert_eq!(current.commitments.len(), 1);
        assert_eq!(current.commitments[0].advice, Advice::Destination(4));
        assert!(host.briefing(12).unwrap().claims.iter().all(|c| c.topic != 52));
        assert!(!std::str::from_utf8(&reply.result).unwrap().contains("987654"));
        let order = reader.choose(4, Choice { commitment: Some(1), ..choice }).unwrap();
        assert_eq!(one(step(&mut host, &[order], b)).status(), ActionStatus::Ok);
        assert_eq!(host.run().state().unfinished(10, 1), Some(false));
    }
}
