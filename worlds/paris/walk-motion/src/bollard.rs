// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

//! Mutable visit furniture. The two indexed poses have immutable scene queries.
//! A durable mutation switches which query every clone of the walk grid uses.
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

pub const PLAYER_RADIUS: f32 = 0.30;
const HALF_SEGMENT: f32 = 0.57;
const GAP: f32 = 0.008;

struct Scene {
    poses: [PhysicsWorld; 2],
    lo: Vector,
    hi: Vector,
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
        let mut lo = Vector::splat(f32::INFINITY);
        let mut hi = Vector::splat(f32::NEG_INFINITY);
        let poses = [
            Pose::from_translation(Vector::from_array(anchor)),
            Pose::from_parts(Vector::from_array(detached), rotation),
        ]
        .map(|pose| {
            let bounds = mesh.compute_aabb(&pose);
            lo = lo.min(bounds.mins);
            hi = hi.max(bounds.maxs);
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

    pub fn nearby(&self, from: [f32; 3], to: [f32; 3], radius: f32) -> bool {
        let from = Vector::from_array(from);
        let grid_to = Vector::from_array(to);
        // Use ordinary grid movement away from the two physical footprints. Test the
        // swept segment bounds so a long legacy step cannot jump over the barrier.
        let lo = from.min(grid_to);
        let hi = from.max(grid_to);
        let foot = radius + HALF_SEGMENT;
        let margin = radius + 2. * GAP;
        !(hi.x + margin < self.0.lo.x
            || lo.x - margin > self.0.hi.x
            || hi.z + margin < self.0.lo.z
            || lo.z - margin > self.0.hi.z
            || hi.y + 2. * foot < self.0.lo.y
            || lo.y > self.0.hi.y + 0.15)
    }

    pub fn movement(&self, from: [f32; 3], grid_to: [f32; 3], radius: f32) -> [f32; 3] {
        if !self.nearby(from, grid_to, radius) {
            return grid_to;
        }
        let from = Vector::from_array(from);
        let grid_to = Vector::from_array(grid_to);
        let foot = radius + HALF_SEGMENT;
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
        let dt = 1. / 60.;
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
        (from + motion.translation).to_array()
    }
}
