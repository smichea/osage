// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

use super::*;
use crate::traffic::{Booking, Traffic};
use std::sync::Arc;

fn gate(id: u64, capacity: u32) -> Option<PassageLimit> {
    Some(PassageLimit { id, capacity: capacity.try_into().unwrap() })
}

fn people(map: &mut Blueprint, count: u64) {
    let source = map.people[0].clone();
    map.people = (0..count).map(|id| Person { id, ..source.clone() }).collect();
}

// Independent expansion includes explicit waits, the original (possibly
// unsorted) opening hours and a slot count for every occupied tick.
fn earliest(map: &Blueprint, used: &[u32; 12], start: u64) -> Option<u64> {
    let p = &map.people[0];
    let mut at = [[false; 4]; 12];
    at[start as usize][0] = true;
    for t in start..p.leaves {
        if at[t as usize][3] {
            return Some(t);
        }
        for here in 0..4 {
            if !at[t as usize][here] {
                continue;
            }
            if t + 1 < p.leaves {
                at[t as usize + 1][here] = true;
            }
            for l in &map.links {
                let end = t + l.ticks;
                if here as u64 != l.from
                    || end >= p.leaves
                    || t < l.opens
                    || end > l.closes
                    || l.pass.is_some_and(|pass| !p.passes.contains(&pass))
                    || l.clearance.zip(p.size).is_some_and(|(opening, size)| {
                        size.width_cm >= opening.width_cm || size.height_cm >= opening.height_cm
                    })
                {
                    continue;
                }
                if (t..end).all(|k| {
                    l.passage.is_none_or(|g| used[k as usize] < g.capacity.get())
                        && l.openings
                            .as_ref()
                            .is_none_or(|slots| slots.iter().any(|slot| (slot.opens..slot.closes).contains(&k)))
                }) {
                    at[end as usize][l.to as usize] = true;
                }
            }
        }
    }
    None
}

#[test]
fn shared_capacity_matches_tick_expansion_with_detours_waits_and_permissions() {
    let (mut n, mut slower, mut refused, mut rerouted) = (0, 0, 0, 0);
    for cap in [1, 2, 3] {
        for pass in [false, true] {
            for width in [58, 72] {
                let mut m = plan();
                people(&mut m, 25);
                if pass {
                    m.people[0].passes.push(7);
                }
                m.people[0].size = Size::new(width, 180);
                for l in &mut m.links {
                    if matches!(l.id, 1 | 2 | 3 | 5 | 6) {
                        l.passage = gate(9, cap);
                    }
                    if l.id == 1 {
                        l.clearance = Size::new(72, 200);
                    }
                    if l.id == 3 {
                        l.openings = Some(vec![Opening { opens: 5, closes: 9 }, Opening { opens: 0, closes: 3 }]);
                    }
                }
                // Independent feeder links each require one particular
                // tick on passage 9, with no route to the query graph.
                for i in 4..=12 {
                    m.anchors.push(Anchor { id: i, ..m.anchors[0].clone() });
                    if i > 4 {
                        let t = i - 5;
                        m.links.push(Link {
                            id: 100 + t,
                            from: 4,
                            to: i,
                            opens: t,
                            closes: t + 1,
                            ticks: 1,
                            clearance: None,
                            ..m.links[0].clone()
                        });
                    }
                }
                for p in &mut m.people[1..] {
                    p.at = 4;
                }
                let space = Arc::new(assemble(&m).unwrap());
                for mask in 0..256 {
                    let mut base = Traffic::new(space.clone());
                    let mut actor = 1;
                    let mut used = [0; 12];
                    for (t, slot) in used.iter_mut().enumerate().take(8) {
                        *slot = if mask & (1 << t) != 0 { cap } else { t as u32 % cap };
                        for _ in 0..*slot {
                            let hold = base.request(actor, 4, 5 + t as u64, 0, None);
                            assert_eq!(hold.route.unwrap().arrival, t as u64 + 1);
                            actor += 1;
                        }
                    }
                    for t in 0..12 {
                        let mut trial = base.clone();
                        let result = trial.request(0, 0, 3, t, None);
                        let arrival = result.route.as_ref().map(|r| r.arrival);
                        assert_eq!(arrival, earliest(&m, &used, t), "capacity {cap} mask {mask} t {t}");
                        if let Some(alone) = space.route(0, 0, 3, t) {
                            if let Some(r) = result.route {
                                slower += usize::from(r.arrival > alone.arrival);
                                rerouted += usize::from(
                                    r.crossings.iter().map(|s| s.link).ne(alone.crossings.iter().map(|s| s.link)),
                                );
                                assert!(!trial.finish(0, r.arrival - 1));
                                assert!(trial.finish(0, r.arrival));
                            } else {
                                refused += 1;
                            }
                        }
                        assert_eq!(trial, base);
                        n += 1;
                    }
                }
            }
        }
    }
    eprintln!("{n} traffic queries, {slower} slower, {refused} blocked and {rerouted} rerouted");
    assert_eq!(n, 36_864);
    assert!(slower > 0 && refused > 0 && rerouted > 0);
}

fn corridor(count: u64, capacity: u32, ticks: u64, duration: u64) -> Blueprint {
    let mut m = plan();
    people(&mut m, count);
    for p in &mut m.people {
        p.at = p.id % 2;
        p.leaves = duration;
    }
    m.links.truncate(1);
    m.links[0].passage = gate(7, capacity);
    m.links[0].ticks = ticks;
    m.links[0].closes = duration;
    m.links.push(Link { id: 2, from: 1, to: 0, ..m.links[0].clone() });
    m
}

fn build_hall(m: &Blueprint) -> Arc<Space> {
    Arc::new(build(m, m.people[0].leaves, &[1, 2].into(), &[1].into()).unwrap())
}

#[test]
fn the_active_drawing_requires_consistent_positive_limits() {
    let mut m = corridor(3, 1, 2, 12);
    m.links[1].passage = gate(7, 2);
    assert_eq!(assemble(&m), Err(BuildError::ConflictingCapacity(7)));
    m.links[1].evidence = vec![2];
    let earlier = assemble(&m).unwrap();
    assert_eq!(earlier.passages()[&7].capacity.get(), 1);
    assert_eq!(earlier.links().len(), 1);
}

#[test]
fn withdrawal_splits_a_full_run_without_moving_another_traveller() {
    let m = corridor(8, 2, 4, 24);
    let mut book = Traffic::new(build_hall(&m));
    let crossing = |b: &mut Traffic, id: u64, t: u64, replace| b.request(id, id % 2, 1 - id % 2, t, replace);
    for id in 0..6 {
        let reservation = crossing(&mut book, id, 0, None);
        assert_eq!(reservation.route.unwrap().arrival, (id / 2 + 1) * 4);
        if id >= 2 {
            let conflict = &reservation.conflicts[0];
            assert_eq!(conflict.full_from, 0);
            assert_eq!(conflict.until, id / 2 * 4);
            let first = (id / 2 - 1) * 2;
            assert_eq!(
                conflict.occupants_at_end,
                [Booking { tick: 0, actor: first }, Booking { tick: 0, actor: first + 1 }]
            );
        }
    }
    let previous = book.clone();
    assert!(crossing(&mut book, 2, 1, None).route.is_none());
    assert!(crossing(&mut book, 2, 2, Some(1)).route.is_none());
    assert!(book.request(2, 0, 99, 2, Some(0)).route.is_none());
    assert!(book.request(2, 1, 1, 2, Some(0)).route.is_none());
    assert_eq!(book, previous);
    // Re-booking the same journey must ignore the caller's own hold.
    assert_eq!(crossing(&mut book, 2, 2, Some(0)).route.unwrap().arrival, 8);
    assert_eq!(book.request(2, 0, 0, 3, Some(2)).route.unwrap().arrival, 3);
    assert_eq!(crossing(&mut book, 6, 3, None).route.unwrap().arrival, 8);
    let last = crossing(&mut book, 7, 3, None);
    assert_eq!(last.route.unwrap().arrival, 16);
    assert_eq!(last.conflicts.len(), 1);
    assert_eq!(last.conflicts[0].until, 12);
    assert!(book.request(3, 1, 1, 4, Some(0)).route.is_none());
    assert_eq!(book.request(4, 0, 0, 4, Some(0)).route.unwrap().arrival, 4);
    for (actor, tick) in [(0, 4), (1, 4), (6, 8), (3, 8), (5, 12), (7, 16)] {
        assert!(!book.finish(actor, tick - 1));
        assert!(book.finish(actor, tick));
    }
    assert_eq!(book, Traffic::new(build_hall(&m)));
}

#[test]
fn an_extreme_hold_jumps_past_the_whole_interval_and_rechecks_hours() {
    let top = u64::MAX;
    let mut m = corridor(4, 1, top - 5, top);
    m.links[1].ticks = 2;
    m.links[1].openings = Some(vec![Opening { opens: 0, closes: 8 }, Opening { opens: top - 4, closes: top - 2 }]);
    let mut book = Traffic::new(build_hall(&m));
    assert_eq!(book.request(0, 0, 1, 0, None).route.unwrap().arrival, top - 5);
    let reverse = book.request(1, 1, 0, 0, None);
    assert_eq!(reverse.conflicts.len(), 1);
    assert_eq!(reverse.conflicts[0].until, top - 5);
    assert_eq!(reverse.route.unwrap().arrival, top - 2);
    assert!(book.request(2, 0, 1, 0, None).route.is_none());
    let last = book.request(3, 1, 0, 0, None);
    assert!(last.route.is_none());
    assert_eq!(last.conflicts.len(), 2);
}

#[test]
fn adjacent_legs_use_one_resource_without_self_interference() {
    let mut m = corridor(3, 1, 2, 12);
    m.links[1].to = 2;
    let mut book = Traffic::new(build_hall(&m));
    let original = book.clone();
    let first = book.request(0, 0, 2, 0, None).route.unwrap();
    assert_eq!(first.arrival, 4);
    assert_eq!(first.crossings.len(), 2);
    let next = book.request(1, 1, 2, 1, None);
    assert_eq!(next.conflicts.len(), 1);
    assert_eq!(next.conflicts[0].until, 4);
    assert_eq!(next.route.unwrap().arrival, 6);
    assert!(book.finish(0, 4));
    assert!(book.finish(1, 6));
    assert_eq!(book, original);
}

#[test]
fn every_short_overlap_can_be_removed_or_reconstructed_at_any_boundary() {
    // All intervals within [2,7). Each actor has a distinct destination
    // and exactly one possible crossing, including nonuniform overlaps.
    let intervals: Vec<_> = (2..7).flat_map(|start| (start + 1..=7).map(move |end| (start, end))).collect();
    let mut cases = 0;
    for cap in [1, 2, 3] {
        let mut m = corridor(3, cap, 1, 12);
        for p in &mut m.people {
            p.at = 0;
        }
        m.links = (1..=3).map(|id| Link { id, to: id, ..m.links[0].clone() }).collect();
        for &a in &intervals {
            for &b in &intervals {
                for &c in &intervals {
                    let spans = [a, b, c];
                    for (l, (start, end)) in m.links.iter_mut().zip(spans) {
                        l.opens = start;
                        l.closes = end;
                        l.ticks = end - start;
                    }
                    let mut book = Traffic::new(build_hall(&m));
                    let mut used = [0; 7];
                    let mut kept = Vec::new();
                    for (i, (start, end)) in spans.into_iter().enumerate() {
                        let actor = i as u64;
                        let available = &mut used[start as usize..end as usize];
                        let fits = available.iter().all(|n| *n < cap);
                        let result = book.request(actor, 0, actor + 1, 0, None);
                        assert_eq!(result.route.is_some(), fits);
                        if fits {
                            for n in available {
                                *n += 1;
                            }
                            kept.push((actor, end));
                        }
                    }
                    for &(actor, _) in &kept {
                        let mut copy = book.clone();
                        assert!(copy.request(actor, 0, 0, 1, Some(0)).route.is_some());
                        assert!(copy.request(actor, 0, actor + 1, 1, None).route.is_some());
                    }
                    let mut eager = book.clone();
                    for tick in 2..=7 {
                        assert_eq!(book.pending_from(tick), eager);
                        for &(actor, end) in &kept {
                            if tick == end {
                                assert!(eager.finish(actor, tick));
                            }
                        }
                    }
                    assert_eq!(eager.booked(), 0);
                    cases += 1;
                }
            }
        }
    }
    assert_eq!(cases, 10_125);
}
