// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

//! Mutable visit furniture. The two indexed poses have immutable scene queries.
//! A durable mutation switches which query every clone of the walk grid uses.
use bevy::math::Vec3;
use rapier3d::{
    control::{CharacterLength, KinematicCharacterController},
    prelude::*,
};
use std::{
    fmt,
    sync::{
        Arc,
        atomic::{AtomicBool, Ordering},
    },
};

pub(super) const PLAYER_RADIUS: f32 = 0.30;
const HALF_SEGMENT: f32 = 0.57;
const GAP: f32 = 0.008;

struct Scene {
    poses: [PhysicsWorld; 2],
    lo: Vec3,
    hi: Vec3,
    detached: AtomicBool,
}

#[derive(Clone)]
pub struct BollardCollision(Arc<Scene>);

impl fmt::Debug for BollardCollision {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("BollardCollision").field("lo", &self.0.lo).field("hi", &self.0.hi).finish_non_exhaustive()
    }
}

pub type TriangleMesh = (Vec<[f32; 3]>, Vec<[u32; 3]>);

fn shape((points, indices): TriangleMesh) -> Result<SharedShape, String> {
    if points.is_empty()
        || indices.is_empty()
        || points.iter().flatten().any(|v| !v.is_finite())
        || indices.iter().flatten().any(|&i| i as usize >= points.len())
    {
        return Err("invalid visit triangle mesh".into());
    }
    SharedShape::trimesh(points.into_iter().map(Vector::from_array).collect(), indices).map_err(|e| e.to_string())
}

impl BollardCollision {
    pub fn new(
        road: TriangleMesh,
        model: TriangleMesh,
        anchor: [f32; 3],
        detached: [f32; 3],
        rotation: [f32; 4],
    ) -> Result<Self, String> {
        let rotation = Rotation::from_array(rotation);
        if !rotation.is_normalized() || !anchor.into_iter().chain(detached).all(f32::is_finite) {
            return Err("invalid visit bollard pose".into());
        }
        let mesh = shape(model)?;
        let road = shape(road)?;
        let mut lo = Vec3::splat(f32::INFINITY);
        let mut hi = Vec3::splat(f32::NEG_INFINITY);
        let poses = [
            Pose::from_translation(Vector::from_array(anchor)),
            Pose::from_parts(Vector::from_array(detached), rotation),
        ]
        .map(|pose| {
            let box_ = mesh.compute_aabb(&pose);
            lo = lo.min(Vec3::from_array(box_.mins.to_array()));
            hi = hi.max(Vec3::from_array(box_.maxs.to_array()));
            let mut sim = PhysicsWorld::default();
            sim.insert_collider(ColliderBuilder::new(road.clone()), None);
            sim.insert_collider(ColliderBuilder::new(mesh.clone()).position(pose), None);
            sim.step(); // refresh fixed-collider broadphase once; simulation is read-only from here on
            sim
        });
        Ok(Self(Arc::new(Scene { poses, lo, hi, detached: AtomicBool::new(false) })))
    }

    pub fn set_detached(&self, detached: bool) {
        self.0.detached.store(detached, Ordering::Release);
    }

    pub(super) fn movement(&self, from: Vec3, grid_to: Vec3, radius: f32) -> Vec3 {
        // Use ordinary grid movement away from the two physical footprints. Test the
        // swept segment bounds so a long legacy step cannot jump over the barrier.
        let lo = from.min(grid_to);
        let hi = from.max(grid_to);
        let foot = radius + HALF_SEGMENT;
        let margin = radius + 2. * GAP;
        if hi.x + margin < self.0.lo.x
            || lo.x - margin > self.0.hi.x
            || hi.z + margin < self.0.lo.z
            || lo.z - margin > self.0.hi.z
            || hi.y + 2. * foot < self.0.lo.y
            || lo.y > self.0.hi.y + 0.15
        {
            return grid_to;
        }
        let sim = &self.0.poses[usize::from(self.0.detached.load(Ordering::Acquire))];
        let queries = sim.query_pipeline();
        let control = KinematicCharacterController {
            offset: CharacterLength::Absolute(GAP),
            snap_to_ground: Some(CharacterLength::Absolute(0.065)),
            ..Default::default()
        };
        let capsule = Capsule::new_y(HALF_SEGMENT, radius);
        let pose = Pose::translation(from.x, from.y + foot, from.z);
        let dx = grid_to.x - from.x;
        let dz = grid_to.z - from.z;
        let dt = super::super::walk_steps::DT;
        let mut first_floor = None;
        let mut only_floor = true;
        let mut motion = control.move_shape(
            dt,
            &queries,
            &capsule,
            &pose,
            Vector::new(dx, (-0.6 - 9.81 * dt) * dt, dz),
            |collision| {
                let n = collision.hit.normal1;
                if n.y <= control.max_slope_climb_angle.cos() {
                    only_floor = false;
                } else {
                    first_floor.get_or_insert(n);
                }
            },
        );
        if (dx != 0. || dz != 0.)
            && motion.translation == Vector::ZERO
            && motion.grounded
            && only_floor
            && let Some(n) = first_floor
        {
            motion = control.move_shape(
                dt,
                &queries,
                &capsule,
                &pose,
                Vector::new(dx, -(dx * n.x + dz * n.z) / n.y, dz),
                |_| {},
            );
        }
        from + Vec3::from_array(motion.translation.to_array())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::walk::{Stride, Walk};
    use crate::walk_steps::DT;
    use bevy::math::{Vec2, Vec3Swizzles};

    fn floor_and_post() -> BollardCollision {
        let floor = (vec![[-3., 0., -3.], [-3., 0., 3.], [3., 0., 3.], [3., 0., -3.]], vec![[0, 1, 2], [0, 2, 3]]);
        let post = (vec![[-0.05, 0., 0.], [0.05, 0., 0.], [0.05, 1., 0.], [-0.05, 1., 0.]], vec![[0, 2, 1], [0, 3, 2]]);
        BollardCollision::new(floor, post, [0.; 3], [0.; 3], [0., 0., 0., 1.]).unwrap()
    }

    #[test]
    fn declared_passer_radius_changes_its_sweep_and_floor_limits_still_apply() {
        let grid =
            Walk::new(0.125, 32, 32, Vec2::splat(-2.), vec![0.; 32 * 32], Vec3::ZERO).with_bollard(floor_and_post());
        let stride = Stride { forward: -1., ..Default::default() };
        let stop = |grid: &Walk| {
            let mut p = Vec3::new(0., 0., -1.);
            for _ in 0..100 {
                p = grid.step(p, &stride, DT);
            }
            p.z
        };
        let small = stop(&grid.for_radius(0.12));
        let player = stop(&grid);
        let large = stop(&grid.for_radius(0.42));
        assert!(small > player + 0.12 && player > large + 0.07, "{small} {player} {large}");
        // The physical road extends across a missing strip of walk-grid support.
        let mut h = vec![0.; 32 * 32];
        h[15 * 32..16 * 32].fill(f32::NAN);
        let blocked = Walk::new(0.125, 32, 32, Vec2::splat(-2.), h, Vec3::ZERO).with_bollard(floor_and_post());
        let mut p = Vec3::new(0.19, 0., -1.);
        for _ in 0..100 {
            let next = blocked.step(p, &stride, DT);
            assert!(blocked.clear_segment(p.xz(), next.xz()) && next.z < -0.3, "{p:?} -> {next:?}");
            p = next;
        }
    }
}
