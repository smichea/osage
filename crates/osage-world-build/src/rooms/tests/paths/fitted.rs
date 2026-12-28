// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

use super::*;

type P = [f64; 2];

fn dist(a: P, b: P) -> f64 {
    (b[0] - a[0]).hypot(b[1] - a[1])
}

// Intersect the interval covered along the wall normal with the
// segment. At its two extremes check the range swept along the wall.
// With contact allowed, the same test admits a limiting shortest path.
pub(super) fn clear([x, y]: P, [s, t]: P, r: f64, lo: f64, hi: f64, contact: bool) -> bool {
    if x > s {
        return clear([s, t], [x, y], r, lo, hi, contact);
    }
    if x > r || s < -r || (contact && (x >= r || s <= -r)) {
        return true;
    }
    let open =
        |v| if contact { v >= lo + r - 1e-8 && v <= hi - r + 1e-8 } else { v > lo + r + 1e-8 && v < hi - r - 1e-8 };
    if x == s {
        return open(y) && open(t);
    }
    let at = |u: f64| y + (u - x) * (t - y) / (s - x);
    open(at(x.max(-r))) && open(at(s.min(r)))
}

// A shortest continuous path with tangency allowed turns only at a
// reflex vertex. Enumerate zero, one and two such turns independently.
fn shortest(a: P, b: P, r: f64, lo: f64, hi: f64) -> f64 {
    let fits = |p, q| clear(p, q, r, lo, hi, true);
    if fits(a, b) {
        return dist(a, b);
    }
    let mut best = f64::INFINITY;
    for y in [lo + r, hi - r] {
        let p = [-r, y];
        if fits(p, b) {
            best = best.min(dist(a, p) + dist(p, b));
        }
        for z in [lo + r, hi - r] {
            let q = [r, z];
            if fits(a, q) {
                best = best.min(dist(a, q) + dist(q, b));
            }
            best = best.min(dist(a, p) + dist(p, q) + dist(q, b));
        }
    }
    best
}

#[derive(Default)]
struct Trials {
    total: usize,
    old_shown: usize,
    old_hits: usize,
    old_hits_repaired: usize,
    shown: usize,
    turns: [usize; 3],
    omitted: [usize; 3],
    segments: usize,
    excess: f64,
    worst: f64,
    tight_excess: f64,
    extra_max: f64,
    extended: usize,
    removed_corners: usize,
    cuts_tight: usize,
    cuts_aligned: usize,
}

impl Trials {
    fn check(&mut self, axis: usize, layout: &Layout, width: u64) {
        let c = layout.construct(&[1, 2, 3].into()).unwrap();
        let size = Size::new(width, 190).unwrap();
        let d = &layout.doors[0];
        let flat = |p: [i64; 3]| [p[axis] as f64, p[1 - axis] as f64];
        let a = flat(layout.rooms[0].position_cm);
        let b = flat(layout.rooms[1].position_cm);
        let [lo, hi] = d.span_cm.map(|x| x as f64);
        let r = width as f64 / 2.;
        let fits = |p, q| clear(p, q, r, lo, hi, false);
        let optimum = shortest(a, b, r, lo, hi);
        for i in 0..2 {
            self.total += 1;
            let original = c.door_paths[&d.links[i]];
            let mut old_hit = false;
            if original.position_cm(0).is_some() {
                self.old_shown += 1;
                old_hit = (0..d.ticks)
                    .any(|t| !fits(flat(original.position_cm(t).unwrap()), flat(original.position_cm(t + 1).unwrap())));
                self.old_hits += usize::from(old_hit);
            }
            let tight = original.fitted(size, false);
            let p = original.for_size(size);
            assert_eq!(p.position_cm(0), tight.position_cm(0));
            let opposite = c.door_paths[&d.links[1 - i]].for_size(size);
            if let DoorCourse::Withheld(reason) = p.course() {
                assert_eq!(p.course(), opposite.course());
                let index = match reason {
                    DoorLimit::NoInteriorTick => 0,
                    DoorLimit::NoCorridorTick => 1,
                    DoorLimit::NoInteriorCentimetre => 2,
                    _ => panic!("{reason:?}"),
                };
                self.omitted[index] += 1;
                assert!(d.ticks < 3 || hi - lo < 2. * ((r.floor()) + 1.));
                assert!((0..=d.ticks).all(|t| p.position_cm(t).is_none()));
                continue;
            }
            self.old_hits_repaired += usize::from(old_hit);
            self.shown += 1;
            let mut last = flat(p.position_cm(0).unwrap());
            assert_eq!(last, [a, b][i]);
            let mut length = 0.;
            let mut turns = 0;
            let mut tight_length = 0.;
            let changed = p.course() != tight.course();
            self.extended += usize::from(changed);
            let cuts = |path: DoorPath, t| {
                !fits(flat(path.position_cm(t - 1).unwrap()), flat(path.position_cm(t + 1).unwrap()))
            };
            for t in 1..=d.ticks {
                let prev = flat(tight.position_cm(t - 1).unwrap());
                let next = flat(tight.position_cm(t).unwrap());
                assert!(fits(prev, next));
                tight_length += dist(prev, next);
                if tight.is_turn(t) {
                    self.removed_corners += 1;
                    self.cuts_tight += usize::from(cuts(tight, t));
                }
                let v = p.position_cm(t).unwrap();
                let q = flat(v);
                assert!(q[0].abs() + r < 1000. && q[1].abs() + r < 500.);
                assert!(fits(last, q), "{width} cm {p:?} at {t} from {last:?} to {q:?}");
                if p.is_turn(t) {
                    let hit = cuts(p, t);
                    assert!(!changed || !hit, "{p:?} at {t}");
                    self.cuts_aligned += usize::from(hit);
                    assert!(opposite.is_turn(d.ticks - t));
                    assert_eq!(opposite.position_cm(d.ticks - t), Some(v));
                    turns += 1;
                }
                length += dist(last, q);
                last = q;
                self.segments += 1;
            }
            assert_eq!(last, [b, a][i]);
            self.turns[turns] += 1;
            assert!(length + 1e-7 >= optimum);
            self.tight_excess += tight_length - optimum;
            self.extra_max = self.extra_max.max(length - tight_length);
            self.excess += length - optimum;
            self.worst = self.worst.max(length - optimum);
        }
    }
}

#[test]
fn the_swept_load_clears_the_jambs_between_committed_positions() {
    let mut t = Trials::default();
    for axis in 0..2 {
        for x in [41, 193, 750] {
            for y in [-400, -75, 0, 85, 400] {
                for z in [-400, -85, 0, 75, 400] {
                    for low in [-455, -40, 95, 374] {
                        for ticks in [1, 2, 3, 4, 7, 30] {
                            let l = plan(axis, [-x, y], [300, z], low, ticks);
                            for width in [1, 40, 59, 78, 79] {
                                t.check(axis, &l, width);
                            }
                        }
                    }
                }
            }
        }
    }
    eprintln!(
        "{} paths, point {} hits / {} displayed, {} repaired, fitted {} displayed {:?}, withheld {:?}, {} clear segments, excess mean {:.3} max {:.3} cm",
        t.total,
        t.old_hits,
        t.old_shown,
        t.old_hits_repaired,
        t.shown,
        t.turns,
        t.omitted,
        t.segments,
        t.excess / t.shown as f64,
        t.worst
    );
    eprintln!(
        "{} extended, {} omitted corners tested, contacts {} to {}, original excess mean {:.3}, largest extra {:.3} cm",
        t.extended,
        t.removed_corners,
        t.cuts_tight,
        t.cuts_aligned,
        t.tight_excess / t.shown as f64,
        t.extra_max
    );
    assert!(t.cuts_aligned < t.cuts_tight);
    assert_eq!(t.total, 36_000);
    assert!(t.turns.into_iter().all(|v| v > 0) && t.old_hits_repaired > 0);
    assert_eq!(t.shown + t.omitted.iter().sum::<usize>(), t.total);
}

#[test]
fn narrow_odd_gaps_low_ceilings_and_extreme_translations() {
    let source = plan(1, [-60, -390], [81, 72], 244, 29);
    let at = |p: &Layout, width, height| {
        p.construct(&[1, 2, 3].into()).unwrap().door_paths[&12].for_size(Size::new(width, height).unwrap())
    };
    let path = at(&source, 60, 209);
    assert!(matches!(path.course(), DoorCourse::Through { .. }));
    for (width, height) in [(80, 190), (60, 210), (u64::MAX, u64::MAX)] {
        assert_eq!(at(&source, width, height).course(), DoorCourse::Withheld(DoorLimit::Clearance));
    }
    let mut odd = source.clone();
    odd.doors[0].span_cm = [244, 305];
    assert_eq!(at(&odd, 60, 190).course(), DoorCourse::Withheld(DoorLimit::NoInteriorCentimetre));
    assert!(at(&odd, 59, 190).position_cm(0).is_some());
    odd.doors[0].top_cm = 159;
    assert_eq!(at(&odd, 59, 150).course(), DoorCourse::Withheld(DoorLimit::Lintel));
    for origin in [i64::MIN + 1000, i64::MAX - 1000] {
        let mut shifted = source.clone();
        for r in &mut shifted.rooms {
            r.min_cm = r.min_cm.map(|x| x + origin);
            r.max_cm = r.max_cm.map(|x| x + origin);
            r.position_cm = r.position_cm.map(|x| x + origin);
        }
        shifted.floor_cm += origin;
        shifted.ceiling_cm += origin;
        shifted.doors[0].span_cm = shifted.doors[0].span_cm.map(|x| x + origin);
        shifted.doors[0].top_cm += origin;
        let p = at(&shifted, 60, 209);
        for tick in 0..=29 {
            assert_eq!(p.is_turn(tick), path.is_turn(tick));
            assert_eq!(p.position_cm(tick).unwrap().map(|x| x - origin), path.position_cm(tick).unwrap());
        }
    }
    let mut wide = plan(0, [-10, -400], [10, -400], 320, u64::MAX);
    for room in &mut wide.rooms {
        room.min_cm[1] = i64::MIN;
        room.max_cm[1] = i64::MAX;
        room.position_cm[1] = i64::MIN + 5;
    }
    wide.doors[0].span_cm = [i64::MAX - 11, i64::MAX - 1];
    let path = at(&wide, 8, 189);
    let DoorCourse::Through { enter, exit } = path.course() else { panic!("both corners are needed") };
    assert!(0 < enter.tick && enter.tick < exit.tick && exit.tick < u64::MAX);
    for corner in [enter, exit] {
        assert_eq!(path.position_cm(corner.tick), Some(corner.position_cm));
        assert_eq!(corner.position_cm[1], i64::MAX - 6);
    }
    assert_eq!(path.position_cm(u64::MAX), Some([10, i64::MIN + 5, 160]));
}

#[test]
fn the_two_directions_share_interior_heights_even_on_half_centimetres() {
    for ticks in 5..=64 {
        for y in [0, 340] {
            let mut l = plan(0, [-200, 0], [200, y], 300, ticks);
            l.rooms[1].position_cm[2] += ticks as i64 / 2;
            let c = l.construct(&[1, 2, 3].into()).unwrap();
            let size = Size::new(60, 185).unwrap();
            let forward = c.door_paths[&12].for_size(size);
            let back = c.door_paths[&13].for_size(size);
            assert!(forward.position_cm(1).is_some());
            for t in 1..ticks {
                if forward.is_turn(t) {
                    assert!(back.is_turn(ticks - t));
                    assert_eq!(forward.position_cm(t), back.position_cm(ticks - t));
                }
            }
        }
    }
}
