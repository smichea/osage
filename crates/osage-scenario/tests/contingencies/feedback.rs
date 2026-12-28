// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

use super::*;
use minds::Belief::{Conflict, Known, Unknown};

#[path = "statements.rs"]
mod statements;

// The carrier has no next errand. A reader elsewhere chooses a desk
// according to the answer heard, even though the reader never saw the copy.
fn report(consent: u64) -> Draft {
    let mut d = workshop(consent);
    d.history.assertions.last_mut().unwrap().value =
        "Say 71 for a return in time or 72 for a miss. The reader chooses desk 2 or 3 respectively.".into();
    let carrier = &mut d.cast[0];
    carrier.goals.retain(|g| g.id == 2);
    carrier.contingencies.clear();
    carrier.outcome_memories.push(OutcomeMemory {
        goal: 2,
        id: 101,
        topic: 52,
        met: 71,
        missed: 72,
        revision: 1,
        evidence: vec![11],
    });
    let reader = &mut d.cast[1];
    reader.mobile = true;
    reader.policy.trusted.push(10);
    reader.goals = vec![Goal {
        id: 61,
        topic: 52,
        opens: 0,
        before: d.duration,
        priority: 1,
        estimated_ticks: 2,
        targets: vec![Target { value: 71, target: 2 }, Target { value: 72, target: 3 }],
        evidence: vec![11],
    }];
    let mut signal = Draft::from_json(include_str!("../data/verse.json")).unwrap().signals.remove(0);
    signal.id = 102;
    signal.source = 10;
    signal.recipient = 20;
    signal.dispatch = 5;
    signal.before = Some(11);
    signal.delay = 2;
    signal.topic = 52;
    signal.permitted = vec![Operation::Delay, Operation::Miss, Operation::Ignore];
    signal.medium = Medium::Directed { from: 4, to: 1 };
    d.signals.push(signal);
    d
}

fn account(value: u64, revision: u64) -> Memory {
    Memory {
        observation: Observation {
            id: 103,
            recipient: 10,
            source: 10,
            topic: 52,
            value,
            revision,
            observed: 0,
            delivered: 0,
            expires: None,
        },
        evidence: vec![11],
    }
}

fn reader(r: &Run<Package>) -> Option<(u64, u64)> {
    let mut visits = r.commits().flat_map(|c| &c.receipt.events).filter(|e| e.actor == 20);
    let first = visits.next().map(|e| (e.tick, e.place));
    assert!(visits.next().is_none());
    first
}

#[test]
fn the_readers_own_decision_follows_actual_acceptance_under_the_same_signal_schedule() {
    let mut correct = [0; 4];
    for consent in 5..=10 {
        for entry in [0, 5, consent] {
            for delay in 1..=4 {
                let mut d = report(consent);
                d.space.people[4].enters = entry;
                let signal = &mut d.signals[0];
                signal.dispatch = 8;
                signal.before = None;
                signal.delay = delay;
                let met = entry.max(consent).max(5) < 8;
                let expected = (8 + delay + 2, if met { 2 } else { 3 });
                for (i, fixed) in [None, Some(71), Some(72), None].into_iter().enumerate() {
                    let mut trial = d.clone();
                    if i < 3 {
                        trial.cast[0].outcome_memories.clear();
                    }
                    if let Some(value) = fixed {
                        trial.memories.push(account(value, 1));
                    }
                    let r = finish(&trial);
                    assert_eq!(r.state().holder(77), Some(if met { 50 } else { 10 }));
                    correct[i] += usize::from(reader(&r) == Some(expected));
                    if i == 3 {
                        assert_eq!(reader(&r), Some(expected));
                    } else if i == 0 {
                        assert_eq!(reader(&r), None);
                    }
                }
            }
        }
    }
    eprintln!("72 messages · absent / fixed 71 / fixed 72 / actual result · correct visits {correct:?}");
    assert_eq!(correct, [0, 36, 36, 72]);
}

#[test]
fn no_earlier_speech_no_public_memory_and_only_the_disclosed_account_at_delivery() {
    for consent in 5..=8 {
        let d = report(consent);
        let mut r = start(&d);
        let t = consent.min(7);
        let (value, target) = if consent < 8 { (71, 2) } else { (72, 3) };
        simulate_until(&mut r, t).unwrap();
        assert_eq!(r.state().belief(10, 52), Some(Unknown));
        assert!(explain(&r, Cause::Observation(101)).is_none());
        r.advance(Frame::default()).unwrap();
        let receipt = &r.commits().next_back().unwrap().receipt;
        assert_eq!(receipt.dispatches, [Dispatch::UnknownOrDisputed(102)]);
        assert_eq!(receipt.feedback.len(), 1);
        assert_eq!(receipt.feedback[0].reception, Reception::Admitted);
        assert_eq!(receipt.feedback[0].observation.observed, t);
        assert_eq!(r.state().belief(10, 52), Some(Known(value)));
        let private = minds::Claim { topic: 52, source: 10, value, cited_origin: None };
        assert!(role_briefing(&r, 10).unwrap().claims.contains(&private));
        for actor in [20, 30, 40, 50] {
            assert_eq!(r.state().belief(actor, 52), Some(Unknown));
            assert!(!role_briefing(&r, actor).unwrap().claims.contains(&private));
        }
        simulate_until(&mut r, t + 3).unwrap();
        assert_eq!(r.commits().nth(t as usize + 1).unwrap().receipt.dispatches, [Dispatch::Sent(102)]);
        assert_eq!(r.state().belief(20, 52), Some(Unknown));
        r.advance(Frame::default()).unwrap();
        assert_eq!(r.state().belief(20, 52), Some(Known(value)));
        assert_eq!(r.state().belief(30, 52), Some(Unknown));
        let heard = heard_by(&r, 20).next().unwrap();
        assert_eq!((heard.report.id, heard.report.observed, heard.report.delivered), (102, t + 1, t + 3));
        assert_eq!(heard_by(&r, 10).count(), 0);
        let attempt = Cause::Attempt { actor: 20, tick: t + 3 };
        let proof = explain(&r, attempt).unwrap();
        assert_eq!(proof.steps[&attempt].parents, [Cause::Observation(102)]);
        assert_eq!(proof.steps[&Cause::Observation(102)].parents, [Cause::Dispatch(102)]);
        assert_eq!(proof.steps[&Cause::Dispatch(102)].parents, [Cause::Observation(101)]);
        let memory = &proof.steps[&Cause::Observation(101)];
        assert_eq!(memory.parents, [result(2)]);
        assert_eq!(memory.assertions, [11]);
        assert_eq!(proof.positions[&Cause::Dispatch(102)][0].anchor, 4);
        simulate_until(&mut r, d.duration).unwrap();
        assert_eq!(reader(&r), Some((t + 5, target)));
    }
}

#[test]
fn a_newer_self_account_or_a_conflict_is_never_overwritten_by_the_mapping() {
    for revision in [1, 2] {
        let mut d = report(7);
        d.memories.push(account(72, revision));
        d.signals[0].dispatch = 8;
        let r = finish(&d);
        assert_eq!(r.state().goal_outcome(10, 2), Some(Met));
        let feedback = &r.commits().nth(7).unwrap().receipt.feedback[0];
        if revision == 1 {
            assert_eq!(feedback.reception, Reception::Admitted);
            assert_eq!(r.state().belief(10, 52), Some(Conflict));
            assert_eq!(reader(&r), None);
        } else {
            assert_eq!(feedback.reception, Reception::Superseded);
            assert_eq!(r.state().belief(10, 52), Some(Known(72)));
            assert_eq!(reader(&r), Some((12, 3)));
            assert!(explain(&r, Cause::Observation(101)).is_none());
            assert_eq!(explain(&r, Cause::Reception(101)).unwrap().steps[&Cause::Reception(101)].parents, [result(2)]);
        }
    }
}

#[test]
fn the_same_walk_with_a_different_commitment_changes_only_the_later_account_for_the_reader() {
    let d = report(7);
    let mut r = start(&d);
    let chosen = |order| Frame { orders: vec![order], ..manual(true) };
    simulate_until(&mut r, 3).unwrap();
    r.advance(chosen(Order::pursue(10, 4, 2))).unwrap();
    simulate_until(&mut r, 9).unwrap();
    r.advance(manual(false)).unwrap();
    simulate_until(&mut r, d.duration).unwrap();
    let other = branch_at(&r, 3, 2, "visit only", chosen(Order::travel(10, 4)), Continuation::Resubmit).unwrap();
    let delta = compare(&r, &other).unwrap();
    let change = delta.first_feedback.as_ref().unwrap();
    let left = &change.left.as_ref().unwrap().observation;
    let right = &change.right.as_ref().unwrap().observation;
    assert_eq!((left.recipient, left.delivered, left.value), (10, 7, 71));
    assert_eq!((right.recipient, right.delivered, right.value), (10, 7, 72));
    assert_eq!(delta.first_perceptions.len(), 1);
    let first = &delta.first_perceptions[&20];
    assert_eq!(first.tick, 11);
    for (run, value, target, visible) in [(&r, 71, 2, first.difference.left), (&other, 72, 3, first.difference.right)] {
        assert_eq!(visits(run)[0], (5, 4));
        assert_eq!(run.commits().nth(8).unwrap().receipt.dispatches, [Dispatch::UnderControl(102)]);
        assert_eq!(run.commits().nth(9).unwrap().receipt.dispatches, [Dispatch::Sent(102)]);
        assert_eq!(
            visible,
            Some(Perception::Message {
                tick: 11,
                speaker: 10,
                admitted: Answer { topic: 52, value, cited_origin: None }
            })
        );
        assert_eq!(reader(run), Some((13, target)));
        assert_eq!(run.state().belief(10, 52), Some(Known(value)));
    }
    assert_eq!(r.state().holder(77), Some(50));
    assert_eq!(other.state().holder(77), Some(10));
    assert_eq!(compare(&r, &other).unwrap(), delta);
}

#[test]
fn language_contact_and_interventions_can_still_block_delay_or_change_the_answer() {
    let d = report(7);
    let r = finish(&d);
    for adjustment in [Adjustment::Miss, Adjustment::Ignore, Adjustment::Delay { extra: 2 }] {
        let frame = Frame { changes: vec![Change { signal: 102, adjustment }], ..Frame::default() };
        let other = branch_at(&r, 5, 2, "delivery", frame, Continuation::Autonomous).unwrap();
        assert_eq!(other.state().belief(10, 52), Some(Known(71)));
        let delivered = matches!(adjustment, Adjustment::Delay { .. });
        assert_eq!(reader(&other), delivered.then_some((14, 2)));
        assert_eq!(other.state().belief(20, 52), Some(if delivered { Known(71) } else { Unknown }));
    }
    let mut apart = d.clone();
    apart.signals[0].medium = Medium::Together;
    let no_contact = finish(&apart);
    assert_eq!(reader(&no_contact), None);
    assert!(no_contact.commits().flat_map(|c| &c.receipt.dispatches).all(|s| *s == Dispatch::NoContact(102)));
    let mut spoken = d;
    spoken.signals[0].language = Some(8);
    let entry = |actor, value| minds::language::Entry {
        actor,
        language: 8,
        topic: 52,
        value,
        form: 800,
        speak: actor == 10,
        understand: actor == 20,
        evidence: vec![11],
    };
    spoken.vocabulary.push(entry(10, 71));
    let unfamiliar = finish(&spoken);
    assert_eq!(sounds_for(&unfamiliar, 20).count(), 1);
    assert_eq!(heard_by(&unfamiliar, 20).count(), 0);
    assert_eq!(reader(&unfamiliar), None);
    spoken.vocabulary.push(entry(20, 72));
    let misread = finish(&spoken);
    assert_eq!(reader(&misread), Some((12, 3)));
    assert_eq!(misread.state().belief(10, 52), Some(Known(71)));
    assert_eq!(misread.state().belief(20, 52), Some(Known(72)));
    let proof = explain(&misread, Cause::Attempt { actor: 20, tick: 10 }).unwrap();
    assert_eq!(proof.steps[&Cause::Observation(102)].parents, [Cause::Sound(102)]);
    assert!(proof.steps.contains_key(&result(2)));
    spoken.cast[1].policy.trusted = vec![20];
    let untrusted = finish(&spoken);
    assert_eq!(heard_by(&untrusted, 20).next().unwrap().reception, Reception::Untrusted);
    assert_eq!(reader(&untrusted), None);
}

#[test]
fn archives_cover_the_private_result_the_pending_signal_and_the_received_answer() {
    let limits = Limits { bytes: 1 << 20, ticks: 16 };
    for consent in [7, 8] {
        let d = report(consent);
        let reference = finish(&d);
        let mut r = start(&d);
        assert_eq!(r.model().dependencies()["cast[10].outcome_memories[101]"], [11]);
        let mut changed = d.clone();
        changed.cast[0].outcome_memories[0].met = 73;
        let other = compile(&changed).unwrap();
        for n in 0..=d.duration {
            let bytes = archive::save(&r).unwrap();
            assert!(matches!(archive::load(other.clone(), &bytes, limits), Err(archive::Error::WrongBuild)));
            let recovered = archive::load(r.model().clone(), &bytes, limits).unwrap();
            assert_eq!(recovered.state(), r.state());
            for actor in [10, 20] {
                assert_eq!(role_briefing(&recovered, actor), role_briefing(&r, actor));
            }
            let mut future = recovered.fork_writer(3, "resume").unwrap();
            simulate_until(&mut future, d.duration).unwrap();
            assert_eq!(first_difference(reference.commits(), future.commits()), None);
            if n < d.duration {
                r.advance(Frame::default()).unwrap();
            }
        }
    }
}

#[test]
fn binding_requires_a_real_goal_trusted_first_hand_experience_and_fresh_observation_ids() {
    let initial = report(7);
    let mut broken = initial.clone();
    broken.cast[0].policy.trusted.retain(|&id| id != 10);
    assert!(compile(&broken).unwrap_err().to_string().contains("trust"));
    broken = initial.clone();
    broken.cast[0].outcome_memories[0].goal = 9;
    assert!(compile(&broken).unwrap_err().to_string().contains("tracked goal"));
    broken.cast[0].goals.clear();
    broken.cast[0].offer = None;
    broken.agreements.clear();
    assert!(compile(&broken).unwrap_err().to_string().contains("tracked goal"));
    for id in [1, 3, 102] {
        let mut d = initial.clone();
        d.cast[0].outcome_memories[0].id = id;
        assert!(compile(&d).unwrap_err().to_string().contains("duplicate observation"));
    }
    for evidence in [vec![], vec![9999]] {
        let mut d = initial.clone();
        d.cast[0].outcome_memories[0].evidence = evidence;
        assert!(compile(&d).unwrap_err().to_string().contains("outcome_memories"));
    }
    let mut d = initial.clone();
    d.cast[0].outcome_memories.push(OutcomeMemory { id: 104, ..initial.cast[0].outcome_memories[0].clone() });
    assert!(compile(&d).unwrap_err().to_string().contains("duplicate memory"));
}

#[test]
fn two_results_in_one_tick_use_stable_id_order_and_can_inform_a_later_decision() {
    let mut d = report(7);
    d.signals.clear();
    let role = &mut d.cast[0];
    let appointment = role.goals[0].clone();
    role.goals.push(Goal { id: 8, topic: 88, ..appointment.clone() });
    role.goals.push(Goal {
        id: 9,
        topic: 52,
        opens: 0,
        before: 11,
        targets: vec![Target { value: 71, target: 2 }],
        ..appointment
    });
    role.outcome_memories.push(OutcomeMemory { id: 100, goal: 8, revision: 0, ..role.outcome_memories[0].clone() });
    let r = finish(&d);
    let at = &r.commits().nth(7).unwrap().receipt;
    assert_eq!(at.resolutions.iter().map(|(_, r)| r.goal).collect::<Vec<_>>(), [2, 8]);
    assert_eq!(at.feedback.iter().map(|f| f.observation.id).collect::<Vec<_>>(), [100, 101]);
    assert_eq!(r.state().belief(10, 52), Some(Known(71)));
    assert_eq!(visits(&r), [(5, 4), (10, 2)]);
    let attempt = Cause::Attempt { actor: 10, tick: 8 };
    let proof = explain(&r, attempt).unwrap();
    assert_eq!(proof.steps[&attempt].parents, [Cause::Observation(101)]);
    assert!(!proof.steps.contains_key(&result(8)));
    d.cast.reverse();
    for member in &mut d.cast {
        member.goals.reverse();
        member.outcome_memories.reverse();
    }
    assert_eq!(first_difference(r.commits(), finish(&d).commits()), None);
}

#[test]
fn a_missed_deadline_in_transit_is_remembered_once_and_contact_waits_for_arrival() {
    let mut d = report(7);
    d.cast[0].offer = None;
    d.agreements.clear();
    for arrival in 8..=11 {
        d.space.links[2].ticks = arrival - 3;
        let r = finish(&d);
        assert_eq!(r.state().goal_outcome(10, 2), Some(Missed));
        let feedback: Vec<_> = r.commits().flat_map(|c| &c.receipt.feedback).collect();
        assert_eq!(feedback.len(), 1);
        assert_eq!((feedback[0].observation.observed, feedback[0].observation.value), (7, 72));
        for t in 8..arrival {
            assert_eq!(r.commits().nth(t as usize).unwrap().receipt.dispatches, [Dispatch::NoContact(102)]);
        }
        let dispatch = &r.commits().nth(arrival as usize).unwrap().receipt.dispatches;
        if arrival == 11 {
            assert!(dispatch.is_empty());
            assert_eq!(reader(&r), None);
            continue;
        }
        // The accepted route supplies the destination on the arrival tick.
        assert_eq!(dispatch, &[Dispatch::Sent(102)]);
        assert_eq!(reader(&r), Some((arrival + 4, 3)));
        let proof = explain(&r, Cause::Observation(102)).unwrap();
        let departure = Cause::Attempt { actor: 10, tick: 3 };
        assert_eq!(proof.positions[&Cause::Dispatch(102)][0].support, Some(departure));
        assert_eq!(proof.steps[&result(2)].parents, [departure]);
    }
}

#[test]
fn a_missing_instruction_changes_a_personal_result_then_the_other_roles_report() {
    let mut d = report(7);
    let direction = &mut d.memories[2].observation;
    direction.source = 30;
    direction.recipient = 30;
    d.signals[0].dispatch = 8;
    d.signals[0].before = None;
    d.signals[0].medium = Medium::Radius { cm: 300 };
    d.signals.push(Signal {
        id: 5,
        source: 30,
        recipient: 10,
        topic: 51,
        dispatch: 1,
        delay: 1,
        medium: Medium::Together,
        ..d.signals[0].clone()
    });
    let r = finish(&d);
    let edit = Frame { changes: vec![Change { signal: 5, adjustment: Adjustment::Miss }], ..Frame::default() };
    let other = branch_at(&r, 1, 2, "instruction lost", edit, Continuation::Autonomous).unwrap();
    let delta = compare(&r, &other).unwrap();
    assert_eq!(delta.shared_commits, 1);
    assert_eq!(delta.first_perceptions[&10].tick, 2);
    assert_eq!(delta.first_perceptions[&20].tick, 10);
    let personal = delta.first_feedback.unwrap();
    for (record, expected) in [(personal.left, 71), (personal.right, 72)] {
        let o = record.unwrap().observation;
        assert_eq!((o.delivered, o.value), (7, expected));
    }
    assert_eq!(reader(&r), Some((12, 2)));
    assert_eq!(reader(&other), Some((12, 3)));
    let proof = explain(&r, Cause::Attempt { actor: 20, tick: 10 }).unwrap();
    assert!(proof.steps.contains_key(&Cause::Observation(5)));
    let changed = explain(&other, Cause::Attempt { actor: 20, tick: 10 }).unwrap();
    assert!(!changed.steps.contains_key(&Cause::Observation(5)));
    assert!(changed.steps[&result(2)].parents.is_empty());
}
