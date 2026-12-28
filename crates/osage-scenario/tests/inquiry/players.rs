// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

use super::*;

pub(super) const SHIP: Ask = Ask { actor: 20, recipient: 10, topic: 50, commitment: None };
const DESK: Ask = Ask { actor: 10, recipient: 30, topic: 50, commitment: Some(1) };

fn question(ask: Ask) -> Frame {
    Frame { asks: vec![ask], ..Frame::default() }
}

fn workshop() -> Draft {
    let mut d = verse();
    d.cast[0].playable = true;
    d.cast[0].goals[0].opens = 1;
    d.cast[0].goals[0].before = 8;
    d
}

fn onboard() -> Draft {
    let mut d = crossing();
    d.cast[1].playable = true;
    d.cast[1].mobile = true;
    d
}

#[test]
fn ask_for_a_second_source_then_pursue_that_commitment_while_retaining_control() {
    let d = workshop();
    let r = play(&d, |tick| match tick {
        0 => manual(10, true),
        2 => question(DESK),
        5 => Frame { orders: vec![Order::pursue(10, 2, 1)], ..Frame::default() },
        _ => Frame::default(),
    });
    let sent = &r.commits().nth(2).unwrap().receipt;
    assert_eq!(sent.ask_result(2, 10), Ok(()));
    assert_eq!(sent.asking[0].reason, WaitReason::Uncorroborated { known: 1, required: 2 });
    assert_eq!(decisions(&r), [(5, 1, 2)]);
    let proof = explain(&r, Cause::Attempt { actor: 10, tick: 5 }).unwrap().steps;
    let choice = Cause::Ask { actor: 10, tick: 2 };
    // Report 4 was still in flight at selection. It explains the
    // reason at contact, not the information seen by the player.
    assert!(proof[&choice].parents.is_empty());
    assert_eq!(proof[&Cause::Question(5)].parents, [Cause::Observation(4), choice]);
    assert!(proof.contains_key(&Cause::QuestionHeard(5)));
    assert!(proof.contains_key(&Cause::Observation(5)));
    let quiet = branch_at(&r, 2, 2, "withhold", Frame::default(), Continuation::Resubmit).unwrap();
    let delta = compare(&r, &quiet).unwrap();
    assert_eq!(delta.first_perceptions[&30].tick, 3);
    assert_eq!(delta.first_perceptions[&10].tick, 4);
    assert_eq!(quiet.commits().nth(5).unwrap().receipt.attempts[0].result, Err(Refusal::UnsupportedGoal));
    for run in [&r, &quiet] {
        assert_eq!(run.state().manual_roles().collect::<Vec<_>>(), [10]);
        let bytes = save(run).unwrap();
        let recovered = load(run.model().clone(), &bytes, Limits { bytes: 1 << 20, ticks: 8 }).unwrap();
        assert_eq!(first_difference(run.commits(), recovered.commits()), None);
        assert_eq!(save(&recovered).unwrap(), bytes);
    }
}

#[test]
fn change_the_person_consulted_without_asking_both_or_disclosing_the_other_answer() {
    let mut d = workshop();
    d.cast[0].requirements.clear();
    d.memories[1].observation.value = 702;
    d.signals[0] = Signal { id: 4, source: 20, ..d.signals[1].clone() };
    let r = play(&d, |tick| match tick {
        0 => manual(10, true),
        2 => question(DESK),
        _ => Frame::default(),
    });
    let other =
        branch_at(&r, 2, 2, "first reader", question(Ask { recipient: 20, ..DESK }), Continuation::Resubmit).unwrap();
    for (run, recipient, value) in [(&r, 30, 702), (&other, 20, 701)] {
        let pages = project_perceptions(run, &[(10, 0..8), (20, 0..8), (30, 0..8)].into()).unwrap();
        assert_eq!(pages[&recipient], [Perception::Question { tick: 3, asker: 10, topic: 50 }]);
        assert!(pages[&(50 - recipient)].is_empty());
        assert_eq!(
            pages[&10],
            [Perception::Message {
                tick: 4,
                speaker: recipient,
                admitted: Answer { topic: 50, value, cited_origin: None }
            }]
        );
        assert_eq!(run.state().belief(10, 50), Some(Belief::Known(value)));
    }
}

#[test]
fn a_new_answer_can_cancel_a_replayed_question_and_a_future_goal_cannot_authorize_one() {
    let mut d = workshop();
    d.cast[0].requirements.clear();
    d.signals[0].permitted.push(Operation::Miss);
    let r = play(&d, |tick| match tick {
        0 => manual(10, true),
        1 => Frame { changes: vec![Change { signal: 4, adjustment: Adjustment::Miss }], ..Frame::default() },
        2 => question(DESK),
        _ => Frame::default(),
    });
    assert_eq!(accounts(&r), [(5, 4, Reception::Admitted)]);
    let restored = branch_at(&r, 1, 2, "hear the first reader", Frame::default(), Continuation::Resubmit).unwrap();
    assert_eq!(accounts(&restored), [(4, 2, Reception::Admitted)]);
    let tick = &restored.commits().nth(2).unwrap().receipt;
    assert_eq!(tick.ask_result(2, 10), Err(Refusal::UnsupportedQuestion));
    assert!(tick.asking.is_empty());
    assert!(explain(&restored, Cause::Question(5)).is_none());

    let mut d = workshop();
    d.cast[0].goals[0].opens = 2;
    let premature = play(&d, |tick| match tick {
        0 => manual(10, true),
        2 => question(DESK),
        _ => Frame::default(),
    });
    assert_eq!(premature.commits().nth(2).unwrap().receipt.ask_result(2, 10), Err(Refusal::UnsupportedQuestion));
    assert!(explain(&premature, Cause::Question(5)).is_none());
}

#[test]
fn permission_requires_the_right_actor_goal_topic_and_one_action() {
    let mut r = Run::new(1, compile(&workshop()).unwrap());
    assert!(r.advance(question(DESK)).is_err());
    r.advance(manual(10, true)).unwrap();
    r.advance(Frame::default()).unwrap();
    assert!(r.model().can_ask(r.state(), DESK));
    for wrong in [
        Ask { topic: 51, ..DESK },
        Ask { commitment: Some(2), topic: 51, ..DESK },
        Ask { commitment: Some(u64::MAX), ..DESK },
        Ask { actor: 20, ..DESK },
    ] {
        assert!(!r.model().can_ask(r.state(), wrong));
    }
    for invalid in [
        Frame { asks: vec![DESK, DESK], ..Frame::default() },
        Frame { control: manual(10, false).control, ..question(DESK) },
        Frame { statements: vec![Statement { actor: 10, recipient: 20, topic: 51, value: 4 }], ..question(DESK) },
        Frame { orders: vec![Order::travel(10, 2)], ..question(DESK) },
    ] {
        assert!(r.advance(invalid).is_err());
        assert_eq!(r.cut(), 2);
    }
    let commit = r.advance(question(Ask { commitment: None, ..DESK })).unwrap();
    // A known claim still needs corroboration only for the explicit goal.
    assert_eq!(commit.receipt.ask_result(2, 10), Err(Refusal::UnsupportedQuestion));
    assert!(commit.receipt.asking.is_empty());
}

#[test]
fn an_attempt_is_for_one_tick_and_selects_before_contact() {
    let mut d = onboard();
    let alternative = Signal { id: 3, ..d.signals[0].clone() };
    d.signals[0].inquiry.as_mut().unwrap().medium = Medium::Together;
    d.signals.push(alternative);
    for order in [false, true] {
        if order {
            d.signals.reverse();
        }
        let r = play(&d, |tick| match tick {
            0 => manual(20, true),
            1 | 5 => question(SHIP),
            _ => Frame::default(),
        });
        let log: Vec<_> = r
            .commits()
            .flat_map(|c| c.receipt.asking.iter().map(move |a| (c.stamp.tick, a.signal, a.result)))
            .collect();
        assert_eq!(log, [(1, 2, Err(ContactError::NoContact)), (5, 3, Ok(()))]);
        for tick in [1, 5] {
            assert_eq!(r.commits().nth(tick).unwrap().receipt.ask_result(tick as u64, 20), Ok(()));
        }
        let message = &heard_by(&r, 20).next().unwrap().report;
        assert_eq!((message.observed, message.delivered, message.value), (6, 8, 3));
        assert!(explain(&r, Cause::Question(2)).is_none());
    }
}
