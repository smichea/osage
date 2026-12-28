// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

//! Predict the first part to touch the chassis over one fixed walking step.
use super::{BodyGrid, HumanMotion, Patrol, PatrolImpact, RADIUS, RoadVehicle, STEP_SECONDS};
use crate::road_vehicle::chassis_vertices;
use bevy::prelude::{Entity, Quat, Transform, Vec3, World};
use osage_world_module_api::Replicated;
use rapier3d::{
    math::Pose,
    parry::{
        query::{NonlinearRigidMotion, cast_shapes_nonlinear},
        shape::{Ball, Capsule, Shape},
    },
};

#[derive(Clone, Copy, Debug)]
pub struct PredictedContact {
    pub entity: Entity,
    pub walker_id: u64,
    pub part: usize,
    /// Relative to the start of the next car step.
    pub time_s: f32,
}

pub enum Approach {
    Clear(Box<RoadVehicle>),
    Contact(PredictedContact, Box<PatrolImpact>),
}

// The centre of mass travels along a segment. Enclose rotations of the
// entire shape about it, including intermediate orientations.
fn bounds(center: Vec3, velocity: Vec3, radius: f32) -> (Vec3, Vec3) {
    let end = center + velocity * STEP_SECONDS;
    (center.min(end) - Vec3::splat(radius), center.max(end) + Vec3::splat(radius))
}

impl HumanMotion {
    /// Check all eligible fixed patrols before advancing this chassis. Neither
    /// branch spends a tick. The host steps the returned owner exactly once.
    pub fn approach(&self, world: &mut World, car: Box<RoadVehicle>, friction: f32) -> Result<Approach, String> {
        let body = &car.sim.bodies[car.chassis];
        let hull = car.sim.colliders[body.colliders()[0]].shape();
        let com = body.local_center_of_mass();
        let motion = NonlinearRigidMotion::new(*body.position(), com, body.linvel(), body.angvel());
        let radius = chassis_vertices().map(|p| Vec3::from_array(p).distance(com)).fold(0., f32::max);
        let (lo, hi) = bounds(body.center_of_mass(), body.linvel(), radius);
        let mut first: Option<PredictedContact> = None;
        for (entity, id, patrol, grid, transform) in
            world.query::<(Entity, &Replicated, &Patrol, &BodyGrid, &Transform)>().iter(world)
        {
            if patrol.gait.suspended || patrol.gait.previous.is_none() || grid.0.radius != RADIUS {
                continue;
            }
            let (samples, velocity) = self.patrol_samples(patrol, *transform)?;
            let poses =
                samples.preview(&self.rig, transform.translation.to_array(), velocity).map_err(|e| e.to_string())?;
            for (part, (p, state)) in self.rig.iter().zip(poses).enumerate() {
                let center = Vec3::from_array(state.center);
                let v = Vec3::from_array(state.linear_velocity);
                let (min, max) = bounds(center, v, p.radius + p.half_segment);
                if min.cmpgt(hi).any() || max.cmplt(lo).any() {
                    continue;
                }
                let limb = NonlinearRigidMotion::new(
                    Pose::from_parts(center, Quat::from_array(state.rotation_xyzw)),
                    Vec3::ZERO,
                    v,
                    state.angular_velocity.into(),
                );
                let (ball, capsule);
                let shape: &dyn Shape = if p.half_segment == 0. {
                    ball = Ball::new(p.radius);
                    &ball
                } else {
                    capsule = Capsule::new_y(p.half_segment, p.radius);
                    &capsule
                };
                let Some(hit) = cast_shapes_nonlinear(&motion, hull, &limb, shape, 0., STEP_SECONDS, true)
                    .map_err(|_| "unsupported patrol shape cast")?
                else {
                    continue;
                };
                let time_s = hit.time_of_impact;
                if !(0.0..=STEP_SECONDS).contains(&time_s) {
                    return Err("invalid predicted contact time".into());
                }
                if first.is_none_or(|old| (time_s, id.0, part) < (old.time_s, old.walker_id, old.part)) {
                    first = Some(PredictedContact { entity, walker_id: id.0, part, time_s });
                }
            }
        }
        let Some(hit) = first else { return Ok(Approach::Clear(car)) };
        let scene = self.take_patrol(world, hit.entity, *car, friction)?;
        Ok(Approach::Contact(hit, Box::new(scene)))
    }
}
