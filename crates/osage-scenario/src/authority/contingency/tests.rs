// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

use super::*;
use minds::{
    Contingency, Goal,
    GoalOutcome::{Met, Missed},
    Target,
};

// Half arrive on the final eligible tick, half at the cut-off itself.
// Every person can still reach their second destination.
fn opening(actor: u64, together: bool) -> u64 {
    if together { 52 } else { (actor - 1) % 96 }
}

fn crowd(together: bool) -> Package {
    compile(&population(together)).unwrap()
}

fn population(together: bool) -> Draft {
    let mut d = Draft::from_json(include_str!("../../../tests/data/verse.json")).unwrap();
    let (body, listener, claim) = (d.space.people[0].clone(), d.cast[0].clone(), d.memories[2].clone());
    d.duration = 128;
    d.space.people.clear();
    d.cast.clear();
    d.memories.clear();
    d.objects.clear();
    d.agreements.clear();
    d.signals.clear();
    for link in &mut d.space.links {
        link.closes = d.duration;
    }
    for to in [2, 3] {
        d.space.links.push(spatial::Link { id: 4 + to, from: 4, to, ..d.space.links[0].clone() });
    }
    for actor in 1..=512 {
        let start = opening(actor, together);
        d.space.people.push(spatial::Person { id: actor, leaves: d.duration, ..body.clone() });
        let mut role = listener.clone();
        role.offer = None;
        role.policy.actor = actor;
        role.policy.trusted = vec![actor];
        let first =
            Goal { id: 1, opens: start, before: start + 2 + actor % 2, estimated_ticks: 1, ..role.goals[1].clone() };
        let next = |id| Goal {
            id,
            opens: 0,
            before: d.duration,
            targets: vec![Target { value: 4, target: id }],
            ..first.clone()
        };
        role.goals = vec![next(3), next(2), first];
        role.contingencies = vec![
            Contingency { after: 1, goal: 2, when: Met, evidence: vec![10] },
            Contingency { after: 1, goal: 3, when: Missed, evidence: vec![10] },
        ];
        d.cast.push(role);
        let observation = Observation { id: actor, recipient: actor, source: actor, ..claim.observation.clone() };
        d.memories.push(Memory { observation, evidence: vec![10] });
    }
    d
}

struct Window {
    actor: u64,
    goal: u64,
    opens: u64,
    before: u64,
    duration: u64,
}

// Independent scan of each authored window. Populate just the two
// current buckets consumed by the ordinary authority transaction.
fn windows(p: &Package) -> Vec<Window> {
    let mut all = vec![];
    for (&actor, role) in &p.cast {
        for g in &role.goals {
            all.push(Window { actor, goal: g.id, opens: g.opens, before: g.before, duration: g.estimated_ticks });
        }
    }
    all.sort_unstable_by_key(|w| (w.actor, w.goal));
    all
}

fn scan(p: &mut Package, all: &[Window], now: u64) {
    p.goal_reviews.clear();
    p.goal_deadlines.clear();
    for w in all {
        if now == w.opens || (now > w.opens && now + w.duration == w.before) {
            p.goal_reviews.entry(now).or_default().push((w.actor, w.goal));
        }
        if now + 1 == w.before {
            p.goal_deadlines.entry(now).or_default().push((w.actor, w.goal));
        }
    }
}

#[test]
fn the_two_clocks_match_a_full_scan_and_the_analytical_history_for_every_person() {
    for together in [false, true] {
        let p = crowd(together);
        let mut other = p.clone();
        let all = windows(&p);
        let (mut indexed, mut reference) = (p.start(), other.start());
        let mut results = 0;
        let mut visits = 0;
        for t in 0..p.duration() {
            scan(&mut other, &all, t);
            let (_, a) = p.apply(&mut indexed, &Frame::default()).unwrap();
            let (_, b) = other.apply(&mut reference, &Frame::default()).unwrap();
            assert_eq!(a, b, "receipt at {t}");
            assert_eq!(indexed, reference, "state at {t}");
            for (id, r) in &a.resolutions {
                let start = opening(*id, together);
                let timely = id % 2 == 1;
                let dest = if timely { 2 } else { 3 };
                if r.goal == 1 {
                    assert_eq!(r.outcome, if timely { Met } else { Missed });
                    assert_eq!(t, start + if timely { 2 } else { 1 });
                    assert_eq!(r.activated, [dest]);
                } else {
                    assert_eq!((r.goal, r.outcome, t), (dest, Met, start + 5));
                }
                results += 1;
            }
            for event in a.events {
                let start = opening(event.actor, together);
                let dest = if event.actor % 2 == 1 { 2 } else { 3 };
                assert_eq!((t, event.place), if event.place == 4 { (start + 2, 4) } else { (start + 5, dest) });
                visits += 1;
            }
        }
        assert_eq!((visits, results), (1024, 1024));
        for actor in 1..=512 {
            let dest = if actor % 2 == 1 { 2 } else { 3 };
            assert_eq!(indexed.goal_outcome(actor, dest), Some(Met));
            assert_eq!(indexed.goal_outcome(actor, 5 - dest), None);
        }
        let count = p.goal_reviews.values().chain(p.goal_deadlines.values()).map(Vec::len).sum::<usize>();
        eprintln!("together {together} · {count} calendar entries · {} window checks", all.len() * 128);
        assert!(count * 32 < all.len() * 128);
    }
}

#[test]
#[ignore = "release measurement of complete authority transitions over 128 ticks"]
fn measure_personal_windows() {
    use std::{hint::black_box, time::Instant};
    for together in [false, true] {
        let p = crowd(together);
        let all = windows(&p);
        let mut samples = [vec![], vec![]];
        for round in 0..21 {
            for offset in 0..2 {
                let i = (round + offset) % 2;
                let mut model = p.clone();
                let mut state = model.start();
                if i == 0 {
                    model.goal_reviews.clear();
                    model.goal_deadlines.clear();
                }
                let start = Instant::now();
                for t in 0..model.duration() {
                    if i == 0 {
                        scan(&mut model, &all, t);
                    }
                    black_box(model.apply(&mut state, &Frame::default()).unwrap());
                }
                samples[i].push(start.elapsed().as_nanos());
                assert_eq!(state.goal_outcome(512, 3), Some(Met));
            }
        }
        for (i, times) in samples.iter_mut().enumerate() {
            times.sort_unstable();
            eprintln!(
                "together {together} scan {} median {} p95 {} max {} ns",
                i == 0,
                times[10],
                times[19],
                times[20]
            );
        }
    }
}

#[path = "tests/feedback.rs"]
mod feedback;
