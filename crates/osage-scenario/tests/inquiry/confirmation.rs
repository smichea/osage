// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

use super::*;

fn witness() -> Draft {
    let mut d = verse();
    let mut hypothesis = d.history.assertions[0].clone();
    hypothesis.id = 11;
    hypothesis.subject = 20;
    hypothesis.property = "confidence".into();
    hypothesis.value = "Ask another reader before passing on an attribution".into();
    d.history.assertions.push(hypothesis);
    let listener = &mut d.cast[0];
    listener.goals.truncate(1);
    listener.goals[0].opens = 0;
    listener.goals[0].before = d.duration;
    listener.offer = None;
    listener.attributions.clear();
    listener.requirements.clear();
    d.agreements.clear();
    let speaker = &mut d.cast[1];
    speaker.policy.trusted.push(30);
    speaker.attributions =
        vec![Attribution { observation: 1, stated_origin: 101 }, Attribution { observation: 5, stated_origin: 102 }];
    let inquiry =
        |goal| Inquiry { opens: 0, delay: 1, medium: Medium::Together, goal, wait: false, evidence: vec![10] };
    d.signals.truncate(2);
    let reply = &mut d.signals[0];
    reply.inquiry = Some(inquiry(Some(1)));
    reply.before = Some(6);
    reply.confirmation = Some(Confirmation { minimum: 2, consult: vec![5], evidence: vec![11] });
    let consult = &mut d.signals[1];
    consult.recipient = 20;
    consult.dispatch = 1;
    consult.before = Some(5);
    consult.inquiry = Some(inquiry(None));
    d
}

fn ordinary(d: &Draft) -> Run<Package> {
    play(d, |_| Frame::default())
}

fn messages(r: &Run<Package>, actor: u64) -> Vec<Perception> {
    project_perceptions(r, &[(actor, 0..r.cut())].into()).unwrap().remove(&actor).unwrap()
}

fn attempts(r: &Run<Package>) -> Vec<(u64, u64, WaitReason)> {
    r.commits().flat_map(|c| c.receipt.asking.iter().map(|a| (c.stamp.tick, a.signal, a.reason))).collect()
}

#[test]
fn the_reader_waits_then_checks_with_a_third_person_before_speaking() {
    let d = witness();
    let r = ordinary(&d);
    assert_eq!(r.model().dependencies()["signals[4].confirmation"], [11]);
    assert_eq!(
        attempts(&r),
        [(0, 4, WaitReason::Unknown), (1, 5, WaitReason::Uncorroborated { known: 1, required: 2 }),]
    );
    for tick in 1..=2 {
        let c = r.commits().nth(tick).unwrap();
        assert!(c.receipt.dispatches.contains(&Dispatch::Withheld { signal: 4, known: 1, required: 2 }));
        let cause = Cause::Withheld { signal: 4, tick: tick as u64 };
        let proof = explain(&r, cause).unwrap();
        assert_eq!(proof.steps[&cause].assertions, [11]);
        assert_eq!(proof.steps[&cause].parents, [Cause::Observation(1), Cause::QuestionHeard(4)]);
    }
    assert_eq!(accounts(&r), [(4, 4, Reception::Admitted)]);
    assert_eq!(decisions(&r), [(4, 1, 2)]);
    assert_eq!(r.commits().nth(6).unwrap().receipt.events[0].place, 2);
    assert_eq!(stated_origins(&r, 20, 50), Some(2));
    assert_eq!(stated_origins(&r, 10, 50), Some(0));
    let proof = explain(&r, Cause::Attempt { actor: 10, tick: 4 }).unwrap().steps;
    assert_eq!(proof[&Cause::Question(5)].parents, [Cause::Observation(1), Cause::QuestionHeard(4)]);
    assert_eq!(proof[&Cause::Question(5)].assertions, [10, 11]);
    assert_eq!(
        proof[&Cause::Dispatch(4)].parents,
        [Cause::Observation(1), Cause::Observation(5), Cause::QuestionHeard(4)]
    );
    assert_eq!(proof[&Cause::Dispatch(4)].assertions, [10, 11]);
    assert_eq!(proof[&Cause::Observation(4)].parents, [Cause::Dispatch(4)]);
    assert_eq!(proof[&Cause::Dispatch(5)].tick, 2);
    assert_eq!(proof[&Cause::Dispatch(4)].tick, 3);

    let mut same_words = d.clone();
    same_words.signals.remove(1);
    same_words.signals[0].confirmation = None;
    same_words.signals[0].dispatch = 3;
    same_words.cast[1].attributions.clear();
    let direct = ordinary(&same_words);
    assert_eq!(messages(&r, 10), messages(&direct, 10));
    assert_eq!(role_briefing(&r, 10), role_briefing(&direct, 10));
    assert_eq!(messages(&r, 30).len(), 1);
    assert_eq!(messages(&r, 20).len(), 2);
    assert_eq!(messages(&r, 40).len(), 0);
}

#[test]
fn waiting_for_an_account_is_different_from_waiting_for_a_clock() {
    // All three policies receive the same incoming report independently
    // of their outgoing decision. Do not privilege the policy with a
    // view of the actual delivery time or of hidden provenance.
    let mut totals = [[0; 4]; 3];
    for arrival in 3..=6 {
        for last in 3..=6 {
            for case in 0..8 {
                let mut d = witness();
                d.signals[0].before = Some(last + 1);
                d.signals[0].confirmation.as_mut().unwrap().consult.clear();
                d.signals[1].inquiry = None;
                d.signals[1].before = None;
                d.signals[1].delay = arrival - 1;
                let mut intervention = Frame::default();
                match case {
                    0 => {}
                    1 => d.cast[1].attributions[1].stated_origin = 101,
                    2 => {
                        d.cast[1].attributions.pop();
                    }
                    3 => d.memories[1].observation.value = 702,
                    4 => d.memories[0].observation.expires = Some(arrival),
                    5 => d.cast[1].policy.trusted = vec![20],
                    6 => intervention = adjustment(Adjustment::Miss),
                    _ => intervention = adjustment(Adjustment::Ignore),
                }
                let eligible = (case == 0 && arrival <= last).then_some(arrival);
                let mut incoming = None;
                for (policy, counts) in totals.iter_mut().enumerate() {
                    let mut trial = d.clone();
                    if policy < 2 {
                        trial.signals[0].confirmation = None;
                        trial.signals[0].dispatch = if policy == 0 { 1 } else { 3 };
                    }
                    let r = play(&trial, |t| if t == 1 { intervention.clone() } else { Frame::default() });
                    let heard: Vec<_> = heard_by(&r, 20).cloned().collect();
                    assert_eq!(incoming.get_or_insert_with(|| heard.clone()), &heard);
                    let mut reports = heard_by(&r, 10);
                    let sent = reports.next().map(|h| h.report.observed);
                    assert!(reports.next().is_none());
                    counts[0] += 1;
                    counts[1] += usize::from(sent.is_some() && sent != eligible);
                    counts[2] += usize::from(sent.is_some() && sent == eligible);
                    counts[3] += usize::from(sent == eligible && !decisions(&r).is_empty());
                    if policy == 2 {
                        assert_eq!(sent, eligible, "arrival {arrival}, last {last}, case {case}");
                        let expected: Vec<_> =
                            eligible.filter(|&t| t <= 4).map(|t| (t + 1, 1, 2)).into_iter().collect();
                        assert_eq!(decisions(&r), expected);
                    }
                }
            }
        }
    }
    println!("cases, premature reports, timely reports, justified trips · immediate / fixed / evidenced {totals:?}");
    assert_eq!(totals, [[128, 128, 0, 0], [128, 120, 4, 4], [128, 0, 10, 7]]);
}

#[test]
fn a_delay_changes_a_later_choice_without_rewriting_the_question() {
    let d = witness();
    let r = ordinary(&d);
    let mut silent = None;
    for (i, change) in
        [Adjustment::Miss, Adjustment::Ignore, Adjustment::Delay { extra: 1 }, Adjustment::Delay { extra: 2 }]
            .into_iter()
            .enumerate()
    {
        let branch =
            branch_at(&r, 1, i as u64 + 2, "other verification", adjustment(change), Continuation::Autonomous).unwrap();
        assert_eq!(attempts(&branch), attempts(&r));
        let delta = compare(&r, &branch).unwrap();
        assert_eq!(delta.shared_commits, 1);
        assert_eq!(delta.first_perceptions[&10].tick, 4);
        assert_eq!(delta.first_perceptions[&20].tick, 3);
        if i < 2 {
            assert_eq!(branch.state().belief(20, 50), Some(Belief::Known(701)));
            assert_eq!(branch.state().belief(10, 50), Some(Belief::Unknown));
            assert!(accounts(&branch).is_empty() && decisions(&branch).is_empty());
            assert!(explain(&branch, Cause::Dispatch(4)).is_none());
            let visible = messages(&branch, 10);
            assert_eq!(silent.get_or_insert_with(|| visible.clone()), &visible);
        } else {
            assert_eq!(accounts(&branch), [(4, i as u64 + 3, Reception::Admitted)]);
            assert_eq!(!decisions(&branch).is_empty(), i == 2);
        }
        let bytes = save(&branch).unwrap();
        let restored = load(branch.model().clone(), &bytes, Limits { ticks: 8, bytes: 1 << 20 }).unwrap();
        assert_eq!(bytes, save(&restored).unwrap());
        assert_eq!(compare(&r, &restored).unwrap(), delta);
    }
}

#[test]
fn no_consultation_before_hearing_or_after_the_last_useful_question() {
    for case in 0..6 {
        let mut d = witness();
        match case {
            0 => d.signals[0].inquiry.as_mut().unwrap().medium = Medium::Directed { from: 2, to: 1 },
            1 => d.signals[0].confirmation.as_mut().unwrap().minimum = 1,
            2 => d.signals[0].before = Some(3),
            3 => {
                d.signals[1].before = Some(6);
                d.signals[1].inquiry.as_mut().unwrap().opens = 4;
            }
            4 => {
                d.signals[1].before = Some(6);
                d.signals[1].dispatch = 5;
            }
            _ => {
                d.cast[1].mobile = true;
                d.cast[1].playable = true;
            }
        }
        let r = play(&d, |t| if case == 5 && t == 0 { manual(20, true) } else { Frame::default() });
        assert!(attempts(&r).iter().all(|&(_, id, _)| id == 4));
        assert!(explain(&r, Cause::Question(5)).is_none());
        assert_eq!(messages(&r, 30).len(), 0);
        assert_eq!(accounts(&r).len(), usize::from(case == 1));
    }
    let mut d = witness();
    d.signals[1].inquiry.as_mut().unwrap().medium = Medium::Directed { from: 2, to: 1 };
    let failed = ordinary(&d);
    let tried: Vec<_> = attempts(&failed).into_iter().map(|(tick, id, _)| (tick, id)).collect();
    assert_eq!(tried, [(0, 4), (1, 5), (2, 5), (3, 5)]);
    assert!(explain(&failed, Cause::Question(5)).is_none());
    assert!(accounts(&failed).is_empty());
}

#[test]
fn a_controlled_attempt_does_not_bypass_the_threshold_or_reserve_a_future_answer() {
    let mut d = witness();
    d.cast[1].mobile = true;
    d.cast[1].playable = true;
    d.signals[0].alternative = Some(AlternativeReport { believed: 701, said: 702, motive: None, evidence: vec![11] });
    // Independent testimony will arrive at tick 3 even under manual control.
    d.signals[0].confirmation.as_mut().unwrap().consult.clear();
    d.signals[1].inquiry = None;
    d.signals[1].dispatch = 2;
    let tell =
        Frame { statements: vec![Statement { actor: 20, recipient: 10, topic: 50, value: 701 }], ..Frame::default() };
    let change = Frame {
        contradictions: vec![Contradiction { actor: 20, recipient: 10, topic: 50, believed: 701, said: 702 }],
        ..Frame::default()
    };
    for (frame, value) in [(tell, 701), (change, 702)] {
        for retry in [false, true] {
            let r = play(&d, |t| match t {
                0 => manual(20, true),
                2 => frame.clone(),
                3 if retry => frame.clone(),
                _ => Frame::default(),
            });
            assert_eq!(r.commits().nth(2).unwrap().receipt.statement_result(2, 20), Ok(()));
            let withheld = Cause::Withheld { signal: 4, tick: 2 };
            let proof = explain(&r, withheld).unwrap();
            assert!(proof.steps[&withheld].parents.contains(&Cause::Statement { tick: 2, actor: 20 }));
            assert_eq!(r.state().belief(20, 50), Some(Belief::Known(701)));
            assert_eq!(r.state().belief(10, 50), Some(if retry { Belief::Known(value) } else { Belief::Unknown }));
            assert_eq!(heard_by(&r, 10).count(), usize::from(retry));
            assert_eq!(
                r.commits().flat_map(|c| c.receipt.contradictions()).count(),
                usize::from(retry && value == 702)
            );
        }
    }
}

#[test]
fn the_reason_for_changing_a_claim_does_not_confirm_it() {
    let mut d = witness();
    let mut motive = d.memories[0].clone();
    motive.observation.id = 7;
    motive.observation.topic = 55;
    d.memories.push(motive);
    d.cast[1].attributions.push(Attribution { observation: 7, stated_origin: 103 });
    d.signals[0].alternative = Some(AlternativeReport {
        believed: 701,
        said: 702,
        motive: Some(Motive { topic: 55, value: 701 }),
        evidence: vec![11],
    });
    let r = ordinary(&d);
    assert_eq!(decisions(&r), [(4, 1, 3)]);
    let decision = Cause::Contradiction { signal: 4, believed: 701, said: 702 };
    let proof = explain(&r, decision).unwrap();
    assert_eq!(proof.steps[&decision].parents, [Cause::Observation(1), Cause::Observation(5), Cause::Observation(7)]);
    d.cast[1].attributions[1].stated_origin = 101;
    let repeated = ordinary(&d);
    assert_eq!(stated_origins(&repeated, 20, 50), Some(1));
    assert_eq!(stated_origins(&repeated, 20, 55), Some(1));
    assert!(explain(&repeated, decision).is_none());
    assert!(accounts(&repeated).is_empty());
}

#[test]
fn reject_invalid_or_ambiguous_routes_for_private_questions() {
    for case in 0..10 {
        let mut d = witness();
        let rule = d.signals[0].confirmation.as_mut().unwrap();
        match case {
            0 => rule.minimum = 0,
            1 => rule.evidence.clear(),
            2 => rule.evidence[0] = 900,
            3 => rule.consult.push(5),
            4 => rule.consult[0] = 900,
            5 => d.signals[0].inquiry = None,
            6 => d.signals[1].inquiry = None,
            7 => d.signals[1].topic = 51,
            8 => d.signals[1].recipient = 10,
            _ => d.signals.push(Signal { id: 8, ..d.signals[0].clone() }),
        }
        let Err(BuildError::Invalid { path, .. }) = compile(&d) else { panic!("case {case}") };
        assert!(path.contains("confirmation"), "{case} · {path}");
    }
    let mut d = witness();
    d.signals[0].inquiry.as_mut().unwrap().goal = None;
    d.signals[1].source = 10;
    d.signals[1].confirmation = Some(Confirmation { minimum: 2, consult: vec![4], evidence: vec![11] });
    let Err(BuildError::Invalid { reason, .. }) = compile(&d) else { panic!("cycle") };
    assert!(reason.contains("circular"));
}

fn another_reader() -> Draft {
    let mut d = witness();
    d.space.people[3].enters = 0;
    d.cast[3].policy.trusted.push(40);
    let mut memory = d.memories[1].clone();
    memory.observation.id = 7;
    memory.observation.source = 40;
    memory.observation.recipient = 40;
    d.memories.push(memory);
    d.signals.push(Signal { id: 6, source: 40, ..d.signals[1].clone() });
    d
}

#[test]
fn each_link_waits_for_its_own_confirmation() {
    let mut d = another_reader();
    d.duration = 10;
    for actor in &mut d.space.people {
        actor.leaves = 10;
    }
    for link in &mut d.space.links {
        link.closes = 10;
    }
    d.cast[0].goals[0].before = 10;
    d.cast[2].policy.trusted.push(40);
    d.cast[2].attributions =
        vec![Attribution { observation: 2, stated_origin: 301 }, Attribution { observation: 6, stated_origin: 302 }];
    d.signals[2].recipient = 30;
    d.signals[2].before = Some(4);
    d.signals[1].confirmation = Some(Confirmation { minimum: 2, consult: vec![6], evidence: vec![11] });
    let r = ordinary(&d);
    let missing = WaitReason::Uncorroborated { known: 1, required: 2 };
    assert_eq!(attempts(&r), [(0, 4, WaitReason::Unknown), (1, 5, missing), (2, 6, missing)]);
    assert_eq!(decisions(&r), [(6, 1, 2)]);
    let arrival = &r.commits().nth(8).unwrap().receipt.events[0];
    assert_eq!(arrival.place, 2);
    let proof = explain(&r, Cause::Event(arrival.id)).unwrap().steps;
    for id in 4..=6 {
        assert_eq!(proof[&Cause::Dispatch(id)].tick, 9 - i128::from(id));
        assert_eq!(proof[&Cause::QuestionHeard(id)].parents, [Cause::Question(id)]);
        if id > 4 {
            assert!(proof[&Cause::Question(id)].parents.contains(&Cause::QuestionHeard(id - 1)));
        }
    }
    d.signals.reverse();
    let reversed = ordinary(&d);
    assert!(r.commits().map(|c| &c.receipt).eq(reversed.commits().map(|c| &c.receipt)));
    let late =
        Frame { changes: vec![Change { signal: 6, adjustment: Adjustment::Delay { extra: 1 } }], ..Frame::default() };
    let branch = branch_at(&r, 1, 2, "one late reply", late, Continuation::Autonomous).unwrap();
    assert_eq!(attempts(&r), attempts(&branch));
    assert_eq!(stated_origins(&branch, 30, 50), Some(2));
    assert_eq!(stated_origins(&branch, 20, 50), Some(1));
    assert!(accounts(&branch).is_empty() && decisions(&branch).is_empty());
}

#[test]
fn an_unreachable_reader_does_not_monopolise_the_question_budget() {
    let mut d = another_reader();
    d.cast[1].policy.trusted.push(40);
    d.cast[1].attributions.push(Attribution { observation: 6, stated_origin: 103 });
    d.signals[0].confirmation.as_mut().unwrap().consult.push(6);
    d.signals[1].inquiry.as_mut().unwrap().medium = Medium::Directed { from: 2, to: 1 };
    let r = ordinary(&d);
    let tried: Vec<_> = attempts(&r).into_iter().map(|(tick, id, _)| (tick, id)).collect();
    assert_eq!(tried, [(0, 4), (1, 5), (2, 6), (3, 5)]);
    assert!(explain(&r, Cause::Question(5)).is_none());
    assert_eq!(accounts(&r), [(4, 5, Reception::Admitted)]);
    assert_eq!(decisions(&r), [(5, 1, 2)]);
    d.signals[0].confirmation.as_mut().unwrap().consult.reverse();
    d.signals.reverse();
    let reversed = ordinary(&d);
    assert!(r.commits().map(|c| &c.receipt).eq(reversed.commits().map(|c| &c.receipt)));
}

pub(super) fn exchange_ring<const N: u64>() -> Draft {
    // Each person both receives one question and needs another person's
    // confirmation to answer. Everyone has a different subject to check.
    let next = |i: u64| i % N + 1;
    let prev = |i: u64| (i + N - 2) % N + 1;
    let mut d = Draft::from_json(include_str!("../data/sighting.json")).unwrap();
    let person = d.space.people[0].clone();
    let role = d.cast[0].clone();
    let mut signal = d.signals[0].clone();
    signal.dispatch = 1;
    signal.before = Some(5);
    signal.delay = 1;
    signal.medium = Medium::Together;
    signal.inquiry =
        Some(Inquiry { wait: false, opens: 0, delay: 1, medium: Medium::Together, goal: None, evidence: vec![10] });
    d.space.people.clear();
    d.cast.clear();
    d.signals.clear();
    d.looks.clear();
    for actor in 1..=N {
        let mut p = person.clone();
        p.id = actor;
        d.space.people.push(p);
        let mut r = role.clone();
        r.policy.actor = actor;
        r.policy.topic = next(actor);
        r.policy.trusted = vec![actor, next(actor)];
        let check = 3 * N + actor;
        r.attributions = vec![
            Attribution { observation: actor, stated_origin: 1 },
            Attribution { observation: check, stated_origin: 2 },
        ];
        d.cast.push(r);
        for (id, topic) in [(actor, actor), (N + actor, prev(actor))] {
            d.memories.push(Memory {
                observation: minds::Observation {
                    id,
                    recipient: actor,
                    source: actor,
                    topic,
                    value: 10_000 + topic,
                    revision: 1,
                    observed: 0,
                    delivered: 0,
                    expires: None,
                },
                evidence: vec![10],
            });
        }
        d.signals.push(Signal {
            id: 2 * N + actor,
            source: actor,
            recipient: prev(actor),
            topic: actor,
            confirmation: Some(Confirmation { minimum: 2, consult: vec![check], evidence: vec![10] }),
            ..signal.clone()
        });
        d.signals.push(Signal { id: check, source: next(actor), recipient: actor, topic: actor, ..signal.clone() });
    }

    d
}

#[test]
fn concurrent_requests_keep_their_own_origins_and_replay_at_512_people() {
    const N: u64 = 512;
    let next = |i: u64| i % N + 1;
    let mut d = exchange_ring::<N>();
    let r = ordinary(&d);
    for c in r.commits() {
        let tick = c.stamp.tick;
        let asked = &c.receipt.asking;
        assert_eq!(asked.len(), if tick <= 1 { N as usize } else { 0 });
        assert!(asked.iter().all(|a| a.result.is_ok()));
        let withheld = c
            .receipt
            .dispatches
            .iter()
            .filter(|x| matches!(x, Dispatch::Withheld { known: 1, required: 2, .. }))
            .count();
        assert_eq!(withheld, if (1..=2).contains(&tick) { N as usize } else { 0 });
    }
    let ranges = (1..=N).map(|i| (i, 0..r.cut())).collect();
    let views = project_perceptions(&r, &ranges).unwrap();
    for i in 1..=N {
        assert_eq!(stated_origins(&r, i, i), Some(2));
        assert_eq!(r.state().belief(i, next(i)), Some(Belief::Known(10_000 + next(i))));
        assert_eq!(views[&i].iter().filter(|p| matches!(p, Perception::Message { .. })).count(), 2);
    }
    d.space.people.reverse();
    d.cast.reverse();
    d.signals.reverse();
    d.memories.reverse();
    let reversed = ordinary(&d);
    assert!(r.commits().map(|c| &c.receipt).eq(reversed.commits().map(|c| &c.receipt)));
    assert_eq!(project_perceptions(&reversed, &ranges).unwrap(), views);
    let bytes = save(&r).unwrap();
    let replay = load(r.model().clone(), &bytes, Limits { ticks: 9, bytes: 1 << 22 }).unwrap();
    assert_eq!(bytes, save(&replay).unwrap());
    assert_eq!(r.state(), replay.state());
    println!("{N} people, {} questions, {} archive bytes", attempts(&r).len(), bytes.len());
}
