// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

use super::*;

#[path = "alternatives.rs"]
mod alternatives;

fn say(value: u64) -> Frame {
    Frame { statements: vec![Statement { actor: 10, recipient: 20, topic: 52, value }], ..Frame::default() }
}

fn controlled(d: &Draft, tick: u64) -> Run<Package> {
    let mut r = start(d);
    simulate_until(&mut r, 3).unwrap();
    r.advance(Frame { orders: vec![Order::pursue(10, 4, 2)], ..manual(true) }).unwrap();
    simulate_until(&mut r, tick).unwrap();
    r
}

#[test]
fn keep_control_and_decide_the_same_account_or_silence() {
    let mut count = 0;
    for consent in 5..=10 {
        for tick in 8..=10 {
            for delay in 1..=4 {
                let mut d = report(consent);
                d.signals[0].delay = delay;
                let mut same_time = d.clone();
                same_time.signals[0].dispatch = tick;
                let automatic = finish(&same_time);
                let mut r = controlled(&d, tick);
                let mut quiet = r.fork_writer(2, "withhold").unwrap();
                let value = if consent < 8 { 71 } else { 72 };
                let receipt = &r.advance(say(value)).unwrap().receipt;
                assert_eq!(receipt.statement_result(tick, 10), Ok(()));
                assert_eq!(receipt.dispatches, [Dispatch::Sent(102)]);
                assert_eq!(r.state().belief(20, 52), Some(Unknown));
                for run in [&mut r, &mut quiet] {
                    simulate_until(run, d.duration).unwrap();
                    assert_eq!(run.state().manual_roles().collect::<Vec<_>>(), [10]);
                    assert_eq!(run.state().belief(10, 52), Some(Known(value)));
                }
                assert_eq!(heard_by(&r, 20).count(), 1);
                assert!(heard_by(&r, 20).eq(heard_by(&automatic, 20)));
                assert_eq!(reader(&r), reader(&automatic));
                assert!(heard_by(&quiet, 20).next().is_none());
                assert_eq!(reader(&quiet), None);
                let delta = compare(&r, &quiet).unwrap();
                assert!(delta.first_feedback.is_none());
                assert_eq!(delta.first_perceptions[&20].tick, tick + delay);
                count += 1;
            }
        }
    }
    assert_eq!(count, 72);
    println!(
        "{count} player statements matched autonomous delivery and {count} silent branches kept the result private"
    );
}

#[test]
fn an_attempt_is_private_and_never_reserves_a_later_opportunity() {
    let d = report(7);
    for case in 0..5 {
        let mut d = d.clone();
        let mut frame = say(71);
        let mut tick = 8;
        match case {
            0 => frame.statements[0].recipient = 777,
            1 => d.signals[0].medium = Medium::Together,
            2 => tick = 11,
            3 => d.signals[0].dispatch = 9,
            _ => {
                d.signals[0].language = Some(8);
                d.vocabulary.push(minds::language::Entry {
                    actor: 10,
                    language: 8,
                    topic: 52,
                    value: 72,
                    form: 800,
                    speak: true,
                    understand: false,
                    evidence: vec![11],
                });
            }
        }
        let mut r = controlled(&d, tick);
        let receipt = &r.advance(frame).unwrap().receipt;
        assert_eq!(receipt.statement_result(tick, 10), Ok(()));
        simulate_until(&mut r, d.duration).unwrap();
        assert_eq!(r.state().belief(20, 52), Some(Unknown));
        assert!(explain(&r, Cause::Dispatch(102)).is_none());
        assert!(explain(&r, Cause::Statement { tick, actor: 10 }).is_some());
    }
}

#[test]
fn a_release_has_one_cause_and_one_channel_even_when_windows_overlap() {
    let mut d = report(7);
    d.signals.push(Signal { id: 100, dispatch: 8, ..d.signals[0].clone() });
    let mut r = controlled(&d, 8);
    let receipt = &r.advance(say(71)).unwrap().receipt;
    assert_eq!(receipt.dispatches, [Dispatch::Sent(102), Dispatch::UnderControl(100)]);
    simulate_until(&mut r, d.duration).unwrap();
    let proof = explain(&r, Cause::Observation(102)).unwrap();
    let choice = Cause::Statement { tick: 8, actor: 10 };
    assert!(proof.steps[&Cause::Dispatch(102)].parents.contains(&choice));
    assert_eq!(proof.steps[&choice].parents, [Cause::Observation(101)]);
    assert!(proof.steps.contains_key(&result(2)));
    assert_eq!(heard_by(&r, 20).count(), 1);
    let bytes = archive::save(&r).unwrap();
    let replay = archive::load(r.model().clone(), &bytes, Limits { bytes: 1 << 20, ticks: 16 }).unwrap();
    assert_eq!(archive::save(&replay).unwrap(), bytes);
    assert_eq!(explain(&replay, Cause::Observation(102)), Some(proof));

    let travel = Frame { orders: vec![Order::travel(10, 4)], ..manual(true) };
    let other = branch_at(&r, 3, 3, "the answer changed", travel, Continuation::Resubmit).unwrap();
    assert_eq!(other.state().belief(10, 52), Some(Known(72)));
    assert_eq!(other.commits().nth(8).unwrap().receipt.statement_result(8, 10), Err(Refusal::UnsupportedStatement));
    assert_eq!(other.state().belief(20, 52), Some(Unknown));
    assert!(explain(&other, choice).is_none());
}

#[test]
fn an_unauthorized_or_double_action_fails_atomically_and_a_guess_does_not_authorize_speech() {
    let d = report(7);
    let mut r = controlled(&d, 7);
    let wrong = Err(Refusal::UnsupportedStatement);
    assert_eq!(r.advance(say(71)).unwrap().receipt.statement_result(7, 10), wrong);
    assert_eq!(r.state().belief(10, 52), Some(Known(71)));
    let mut twice = say(71);
    twice.statements.push(twice.statements[0]);
    for invalid in [
        twice,
        Frame { orders: vec![Order::travel(10, 2)], ..say(71) },
        Frame { control: manual(false).control, ..say(71) },
    ] {
        assert!(r.advance(invalid).is_err());
        assert_eq!(r.cut(), 8);
    }
    assert_eq!(r.advance(say(72)).unwrap().receipt.statement_result(8, 10), wrong);
    assert_eq!(r.advance(say(71)).unwrap().receipt.statement_result(9, 10), Ok(()));
    simulate_until(&mut r, d.duration).unwrap();
    assert_eq!(reader(&r), Some((13, 2)));
}
