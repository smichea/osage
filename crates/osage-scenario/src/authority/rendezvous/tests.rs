// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

use super::*;

// Keep 512 people. Either every carrier waits for the same recipient,
// or there are 256 independent meetings with staggered entry.
fn assembly(shared: bool) -> (Package, State) {
    assemble(shared, false)
}

fn assemble(shared: bool, protect: bool) -> (Package, State) {
    let mut d = Draft::from_json(include_str!("../../../tests/data/verse.json")).unwrap();
    let (person, carrier, recipient) = (d.space.people[0].clone(), d.cast[0].clone(), d.cast[4].clone());
    let (agreement, report) = (d.agreements[0].clone(), d.memories[2].clone());
    d.signals.clear();
    d.cast.clear();
    d.agreements.clear();
    d.space.people.clear();
    d.memories.clear();
    d.objects.clear();
    d.duration = 130;
    let count = if shared { 511 } else { 256 };
    for from in 1..=count {
        let to = if shared { 512 } else { from + 256 };
        let enters = if shared { 120 } else { 1 + (from - 1) % 120 };
        if !shared || from == 1 {
            d.space.people.push(spatial::Person { id: to, at: 4, enters, leaves: d.duration, ..person.clone() });
            let mut receiver = recipient.clone();
            receiver.policy.actor = to;
            receiver.policy.trusted = vec![to];
            d.cast.push(receiver);
        }
        let mut role = carrier.clone();
        role.policy.actor = from;
        role.policy.trusted = vec![from];
        let mut alternative = role.goals.remove(0);
        role.goals[0].opens = 0;
        role.goals[0].before = d.duration;
        role.goals[0].estimated_ticks = 0;
        let offer = role.offer.as_mut().unwrap();
        offer.recipient = to;
        offer.object = from;
        offer.wait_for_recipient = Some(WaitForRecipient { protect_higher_priority: protect, evidence: vec![10] });
        if protect {
            alternative.opens = 1;
            alternative.before = 15 + from % 113;
            let observation = Observation {
                id: from + 512,
                source: from,
                recipient: from,
                topic: alternative.topic,
                value: 701,
                ..report.observation.clone()
            };
            d.memories.push(Memory { observation, evidence: vec![10] });
            role.goals.push(alternative);
        }
        d.space.people.push(spatial::Person { id: from, at: 4, leaves: d.duration, ..person.clone() });
        d.cast.push(role);
        d.objects.push(Object { id: from, held_by: from, evidence: vec![10] });
        let observation = Observation { id: from, source: from, recipient: from, ..report.observation.clone() };
        d.memories.push(Memory { observation, evidence: vec![10] });
        d.agreements.push(Agreement {
            from,
            recipient: to,
            object: from,
            start: enters,
            end: d.duration,
            ..agreement.clone()
        });
    }
    if protect {
        d.space.links.push(spatial::Link {
            id: 5,
            from: 4,
            to: 2,
            ticks: 2,
            closes: d.duration,
            ..d.space.links[0].clone()
        });
    }
    let model = compile(&d).unwrap();
    let mut state = model.start();
    let (_, first) = model.apply(&mut state, &Frame::default()).unwrap();
    assert_eq!(first.recipient_waits.len(), count as usize);
    assert!(first.events.is_empty());
    assert_eq!(state.meetings.active.len(), count as usize);
    (model, state)
}

fn candidates(state: &State, scan: bool) -> BTreeSet<u64> {
    if scan { state.meetings.active.keys().copied().collect() } else { state.meetings.due(state.next_tick, &[]) }
}

#[test]
fn the_calendar_matches_polling_and_the_complete_authority_for_512_people() {
    for shared in [true, false] {
        let (p, mut state) = assembly(shared);
        let count = state.meetings.active.len();
        let mut checks = [0; 2];
        for now in 1..=120 {
            let scanned = candidates(&state, true);
            let due = candidates(&state, false);
            checks[0] += scanned.len();
            checks[1] += due.len();
            let mut other = state.clone();
            let mut scan = Receipt::default();
            p.exchange(&mut other, &mut scan, BTreeMap::new(), scanned).unwrap();
            let (_, actual) = p.apply(&mut state, &Frame::default()).unwrap();
            assert_eq!(actual, scan, "shared {shared} at tick {now}");
            assert_eq!(state.meetings, other.meetings);
            assert_eq!(state.custody, other.custody);
            assert_eq!(actual.events.len(), 2 * due.len());
            assert_eq!(state.meetings.active.len(), state.meetings.scheduled.len());
            assert_eq!(state.meetings.active.len(), state.meetings.by_recipient.len());
            let mut sample = actual.events.chunks_exact(due.len().max(1));
            if let Some(offers) = sample.next() {
                let transfers = sample.next().unwrap();
                for group in [offers, transfers] {
                    assert!(group[0].simultaneous_with.is_none());
                    assert!(group[1..].iter().all(|e| e.simultaneous_with == Some(group[0].id)));
                }
            }
        }
        assert_eq!(state.meetings.as_ref(), &Meetings::default());
        assert_eq!(checks[1], count);
        assert!(checks[0] > count * 50);
        eprintln!("shared {shared} polling and scheduled checks {checks:?}");
    }
}

// Measure selection and exchange for the same post-movement snapshot
// series. Charge both the same state clone and checkpoint writes.
#[test]
#[ignore = "release measurement of contact processing for 512 people"]
fn measure_contact_calendar() {
    use std::{hint::black_box, time::Instant};

    for shared in [true, false] {
        let (p, initial) = assembly(shared);
        let mut elapsed = [vec![], vec![]];
        for round in 0..21 {
            for offset in 0..2 {
                let i = (round + offset) % 2;
                let start = Instant::now();
                let mut state = initial.clone();
                for now in 1..=120 {
                    let mut trial = state.clone();
                    trial.next_tick = now;
                    let due = candidates(&trial, i == 0);
                    let mut receipt = Receipt::default();
                    p.exchange(&mut trial, &mut receipt, BTreeMap::new(), due).unwrap();
                    black_box(receipt);
                    state = trial;
                }
                elapsed[i].push(start.elapsed().as_nanos());
                assert!(state.meetings.active.is_empty());
                assert_eq!(state.custody.len(), initial.meetings.active.len());
            }
        }
        for (i, times) in elapsed.iter_mut().enumerate() {
            times.sort_unstable();
            eprintln!("shared {shared} polling {} median {} p95 {} max {} ns", i == 0, times[10], times[19], times[20]);
        }
    }
}

fn step(p: &Package, state: &State, scan: bool) -> (State, Receipt) {
    let mut trial = state.clone();
    if scan {
        // Consent opens at entry, so there is no standing offer in this
        // control. Force every remaining carrier to deliberate every tick.
        assert!(trial.standing.is_empty());
        for &actor in trial.meetings.active.keys() {
            trial.people.get_mut(&actor).unwrap().wake = true;
            trial.ready.push(actor);
        }
    }
    let after = p.transition(trial, &Frame::default()).unwrap();
    (after.state, after.receipt)
}

#[test]
fn the_private_alarm_and_continuous_reconsideration_agree_for_512_people() {
    for shared in [true, false] {
        let (p, mut state) = assemble(shared, true);
        let count = state.meetings.active.len();
        let mut dense = state.clone();
        let mut attempts = 0;
        let mut accepted = 0;
        for now in 1..p.duration() {
            let (after, clock) = step(&p, &state, false);
            let (scan, every) = step(&p, &dense, true);
            assert_eq!(clock, every, "receipt at {now}");
            assert_eq!(after, scan, "state at {now}");
            attempts += clock.interruptions.len();
            accepted += clock.events.iter().filter(|e| e.verb == 3).count();
            state = after;
            dense = scan;
        }
        assert!(state.meetings.active.is_empty());
        assert_eq!(attempts + accepted, count);
        assert!(attempts > 0 && accepted > 0);
        eprintln!("shared {shared} interrupted {attempts}, accepted {accepted}");
    }
}

#[test]
#[ignore = "release measurement of complete meeting decisions for 512 people"]
fn measure_private_review_clock() {
    use std::{hint::black_box, time::Instant};

    for shared in [true, false] {
        let (p, initial) = assemble(shared, true);
        let mut elapsed = [vec![], vec![]];
        for round in 0..21 {
            for offset in 0..2 {
                let i = (round + offset) % 2;
                let start = Instant::now();
                let mut state = initial.clone();
                for _ in 1..p.duration() {
                    let (after, receipt) = step(&p, &state, i == 0);
                    black_box(receipt);
                    state = after;
                }
                elapsed[i].push(start.elapsed().as_nanos());
                assert!(state.meetings.active.is_empty());
            }
        }
        for (i, times) in elapsed.iter_mut().enumerate() {
            times.sort_unstable();
            eprintln!("shared {shared} always {} median {} p95 {} max {} ns", i == 0, times[10], times[19], times[20]);
        }
    }
}
