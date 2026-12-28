// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

use super::*;

fn option(believed: u64) -> AlternativeReport {
    AlternativeReport { believed, said: 143 - believed, motive: None, evidence: vec![11] }
}

fn instead(believed: u64, said: u64) -> Frame {
    Frame {
        contradictions: vec![Contradiction { actor: 10, recipient: 20, topic: 52, believed, said }],
        ..Frame::default()
    }
}

fn decision(believed: u64) -> Cause {
    Cause::Contradiction { signal: 102, believed, said: 143 - believed }
}

#[test]
fn the_same_result_can_lead_to_either_choice_only_after_hearing() {
    let mut count = 0;
    let mut on_time = 0;
    for consent in 5..=10 {
        for tick in 8..=10 {
            for delay in 1..=4 {
                let mut d = report(consent);
                let believed = if consent < 8 { 71 } else { 72 };
                let said = 143 - believed;
                let signal = &mut d.signals[0];
                signal.delay = delay;
                signal.alternative = Some(option(believed));
                let mut r = controlled(&d, tick);
                r.advance(say(believed)).unwrap();
                simulate_until(&mut r, d.duration).unwrap();
                let other =
                    branch_at(&r, tick, 2, "other account", instead(believed, said), Continuation::Resubmit).unwrap();
                let delta = compare(&r, &other).unwrap();
                assert_eq!(delta.shared_commits, tick as usize);
                assert!(delta.first_feedback.is_none());
                assert_eq!(delta.first_perceptions[&20].tick, tick + delay);
                assert_eq!(r.state().holder(77), other.state().holder(77));
                let arrival = tick + delay + 2;
                on_time += usize::from(arrival < d.duration);
                for (run, value) in [(&r, believed), (&other, said)] {
                    assert_eq!(run.state().belief(10, 52), Some(Known(believed)));
                    assert_eq!(run.state().belief(20, 52), Some(Known(value)));
                    assert_eq!(heard_by(run, 20).count(), 1);
                    assert_eq!(heard_by(run, 20).next().unwrap().report.delivered, tick + delay);
                    let destination = if value == 71 { 2 } else { 3 };
                    assert_eq!(reader(run), (arrival < d.duration).then_some((arrival, destination)));
                    let action = Cause::Attempt { actor: 20, tick: tick + delay };
                    let proof = if arrival < d.duration {
                        explain(run, action).unwrap()
                    } else {
                        // A correct interpretation never extends the appointment.
                        assert!(explain(run, action).is_none());
                        explain(run, Cause::Observation(102)).unwrap()
                    };
                    assert!(proof.steps.contains_key(&result(2)));
                    assert_eq!(proof.steps.contains_key(&decision(believed)), value != believed);
                    let speaker = Cause::Statement { tick, actor: 10 };
                    assert_eq!(proof.steps[&speaker].parents, [Cause::Observation(101)]);
                    if value != believed {
                        assert_eq!(proof.steps[&Cause::Dispatch(102)].parents, [decision(believed)]);
                        assert_eq!(proof.steps[&decision(believed)].parents, [Cause::Observation(101), speaker]);
                    }
                }
                count += 1;
            }
        }
    }
    assert_eq!((count, on_time), (72, 66));
    println!(
        "{count} paired reports with unchanged outcomes and hearing time, {on_time} different visits, 6 too late for either desk"
    );
}

fn motivated() -> Draft {
    let mut d = report(7);
    let mut rule = option(71);
    rule.motive = Some(Motive { topic: 53, value: 9 });
    d.signals[0].alternative = Some(rule);
    let mut reason = account(9, 1);
    reason.observation.topic = 53;
    d.memories.push(reason);
    d
}

#[test]
fn only_a_current_private_motive_changes_an_automatic_report() {
    let d = motivated();
    let r = finish(&d);
    assert_eq!(reader(&r), Some((12, 3)));
    assert_eq!(r.state().belief(10, 52), Some(Known(71)));
    assert_eq!(r.state().belief(20, 53), Some(Unknown));
    let proof = explain(&r, Cause::Observation(102)).unwrap();
    assert_eq!(proof.steps[&decision(71)].parents, [Cause::Observation(101), Cause::Observation(103)]);
    assert_eq!(proof.steps[&decision(71)].assertions, [11]);
    assert_eq!(r.model().dependencies()["signals[102].alternative"], [11]);
    assert_eq!(r.commits().flat_map(|c| c.receipt.contradictions()).collect::<Vec<_>>(), [(102, 71, 72)]);

    for case in 0..5 {
        let mut d = d.clone();
        let reason = &mut d.memories.last_mut().unwrap().observation;
        match case {
            0 => reason.value = 8,
            1 => reason.expires = Some(8),
            2 => {
                let mut conflict = d.memories.last().unwrap().clone();
                conflict.observation.value = 8;
                conflict.observation.id = 104;
                d.memories.push(conflict);
            }
            3 => {
                d.memories.pop();
            }
            _ => d.signals[0].alternative = Some(option(71)),
        }
        let ordinary = finish(&d);
        assert!(explain(&ordinary, decision(71)).is_none());
        assert_eq!(reader(&ordinary), Some((12, 2)));
    }
    for (frame, expected) in [(Frame::default(), None), (say(71), Some((12, 2))), (instead(71, 72), Some((12, 3)))] {
        let mut r = controlled(&d, 8);
        r.advance(frame).unwrap();
        simulate_until(&mut r, d.duration).unwrap();
        assert_eq!(reader(&r), expected);
        if let Some(proof) = explain(&r, decision(71)) {
            assert!(proof.steps.contains_key(&Cause::Statement { tick: 8, actor: 10 }));
            assert!(!proof.steps.contains_key(&Cause::Observation(103)));
        }
    }
}

#[test]
fn the_motive_can_arrive_in_time_or_too_late_and_a_replayed_choice_requires_the_same_belief() {
    let mut d = motivated();
    let reason = &mut d.memories.last_mut().unwrap().observation;
    reason.source = 30;
    reason.recipient = 30;
    d.signals.push(Signal {
        id: 104,
        source: 30,
        recipient: 10,
        topic: 53,
        dispatch: 6,
        before: None,
        alternative: None,
        medium: Medium::Directed { from: 1, to: 4 },
        ..d.signals[0].clone()
    });
    let r = finish(&d);
    let at = |extra| Frame {
        changes: vec![Change { signal: 104, adjustment: Adjustment::Delay { extra } }],
        ..Frame::default()
    };
    let late = branch_at(&r, 6, 2, "one tick later", at(1), Continuation::Autonomous).unwrap();
    for (run, target) in [(&r, 3), (&late, 2)] {
        assert_eq!(reader(run), Some((12, target)));
        assert_eq!(run.state().belief(10, 52), Some(Known(71)));
        assert_eq!(run.state().belief(10, 53), Some(Known(9)));
        let steps = explain(run, Cause::Observation(102)).unwrap().steps;
        assert_eq!(steps.contains_key(&Cause::Observation(104)), target == 3);
        assert_eq!(steps.contains_key(&decision(71)), target == 3);
        let saved = archive::save(run).unwrap();
        let restored = archive::load(run.model().clone(), &saved, Limits { ticks: 16, bytes: 1 << 20 }).unwrap();
        assert_eq!(archive::save(&restored).unwrap(), saved);
        assert_eq!(explain(&restored, Cause::Observation(102)).unwrap().steps, steps);
    }

    let mut r = controlled(&d, 8);
    r.advance(instead(71, 72)).unwrap();
    simulate_until(&mut r, d.duration).unwrap();
    let travel = Frame { orders: vec![Order::travel(10, 4)], ..manual(true) };
    let stale = branch_at(&r, 3, 3, "different result", travel, Continuation::Resubmit).unwrap();
    assert_eq!(stale.state().belief(10, 52), Some(Known(72)));
    assert_eq!(stale.commits().nth(8).unwrap().receipt.statement_result(8, 10), Err(Refusal::UnsupportedStatement));
    assert_eq!(stale.state().belief(20, 52), Some(Unknown));
    assert!(explain(&stale, decision(71)).is_none());
}

#[test]
fn the_spoken_form_can_be_blocked_misunderstood_or_distrusted() {
    let mut d = motivated();
    d.signals[0].language = Some(8);
    let entry = |actor, value, form| minds::language::Entry {
        actor,
        language: 8,
        topic: 52,
        value,
        form,
        speak: actor == 10,
        understand: actor == 20,
        evidence: vec![10],
    };
    d.vocabulary.push(entry(10, 71, 801));
    let blocked = finish(&d);
    assert_eq!(blocked.commits().nth(8).unwrap().receipt.dispatches, [Dispatch::Inexpressible(102)]);
    assert!(explain(&blocked, decision(71)).is_none());
    assert_eq!(reader(&blocked), None);
    d.vocabulary.push(entry(10, 72, 802));
    let unheard = finish(&d);
    assert_eq!(sounds_for(&unheard, 20).next().unwrap().utterance.form, 802);
    assert_eq!(reader(&unheard), None);
    // The listener's independent interpretation happens to agree with
    // the original belief, despite what the speaker chose to say.
    d.vocabulary.push(entry(20, 71, 802));
    let misread = finish(&d);
    assert_eq!(reader(&misread), Some((12, 2)));
    let proof = explain(&misread, Cause::Observation(102)).unwrap();
    assert!(proof.steps.contains_key(&decision(71)));
    assert_eq!(proof.steps[&Cause::Observation(102)].parents, [Cause::Sound(102)]);
    d.cast[1].policy.trusted = vec![20];
    let ignored = finish(&d);
    assert_eq!(heard_by(&ignored, 20).next().unwrap().reception, Reception::Untrusted);
    assert_eq!(reader(&ignored), None);
}

#[test]
fn opting_in_is_per_channel_and_does_not_authorize_another_action() {
    let mut d = motivated();
    for case in 0..4 {
        let mut bad = d.clone();
        let rule = bad.signals[0].alternative.as_mut().unwrap();
        match case {
            0 => rule.said = rule.believed,
            1 => rule.motive.as_mut().unwrap().topic = 52,
            2 => rule.evidence.clear(),
            _ => rule.evidence[0] = 9999,
        }
        assert!(compile(&bad).is_err());
    }
    let mut r = controlled(&d, 8);
    let claim = instead(71, 72);
    let mut double = claim.clone();
    double.contradictions.push(double.contradictions[0]);
    for invalid in [
        double,
        Frame { control: manual(false).control, ..claim.clone() },
        Frame { statements: say(71).statements, ..claim.clone() },
        Frame { orders: vec![Order::travel(10, 2)], ..claim.clone() },
        Frame { asks: vec![Ask { actor: 10, recipient: 20, topic: 52, commitment: None }], ..claim.clone() },
    ] {
        assert!(r.advance(invalid).is_err());
        assert_eq!(r.cut(), 8);
    }
    assert_eq!(r.advance(instead(71, 71)).unwrap().receipt.statement_result(8, 10), Err(Refusal::UnsupportedStatement));
    let unknown = r.advance(instead(71, 73)).unwrap();
    assert_eq!(unknown.receipt.statement_result(9, 10), Ok(()));
    assert_eq!(unknown.receipt.dispatches, [Dispatch::UnderControl(102)]);
    let sent = r.advance(claim.clone()).unwrap();
    assert_eq!(sent.receipt.dispatches, [Dispatch::Sent(102)]);

    d.signals[0].alternative = None;
    let mut no_channel = controlled(&d, 8);
    let attempt = &no_channel.advance(claim.clone()).unwrap().receipt;
    assert_eq!(attempt.statement_result(8, 10), Ok(()));
    assert_eq!(attempt.dispatches, [Dispatch::UnderControl(102)]);
    simulate_until(&mut no_channel, d.duration).unwrap();
    assert_eq!(reader(&no_channel), None);
    for id in [1030, 1040] {
        d.signals.push(Signal { id, alternative: Some(option(71)), ..d.signals[0].clone() });
    }
    let mut overlap = controlled(&d, 8);
    let sent = &overlap.advance(claim).unwrap().receipt;
    assert_eq!(sent.dispatches, [Dispatch::UnderControl(102), Dispatch::Sent(1030), Dispatch::UnderControl(1040)]);
    simulate_until(&mut overlap, d.duration).unwrap();
    assert_eq!(heard_by(&overlap, 20).count(), 1);
}

#[test]
fn the_speaker_rechecks_after_arrivals_and_preserves_delivery_interventions() {
    // At tick 8 a second source arrives between choosing and speaking.
    for value in [71, 72] {
        let mut d = motivated();
        let mut incoming = account(value, 1);
        incoming.observation.id = 104;
        incoming.observation.recipient = 30;
        incoming.observation.source = 30;
        d.memories.push(incoming);
        d.signals.push(Signal {
            id: 105,
            source: 30,
            recipient: 10,
            dispatch: 6,
            before: None,
            alternative: None,
            medium: Medium::Directed { from: 1, to: 4 },
            ..d.signals[0].clone()
        });
        let mut r = controlled(&d, 8);
        let frame = instead(71, 72);
        assert!(frame.contradictions[0].supported_by(r.state()));
        let ack = r.advance(frame).unwrap().receipt.statement_result(8, 10);
        let choice = Cause::Statement { tick: 8, actor: 10 };
        simulate_until(&mut r, d.duration).unwrap();
        if value == 71 {
            assert_eq!(ack, Ok(()));
            assert_eq!(reader(&r), Some((12, 3)));
            let proof = explain(&r, Cause::Observation(102)).unwrap();
            assert_eq!(proof.steps[&choice].parents, [Cause::Observation(101)]);
            assert_eq!(proof.steps[&decision(71)].parents, [Cause::Observation(101), Cause::Observation(105), choice]);
        } else {
            assert_eq!(r.state().belief(10, 52), Some(Conflict));
            assert_eq!(ack, Err(Refusal::UnsupportedStatement));
            assert!(explain(&r, choice).is_none());
            assert_eq!(reader(&r), None);
        }
    }

    let r = finish(&motivated());
    for adjustment in [Adjustment::Miss, Adjustment::Ignore, Adjustment::Delay { extra: 2 }] {
        let frame = Frame { changes: vec![Change { signal: 102, adjustment }], ..Frame::default() };
        let other = branch_at(&r, 5, 2, "delivery", frame, Continuation::Autonomous).unwrap();
        assert!(explain(&other, decision(71)).is_some());
        assert_eq!(reader(&other), matches!(adjustment, Adjustment::Delay { .. }).then_some((14, 3)));
        assert_eq!(other.state().belief(10, 52), Some(Known(71)));
    }
}
