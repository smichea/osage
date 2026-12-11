// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

//! Replay two poses of a moving mesh inside a fixed world-space envelope.
use super::forest::{self, Leg};
use super::geometry::{Hit, Prototype, read_variants, relative};
use anyhow::{Context, Result, ensure};
use glam::{Affine3A, Quat, Vec3};
use parry3d::{bounding_volume::Aabb, query::Ray};
use serde::Deserialize;
use std::{
    collections::HashMap,
    path::{Path, PathBuf},
    sync::Arc,
};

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
        Self::load_shared(file, &mut HashMap::new())
    }
    pub fn load_shared(file: &Path, cache: &mut HashMap<PathBuf, Arc<Prototype>>) -> Result<Self> {
        let d: Description = serde_json::from_slice(&std::fs::read(file)?)?;
        let base = file.parent().context("missing zone folder")?;
        let mut load_mesh = |name: &str| -> Result<Arc<Prototype>> {
            let path = base.join(relative(name)?).canonicalize()?;
            if let Some(mesh) = cache.get(&path) {
                return Ok(mesh.clone());
            }
            let mut meshes = read_variants(&path, u64::MAX)?;
            ensure!(meshes.len() == 1, "zone pose requires one mesh root");
            let mesh = Arc::new(meshes.pop().unwrap());
            cache.insert(path, mesh.clone());
            Ok(mesh)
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

/// Resolve moving blockers before paging fixed geometry behind them.
pub fn travel(forest: &forest::Forest, groups: &[Zone], state: u32, ray: &Ray, sky_visibility: bool) -> (Leg, u32) {
    let mut entries = [f32::INFINITY; 32];
    let mut end = f32::MAX;
    let mut winner = None;
    for (i, zone) in groups.iter().enumerate() {
        if let Some((entry, _)) = forest::segment(zone.bounds, ray, end) {
            entries[i] = entry;
            if let Some(hit) = zone.hit(ray, ((state >> i) & 1) as usize, end) {
                if sky_visibility {
                    // This group alone blocks the sky until its pose changes.
                    return (Leg { hit: Some(hit), crossings: 0, first: None, last: None }, 1 << i);
                }
                end = hit.t;
                winner = Some((i, hit));
            }
        }
    }
    // Fixed geometry wins an exact depth tie, as in the single-zone path.
    let mut leg = forest.walk_until(ray, true, end.next_up().min(f32::MAX), |_| {});
    if sky_visibility && leg.hit.is_some() {
        return (leg, 0);
    }
    let mut touched = 0;
    if let Some((i, hit)) = winner
        && leg.hit.is_none_or(|fixed| hit.t < fixed.t)
    {
        leg.hit = Some(hit);
        touched |= 1 << i;
    }
    end = leg.hit.map_or(f32::MAX, |h| h.t);
    for (i, zone) in groups.iter().enumerate() {
        // Among moving groups, an earlier group in the list owns a coincident surface.
        let cap = if winner.is_some_and(|(id, _)| touched & (1 << id) != 0 && i < id) {
            end.next_up().min(f32::MAX)
        } else {
            end
        };
        if touched & (1 << i) == 0
            && entries[i] <= cap
            && zone.hit(ray, (((state >> i) & 1) ^ 1) as usize, cap).is_some()
        {
            touched |= 1 << i;
        }
    }
    (leg, touched)
}
