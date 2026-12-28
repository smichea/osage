// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

mod paced;

use super::*;
use crate::{Opening, PassageLimit, rooms::standing::Standing, traffic::Traffic};
use std::sync::Arc;

fn floor(l: &Layout, count: u64, hours: Option<Vec<Opening>>, width: impl Fn(u64) -> u64) -> (Arc<Space>, Standing) {
    let ids = BTreeSet::from([1, 2, 3]);
    let duration = l.doors[0].closes.saturating_add(1);
    let bp = blueprint(l, count, hours, width);
    let space = build(&bp, duration, &ids, &ids).unwrap();
    let plan = l.standing(&ids, &space).unwrap();
    (Arc::new(space), plan)
}

fn blueprint(l: &Layout, count: u64, hours: Option<Vec<Opening>>, width: impl Fn(u64) -> u64) -> Blueprint {
    let ids = BTreeSet::from([1, 2, 3]);
    let c = l.construct(&ids).unwrap();
    let duration = l.doors[0].closes.saturating_add(1);
    let mut links = c.links;
    for link in &mut links {
        link.openings = hours.clone();
    }
    let people = (100..100 + count)
        .map(|id| Person {
            door_speed_cm_s: None,
            id,
            at: if id % 2 == 0 { 8 } else { 4 },
            enters: 0,
            leaves: duration,
            passes: vec![7],
            evidence: vec![1],
            size: Size::new(width(id), 185),
        })
        .collect();
    Blueprint {
        frame: "test/1".into(),
        anchors: c.anchors,
        links,
        people,
        placement: Default::default(),
        required: vec![],
    }
}

type Point = [i64; 3];

// An independent separating-axis check on relative motion.
fn clear(a: Point, b: Point, c: Point, d: Point, widths: i64) -> bool {
    let [x, y] = [0, 1].map(|i| a[i] - c[i]);
    let [u, v] = [0, 1].map(|i| b[i] - d[i]);
    let (dx, dy) = (u - x, v - y);
    2 * x.min(u) > widths
        || 2 * x.max(u) < -widths
        || 2 * y.min(v) > widths
        || 2 * y.max(v) < -widths
        || 2 * (x * dy - y * dx).abs() > widths * (dx.abs() + dy.abs())
}

#[test]
fn earliest_starts_match_independent_expansion_across_closed_hours_and_capacity() {
    let (mut delayed, mut refused, mut count) = (0, 0, 0);
    for axis in 0..2 {
        for lo in [-490, 10, 394] {
            for ticks in [9, 14, 32, 33, 60] {
                for cap in [1, 2, 5, 50] {
                    let mut l = plan(axis, [-500, 0], [500, 0], lo, ticks);
                    l.separate_travellers = true;
                    l.standing_gap_cm = 6.try_into().ok();
                    let end = 7 * ticks;
                    let door = &mut l.doors[0];
                    door.closes = end;
                    door.passage = Some(PassageLimit { id: 1, capacity: cap.try_into().unwrap() });
                    let hours =
                        vec![Opening { opens: 0, closes: 2 * ticks }, Opening { opens: 3 * ticks + 1, closes: end }];
                    let w = |id| 49 + id % 9;
                    let (space, s) = floor(&l, 12, Some(hours.clone()), w);
                    let mut live = Traffic::with_standing(space.clone(), &s);
                    let mut plain = s.clone();
                    Arc::make_mut(plain.motion.as_mut().unwrap()).direct();
                    let mut direct = Traffic::with_standing(space.clone(), &plain);
                    let mut used = vec![vec![]; end as usize];
                    for (&actor, person) in space.people() {
                        let from = person.at;
                        let link = if from == 8 { 12 } else { 13 };
                        let course = &s.courses()[&(actor, link)];
                        let path: Vec<_> = (0..=ticks).map(|t| course.sample(t).unwrap().0).collect();
                        let fits = |start: u64| {
                            hours.iter().any(|h| h.opens <= start && start + ticks <= h.closes)
                                && (0..ticks as usize).all(|k| {
                                    let old = &used[start as usize + k];
                                    old.len() < cap as usize
                                        && old.iter().all(|&(other, p, q)| {
                                            clear(path[k], path[k + 1], p, q, (w(actor) + w(other)) as i64)
                                        })
                                })
                        };
                        let first = (0..=end - ticks).find(|&t| fits(t));
                        let a = live.request(actor, from, 12 - from, 0, None);
                        assert_eq!(a, direct.request(actor, from, 12 - from, 0, None));
                        assert_eq!(a.route.as_ref().map(|r| r.crossings[0].depart), first);
                        count += 1;
                        delayed += usize::from(!a.encounters.is_empty());
                        let Some(t) = first else {
                            refused += 1;
                            continue;
                        };
                        for k in 0..ticks as usize {
                            used[t as usize + k].push((actor, path[k], path[k + 1]));
                        }
                    }
                }
            }
        }
    }
    assert!(delayed > 0 && refused > 0);
    eprintln!("{count} admissions, {delayed} with geometric exclusions, {refused} refusals");
}

#[test]
fn a_long_slow_crossing_skips_a_blocked_interval_near_the_clock_limit() {
    let ticks = u64::MAX / 3;
    let mut l = plan(0, [-500, 0], [500, 0], -40, ticks);
    l.standing_gap_cm = 6.try_into().ok();
    l.separate_travellers = true;
    l.doors[0].closes = u64::MAX;
    let (space, s) = floor(&l, 2, None, |_| 54);
    let mut traffic = Traffic::with_standing(space, &s);
    let t = ticks;
    let one = traffic.request(100, 8, 4, t, None);
    assert_eq!(one.route.unwrap().arrival, t + ticks);
    let two = traffic.request(101, 4, 8, t, None);
    let witness = &two.encounters[0];
    assert!(witness.conservative && witness.probes < 100000);
    assert!(witness.until - witness.depart > 1);
    assert!(two.route.unwrap().arrival <= t + 2 * ticks);
}

#[test]
#[ignore = "compare identical direct and precomputed 512-person admissions"]
fn compare_departure_index() {
    use std::time::Instant;
    let mut l = plan(0, [-500, 0], [500, 0], 150, 10);
    for (i, r) in l.rooms.iter_mut().enumerate() {
        let x = 3000 * i as i64;
        r.min_cm = [x, 0];
        r.max_cm = [x + 3000, 3000];
        r.position_cm = [x + 1500, 1500, 160];
    }
    l.standing_gap_cm = 6.try_into().ok();
    l.separate_travellers = true;
    l.doors[0].closes = 5121;
    l.doors[0].span_cm = [150, 250];
    let (space, mut direct) = floor(&l, 512, None, |_| 54);
    Arc::make_mut(direct.motion.as_mut().unwrap()).direct();
    for round in 0..6 {
        let mut indexed = direct.clone();
        let (bytes, build) = Arc::make_mut(indexed.motion.as_mut().unwrap()).measure_index();
        let mut results = [Vec::new(), Vec::new()];
        let mut timing = [0; 2];
        for i in [round % 2, 1 - round % 2] {
            let mut traffic = Traffic::with_standing(space.clone(), [&direct, &indexed][i]);
            let begin = Instant::now();
            for (&actor, p) in space.people() {
                results[i].push(traffic.request(actor, p.at, 12 - p.at, 0, None));
            }
            timing[i] = begin.elapsed().as_nanos();
        }
        assert_eq!(results[0], results[1]);
        assert_eq!(results[1].iter().map(|a| a.route.as_ref().unwrap().arrival).max(), Some(1102));
        eprintln!("index {round} {bytes} {build} {} {}", timing[0], timing[1]);
    }
}

#[test]
#[ignore = "release comparison of mixed door timings with a complete direct sweep"]
fn compare_long_departure_windows() {
    use std::time::Instant;
    let mut l = plan(0, [-500, 0], [500, 0], 150, 10);
    for (i, room) in l.rooms.iter_mut().enumerate() {
        let x = 3000 * i as i64;
        room.min_cm = [x, 0];
        room.max_cm = [x + 3000, 3000];
        room.position_cm = [x + 1500, 1500, 160];
    }
    l.standing_gap_cm = 6.try_into().ok();
    l.separate_travellers = true;
    l.doors[0].closes = 512 * 1024;
    l.doors[0].span_cm = [150, 250];
    let mut bp = blueprint(&l, 512, None, |_| 54);
    for p in &mut bp.people {
        p.door_speed_cm_s = [90u32, 120, 150, 180][(p.id / 2 % 4) as usize].try_into().ok();
    }
    let ids = BTreeSet::from([1, 2, 3]);
    let start = Instant::now();
    let (space, indexed) =
        crate::prepare(&bp, l.doors[0].closes + 1, &ids, &ids).unwrap().populate_rooms(&l, 7).unwrap();
    indexed.prepare_traffic();
    let bytes = indexed.motion.as_ref().unwrap().index_bytes().unwrap();
    eprintln!("long plan {:?} index {bytes} bytes", start.elapsed());
    assert!((1..=64 << 20).contains(&bytes));
    let space = Arc::new(space);
    let mut direct = indexed.clone();
    Arc::make_mut(direct.motion.as_mut().unwrap()).direct();
    let run = |plan: &Standing| {
        let mut traffic = Traffic::with_standing(space.clone(), plan);
        let start = Instant::now();
        let admissions: Vec<_> =
            space.people().iter().map(|(&id, p)| traffic.request(id, p.at, 12 - p.at, 0, None)).collect();
        eprintln!("long admissions {:?}", start.elapsed());
        admissions
    };
    assert_eq!(direct.motion, indexed.motion);
    assert_eq!(direct.motion.as_ref().unwrap().index_bytes(), Some(0));
    let fast = run(&indexed);
    assert_eq!(fast.iter().map(|a| a.route.as_ref().unwrap().arrival).max(), Some(13582));
    assert_eq!(fast, run(&direct));
}

#[test]
fn inspecting_a_plan_skips_pair_work_and_opening_a_calendar_prepares_even_direct_sweeps() {
    for ticks in [10, 64, 513] {
        let mut layout = plan(0, [-500, 0], [500, 0], -40, ticks);
        layout.standing_gap_cm = 6.try_into().ok();
        layout.separate_travellers = true;
        layout.doors[0].closes = 4 * ticks;
        let (space, standing) = floor(&layout, 6, None, |_| 54);
        let (_, other) = floor(&layout, 6, None, |_| 54);
        let plan = standing.motion.as_ref().unwrap();
        let reports = standing.reports();
        assert_eq!(standing, other);
        assert_eq!(plan.index_bytes(), None);
        let mut traffic = Traffic::with_standing(space.clone(), &standing);
        let bytes = plan.index_bytes().unwrap();
        assert_eq!(bytes > 0, ticks <= 512);
        assert_eq!(standing, other);
        assert_eq!(reports, standing.reports());
        assert_eq!(other.motion.as_ref().unwrap().index_bytes(), None);

        let copy = standing.clone();
        copy.prepare_traffic();
        assert!(Arc::ptr_eq(plan, copy.motion.as_ref().unwrap()));
        assert_eq!(plan.index_bytes(), Some(bytes));
        other.prepare_traffic();
        let mut ready = Traffic::with_standing(space.clone(), &other);
        assert_eq!(traffic, ready);
        for (&actor, p) in space.people() {
            let admit = |t: &mut Traffic| t.request(actor, p.at, 12 - p.at, 0, None);
            assert_eq!(admit(&mut traffic), admit(&mut ready));
        }
    }
}
