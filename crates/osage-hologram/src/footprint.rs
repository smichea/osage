// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

//! Which views can a fragment on the stand-in read? Use the same
//! frame as `into_object` in hologram.wesl, including for a scaled mesh.

use bevy::prelude::*;

use super::Hologram;

/// A practical angular allowance in degrees for shader rounding (D-1115).
const GUARD: f32 = 0.1;

pub(super) fn turn(at: &GlobalTransform) -> (f32, f32) {
    let forward = at.affine().transform_vector3(Vec3::Z).normalize_or(Vec3::Z);
    let yaw = forward.x.atan2(forward.z);
    (yaw.cos(), yaw.sin())
}

pub(super) fn footprint(hologram: &Hologram, at: &GlobalTransform, eye: Vec3) -> (Span, Span) {
    let (c, s) = turn(at);
    let local = |v: Vec3| Vec3::new(c * v.x - s * v.z, v.y, s * v.x + c * v.z);
    let (front, half) = hologram.stand;
    let depth = hologram.stand_depth.max(0.0) * 0.5;
    let centre = at.transform_point(front - Vec3::Z * depth);
    let delta = local(eye - centre);
    // Axis-aligned in the yaw frame for upright stand-ins. Project
    // all three half-axes so the bound also encloses a tilted one.
    let extent = |v| local(at.affine().transform_vector3(v)).abs();
    let half = extent(Vec3::X * half.x) + extent(Vec3::Y * half.y) + extent(Vec3::Z * depth);
    let lo = delta - half;
    let hi = delta + half;
    // The shader clamps rather than wrapping at +/-180. A box that
    // crosses that cut or touches the vertical axis can need both ends.
    let (a0, a1) = if lo.x <= 0.0 && hi.x >= 0.0 && lo.z <= 0.0 {
        (-180.0, 180.0)
    } else {
        let corners = [lo.x.atan2(lo.z), lo.x.atan2(hi.z), hi.x.atan2(lo.z), hi.x.atan2(hi.z)];
        let low = corners.into_iter().fold(f32::INFINITY, f32::min);
        let high = corners.into_iter().fold(f32::NEG_INFINITY, f32::max);
        (low.to_degrees(), high.to_degrees())
    };

    // The nearest horizontal point may lie on an edge or in the
    // interior. Checking just the corners misses steep elevations.
    let horizontal = delta.xz().abs();
    let near = (horizontal - half.xz()).max(Vec2::ZERO).length();
    let far = (horizontal + half.xz()).length();
    let e0 = lo.y.atan2(if lo.y <= 0.0 { near } else { far }).to_degrees();
    let e1 = hi.y.atan2(if hi.y >= 0.0 { near } else { far }).to_degrees();
    let axis = &hologram.grid.azimuths;
    let gap = (a0 + 180.0).min(180.0 - a1);
    let mut azimuth = if gap <= GUARD { Span::new(axis, -180.0, 180.0) } else { Span::new(axis, a0, a1) };
    // At the cut a tiny sideways motion can change the span by a
    // whole grid. Give the return its own angular margin there.
    azimuth.hold_full = axis.len() > 1 && gap < 0.5 * (axis[1] - axis[0]).abs();
    (azimuth, Span::new(&hologram.grid.elevations, e0, e1))
}

/// Continuous coordinates in one clamped axis of an evenly spaced grid.
#[derive(Clone, Copy, Debug)]
pub(super) struct Span {
    lo: f32,
    hi: f32,
    n: usize,
    hold_full: bool,
}

impl Span {
    fn new(axis: &[f32], from: f32, to: f32) -> Self {
        let n = axis.len();
        if n == 1 {
            return Self { lo: 0.0, hi: 0.0, n, hold_full: false };
        }
        let step = axis[1] - axis[0];
        let place = |angle: f32| ((angle - axis[0]) / step).clamp(0.0, (n - 1) as f32);
        // Keep neighbours on degree boundaries despite the shader's
        // normalisation and asin rounding near a pole.
        let a = place(from - GUARD);
        let b = place(to + GUARD);
        Self { lo: a.min(b), hi: a.max(b), n, hold_full: false }
    }

    fn last(self) -> usize {
        (self.hi.floor() as usize + 1).min(self.n - 1)
    }

    pub(super) fn fits(self, start: usize, size: usize) -> bool {
        start <= self.lo.floor() as usize && self.last() < start + size
    }

    /// First view and size. Reserve the floor and its successor before
    /// comparing the continuous span with the remaining capacity.
    pub(super) fn window(self, requested: usize, current: usize) -> (usize, usize) {
        let size = requested.max(2).min(self.n);
        let capacity = size.saturating_sub(2) as f32;
        let span = self.hi - self.lo;
        let first = self.lo.floor() as usize;
        let end = self.last() + 1;
        let full = current == self.n;
        if end - first > size
            || (full && self.hold_full)
            || (size > 2 && span > capacity * if full { 0.5 } else { 1.0 })
        {
            return (0, self.n);
        }
        let centred = ((self.lo + self.hi - (size - 1) as f32) * 0.5).round() as usize;
        (centred.clamp(end.saturating_sub(size), first.min(self.n - size)), size)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::Framing;

    #[test]
    fn small_windows_recover_without_chatter_and_cover_both_neighbours() {
        let grid: Vec<f32> = (0..15).map(|i| i as f32).collect();
        for width in 3..=9 {
            let at = |span: f32, current| Span::new(&grid, 7.0 - span * 0.5, 7.0 + span * 0.5).window(width, current);
            let budget = (width - 2) as f32;
            assert_eq!(at(0.7 * budget, width).1, width);
            assert_eq!(at(1.1 * budget, width), (0, 15));
            assert_eq!(at(0.7 * budget, 15), (0, 15));
            assert_eq!(at(0.25 * budget, 15).1, width);
        }
        let odd = Span::new(&grid, 3.91, 6.68);
        assert!(odd.fits(3, 5));
        assert_eq!(odd.window(5, 5), (3, 5));
        assert_eq!(Span::new(&grid[..1], -90.0, 90.0).window(0, 1), (0, 1));
        assert_eq!(Span::new(&grid, 4.2, 4.5).window(1, 15), (4, 2));
        assert_eq!(Span::new(&grid, 4.1, 5.1).window(2, 2), (0, 15));
    }

    #[test]
    fn crossing_the_azimuth_cut_and_back_does_not_repeat_the_upload() {
        let mut h = Framing {
            centre: [0.0; 3],
            radius: 1.0,
            aspect: 1.0,
            grid: [-180.0, 180.0, 10.0, 0.0, 0.0, 1.0],
            at: [0.0; 7],
        }
        .hologram("");
        h.stand_depth = 0.0;
        h.stand.0 = Vec3::ZERO;
        let width =
            |x, current| footprint(&h, &GlobalTransform::IDENTITY, Vec3::new(x, 0.0, -20.0)).0.window(5, current).1;
        for side in [-1.0, 1.0] {
            assert_eq!(width(side * 1.1, 5), 5);
            assert_eq!(width(side * 1.01, 5), 37);
            assert_eq!(width(side * 0.9, 5), 37);
            assert_eq!(width(side * 1.1, 37), 37);
            assert_eq!(width(side * 3.0, 37), 5);
        }
    }

    #[test]
    fn the_four_views_of_each_sampled_ray_fit_even_at_the_cut_and_above_the_box() {
        let mut h = Framing {
            centre: [0.0; 3],
            radius: 2.0,
            aspect: 0.5,
            grid: [-180.0, 180.0, 10.0, -90.0, 90.0, 7.5],
            at: [0.0; 7],
        }
        .hologram("");
        h.stand = (Vec3::new(0.5, -0.5, 1.0), Vec2::new(2.0, 1.0));
        let check = |angle: f32, axis: &[f32], (start, width): (usize, usize)| {
            // Fragment floor and successor, independent of the bound.
            let f = ((angle - axis[0]) / (axis[1] - axis[0])).clamp(0.0, (axis.len() - 1) as f32);
            let i = f.floor() as usize;
            assert!(start <= i && (i + 1).min(axis.len() - 1) < start + width, "{f} outside {start}+{width}");
        };
        for depth in [0.0, 3.0] {
            h.stand_depth = depth;
            for yaw in [0.0, 0.9, -2.7] {
                let rotation = Quat::from_rotation_y(yaw);
                let scale = Vec3::new(2.0, 1.0, 0.75);
                let origin = Vec3::new(-8.0, 14.0, 6.0);
                let at = GlobalTransform::from(Transform { translation: origin, rotation, scale });
                for eye in [
                    Vec3::new(0.5, 0.0, -60.0),
                    Vec3::new(1.0, 20.0, 0.0),
                    Vec3::new(4.5, -28.0, 0.0),
                    Vec3::new(0.0, 18.0, 24.0),
                    Vec3::new(30.0, 0.0, 30.0),
                    Vec3::new(-90.0, 0.0, 80.0),
                    Vec3::new(0.0, 0.0, 160.0),
                ] {
                    let (a, e) = footprint(&h, &at, origin + rotation * eye);
                    let cols = a.window(5, 5);
                    let rows = e.window(3, 3);
                    for x in -5..=5 {
                        for y in -5..=5 {
                            for z in 0..=5 {
                                let point =
                                    h.stand.0 + Vec3::new(x as f32 * 0.4, y as f32 * 0.2, -depth * z as f32 * 0.2);
                                let d = (eye - point * scale).normalize();
                                check(d.x.atan2(d.z).to_degrees(), &h.grid.azimuths, cols);
                                check(d.y.asin().to_degrees(), &h.grid.elevations, rows);
                            }
                        }
                    }
                }
            }
        }
    }
}
