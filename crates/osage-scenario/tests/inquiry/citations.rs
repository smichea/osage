// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

use super::*;

fn cite(names: &[(u64, u64)]) -> Option<Citation> {
    Some(Citation {
        names: names.iter().map(|&(origin, cited_as)| OriginName { origin, cited_as }).collect(),
        evidence: vec![10],
    })
}

// Reader 20 speaks both to listener 10 and to intermediary 30.
// Reader 40 can give 30 another account. The intermediary names the
// latter if it has arrived by the time they speak, even if both agree.
fn readers() -> Draft {
    let mut d = verse();
    let role = &mut d.cast[0];
    role.goals.truncate(1);
    role.goals[0].opens = 0;
    role.goals[0].before = d.duration;
    role.offer = None;
    role.attributions.clear();
    d.agreements.clear();
    d.space.people[3].enters = 0;
    d.cast[1].attributions = vec![Attribution { observation: 1, stated_origin: 201 }];
    d.cast[2].policy.trusted = vec![20, 40];
    d.cast[3].policy.trusted = vec![40];
    d.cast[3].attributions = vec![Attribution { observation: 2, stated_origin: 401 }];
    d.memories[1].observation.recipient = 40;
    d.memories[1].observation.source = 40;
    d.signals.truncate(2);
    d.signals[0].citation = cite(&[(201, 101)]);
    d.signals[1].inquiry = None;
    d.signals[1].citation = cite(&[(304, 102), (302, 101)]);
    d.signals.push(Signal { id: 7, recipient: 30, dispatch: 0, citation: cite(&[(201, 302)]), ..d.signals[0].clone() });
    d.signals.push(Signal {
        id: 8,
        source: 40,
        recipient: 30,
        dispatch: 1,
        citation: cite(&[(401, 304)]),
        ..d.signals[1].clone()
    });
    d
}

fn intervene(id: u64, adjustment: Adjustment) -> Frame {
    Frame { changes: vec![Change { signal: id, adjustment }], ..Frame::default() }
}

fn relayed(r: &Run<Package>) -> &Heard {
    heard_by(r, 10).find(|h| h.report.id == 5).unwrap()
}

#[test]
fn an_alternative_history_changes_just_the_cited_origin_and_the_trip() {
    let d = readers();
    let mut r = Run::new(1, compile(&d).unwrap());
    assert_eq!(r.model().dependencies()["signals[5].citation"], [10]);
    let mut checkpoints = Vec::new();
    for _ in 0..d.duration {
        checkpoints.push(r.checkpoint());
        r.advance(Frame::default()).unwrap();
    }
    let late =
        branch_at(&r, 1, 2, "different reader", intervene(8, Adjustment::Delay { extra: 2 }), Continuation::Autonomous)
            .unwrap();
    assert_eq!(accounts(&r), [(4, 2, Reception::Admitted), (5, 4, Reception::Admitted)]);
    assert_eq!(accounts(&r), accounts(&late));
    assert_eq!(relayed(&r).report, relayed(&late).report);
    assert_eq!(relayed(&r).cited_origin, Some(102));
    assert_eq!(relayed(&late).cited_origin, Some(101));
    assert_eq!(stated_origins(&r, 10, 50), Some(2));
    assert_eq!(stated_origins(&late, 10, 50), Some(1));
    for trial in [&r, &late] {
        assert_eq!(stated_origins(trial, 30, 50), Some(2));
        assert_eq!(trial.state().belief(10, 50), Some(Belief::Known(701)));
        let bytes = save(trial).unwrap();
        let recovered = load(trial.model().clone(), &bytes, Limits { ticks: 8, bytes: 1 << 18 }).unwrap();
        assert_eq!(bytes, save(&recovered).unwrap());
        assert_eq!(trial.state(), recovered.state());
        assert_eq!(relayed(trial), relayed(&recovered));
    }
    assert_eq!(decisions(&r), [(4, 1, 2)]);
    assert_eq!(r.commits().nth(6).unwrap().receipt.events[0].place, 2);
    assert!(decisions(&late).is_empty());
    let delta = compare(&r, &late).unwrap();
    assert_eq!(delta.first_perceptions[&30].tick, 2);
    let change = &delta.first_perceptions[&10];
    assert_eq!(change.tick, 4);
    let arrival = |name| {
        Some(Perception::Message {
            tick: 4,
            speaker: 30,
            admitted: Answer { topic: 50, value: 701, cited_origin: Some(name) },
        })
    };
    assert_eq!(change.difference.left, arrival(102));
    assert_eq!(change.difference.right, arrival(101));
    for (trial, origin, cited_as, id) in [(&r, 304, 102, 8), (&late, 302, 101, 7)] {
        let cause = Cause::Citation { signal: 5, origin, cited_as };
        let proof = explain(trial, Cause::Observation(5)).unwrap().steps;
        assert!(proof[&Cause::Dispatch(5)].parents.contains(&cause));
        assert_eq!(proof[&cause].parents, [Cause::Observation(id)]);
        assert_eq!(proof[&cause].assertions, [10]);
        assert_eq!(proof[&cause].tick, 3);
    }
    for cut in checkpoints {
        let resumed = r.restore(&cut, r.cut()).unwrap();
        assert_eq!(first_difference(r.commits(), resumed.commits()), None);
        assert_eq!(r.state(), resumed.state());
    }
}

#[test]
fn matched_histories_distinguish_sender_origin_and_the_instant_of_speaking() {
    // All variants have the same direct speaker, words, return delay and
    // opportunities. Only the time of the second account or its admission varies.
    let mut scores = [[0usize; 4]; 4];
    for dispatch in 2..=3 {
        for delay in 1..=4 {
            for arrival in 2..=7 {
                for outcome in 0..4 {
                    let mut d = readers();
                    d.signals[1].dispatch = dispatch;
                    d.signals[1].delay = delay;
                    d.signals[3].delay = arrival - 1;
                    if outcome == 3 {
                        d.cast[2].policy.trusted = vec![20];
                    }
                    let f = |tick| match (tick, outcome) {
                        (1, 1) => intervene(8, Adjustment::Miss),
                        (1, 2) => intervene(8, Adjustment::Ignore),
                        _ => Frame::default(),
                    };
                    let expected = outcome == 0 && arrival <= dispatch;
                    let by_delivery = outcome == 0 && arrival <= dispatch + delay;
                    let mut common = None;
                    for (method, score) in scores.iter_mut().enumerate() {
                        let mut trial = d.clone();
                        if method != 3 {
                            // Fixed assignments also cover counting senders
                            // (always different) and the late-binding oracle.
                            let different = [true, false, by_delivery][method];
                            trial.signals[1].citation = None;
                            trial.cast[0].attributions =
                                vec![Attribution { observation: 5, stated_origin: if different { 102 } else { 101 } }];
                        }
                        let r = play(&trial, f);
                        let message = &relayed(&r).report;
                        assert_eq!(common.get_or_insert_with(|| message.clone()), message);
                        let counted = stated_origins(&r, 10, 50) == Some(2);
                        let trip = !decisions(&r).is_empty();
                        assert_eq!(trip, counted && dispatch + delay <= 5);
                        score[0] += 1;
                        score[1] += usize::from(counted && !expected);
                        score[2] += usize::from(!counted && expected);
                        score[3] += usize::from(expected && trip);
                        if method == 3 {
                            assert_eq!(counted, expected);
                            assert_eq!(relayed(&r).cited_origin, Some(if expected { 102 } else { 101 }));
                        }
                    }
                }
            }
        }
    }
    println!(
        "cases, false corroboration, lost corroboration, justified trips · distinct, same, delivery, dispatch {scores:?}"
    );
    assert_eq!(scores, [[192, 180, 0, 7], [192, 0, 12, 0], [192, 20, 0, 7], [192, 0, 0, 7]]);
}

#[test]
fn fixed_and_live_origins_have_one_namespace_without_hidden_fallbacks() {
    let mut d = readers();
    d.signals[0].citation = None;
    d.cast[0].attributions = vec![Attribution { observation: 4, stated_origin: 101 }];
    d.signals[1].citation = cite(&[(302, 101), (304, 102)]);
    for reverse in [false, true] {
        if reverse {
            d.signals.reverse();
            d.memories.reverse();
            d.cast.reverse();
        }
        let r = play(&d, |_| Frame::default());
        assert_eq!(relayed(&r).cited_origin, Some(101));
        assert_eq!(stated_origins(&r, 10, 50), Some(1));
        assert!(decisions(&r).is_empty());
    }
    let mut d = readers();
    d.signals[1].citation = cite(&[(401, 102)]);
    // 401 is the private label available only to reader 40.
    let r = play(&d, |_| Frame::default());
    assert_eq!(relayed(&r).cited_origin, None);
    assert_eq!(stated_origins(&r, 10, 50), Some(1));
    assert!(decisions(&r).is_empty());

    let mut ordinary = d;
    ordinary.signals[1].citation = None;
    let plain = play(&ordinary, |_| Frame::default());
    let windows = [(10, 0..r.cut()), (30, 0..r.cut())].into();
    assert_eq!(project_perceptions(&r, &windows).unwrap(), project_perceptions(&plain, &windows).unwrap());
    assert_eq!(role_briefing(&r, 10), role_briefing(&plain, 10));
}

#[test]
fn a_live_citation_can_release_a_guarded_report() {
    let mut d = readers();
    d.signals[1].dispatch = 2;
    d.signals[1].before = Some(5);
    d.signals[1].confirmation = Some(Confirmation { minimum: 2, consult: vec![], evidence: vec![10] });
    for delay in 1..=5 {
        d.signals[3].delay = delay;
        let r = play(&d, |_| Frame::default());
        assert_eq!(stated_origins(&r, 30, 50), Some(2));
        if delay <= 3 {
            assert_eq!(relayed(&r).report.observed, delay + 1);
            assert_eq!(relayed(&r).cited_origin, Some(102));
            assert_eq!(decisions(&r), [(delay + 2, 1, 2)]);
        } else {
            assert_eq!(accounts(&r), [(4, 2, Reception::Admitted)]);
            assert!(decisions(&r).is_empty());
        }
    }
    d.signals[3].citation = cite(&[(401, 302)]);
    d.signals[3].delay = 1;
    let repeated = play(&d, |_| Frame::default());
    assert_eq!(stated_origins(&repeated, 30, 50), Some(1));
    assert_eq!(accounts(&repeated), [(4, 2, Reception::Admitted)]);
}

#[test]
fn a_citation_requires_evidence_and_one_source_for_each_translation() {
    for case in 0..6 {
        let mut d = readers();
        let rule = d.signals[1].citation.as_mut().unwrap();
        match case {
            0 => rule.names.clear(),
            1 => rule.names[0].origin = 302,
            2 => rule.evidence.clear(),
            3 => rule.evidence = vec![111],
            4 => d.cast[0].attributions.push(Attribution { observation: 5, stated_origin: 101 }),
            _ => d.signals.push(Signal { id: 9, citation: cite(&[(304, 103)]), ..d.signals[1].clone() }),
        }
        let Err(BuildError::Invalid { path, .. }) = compile(&d) else { panic!("case {case}") };
        assert!(path.contains(if case == 4 { "corroboration" } else { "citation" }));
    }
}

#[test]
fn citations_follow_the_right_topic_across_512_simultaneous_exchanges() {
    const N: u64 = 512;
    let mut d = super::confirmation::exchange_ring::<N>();
    for r in &mut d.cast {
        let actor = r.policy.actor;
        // The extra memory is about the previous person, and names an
        // origin private to the person holding it. Translate on both hops.
        r.attributions[1] = Attribution { observation: N + actor, stated_origin: 10_000 + actor };
    }
    for s in &mut d.signals {
        let topic = s.topic;
        s.citation = if s.confirmation.is_none() {
            cite(&[(10_000 + s.source, 20_000 + topic)])
        } else {
            cite(&[(20_000 + topic, 30_000 + topic)])
        };
    }
    let r = play(&d, |_| Frame::default());
    let mut count = 0;
    for actor in 1..=N {
        assert_eq!(stated_origins(&r, actor, actor), Some(2));
        let next = actor % N + 1;
        let observed: Vec<_> =
            heard_by(&r, actor).map(|h| (h.report.topic, h.report.delivered, h.cited_origin)).collect();
        assert_eq!(observed, [(actor, 3, Some(20_000 + actor)), (next, 4, Some(30_000 + next))]);
        count += observed.len();
    }
    d.cast.reverse();
    d.signals.reverse();
    d.space.people.reverse();
    d.memories.reverse();
    let reversed = play(&d, |_| Frame::default());
    assert!(r.commits().map(|c| &c.receipt).eq(reversed.commits().map(|c| &c.receipt)));
    let bytes = save(&r).unwrap();
    let recovered = load(r.model().clone(), &bytes, Limits { ticks: 9, bytes: 1 << 18 }).unwrap();
    assert_eq!(r.state(), recovered.state());
    assert_eq!(first_difference(r.commits(), recovered.commits()), None);
    println!("{N} people, {count} admitted citations, {} archive bytes", bytes.len());
}

#[test]
fn a_changed_statement_does_not_quote_the_held_account_or_the_motive() {
    let mut d = readers();
    d.cast[2].policy.trusted.push(30);
    let mut motive = d.memories[2].clone();
    motive.observation.id = 9;
    motive.observation.recipient = 30;
    motive.observation.source = 30;
    d.memories.push(motive);
    d.cast[2].attributions.push(Attribution { observation: 9, stated_origin: 305 });
    d.signals[1].citation = cite(&[(305, 103), (304, 102), (302, 101)]);
    d.signals[1].alternative = Some(AlternativeReport {
        believed: 701,
        said: 702,
        motive: Some(Motive { topic: 51, value: 4 }),
        evidence: vec![10],
    });
    let changed = play(&d, |_| Frame::default());
    assert_eq!(relayed(&changed).report.value, 702);
    assert_eq!(relayed(&changed).cited_origin, None);
    assert_eq!(changed.state().belief(10, 50), Some(Belief::Conflict));
    d.signals[1].alternative = None;
    let direct = play(&d, |_| Frame::default());
    assert_eq!(relayed(&direct).cited_origin, Some(102));
}

#[test]
fn the_listener_keeps_only_an_admitted_reading_and_its_public_name() {
    use minds::language::Entry;
    let mut d = readers();
    d.signals[1].language = Some(7);
    let voice = Entry {
        actor: 30,
        language: 7,
        topic: 50,
        value: 701,
        form: 91,
        speak: true,
        understand: false,
        evidence: vec![10],
    };
    d.vocabulary.push(voice.clone());
    let windows = [(10, 0..d.duration as usize)].into();
    for case in 0..5 {
        let mut trial = d.clone();
        if case != 0 {
            trial.vocabulary.push(Entry {
                actor: 10,
                topic: 90,
                value: 900,
                speak: false,
                understand: true,
                ..voice.clone()
            });
        }
        if case == 1 {
            trial.cast[0].policy.trusted = vec![10, 20];
        }
        let r = play(&trial, |tick| match (case, tick) {
            (2, 3) => adjustment(Adjustment::Ignore),
            (3, 3) => adjustment(Adjustment::Miss),
            _ => Frame::default(),
        });
        let views = project_perceptions(&r, &windows).unwrap();
        let heard = &views[&10];
        if case == 3 {
            assert_eq!(heard.len(), 1);
        } else {
            let Some(Perception::Speech { admitted, .. }) = heard.get(1) else { panic!("case {case}") };
            let reading = Answer { topic: 90, value: 900, cited_origin: Some(102) };
            assert_eq!(*admitted, (case == 4).then_some(reading));
        }
        assert_eq!(stated_origins(&r, 10, 90), Some(usize::from(case == 4)));
        assert_eq!(stated_origins(&r, 10, 50), Some(1));
        assert!(!decisions(&r).iter().any(|&(_, goal, _)| goal == 1));
    }
}
