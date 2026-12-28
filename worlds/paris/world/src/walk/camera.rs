// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

//! Presentation-only sphere casts for walking and vehicle cameras, in world metres.
use bevy::math::Vec3;
use rapier3d::{
    parry::query::{ShapeCastOptions, cast_shapes},
    prelude::{Ball, Pose, SharedShape, Vector},
};

pub const RADIUS: f32 = 0.20;
const SKIN: f32 = 0.001;

pub fn near_plane(vertical_fov: f32, aspect: f32) -> f32 {
    0.05_f32.min(RADIUS / 1_f32.hypot((vertical_fov * 0.5).tan() * 1_f32.hypot(aspect)))
}

pub struct Surface(SharedShape);

pub struct Hit {
    pub fraction: f32,
    normal: Vec3,
}

impl Surface {
    pub fn new(points: Vec<Vec3>, indices: Vec<[u32; 3]>) -> Result<Self, String> {
        if points.is_empty()
            || indices.is_empty()
            || points.iter().any(|v| !v.is_finite())
            || indices.iter().flatten().any(|&i| i as usize >= points.len())
        {
            return Err("invalid camera surface".into());
        }
        let vertices = points.into_iter().map(|p| Vector::from_array(p.to_array())).collect();
        SharedShape::trimesh(vertices, indices).map(Self).map_err(|e| e.to_string())
    }

    pub fn cast(&self, from: Vec3, to: Vec3) -> Option<Hit> {
        let start = Pose::from_translation(Vector::from_array(from.to_array()));
        let velocity = Vector::from_array((to - from).to_array());
        let options = ShapeCastOptions { max_time_of_impact: 1., stop_at_penetration: false, ..Default::default() };
        let hit =
            cast_shapes(&Pose::IDENTITY, Vector::ZERO, self.0.as_ref(), &start, velocity, &Ball::new(RADIUS), options)
                .expect("triangle mesh against a ball")?;
        Some(Hit { fraction: hit.time_of_impact, normal: Vec3::from_array(hit.normal1.to_array()) })
    }
}

fn sweep(from: Vec3, to: Vec3, slide: bool, cast: &mut impl FnMut(Vec3, Vec3) -> Option<Hit>) -> Vec3 {
    let delta = to - from;
    if delta.length_squared() < 1e-12 {
        return to;
    }
    let Some(hit) = cast(from, to) else { return to };
    let shorten = |v: Vec3, h: &Hit| from + v * (h.fraction - SKIN / v.length()).clamp(0., 1.);
    let direct = shorten(delta, &hit);
    if !slide {
        return direct;
    }
    // Sweep one straight alternative from the original eye. A bent slide
    // could leave a wall between two consecutive displayed samples.
    let tangent = delta - hit.normal * delta.dot(hit.normal);
    if tangent.length_squared() < 1e-12 {
        return direct;
    }
    let end = from + tangent;
    let alternative = cast(from, end).map_or(end, |h| shorten(tangent, &h));
    if alternative.distance_squared(to) < direct.distance_squared(to) { alternative } else { direct }
}

#[derive(Default)]
pub struct Rig {
    previous: Option<(Vec3, Vec3)>,
}

impl Rig {
    /// A zero-length arm is first person. Heading is zero facing -Z.
    pub fn sample(
        &mut self,
        eye: Vec3,
        heading: f32,
        pitch: f32,
        follow: bool,
        dt: f32,
        mut cast: impl FnMut(Vec3, Vec3) -> Option<Hit>,
    ) -> Vec3 {
        let mut target = eye;
        if follow {
            let reach = 2.2 * pitch.cos();
            let offset = Vec3::new(reach * heading.sin(), 0.35 - 2.2 * pitch.sin(), reach * heading.cos());
            target = sweep(eye, eye + offset, false, &mut cast);
            if let Some((last, anchor)) = self.previous {
                let dt = dt.max(0.);
                let gap = last.distance(target);
                // Keep up with running even when the walker exceeds 2.8 m/s.
                let approach = (1.25 * anchor.distance(eye)).clamp(2.8 * dt, 5. * dt);
                let alpha = (-(-12. * dt).exp_m1()).min(approach / gap.max(1e-9));
                target = sweep(eye, last.lerp(target, alpha), false, &mut cast);
            }
        }
        let result = self.previous.map_or(target, |(last, _)| sweep(last, target, true, &mut cast));
        self.previous = Some((result, eye));
        result
    }
}

/// Select a clear side once, then retain it throughout one rise.
#[derive(Default)]
pub struct RecoveryRig {
    selected: Option<(f32, Rig)>,
}

impl RecoveryRig {
    pub const PITCH: f32 = -0.26;
    pub const MIN_DISTANCE: f32 = 1.5;

    pub fn sample(
        &mut self,
        focus: Vec3,
        heading: f32,
        dt: f32,
        mut cast: impl FnMut(Vec3, Vec3) -> Option<Hit>,
    ) -> Vec3 {
        if let Some((yaw, rig)) = &mut self.selected {
            return rig.sample(focus, *yaw, Self::PITCH, true, dt, cast);
        }
        let mut best = focus;
        for turns in [0., 1., -1., 2.] {
            let yaw = heading + turns * std::f32::consts::FRAC_PI_2;
            let mut rig = Rig::default();
            let eye = rig.sample(focus, yaw, Self::PITCH, true, dt, &mut cast);
            if self.selected.is_none() || eye.distance_squared(focus) > best.distance_squared(focus) {
                best = eye;
                self.selected = Some((yaw, rig));
            }
            if best.distance(focus) >= Self::MIN_DISTANCE {
                break;
            }
        }
        best
    }
}

/// Presentation of a regional vehicle, with local +Z forward.
#[derive(Default)]
pub struct RideRig {
    chassis: Option<(u64, Vec3, bevy::math::Quat)>,
    previous: Option<(bool, Vec3)>,
}

pub struct RideView {
    pub center: Vec3,
    pub orientation: bevy::math::Quat,
    pub eye: Vec3,
    pub direction: Vec3,
}

impl RideRig {
    pub fn sample(
        &mut self,
        id: u64,
        center: Vec3,
        orientation: bevy::math::Quat,
        follow: bool,
        dt: f32,
        mut cast: impl FnMut(Vec3, Vec3) -> Option<Hit>,
    ) -> Option<RideView> {
        if !center.is_finite() || !orientation.is_finite() || (orientation.length() - 1.).abs() > 0.001 {
            *self = Self::default();
            return None;
        }
        let orientation = orientation.normalize();
        let dt = dt.max(0.);
        let (center, orientation) = match self.chassis {
            Some((actor, p, q)) if actor == id && p.distance(center) <= 12. => {
                let t = -(-24. * dt).exp_m1();
                (p.lerp(center, t), q.slerp(orientation, t).normalize())
            }
            _ => {
                self.previous = None;
                (center, orientation)
            }
        };
        self.chassis = Some((id, center, orientation));
        let forward = orientation * Vec3::Z;
        let anchor = center + Vec3::Y * 0.78;
        let previous = self.previous.filter(|(mode, _)| *mode == follow);
        let mut eye = anchor;
        if follow {
            eye = sweep(anchor, anchor - forward * 5.4 + Vec3::Y * 1.55, false, &mut cast);
            if let Some((_, last)) = previous {
                eye = sweep(anchor, last.lerp(eye, -(-12. * dt).exp_m1()), false, &mut cast);
            }
        }
        if let Some((_, last)) = previous {
            eye = sweep(last, eye, true, &mut cast);
        }
        self.previous = Some((follow, eye));
        let direction = if follow {
            (anchor + forward * 2.4 - eye).try_normalize().unwrap_or(forward)
        } else {
            let pitch = forward.y.clamp(-1., 1.).asin() - 0.055;
            forward.with_y(0.).try_normalize().unwrap_or(Vec3::Z) * pitch.cos() + Vec3::Y * pitch.sin()
        };
        Some(RideView { center, orientation, eye, direction })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    fn wall() -> Surface {
        Surface::new(
            vec![Vec3::new(-8., -8., 0.), Vec3::new(8., -8., 0.), Vec3::new(8., 8., 0.), Vec3::new(-8., 8., 0.)],
            vec![[0, 1, 2], [0, 2, 3]],
        )
        .unwrap()
    }

    #[test]
    fn cuts_both_sides_and_can_retreat() {
        let panel = wall();
        for sign in [1., -1.] {
            let mut rig = Rig::default();
            let mut sample =
                |z| rig.sample(Vec3::new(1., 0., sign * z), 0., 0., false, 1. / 60., |p, q| panel.cast(p, q));
            assert_eq!(sample(2.).z, 2. * sign);
            let stop = sample(-2.);
            assert!((stop.z * sign - 0.201).abs() < 0.002, "{stop:?}");
            assert_eq!(sample(1.).z, sign);
        }
    }

    #[test]
    fn arm_and_turn_are_bounded() {
        let surface = wall();
        let mut rig = Rig::default();
        let mut previous = Vec3::ZERO;
        for i in 0..120 {
            let yaw = if i == 0 { 0. } else { std::f32::consts::PI };
            let eye = rig.sample(Vec3::NEG_Z, yaw, 0., true, 1. / 60., |p, q| surface.cast(p, q));
            assert!(eye.z <= -0.199);
            if i == 0 {
                assert!(eye.z > -0.205);
            } else {
                assert!(eye.distance(previous) < 0.047);
            }
            previous = eye;
        }
        assert!(previous.z < -3.19);
    }

    #[test]
    fn keeps_up_with_running_without_jumping_after_a_correction() {
        let mut rig = Rig::default();
        for tick in 0..600 {
            let at = Vec3::NEG_Z * (tick as f32 * 4. / 60.);
            let eye = rig.sample(at, 0., 0., true, 1. / 60., |_, _| None);
            assert!((eye.z - at.z - 2.2).abs() < 0.31);
        }
        let last = rig.previous.unwrap().0;
        let corrected = rig.sample(Vec3::NEG_Z * 70., 0., 0., true, 1. / 60., |_, _| None);
        assert!(corrected.distance(last) < 0.084);
    }

    #[test]
    fn encloses_wide_near_corners() {
        for aspect in [1., 16. / 9., 4., 8.] {
            let fov = 100_f32.to_radians();
            let near = near_plane(fov, aspect);
            let y = near * (fov * 0.5).tan();
            assert!(Vec3::new(aspect * y, y, near).length() <= RADIUS + 1e-6);
        }
    }

    #[test]
    fn ride_checks_arm_and_chord_then_resets_on_replacement() {
        use bevy::math::Quat;
        let surface = wall();
        let mut rig = RideRig::default();
        let mut sample =
            |id, z, follow| rig.sample(id, Vec3::Z * z, Quat::IDENTITY, follow, 1., |p, q| surface.cast(p, q)).unwrap();
        let chase = sample(1, 3., true);
        assert!((chase.eye.z - RADIUS).abs() < 0.002);
        assert!(chase.direction.z > 0.9);
        assert_eq!(sample(1, 3., false).eye.z, 3.);
        assert!((sample(1, -3., false).eye.z - RADIUS).abs() < 0.002);
        assert_eq!(sample(2, -3., false).eye.z, -3.);
        assert!(rig.sample(2, Vec3::NAN, Quat::IDENTITY, false, 1., |_, _| None).is_none());
        assert_eq!(rig.sample(2, Vec3::Z, Quat::IDENTITY, false, 0., |_, _| None).unwrap().eye.z, 1.);
    }
}
