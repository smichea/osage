// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

use osage_scenario::{
    archive::{Limits, load, save},
    minds::{Attribution, Belief, Requirement, WaitReason},
    run::{Run, first_difference},
    *,
};

fn verse() -> Draft {
    let mut d = Draft::from_json(include_str!("data/verse.json")).unwrap();
    // Two hypotheses about the provenance of the second reading are
    // tested below. Both readers initially give the same attribution.
    d.memories[1].observation.value = 701;
    let role = &mut d.cast[0];
    role.goals[0].opens = 2;
    role.goals[1].opens = 4;
    role.requirements = vec![Requirement { goal: 1, minimum: 2 }];
    role.attributions =
        vec![Attribution { observation: 4, stated_origin: 101 }, Attribution { observation: 5, stated_origin: 102 }];
    let answer = &mut d.signals[1];
    answer.dispatch = 3;
    answer.inquiry =
        Some(Inquiry { wait: false, opens: 2, delay: 1, medium: Medium::Together, goal: Some(1), evidence: vec![10] });
    answer.permitted = vec![Operation::Delay, Operation::Ignore, Operation::Miss];
    d
}

fn play(d: &Draft, f: impl Fn(u64) -> Frame) -> Run<Package> {
    let mut r = Run::new(1, compile(d).unwrap());
    for tick in 0..d.duration {
        r.advance(f(tick)).unwrap();
    }
    r
}

fn adjustment(adjustment: Adjustment) -> Frame {
    Frame { changes: vec![Change { signal: 5, adjustment }], ..Frame::default() }
}

fn manual(actor: u64, manual: bool) -> Frame {
    Frame { control: vec![Control { actor, manual }], ..Frame::default() }
}

fn accounts(r: &Run<Package>) -> Vec<(u64, u64, Reception)> {
    heard_by(r, 10).map(|h| (h.report.id, h.report.delivered, h.reception)).collect()
}

fn decisions(r: &Run<Package>) -> Vec<(u64, u64, u64)> {
    r.commits()
        .flat_map(|c| c.receipt.attempts.iter().map(move |a| (c.stamp.tick, a.goal.unwrap(), a.order.target)))
        .collect()
}

#[test]
fn preparation_retains_both_directed_channels_even_when_out_of_reach() {
    let mut d = verse();
    for id in 5..=6 {
        d.space.anchors.push(spatial::Anchor {
            clearance: None,
            id,
            position_cm: [100 * id as i64, 0, 0],
            evidence: vec![10],
        });
    }
    let base = compile(&d).unwrap().scope(Default::default()).unwrap();
    assert!(base.audible.is_empty() && base.remote.is_empty());
    let remote = Medium::Directed { from: 5, to: 6 };
    let mixed = Medium::Directed { from: 6, to: 1 };
    for (ask, reply, audible) in [
        (remote, Medium::Together, vec![5, 6]),
        (Medium::Together, remote, vec![5, 6]),
        (remote, remote, vec![5, 6]),
        (remote, mixed, vec![1, 5, 6]),
    ] {
        d.signals[1].inquiry.as_mut().unwrap().medium = ask;
        d.signals[1].medium = reply;
        let r = play(&d, |_| Frame::default());
        let scope = r.model().scope(Default::default()).unwrap();
        assert_eq!(scope.audible, audible.into_iter().collect());
        assert_eq!(scope.remote, [5, 6].into());
        assert_eq!(scope.arrivals, base.arrivals);
        assert_eq!(scope.links, base.links);
        assert_eq!(accounts(&r), [(4, 2, Reception::Admitted)]);
    }
}

#[test]
fn the_two_legs_carry_different_information_and_support_one_decision() {
    let d = verse();
    let mut r = Run::new(1, compile(&d).unwrap());
    let mut cuts = vec![r.checkpoint()];
    for now in 0..8 {
        r.advance(Frame::default()).unwrap();
        cuts.push(r.checkpoint());
        assert_eq!(r.state().belief(30, 50), Some(Belief::Known(701)));
        assert_eq!(r.state().belief(10, 50), Some(if now >= 2 { Belief::Known(701) } else { Belief::Unknown }));
    }
    assert_eq!(accounts(&r), [(4, 2, Reception::Admitted), (5, 4, Reception::Admitted)]);
    assert_eq!(decisions(&r), [(4, 1, 2)]);
    let ask = Asking { signal: 5, reason: WaitReason::Uncorroborated { known: 1, required: 2 }, result: Ok(()) };
    assert_eq!(r.commits().nth(2).unwrap().receipt.asking, [ask]);
    let received = &r.commits().nth(3).unwrap().receipt;
    assert_eq!(
        received.questions,
        [Question { signal: 5, asker: 10, recipient: 30, topic: 50, delivered: 3, heard: true }]
    );
    assert_eq!(received.dispatches, [Dispatch::Sent(5)]);
    let proof = explain(&r, Cause::Attempt { tick: 4, actor: 10 }).unwrap().steps;
    assert_eq!(proof[&Cause::Question(5)].parents, [Cause::Observation(4)]);
    assert_eq!(proof[&Cause::QuestionHeard(5)].parents, [Cause::Question(5)]);
    assert_eq!(proof[&Cause::Dispatch(5)].parents, [Cause::Observation(2), Cause::QuestionHeard(5)]);
    assert_eq!(proof[&Cause::Observation(5)].parents, [Cause::Dispatch(5)]);
    assert_eq!(proof[&Cause::Question(5)].tick, 2);
    assert_eq!(proof[&Cause::QuestionHeard(5)].tick, 3);
    let pages = project_perceptions(&r, &[(10, 0..8), (20, 0..8), (30, 0..8), (40, 0..8)].into()).unwrap();
    assert_eq!(pages[&30], [Perception::Question { tick: 3, asker: 10, topic: 50 }]);
    assert!(pages[&20].is_empty() && pages[&40].is_empty());
    assert_eq!(pages[&10].len(), 2);
    assert!(pages[&10].iter().all(|p| matches!(p, Perception::Message { .. })));
    for cut in cuts {
        let replay = r.restore(&cut, r.cut()).unwrap();
        assert_eq!(r.state(), replay.state());
        assert_eq!(first_difference(r.commits(), replay.commits()), None);
    }
    let restored = load(compile(&d).unwrap(), &save(&r).unwrap(), Limits { bytes: 1 << 18, ticks: 8 }).unwrap();
    assert_eq!(restored.state(), r.state());
}

#[test]
fn a_missed_late_or_ignored_answer_leaves_an_independent_promise_intact() {
    let original = play(&verse(), |_| Frame::default());
    for (change, expected) in [
        (Adjustment::Miss, None),
        (Adjustment::Ignore, Some((5, 4, Reception::Ignored))),
        (Adjustment::Delay { extra: 1 }, Some((5, 5, Reception::Admitted))),
    ] {
        let child =
            branch_at(&original, 3, 2, "vary only the reply", adjustment(change), Continuation::Autonomous).unwrap();
        assert_eq!(compare(&original, &child).unwrap().shared_commits, 3);
        assert_eq!(
            child.commits().nth(3).unwrap().receipt.questions,
            original.commits().nth(3).unwrap().receipt.questions
        );
        assert_eq!(accounts(&child).get(1).copied(), expected);
        assert_eq!(decisions(&child), [(4, 2, 4)]);
        assert_eq!(child.state().holder(77), Some(50));
        assert_eq!(child.state().unfinished(10, 2), Some(false));
        assert_eq!(child.state().unfinished(10, 1), Some(true));
    }
    assert_eq!(original.state().holder(77), Some(10));
    assert_eq!(decisions(&original), [(4, 1, 2)]);
}

#[test]
fn a_reply_requires_an_open_question_and_can_fail_corroboration() {
    for case in 0..8 {
        let mut d = verse();
        match case {
            0 => d.cast[0].requirements.clear(),
            1 => d.cast[0].goals[0].estimated_ticks = 3,
            2 => d.cast[0].attributions[1].stated_origin = 101,
            3 => d.memories[1].observation.value = 702,
            4 => d.cast[0].policy.trusted.retain(|&id| id != 30),
            5 => d.memories[1].observation.expires = Some(3),
            6 => d.signals[1].inquiry.as_mut().unwrap().medium = Medium::Directed { from: 2, to: 1 },
            7 => d.signals[1].medium = Medium::Directed { from: 1, to: 2 },
            _ => unreachable!(),
        }
        let r = play(&d, |_| Frame::default());
        let reply = &r.commits().nth(3).unwrap().receipt;
        assert_eq!(reply.questions.len(), usize::from(!matches!(case, 0 | 1 | 6)));
        assert_eq!(
            reply.dispatches,
            [match case {
                0 | 1 | 6 => Dispatch::NotAsked(5),
                5 => Dispatch::UnknownOrDisputed(5),
                7 => Dispatch::NoContact(5),
                _ => Dispatch::Sent(5),
            }]
        );
        if case == 0 {
            assert_eq!(decisions(&r), [(2, 1, 2)]);
        } else {
            assert_eq!(decisions(&r), [(4, 2, 4)], "case {case}");
            assert_eq!(r.state().holder(77), Some(50));
        }
        if case == 3 {
            assert_eq!(r.state().belief(10, 50), Some(Belief::Conflict));
        }
        if case == 4 {
            assert_eq!(accounts(&r)[1].2, Reception::Untrusted);
        }
        if case == 6 {
            assert_eq!(r.commits().nth(2).unwrap().receipt.asking[0].result, Err(ContactError::NoContact));
        }
    }
}

fn crossing() -> Draft {
    let mut d = Draft::from_json(include_str!("data/sighting.json")).unwrap();
    let reply = &mut d.signals[0];
    reply.dispatch = 0;
    reply.before = Some(7);
    reply.inquiry = Some(Inquiry {
        wait: false,
        opens: 0,
        delay: 1,
        medium: Medium::Radius { cm: 400 },
        goal: None,
        evidence: vec![10],
    });
    reply.revision_basis = RevisionBasis::Dispatch;
    d
}

#[test]
fn the_speaker_can_acquire_the_answer_later_or_never() {
    let mut matched = 0;
    let mut answered = 0;
    // All cells have the same location and perfect radio contact. The
    // opening of the return channel and arrival of the query are separate.
    for request in 0..6 {
        for delay in 1..=6 - request {
            for opens in 0..7 {
                for sight in 0..9 {
                    let mut d = crossing();
                    d.cast[1].playable = true;
                    d.cast[1].mobile = true;
                    let reply = &mut d.signals[0];
                    reply.dispatch = opens;
                    let q = reply.inquiry.as_mut().unwrap();
                    q.opens = request;
                    q.delay = delay;
                    d.looks[0].tick = sight;
                    let r = play(&d, |_| Frame::default());
                    let heard = request + delay;
                    let earliest = heard.max(opens);
                    let send = earliest.max(sight);
                    let expected = (send < 7).then_some((send, send + 2, 1 + send, 3));
                    let learned: Vec<_> = heard_by(&r, 20)
                        .map(|h| {
                            let a = &h.report;
                            (a.observed, a.delivered, a.revision, a.value)
                        })
                        .collect();
                    assert_eq!(learned, expected.into_iter().collect::<Vec<_>>());
                    assert!(r.commits().nth(request as usize).unwrap().receipt.asking[0].result.is_ok());
                    assert!(r.commits().nth(heard as usize).unwrap().receipt.questions[0].heard);
                    assert_eq!(r.commits().map(|c| c.receipt.asking.len()).sum::<usize>(), 1);
                    let mut player = Run::new(1, r.model().clone());
                    for t in 0..d.duration {
                        let mut input = Frame::default();
                        if t == 0 {
                            input = manual(20, true);
                        }
                        if t == request {
                            input.asks.push(players::SHIP);
                        }
                        player.advance(input).unwrap();
                    }
                    let both = [(10, 0..9), (20, 0..9)].into();
                    assert_eq!(project_perceptions(&player, &both), project_perceptions(&r, &both));
                    assert!(heard_by(&player, 20).eq(heard_by(&r, 20)));
                    for (left, right) in r.commits().zip(player.commits()) {
                        assert_eq!(left.receipt.asking, right.receipt.asking);
                        assert_eq!(left.receipt.dispatches, right.receipt.dispatches);
                    }
                    matched += 1;
                    answered += usize::from(expected.is_some());
                    assert_eq!(r.commits().map(|c| c.receipt.questions.len()).sum::<usize>(), 1);
                    let sent = r.commits().filter(|c| c.receipt.dispatches.contains(&Dispatch::Sent(2))).count();
                    assert_eq!(sent, usize::from(send < 7));
                    for tick in 0..=6 {
                        assert_eq!(d.signals[0].revision_at(tick), (tick >= earliest).then_some(1 + tick));
                    }
                }
            }
        }
    }
    assert_eq!((matched, answered), (1323, 1029));
    println!("{matched} player questions matched automatic asking, {answered} delivered answers");
}

#[path = "inquiry/citations.rs"]
mod citations;

#[path = "inquiry/confirmation.rs"]
mod confirmation;

#[path = "inquiry/players.rs"]
mod players;

#[test]
fn only_the_designated_recipient_can_hear_a_question_and_silence_never_teaches() {
    for case in 0..4 {
        let mut d = crossing();
        match case {
            0 => d.space.people[0].leaves = 1,
            1 => d.signals[0].inquiry.as_mut().unwrap().medium = Medium::Radius { cm: 399 },
            2 => d.signals[0].medium = Medium::Radius { cm: 399 },
            _ => d.sites[0].points[1].uncertainty_cm = 1,
        }
        let r = play(&d, |_| Frame::default());
        let pages = project_perceptions(&r, &[(10, 0..9), (20, 0..9)].into()).unwrap();
        assert_eq!(
            pages[&10].iter().filter(|p| matches!(p, Perception::Question { .. })).count(),
            usize::from(case == 2)
        );
        assert!(pages[&20].is_empty());
        assert_eq!(r.state().belief(20, 50), Some(Belief::Unknown));
        assert!(explain(&r, Cause::Dispatch(2)).is_none());
        let asked = &r.commits().next().unwrap().receipt.asking[0];
        let first = &r.commits().nth(1).unwrap().receipt;
        match case {
            0 => {
                assert!(!first.questions[0].heard);
                assert!(explain(&r, Cause::QuestionHeard(2)).is_none());
            }
            1 => assert_eq!(asked.result, Err(ContactError::NoContact)),
            2 => assert!(first.questions[0].heard),
            _ => assert_eq!(asked.result, Err(ContactError::UncertainRange)),
        }
    }
}

#[test]
fn role_control_pauses_the_relevant_action_but_not_hearing() {
    let mut d = crossing();
    for actor in &mut d.cast {
        actor.mobile = true;
        actor.playable = true;
    }
    let r = play(&d, |t| match t {
        0 => manual(20, true),
        2 => manual(20, false),
        3 => manual(10, true),
        4 => manual(10, false),
        _ => Frame::default(),
    });
    let receipt = |t| &r.commits().nth(t).unwrap().receipt;
    assert!(receipt(0).asking.is_empty() && receipt(1).asking.is_empty());
    assert_eq!(receipt(2).asking[0].reason, WaitReason::Unknown);
    assert_eq!(receipt(3).dispatches, [Dispatch::UnderControl(2)]);
    assert_eq!(receipt(4).dispatches, [Dispatch::Sent(2)]);
    assert_eq!(heard_by(&r, 20).next().unwrap().report.delivered, 6);
    let at = project_perceptions(&r, &[(10, 3..4)].into()).unwrap();
    assert_eq!(at[&10], [Perception::Question { tick: 3, asker: 20, topic: 50 }]);
}

#[test]
fn a_moving_reader_must_find_a_return_channel_at_the_time_of_the_reply() {
    for channel in [Medium::Together, Medium::Directed { from: 2, to: 1 }] {
        let mut d = verse();
        d.cast[2].mobile = true;
        d.cast[2].playable = true;
        d.signals[1].before = Some(5);
        d.signals[1].medium = channel;
        let r = play(&d, |t| match t {
            2 => Frame { orders: vec![Order::travel(30, 2)], ..manual(30, true) },
            3 => manual(30, false),
            _ => Frame::default(),
        });
        let receipt = |t| &r.commits().nth(t).unwrap().receipt;
        assert!(receipt(3).questions[0].heard);
        assert!(receipt(3).dispatches.contains(&Dispatch::NoContact(5)));
        let reached = channel != Medium::Together;
        assert_eq!(receipt(4).dispatches.contains(&Dispatch::Sent(5)), reached);
        assert_eq!(accounts(&r).len(), 1 + usize::from(reached));
        assert_eq!(r.state().holder(77), Some(50));
    }
}

#[test]
fn only_one_attempt_and_no_reordering_from_hidden_contact_or_input_order() {
    let mut d = crossing();
    let first = &mut d.signals[0];
    first.inquiry.as_mut().unwrap().medium = Medium::Radius { cm: 399 };
    let mut second = first.clone();
    second.id = 3;
    second.inquiry.as_mut().unwrap().medium = Medium::Radius { cm: 400 };
    d.signals.push(second);
    let r = play(&d, |_| Frame::default());
    let log =
        r.commits().flat_map(|c| c.receipt.asking.iter().map(move |a| (c.stamp.tick, a.signal))).collect::<Vec<_>>();
    // No answer is available until tick 4. The unreachable person
    // cannot consume all the slots before a different channel is tried.
    assert_eq!(log, [(0, 2), (1, 3), (2, 2), (3, 2)]);
    assert_eq!(heard_by(&r, 20).next().unwrap().report.id, 3);
    d.signals.reverse();
    let reversed = play(&d, |_| Frame::default());
    assert_eq!(first_difference(r.commits(), reversed.commits()), None);
}

#[test]
fn invalid_questions_fail_at_assembly_and_input_rejection_keeps_the_pending_question() {
    for case in 0..7 {
        let mut d = verse();
        let q = d.signals[1].inquiry.as_mut().unwrap();
        match case {
            0 => q.delay = 0,
            1 => q.opens = u64::MAX,
            2 => q.opens = 3,
            3 => q.medium = Medium::Directed { from: 1, to: 99 },
            4 => q.goal = Some(2),
            5 => q.goal = Some(50),
            _ => q.evidence.clear(),
        }
        let Err(BuildError::Invalid { path, .. }) = compile(&d) else { panic!("case {case}") };
        assert_eq!(path, "signals[5].inquiry");
    }
    let mut r = Run::new(1, compile(&verse()).unwrap());
    simulate_until(&mut r, 3).unwrap();
    let checkpoint = r.state().clone();
    assert!(r.advance(adjustment(Adjustment::Delay { extra: u64::MAX })).is_err());
    assert_eq!(r.state(), &checkpoint);
    let step = &r.advance(Frame::default()).unwrap().receipt;
    assert!(step.questions[0].heard);
    assert_eq!(step.dispatches, [Dispatch::Sent(5)]);
}

fn patient() -> Draft {
    let mut d = verse();
    d.cast[0].goals[1].opens = 2;
    d.signals[1].inquiry.as_mut().unwrap().wait = true;
    d
}

fn deferrals(r: &Run<Package>) -> Vec<(u64, Deferral)> {
    r.commits().flat_map(|c| c.receipt.deferred.iter().map(move |d| (c.stamp.tick, *d))).collect()
}

#[test]
fn the_listener_selects_the_time_to_leave_without_a_scripted_second_opening() {
    let mut d = patient();
    let mut r = Run::new(1, compile(&d).unwrap());
    let mut cuts = vec![r.checkpoint()];
    for _ in 0..8 {
        r.advance(Frame::default()).unwrap();
        cuts.push(r.checkpoint());
    }
    let record = Deferral { actor: 10, signal: 5, preferred: 1, fallback: 2, target: 4, until: 4 };
    assert_eq!(deferrals(&r), [(2, record)]);
    assert_eq!(decisions(&r), [(4, 1, 2)]);
    let silent =
        branch_at(&r, 3, 2, "the second reader goes unheard", adjustment(Adjustment::Miss), Continuation::Autonomous)
            .unwrap();
    assert_eq!(deferrals(&r), deferrals(&silent));
    assert_eq!(decisions(&silent), [(4, 2, 4)]);
    assert_eq!(silent.state().holder(77), Some(50));
    for checkpoint in cuts {
        let replay = r.restore(&checkpoint, r.cut()).unwrap();
        assert_eq!(r.state(), replay.state());
        assert_eq!(first_difference(r.commits(), replay.commits()), None);
    }
    let loaded = load(compile(&d).unwrap(), &save(&silent).unwrap(), Limits { bytes: 1 << 18, ticks: 8 }).unwrap();
    assert_eq!(loaded.state(), silent.state());

    // Immediate response to the available errand prevents the reply.
    d.signals[1].inquiry.as_mut().unwrap().wait = false;
    assert!(load(compile(&d).unwrap(), &save(&r).unwrap(), Limits { bytes: 1 << 18, ticks: 8 }).is_err());
    let impatient = play(&d, |_| Frame::default());
    assert_eq!(decisions(&impatient), [(2, 2, 4)]);
    assert!(deferrals(&impatient).is_empty());
    assert_eq!(impatient.state().holder(77), Some(50));
    assert_eq!(accounts(&impatient), [(4, 2, Reception::Admitted)]);
}

#[test]
fn time_support_and_strict_priority_bound_the_choice_to_wait() {
    let (mut checked, mut unsafe_pauses, mut actual_pauses) = (0, 0, 0);
    for priority in [1, 7, 8, 9] {
        for deadline in 5..=8 {
            for estimate in 0..=4 {
                if 2 + estimate >= deadline {
                    continue;
                }
                for expires in [Some(3), Some(4), Some(5), None] {
                    let mut d = patient();
                    let other = &mut d.cast[0].goals[1];
                    other.priority = priority;
                    other.before = deadline;
                    other.estimated_ticks = estimate;
                    d.memories[2].observation.expires = expires;
                    // Independent calculation using only the two estimates.
                    let pause = priority < 8 && 4 + estimate < deadline && expires.is_none_or(|t| t > 4);
                    let immediate = play(&d, |_| Frame::default());
                    let silent = play(&d, |t| if t == 3 { adjustment(Adjustment::Miss) } else { Frame::default() });
                    if priority < 8 && !pause {
                        unsafe_pauses += 1;
                    }
                    actual_pauses += deferrals(&immediate).len();
                    assert_eq!(deferrals(&immediate).len(), usize::from(pause));
                    assert_eq!(deferrals(&immediate), deferrals(&silent));
                    assert_eq!(decisions(&immediate)[0], if pause { (4, 1, 2) } else { (2, 2, 4) });
                    assert_eq!(decisions(&silent)[0], (if pause { 4 } else { 2 }, 2, 4));
                    if deadline >= 7 {
                        assert_eq!(silent.state().holder(77), Some(50));
                    }
                    checked += 1;
                }
            }
        }
    }
    assert_eq!((checked, unsafe_pauses, actual_pauses), (272, 96, 40));
}

#[test]
fn a_new_source_or_player_choice_precedes_the_estimated_reply() {
    let mut d = patient();
    d.cast[0].attributions.push(Attribution { observation: 7, stated_origin: 103 });
    d.signals.push(Signal { id: 7, dispatch: 2, ..d.signals[0].clone() });
    let earlier = play(&d, |_| Frame::default());
    assert_eq!(decisions(&earlier), [(3, 1, 2)]);
    assert_eq!(deferrals(&earlier).len(), 1);
    let mut d = patient();
    d.cast[0].playable = true;
    let controlled = play(&d, |t| match t {
        3 => Frame { orders: vec![Order::pursue(10, 4, 2)], ..manual(10, true) },
        4 => manual(10, false),
        _ => Frame::default(),
    });
    assert_eq!(decisions(&controlled), [(3, 2, 4)]);
    assert_eq!(controlled.state().holder(77), Some(50));
    assert_eq!(deferrals(&controlled), deferrals(&earlier));
}

#[test]
fn hidden_failures_and_retries_cannot_extend_a_first_estimate() {
    let mut d = patient();
    d.cast[0].goals[0].before = 8;
    d.signals[1].before = Some(5);
    let expected = play(&d, |t| if t == 3 { adjustment(Adjustment::Miss) } else { Frame::default() });
    d.signals[1].inquiry.as_mut().unwrap().medium = Medium::Directed { from: 2, to: 1 };
    let failed = play(&d, |_| Frame::default());
    assert_eq!(failed.commits().map(|c| c.receipt.asking.len()).sum::<usize>(), 2);
    assert_eq!(deferrals(&failed), deferrals(&expected));
    assert_eq!(decisions(&failed), [(4, 2, 4)]);
    assert_eq!(decisions(&failed), decisions(&expected));

    let mut d = crossing();
    d.signals[0].inquiry.as_mut().unwrap().wait = true;
    assert!(matches!(compile(&d),Err(BuildError::Invalid{path,..}) if path=="signals[2].inquiry"));
}

#[test]
fn two_estimates_can_trigger_separate_reviews_of_the_same_goal() {
    let mut d = patient();
    for goal in &mut d.cast[0].goals {
        goal.before = 8;
    }
    let mut second = Signal { id: 7, dispatch: 4, ..d.signals[1].clone() };
    second.inquiry.as_mut().unwrap().opens = 3;
    d.signals.push(second);
    d.cast[0].attributions.push(Attribution { observation: 7, stated_origin: 102 });
    let r = play(&d, |t| if t == 3 { adjustment(Adjustment::Miss) } else { Frame::default() });
    let reviews = deferrals(&r).into_iter().map(|(t, row)| (t, row.signal, row.until)).collect::<Vec<_>>();
    assert_eq!(reviews, [(2, 5, 4), (4, 7, 5)]);
    assert_eq!(decisions(&r), [(5, 1, 2)]);
}

fn reply(value: u64) -> Frame {
    Frame { statements: vec![Statement { actor: 10, recipient: 20, topic: 50, value }], ..Frame::default() }
}

#[test]
fn the_player_must_have_heard_the_question_before_the_choice_and_may_wait_until_the_last_tick() {
    let mut d = crossing();
    d.cast[0].playable = true;
    d.cast[0].mobile = true;
    d.looks[0].tick = 0;
    d.signals[0].permitted = vec![Operation::Ignore, Operation::Miss];
    for adjustment in [None, Some(Adjustment::Ignore), Some(Adjustment::Miss)] {
        let r = play(&d, |tick| match tick {
            0 => Frame {
                changes: adjustment.map(|adjustment| Change { signal: 2, adjustment }).into_iter().collect(),
                ..manual(10, true)
            },
            1 | 6 => reply(3),
            _ => Frame::default(),
        });
        let receipt = |tick| &r.commits().nth(tick).unwrap().receipt;
        assert_eq!(receipt(1).statement_result(1, 10), Ok(()));
        assert_eq!(receipt(1).dispatches, [Dispatch::UnderControl(2)]);
        assert_eq!(receipt(6).dispatches, [Dispatch::Sent(2)]);
        let proof = explain(&r, Cause::Dispatch(2)).unwrap();
        let parents = &proof.steps[&Cause::Dispatch(2)].parents;
        assert!(parents.contains(&Cause::QuestionHeard(2)));
        assert!(parents.contains(&Cause::Statement { tick: 6, actor: 10 }));
        assert_eq!(receipt(8).missed.len(), usize::from(adjustment == Some(Adjustment::Miss)));
        assert_eq!(
            r.state().belief(20, 50),
            Some(if adjustment.is_none() { Belief::Known(3) } else { Belief::Unknown })
        );
    }
}

#[test]
fn a_new_sight_at_dispatch_neither_substitutes_a_correction_nor_authorizes_a_guess() {
    let mut d = crossing();
    d.cast[0].playable = true;
    d.cast[0].mobile = true;
    d.looks.push(Look { id: 3, tick: 2, revision: 2, target: 2, ..d.looks[0].clone() });
    for value in [2, 3] {
        let r = play(&d, |t| match t {
            0 => manual(10, true),
            2 => reply(value),
            3 => reply(2),
            _ => Frame::default(),
        });
        let receipt = |tick| &r.commits().nth(tick).unwrap().receipt;
        assert_eq!(receipt(2).statement_result(2, 10), Err(Refusal::UnsupportedStatement));
        assert_eq!(receipt(2).dispatches, [Dispatch::UnderControl(2)]);
        assert_eq!(receipt(3).dispatches, [Dispatch::Sent(2)]);
        let report = &heard_by(&r, 20).next().unwrap().report;
        assert_eq!((report.observed, report.delivered, report.value), (3, 5, 2));
    }
}

#[test]
fn the_decision_and_its_dispatch_can_have_distinct_evidence_for_the_same_meaning() {
    let mut d = crossing();
    d.cast[0].playable = true;
    d.cast[0].mobile = true;
    d.looks.push(Look { id: 3, tick: 2, revision: 2, ..d.looks[0].clone() });
    let r = play(&d, |t| match t {
        0 => manual(10, true),
        2 => reply(3),
        _ => Frame::default(),
    });
    let proof = explain(&r, Cause::Dispatch(2)).unwrap();
    // The second sight confirms the first but had not reached the player.
    let choice = Cause::Statement { actor: 10, tick: 2 };
    assert_eq!(proof.steps[&choice].parents, [Cause::Observation(1)]);
    assert!(proof.steps[&Cause::Dispatch(2)].parents.contains(&Cause::Observation(3)));
    assert!(proof.steps[&Cause::Dispatch(2)].parents.contains(&choice));
}
