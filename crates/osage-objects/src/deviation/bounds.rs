// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

//! Upper bounds over a whole source triangle. Each row gives the
//! distances from its corners to witnesses on one target face.
//! For any barycentric coordinates, interpolating the witnesses
//! stays on that face. The interpolated distance bounds the
//! distance to the target. This remains true for any convex
//! combination of the rows. Take its largest entry last.

use super::{Corner, DVec3, Tree, Triangle, witness};

#[derive(Default)]
pub(super) struct Upper {
    // At most one nearest face for each of the corners and the centre.
    ids: [usize; 4],
    rows: [DVec3; 4],
    n: usize,
}

impl Upper {
    pub(super) fn add(&mut self, tree: &Tree, corners: &[Corner; 3], id: usize) -> f64 {
        if self.ids[..self.n].contains(&id) {
            return f64::INFINITY;
        }
        let tri = tree.surface.triangle(id);
        let row = DVec3::from_array(
            corners.map(|v| if v.near.face == id { v.near.upper } else { v.p.distance(witness(v.p, tri)) }),
        );
        let mut best = row.max_element();
        for (i, &other) in self.rows[..self.n].iter().enumerate() {
            pair(row, other, &mut best);
            for &earlier in &self.rows[..i] {
                triple(row, other, earlier, &mut best);
            }
        }
        self.rows[self.n] = row;
        self.ids[self.n] = id;
        self.n += 1;
        best
    }

    // Each corner can use a different face of two sharing an edge.
    // Interpolate in their convex hull and pay for a return to one
    // of the actual faces (including on a fold). Only try this when
    // simpler bounds would leave a triangle to subdivide.
    pub(super) fn adjacent(&self, tree: &Tree, mut best: f64, goal: f64) -> f64 {
        for i in 1..self.n {
            for j in 0..i {
                let corners = self.rows[i].min(self.rows[j]).max_element();
                if corners < best {
                    let [first, second] = [self.ids[i], self.ids[j]].map(|id| tree.surface.triangle(id));
                    if let Some([a, b, c, d]) = shared_edge(first, second) {
                        best = best.min(corners + diagonals(a, b, c, d));
                        if best <= goal {
                            return best;
                        }
                    }
                }
            }
        }
        best
    }
}

// Compare positions to include duplicated vertices at attribute seams.
fn shared_edge(first: Triangle, second: Triangle) -> Option<[DVec3; 4]> {
    let i = first.iter().position(|v| !second.contains(v))?;
    let [a, b, c] = [first[(i + 1) % 3], first[(i + 2) % 3], first[i]];
    if a == b || !second.contains(&a) || !second.contains(&b) {
        return None;
    }
    let d = second.into_iter().find(|&v| v != a && v != b)?;
    Some([a, b, c, d])
}

// For any point in the hull of ABC and ABD, replace a fraction
// of CD by a point on AB until one of C or D has zero weight.
// The displacement is at most the distance between the two
// chosen points. A poor proposal only weakens the bound.
fn diagonals(a: DVec3, b: DVec3, c: DVec3, d: DVec3) -> f64 {
    let u = b - a;
    let v = d - c;
    let n = u.cross(v);
    let s = n.length_squared();
    if s == 0. {
        return f64::INFINITY;
    }
    let x = ((c - a).cross(v).dot(n) / s).clamp(0., 1.);
    let y = ((c - a).cross(u).dot(n) / s).clamp(0., 1.);
    (a + x * u).distance(c + y * v)
}

// Minimise the largest of the three entries along a segment.
// At an interior minimum two entries coincide or the maximum
// is constant up to such a crossing. Test the actual mixture.
fn pair(a: DVec3, b: DVec3, best: &mut f64) {
    let v = a - b;
    for (i, j) in [(0, 1), (0, 2), (1, 2)] {
        let denom = v[i] - v[j];
        if denom != 0. {
            let t = (b[j] - b[i]) / denom;
            if t > 0. && t < 1. {
                *best = best.min((a * t + b * (1. - t)).max_element());
            }
        }
    }
}

fn triple(a: DVec3, b: DVec3, c: DVec3, best: &mut f64) {
    // When all three entries coincide the mixture lies on (t,t,t).
    // Only use the plane equations to propose weights. Roundoff near
    // collinearity can cost tightness, never justify a smaller bound.
    let u = a - c;
    let v = b - c;
    let den = u.cross(v).element_sum();
    if den == 0. {
        return;
    }
    let x = v.cross(c).element_sum() / den;
    let y = c.cross(u).element_sum() / den;
    if x > 0. && y > 0. && x + y < 1. {
        *best = best.min((a * x + b * y + c * (1. - (x + y))).max_element());
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn corner_witnesses_can_be_combined_without_filling_gaps() {
        let mut best = 1.;
        pair(DVec3::Y, DVec3::X + DVec3::Z, &mut best);
        assert_eq!(best, 0.5);
        let [a, b, c] = [DVec3::X, DVec3::Y, DVec3::Z].map(|v| DVec3::ONE - v);
        best = 1.;
        for (x, y) in [(a, b), (b, c), (a, c)] {
            pair(x, y, &mut best);
        }
        assert_eq!(best, 1.);
        triple(a, b, c, &mut best);
        assert!((best - 2. / 3.).abs() < 1e-15);
        let before = best;
        triple(a, a, c, &mut best);
        assert_eq!(best, before);
    }
}
