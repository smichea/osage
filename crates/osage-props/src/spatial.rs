// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

//! Bounded spatial partitioning for static, independently drawable instances.

use std::{cmp::Ordering, collections::BinaryHeap};

use bevy::{math::DVec3, prelude::*};

/// Split one batch into at most `max_groups` spatially coherent batches.
/// The count is also capped at the number of batches of `target_size`
/// needed to hold the input. Individual groups can be larger or smaller.
///
/// Attach at spawn to a [`Woods`](crate::Woods) for separately culled
/// meshes sharing one material. Other static geometry can use [`Self::groups`]
/// directly. Only use this where changing draw order is acceptable.
#[derive(Component, Clone, Copy, Debug, PartialEq, Eq)]
pub struct SpatialBatches {
    pub target_size: usize,
    pub max_groups: usize,
}

impl SpatialBatches {
    /// Partition original placement indices, in input order within each group.
    /// Anchors only guide the split. Cull against the full geometry of each
    /// resulting mesh, never against these points. Empty input has no groups.
    /// Either budget set to zero, or a nonfinite point, keeps a single group.
    pub fn groups(self, anchors: &[Vec3]) -> Vec<Vec<usize>> {
        if anchors.is_empty() {
            return Vec::new();
        }
        let all: Vec<_> = (0..anchors.len()).collect();
        let limit = self.limit(anchors.len());
        if limit <= 1 || anchors.iter().any(|a| !a.is_finite()) {
            return vec![all];
        }
        let mut pending = BinaryHeap::new();
        let mut groups = Vec::new();
        let mut parts = 1;
        let mut add = |ids: Vec<usize>, pending: &mut BinaryHeap<Candidate>, final_split: bool| {
            if !final_split && let Some(split) = best_split(anchors, &ids) {
                pending.push(Candidate { ids, split });
            } else {
                groups.push(ids);
            }
        };
        add(all, &mut pending, false);
        while let Some(Candidate { ids, split }) = pending.pop() {
            let mut left = Vec::with_capacity(split.count);
            let mut right = Vec::with_capacity(ids.len() - split.count);
            for id in ids {
                if anchors[id][split.axis] <= split.last {
                    left.push(id);
                } else {
                    right.push(id);
                }
            }
            parts += 1;
            add(left, &mut pending, parts == limit);
            add(right, &mut pending, parts == limit);
            if parts == limit {
                break;
            }
        }
        groups.extend(pending.into_iter().map(|g| g.ids));
        groups.sort_unstable_by_key(|ids| ids[0]);
        groups
    }

    pub(crate) fn limit(self, n: usize) -> usize {
        if self.target_size == 0 { 1 } else { n.div_ceil(self.target_size).min(self.max_groups).max(1) }
    }
}

struct Split {
    gain: f64,
    axis: usize,
    last: f32,
    count: usize,
}

struct Candidate {
    ids: Vec<usize>,
    split: Split,
}

// A heap entry owns a nonempty disjoint set. Its first index uniquely
// identifies it and resolves equal gains independently of heap layout.
impl Ord for Candidate {
    fn cmp(&self, other: &Self) -> Ordering {
        self.split.gain.total_cmp(&other.split.gain).then_with(|| other.ids[0].cmp(&self.ids[0]))
    }
}

impl PartialOrd for Candidate {
    fn partial_cmp(&self, other: &Self) -> Option<Ordering> {
        Some(self.cmp(other))
    }
}

impl PartialEq for Candidate {
    fn eq(&self, other: &Self) -> bool {
        self.cmp(other).is_eq()
    }
}

impl Eq for Candidate {}

#[derive(Clone, Copy)]
struct Bounds {
    lo: Vec3,
    hi: Vec3,
    count: usize,
}

impl Bounds {
    const EMPTY: Self = Self { lo: Vec3::INFINITY, hi: Vec3::NEG_INFINITY, count: 0 };

    fn add(&mut self, p: Vec3) {
        self.lo = self.lo.min(p);
        self.hi = self.hi.max(p);
        self.count += 1;
    }

    fn merge(self, b: Self) -> Self {
        Self { lo: self.lo.min(b.lo), hi: self.hi.max(b.hi), count: self.count + b.count }
    }

    // Widen before subtracting. Even the span between opposite finite
    // f32 extremes and its square fit in f64.
    fn span(self) -> DVec3 {
        self.hi.as_dvec3() - self.lo.as_dvec3()
    }

    fn area(self) -> f64 {
        let [x, y, z] = self.span().to_array();
        x * y + x * z + y * z
    }
}

// Compare all nonempty cuts between twelve bins on the longest axis.
// As in binned SAH, the cost of each side is its area times its count.
// For a line, compare lengths since both surface areas would be zero.
fn best_split(anchors: &[Vec3], ids: &[usize]) -> Option<Split> {
    const BINS: usize = 12;
    let mut all = Bounds::EMPTY;
    for &i in ids {
        all.add(anchors[i]);
    }
    let span = all.span();
    let axis = (0..3).max_by(|&a, &b| span[a].total_cmp(&span[b]))?;
    if span[axis] == 0.0 {
        return None;
    }
    let scale = BINS as f64 / span[axis];
    let mut bins = [Bounds::EMPTY; BINS];
    for &i in ids {
        let p = anchors[i];
        let offset = f64::from(p[axis]) - f64::from(all.lo[axis]);
        bins[((offset * scale) as usize).min(BINS - 1)].add(p);
    }
    let mut suffix = bins;
    for j in (1..BINS - 1).rev() {
        suffix[j] = bins[j].merge(suffix[j + 1]);
    }
    let line = all.area() == 0.0;
    let cost = |b: Bounds| {
        let measure = if line { b.span()[axis] } else { b.area() };
        measure * b.count as f64
    };
    let parent = cost(all);
    let mut left = Bounds::EMPTY;
    let mut best: Option<Split> = None;
    for j in 0..BINS - 1 {
        if bins[j].count == 0 {
            continue;
        }
        left = left.merge(bins[j]);
        let right = suffix[j + 1];
        if right.count == 0 {
            break;
        }
        let gain = parent - cost(left) - cost(right);
        if best.as_ref().is_none_or(|s| gain > s.gain) {
            best = Some(Split { gain, axis, last: left.hi[axis], count: left.count });
        }
    }
    best
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn coincident_points_stay_together_even_on_a_line() {
        let points = [0., 10., 0., 400., 10., 402.].map(|x| Vec3::new(0., x, 0.));
        let groups = |max_groups| SpatialBatches { target_size: 1, max_groups }.groups(&points);
        assert_eq!(groups(2), [vec![0, 1, 2, 4], vec![3, 5]]);
        assert_eq!(groups(usize::MAX), [vec![0, 2], vec![1, 4], vec![3], vec![5]]);
        assert_eq!(SpatialBatches { target_size: 4, max_groups: 22 }.groups(&points), groups(2));
    }

    #[test]
    fn no_budget_and_unusable_anchors_leave_the_input_whole() {
        let budget = SpatialBatches { target_size: 1, max_groups: 3 };
        assert!(budget.groups(&[]).is_empty());
        assert_eq!(budget.groups(&[Vec3::ONE; 3]), [vec![0, 1, 2]]);
        for invalid in [Vec3::NAN, Vec3::INFINITY, Vec3::NEG_INFINITY] {
            assert_eq!(budget.groups(&[Vec3::ZERO, invalid, Vec3::ONE]), [vec![0, 1, 2]]);
        }
        let points = [Vec3::splat(-f32::MAX), Vec3::ZERO, Vec3::splat(f32::MAX)];
        assert_eq!(budget.groups(&points), [vec![0], vec![1], vec![2]]);
        assert_eq!(SpatialBatches { target_size: 0, ..budget }.groups(&points), [vec![0, 1, 2]]);
        assert_eq!(SpatialBatches { max_groups: 0, ..budget }.groups(&points), [vec![0, 1, 2]]);
    }

    #[test]
    fn every_budget_preserves_each_index_exactly_once_and_resolves_ties_stably() {
        let points: Vec<_> =
            (0..256).map(|i| Vec3::new((i % 8) as f32, (i / 64) as f32, ((i / 8) % 8) as f32)).collect();
        for target_size in [1, 7, 32, usize::MAX] {
            for max_groups in [1, 2, 3, 5, 16, 51, 256, usize::MAX] {
                let budget = SpatialBatches { target_size, max_groups };
                let groups = budget.groups(&points);
                assert_eq!(groups.len(), max_groups.min(points.len().div_ceil(target_size)));
                assert!(groups.iter().all(|ids| !ids.is_empty() && ids.is_sorted()));
                assert!(groups.iter().map(|g| g[0]).is_sorted());
                assert_eq!(groups, budget.groups(&points));
                let mut ids: Vec<_> = groups.into_iter().flatten().collect();
                ids.sort_unstable();
                assert!(ids.into_iter().eq(0..points.len()));
            }
        }
    }
}
