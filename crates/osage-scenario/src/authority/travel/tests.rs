// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

use super::*;

fn procession(count: u64, capacity: u32) -> (Package, Frame) {
    let mut d = Draft::from_json(include_str!("../../../tests/data/score.json")).unwrap();
    let mut frame = Frame::default();
    let (person, member) = (d.space.people[0].clone(), d.cast[0].clone());
    d.cast.clear();
    d.space.people.clear();
    d.space.required.clear();
    d.signals.clear();
    d.objects.clear();
    d.memories.clear();
    d.agreements.clear();
    d.objectives.clear();
    d.duration = 4 * count + 65;
    d.space.links.truncate(1);
    let link = &mut d.space.links[0];
    link.ticks = 4;
    link.closes = d.duration;
    link.passage = Some(spatial::PassageLimit { id: 7, capacity: capacity.try_into().unwrap() });
    d.space.links.push(spatial::Link { id: 6, from: 3, to: 1, ..d.space.links[0].clone() });
    for actor in 1..=count {
        d.space.people.push(spatial::Person { id: actor, leaves: d.duration, ..person.clone() });
        let mut m = member.clone();
        m.policy.actor = actor;
        m.policy.trusted = vec![actor];
        m.offer = None;
        d.cast.push(m);
        frame.control.push(Control { actor, manual: true });
        frame.orders.push(Order::travel(actor, 3));
    }
    (compile(&d).unwrap(), frame)
}

// Independent eager removal as in D-994. Never consult a retired
// entry to find out who is due. Derive it from each current journey.
fn retire_eager(state: &mut State, count: u64, tick: u64) {
    let mut active = BTreeMap::<u64, Vec<u64>>::new();
    for actor in 1..=count {
        if let Some(j) = &state.people[&actor].journey {
            active.entry(j.route.arrival).or_default().push(actor);
        }
    }
    if let Some(due) = state.arrivals.get(&tick) {
        let calendar = Arc::make_mut(state.traffic.as_mut().unwrap());
        for actor in due {
            assert!(calendar.finish(*actor, tick));
        }
    }
    for ids in active.values_mut() {
        ids.sort_unstable();
    }
    state.arrivals = Arc::new(active);
}

#[test]
fn delayed_retirement_matches_the_live_journeys_after_each_change() {
    for cap in [1, 2, 4, 8] {
        let (p, first) = procession(32, cap);
        let mut scheduled = p.start();
        let mut eager = p.start();
        for t in 0..p.duration() {
            let frame = match t {
                0 => first.clone(),
                1 => Frame {
                    orders: vec![Order::travel(29, 1).instead_of_wait(0), Order::travel(30, 99).instead_of_wait(0)],
                    ..Default::default()
                },
                5 | 9 | 50 | 110 => {
                    Frame { orders: vec![Order::travel(1, 1), Order::travel(2, 1)], ..Default::default() }
                }
                12 | 27 | 76 => Frame {
                    orders: vec![Order::travel(29, 3), Order::travel(31, 1).instead_of_wait(0)],
                    ..Default::default()
                },
                _ => Frame::default(),
            };
            let a = p.apply(&mut scheduled, &frame).unwrap();
            let b = p.apply(&mut eager, &frame).unwrap();
            assert_eq!(a, b, "capacity {cap} tick {t}");
            retire_eager(&mut eager, 32, t);
            let mut active = scheduled.clone();
            active.retire_completed().unwrap();
            for ids in Arc::make_mut(&mut active.arrivals).values_mut() {
                ids.sort_unstable();
            }
            assert_eq!(active, eager, "capacity {cap} tick {t}");
        }
        assert!(scheduled.arrivals.is_empty());
        assert_eq!(scheduled.traffic, p.start().traffic);
    }
}

#[test]
#[ignore = "cost of requesting another crossing after staggered arrivals"]
fn late_request_cost() {
    use std::time::Instant;
    let (p, first) = procession(512, 1);
    let mut state = p.start();
    p.apply(&mut state, &first).unwrap();
    let again = Frame { orders: vec![Order::travel(1, 1)], ..Default::default() };
    for tick in 1..=2044 {
        p.apply(&mut state, &Frame::default()).unwrap();
        if !matches!(tick, 4 | 1024 | 1536 | 2044) {
            continue;
        }
        let mut clean = state.clone();
        clean.retire_completed().unwrap();
        let mut times = [Vec::new(), Vec::new()];
        for i in 0..64 {
            for j in [i % 2, 1 - i % 2] {
                let mut copy = if j == 0 { clean.clone() } else { state.clone() };
                let start = Instant::now();
                let (_, r) = p.apply(&mut copy, &again).unwrap();
                times[j].push(start.elapsed().as_nanos());
                assert_eq!(r.attempts[0].result.as_ref().unwrap().arrival, 2052);
            }
        }
        let stats = times.map(|mut v| {
            v.sort_unstable();
            [v[32], v[60], v[63]]
        });
        eprintln!("after {} arrivals, precleaned/batched ns median/p95/max {stats:?}", tick / 4);
    }
}
