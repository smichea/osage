// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

//! Direct sight through a world with fixed, closed, opaque boxes.

use crate::frames::Frames;
use serde::Deserialize;

#[derive(Clone, Debug, Eq, PartialEq, Deserialize, serde::Serialize)]
#[serde(deny_unknown_fields)]
pub struct Barrier {
    pub id: u64,
    pub min_cm: [i64; 3],
    pub max_cm: [i64; 3],
    pub evidence: Vec<u64>,
}

#[derive(Clone, Copy, Debug, Eq, PartialEq, serde::Serialize)]
pub enum Visibility {
    Unavailable,
    OutsideRange,
    /// Lowest ID with a proven block, regardless of distance. A lower
    /// ID with a possible but unproven block does not win.
    Blocked(u64),
    Clear,
    /// Neither a clear path nor a single blocker could be guaranteed.
    Uncertain,
}

#[derive(Clone, Debug, Eq, PartialEq)]
pub struct SightLines {
    barriers: Vec<Barrier>,
}

impl SightLines {
    /// Ordered geometry for private construction review.
    pub fn barriers(&self) -> &[Barrier] {
        &self.barriers
    }

    /// Equal bounds allow thin panels. The caller resolves the evidence.
    pub fn new(barriers: &[Barrier]) -> Result<Self, String> {
        let mut barriers = barriers.to_vec();
        barriers.sort_unstable_by_key(|b| b.id);
        let mut previous = None;
        for b in &barriers {
            if previous == Some(b.id) {
                return Err(format!("duplicate barrier {}", b.id));
            }
            if b.evidence.is_empty() {
                return Err(format!("barrier {} needs evidence", b.id));
            }
            if (0..3).any(|axis| b.min_cm[axis] > b.max_cm[axis]) {
                return Err(format!("barrier {} has reversed bounds", b.id));
            }
            previous = Some(b.id);
        }
        Ok(Self { barriers })
    }

    /// Check range before occlusion. Contact at either endpoint blocks sight.
    pub fn visibility(&self, frames: &Frames, from: u64, to: u64, tick: u64, radius_cm: u64) -> Visibility {
        let (Some(a), Some(b)) = (frames.position(from, tick), frames.position(to, tick)) else {
            return Visibility::Unavailable;
        };
        if !frames.within(from, to, tick, radius_cm) {
            return Visibility::OutsideRange;
        }
        self.occlusion(a, b, 0)
    }

    /// Test only the closed segment, without a range or presence check.
    /// Pass the larger of the two maximum endpoint errors in centimetres.
    /// At any parameter the displacement is a convex combination of the
    /// endpoint errors, so each axis stays within this common bound.
    pub fn occlusion(&self, a: [i64; 3], b: [i64; 3], error_cm: u64) -> Visibility {
        let error = i128::from(error_cm);
        let mut possible = false;
        for barrier in &self.barriers {
            if barrier.intersects(a, b, -error) {
                return Visibility::Blocked(barrier.id);
            }
            if error != 0 && !possible && barrier.intersects(a, b, error) {
                possible = true;
            }
        }
        if possible { Visibility::Uncertain } else { Visibility::Clear }
    }
}

// Parameters lie in [0,1]. Each product fits even for i64::MIN to i64::MAX.
#[derive(Clone, Copy)]
struct Fraction(u64, u64);

impl Fraction {
    fn before(self, other: Self) -> bool {
        u128::from(self.0) * u128::from(other.1) < u128::from(other.0) * u128::from(self.1)
    }
}

impl Barrier {
    pub(crate) fn intersects(&self, from: [i64; 3], to: [i64; 3], padding: i128) -> bool {
        intersects_box(self.min_cm, self.max_cm, from, to, padding)
    }
}

/// Exact closed segment against an expanded or inset axis-aligned box.
pub(crate) fn intersects_box<const N: usize>(
    min_cm: [i64; N],
    max_cm: [i64; N],
    from: [i64; N],
    to: [i64; N],
    padding: i128,
) -> bool {
    let (mut enter, mut exit) = (Fraction(0, 1), Fraction(1, 1));
    for axis in 0..N {
        let (a, b) = (from[axis], to[axis]);
        // Pad before clipping. Saturating an inset at an i64 limit
        // could turn an empty interval into a spurious contact.
        let lo = (i128::from(min_cm[axis]) - padding).max(i128::from(a.min(b)));
        let hi = (i128::from(max_cm[axis]) + padding).min(i128::from(a.max(b)));
        if lo > hi {
            return false;
        }
        // The nonempty overlap lies between the i64 segment endpoints.
        let (lo, hi) = (lo as i64, hi as i64);
        if a == b {
            continue;
        }
        let length = a.abs_diff(b);
        let (near, far) = if a < b { (lo, hi) } else { (hi, lo) };
        let first = Fraction(a.abs_diff(near), length);
        let last = Fraction(a.abs_diff(far), length);
        if enter.before(first) {
            enter = first;
        }
        if last.before(exit) {
            exit = last;
        }
        if exit.before(enter) {
            return false;
        }
    }
    true
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{
        Anchor, Blueprint, build,
        frames::{Key, Track},
    };

    fn wall(id: u64, min_cm: [i64; 3], max_cm: [i64; 3]) -> Barrier {
        Barrier { id, min_cm, max_cm, evidence: vec![1] }
    }

    fn points(n: i64) -> Vec<[i64; 3]> {
        (-n..=n).flat_map(|x| (-n..=n).flat_map(move |y| (-n..=n).map(move |z| [x, y, z]))).collect()
    }

    // A nonempty intersection includes an endpoint or a face crossing.
    // On these small grids every crossing denominator divides the scale.
    fn compare_grid(barrier: &Barrier, grid: &[[i64; 3]], scale: i64) -> usize {
        let lines = SightLines::new(std::slice::from_ref(barrier)).unwrap();
        for &a in grid {
            for &b in grid {
                let expected =
                    if sampled(barrier, a, b, scale) { Visibility::Blocked(barrier.id) } else { Visibility::Clear };
                assert_eq!(lines.occlusion(a, b, 0), expected, "{a:?} to {b:?} against {barrier:?}");
            }
        }
        grid.len().pow(2)
    }

    fn sampled(barrier: &Barrier, a: [i64; 3], b: [i64; 3], scale: i64) -> bool {
        (0..=scale).any(|t| {
            (0..3).all(|axis| {
                let p = (scale - t) * a[axis] + t * b[axis];
                (scale * barrier.min_cm[axis]..=scale * barrier.max_cm[axis]).contains(&p)
            })
        })
    }

    #[test]
    fn exact_grid_oracle_including_points_edges_faces_and_parallel_segments() {
        let grid = points(1);
        let mut cases = 0;
        for &lo in &grid {
            for &hi in &grid {
                if (0..3).all(|i| lo[i] <= hi[i]) {
                    cases += compare_grid(&wall(1, lo, hi), &grid, 2);
                }
            }
        }
        cases += compare_grid(&wall(1, [-1; 3], [1; 3]), &points(2), 12);
        assert_eq!(cases, 173_089);
    }

    #[test]
    fn definite_answers_hold_for_every_integer_endpoint_perturbation() {
        let grid = points(1);
        let shift = |p: [i64; 3], delta: [i64; 3]| std::array::from_fn(|i| p[i] + delta[i]);
        let mut counts = [0; 3];
        let mut trials = 0;
        for barrier in [wall(1, [-1; 3], [1; 3]), wall(2, [2, -1, -1], [2, 1, 1]), wall(3, [0, 0, 0], [2, 2, 2])] {
            let lines = SightLines::new(std::slice::from_ref(&barrier)).unwrap();
            for &a in &grid {
                for &b in &grid {
                    let verdict = lines.occlusion(a, b, 1);
                    assert_eq!(lines.occlusion(b, a, 1), verdict);
                    let mut hits = 0;
                    for &da in &grid {
                        for &db in &grid {
                            // Endpoints lie in [-2, 2]. Every denominator
                            // of a crossing divides 12, including after shifts.
                            hits += usize::from(sampled(&barrier, shift(a, da), shift(b, db), 12));
                            trials += 1;
                        }
                    }
                    match verdict {
                        Visibility::Clear => {
                            assert_eq!(hits, 0);
                            counts[0] += 1;
                        }
                        Visibility::Blocked(id) => {
                            assert_eq!(id, barrier.id);
                            assert_eq!(hits, grid.len().pow(2));
                            counts[1] += 1;
                        }
                        Visibility::Uncertain => counts[2] += 1,
                        other => panic!("unexpected occlusion {other:?}"),
                    }
                }
            }
        }
        assert_eq!(trials, 1_594_323);
        assert!(counts.into_iter().all(|n| n > 0));
    }

    #[test]
    fn thin_panels_and_ties_preserve_the_first_proven_block() {
        use Visibility::*;
        let panel = wall(1, [0, -3, -3], [0, 3, 3]);
        let lines = SightLines::new(std::slice::from_ref(&panel)).unwrap();
        assert_eq!(lines.occlusion([-1, 0, 0], [2, 0, 0], 0), Blocked(1));
        assert_eq!(lines.occlusion([-1, 0, 0], [2, 0, 0], 1), Uncertain);
        assert_eq!(lines.occlusion([1, 0, 0], [2, 0, 0], 1), Uncertain);
        assert_eq!(lines.occlusion([2, 0, 0], [3, 0, 0], 1), Clear);
        let lines = SightLines::new(&[wall(8, [-2; 3], [2; 3]), panel, wall(4, [-1; 3], [1; 3])]).unwrap();
        assert_eq!(lines.occlusion([0; 3], [0; 3], 0), Blocked(1));
        assert_eq!(lines.occlusion([0; 3], [0; 3], 1), Blocked(4));
        assert_eq!(lines.occlusion([0; 3], [0; 3], 2), Blocked(8));
        assert_eq!(lines.occlusion([0; 3], [0; 3], 3), Uncertain);
    }

    #[test]
    fn extreme_expansion_and_empty_insets_preserve_contacts_without_wrap() {
        use Visibility::*;
        let (lo, hi) = ([i64::MIN; 3], [i64::MAX; 3]);
        for (a, b) in [(lo, hi), (hi, lo)] {
            let point = SightLines::new(&[wall(1, a, a)]).unwrap();
            assert_eq!(point.occlusion(a, a, 1), Uncertain);
            assert_eq!(point.occlusion(b, b, u64::MAX - 1), Clear);
            assert_eq!(point.occlusion(b, b, u64::MAX), Uncertain);
        }
        let full = SightLines::new(&[wall(1, lo, hi)]).unwrap();
        assert_eq!(full.occlusion(lo, hi, u64::MAX / 2), Blocked(1));
        assert_eq!(full.occlusion(lo, hi, u64::MAX / 2 + 1), Uncertain);
        assert_eq!(SightLines::new(&[]).unwrap().occlusion(lo, hi, u64::MAX), Clear);
    }

    #[test]
    fn full_width_cross_products_distinguish_one_centimetre() {
        let (lo, hi) = (i64::MIN, i64::MAX);
        let exact = wall(1, [hi - 1; 3], [hi - 1; 3]);
        let endpoint = wall(2, [hi - 1, hi, hi], [hi; 3]);
        let gap = wall(3, [hi - 1, hi, hi], [hi - 1, hi, hi]);
        for (a, b) in [([lo; 3], [hi; 3]), ([hi; 3], [lo; 3])] {
            assert!(exact.intersects(a, b, 0));
            assert!(endpoint.intersects(a, b, 0)); // Only the endpoint.
            assert!(!gap.intersects(a, b, 0));
        }
    }

    #[test]
    fn moving_observer_range_and_id_priority() {
        let plan = Blueprint {
            frame: "test/1".into(),
            anchors: vec![
                Anchor { clearance: None, id: 1, position_cm: [0, 0, 0], evidence: vec![1] },
                Anchor { clearance: None, id: 2, position_cm: [10, 0, 0], evidence: vec![1] },
            ],
            links: vec![],
            people: vec![],
            placement: Default::default(),
            required: vec![],
        };
        let space = build(&plan, 3, &[1].into(), &[1].into()).unwrap();
        let track = Track {
            id: 1,
            anchors: vec![1],
            keys: vec![Key { tick: 0, offset_cm: [0; 3] }, Key { tick: 2, offset_cm: [0, 12, 0] }],
            evidence: vec![1],
        };
        let frames = Frames::build(&space, 3, &[track]).unwrap();
        let mut walls = [wall(8, [1, -3, -1], [1, 3, 1]), wall(4, [8, -1, -1], [8, 1, 1])];
        let lines = SightLines::new(&walls).unwrap();
        walls.reverse();
        assert_eq!(lines, SightLines::new(&walls).unwrap());
        assert_eq!(lines.visibility(&frames, 1, 2, 0, 9), Visibility::OutsideRange);
        assert_eq!(lines.visibility(&frames, 1, 2, 0, 10), Visibility::Blocked(4));
        assert_eq!(lines.visibility(&frames, 2, 1, 0, 10), Visibility::Blocked(4));
        assert_eq!(lines.visibility(&frames, 1, 2, 1, 12), Visibility::Clear);
        assert_eq!(lines.visibility(&frames, 1, 2, 2, 12), Visibility::OutsideRange);
        assert_eq!(lines.visibility(&frames, 1, 2, 3, 10), Visibility::Unavailable);
        assert_eq!(lines.visibility(&frames, 1, 3, 0, 0), Visibility::Unavailable);
        assert_eq!(SightLines::new(&[]).unwrap().visibility(&frames, 1, 1, 0, 0), Visibility::Clear);
    }

    #[test]
    fn invalid_barriers_are_rejected() {
        let b = wall(1, [0; 3], [1; 3]);
        assert!(SightLines::new(&[b.clone(), b.clone()]).is_err());
        assert!(SightLines::new(&[Barrier { evidence: vec![], ..b }]).is_err());
        assert!(SightLines::new(&[wall(2, [0, 0, 1], [1, 1, 0])]).is_err());
    }
}
