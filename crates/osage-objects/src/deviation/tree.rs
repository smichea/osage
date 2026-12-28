// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

use super::{DVec3, Triangle, VisualSurface};

fn segment(p: DVec3, a: DVec3, b: DVec3) -> DVec3 {
    let edge = b - a;
    let length2 = edge.length_squared();
    if length2 == 0. {
        return a;
    }
    a + ((p - a).dot(edge) / length2).clamp(0., 1.) * edge
}

// The region test is only a way to propose a witness. Even when
// the triangle is nearly flat, keep the witness convex.
pub(super) fn witness(p: DVec3, [a, b, c]: Triangle) -> DVec3 {
    if p == a || p == b || p == c {
        return p;
    }
    let ab = b - a;
    let ac = c - a;
    let n = ab.cross(ac);
    let s = n.length_squared();
    if s > 0. {
        let u = (p - a).cross(ac).dot(n);
        let v = ab.cross(p - a).dot(n);
        if u >= 0. && v >= 0. && u + v <= s {
            let line = if v < s { a + (u / (s - v)).min(1.) * ab } else { a };
            return line + (v / s).min(1.) * (c - line);
        }
    }
    let mut q = segment(p, a, b);
    for other in [segment(p, b, c), segment(p, c, a)] {
        if p.distance_squared(other) < p.distance_squared(q) {
            q = other;
        }
    }
    q
}

#[derive(Clone, Copy, Debug)]
pub(super) struct Nearest {
    pub(super) face: usize,
    pub(super) lower: f64,
    pub(super) upper: f64,
}

impl Nearest {
    pub(super) const EMPTY: Self = Self { face: usize::MAX, lower: f64::INFINITY, upper: f64::INFINITY };

    fn include(&mut self, p: DVec3, id: usize, tri: Triangle) {
        let q = witness(p, tri);
        let d = p - q;
        let upper = d.length();
        // Projection on any unit axis gives a lower bound against
        // every point of the face. The witness need not be optimal.
        let lower = if upper == 0. {
            0.
        } else {
            let [a, b, c] = tri.map(|x| (p - x).dot(d));
            (a.min(b).min(c) / upper).clamp(0., upper)
        };
        self.lower = self.lower.min(lower);
        if upper < self.upper {
            self.upper = upper;
            self.face = id;
        }
    }
}

#[derive(Debug)]
struct Node {
    lo: DVec3,
    hi: DVec3,
    range: std::ops::Range<usize>,
    right: usize,
}

impl Node {
    fn distance2(&self, p: DVec3) -> f64 {
        (self.lo - p).max(p - self.hi).max(DVec3::ZERO).length_squared()
    }
}

pub(super) struct Tree<'a> {
    pub(super) surface: VisualSurface<'a>,
    order: Vec<usize>,
    nodes: Vec<Node>,
}

impl<'a> Tree<'a> {
    pub(super) fn new(surface: VisualSurface<'a>, needed: bool) -> Self {
        let mut tree = Self { surface, order: Vec::new(), nodes: Vec::new() };
        if needed {
            tree.order = (0..surface.faces()).collect();
            let centres: Vec<_> = (0..surface.faces())
                .map(|i| {
                    let [a, b, c] = surface.triangle(i);
                    ((a + b + c) / 3.).to_array().map(|x| x as f32)
                })
                .collect();
            tree.build(0..tree.order.len(), &centres);
        }
        tree
    }

    fn build(&mut self, range: std::ops::Range<usize>, centres: &[[f32; 3]]) -> usize {
        let mut lo = DVec3::splat(f64::INFINITY);
        let mut hi = -lo;
        for &id in &self.order[range.clone()] {
            for p in self.surface.triangle(id) {
                lo = lo.min(p);
                hi = hi.max(p);
            }
        }
        let here = self.nodes.len();
        self.nodes.push(Node { lo, hi, range: range.clone(), right: 0 });
        if range.len() > 4 {
            let size = hi - lo;
            let axis = if size.x >= size.y && size.x >= size.z {
                0
            } else if size.y >= size.z {
                1
            } else {
                2
            };
            let half = range.len() / 2;
            let mid = range.start + half;
            self.order[range.clone()]
                .select_nth_unstable_by(half, |&i, &j| centres[i][axis].total_cmp(&centres[j][axis]).then(i.cmp(&j)));
            self.build(range.start..mid, centres);
            self.nodes[here].right = self.build(mid..range.end, centres);
        }
        here
    }

    pub(super) fn is_empty(&self) -> bool {
        self.nodes.is_empty()
    }

    pub(super) fn nearest(&self, p: DVec3) -> Nearest {
        let mut hit = Nearest::EMPTY;
        self.visit(0, p, &mut hit);
        hit
    }

    fn visit(&self, i: usize, p: DVec3, hit: &mut Nearest) {
        let node = &self.nodes[i];
        if node.right == 0 {
            for &id in &self.order[node.range.clone()] {
                hit.include(p, id, self.surface.triangle(id));
                if hit.upper == 0. {
                    return;
                }
            }
        } else {
            let (left, right) = (i + 1, node.right);
            let d = self.nodes[left].distance2(p);
            let e = self.nodes[right].distance2(p);
            let order = if d <= e { [(left, d), (right, e)] } else { [(right, e), (left, d)] };
            for (child, distance2) in order {
                if distance2 < hit.upper * hit.upper {
                    self.visit(child, p, hit);
                }
            }
        }
    }
}
