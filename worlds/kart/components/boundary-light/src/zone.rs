// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

//! Replay two poses of a moving mesh inside a fixed world-space envelope.
use super::geometry::{Hit, Prototype, read_variants, relative};
use anyhow::{Context, Result, ensure};
use glam::{Affine3A, Quat, Vec3};
use parry3d::{bounding_volume::Aabb, query::Ray};
use serde::Deserialize;
use std::{path::Path, sync::Arc};

#[derive(Deserialize)]
struct Description {
    model: String,
    second_model: Option<String>,
    kart_trigger_m: Option<f32>,
    min: [f32; 3],
    max: [f32; 3],
    // xyz, quaternion xyzw, uniform scale in world space.
    poses: [[f32; 8]; 2],
}
struct Pose {
    mesh: Arc<Prototype>,
    inverse: Affine3A,
    rotation: Quat,
}
pub struct Zone {
    pub bounds: Aabb,
    pub kart_trigger_m: Option<f32>,
    poses: [Pose; 2],
}
impl Zone {
    pub fn load(file: &Path) -> Result<Self> {
        let d: Description = serde_json::from_slice(&std::fs::read(file)?)?;
        let base = file.parent().context("missing zone folder")?;
        let load_mesh = |name: &str| -> Result<Arc<Prototype>> {
            let mut meshes = read_variants(&base.join(relative(name)?), u64::MAX)?;
            ensure!(meshes.len() == 1, "zone pose requires one mesh root");
            Ok(Arc::new(meshes.pop().unwrap()))
        };
        let first = load_mesh(&d.model)?;
        let second = match d.second_model {
            Some(name) if name != d.model => load_mesh(&name)?,
            _ => first.clone(),
        };
        let (lo, hi) = (Vec3::from(d.min), Vec3::from(d.max));
        ensure!(lo.is_finite() && hi.is_finite() && lo.cmplt(hi).all(), "invalid zone envelope");
        let pose = |p: [f32; 8], mesh: Arc<Prototype>| -> Result<Pose> {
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
            Ok(Pose { mesh, inverse: transform.inverse(), rotation })
        };
        let poses = [pose(d.poses[0], first)?, pose(d.poses[1], second)?];
        ensure!(d.kart_trigger_m.is_none_or(|m| m.is_finite() && m > 0.), "invalid kart trigger radius");
        Ok(Self { kart_trigger_m: d.kart_trigger_m, bounds: Aabb::new(lo, hi), poses })
    }
    pub fn hit(&self, ray: &Ray, pose: usize, limit: f32) -> Option<Hit> {
        let pose = &self.poses[pose];
        let local = Ray::new(pose.inverse.transform_point3(ray.origin), pose.inverse.transform_vector3(ray.dir));
        let mut h = pose.mesh.hit(&local, 0., limit)?;
        h.normal = pose.rotation * h.normal;
        if h.normal.dot(ray.dir) > 0. {
            h.normal = -h.normal
        }
        Some(h)
    }
}
