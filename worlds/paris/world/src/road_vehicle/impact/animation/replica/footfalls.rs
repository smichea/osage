// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

//! Capture a stride and its support together before session-specific packet thinning.
use super::{FOOTFALL, Footfall};
use crate::{Grid, Striding, TICK_HZ, walk::Walk};
use bevy::prelude::*;
use osage_world_module_api::{Owner, Replicated, Schema, Tick, Volatile};
use rapier3d::prelude::{Ray, SharedShape, Vector};
use serde::Deserialize;
use std::{collections::HashMap, sync::Arc};

#[derive(Deserialize)]
struct Contact {
    scene_sha256: String,
    shapes: Vec<Shape>,
}

#[derive(Deserialize)]
struct Shape {
    positions: Vec<f32>,
    indices: Vec<u32>,
    #[serde(rename = "footstepMaterial")]
    material: Option<String>,
}

#[derive(Debug)]
pub(crate) struct Ground {
    mesh: SharedShape,
    paving: Vec<bool>,
}

impl Walk {
    pub fn with_footstep_materials(mut self, bytes: &[u8], visual: &str) -> anyhow::Result<Self> {
        let contact: Contact = serde_json::from_slice(bytes)?;
        anyhow::ensure!(contact.scene_sha256 == visual, "footstep contact scene mismatch");
        let (mut vertices, mut triangles, mut paving) = (Vec::new(), Vec::new(), Vec::new());
        for shape in contact.shapes {
            let stone = match shape.material.as_deref() {
                Some("paving") => true,
                None | Some("asphalt") => false,
                _ => anyhow::bail!("unknown footstep material"),
            };
            let (points, trailing) = shape.positions.as_chunks::<3>();
            let (faces, rest) = shape.indices.as_chunks::<3>();
            anyhow::ensure!(
                trailing.is_empty()
                    && rest.is_empty()
                    && shape.positions.iter().all(|v| v.is_finite())
                    && shape.indices.iter().all(|&i| (i as usize) < points.len()),
                "invalid footstep triangles"
            );
            let offset = u32::try_from(vertices.len())?;
            offset.checked_add(u32::try_from(points.len())?).ok_or_else(|| anyhow::anyhow!("too many vertices"))?;
            vertices.extend(points.iter().copied().map(Vector::from_array));
            triangles.extend(faces.iter().map(|f| f.map(|i| i + offset)));
            paving.extend(std::iter::repeat_n(stone, faces.len()));
        }
        let mesh = SharedShape::trimesh(vertices, triangles).map_err(|e| anyhow::anyhow!("{e}"))?;
        self.footsteps = Some(Arc::new(Ground { mesh, paving }));
        Ok(self)
    }

    pub fn paving_at(&self, feet: Vec3) -> bool {
        let Some(ground) = &self.footsteps else { return false };
        // Match the browser controller's capsule centre and support allowance.
        let ray = Ray::new(Vector::from_array((feet + Vec3::Y * 0.87).to_array()), Vector::NEG_Y);
        ground
            .mesh
            .cast_local_ray_and_get_normal(&ray, 0.96, true)
            .is_some_and(|hit| ground.paving.get(hit.subshape as usize) == Some(&true))
    }
}

pub(super) struct Gait {
    feet: Vec3,
    last: u64,
    progress: f32,
    sequence: u32,
    onset: Option<u64>,
}

type Players = (With<Owner>, With<Striding>);

pub(super) fn publish(
    tick: Res<Tick>,
    schema: Res<Schema>,
    grid: Res<Grid>,
    mut walkers: Query<(&Replicated, &Transform, &mut Volatile), Players>,
    mut gaits: Local<HashMap<u64, Gait>>,
) {
    let Some(kind) = schema.id(FOOTFALL) else { return };
    let now = tick.0;
    for (actor, pose, mut data) in &mut walkers {
        let feet = pose.translation;
        let gait = gaits.entry(actor.0).or_insert(Gait { feet, last: now, progress: 0., sequence: 0, onset: None });
        if gait.onset.is_some_and(|t| now.saturating_sub(t) >= 3) {
            data.0.remove(&kind);
            gait.onset = None;
        }
        let delta = feet - gait.feet;
        let travel = delta.x.hypot(delta.z);
        let elapsed = now.saturating_sub(gait.last);
        gait.feet = feet;
        gait.last = now;
        if !feet.is_finite() || !travel.is_finite() || elapsed != 1 || travel > 3. {
            gait.progress = 0.;
            continue;
        }
        // D-273. Walk_Loop covers two steps in 40 frames at 30 Hz.
        let speed = travel * TICK_HZ as f32;
        let length = if speed > 2.5 { 1.59 } else { 0.979 * (20. / 30.) };
        gait.progress += travel / length;
        if gait.progress < 1. {
            continue;
        }
        gait.progress %= 1.;
        gait.sequence = gait.sequence.wrapping_add(1).max(1);
        gait.onset = Some(now);
        data.set(
            kind,
            &Footfall {
                tick: now,
                sequence: gait.sequence,
                feet_m: feet.to_array().into(),
                speed_mps: speed.clamp(0.2, 5.),
                paving: grid.0.paving_at(feet),
            },
        );
    }
    gaits.retain(|_, g| g.last == now);
}
