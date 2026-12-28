// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

//! Grounded recovery for the city pilot's fifteen-part human.
use super::{DriverInput, Posture, RoadImpact, RoadVehicle, VehicleState};
use crate::walk::{RADIUS, Walk};
use bevy::math::{Quat, Vec2, Vec3, Vec3Swizzles};
use osage_dynamics::{BodyTransform, Part};
use rapier3d::{
    math::Pose as Frame,
    parry::bounding_volume::{Aabb, BoundingVolume},
    prelude::{Capsule, QueryFilter, Ray, Vector},
};

pub mod quadruped;

const REST: u8 = 30;
pub(super) const RISE: usize = 120;
const COOLDOWN: usize = 30;
const SEARCH_M: f32 = 0.6;
pub(super) const NAMES: [&str; 15] = [
    "pelvis",
    "spine_01",
    "Head",
    "upperarm_l",
    "lowerarm_l",
    "hand_l",
    "thigh_l",
    "calf_l",
    "foot_l",
    "upperarm_r",
    "lowerarm_r",
    "hand_r",
    "thigh_r",
    "calf_r",
    "foot_r",
];

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Clip {
    FaceUp,
    FaceDown,
}

/// The host reserves the destination through the rise and cooldown.
#[derive(Clone, Copy, Debug)]
pub struct Landing {
    pub feet_m: [f32; 3],
    pub radius_m: f32,
    pub clip: Clip,
    /// Rotation from the human profile's +Z forward direction.
    pub yaw_rad: f32,
}

/// Deepest gate reached by the authored alternatives, or the winning track.
#[derive(Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Debug)]
pub enum MotionChoice {
    NoLibrary,
    Orientation,
    Distance,
    Trajectory,
    Landing,
    Wall,
    Chassis,
    Reservation,
    Blended { track: usize, mirrored: bool, tick: usize },
    Accepted { track: usize, mirrored: bool },
}

/// Solved frame zero followed by a 60 Hz rise. The vehicle remains on
/// its original road clock after detaching the passive bodies.
pub struct Recovery<L = Landing> {
    car: RoadVehicle,
    landing: L,
    frames: Vec<Vec<BodyTransform>>,
    elapsed: usize,
    choice: MotionChoice,
}

impl<L: Copy> Recovery<L> {
    #[cfg(feature = "road-animation")]
    pub(super) fn phase(&self) -> f32 {
        if self.animated() { (self.elapsed - RISE) as f32 / COOLDOWN as f32 } else { self.elapsed as f32 / RISE as f32 }
    }

    /// True when the accepted path follows a matched one-shot animation.
    pub fn matched(&self) -> bool {
        matches!(self.choice, MotionChoice::Accepted { .. } | MotionChoice::Blended { .. })
    }

    pub fn motion_choice(&self) -> MotionChoice {
        self.choice
    }

    pub fn landing(&self) -> L {
        self.landing
    }
    pub fn parts(&self) -> &[BodyTransform] {
        &self.frames[self.elapsed.min(RISE)]
    }
    pub fn chassis(&self) -> VehicleState {
        self.car.state()
    }
    pub fn animated(&self) -> bool {
        self.elapsed >= RISE
    }
    pub fn can_reactivate(&self) -> bool {
        self.elapsed >= RISE + COOLDOWN
    }

    pub fn step(&mut self, input: DriverInput) {
        self.car.step(input);
        self.elapsed = (self.elapsed + 1).min(RISE + COOLDOWN);
    }

    /// Keep ownership during cooldown so another impact cannot start early.
    pub fn finish(self) -> Result<(RoadVehicle, L), Box<Self>> {
        if self.can_reactivate() { Ok((self.car, self.landing)) } else { Err(Box::new(self)) }
    }
}

impl RoadImpact {
    pub(super) fn quiet_on_road(&self) -> bool {
        let sim = &self.car.sim;
        let mut supported = false;
        for &(body, collider) in self.actor.parts() {
            let b = &sim.bodies[body];
            if !(b.linvel().length() <= 0.05 && b.angvel().length() <= 0.25) {
                return false;
            }
            for pair in sim.contact_pairs_with(collider).filter(|p| p.has_any_active_contact()) {
                let first = pair.collider1 == self.car.road;
                if !first && pair.collider2 != self.car.road {
                    return false;
                }
                supported |= pair.solver_manifolds().iter().any(|m| {
                    let up = if first { m.data.normal.y } else { -m.data.normal.y };
                    up > 0.9
                        && m.data
                            .solver_contacts
                            .iter()
                            .any(|c| m.points[c.contact_indices()[0] as usize].data.impulse > 0.)
                });
            }
        }
        supported
    }

    pub fn rested(&self) -> bool {
        self.posture() == Posture::Free && self.resting_ticks >= REST
    }

    /// Try the pelvis projection, then nearby connected cell centres in
    /// distance order. A refusal retains the entire physical scene for retry.
    /// The caller checks other occupants and reserves the selected space.
    pub fn try_recover(self, walk: &Walk, mut reserve: impl FnMut(Landing) -> bool) -> Result<Recovery, Box<Self>> {
        if !self.rested()
            || self.rig.len() != NAMES.len()
            || !self.rig.iter().zip(NAMES).all(|(p, name)| p.name == name)
        {
            return Err(Box::new(self));
        }
        let start: Vec<_> =
            self.parts().map(|p| BodyTransform { center_m: p.center, rotation_xyzw: p.rotation_xyzw }).collect();
        let pelvis = Vec3::from_array(start[0].center_m);
        let torso = Quat::from_array(start[1].rotation_xyzw) * self.rig[1].rotation.inverse();
        let facing = torso * Vec3::Z;
        let clip = if facing.y >= 0. { Clip::FaceUp } else { Clip::FaceDown };
        let spine = torso * Vec3::Y;
        let forward = if facing.y.abs() < 0.5 {
            facing
        } else if clip == Clip::FaceUp {
            -spine
        } else {
            spine
        };
        let yaw_rad = forward.x.atan2(forward.z);
        let centre = pelvis.xz();
        #[cfg(not(feature = "road-animation"))]
        let choice = MotionChoice::NoLibrary;
        #[cfg(feature = "road-animation")]
        let mut choice = if self.recovery.is_empty() { MotionChoice::NoLibrary } else { MotionChoice::Orientation };
        #[cfg(feature = "road-animation")]
        for (index, entry) in super::animation::matching::ranked(&self.recovery, &start) {
            if entry.rms_m > super::animation::matching::MAX_RMS_M {
                choice = choice.max(MotionChoice::Distance);
                break;
            }
            let Some((point, heading, frames)) = self.recovery[index].path(entry, &start, None, walk) else {
                choice = choice.max(MotionChoice::Trajectory);
                continue;
            };
            if point.xz().distance(centre) > SEARCH_M || !self.can_land(walk, pelvis, point) {
                choice = choice.max(MotionChoice::Landing);
                continue;
            }
            if !self.clear_of_walls(&frames) {
                choice = choice.max(MotionChoice::Wall);
                continue;
            }
            if !self.clear_of_chassis(&frames) {
                choice = choice.max(MotionChoice::Chassis);
                continue;
            }
            let landing = Landing { feet_m: point.to_array(), radius_m: walk.radius, clip, yaw_rad: heading };
            if reserve(landing) {
                let accepted = MotionChoice::Accepted { track: index, mirrored: entry.mirrored };
                return Ok(self.begin_rise(landing, frames, accepted));
            }
            choice = MotionChoice::Reservation;
        }
        let mut points = vec![centre];
        points.extend(walk.places_near(centre, SEARCH_M).map(|p| p.xz()));
        points.sort_by(|a, b| a.distance_squared(centre).total_cmp(&b.distance_squared(centre)));
        points.dedup();
        // Favour a place where the pelvis can stay put during the tuck.
        // The same path, support, wall and reservation tests apply to it.
        let plant = tuck_offset(&self.rig, clip, yaw_rad);
        let preferred = centre + plant;
        if preferred.distance(centre) <= SEARCH_M && !points.contains(&preferred) {
            points.insert(0, preferred);
        }
        for point in points {
            let Some(y) = walk.ground(point) else { continue };
            let feet = Vec3::new(point.x, y, point.y);
            if !self.can_land(walk, pelvis, feet) {
                continue;
            }
            let landing = Landing { feet_m: feet.to_array(), radius_m: walk.radius, clip, yaw_rad };
            let Some(frames) = rise(&self.rig, &start, landing, plant) else { continue };
            #[cfg(feature = "road-animation")]
            if point == preferred && choice == MotionChoice::Distance {
                use super::animation::matching::{MAX_RMS_M, ranked};
                let mut options = Vec::new();
                for tick in [12, 24, 36, 48] {
                    for (index, entry) in ranked(&self.recovery, &frames[tick]) {
                        if entry.rms_m <= MAX_RMS_M {
                            options.push((tick, index, entry));
                        }
                    }
                }
                options.sort_by(|a, b| a.2.rms_m.total_cmp(&b.2.rms_m));
                for (tick, index, entry) in options {
                    let Some((goal, heading, path)) =
                        self.recovery[index].path(entry, &frames[tick], Some((&frames, tick)), walk)
                    else {
                        continue;
                    };
                    if goal.xz().distance(centre) > SEARCH_M
                        || !self.can_land(walk, pelvis, goal)
                        || !self.clear_of_walls(&path)
                        || !self.clear_of_chassis(&path)
                    {
                        continue;
                    }
                    let target = Landing { feet_m: goal.to_array(), radius_m: walk.radius, clip, yaw_rad: heading };
                    if reserve(target) {
                        let selected = MotionChoice::Blended { track: index, mirrored: entry.mirrored, tick };
                        return Ok(self.begin_rise(target, path, selected));
                    }
                }
            }
            if !self.clear_of_walls(&frames) || !self.clear_of_chassis(&frames) || !reserve(landing) {
                continue;
            }
            return Ok(self.begin_rise(landing, frames, choice));
        }
        Err(Box::new(self))
    }

    fn can_land(&self, walk: &Walk, pelvis: Vec3, feet: Vec3) -> bool {
        (0.05..=0.65).contains(&(pelvis.y - feet.y))
            && walk.recovery_path(Vec3::new(pelvis.x, feet.y, pelvis.z), feet)
            && self.standing_space(feet, walk.radius)
    }

    fn begin_rise<L>(mut self, landing: L, frames: Vec<Vec<BodyTransform>>, choice: MotionChoice) -> Recovery<L> {
        for &(id, _) in self.actor.parts() {
            self.car.sim.remove_body(id);
        }
        self.car.sim.integration_parameters = self.road_params;
        Recovery { car: self.car, landing, frames, elapsed: 0, choice }
    }

    fn clear_of_chassis(&self, frames: &[Vec<BodyTransform>]) -> bool {
        self.car.chassis_clear(frames, &self.rig, 0, COOLDOWN, |i| &self.car.sim.colliders[self.actor.parts()[i].1])
    }

    fn clear_of_walls(&self, frames: &[Vec<BodyTransform>]) -> bool {
        let walls = &self.car.walls;
        let use_bounds =
            walls.len() > 1 || walls.first().is_some_and(|&h| self.car.sim.colliders[h].shape().as_trimesh().is_some());
        self.check_intervals(frames, use_bounds.then(|| rise_bounds(frames, &self.rig)), true)
    }

    fn check_intervals(&self, frames: &[Vec<BodyTransform>], envelope: Option<Aabb>, triangles: bool) -> bool {
        for &handle in &self.car.walls {
            let wall = &self.car.sim.colliders[handle];
            let bounds = wall.compute_aabb();
            if envelope.as_ref().is_some_and(|rise| !rise.intersects(&bounds) || (triangles && misses_mesh(rise, wall)))
            {
                continue;
            }
            for pair in frames.windows(2) {
                for (i, &(_, collider)) in self.actor.parts().iter().enumerate() {
                    let a = pair[0][i];
                    let b = pair[1][i];
                    let part = &self.rig[i];
                    if outside_wall(a, b, part.half_segment + part.radius, &bounds) {
                        continue;
                    }
                    if !sweep_clear(a, b, &self.car.sim.colliders[collider], wall) {
                        return false;
                    }
                }
            }
        }
        true
    }

    fn standing_space(&self, feet: Vec3, radius: f32) -> bool {
        if !(RADIUS..0.9).contains(&radius) {
            return false;
        }
        let sim = &self.car.sim;
        // Match the walk grid to the actual triangle surface at the centre
        // and across the footprint, rejecting ledges and wrong levels.
        for offset in [Vec2::ZERO, Vec2::X, Vec2::NEG_X, Vec2::Y, Vec2::NEG_Y] {
            let origin = feet + Vec3::new(offset.x * radius, 0.1, offset.y * radius);
            let ray = Ray::new(Vector::from_array(origin.to_array()), Vector::NEG_Y);
            let Some((id, hit)) = sim.cast_ray_and_get_normal(&ray, 0.2, true, QueryFilter::only_fixed()) else {
                return false;
            };
            if id != self.car.road || hit.normal.y < 0.99 || (hit.time_of_impact - 0.1).abs() > 0.005 {
                return false;
            }
        }
        let shape = Capsule::new_y(0.9 - radius, radius);
        let pose = Frame::translation(feet.x, feet.y + 0.91, feet.z);
        let other = |h, _: &rapier3d::prelude::Collider| !self.actor.parts().iter().any(|&(_, c)| c == h);
        sim.intersect_shape(pose, &shape, QueryFilter::default().predicate(&other)).next().is_none()
    }
}

// Building vertices are in world space. A transformed wall keeps the
// ordinary interval path because the mesh hierarchy uses local bounds.
fn misses_mesh(rise: &Aabb, wall: &rapier3d::prelude::Collider) -> bool {
    *wall.position() == Frame::IDENTITY
        && wall.shape().as_trimesh().is_some_and(|mesh| mesh.bvh().intersect_aabb(rise).next().is_none())
}

// The centre moves linearly between samples. A sphere around each
// endpoint covers the capsule in any orientation at that centre.
fn rise_bounds(frames: &[Vec<BodyTransform>], rig: &[Part]) -> Aabb {
    let mut bounds = Aabb::new_invalid();
    for frame in frames {
        for (pose, part) in frame.iter().zip(rig) {
            let center = Vec3::from_array(pose.center_m);
            let extent = Vec3::splat(part.half_segment + part.radius);
            bounds.mins = bounds.mins.min(center - extent);
            bounds.maxs = bounds.maxs.max(center + extent);
        }
    }
    bounds
}

// The segment expanded by a bounding sphere covers every rotation.
fn outside_wall(a: BodyTransform, b: BodyTransform, radius: f32, bounds: &Aabb) -> bool {
    let from = Vec3::from_array(a.center_m);
    let to = Vec3::from_array(b.center_m);
    let extent = Vec3::splat(radius);
    (from.min(to) - extent).cmpgt(bounds.maxs).any() || (from.max(to) + extent).cmplt(bounds.mins).any()
}

fn sweep_clear(
    a: BodyTransform,
    b: BodyTransform,
    limb: &rapier3d::prelude::Collider,
    wall: &rapier3d::prelude::Collider,
) -> bool {
    let fixed = NonlinearRigidMotion::new(*wall.position(), Vec3::ZERO, Vec3::ZERO, Vec3::ZERO);
    moving_clear(a, b, limb, wall, &fixed)
}

use rapier3d::{
    parry::query::{NonlinearRigidMotion, cast_shapes_nonlinear},
    prelude::Collider,
};

fn moving_clear(
    a: BodyTransform,
    b: BodyTransform,
    limb: &Collider,
    obstacle: &Collider,
    other: &NonlinearRigidMotion,
) -> bool {
    let from = Vec3::from_array(a.center_m);
    let rotation = Quat::from_array(a.rotation_xyzw);
    let delta = Quat::from_array(b.rotation_xyzw) * rotation.inverse();
    let shortest = if delta.w < 0. { -delta } else { delta };
    let motion = NonlinearRigidMotion::new(
        Frame::from_parts(from, rotation),
        Vec3::ZERO,
        Vec3::from_array(b.center_m) - from,
        shortest.to_scaled_axis(),
    );
    matches!(cast_shapes_nonlinear(&motion, limb.shape(), other, obstacle.shape(), 0., 1., true), Ok(None))
}

impl RoadVehicle {
    // All velocities are per public tick so both shapes use [0,1] for
    // each cast. Continue testing the final pose throughout cooldown.
    fn chassis_clear<'a>(
        &self,
        frames: &[Vec<BodyTransform>],
        rig: &[Part],
        offset: usize,
        hold: usize,
        limb: impl Fn(usize) -> &'a Collider,
    ) -> bool {
        use crate::road_vehicle::{STEP_SECONDS, chassis_vertices};
        let body = &self.sim.bodies[self.chassis];
        let hull = &self.sim.colliders[body.colliders()[0]];
        let com = body.local_center_of_mass();
        let motion = NonlinearRigidMotion::new(
            *body.position(),
            com,
            body.linvel() * STEP_SECONDS,
            body.angvel() * STEP_SECONDS,
        );
        if !motion.linvel.is_finite() || !motion.angvel.is_finite() {
            return false;
        }
        let radius = chassis_vertices().map(|p| Vec3::from_array(p).distance(com)).fold(0., f32::max);
        // A vertex moves by at most its arc length in one interval.
        let pad = Vec3::splat(radius * motion.angvel.length().min(2.) + 0.00001);
        let last = frames.len() - 1;
        for tick in 0..last + hold {
            let start = motion.position_at_time((offset + tick) as f32);
            let mut bounds = hull.shape().compute_aabb(&start);
            bounds.mins += motion.linvel.min(Vec3::ZERO) - pad;
            bounds.maxs += motion.linvel.max(Vec3::ZERO) + pad;
            let other = NonlinearRigidMotion { start, ..motion };
            for (i, p) in rig.iter().enumerate() {
                let a = frames[tick.min(last)][i];
                let b = frames[(tick + 1).min(last)][i];
                if !outside_wall(a, b, p.half_segment + p.radius, &bounds) && !moving_clear(a, b, limb(i), hull, &other)
                {
                    return false;
                }
            }
        }
        true
    }
}

fn smooth(t: f32) -> f32 {
    t * t * (3. - 2. * t)
}

// Local changes from bind. Sit up from the back or push off from the
// front, bring the feet underneath, then extend the knees to standing.
fn key(clip: Clip, stage: usize, i: usize) -> Quat {
    let sign = if i < 9 { 1. } else { -1. };
    let side = if i >= 9 { i - 6 } else { i };
    let x = |degrees: f32| Quat::from_rotation_x(degrees.to_radians());
    let z = |degrees: f32| Quat::from_rotation_z(sign * degrees.to_radians());
    let y = |degrees: f32| Quat::from_rotation_y(sign * degrees.to_radians());
    if stage == 3 {
        return if side == 3 { z(-82.) } else { Quat::IDENTITY };
    }
    if stage == 1 && clip == Clip::FaceDown {
        return match side {
            0 => x(64.),
            1 => x(-18.),
            2 => x(-25.),
            3 => y(-54.) * z(-50.),
            4 => y(-38.),
            6 => x(-50.),
            7 => x(125.),
            8 => x(-30.),
            _ => Quat::IDENTITY,
        };
    }
    // Reach ahead while sitting up. The leg pitches sum to -1 degree
    // before the separate heel roll. Keep the same pitch as the pelvis tips forward.
    if stage == 1 {
        return match side {
            0 => x(-58.5),
            1 => x(29.),
            2 => x(35.),
            3 => y(-75.) * z(-15.),
            4 => y(-20.),
            6 => x(-90.),
            7 => x(125.),
            8 => x(22.5),
            _ => Quat::IDENTITY,
        };
    }
    match side {
        0 => x(15.),
        1 => x(24.),
        2 => x(-18.),
        3 => y(-50.) * z(-42.),
        4 => y(-25.),
        6 => x(-89.),
        7 => x(112.),
        8 => x(-38.),
        _ => Quat::IDENTITY,
    }
}

// Finish tucking only after the prone hand plant. Both the reservation
// and the transfer must use the final pose at tick 48.
fn tuck_pitch(clip: Clip, i: usize) -> f32 {
    if clip != Clip::FaceDown {
        return 0.;
    }
    let degrees: f32 = match i {
        0 => -2.,
        6 | 12 => -29.,
        8 | 14 => -10.,
        _ => 0.,
    };
    degrees.to_radians()
}

fn tucked(clip: Clip, i: usize) -> Quat {
    key(clip, 1, i) * Quat::from_rotation_x(tuck_pitch(clip, i))
}

// Lower the heel as the seated feet approach the road. Roll back
// onto the toes before the crouch reaches the ankle pitch stop.
fn roll_heel(clip: Clip, i: usize, tick: usize, local: Quat) -> Quat {
    if clip != Clip::FaceUp || !matches!(i, 8 | 14) || !(31..82).contains(&tick) {
        return local;
    }
    let weight = match tick {
        31..48 => smooth((tick - 30) as f32 / 18.),
        48..=66 => 1.,
        _ => smooth((82 - tick) as f32 / 16.),
    };
    local * Quat::from_rotation_x(-9_f32.to_radians() * weight)
}

// Follow each leg from the pelvis to the foot centre in the first key.
fn tuck_offset(rig: &[Part], clip: Clip, yaw_rad: f32) -> Vec2 {
    let pelvis = Quat::from_rotation_y(yaw_rad) * tucked(clip, 0);
    let foot = |thigh: usize| {
        let mut delta = pelvis;
        let mut center = Vec3::ZERO;
        let mut parent = 0;
        for i in thigh..thigh + 3 {
            let child = delta * roll_heel(clip, i, 48, tucked(clip, i));
            center += delta * (rig[i].anchor - rig[parent].center) - child * (rig[i].anchor - rig[i].center);
            delta = child;
            parent = i;
        }
        center.xz()
    };
    (foot(6) + foot(12)) * 0.5
}

struct HandPlant {
    fixed_push: bool,
    pole_bias: f32,
    clip: Clip,
    shift: Vec3,
    weight: f32,
    floor: f32,
}

// Aim the distal hand cap at a world-fixed point with a straight wrist.
fn brace(rig: &[Part], centers: &mut [Vec3; 15], change: &mut [Quat; 15], yaw: Quat, plant: HandPlant) -> bool {
    let HandPlant { clip, shift, weight, floor, fixed_push, pole_bias } = plant;
    let back = clip == Clip::FaceUp;
    let (width, forward) = if fixed_push {
        (0.28, -0.40)
    } else if back {
        (0.28, -0.37)
    } else {
        (0.35, 0.47)
    };
    for (arm, sign) in [(3, 1.), (9, -1.)] {
        let fore = arm + 1;
        let hand = arm + 2;
        let shoulder = centers[1] + change[1] * (rig[arm].anchor - rig[1].center);
        let target = yaw * Vec3::new(sign * width, floor + rig[hand].radius, forward) - shift;
        let upper = rig[fore].anchor - rig[arm].anchor;
        let tip = rig[hand].center + rig[hand].rotation * Vec3::Y * rig[hand].half_segment;
        let lower = tip - rig[fore].anchor;
        let original = centers[hand] + change[hand] * (tip - rig[hand].center);
        // Keep a folded hand on its side of the shoulder during approach.
        // Crossing directly below it can swing the elbow into the floor.
        let arc = ((original - shoulder).dot(yaw * Vec3::Z) * 2.4).clamp(-0.24, 0.30);
        let desired = original.lerp(target, weight) + yaw * Vec3::new(0., 0.18, arc) * (weight * (1. - weight));

        // Limit flexion and leave 6 mm of reach before full extension.
        let reach = shoulder.distance(desired).clamp(0.26, upper.length() + lower.length() - 0.006);
        let cosine =
            (reach * reach - upper.length_squared() - lower.length_squared()) / (2. * upper.length() * lower.length());
        let bend = cosine.clamp(-1., 1.).acos() - upper.angle_between(lower);
        let hinge = Quat::from_rotation_y(-sign * bend);
        let local = change[arm].inverse() * change[fore];
        let wrist = change[fore].inverse() * change[hand];
        let flex = local.slerp(hinge, (weight * 4.).min(1.));
        let hand_rot = wrist.slerp(Quat::IDENTITY, weight);
        let offset = upper + flex * (rig[hand].anchor - rig[fore].anchor + hand_rot * (tip - rig[hand].anchor));
        // Prioritise height while the wrist is still blending. A direct
        // swing towards the target can push a bent hand through the road.
        let dy = ((desired.y - shoulder.y) / offset.length()).clamp(-1., 1.);
        let horizontal = (desired - shoulder).with_y(0.).normalize_or(yaw * Vec3::Z);
        // Let the hand lift along the reach direction as the shoulder
        // rises. Forcing height here snaps the elbow under the shoulder.
        let axis = if back {
            (desired - shoulder).normalize_or(-Vec3::Y)
        } else {
            horizontal * (1. - dy * dy).sqrt() + Vec3::Y * dy
        };
        let aim = Quat::from_rotation_arc((change[arm] * offset).normalize(), axis) * change[arm];
        // Twist about the reach direction to bring the elbow out and back.
        let pole = yaw * Vec3::new(sign, 0., -1.);
        let normal = axis.cross(pole).normalize_or(Vec3::Y) * sign;
        let from = aim * Vec3::Y;
        let twist = axis.dot(from.cross(normal)).atan2(from.dot(normal));
        change[arm] = Quat::from_axis_angle(axis, (twist - sign * pole_bias) * weight) * aim;
        change[fore] = change[arm] * flex;
        change[hand] = change[fore] * hand_rot;
        for i in arm..=hand {
            let parent = rig[i].parent.unwrap();
            centers[i] = centers[parent] + change[parent] * (rig[i].anchor - rig[parent].center)
                - change[i] * (rig[i].anchor - rig[i].center);
        }
        if back && weight == 1. {
            let actual = centers[hand] + change[hand] * (tip - rig[hand].center);
            if actual.distance(target) > 0.0001 {
                return false;
            }
        }
    }
    true
}

fn rise(rig: &[Part], start: &[BodyTransform], landing: Landing, plant: Vec2) -> Option<Vec<Vec<BodyTransform>>> {
    // A folded start can cross the elbow twist branch. Discard the
    // complete attempt rather than splicing different poses mid-rise.
    if let Some(frames) = build_rise(rig, start, landing, plant, true) {
        return Some(frames);
    }
    build_rise(rig, start, landing, plant, false)
}

// Integrate three angular accelerations twice. The signed impulses
// sum to zero and the two positive impulses have mean tick 51
// ((45 * 47 + 8 * 73.5) / 53), so pitch and speed both return to rest.
fn unload_palms(tick: usize) -> f32 {
    // Keep the shoulder within reach of the planted hand. This bias
    // stays constant through touchdown to preserve the acceleration.
    let bias = smooth(((tick - 28) as f32 / 16.).min(1.)) * smooth(((82 - tick) as f32 / 26.).min(1.));
    let area = |start: usize, end: usize| {
        (start..=end).map(|t| tick.saturating_sub(t) as f32).sum::<f32>() / (end - start + 1) as f32
    };
    let flex = (45. * area(47, 47) + 8. * area(72, 75)) / 53. - area(50, 52);
    (0.85 * flex - 2.5 * bias).to_radians()
}

// Carry trunk pitch through the crouch instead of stopping it at
// tick 84. Cubic B-spline controls in degrees, centred four ticks
// apart. The spline spans ticks 54 through 118.
fn balance_trunk(tick: usize) -> f32 {
    const PITCH: [f32; 13] =
        [0.5, -0.75, 0., 1.4375, -5.375, -9.875, -1.1875, 0.25, 0.3125, -1.0625, -2., -1.375, -0.3125];
    let time = (tick as f32 - 62.) / 4.;
    let mut angle = 0.;
    for (j, pitch) in PITCH.iter().enumerate() {
        let u = (time - j as f32).abs();
        if u < 2. {
            let weight = if u < 1. { 4. - 6. * u * u + 3. * u * u * u } else { (2. - u).powi(3) };
            angle += pitch * weight / 6.;
        }
    }
    // Reduce forward acceleration just as the hands leave the ground.
    // The short correction returns to zero pitch and speed at tick 64.
    if (56..64).contains(&tick) {
        let z = (tick - 55) as f32 / 9.;
        angle -= 2. * z * (1. - z.powi(3)).powi(3);
        angle -= z * z * (1. - z).powi(2);
    }
    // Counter the final change of sole pitch with a small backward
    // tilt that ends at zero angle and velocity in the standing pose.
    if tick > 100 {
        let t = (tick - 100) as f32 / 20.;
        angle -= 9. * t * t * (1. - t) * (1. - t);
    }
    angle.to_radians()
}

// Distribute the change of angular speed across hand release. Each
// impulse starts at zero pitch and tails off with zero speed at 65.
// Counter the knee pitch at the ankle to preserve the planted sole.
fn release_pitch(tick: usize) -> (f32, f32) {
    let mut spine = 0.;
    let mut knee = 0.;
    for (start, trunk_rate, knee_rate) in
        [(53, -0.03, -0.18), (54, 0.69, -0.20), (55, -1.14, 0.70), (57, 0.17, -0.03), (60, 0.04, -0.16)]
    {
        let elapsed = tick.saturating_sub(start) as f32;
        let phase = elapsed / (65 - start) as f32;
        let ramp = elapsed * (1. - phase * phase).powi(3);
        spine += trunk_rate * ramp;
        knee += knee_rate * ramp;
    }
    (spine, knee)
}

fn build_rise(
    rig: &[Part],
    start: &[BodyTransform],
    landing: Landing,
    plant: Vec2,
    use_hands: bool,
) -> Option<Vec<Vec<BodyTransform>>> {
    let goal = Vec3::from_array(landing.feet_m);
    let yaw = Quat::from_rotation_y(landing.yaw_rad);
    let root = Vec3::from_array(start[0].center_m);
    let initial: Vec<_> =
        start.iter().zip(rig).map(|(s, p)| Quat::from_array(s.rotation_xyzw) * p.rotation.inverse()).collect();
    let back = landing.clip == Clip::FaceUp;
    let push = back && use_hands;
    // The preferred landing uses this exact midpoint. A detour adds
    // horizontal acceleration, so keep its original release timing.
    let preferred = root.xz() + plant;
    let planted = goal.xz() == preferred;
    // Keep the shoulder low enough to push. The unassisted fallback
    // retains its original spine pitch, arm reach and transfer clock.
    let first =
        |i| if push && i == 1 { Quat::from_rotation_x(11.25_f32.to_radians()) } else { tucked(landing.clip, i) };
    let mut frames = vec![start.to_vec()];
    for tick in 1..=RISE {
        let (stage, t) = match tick {
            1..=48 => (1, tick as f32 / 48.),
            49..=84 => (2, (tick - 48) as f32 / 36.),
            _ => (3, (tick - 84) as f32 / 36.),
        };
        // Spread the change of support across the transfer. Warp the
        // joint clock before smoothstep so both endpoints stay at rest.
        let joint_time = if stage == 2 {
            let lead = match landing.clip {
                Clip::FaceDown => 0.78 - t,
                Clip::FaceUp if push => 0.83 - 1.04 * t,
                Clip::FaceUp => 0.75 - 0.8 * t,
            };
            let time = t + lead * t * (1. - t);
            if push && tick > 53 {
                // Ease the pelvis as the hands release, then advance it
                // under the leaning trunk. Preserve both endpoint speeds
                // after easing and finish at the same crouch.
                let late = (tick - 53) as f32 / 31.;
                if planted {
                    time + (-0.04 + late * (0.28 - 0.08 * late)) * late * late * (1. - late)
                } else {
                    time + 0.12 * late * late * late * (1. - late)
                }
            } else {
                time
            }
        } else {
            t
        };
        let release = (push && planted && (54..65).contains(&tick)).then(|| release_pitch(tick));
        let mut change = [Quat::IDENTITY; 15];
        let mut centers = [Vec3::ZERO; 15];
        let mut lowest = f32::INFINITY;
        for (i, p) in rig.iter().enumerate() {
            let parent = p.parent;
            let source = if stage == 1 {
                parent.map_or(yaw, |j| initial[j]).inverse() * initial[i]
            } else if stage == 2 {
                first(i)
            } else {
                key(landing.clip, stage - 1, i)
            };
            // Tuck the thighs first on the back. On the belly, lift the
            // shins first so the knees can take over from the toes.
            let t = match (landing.clip, stage, i) {
                (Clip::FaceUp, 1, 6 | 12) => (t * 1.4).min(1.),
                (Clip::FaceDown, 1, 7 | 13) => {
                    // Clear the toes even from an asymmetric rest. Fade the
                    // extra knee speed smoothly before the hands plant.
                    let early = (1. - tick as f32 / 12.).max(0.);
                    (t * (1.6 + 1.4 * early * early)).min(1.)
                }
                _ => joint_time,
            };
            let target = if push && stage == 1 { first(i) } else { key(landing.clip, stage, i) };
            let local = source.slerp(target, smooth(t));
            // Keep the trunk forward while the knees extend. Counter
            // rotate each hip to preserve the leg directions and soles.
            let local = if stage == 1 && tick > 24 && landing.clip == Clip::FaceDown {
                let progress = smooth((tick - 24) as f32 / 24.);
                local * Quat::from_rotation_x(tuck_pitch(landing.clip, i) * progress)
            } else if push && i == 1 && (54..84).contains(&tick) && (planted || tick < 63) {
                // A short flexion unloads the hands. Continue leaning
                // through the transfer with zero added speed and
                // acceleration at either end of the longer motion.
                let x = ((tick - 53) as f32 / 10.).min(1.);
                let v = x * (1. - x);
                let release = v * v * 0.5 * (1. - x);
                let lean = if planted {
                    let u = (tick - 53) as f32 / 31.;
                    let w = u * (1. - u);
                    5_f32.to_radians() * 128. * w * w * w * (1. - u)
                } else {
                    0.
                };
                local * Quat::from_rotation_x(release + lean)
            } else if stage == 3 && matches!(i, 0 | 6 | 12) {
                let envelope = 16. * t * t * (1. - t) * (1. - t);
                let lean = ((18. - 12. * t) * envelope).to_radians();
                local * Quat::from_rotation_x(if i == 0 { lean } else { -lean })
            } else {
                local
            };
            // Lean forward across touchdown on the preferred path. The
            // wider support area lets the feet share more of the load.
            let local = if push && planted && i == 1 && (43..64).contains(&tick) {
                let u = (tick - 42) as f32 / 22.;
                let bend = 3_f32.to_radians() * 16. * u * u * (1. - u) * (1. - u);
                local * Quat::from_rotation_x(bend)
            } else {
                local
            };
            let local = if push && planted && i == 1 && (29..82).contains(&tick) {
                local * Quat::from_rotation_x(unload_palms(tick))
            } else {
                local
            };
            let local = if push && planted && i == 1 && (55..RISE).contains(&tick) {
                local * Quat::from_rotation_x(balance_trunk(tick))
            } else {
                local
            };
            // Extend both legs across touchdown. While seated the knee
            // counterturn keeps the ankle under the reserved foot centre.
            // After lift-off the foot lock takes over. Keep sole pitch
            // unchanged throughout by cancelling both turns at the ankle.
            let local = if push && planted && (47..52).contains(&tick) && matches!(i, 6..=8 | 12..=14) {
                let u = (tick - 46) as f32 / 6.;
                let hip = 1.26_f32.to_radians() * 16. * u * u * (1. - u) * (1. - u);
                let knee = -hip * if tick <= 48 { 0.17 } else { 0.02 };
                let pitch = match i {
                    6 | 12 => hip,
                    7 | 13 => knee,
                    _ => -hip - knee,
                };
                local * Quat::from_rotation_x(pitch)
            } else {
                local
            };
            // Extension frees ankle travel again after the deep crouch.
            // Lower both heels without moving the reserved foot centres,
            // then return to the standing bind pitch before handoff.
            let local = if push && planted && matches!(i, 8 | 14) && tick > 85 {
                let lower = smooth(((tick - 85) as f32 / 11.).min(1.));
                let hold = smooth(((RISE - tick) as f32 / 13.).min(1.));
                local * Quat::from_rotation_x((-9.5 * lower * hold).to_radians())
            } else {
                local
            };
            let local = if let Some((spine, knee)) = release {
                let pitch = match i {
                    1 => spine,
                    7 | 13 => knee,
                    8 | 14 => -knee,
                    _ => 0.,
                };
                local * Quat::from_rotation_x(pitch.to_radians())
            } else {
                local
            };
            change[i] = parent.map_or(yaw, |j| change[j]) * roll_heel(landing.clip, i, tick, local);
            if let Some(j) = parent {
                centers[i] = centers[j] + change[j] * (p.anchor - rig[j].center) - change[i] * (p.anchor - p.center);
            }
            let axis = change[i] * p.rotation * Vec3::Y;
            lowest = lowest.min(centers[i].y - axis.y.abs() * p.half_segment - p.radius);
        }
        let xz = if stage == 1 {
            root.xz()
        } else {
            // Start the transfer only once the legs are tucked. The preferred
            // plant is stationary. Blend a required detour before extension.
            let feet = if stage == 2 { preferred.lerp(goal.xz(), smooth(t)) } else { goal.xz() };
            feet - (centers[8] + centers[14]).xz() * 0.5
        };
        let active = if back { (13..80).contains(&tick) } else { tick < 40 };
        if use_hands && active {
            let weight = if back {
                // Delay unloading by a fraction of a tick on the fixed
                // plant. End the swing at the same time on both paths.
                let (duration, bias) = if planted { (26.29, 1.10) } else { (27., 1.) };
                let remaining = ((80 - tick) as f32 / duration).min(1.);
                let v = remaining * (1. - remaining);
                smooth(((tick - 12) as f32 / 30.).min(1.)) * smooth(remaining - bias * v * v)
            } else {
                smooth((tick as f32 / 15.).min(1.)) * smooth(((40 - tick) as f32 / 16.).min(1.))
            };
            // Subtract the entire displacement, including a lateral detour.
            let shift = Vec3::new(xz.x - root.x, 0., xz.y - root.z);
            // Roll about the reach axis so the shoulder stays in range
            // without moving the tip. Release over 300 ms from full plant.
            let fixed_push = push && planted;
            let bias = if fixed_push { 0.74 } else { 0.65 };
            let pole_bias = if back { bias * smooth(((60. - tick as f32) / 18.).clamp(0., 1.)) } else { 0. };
            let plant = HandPlant { clip: landing.clip, shift, weight, floor: lowest, fixed_push, pole_bias };
            if !brace(rig, &mut centers, &mut change, yaw, plant) {
                return None;
            }
            lowest = rig
                .iter()
                .enumerate()
                .map(|(i, p)| centers[i].y - (change[i] * p.rotation * Vec3::Y).y.abs() * p.half_segment - p.radius)
                .fold(f32::INFINITY, f32::min);
        }
        let position = Vec3::new(xz.x, goal.y - lowest, xz.y);
        let previous = Vec3::from_array(frames.last()?[0].center_m);
        if !position.is_finite() || position.distance(previous) >= 0.05 {
            return None;
        }
        if use_hands && (active || tick == if back { 80 } else { 40 }) {
            let last = frames.last()?;
            for i in [3, 4, 5, 9, 10, 11] {
                if (position + centers[i]).distance(Vec3::from_array(last[i].center_m)) > 0.10 {
                    return None;
                }
            }
        }
        frames.push(
            rig.iter()
                .enumerate()
                .map(|(i, p)| BodyTransform {
                    center_m: (position + centers[i]).to_array(),
                    rotation_xyzw: (change[i] * p.rotation).to_array(),
                })
                .collect(),
        );
    }
    Some(frames)
}

#[cfg(test)]
mod tests {
    use super::*;
    use rapier3d::prelude::ColliderBuilder;

    #[test]
    fn chassis_forecast_covers_rotation_and_cooldown() {
        use crate::road_vehicle::RoadSurface;
        let mut car = RoadVehicle::new(
            vec![[-10., 0., -10.], [-10., 0., 10.], [10., 0., 10.], [10., 0., -10.]],
            vec![[0, 1, 2], [0, 2, 3]],
            [0., 0.],
            [0., 1.],
            RoadSurface::DryAsphalt,
        )
        .unwrap();
        let limb = ColliderBuilder::ball(0.05).build();
        let mut rig = quadruped::machine();
        rig.truncate(1);
        rig[0].half_segment = 0.;
        rig[0].radius = 0.05;
        let origin = car.sim.bodies[car.chassis].translation();
        let pose = |delta: Vec3| {
            vec![BodyTransform { center_m: (origin + delta).to_array(), rotation_xyzw: Quat::IDENTITY.to_array() }]
        };
        // The hull is narrow at both endpoints. Its nose crosses the
        // stationary sphere between them during this synthetic half turn.
        let side = vec![pose(Vec3::X * 1.6); 2];
        assert!(car.chassis_clear(&side, &rig, 0, 0, |_| &limb));
        car.sim.bodies[car.chassis].set_angvel(Vec3::Y * std::f32::consts::PI * 60., true);
        assert!(!car.chassis_clear(&side, &rig, 0, 0, |_| &limb));
        car.sim.bodies[car.chassis].set_angvel(Vec3::ZERO, true);
        car.set_forward_speed(1.).unwrap();
        let ahead = vec![pose(Vec3::Z * 4.35); RISE + 1];
        assert!(car.chassis_clear(&ahead, &rig, 0, 0, |_| &limb));
        assert!(!car.chassis_clear(&ahead, &rig, 0, COOLDOWN, |_| &limb));
        assert!(!car.chassis_clear(&ahead, &rig, COOLDOWN, 0, |_| &limb));
        car.set_forward_speed(-1.).unwrap();
        assert!(car.chassis_clear(&ahead, &rig, 0, COOLDOWN, |_| &limb));
    }

    #[cfg(feature = "road-animation")]
    #[test]
    fn rise_envelope_preserves_interval_candidates() {
        let rig = crate::human_profile::human();
        // Sweep every landmark through a half turn and a vertical translation.
        let frames: Vec<Vec<_>> = (0..=RISE)
            .map(|tick| {
                let t = tick as f32 / RISE as f32;
                let turn = Quat::from_rotation_z(t * std::f32::consts::PI);
                rig.iter()
                    .map(|p| BodyTransform {
                        center_m: (turn * p.center + Vec3::Y * t).to_array(),
                        rotation_xyzw: (turn * p.rotation).to_array(),
                    })
                    .collect()
            })
            .collect();
        let envelope = rise_bounds(&frames, &rig);
        let mut visited = 0;
        for i in -17..=17 {
            let x = i as f32 * 4.;
            let bounds = Aabb::new(Vec3::new(x, -3., -3.), Vec3::new(x, 3., 3.));
            let overlaps = envelope.intersects(&bounds);
            for pair in frames.windows(2) {
                for (j, p) in rig.iter().enumerate() {
                    let rejected = outside_wall(pair[0][j], pair[1][j], p.half_segment + p.radius, &bounds);
                    assert!(overlaps || rejected);
                    visited += usize::from(overlaps);
                }
            }
        }
        assert_eq!(visited, 1800);
        // Touching counts even on a zero-thickness face.
        for point in [envelope.mins, envelope.maxs] {
            assert!(envelope.intersects(&Aabb::new(point, point)));
        }
        println!("interval visits {visited} of {}", 35 * RISE * rig.len());
    }

    #[test]
    fn mesh_rejection_preserves_touches_and_transformed_walls() {
        let mesh = ColliderBuilder::trimesh(
            vec![Vec3::ZERO, Vec3::Y, Vec3::Z, Vec3::X, Vec3::X + Vec3::Y, Vec3::X + Vec3::Z],
            vec![[0, 1, 2], [3, 4, 5]],
        )
        .unwrap()
        .build();
        let gap = Aabb::new(Vec3::splat(0.25), Vec3::splat(0.75));
        assert!(mesh.compute_aabb().intersects(&gap));
        assert!(misses_mesh(&gap, &mesh));
        assert!(!misses_mesh(&Aabb::new(Vec3::ZERO, gap.maxs), &mesh));
        let mut moved = mesh;
        moved.set_translation(Vec3::X * 0.5);
        assert!(!misses_mesh(&gap, &moved));
    }

    #[test]
    fn rotating_limb_wall_queries() {
        let limb = ColliderBuilder::capsule_y(0.45, 0.04).build();
        let pose = |angle: f32| BodyTransform {
            center_m: [0.; 3],
            rotation_xyzw: Quat::from_rotation_z(angle.to_radians()).to_array(),
        };
        let (a, b) = (pose(-60.), pose(60.));
        let mut casts = 0;
        let mut hits = 0;
        for i in -50..=50 {
            let wall =
                ColliderBuilder::cuboid(0.02, 0.02, 0.02).translation(Vec3::new(i as f32 * 0.025, 0.42, 0.)).build();
            let clear = sweep_clear(a, b, &limb, &wall);
            hits += usize::from(!clear);
            if i == 0 {
                assert!(sweep_clear(a, a, &limb, &wall) && sweep_clear(b, b, &limb, &wall));
                assert!(!clear, "the middle of the arc reaches the wall");
            }
            if outside_wall(a, b, 0.49, &wall.compute_aabb()) {
                assert!(clear, "miss at offset {i}");
            } else {
                casts += 1;
            }
        }
        println!("rotation, {casts}/101 casts, {hits} blocked");
        assert!(casts < 101 && hits > 0);
    }
}

#[cfg(all(test, feature = "road-animation", target_os = "linux"))]
mod timing;
