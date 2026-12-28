// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

use super::VisualLod;
use glam::{DVec3, Mat4, Vec3};

/// World-space bounds include every offered mesh. Error values enclose the
/// bidirectional geometric deviation from the primary mesh in metres.
pub struct VisualDetail {
    pub center: DVec3,
    pub half_extents: DVec3,
    pub levels: Vec<VisualLevel>,
}

pub struct VisualLevel {
    pub level: VisualLod,
    pub mesh: usize,
    pub triangles: usize,
    pub error_m: f64,
}

/// Projected surface deviation in physical pixels, relative to the primary
/// mesh. Keep independent history for each placement, camera and policy.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub enum DetailPolicy {
    /// Give successive simplifications room even when their bounds are close.
    #[default]
    Balanced,
    /// The original one-pixel switch and two-pixel return for inspection.
    Precise,
}

impl DetailPolicy {
    /// Maximum error when switching to this mesh and when retaining it.
    fn limits(self, level: VisualLod) -> (f64, f64) {
        match (self, level) {
            (_, VisualLod::High) => (0., 0.),
            (Self::Precise, _) => (1., 2.),
            (Self::Balanced, VisualLod::Medium) => (3., 4.),
            (Self::Balanced, VisualLod::Low) => (2., 2.5),
            (Self::Balanced, VisualLod::VeryLow) => (1.5, 2.25),
        }
    }

    /// Combine independent visible choices into a single geometry binding.
    /// Prefer the tighter geometric bound. If it would exceed the allowed
    /// pixel error in the other view, that view has the larger projection
    /// scale, so its own choice is safe in both views.
    pub fn shared(self, model: &VisualDetail, choices: [Option<(usize, DetailView)>; 2]) -> Option<usize> {
        let [Some(a), Some(b)] = choices else {
            return choices.into_iter().flatten().next().map(|(i, _)| i);
        };
        if a.0 == b.0 {
            return Some(a.0);
        }
        let before = |i: usize, j: usize| {
            let (x, y) = (&model.levels[i], &model.levels[j]);
            x.error_m.total_cmp(&y.error_m).then(x.triangles.cmp(&y.triangles)).then(i.cmp(&j)).is_lt()
        };
        let ((preferred, _), (other, view)) = if before(a.0, b.0) { (a, b) } else { (b, a) };
        let level = &model.levels[preferred];
        let fits = level.error_m == 0. || level.error_m * model.pixels_per_metre(view) <= self.limits(level.level).1;
        Some(if fits { preferred } else { other })
    }
}

#[derive(Clone, Copy)]
pub struct DetailView {
    pub eye: DVec3,
    pub forward: DVec3,
    pub focal_pixels: f64,
    pub near: f64,
}

impl DetailView {
    pub fn new(eye: DVec3, direction: DVec3, fov_y: f64, height_px: u32, near: f64) -> Option<Self> {
        if !eye.is_finite()
            || !(0.0..std::f64::consts::PI).contains(&fov_y)
            || fov_y == 0.0
            || height_px == 0
            || !near.is_finite()
            || near <= 0.0
        {
            return None;
        }
        Some(Self {
            eye,
            forward: direction.try_normalize()?,
            focal_pixels: f64::from(height_px) / (2. * (0.5 * fov_y).tan()),
            near,
        })
    }

    /// Maximum projected pixels per metre over a world-space axis-aligned box.
    pub fn pixels_per_metre(self, center: DVec3, half_extents: DVec3) -> f64 {
        let delta = center - self.eye;
        let depth = delta.dot(self.forward);
        let depth_extent = half_extents.dot(self.forward.abs());
        if depth + depth_extent < self.near {
            return 0.;
        }
        let near = depth - depth_extent;
        if near <= self.near {
            return f64::INFINITY;
        }
        let lateral = (delta - self.forward * depth).length() + half_extents.length();
        self.focal_pixels * (1. + (lateral / near).powi(2)).sqrt() / near
    }
}

/// Bounds the longest transformed unit vector, including nonuniform scale and shear.
pub fn maximum_stretch(transform: Mat4) -> f64 {
    let axes = [transform.x_axis, transform.y_axis, transform.z_axis].map(|v| v.truncate().as_dvec3());
    axes.iter().map(|a| axes.iter().map(|b| a.dot(*b).abs()).sum::<f64>()).fold(0., f64::max).sqrt()
}

impl VisualDetail {
    pub fn world_bounds(local_min: Vec3, local_max: Vec3, matrix: Mat4) -> (DVec3, DVec3) {
        let transform = matrix.as_dmat4();
        let half = (local_max.as_dvec3() - local_min.as_dvec3()) * 0.5;
        let center = transform.transform_point3(local_min.as_dvec3() + half);
        let extents = transform.x_axis.truncate().abs() * half.x
            + transform.y_axis.truncate().abs() * half.y
            + transform.z_axis.truncate().abs() * half.z;
        (center, extents)
    }

    pub fn pixels_per_metre(&self, view: DetailView) -> f64 {
        view.pixels_per_metre(self.center, self.half_extents)
    }

    /// Select from bounded visual meshes with the default camera policy.
    pub fn choose(&self, current: usize, view: DetailView) -> usize {
        self.choose_with(current, view, DetailPolicy::default())
    }

    /// Retain the previous mesh inside its hysteresis band. When it exceeds
    /// that band, choose the cheapest replacement within its own return limit.
    /// Level order in the file need not match triangle count or deviation.
    pub fn choose_with(&self, current: usize, view: DetailView, policy: DetailPolicy) -> usize {
        let scale = self.pixels_per_metre(view);
        let error = |l: &VisualLevel| if l.error_m == 0. { 0. } else { l.error_m * scale };
        let previous = &self.levels[current];
        let retain = error(previous) <= policy.limits(previous.level).1;
        let mut best = if retain { current } else { 0 };
        for (i, l) in self.levels.iter().enumerate() {
            if l.triangles >= self.levels[best].triangles {
                continue;
            }
            let (enter, hold) = policy.limits(l.level);
            let limit = if retain { enter } else { hold };
            if error(l) <= limit {
                best = i;
            }
        }
        best
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    fn object() -> VisualDetail {
        VisualDetail {
            center: DVec3::ZERO,
            half_extents: DVec3::ZERO,
            levels: vec![
                VisualLevel { level: VisualLod::High, mesh: 0, triangles: 120, error_m: 0. },
                VisualLevel { level: VisualLod::Low, mesh: 1, triangles: 8, error_m: 0.1 },
            ],
        }
    }
    fn camera(distance: f64, height: u32) -> DetailView {
        DetailView::new(DVec3::Z * distance, -DVec3::Z, std::f64::consts::FRAC_PI_2, height, 0.1).unwrap()
    }
    #[test]
    fn near_equal_errors_keep_each_band_and_ignore_file_order() {
        let mut model = object();
        model.levels.push(VisualLevel { level: VisualLod::Medium, mesh: 2, triangles: 24, error_m: 0.098 });
        model.levels.push(VisualLevel { level: VisualLod::VeryLow, mesh: 3, triangles: 4, error_m: 0.102 });
        for reverse in [false, true] {
            if reverse {
                model.levels[1..].reverse();
            }
            let mut active = 0;
            use VisualLod::{High, Low, Medium, VeryLow};
            for (metres, wanted) in [
                (10., High),
                (18., Medium),
                (26., Low),
                (36., VeryLow),
                (24., VeryLow),
                (21., Low),
                (18., Medium),
                (11., High),
            ] {
                let view = camera(metres, 1000);
                active = model.choose(active, view);
                assert_eq!(model.levels[active].level, wanted);
                assert_eq!(model.choose(active, view), active);
            }
        }
    }

    #[test]
    fn different_view_limits_can_overrule_a_tighter_world_error() {
        let mut model = object();
        model.levels[1].error_m = 0.09;
        model.levels.push(VisualLevel { level: VisualLod::Medium, mesh: 2, triangles: 24, error_m: 0.1 });
        let [near, far] = [17., 30.].map(|d| {
            let view = camera(d, 1000);
            Some((model.choose(0, view), view))
        });
        assert_eq!(near.unwrap().0, 2);
        assert_eq!(far.unwrap().0, 1);
        for demands in [[near, far], [far, near]] {
            assert_eq!(DetailPolicy::Balanced.shared(&model, demands), Some(2));
        }
    }

    #[test]
    fn cut_depends_on_pixels_history_and_near_plane() {
        let mut model = object();
        assert_eq!(model.choose_with(0, camera(40., 1000), DetailPolicy::Precise), 0);
        assert_eq!(model.choose_with(1, camera(40., 1000), DetailPolicy::Precise), 1);
        assert_eq!(model.choose_with(0, camera(60., 1000), DetailPolicy::Precise), 1);
        assert_eq!(model.choose_with(1, camera(20., 1000), DetailPolicy::Precise), 0);
        assert_eq!(model.choose_with(0, camera(60., 2000), DetailPolicy::Precise), 0);
        assert_eq!(model.choose(0, camera(22., 1000)), 0);
        assert_eq!(model.choose(1, camera(22., 1000)), 1);
        assert_eq!(model.choose(0, camera(30., 1000)), 1);
        assert_eq!(model.choose(1, camera(19., 1000)), 0);
        assert_eq!(model.choose(0, camera(30., 2000)), 0);
        model.half_extents = DVec3::splat(2.);
        assert_eq!(model.choose(1, camera(2., 1000)), 0);
        model.levels[1].error_m = 0.;
        assert_eq!(model.choose(0, camera(2., 1000)), 1);
    }
    #[test]
    fn projected_offset_on_a_sheared_piece_stays_inside_the_bound() {
        let mut m = Mat4::from_scale(Vec3::new(2., 3., 4.));
        m.y_axis.x = 1.5;
        let (center, half_extents) = VisualDetail::world_bounds(Vec3::splat(-1.), Vec3::splat(1.), m);
        let model = VisualDetail { center, half_extents, levels: vec![] };
        let eye = DVec3::new(10., 2., 20.);
        let view = DetailView::new(eye, -DVec3::Z, 1., 720, 0.1).unwrap();
        let screen = |p: DVec3| (p - eye).truncate() * view.focal_pixels / (eye.z - p.z);
        for p in [DVec3::ONE, DVec3::NEG_ONE, DVec3::Y] {
            for q in [DVec3::X, DVec3::Y, DVec3::Z, -DVec3::Y] {
                let a = m.as_dmat4().transform_point3(p);
                let b = m.as_dmat4().transform_point3(p * 0.9 + q * 0.1);
                let local_error = p.distance(p * 0.9 + q * 0.1);
                assert!(
                    screen(a).distance(screen(b))
                        <= local_error * maximum_stretch(m) * model.pixels_per_metre(view) + 1e-10
                );
            }
        }
    }
}
