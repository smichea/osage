// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

use super::*;
use crate::{Anchor, Blueprint, Space, build, frames::Key};

fn world() -> Space {
    let anchors = [[0; 3], [0; 3], [3, 4, 12]]
        .into_iter()
        .enumerate()
        .map(|(i, position_cm)| Anchor { clearance: None, id: i as u64, position_cm, evidence: vec![1] })
        .collect();
    let plan = Blueprint {
        frame: "contact/1".into(),
        anchors,
        links: vec![],
        people: vec![],
        placement: Default::default(),
        required: vec![],
    };
    build(&plan, u64::MAX, &[1].into(), &[1].into()).unwrap()
}

fn path(id: u64, keys: &[(u64, [i64; 3])]) -> Track {
    Track {
        id,
        anchors: vec![id],
        evidence: vec![1],
        keys: keys.iter().map(|&(tick, offset_cm)| Key { tick, offset_cm }).collect(),
    }
}

fn line(id: u64, from: i64, to: i64, last: u64) -> Track {
    path(id, &[(0, [from, 0, 0]), (last, [to, 0, 0])])
}

fn check(frames: &Frames, a: u64, b: u64, radius: u64) {
    let duration = frames.duration;
    let result = frames.contact(a, b, radius, 2 * duration).unwrap();
    let mut expected = Vec::new();
    let mut start = None;
    for t in 0..=duration {
        if t < duration && frames.within(a, b, t, radius) {
            start.get_or_insert(t);
        } else if let Some(opens) = start.take() {
            expected.push(Opening { opens, closes: t });
        }
    }
    assert_eq!(result.intervals, expected, "radius {radius}, {frames:?}");
    assert!(result.examined < 2 * duration);
}

#[test]
fn every_small_pair_of_rounded_segments_matches_the_pointwise_query() {
    let space = world();
    let mut checked = 0;
    for a0 in -2..=2 {
        for a1 in -2..=2 {
            for b0 in -2..=2 {
                for b1 in -2..=2 {
                    for last in 1..=8 {
                        let tracks = [line(0, a0, a1, last), line(1, b0, b1, last)];
                        let f = Frames::build(&space, last + 1, &tracks).unwrap();
                        for r in 0..4 {
                            check(&f, 0, 1, r);
                            checked += 1;
                        }
                    }
                }
            }
        }
    }
    assert_eq!(checked, 20000);
}

#[test]
fn independent_turns_and_separate_rounding_can_create_multiple_windows() {
    let space = world();
    let a = path(0, &[(0, [-50, 10, 5]), (10, [10, -15, 8]), (25, [0, 3, -2]), (26, [9, 8, 7]), (30, [16, 15, 9])]);
    let b = path(1, &[(0, [17, -25, 0]), (12, [-20, 19, -9]), (18, [6, 2, 6]), (29, [-3, 8, 7]), (30, [16, 15, 9])]);
    let f = Frames::build(&space, 31, &[a, b]).unwrap();
    for r in 0..=90 {
        check(&f, 0, 1, r);
        check(&f, 2, 0, r);
        check(&f, 1, 2, r);
        assert_eq!(f.contact(0, 1, r, 100), f.contact(1, 0, r, 100));
    }
    let frames = Frames::build(&space, 9, &[line(0, 0, 4, 8), line(1, 0, 3, 8)]).unwrap();
    let result = frames.contact(0, 1, 0, 17).unwrap();
    assert!(result.intervals.len() >= 3);
    check(&frames, 0, 1, 0);
}

#[test]
fn a_common_frame_is_constant_and_one_tick_is_valid() {
    let space = world();
    let last = u64::MAX - 1;
    let mut t = line(0, -100, 100, last);
    t.anchors.push(2);
    let f = Frames::build(&space, u64::MAX, &[t]).unwrap();
    let full = Contact { examined: 1, intervals: vec![Opening { opens: 0, closes: u64::MAX }] };
    assert_eq!(f.contact(0, 2, 13, 1).unwrap(), full);
    assert_eq!(f.contact(0, 2, 12, 1).unwrap().intervals, []);
    assert_eq!(f.contact(0, 0, 0, 1).unwrap(), full);
    let one = Frames::build(&space, 1, &[path(1, &[(0, [0, 0, 0])])]).unwrap();
    assert_eq!(one.contact(0, 1, 0, 1).unwrap().intervals, [Opening { opens: 0, closes: 1 }]);
    assert_eq!(one.contact(0, 2, 13, 1).unwrap().intervals, [Opening { opens: 0, closes: 1 }]);
    assert_eq!(one.contact(0, 4, 13, 1), Err(ContactError::UnknownAnchor(4)));
    assert_eq!(one.contact(0, 2, 13, 0), Err(ContactError::Limit(0)));
}

#[test]
fn maximum_duration_and_extreme_positions_do_not_require_a_tick_expansion() {
    let space = world();
    let last = u64::MAX - 1;
    let f = Frames::build(&space, u64::MAX, &[line(0, i64::MIN, i64::MAX, last)]).unwrap();
    let at = 1u64 << 63;
    // At exact midpoint the displacement is -0.5 cm, rounded to -1.
    // The following tick rounds above +0.5, so the origin is skipped.
    let result = f.contact(0, 1, 0, 256).unwrap();
    assert!(result.intervals.is_empty());
    assert_eq!(f.position(0, at - 1), Some([-1, 0, 0]));
    assert_eq!(f.position(0, at), Some([1, 0, 0]));
    let result = f.contact(0, 1, 1, 512).unwrap();
    assert_eq!(result.intervals, [Opening { opens: at - 1, closes: at + 1 }]);
    assert_eq!(f.contact(0, 1, 1, result.examined).unwrap(), result);
    assert_eq!(f.contact(0, 1, 1, result.examined - 1), Err(ContactError::Limit(result.examined - 1)));
    let extremes = Frames::build(
        &space,
        10,
        &[path(0, &[(0, [i64::MAX; 3]), (9, [i64::MIN; 3])]), path(1, &[(0, [i64::MIN; 3]), (9, [i64::MAX; 3])])],
    )
    .unwrap();
    for r in [0, 1, 1 << 63, u64::MAX - 1, u64::MAX] {
        check(&extremes, 0, 1, r);
    }
}

#[test]
fn stepping_from_any_part_of_a_segment_matches_direct_rounding() {
    let offsets = [i64::MIN, -17, -2, -1, 0, 1, 16, i64::MAX];
    let mut samples = 0;
    for x in offsets {
        for y in offsets {
            for span in [1, 2, 3, 7, 30, 63, 64, 65, 191, 1 << 63, u64::MAX - 2, u64::MAX - 1] {
                let t = line(0, x, y, span);
                for start in [0, span / 2, span.saturating_sub(63)] {
                    let leg = Leg::new([0; 3], Some(&t), start);
                    let mut axis = Axis::new(&leg, 0, start);
                    for dt in 0..=(span - start).min(63) {
                        assert_eq!(axis.sample(), leg.at(start + dt)[0], "{x}, {y}, {span} at {start}+{dt}");
                        samples += 1;
                    }
                }
            }
        }
    }
    assert_eq!(samples, 88_064);
    // Round the offset before adding a base on the other side of zero.
    let p = line(0, -1, 0, 2);
    let mut axis = Axis::new(&Leg::new([5; 3], Some(&p), 0), 0, 1);
    assert_eq!(axis.sample(), 4);
    let p = line(0, 1, 0, 2);
    let mut axis = Axis::new(&Leg::new([-5; 3], Some(&p), 0), 0, 1);
    assert_eq!(axis.sample(), -4);
}

#[test]
fn independent_three_dimensional_curves_match_the_scan_across_split_boundaries() {
    let space = world();
    for span in [63, 64, 65, 126, 127, 128, 129, 257, 511] {
        for d in -6..=6 {
            let a = path(0, &[(0, [-181, d * 40, d]), (span, [143, d, -d * 31])]);
            let b = path(1, &[(0, [114, d * 39, 0]), (span / 3, [d, -81, 7 * d]), (span, [-194, 0, d])]);
            let f = Frames::build(&space, span + 1, &[a, b]).unwrap();
            for r in [0, 1, 17, 89, 101, 132, 205, 320, u64::MAX] {
                check(&f, 0, 1, r);
            }
        }
    }
}

#[test]
fn a_common_displacement_on_one_axis_preserves_a_boundary_without_subdivision() {
    let space = world();
    let last = u64::MAX - 1;
    let a = line(0, i64::MIN, i64::MAX, last);
    let mut b = line(1, i64::MIN, i64::MAX, last);
    for k in &mut b.keys {
        k.offset_cm[1] = 100;
    }
    let f = Frames::build(&space, u64::MAX, &[a, b]).unwrap();
    assert_eq!(f.contact(0, 1, 100, 1).unwrap().intervals, [Opening { opens: 0, closes: u64::MAX }]);
    assert!(f.contact(0, 1, 99, 1).unwrap().intervals.is_empty());
}
