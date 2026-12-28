// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

//! Level-road recovery for the nine-part side-impact fixture.
use super::{BodyTransform, Part, Quat, RISE, Recovery, RoadImpact, RoadVehicle, Vec3, smooth, sweep_clear};

/// The mechanical profile used for both contact and recovery.
pub fn machine() -> Vec<Part> {
    let mut parts = vec![Part::between("trunk", None, [[0., 0.60, -0.52], [0., 0.60, 0.52]], 0.20, 24., [[0.; 2]; 3])];
    for (x, z, upper, lower) in [
        (0.13, 0.31, "front_l", "shin_fl"),
        (-0.13, 0.31, "front_r", "shin_fr"),
        (0.13, -0.31, "rear_l", "shin_rl"),
        (-0.13, -0.31, "rear_r", "shin_rr"),
    ] {
        let knee = [x, 0.30, z * 0.8];
        let hip = parts.len();
        parts.push(Part::between(upper, Some(0), [[x, 0.60, z], knee], 0.06, 2., [[-45., 45.], [0.; 2], [0.; 2]]));
        parts.push(Part::between(lower, Some(hip), [knee, [x, 0., z]], 0.05, 1., [[-60., 60.], [0.; 2], [0.; 2]]));
    }
    parts
}

/// Centre of the four standing contacts and heading on the road.
#[derive(Clone, Copy, Debug)]
pub struct Stance {
    pub center_m: [f32; 3],
    pub yaw_rad: f32,
}

// Keep the distal cap at its standing Z as the knee bends. The
// opposing rear chain mirrors both turns about the hip.
fn fold(rig: &[Part], bend: f32) -> (Quat, Quat, Vec3) {
    let shin = &rig[2];
    let thigh = shin.anchor - rig[1].anchor;
    let lower = shin.center + shin.rotation * Vec3::Y * shin.half_segment - shin.anchor;
    let knee = Quat::from_rotation_x(-bend);
    let reach = thigh + knee * lower;
    let angle = (-(thigh + lower).z / reach.length()).asin() - (-reach.z).atan2(-reach.y);
    let hip = Quat::from_rotation_x(angle);
    (hip, knee, hip * reach)
}

impl RoadImpact {
    /// Check the current and predicted chassis transforms. The caller must keep
    /// the path clear of moving obstacles until reactivation.
    pub fn try_right_machine(
        self,
        mut reserve: impl FnMut(Stance, &[Vec<BodyTransform>]) -> bool,
    ) -> Result<Recovery<Stance>, Box<Self>> {
        let rig = &self.rig;
        if !self.rested()
            || rig.len() != 9
            || !rig.iter().zip(machine()).all(|(a, b)| {
                a.name == b.name
                    && a.parent == b.parent
                    && a.center == b.center
                    && a.rotation == b.rotation
                    && a.anchor == b.anchor
                    && a.half_segment == b.half_segment
                    && a.radius == b.radius
                    && a.joint_rotation == b.joint_rotation
                    && a.limits_deg == b.limits_deg
            })
        {
            return Err(Box::new(self));
        }
        let start: Vec<_> =
            self.parts().map(|p| BodyTransform { center_m: p.center, rotation_xyzw: p.rotation_xyzw }).collect();
        let change: Vec<_> =
            start.iter().zip(rig).map(|(p, r)| Quat::from_array(p.rotation_xyzw) * r.rotation.inverse()).collect();
        let forward = change[0] * Vec3::Z;
        let up = change[0] * Vec3::Y;
        if forward.y.abs() > 0.05 || up.y.abs() > 0.15 {
            return Err(Box::new(self));
        }
        let yaw_rad = forward.x.atan2(forward.z);
        let upright = Quat::from_rotation_y(yaw_rad);
        let origin = Vec3::from_array(start[0].center_m);
        let floor = origin.y - rig[0].radius;
        let hip_index = if (change[0] * Vec3::X).y < 0. { 1 } else { 3 };
        let bend = 60_f32.to_radians();
        let pivot = rig[hip_index].anchor + fold(rig, bend).2 - rig[0].center;
        let sim = &self.car.sim;
        let hull = &sim.colliders[sim.bodies[self.car.chassis].colliders()[0]];
        // If the trunk would touch the hull, make room during the fold.
        // Never shorten the pivot after the loaded feet are in place.
        let outward = Vec3::new(up.x, 0., up.z).normalize();
        for offset in [0., 0.02, 0.04, 0.06, 0.08, 0.10, 0.12, 0.14] {
            let mut frames = Vec::with_capacity(RISE + 1);
            frames.push(start.clone());
            for tick in 1..=RISE {
                let prepare = smooth((tick as f32 / 36.).min(1.));
                let roll = smooth((tick.saturating_sub(36) as f32 / 54.).min(1.));
                let stand = smooth(tick.saturating_sub(90) as f32 / 30.);
                let (hip, knee, _) = fold(rig, bend * (1. - stand));
                let mut rot = [Quat::IDENTITY; 9];
                rot[0] = change[0].slerp(upright, roll);
                let mut pos = [Vec3::ZERO; 9];
                pos[0] = origin + outward * (offset * prepare) + (change[0] * pivot - rot[0] * pivot);
                let mut lowest = f32::INFINITY;
                let mut frame = Vec::with_capacity(9);
                for (i, p) in rig.iter().enumerate() {
                    if let Some(j) = p.parent {
                        let local = change[j].inverse() * change[i];
                        let target = if i % 2 == 1 { hip } else { knee };
                        let target = if i > 4 { target.inverse() } else { target };
                        rot[i] = rot[j] * local.slerp(target, prepare);
                        pos[i] = pos[j] + rot[j] * (p.anchor - rig[j].center) - rot[i] * (p.anchor - p.center);
                    }
                    let q = rot[i] * p.rotation;
                    lowest = lowest.min(pos[i].y - (q * Vec3::Y).y.abs() * p.half_segment - p.radius);
                    frame.push(BodyTransform { center_m: pos[i].to_array(), rotation_xyzw: q.to_array() });
                }
                for p in &mut frame {
                    p.center_m[1] += floor - lowest;
                }
                frames.push(frame);
            }
            if !self.clear_of_walls(&frames)
                || !self.clear_of_chassis(&frames)
                || !frames.windows(2).all(|pair| {
                    self.actor
                        .parts()
                        .iter()
                        .enumerate()
                        .all(|(i, &(_, c))| sweep_clear(pair[0][i], pair[1][i], &sim.colliders[c], hull))
                })
            {
                continue;
            }
            let [x, _, z] = frames[RISE][0].center_m;
            let stance = Stance { center_m: [x, floor, z], yaw_rad };
            if self.car.machine_support(rig, &frames, floor) && reserve(stance, &frames) {
                return Ok(self.begin_rise(stance, frames, super::MotionChoice::NoLibrary));
            }
        }
        Err(Box::new(self))
    }
}
impl RoadVehicle {
    fn machine_support(&self, rig: &[Part], frames: &[Vec<BodyTransform>], floor: f32) -> bool {
        use super::{QueryFilter, Ray};
        for frame in frames {
            for (p, r) in frame.iter().zip(rig) {
                let half = Quat::from_array(p.rotation_xyzw) * Vec3::Y * r.half_segment;
                for mut point in [Vec3::from_array(p.center_m) - half, Vec3::from_array(p.center_m) + half] {
                    if point.y - r.radius > floor + 0.005 {
                        continue;
                    }
                    point.y = floor + 0.1;
                    let ray = Ray::new(point, Vec3::NEG_Y);
                    let Some((id, hit)) = self.sim.cast_ray_and_get_normal(&ray, 0.2, true, QueryFilter::only_fixed())
                    else {
                        return false;
                    };
                    if id != self.road || hit.normal.y < 0.99 || (hit.time_of_impact - 0.1).abs() > 0.005 {
                        return false;
                    }
                }
            }
        }
        true
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Travel {
    Forward,
    Backward,
}

/// One reserved cycle at 60 Hz. Frame zero repeats the current pose.
pub struct Stride {
    frames: Vec<Vec<BodyTransform>>,
    end: Stance,
    travel: Travel,
}

impl Stride {
    /// Start playback with the standing exit already reserved.
    pub fn into_crawl(self) -> Crawl {
        Crawl { plan: self, tick: 0 }
    }

    pub fn travel(&self) -> Travel {
        self.travel
    }
    pub fn frames(&self) -> &[Vec<BodyTransform>] {
        &self.frames
    }
    pub fn end(&self) -> Stance {
        self.end
    }
}

const STRIDE_M: f32 = 0.14;
const BEAT: usize = TRANSFER + 32;
const TRANSFER: usize = 16;
const TOUCHDOWN: usize = 4 * BEAT;
const CYCLE: usize = TOUCHDOWN + TRANSFER;

#[derive(Clone, Copy, PartialEq)]
enum Entry {
    Standing,
    Continuing,
    #[cfg(test)]
    Uniform,
}

/// Bounded playback of successive cycles on a straight level path.
pub struct Crawl {
    plan: Stride,
    tick: usize,
}

impl Crawl {
    pub fn parts(&self) -> &[BodyTransform] {
        &self.plan.frames[self.tick]
    }

    /// The standing pose is available only after the exit transfer.
    pub fn stopped(&self) -> Option<Stance> {
        (self.tick == CYCLE).then_some(self.plan.end)
    }

    /// Advance one 60 Hz tick. Supply the car at the start of this tick.
    /// On the tick after last touchdown the host can atomically replace
    /// the remaining reservation. A refusal retains the safe exit.
    pub fn step(&mut self, car: &RoadVehicle, keep_walking: bool, replace: impl FnOnce(&Stride) -> bool) {
        if self.tick == TOUCHDOWN
            && keep_walking
            && let Some(next) = self.plan.end.plan(car, self.plan.travel, Entry::Continuing, 0).filter(replace)
        {
            self.plan = next;
            self.tick = 0;
        }
        self.tick = (self.tick + 1).min(CYCLE);
    }
}

impl Stance {
    /// Plan after cooldown. The host must keep the swept corridor clear
    /// of moving obstacles and advance the vehicle on the same clock.
    pub fn try_stride(
        self,
        car: &RoadVehicle,
        travel: Travel,
        reserve: impl FnOnce(&Stride) -> bool,
    ) -> Option<Stride> {
        self.plan(car, travel, Entry::Standing, 0).filter(reserve)
    }

    /// Rank both straight directions by consecutive clear cycles against
    /// the current hull and its constant-velocity forecast. Prefer the requested direction on ties.
    /// Only the first cycle is offered for reservation. Extensions are
    /// checked again at touchdown. Zero cycles requests no departure.
    pub fn try_departure(
        self,
        car: &RoadVehicle,
        preferred: Travel,
        cycles: u8,
        mut reserve: impl FnMut(&Stride) -> bool,
    ) -> Option<Stride> {
        if cycles == 0 {
            return None;
        }
        let other = match preferred {
            Travel::Forward => Travel::Backward,
            Travel::Backward => Travel::Forward,
        };
        let preview = |travel| {
            let first = self.plan(car, travel, Entry::Standing, 0)?;
            let mut end = first.end;
            let mut clear = 1;
            while clear < cycles {
                let Some(next) = end.plan(car, travel, Entry::Continuing, usize::from(clear) * TOUCHDOWN) else {
                    break;
                };
                end = next.end;
                clear += 1;
            }
            Some((clear, first))
        };
        let Some((score, first)) = preview(preferred) else {
            return self.try_stride(car, other, reserve);
        };
        // A full preferred path cannot be beaten. Avoid probing the
        // alternative unless the host declines the first reservation.
        if score == cycles {
            return if reserve(&first) { Some(first) } else { self.try_stride(car, other, reserve) };
        }
        let Some((alternative, second)) = preview(other) else {
            return reserve(&first).then_some(first);
        };
        let ranked = if alternative > score { [second, first] } else { [first, second] };
        ranked.into_iter().find(|stride| reserve(stride))
    }

    fn plan(self, car: &RoadVehicle, travel: Travel, entry: Entry, offset: usize) -> Option<Stride> {
        use rapier3d::prelude::ColliderBuilder;
        let origin = Vec3::from_array(self.center_m);
        if !origin.is_finite() || !self.yaw_rad.is_finite() {
            return None;
        }
        let rig = machine();
        let stride = self.cycle(&rig, travel, entry)?;
        if !car.machine_support(&rig, &stride.frames, origin.y) {
            return None;
        }
        let hull = car.sim.bodies[car.chassis].colliders()[0];
        let bounds = super::rise_bounds(&stride.frames, &rig);
        let limbs: Vec<_> = rig.iter().map(|p| ColliderBuilder::capsule_y(p.half_segment, p.radius).build()).collect();
        for &handle in car.walls.iter().chain([&hull]) {
            use rapier3d::parry::bounding_volume::BoundingVolume;
            let wall = &car.sim.colliders[handle];
            if !bounds.intersects(&wall.compute_aabb()) {
                continue;
            }
            if stride
                .frames
                .windows(2)
                .any(|pair| limbs.iter().enumerate().any(|(i, limb)| !sweep_clear(pair[0][i], pair[1][i], limb, wall)))
            {
                return None;
            }
        }
        car.chassis_clear(&stride.frames, &rig, offset, 0, |i| &limbs[i]).then_some(stride)
    }

    fn cycle(self, rig: &[Part], travel: Travel, entry: Entry) -> Option<Stride> {
        let origin = Vec3::from_array(self.center_m);
        let yaw = Quat::from_rotation_y(self.yaw_rad);
        // The tilted shin ends in a round cap. Use its actual bottom
        // so frame zero coincides with the last grounded rise sample.
        let shin = &rig[2];
        let bottom = (shin.center + shin.rotation * Vec3::Y * shin.half_segment).y - shin.radius;
        let origin = origin - Vec3::Y * bottom;
        let (distance, phases) = match travel {
            Travel::Forward => (STRIDE_M, [1, 3, 0, 2]),
            Travel::Backward => (-STRIDE_M, [0, 2, 1, 3]),
        };
        // Move the trunk across the supporting diagonal while all four
        // feet are down. Pause it while a single leg changes support.
        // Express the previous touchdown relative to the new footprint.
        let first = if entry == Entry::Continuing { -0.23 } else { 0. };
        let stops = [first, 0.23, 0.27, 0.73, 0.77, 1.];
        let mut frames = Vec::with_capacity(CYCLE + 1);
        for tick in 0..=CYCLE {
            let beat = tick / BEAT;
            let u = smooth(((tick % BEAT) as f32 / TRANSFER as f32).min(1.));
            let progress = stops[beat] + (stops[beat + 1] - stops[beat]) * u;
            #[cfg(test)]
            let progress = if entry == Entry::Uniform { tick as f32 / CYCLE as f32 } else { progress };
            let ramp = if entry == Entry::Continuing { CYCLE - tick } else { tick.min(CYCLE - tick) };
            let lower = 0.018 * smooth((ramp as f32 / TRANSFER as f32).min(1.));
            let root = Vec3::new(0., -lower, distance * progress);
            let mut frame = Vec::with_capacity(9);
            let mut push = |i: usize, center: Vec3, q: Quat| {
                frame.push(BodyTransform {
                    center_m: (origin + yaw * center).to_array(),
                    rotation_xyzw: (yaw * q * rig[i].rotation).to_array(),
                })
            };
            push(0, rig[0].center + root, Quat::IDENTITY);
            for (leg, phase) in phases.into_iter().enumerate() {
                let t = (tick.saturating_sub(phase * BEAT + TRANSFER) as f32 / (BEAT - TRANSFER) as f32).min(1.);
                let lift = 0.04 * 16. * t * t * (1. - t) * (1. - t);
                let advance = distance * t * t * t * (10. + t * (-15. + 6. * t));
                let i = 1 + 2 * leg;
                let thigh = &rig[i];
                let shin = &rig[i + 1];
                let a = shin.anchor - thigh.anchor;
                let b = shin.center + shin.rotation * Vec3::Y * shin.half_segment - shin.anchor;
                let target = a + b + Vec3::new(0., lift, advance) - root;
                // Solve the cap centre with the same knee branch as bind.
                let cosine = (target.length_squared() - a.length_squared() - b.length_squared())
                    / (2. * a.length() * b.length());
                if !(-1.0..=1.0).contains(&cosine) {
                    return None;
                }
                let bend = (a.angle_between(b) - cosine.acos()) * thigh.anchor.z.signum();
                let knee = Quat::from_rotation_x(bend);
                let reach = a + knee * b;
                let pitch = (-target.z).atan2(-target.y) - (-reach.z).atan2(-reach.y);
                if bend.abs() > 60_f32.to_radians() || pitch.abs() > 45_f32.to_radians() {
                    return None;
                }
                let hip = Quat::from_rotation_x(pitch);
                let anchor = root + thigh.anchor;
                push(i, anchor + hip * (thigh.center - thigh.anchor), hip);
                push(i + 1, anchor + hip * a + hip * knee * (shin.center - shin.anchor), hip * knee);
            }
            frames.push(frame);
        }
        let end = Self { center_m: (Vec3::from_array(self.center_m) + yaw * Vec3::Z * distance).to_array(), ..self };
        Some(Stride { frames, end, travel })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use bevy::math::Vec3Swizzles;

    #[test]
    fn transfer_keeps_mass_inside_the_support_triangle() {
        let rig = machine();
        let start = Stance { center_m: [0.; 3], yaw_rad: 0. };
        for direction in [Travel::Forward, Travel::Backward] {
            let mut reference = 0.;
            for transfer in [false, true] {
                let stride =
                    start.cycle(&rig, direction, if transfer { Entry::Standing } else { Entry::Uniform }).unwrap();
                let mut worst = f32::INFINITY;
                let mut outside = 0;
                let mut swings = 0;
                for frame in stride.frames() {
                    let mut feet = Vec::new();
                    let mut com = Vec3::ZERO;
                    let mut mass = 0.;
                    for (i, (part, p)) in rig.iter().zip(frame).enumerate() {
                        let center = Vec3::from_array(p.center_m);
                        mass += part.mass;
                        com += center * part.mass;
                        if i > 0 && i.is_multiple_of(2) {
                            let tip = center + Quat::from_array(p.rotation_xyzw) * Vec3::Y * part.half_segment;
                            if tip.y - part.radius < 0.00001 {
                                feet.push(tip.xz());
                            }
                        }
                    }
                    assert!(feet.len() >= 3);
                    if feet.len() == 3 {
                        swings += 1;
                        for i in 0..3 {
                            let a = feet[i];
                            let edge = feet[(i + 1) % 3] - a;
                            let side = edge.perp_dot(feet[(i + 2) % 3] - a).signum();
                            let margin = side * edge.perp_dot((com / mass).xz() - a) / edge.length();
                            worst = worst.min(margin);
                            if margin <= 0. {
                                outside += 1;
                            }
                        }
                    }
                }
                println!(
                    "{direction:?} transfer {transfer} {swings} swing samples, {outside} missed edges, minimum {worst:.6} m"
                );
                assert_eq!(swings, 124);
                if transfer {
                    assert!(worst > 0.010 && worst > 3. * reference);
                } else {
                    reference = worst;
                }
            }
        }
    }
}
