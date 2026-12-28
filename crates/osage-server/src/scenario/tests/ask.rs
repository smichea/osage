// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

use super::*;
use crate::scenario::channel::PlayerCommand;
use osage_scenario::{AlternativeReport, Cause, Inquiry, Medium, archive, explain};
use osage_scenario_client::{Advice, Ask, Contradict, Tell};

const REQUEST: Ask = Ask { recipient: 30, topic: 50, commitment: Some(1) };

fn workshop() -> Draft {
    let mut d = Draft::from_json(include_str!("../../../../osage-scenario/tests/data/verse.json")).unwrap();
    let role = &mut d.cast[0];
    role.playable = true;
    role.goals.truncate(1);
    role.goals[0].opens = 0;
    role.goals[0].before = d.duration;
    role.offer = None;
    d.agreements.clear();
    d.cast[2].mobile = true;
    d.cast[2].playable = true;
    let mut answer = d.signals.remove(1);
    answer.dispatch = 2;
    answer.before = Some(5);
    answer.inquiry =
        Some(Inquiry { wait: false, opens: 1, delay: 1, medium: Medium::Together, goal: Some(1), evidence: vec![10] });
    d.signals = vec![answer];
    d
}

fn start(d: &Draft, hz: u32) -> ScenarioHost {
    let mut host = ScenarioHost::new(Run::new(1, compile(d).unwrap()), hz).unwrap();
    host.assign_player(&human(11), 10).unwrap();
    host.assign_player(&human(12), 30).unwrap();
    host
}

fn action(session: u64, request: ActionRequest) -> WorldAction {
    WorldAction { session, request, ..role_request() }
}

fn permit(actor: u64, _: &WorldAction, command: PlayerCommand) -> bool {
    match command {
        PlayerCommand::Ask(q) => actor == 10 && q == REQUEST,
        PlayerCommand::Contradict(c) => {
            actor == 30 && c.recipient == 10 && c.topic == 50 && matches!((c.believed, c.said), (701, 702) | (702, 701))
        }
        PlayerCommand::Tell(c) => actor == 30 && c.recipient == 10 && c.topic == 50,
        PlayerCommand::Choose(c) => actor == 10 && matches!(c.destination, 2 | 3),
    }
}

// Submit immediately after the previous commit. No simulated time passes
// while interpreting a reply. This measures logical clocks only.
fn advance(host: &mut ScenarioHost, requests: &[WorldAction]) -> Vec<WorldActionReply> {
    let cut = host.run().cut();
    let mut out = Vec::new();
    for step in 0..host.region_hz {
        let next = Tick(host.previous.map_or(0, |tick| tick + 1));
        let input = if step == 0 { requests } else { &[] };
        out.extend(host.exchange_with_policy(&next, input, limits(8, 4), permit).unwrap());
        if host.run().cut() != cut {
            break;
        }
    }
    assert_eq!(host.run().cut(), cut + 1);
    out
}

fn take(replies: &mut Vec<WorldActionReply>, session: u64, id: u64) -> ActionResult {
    let pos = replies.iter().position(|r| r.session == session && r.result.request_id == id).expect("reply due");
    let r = replies.remove(pos).result;
    assert_eq!(r.status(), ActionStatus::Ok, "{}", r.reason);
    r
}

#[test]
fn two_players_ask_answer_then_follow_the_actual_directions_on_three_clocks() {
    let mut listener_pages = BTreeMap::new();
    for (account, said, desk) in [(701, 701, 2), (702, 702, 3), (701, 702, 3), (702, 701, 2)] {
        let mut d = workshop();
        d.memories[1].observation.value = account;
        if account != said {
            d.signals[0].alternative =
                Some(AlternativeReport { believed: account, said, motive: None, evidence: vec![10] });
        }
        let mut reference = None;
        for hz in [1, 30, 60] {
            let mut host = start(&d, hz);
            let mut asker = Reader::default();
            let mut witness = Reader::default();
            let mut replies = advance(&mut host, &[action(11, asker.watch(1)), action(12, witness.watch(1))]);
            let opened = asker.accept(1, &take(&mut replies, 11, 1)).unwrap().current.unwrap();
            let goal = &opened.commitments[0];
            assert_eq!(goal.advice, Advice::NeedInformation);
            let known = witness.accept(1, &take(&mut replies, 12, 1)).unwrap().current.unwrap().accounts[0].content;
            assert!(replies.is_empty());
            let request = Ask { recipient: 30, topic: goal.topic, commitment: Some(goal.key) };
            let ask = asker.ask(2, request).unwrap();
            let mut replies = advance(
                &mut host,
                &[
                    action(11, asker.watch(3)),
                    action(12, witness.watch(2)),
                    action(11, ask.clone()),
                    action(11, ask.clone()),
                ],
            );
            let receipt = take(&mut replies, 11, 2);
            assert!(receipt.result.is_empty() && receipt.reason.is_empty() && replies.is_empty());
            let mut replies = advance(&mut host, &[]);
            let page = witness.accept(2, &take(&mut replies, 12, 2)).unwrap();
            assert!(replies.is_empty());
            assert_eq!(page.observations.len(), 1);
            let heard = &page.observations[0];
            assert_eq!(heard.tick, 2);
            let Visible::Asked { by, about } = heard.input else { panic!("no question") };
            assert_eq!((by, about), (10, known.topic));
            let answer = if account == said {
                witness.tell(3, Tell { recipient: by, topic: about, value: known.value })
            } else {
                witness.contradict(3, Contradict { recipient: by, topic: about, believed: known.value, said })
            }
            .unwrap();
            let mut replies = advance(&mut host, &[action(12, answer.clone()), action(12, answer)]);
            assert!(take(&mut replies, 12, 3).result.is_empty() && replies.is_empty());
            let mut replies = advance(&mut host, &[]);
            let page = asker.accept(3, &take(&mut replies, 11, 3)).unwrap();
            assert!(replies.is_empty());
            assert_eq!(page.observations.len(), 1);
            assert_eq!(page.observations[0].tick, 4);
            assert_eq!(host.belief(12, 50), Some(Belief::Known(account)));
            assert_eq!(host.belief(11, 50), Some(Belief::Known(said)));
            assert_eq!(
                page.observations[0].input,
                Visible::Received { from: 30, content: osage_scenario_client::Meaning { value: said, ..known } }
            );
            let goal = &page.current.as_ref().unwrap().commitments[0];
            let Advice::Destination(destination) = goal.advice else { panic!("no direction") };
            let travel = Choice { destination, commitment: Some(goal.key), replace_since: None };
            // Different private intentions with identical wording must
            // produce the same observations, accounts and personal advice.
            if let Some(prior) = listener_pages.get(&said) {
                assert_eq!(prior, &page);
            } else {
                listener_pages.insert(said, page);
            }
            let mut replies = advance(&mut host, &[action(11, asker.choose(4, travel).unwrap())]);
            assert!(take(&mut replies, 11, 4).result.is_empty() && replies.is_empty());
            // The account is now known. Retrying the first instruction
            // still retrieves its acknowledgement, without asking again.
            let mut replies = advance(&mut host, &[action(11, ask)]);
            assert_eq!(take(&mut replies, 11, 2), receipt);
            assert!(replies.is_empty());
            let mut replies = advance(&mut host, &[action(11, asker.poll(5))]);
            let mut page = asker.accept(5, &take(&mut replies, 11, 5)).unwrap().current.unwrap();
            // The poll is immediate. At a faster region rate the first
            // update after tick 6 still sees a journey in progress.
            if hz > 1 {
                assert_eq!((page.tick, page.place), (6, None));
                assert!(replies.is_empty());
                let next = Tick(host.previous.unwrap() + 1);
                replies =
                    host.exchange_with_policy(&next, &[action(11, asker.watch(6))], limits(8, 4), permit).unwrap();
                page = asker.accept(6, &take(&mut replies, 11, 6)).unwrap().current.unwrap();
                assert!(asker.finished());
            }
            assert_eq!((page.tick, page.place), (7, Some(desk)));
            assert!(replies.is_empty());
            let run = host.run();
            assert_eq!(run.state().manual_roles().collect::<Vec<_>>(), [10, 30]);
            assert_eq!(run.commits().flat_map(|c| &c.input.asks).count(), 1);
            let event = run.commits().next_back().unwrap().receipt.events.first().unwrap();
            assert_eq!((event.tick, event.actor, event.place), (7, 10, desk));
            let proof = explain(run, Cause::Event(event.id)).unwrap();
            let choice = Cause::Contradiction { signal: 5, believed: account, said };
            assert_eq!(proof.steps.contains_key(&choice), account != said);
            assert_eq!(run.commits().flat_map(|c| c.receipt.contradictions()).count(), usize::from(account != said));
            for cause in [
                Cause::Ask { tick: 1, actor: 10 },
                Cause::Question(5),
                Cause::QuestionHeard(5),
                Cause::Statement { tick: 3, actor: 30 },
                Cause::Dispatch(5),
                Cause::Observation(5),
                Cause::Attempt { tick: 5, actor: 10 },
            ] {
                assert!(proof.steps.contains_key(&cause), "missing {cause:?}");
            }
            let bytes = archive::save(run).unwrap();
            assert_eq!(reference.get_or_insert_with(|| bytes.clone()), &bytes);
        }
    }
}

fn open(host: &mut ScenarioHost) -> Reader {
    let mut reader = Reader::default();
    let mut replies = advance(host, &[action(11, reader.poll(1))]);
    reader.accept(1, &take(&mut replies, 11, 1)).unwrap();
    reader
}

fn unavailable(result: ActionResult) {
    assert_eq!(result.status(), ActionStatus::Rejected);
    assert_eq!(result.reason, "unavailable");
    assert!(result.result.is_empty());
}

#[test]
fn the_asker_cannot_distinguish_silence_from_a_missing_channel_or_failed_contact() {
    let mut baseline = None;
    for case in 0..4 {
        let mut d = workshop();
        if case == 1 {
            d.signals[0].inquiry.as_mut().unwrap().medium = Medium::Directed { from: 2, to: 1 };
        } else if case == 2 {
            d.signals.clear();
        }
        let mut host = start(&d, 1);
        let mut reader = open(&mut host);
        // Asking after the last useful dispatch still gets the same
        // acknowledgement while the personal need remains open.
        if case == 3 {
            for _ in 1..4 {
                assert!(advance(&mut host, &[]).is_empty());
            }
        }
        let mut replies = advance(&mut host, &[action(11, reader.ask(2, REQUEST).unwrap())]);
        let ack = take(&mut replies, 11, 2);
        assert!(replies.is_empty() && ack.result.is_empty());
        assert_eq!(baseline.get_or_insert_with(|| ack.clone()), &ack);
        while host.run().cut() < 7 {
            assert!(advance(&mut host, &[]).is_empty());
        }
        let mut replies = advance(&mut host, &[action(11, reader.watch(3))]);
        let update = reader.accept(3, &take(&mut replies, 11, 3)).unwrap();
        assert!(update.observations.is_empty());
        assert!(update.current.unwrap().accounts.iter().all(|c| c.content.topic != 50));
        assert_eq!(host.run().commits().flat_map(|c| &c.receipt.questions).count(), usize::from(case == 0));
        assert_eq!(host.run().commits().flat_map(|c| &c.receipt.asking).count(), usize::from(case <= 1));
    }
}

#[test]
fn old_adapters_do_not_grant_questions_and_changing_the_payload_cannot_replace_the_pending_choice() {
    let mut host = start(&workshop(), 30);
    let reader = open(&mut host);
    let ask = reader.ask(2, REQUEST).unwrap();
    unavailable(one(step(&mut host, std::slice::from_ref(&ask), limits(8, 4))));
    let responses = host
        .exchange_with_speech(&Tick(2), &[action(11, ask.clone())], limits(8, 4), |_, _, _| true, |_, _, _| true)
        .unwrap();
    assert_eq!(responses.len(), 1);
    unavailable(responses.into_iter().next().unwrap().result);
    let mut forged = ask.clone();
    let mut body: serde_json::Value = serde_json::from_slice(&forged.arguments).unwrap();
    body["choice"]["actor"] = 30.into();
    forged.arguments = serde_json::to_vec(&body).unwrap();
    let bad = [
        action(11, forged),
        action(11, ActionRequest { target: 30, ..ask.clone() }),
        action(11, ActionRequest { action: osage_scenario_client::TELL.into(), ..ask.clone() }),
        action(12, ask.clone()),
        action(11, reader.ask(2, Ask { recipient: 20, ..REQUEST }).unwrap()),
        WorldAction { role: Role::Observer, ..action(11, ask.clone()) },
    ];
    let replies = host.exchange_with_policy(&Tick(3), &bad, limits(8, 4), permit).unwrap();
    assert_eq!(replies.len(), bad.len());
    for r in replies {
        unavailable(r.result);
    }
    let accepted = action(11, ask);
    assert_eq!(host.ask(&accepted, REQUEST), Ok(Admission::Queued));
    assert_eq!(host.ask(&accepted, Ask { commitment: None, ..REQUEST }), Err(Rejection::ConflictingRequest));
    assert_eq!(host.order(&accepted, 3), Err(Rejection::ConflictingRequest));
    let claim = Tell { recipient: 30, topic: 51, value: 4 };
    assert_eq!(host.tell(&accepted, claim), Err(Rejection::ConflictingRequest));
    assert_eq!(host.order(&role_request(), 2), Err(Rejection::Busy));
    let mut replies = advance(&mut host, std::slice::from_ref(&accepted));
    let ack = take(&mut replies, 11, 2);
    assert!(replies.is_empty());
    let refused =
        host.exchange_with_policy(&Tick(31), std::slice::from_ref(&accepted), limits(8, 4), |_, _, _| false).unwrap();
    assert_eq!(refused.len(), 1);
    unavailable(refused.into_iter().next().unwrap().result);
    let mut replies = advance(&mut host, &[accepted]);
    assert_eq!(take(&mut replies, 11, 2), ack);
    assert_eq!(host.run().commits().flat_map(|c| &c.receipt.questions).count(), 1);
}

#[test]
fn replacement_loses_the_question_and_the_old_reader_cannot_reissue_it() {
    let mut host = start(&workshop(), 30);
    let reader = open(&mut host);
    let old = action(11, reader.ask(2, REQUEST).unwrap());
    assert!(host.exchange_with_policy(&Tick(1), std::slice::from_ref(&old), limits(8, 4), permit).unwrap().is_empty());
    host.leave(&Left { session: 11 });
    host.assign_player(&human(11), 10).unwrap();
    assert!(advance(&mut host, &[]).is_empty());
    assert!(host.run().commits().next_back().unwrap().input.asks.is_empty());
    let fresh = open(&mut host);
    let mut replies = advance(&mut host, &[old, action(11, fresh.ask(4, REQUEST).unwrap())]);
    assert_eq!(replies.len(), 2);
    take(&mut replies, 11, 4);
    unavailable(replies.pop().unwrap().result);
    assert_eq!(host.run().commits().flat_map(|c| &c.input.asks).count(), 1);
}

#[test]
fn learning_the_answer_while_queued_cancels_the_question_and_its_retries() {
    let mut d = workshop();
    let mut direct =
        Draft::from_json(include_str!("../../../../osage-scenario/tests/data/verse.json")).unwrap().signals.remove(0);
    direct.dispatch = 0;
    d.signals.push(direct);
    let mut host = start(&d, 30);
    let reader = open(&mut host);
    let request = reader.ask(2, REQUEST).unwrap();
    for _ in 0..2 {
        let mut replies = advance(&mut host, &[action(11, request.clone())]);
        assert_eq!(replies.len(), 1);
        unavailable(replies.pop().unwrap().result);
        assert_eq!(host.belief(11, 50), Some(Belief::Known(701)));
    }
    assert_eq!(host.run().commits().flat_map(|c| &c.input.asks).count(), 1);
    assert_eq!(host.run().commits().flat_map(|c| &c.receipt.asking).count(), 0);
}

#[test]
fn every_role_asks_one_neighbour_and_answers_another_independently_of_session_order() {
    ring(false);
    ring(true);
}

fn ring(mixed: bool) {
    let mut d = Draft::from_json(include_str!("../../../../osage-scenario/tests/data/sighting.json")).unwrap();
    let mut person = d.space.people[0].clone();
    let mut role = d.cast[0].clone();
    role.mobile = true;
    role.playable = true;
    let mut signal = d.signals[0].clone();
    signal.before = Some(4);
    signal.delay = 1;
    signal.medium = Medium::Together;
    signal.inquiry =
        Some(Inquiry { wait: false, opens: 1, delay: 1, medium: Medium::Together, goal: None, evidence: vec![10] });
    d.cast.clear();
    d.space.people.clear();
    d.looks.clear();
    d.signals.clear();
    let next = |id| id % PEOPLE + 1;
    for actor in 1..=PEOPLE {
        let neighbour = next(actor);
        person.id = actor;
        role.policy.actor = actor;
        role.policy.topic = neighbour;
        role.policy.trusted = vec![actor, neighbour];
        d.space.people.push(person.clone());
        d.cast.push(role.clone());
        d.memories.push(Memory {
            observation: Observation {
                id: actor,
                source: actor,
                recipient: actor,
                topic: actor,
                value: 10_000 + actor,
                revision: 1,
                observed: 0,
                delivered: 0,
                expires: None,
            },
            evidence: vec![10],
        });
        signal.id = PEOPLE + actor;
        signal.recipient = actor;
        signal.source = neighbour;
        signal.topic = neighbour;
        signal.alternative = mixed.then(|| AlternativeReport {
            believed: 10_000 + neighbour,
            said: 20_000 + neighbour,
            motive: None,
            evidence: vec![10],
        });
        d.signals.push(signal.clone());
    }
    let departs = |actor: u64| mixed && actor.is_multiple_of(2);
    let package = compile(&d).unwrap();
    let mut baseline = None;
    for reverse in [false, true] {
        let mut host = ScenarioHost::new(Run::new(1, package.clone()), 1).unwrap();
        let mut players = BTreeMap::new();
        for actor in 1..=PEOPLE {
            let session = if reverse { PEOPLE + 1 - actor } else { actor };
            host.assign_player(&human(session), actor).unwrap();
            players.insert(session, (actor, Reader::default(), None::<Tell>));
        }
        let mut counts = [0; 2];
        for tick in 0..5 {
            let id = tick + 1;
            let mut input: Vec<_> = players
                .iter()
                .map(|(&session, (actor, reader, answer))| {
                    let other = next(*actor);
                    action(
                        session,
                        match tick {
                            1 => reader.ask(id, Ask { recipient: other, topic: other, commitment: None }).unwrap(),
                            3 if departs(*actor) => {
                                let Tell { recipient, topic, value } = answer.unwrap();
                                reader
                                    .contradict(
                                        id,
                                        Contradict { recipient, topic, believed: value, said: 20_000 + actor },
                                    )
                                    .unwrap()
                            }
                            3 => reader.tell(id, answer.unwrap()).unwrap(),
                            _ => reader.poll(id),
                        },
                    )
                })
                .collect();
            // The BTreeMap is in session order. The second assignment
            // reverses the order in which the same actors submit.
            if tick == 1 || tick == 3 {
                // Add one identical retry per sender in reverse order.
                for i in (0..input.len()).rev() {
                    input.push(action(input[i].session, input[i].request.clone()));
                }
            }
            let replies = host
                .exchange_with_policy(&Tick(tick), &input, limits(4, 2), |actor, _, c| match c {
                    PlayerCommand::Ask(q) => q.recipient == next(actor) && q.topic == q.recipient,
                    PlayerCommand::Tell(t) => next(t.recipient) == actor && t.topic == actor,
                    PlayerCommand::Contradict(t) => next(t.recipient) == actor && t.topic == actor && departs(actor),
                    PlayerCommand::Choose(_) => false,
                })
                .unwrap();
            assert_eq!(replies.len(), PEOPLE as usize);
            for r in replies {
                let (actor, reader, answer) = players.get_mut(&r.session).unwrap();
                assert_eq!(r.result.status(), ActionStatus::Ok);
                if tick == 1 || tick == 3 {
                    assert!(r.result.result.is_empty());
                    continue;
                }
                let page = reader.accept(id, &r.result).unwrap();
                let current = page.current.unwrap();
                assert_eq!(current.person, *actor);
                assert_eq!(current.accounts.len(), if tick == 4 { 2 } else { 1 });
                if tick == 0 {
                    assert!(page.observations.is_empty());
                    continue;
                }
                assert_eq!(page.observations.len(), 1);
                match page.observations[0].input {
                    Visible::Asked { by, about } if tick == 2 => {
                        assert_eq!((next(by), about), (*actor, *actor));
                        let content = current.accounts[0].content;
                        assert_eq!(content.topic, about);
                        *answer = Some(Tell { recipient: by, topic: about, value: content.value });
                        counts[0] += 1;
                    }
                    Visible::Received { from, content } if tick == 4 => {
                        let expected = if departs(from) { 20_000 } else { 10_000 };
                        assert_eq!((from, content.topic, content.value), (next(*actor), from, expected + from));
                        assert_eq!(host.belief(r.session, *actor), Some(Belief::Known(10_000 + *actor)));
                        counts[1] += 1;
                    }
                    _ => panic!("unexpected personal input"),
                }
            }
        }
        assert_eq!(counts, [PEOPLE, PEOPLE]);
        let different = host.run().commits().flat_map(|c| c.receipt.contradictions()).count();
        assert_eq!(different, if mixed { PEOPLE as usize / 2 } else { 0 });
        let bytes = archive::save(host.run()).unwrap();
        println!(
            "{} questions and {} replies, {different} alternatives, {} archive bytes, reversed assignments {reverse}",
            counts[0],
            counts[1],
            bytes.len()
        );
        assert_eq!(baseline.get_or_insert_with(|| bytes.clone()), &bytes);
    }
}

#[test]
fn an_alternative_is_bound_to_the_assignment_both_values_and_a_specific_world_permission() {
    let claim = Contradict { recipient: 10, topic: 50, believed: 702, said: 701 };
    let mut baseline = None;
    for case in 0..4 {
        let mut d = workshop();
        let reply = &mut d.signals[0];
        reply.dispatch = 1;
        reply.inquiry = None;
        reply.before = None;
        reply.alternative = Some(AlternativeReport { believed: 702, said: 701, motive: None, evidence: vec![10] });
        match case {
            0 => {}
            1 => reply.alternative = None,
            2 => reply.medium = Medium::Directed { from: 2, to: 1 },
            _ => d.signals.clear(),
        }
        let mut host = start(&d, 30);
        let mut reader = Reader::default();
        let mut replies = advance(&mut host, &[action(12, reader.poll(1))]);
        reader.accept(1, &take(&mut replies, 12, 1)).unwrap();
        let send = action(12, reader.contradict(2, claim).unwrap());
        let again = std::slice::from_ref(&send);
        let old = host.exchange_with_speech(&Tick(1), again, limits(8, 4), |_, _, _| true, |_, _, _| true).unwrap();
        unavailable(old.into_iter().next().unwrap().result);
        let mut forged = send.request.clone();
        let mut body: serde_json::Value = serde_json::from_slice(&forged.arguments).unwrap();
        body["choice"]["actor"] = 30.into();
        forged.arguments = serde_json::to_vec(&body).unwrap();
        let bad = [
            action(12, forged),
            action(12, ActionRequest { action: osage_scenario_client::TELL.into(), ..send.request.clone() }),
            action(11, send.request.clone()),
            action(12, reader.contradict(2, Contradict { said: 703, ..claim }).unwrap()),
            action(12, reader.contradict(2, Contradict { believed: 701, said: 702, ..claim }).unwrap()),
            WorldAction { role: Role::Observer, ..action(12, send.request.clone()) },
        ];
        let replies = host.exchange_with_policy(&Tick(2), &bad, limits(8, 4), permit).unwrap();
        assert_eq!(replies.len(), bad.len());
        for r in replies {
            unavailable(r.result);
        }
        assert_eq!(host.contradict(&send, Contradict { said: 702, ..claim }), Err(Rejection::Unavailable));
        assert!(host.exchange_with_policy(&Tick(3), again, limits(8, 4), permit).unwrap().is_empty());
        for changed in [Contradict { believed: 703, ..claim }, Contradict { said: 703, ..claim }] {
            assert_eq!(host.contradict(&send, changed), Err(Rejection::ConflictingRequest));
        }
        assert_eq!(host.tell(&send, Tell { recipient: 10, topic: 50, value: 702 }), Err(Rejection::ConflictingRequest));
        let mut replies = advance(&mut host, again);
        let ack = take(&mut replies, 12, 2);
        assert!(replies.is_empty() && ack.result.is_empty());
        assert_eq!(baseline.get_or_insert_with(|| ack.clone()), &ack);
        let denied = host.exchange_with_policy(&Tick(31), again, limits(8, 4), |_, _, _| false).unwrap();
        unavailable(denied.into_iter().next().unwrap().result);
        let mut replies = advance(&mut host, again);
        assert_eq!(take(&mut replies, 12, 2), ack);
        assert_eq!(host.belief(11, 50), Some(if case == 0 { Belief::Known(701) } else { Belief::Unknown }));
        assert_eq!(host.belief(12, 50), Some(Belief::Known(702)));
        host.leave(&Left { session: 12 });
        host.assign_player(&human(12), 30).unwrap();
        assert!(advance(&mut host, &[]).is_empty());
        let fresh = Reader::default();
        let mut replies = advance(&mut host, &[action(12, reader.poll(4)), action(12, fresh.poll(5))]);
        take(&mut replies, 12, 5);
        unavailable(replies.pop().unwrap().result);
        unavailable(advance(&mut host, again).pop().unwrap().result);
        assert_eq!(host.run().commits().flat_map(|c| &c.input.contradictions).count(), 1);
    }
}
