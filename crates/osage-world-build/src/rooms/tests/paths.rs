// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

use super::*;

mod concurrent;
mod fitted;
mod reserved;

fn plan(axis: usize, a: [i64; 2], b: [i64; 2], lo: i64, ticks: u64) -> Layout {
    let mut plan = pair();
    plan.ceiling_cm = 300;
    for (i, room) in plan.rooms.iter_mut().enumerate() {
        let start = if i == 0 { -1000 } else { 0 };
        room.min_cm = [start, -500];
        room.max_cm = [start + 1000, 500];
        let [x, y] = if i == 0 { a } else { b };
        room.position_cm = [x, y, 160];
        if axis == 1 {
            room.min_cm.swap(0, 1);
            room.max_cm.swap(0, 1);
            room.position_cm.swap(0, 1);
            room.walls.rotate_left(2);
        }
    }
    let door = &mut plan.doors[0];
    door.span_cm = [lo, lo + 80];
    door.top_cm = 210;
    door.ticks = ticks;
    door.opens = 0;
    door.closes = ticks;
    plan
}

#[derive(Default)]
struct Counts {
    paths: usize,
    withheld: usize,
    hits: usize,
    segments: usize,
    bent: usize,
    excess: f64,
    worst: f64,
    even: f64,
    split: f64,
}

impl Counts {
    fn check(&mut self, plan: &Layout, axis: usize) {
        let c = plan.construct(&[1, 2, 3].into()).unwrap();
        let walls = SightLines::new(&c.barriers).unwrap();
        let door = &plan.doors[0];
        let n = door.ticks;
        let endpoints = [plan.rooms[0].position_cm, plan.rooms[1].position_cm];
        for i in 0..2 {
            self.paths += 1;
            let (a, b) = (endpoints[i], endpoints[1 - i]);
            let path = c.door_paths[&door.links[i]];
            assert_eq!(path.wall(), 2);
            let blocked = walls.occlusion(a, b, 0) != Visibility::Clear;
            self.hits += usize::from(blocked);
            if let DoorCourse::Withheld(reason) = path.course() {
                assert_eq!(reason, DoorLimit::NoInteriorTick);
                self.withheld += 1;
                assert!(blocked && n == 1);
                assert!(path.position_cm(0).is_none());
                continue;
            }
            assert_eq!(path.position_cm(0), Some(a));
            assert_eq!(path.position_cm(n), Some(b));
            assert_eq!(path.position_cm(n + 1), None);
            let mut last = a;
            for step in 1..=n {
                let p = path.position_cm(step).unwrap();
                assert_eq!(walls.occlusion(last, p, 0), Visibility::Clear, "{path:?} {last:?} to {p:?}");
                last = p;
                self.segments += 1;
            }
            let DoorCourse::Bend { tick, position_cm: point } = path.course() else {
                assert!(!blocked);
                continue;
            };
            assert_eq!(point[axis], 0);
            assert_eq!(point[2], 160);
            assert_eq!(path.position_cm(tick), Some(point));
            let other = c.door_paths[&door.links[1 - i]];
            assert_eq!(other.position_cm(n - tick), Some(point));
            // Independent planar shortest path through the opening inset
            // by one cm. Clamp its straight intersection to that interval.
            let (ax, bx) = (a[axis].abs() as f64, b[axis].abs() as f64);
            let (ay, by) = (a[1 - axis] as f64, b[1 - axis] as f64);
            let [lo, hi] = door.span_cm.map(|v| v as f64);
            let nearest = ((ay * bx + by * ax) / (ax + bx)).clamp(lo + 1., hi - 1.);
            let best = ax.hypot(nearest - ay) + bx.hypot(nearest - by);
            let y = point[1 - axis] as f64;
            let (first, last) = (ax.hypot(y - ay), bx.hypot(y - by));
            let excess = (first + last) - best;
            assert!((-1e-10..=78. + 1e-10).contains(&excess));
            self.bent += 1;
            self.excess += excess;
            self.worst = self.worst.max(excess);
            // Peak leg speed in cm/tick on the same centre path.
            let peak = |t| (first / t as f64).max(last / (n - t) as f64);
            self.even += peak(n / 2);
            self.split += peak(tick);
        }
    }
}

#[test]
fn neither_direction_intersects_a_closed_panel() {
    let mut count = Counts::default();
    for axis in 0..2 {
        for a in [1, 53, 400, 910] {
            for b in [1, 53, 400, 910] {
                for y in [-400, -75, 0, 75, 400] {
                    for z in [-400, -75, 0, 75, 400] {
                        for lo in [-460, -40, 80, 380] {
                            for n in [1, 2, 3, 7, 30] {
                                count.check(&plan(axis, [-a, y], [b, z], lo, n), axis);
                            }
                        }
                    }
                }
            }
        }
    }
    let bends = count.bent as f64;
    eprintln!(
        "{} paths, {} chord hits, {} withheld, {} clear segments, {} bends, excess mean {:.3} max {:.3} cm, mean peak equal {:.3} split {:.3} cm/tick",
        count.paths,
        count.hits,
        count.withheld,
        count.segments,
        count.bent,
        count.excess / bends,
        count.worst,
        count.even / bends,
        count.split / bends
    );
    assert_eq!(count.paths, 32_000);
    assert!(count.bent > 0 && count.hits > count.withheld && count.split < count.even);
}

#[test]
fn narrow_gaps_and_lintels_never_fall_back_to_the_chord() {
    for (width, height) in [(1, 200), (2, 160), (80, 100)] {
        let mut p = plan(0, [-200, 0], [200, 0], 300, 10);
        p.doors[0].span_cm = [300, 300 + width];
        p.doors[0].top_cm = height;
        let c = p.construct(&[1, 2, 3].into()).unwrap();
        assert_eq!(c.links.len(), 2);
        for path in c.door_paths.values() {
            let reason = if width == 1 { DoorLimit::NoInteriorCentimetre } else { DoorLimit::Lintel };
            assert_eq!(path.course(), DoorCourse::Withheld(reason));
            assert!((0..=10).all(|tick| path.position_cm(tick).is_none()));
        }
    }
}

#[test]
fn translation_and_maximum_duration_preserve_the_threshold() {
    let source = plan(1, [-1, -401], [910, 270], 321, 29);
    let at = |p: &Layout| p.construct(&[1, 2, 3].into()).unwrap().door_paths[&12];
    let path = at(&source);
    for origin in [i64::MIN + 1000, i64::MAX - 1000] {
        let mut p = source.clone();
        for r in &mut p.rooms {
            r.min_cm = r.min_cm.map(|x| x + origin);
            r.max_cm = r.max_cm.map(|x| x + origin);
            r.position_cm = r.position_cm.map(|x| x + origin);
        }
        p.floor_cm += origin;
        p.ceiling_cm += origin;
        p.doors[0].span_cm = p.doors[0].span_cm.map(|x| x + origin);
        p.doors[0].top_cm += origin;
        let shifted = at(&p);
        for t in 0..=29 {
            assert_eq!(shifted.position_cm(t).unwrap().map(|x| x - origin), path.position_cm(t).unwrap());
        }
    }

    let mut huge = plan(0, [-1, -400], [1, -400], 320, u64::MAX);
    for room in &mut huge.rooms {
        room.min_cm[1] = i64::MIN;
        room.max_cm[1] = i64::MAX;
        room.position_cm[1] = i64::MIN + 1;
    }
    huge.doors[0].span_cm = [i64::MAX - 4, i64::MAX - 1];
    let trace = at(&huge);
    let half = u64::MAX / 2 + 1;
    assert_eq!(trace.position_cm(half), Some([0, i64::MAX - 3, 160]));
    assert_eq!(trace.position_cm(half - 1).unwrap()[0], -1);
    assert_eq!(trace.position_cm(half + 1).unwrap()[0], 1);
    assert_eq!(trace.position_cm(u64::MAX), Some([1, i64::MIN + 1, 160]));
}
