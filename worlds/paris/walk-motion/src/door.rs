// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

//! Sweep an upright walking capsule against either durable pose of a finite door leaf.
//! The result stays on the already approved ground segment.
#[derive(Clone, Copy, Debug)]
pub struct DoorPanel {
    hinge: [f32; 3],
    size: [f32; 3],
    sin_cos: [(f64, f64); 2],
}

fn dot(a: [f64; 3], b: [f64; 3]) -> f64 {
    a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
}

fn outside(p: [f64; 3], lo: [f64; 3], hi: [f64; 3]) -> [f64; 3] {
    std::array::from_fn(|i| p[i] - p[i].clamp(lo[i], hi[i]))
}

/// Fraction of the way to the first entry into a box rounded by the capsule radius.
fn advance(p: [f64; 3], d: [f64; 3], lo: [f64; 3], hi: [f64; 3], radius: f64) -> f64 {
    if (0..3).any(|i| p[i].min(p[i] + d[i]) > hi[i] + radius || p[i].max(p[i] + d[i]) < lo[i] - radius) {
        return 1.;
    }
    let offset = outside(p, lo, hi);
    let r2 = radius * radius;
    let square = dot(offset, offset);
    if square <= r2 {
        // Closing the leaf can introduce overlap without the walker having moved.
        // Permit directions of nondecreasing signed distance, without ejecting the walker.
        if square > 0. {
            return if dot(offset, d) >= 0. { 1. } else { 0. };
        }
        let depth = (0..3).map(|i| (p[i] - lo[i]).min(hi[i] - p[i])).fold(f64::INFINITY, f64::min);
        let escaping = (0..3)
            .any(|i| (p[i] - lo[i] <= depth + 1e-10 && d[i] <= 0.) || (hi[i] - p[i] <= depth + 1e-10 && d[i] >= 0.));
        return if escaping { 1. } else { 0. };
    }

    // Between two slab crossings the squared distance to the box is one quadratic.
    // Include the outer rounded edges and caps instead of inflating the box into sharp corners.
    let mut cuts = [1.; 8];
    cuts[0] = 0.;
    let mut n = 2;
    for i in 0..3 {
        if d[i] != 0. {
            for face in [lo[i], hi[i]] {
                let t = (face - p[i]) / d[i];
                if t > 0. && t < 1. {
                    cuts[n] = t;
                    n += 1;
                }
            }
        }
    }
    cuts[..n].sort_unstable_by(f64::total_cmp);
    for pair in cuts[..n].windows(2) {
        let (start, end) = (pair[0], pair[1]);
        if end == start {
            continue;
        }
        let middle = (start + end) * 0.5;
        let offset = outside(std::array::from_fn(|i| p[i] + d[i] * start), lo, hi);
        let velocity = std::array::from_fn(|i| {
            let at = p[i] + d[i] * middle;
            if at < lo[i] || at > hi[i] { d[i] } else { 0. }
        });
        let a = dot(velocity, velocity);
        let b = dot(offset, velocity);
        if b >= 0. || a == 0. {
            continue;
        }
        let c = dot(offset, offset) - r2;
        let nearest = (-b / a).min(end - start);
        if c + nearest * (2. * b + nearest * a) >= 0. {
            continue;
        }
        // The smaller root, expressed without subtracting nearly equal numbers.
        return start + c.max(0.) / (-b + (b * b - a * c).max(0.).sqrt());
    }
    1.
}

impl DoorPanel {
    /// The hinge is at the bottom edge of the leaf. Local +X spans its width and +Y its height.
    pub fn new(hinge: [f32; 3], size: [f32; 3], frame_yaw_deg: f32, angle_deg: f32) -> Option<Self> {
        if !hinge.iter().all(|x| x.is_finite()) || !size.iter().all(|v| v.is_finite() && *v > 0.) {
            return None;
        }
        let yaw = f64::from(frame_yaw_deg);
        let open = yaw + f64::from(angle_deg);
        (yaw.is_finite() && open.is_finite()).then(|| Self {
            hinge,
            size,
            sin_cos: [yaw, open].map(|a| a.to_radians().sin_cos()),
        })
    }

    fn local(&self, open: bool, at: [f32; 3]) -> [f64; 3] {
        let (sin, cos) = self.sin_cos[usize::from(open)];
        let [x, y, z] = std::array::from_fn(|i| f64::from(at[i]) - f64::from(self.hinge[i]));
        [cos * x - sin * z, y, sin * x + cos * z]
    }

    fn bounds(&self, radius: f64, height: f32) -> ([f64; 3], [f64; 3]) {
        let [width, top, thickness] = self.size.map(f64::from);
        // The spine runs vertically from foot + r to foot + height - r.
        // Equivalently, sweep one sphere at the foot against this extended interval.
        ([0., radius - f64::from(height), -thickness / 2.], [width, top - radius, thickness / 2.])
    }

    /// Outward horizontal normal of the closed footprint at a disc contact.
    /// The closest point gives a radial normal beyond the ends of the face.
    pub fn footprint_normal(&self, x: f32, z: f32) -> [f32; 2] {
        let [u, _, v] = self.local(false, [x, self.hinge[1], z]);
        let half = f64::from(self.size[2]) * 0.5;
        let du = u - u.clamp(0., f64::from(self.size[0]));
        let dv = v - v.clamp(-half, half);
        let length = du.hypot(dv);
        if length == 0. {
            return [0.; 2];
        }
        let (sin, cos) = self.sin_cos[0];
        [((cos * du + sin * dv) / length) as f32, ((cos * dv - sin * du) / length) as f32]
    }

    /// A new arrival needs a free capsule. Existing occupants can instead
    /// escape an overlap introduced by a change of leaf pose.
    pub fn allows_arrival(&self, open: bool, foot: [f32; 3], radius: f32, height: f32) -> bool {
        if !foot.iter().all(|v| v.is_finite())
            || !radius.is_finite()
            || !height.is_finite()
            || radius <= 0.
            || height < 2. * radius
        {
            return false;
        }
        let radius = f64::from(radius);
        let (lo, hi) = self.bounds(radius, height);
        let delta = outside(self.local(open, foot), lo, hi);
        dot(delta, delta) >= radius * radius
    }

    /// Retain unobstructed motion byte for byte. Invalid movement leaves the foot at its start.
    pub fn constrain(&self, open: bool, from: [f32; 3], candidate: [f32; 3], radius: f32, height: f32) -> [f32; 3] {
        if !from.iter().chain(&candidate).all(|x| x.is_finite())
            || !radius.is_finite()
            || !height.is_finite()
            || radius <= 0.
            || height < 2. * radius
        {
            return from;
        }
        let p = self.local(open, from);
        let q = self.local(open, candidate);
        let radius = f64::from(radius);
        let (lo, hi) = self.bounds(radius, height);
        let fraction = advance(p, std::array::from_fn(|i| q[i] - p[i]), lo, hi, radius);
        if fraction >= 1. {
            return candidate;
        }
        std::array::from_fn(|i| (f64::from(from[i]) + fraction * (f64::from(candidate[i]) - f64::from(from[i]))) as f32)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use rapier3d::{
        parry::query::{ShapeCastOptions, cast_shapes},
        prelude::{Capsule, Cuboid, Pose, Vector},
    };

    fn leaf() -> DoorPanel {
        DoorPanel::new([0.; 3], [2., 2.7, 0.04], 0., -90.).unwrap()
    }

    #[test]
    fn arrival_uses_the_finite_leaf_and_rounded_ends() {
        let panel = leaf();
        let clear = |open, foot| panel.allows_arrival(open, foot, 0.30, 1.74);
        assert!(!clear(false, [1., 0., 0.31]));
        assert!(clear(false, [1., 0., 0.33]));
        assert!(clear(true, [1., 0., 0.]));
        assert!(!clear(true, [0., 0., 1.]));
        assert!(!clear(false, [2.2, 0., 0.20]));
        assert!(clear(false, [2.25, 0., 0.25]));
        assert!(clear(false, [1., 3., 0.]));
        assert!(!clear(false, [1., f32::NAN, 0.]));
    }

    #[test]
    fn both_poses_block_the_leaf_but_leave_the_opening_and_rounded_edges_free() {
        let p = leaf();
        for sign in [-1., 1.] {
            let (start, end) = ([1., 0., sign * 8.], [1., 0., -sign * 8.]);
            assert!((p.constrain(false, start, end, 0.3, 1.74)[2] - sign * 0.32).abs() < 0.00001);
            assert_eq!(p.constrain(true, start, end, 0.3, 1.74), end);
            let (start, end) = ([sign, 0., 1.], [-sign, 0., 1.]);
            assert!((p.constrain(true, start, end, 0.3, 1.74)[0] - sign * 0.32).abs() < 0.00001);
        }
        let start = [2.24, 0., 0.28];
        let end = [2.23, 0., 0.27];
        assert_eq!(p.constrain(false, start, end, 0.3, 1.74), end);
        // The top edge can hit a sloping stride even if neither endpoint overlaps.
        let across = p.constrain(false, [1., 2.85, -2.], [1., 2.05, 2.], 0.3, 1.74);
        assert!(across[2] < 0. && across[1] > 2.45);
        let above = [1., 2.72, 1.];
        assert_eq!(p.constrain(false, [1., 2.72, -1.], above, 0.3, 1.74), above);
    }

    #[test]
    fn closing_on_the_capsule_preserves_its_position_and_allows_escape() {
        let p = leaf();
        for z in [-0.15, -0.01, 0.01, 0.15] {
            let foot = [1., 0., z];
            assert_eq!(p.constrain(false, foot, foot, 0.3, 1.74), foot);
            assert_eq!(p.constrain(false, foot, [1., 0., -z], 0.3, 1.74), foot);
            let out = [1., 0., z.signum()];
            assert_eq!(p.constrain(false, foot, out, 0.3, 1.74), out);
        }
        for z in [-1., 1.] {
            assert_eq!(p.constrain(false, [1., 0., 0.], [1., 0., z], 0.3, 1.74), [1., 0., z]);
        }
        assert!(DoorPanel::new([0.; 3], [1., 2., 0.], 0., 90.).is_none());
    }

    #[test]
    fn clipped_segments_agree_with_independent_convex_shape_casts() {
        let p = leaf();
        let wall = Cuboid::new(Vector::new(1., 1.35, 0.02));
        let wall_at = Pose::translation(1., 1.35, 0.);
        let mut seed = 41827_u32;
        let mut uniform = || {
            seed = seed.wrapping_mul(1664525).wrapping_add(1013904223);
            (seed >> 8) as f32 / (1_u32 << 24) as f32
        };
        let mut hits = 0;
        let mut misses = 0;
        for _ in 0..512 {
            let r = 0.12 + uniform() * 0.33;
            let h = 1.2 + uniform();
            let start = Vector::new(-1. + uniform() * 4., -2.4 + uniform() * 5.7, -1.3);
            let delta = Vector::new(uniform() - 0.5, uniform() - 0.5, 2.6);
            let at = Pose::from_translation(start + Vector::Y * (h * 0.5));
            let capsule = Capsule::new_y(h * 0.5 - r, r);
            let options = ShapeCastOptions { max_time_of_impact: 1., ..Default::default() };
            let hit = cast_shapes(&at, delta, &capsule, &wall_at, Vector::ZERO, &wall, options).unwrap();
            let expected = start + delta * hit.map_or(1., |v| v.time_of_impact);
            let to = start + delta;
            let actual = Vector::from_array(p.constrain(false, start.to_array(), to.to_array(), r, h));
            assert!(actual.distance(expected) < 0.004, "{start:?} -> {to:?}: {expected:?} vs {actual:?}");
            if hit.is_some() { hits += 1 } else { misses += 1 }
        }
        assert!(hits > 100 && misses > 100);
    }
}
