// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

//! Surface deviation for visual levels. See research/32-surface-distance.md.

use glam::DVec3;
use std::{cmp::Ordering, collections::BinaryHeap};

mod bounds;
mod tree;

use bounds::Upper;
use tree::{Nearest, Tree, witness};

/// A nonempty indexed triangle list in local metres. Only the
/// referenced positions count. A face with no area still represents
/// its closed segment or point.
#[derive(Clone, Copy, Debug)]
pub struct VisualSurface<'a> {
    /// Coordinates in the same frame as the surface being compared.
    pub positions: &'a [[f32; 3]],
    /// Three position indices per face, in any winding.
    pub indices: &'a [u32],
}

/// Enclosure of the symmetric Hausdorff distance between visual surfaces.
/// Use the upper endpoint for selection even when the split allowance
/// was exhausted. A gap above the requested tolerance is unresolved.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct SurfaceDeviation {
    /// A lower bound from point queries against the other surface.
    pub lower_m: f64,
    /// The bound to use for [visual detail](crate::VisualLevel).
    pub upper_m: f64,
    /// Number of longest-edge bisections across both directions.
    pub splits: usize,
}

type Triangle = [DVec3; 3];

impl VisualSurface<'_> {
    fn faces(self) -> usize {
        self.indices.len() / 3
    }

    fn ids(self, face: usize) -> [u32; 3] {
        let i = 3 * face;
        [self.indices[i], self.indices[i + 1], self.indices[i + 2]]
    }

    fn point(self, i: u32) -> DVec3 {
        DVec3::from_array(self.positions[i as usize].map(f64::from))
    }

    fn triangle(self, i: usize) -> Triangle {
        self.ids(i).map(|id| self.point(id))
    }

    fn magnitude(self) -> Option<f64> {
        if self.indices.is_empty() || !self.indices.len().is_multiple_of(3) {
            return None;
        }
        let mut scale = 0f32;
        for &i in self.indices {
            for &x in self.positions.get(i as usize)? {
                if !x.is_finite() {
                    return None;
                }
                scale = scale.max(x.abs());
            }
        }
        Some(f64::from(scale))
    }
}

#[derive(Clone, Copy, Debug)]
struct Corner {
    p: DVec3,
    near: Nearest,
}

impl Tree<'_> {
    fn sample(&self, p: DVec3) -> Corner {
        Corner { p, near: self.nearest(p) }
    }
}

struct Pending {
    upper: f64,
    ticket: usize,
    target: usize,
    depth: u8,
    corners: [Corner; 3],
}

impl PartialEq for Pending {
    fn eq(&self, other: &Self) -> bool {
        self.cmp(other) == Ordering::Equal
    }
}
impl Eq for Pending {}
impl PartialOrd for Pending {
    fn partial_cmp(&self, other: &Self) -> Option<Ordering> {
        Some(self.cmp(other))
    }
}
impl Ord for Pending {
    fn cmp(&self, other: &Self) -> Ordering {
        self.upper.total_cmp(&other.upper).then(other.ticket.cmp(&self.ticket))
    }
}

struct Search {
    lower: f64,
    resolved: f64,
    tolerance: f64,
    guard: f64,
    queue: BinaryHeap<Pending>,
    serial: usize,
}

impl Search {
    fn near_enough(&self, upper: f64) -> bool {
        upper - self.lower <= self.tolerance
    }

    fn offer(&mut self, tree: &Tree, target: usize, corners: [Corner; 3], depth: u8, parent: f64) {
        let mut upper = parent;
        let mut estimate = Upper::default();
        for v in corners {
            self.lower = self.lower.max(v.near.lower - self.guard);
        }
        // Keep initial estimates tight even when the requested gap
        // is large. The centre needs a fresh tree query only if the
        // corner witnesses do not already exclude this triangle.
        for v in corners {
            upper = upper.min(estimate.add(tree, &corners, v.near.face) + self.guard);
            if upper <= self.lower {
                return;
            }
        }
        let [a, b, c] = corners.map(|v| v.p);
        let centre = tree.nearest((a + b + c) / 3.);
        self.lower = self.lower.max(centre.lower - self.guard);
        upper = upper.min(estimate.add(tree, &corners, centre.face) + self.guard);
        if !self.near_enough(upper) {
            let bound = estimate.adjacent(tree, upper - self.guard, self.lower - self.guard);
            upper = upper.min(bound + self.guard);
        }
        if self.near_enough(upper) {
            // The final maximum must include faces left within tolerance.
            self.resolved = self.resolved.max(upper);
        } else {
            self.serial += 1;
            self.queue.push(Pending { upper, ticket: self.serial, target, depth, corners });
        }
    }

    fn seed(&mut self, trees: &[Tree; 2], from: usize, skip: &[bool]) {
        let source = trees[from].surface;
        let to = 1 - from;
        let target = &trees[to];
        if target.is_empty() {
            return;
        }
        // Do not pay for a large unused vertex span on sparse draws.
        let mut cache = if source.positions.len() <= source.indices.len() {
            vec![Nearest::EMPTY; source.positions.len()]
        } else {
            Vec::new()
        };
        let mut previous = None;
        for (face, &shared) in skip.iter().enumerate() {
            if shared {
                continue;
            }
            let ids = source.ids(face);
            let pts = ids.map(|i| source.point(i));
            // Adjacent faces often share a witness. Any target face
            // covering all three corners can exclude this triangle.
            if let Some(tri) = previous {
                let limit = self.lower - self.guard;
                if limit >= 0. && pts.iter().all(|&p| p.distance_squared(witness(p, tri)) <= limit * limit) {
                    continue;
                }
            }

            let hits = ids.map(|i| cache.get(i as usize).copied().unwrap_or(Nearest::EMPTY));
            let mut query = |i: usize| {
                let p = pts[i];
                if hits[i].face != usize::MAX {
                    return Corner { p, near: hits[i] };
                }
                let c = target.sample(p);
                if let Some(slot) = cache.get_mut(ids[i] as usize) {
                    *slot = c.near;
                }
                c
            };
            let first = hits.iter().position(|v| v.face != usize::MAX).unwrap_or(0);
            let one = query(first);
            self.lower = self.lower.max(one.near.lower - self.guard);
            let tri = target.surface.triangle(one.near.face);
            previous = Some(tri);
            let a = pts[(first + 1) % 3];
            let b = pts[(first + 2) % 3];
            // First try the triangle inequality, then the distance
            // from both remaining corners to the same target face.
            let span = one.p.distance_squared(a).max(one.p.distance_squared(b)).sqrt();
            if span + one.near.upper + self.guard <= self.lower {
                continue;
            }
            let limit = self.lower - self.guard;
            if one.near.upper <= limit
                && a.distance_squared(witness(a, tri)) <= limit * limit
                && b.distance_squared(witness(b, tri)) <= limit * limit
            {
                continue;
            }
            let corners = std::array::from_fn(|i| if i == first { one } else { query(i) });
            self.offer(target, to, corners, 0, f64::INFINITY);
        }
    }

    fn run(mut self, trees: &[Tree; 2], limit: usize) -> SurfaceDeviation {
        let mut splits = 0;
        while let Some(next) = self.queue.peek() {
            if self.near_enough(next.upper) || splits == limit || next.depth >= 48 || next.upper <= self.guard {
                break;
            }
            let Pending { upper, depth, corners, target, .. } = self.queue.pop().unwrap();
            let [a, b, c] = corners.map(|v| v.p);
            let lengths = [a.distance_squared(b), b.distance_squared(c), c.distance_squared(a)];
            let mut j = 0;
            for k in 1..3 {
                if lengths[k] > lengths[j] {
                    j = k;
                }
            }
            let [p, q, r] = [j, (j + 1) % 3, (j + 2) % 3].map(|i| corners[i]);
            let mid = trees[target].sample((p.p + q.p) * 0.5);
            self.offer(&trees[target], target, [p, mid, r], depth + 1, upper);
            self.offer(&trees[target], target, [mid, q, r], depth + 1, upper);
            splits += 1;
        }
        let upper_m = self.resolved.max(self.queue.peek().map_or(0., |p| p.upper));
        debug_assert!(upper_m >= self.lower);
        SurfaceDeviation { lower_m: self.lower, upper_m, splits }
    }
}

// Preserve exact zero across index changes, signed zero, duplicate
// faces and opposite winding. Only the smaller mesh needs a table.
fn common(a: VisualSurface, b: VisualSurface) -> [Vec<bool>; 2] {
    if a.faces() > b.faces() {
        let [y, x] = common(b, a);
        return [x, y];
    }
    let key = |s: VisualSurface, i| {
        let mut k = s.ids(i).map(|id| s.positions[id as usize].map(|x| if x == 0. { 0 } else { x.to_bits() }));
        k.sort_unstable();
        k
    };
    let mut matched: std::collections::HashMap<_, _> = (0..a.faces()).map(|i| (key(a, i), false)).collect();
    let mut right = vec![false; b.faces()];
    for (i, same) in right.iter_mut().enumerate() {
        if let Some(flag) = matched.get_mut(&key(b, i)) {
            *flag = true;
            *same = true;
        }
    }
    let left = (0..a.faces()).map(|i| matched[&key(a, i)]).collect();
    [left, right]
}

impl VisualSurface<'_> {
    /// Bound geometric deviation from the original mesh in both directions.
    /// Call once during preparation, before allocating triangles for a view.
    /// The surfaces must share a frame. Materials, masks and deformation are
    /// outside this measure.
    ///
    /// Require finite referenced positions, complete triangles with valid
    /// indices and a finite positive tolerance. Invalid inputs return None.
    /// Zero splits requests the initial enclosure. At most 48 bisections
    /// are allowed down any one path. Inspect the remaining gap even on
    /// success, especially when working far from the local origin.
    pub fn deviation(self, other: VisualSurface, tolerance_m: f64, max_splits: usize) -> Option<SurfaceDeviation> {
        if !tolerance_m.is_finite() || tolerance_m <= 0. {
            return None;
        }
        let scale = self.magnitude()?.max(other.magnitude()?);
        let same = common(self, other);
        let trees = [Tree::new(self, same[1].contains(&false)), Tree::new(other, same[0].contains(&false))];
        let mut search = Search {
            lower: 0.,
            resolved: 0.,
            tolerance: tolerance_m,
            // Source coordinates are exact f32 values promoted to f64.
            // Cover accumulated midpoint error, witnesses, support planes,
            // bounding boxes and mixtures. See research/32-surface-distance.md.
            guard: 4096. * f64::EPSILON * scale,
            serial: 0,
            queue: BinaryHeap::new(),
        };
        for (i, skip) in same.iter().enumerate() {
            search.seed(&trees, i, skip);
        }
        Some(search.run(&trees, max_splits))
    }
}

#[cfg(test)]
mod tests;
