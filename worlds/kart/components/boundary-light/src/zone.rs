// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

//! Replay two poses of a moving mesh inside a fixed world-space envelope.
use super::geometry::{Hit, Prototype, read_variants, relative};
use anyhow::{Context, Result, ensure};
use glam::{Affine3A, Quat, Vec3};
use parry3d::{bounding_volume::Aabb, query::Ray};
use serde::Deserialize;
use std::path::Path;

#[derive(Deserialize)]
struct Description {
    model: String,
    min: [f32; 3],
    max: [f32; 3],
    // xyz, quaternion xyzw, uniform scale in world space.
    poses: [[f32; 8]; 2],
}
struct Pose {
    inverse: Affine3A,
    rotation: Quat,
}
pub struct Zone {
    mesh: Prototype,
    pub bounds: Aabb,
    poses: [Pose; 2],
}
impl Zone {
    pub fn load(file: &Path) -> Result<Self> {
        let d: Description = serde_json::from_slice(&std::fs::read(file)?)?;
        let mut meshes =
            read_variants(&file.parent().context("missing zone folder")?.join(relative(&d.model)?), u64::MAX)?;
        ensure!(meshes.len() == 1, "zone replay requires one mesh root");
        let mesh = meshes.remove(0);
        let (lo, hi) = (Vec3::from(d.min), Vec3::from(d.max));
        ensure!(lo.is_finite() && hi.is_finite() && lo.cmplt(hi).all(), "invalid zone envelope");
        let pose = |p: [f32; 8]| -> Result<Pose> {
            let rotation = Quat::from_xyzw(p[3], p[4], p[5], p[6]);
            ensure!(p.iter().all(|x| x.is_finite()) && rotation.is_normalized() && p[7] > 0., "invalid zone pose");
            let transform =
                Affine3A::from_scale_rotation_translation(Vec3::splat(p[7]), rotation, Vec3::from_slice(&p));
            ensure!(
                mesh.bounds.vertices().iter().all(|v| {
                    let world = transform.transform_point3(*v);
                    world.cmpge(lo).all() && world.cmple(hi).all()
                }),
                "zone pose outside the declared envelope"
            );
            Ok(Pose { inverse: transform.inverse(), rotation })
        };
        let poses = [pose(d.poses[0])?, pose(d.poses[1])?];
        Ok(Self { mesh, bounds: Aabb::new(lo, hi), poses })
    }
    pub fn hit(&self, ray: &Ray, pose: usize, limit: f32) -> Option<Hit> {
        let pose = &self.poses[pose];
        let local = Ray::new(pose.inverse.transform_point3(ray.origin), pose.inverse.transform_vector3(ray.dir));
        let mut h = self.mesh.hit(&local, 0., limit)?;
        h.normal = pose.rotation * h.normal;
        if h.normal.dot(ray.dir) > 0. {
            h.normal = -h.normal
        }
        Some(h)
    }
}
