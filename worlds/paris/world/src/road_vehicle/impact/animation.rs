// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

//! Bind a named glTF motion and live model-space samples to a physical rig.
use bevy::prelude::{Quat, Transform, Vec3};
use gltf::animation::{Interpolation, util::ReadOutputs};
use osage_dynamics::{AnimatedBody, AnimationHandoff, BodyTransform, Part};
use std::collections::{HashMap, HashSet};

struct Bone {
    name: String,
    parent: Option<usize>,
    local: Transform,
    bind: Transform,
    part: Option<usize>,
    in_hand: bool,
}

enum Values {
    Position(Vec<Vec3>),
    Rotation(Vec<Quat>),
}
struct Track {
    bone: usize,
    times: Vec<f32>,
    values: Values,
}

/// A named rigid skeletal clip. Inputs are the installed model
/// document and animation GLB. No external buffers or textures are opened.
pub struct HumanMotion {
    bones: Vec<Bone>,
    indices: Vec<usize>,
    tracks: Vec<Track>,
    duration: f32,
    rig: Vec<Part>,
    recovery: std::sync::Arc<[matching::RiseMotion]>,
}

fn unit(scale: Vec3) -> bool {
    scale.is_finite() && (scale - Vec3::ONE).abs().max_element() < 0.0001
}

impl HumanMotion {
    pub fn load(model: &[u8], library: &[u8], name: &str, rig: &[Part]) -> Result<Self, String> {
        let model = gltf::Gltf::from_slice(model).map_err(|e| e.to_string())?;
        let source = gltf::Gltf::from_slice(library).map_err(|e| e.to_string())?;
        let blob = source.blob.as_deref().ok_or("animation library needs an embedded buffer")?;
        let clip = source.animations().find(|a| a.name() == Some(name)).ok_or("missing motion")?;
        let mut bones: Vec<Bone> = Vec::new();
        let mut ids = HashMap::new();
        let root = model.nodes().find(|n| n.name() == Some("Armature")).ok_or("missing armature")?;
        let mut stack = vec![(root, None::<usize>)];
        while let Some((node, parent)) = stack.pop() {
            if node.mesh().is_some() {
                continue;
            }
            let key = node.name().ok_or("unnamed bone")?.to_owned();
            let index = bones.len();
            if ids.insert(key.clone(), index).is_some() {
                return Err("duplicate bone".into());
            }
            let (t, r, s) = node.transform().decomposed();
            let local = Transform::from_translation(t.into()).with_rotation(Quat::from_array(r));
            if !unit(s.into()) || !local.rotation.is_normalized() || !local.translation.is_finite() {
                return Err("invalid or scaled bind transform".into());
            }
            let bind = parent.map_or(local, |i| bones[i].bind * local);
            let in_hand =
                parent.is_some_and(|i| bones[i].in_hand || matches!(bones[i].name.as_str(), "hand_l" | "hand_r"));
            bones.push(Bone { name: key, parent, local, bind, part: None, in_hand });
            stack.extend(node.children().map(|n| (n, Some(index))));
        }
        let mut indices = Vec::new();
        if rig.is_empty() {
            return Err("empty rig".into());
        }
        for (i, p) in rig.iter().enumerate() {
            let index = *ids.get(&p.name).ok_or_else(|| format!("missing bone {}", p.name))?;
            if !p.center.is_finite()
                || !p.anchor.is_finite()
                || !p.rotation.is_normalized()
                || !p.joint_rotation.is_normalized()
                || !p.limits_deg.iter().all(|[lo, hi]| (-180.0..=0.).contains(lo) && (0.0..=180.).contains(hi))
            {
                return Err("invalid bind pose or joint limits".into());
            }
            if bones[index].part.replace(i).is_some()
                || !match p.parent {
                    None => i == 0,
                    Some(j) => j < i,
                }
            {
                return Err("expected unique parent-first parts".into());
            }
            indices.push(index);
        }
        // The visual tree may include extra vertebrae and clavicles.
        // Its closest mapped ancestor must still own the physical joint.
        for (&index, p) in indices.iter().zip(rig) {
            let mut ancestor = bones[index].parent;
            while let Some(j) = ancestor {
                if bones[j].part.is_some() {
                    break;
                }
                ancestor = bones[j].parent;
            }
            if ancestor.and_then(|j| bones[j].part) != p.parent {
                return Err("incompatible joint hierarchy".into());
            }
        }
        let mut tracks = Vec::new();
        let mut duration = 0_f32;
        let mut rotations = HashSet::new();
        let mut translations = HashSet::new();
        for channel in clip.channels() {
            let target = channel.target().node();
            // KinemIQ adds a terminal head marker absent from the city skin.
            if target.name() == Some("head_leaf")
                && !ids.contains_key("head_leaf")
                && target.children().next().is_none()
            {
                continue;
            }
            let bone = *ids.get(target.name().ok_or("unnamed motion target")?).ok_or("unknown motion target")?;
            if channel.sampler().interpolation() != Interpolation::Linear {
                return Err("expected linear motion keys".into());
            }
            let reader = channel.reader(|b| (b.index() == 0).then_some(blob));
            let times: Vec<_> = reader.read_inputs().ok_or("missing times")?.collect();
            if times.is_empty()
                || times[0] != 0.
                || !times.iter().all(|v| v.is_finite())
                || times.windows(2).any(|p| p[1] <= p[0])
            {
                return Err("invalid motion times".into());
            }
            let values = match reader.read_outputs().ok_or("missing keys")? {
                ReadOutputs::Translations(keys) => {
                    let keys: Vec<_> = keys.map(Vec3::from_array).collect();
                    if !translations.insert(bone) || keys.len() != times.len() || !keys.iter().all(|t| t.is_finite()) {
                        return Err("invalid translations".into());
                    }
                    Values::Position(keys)
                }
                ReadOutputs::Rotations(keys) => {
                    let keys: Vec<_> = keys.into_f32().map(Quat::from_array).collect();
                    if !rotations.insert(bone) || keys.len() != times.len() || !keys.iter().all(|q| q.is_normalized()) {
                        return Err("invalid rotations".into());
                    }
                    Values::Rotation(keys)
                }
                ReadOutputs::Scales(keys) if keys.clone().all(|s| unit(s.into())) => continue,
                _ => return Err("expected rigid motion".into()),
            };
            duration = duration.max(*times.last().unwrap());
            tracks.push(Track { bone, times, values });
        }
        if duration <= 0. || !indices.iter().all(|i| rotations.contains(i)) {
            return Err("incomplete animated rig".into());
        }
        Ok(Self { bones, indices, tracks, duration, rig: rig.to_vec(), recovery: Default::default() })
    }

    pub fn duration_s(&self) -> f32 {
        self.duration
    }

    /// The order for live model transforms and reconstructed local tracks.
    pub fn names(&self) -> impl Iterator<Item = &str> {
        self.bones.iter().map(|b| b.name.as_str())
    }

    /// Sample model-space transforms on the same hierarchy as the skin.
    pub fn sample(&self, seconds: f32) -> Result<Vec<Transform>, String> {
        if !seconds.is_finite() {
            return Err("invalid phase".into());
        }
        self.sample_once(seconds.rem_euclid(self.duration))
    }

    /// Hold both endpoints for non-cyclic actions such as getting up.
    pub fn sample_once(&self, seconds: f32) -> Result<Vec<Transform>, String> {
        if !seconds.is_finite() {
            return Err("invalid phase".into());
        }
        let time = seconds.clamp(0., self.duration);
        let mut pose: Vec<_> = self.bones.iter().map(|b| b.local).collect();
        for track in &self.tracks {
            let end = track.times.partition_point(|&key| key <= time).min(track.times.len() - 1);
            let start = end.saturating_sub(1);
            let t = if start == end {
                0.
            } else {
                ((time - track.times[start]) / (track.times[end] - track.times[start])).min(1.)
            };
            let bone = &mut pose[track.bone];
            match &track.values {
                Values::Position(v) => bone.translation = v[start].lerp(v[end], t),
                Values::Rotation(v) => bone.rotation = v[start].slerp(v[end], t),
            }
        }
        for (i, bone) in self.bones.iter().enumerate() {
            if let Some(j) = bone.parent {
                pose[i] = pose[j] * pose[i];
            }
        }
        Ok(pose)
    }

    /// Convert two model-space frames, including a possible change in
    /// heading. Translation of the shared reference frame belongs to RigStart.
    pub fn handoff(&self, frames: [(&[Transform], f32); 2], interval_s: f32) -> Result<AnimationHandoff, String> {
        if !interval_s.is_finite() || interval_s <= 0. {
            return Err("invalid frame interval".into());
        }
        let [a, b] = frames.map(|(pose, yaw)| self.project(pose, yaw));
        let parts = self
            .rig
            .iter()
            .zip(a?)
            .zip(b?)
            .map(|((p, previous), current)| AnimatedBody { name: p.name.clone(), previous, current })
            .collect();
        Ok(AnimationHandoff { sample_interval_s: interval_s, parts })
    }

    fn project(&self, pose: &[Transform], yaw: f32) -> Result<Vec<BodyTransform>, String> {
        if pose.len() != self.bones.len() || !yaw.is_finite() {
            return Err("invalid skeleton or heading".into());
        }
        let heading = Quat::from_rotation_y(yaw);
        let mut changes: Vec<Quat> = Vec::new();
        let mut centers: Vec<Vec3> = Vec::new();
        let mut out = Vec::new();
        for (p, &i) in self.rig.iter().zip(&self.indices) {
            let sampled = pose[i];
            if !unit(sampled.scale) || !sampled.translation.is_finite() || !sampled.rotation.is_normalized() {
                return Err("invalid live bone".into());
            }
            let bind = self.bones[i].bind;
            let raw = heading * sampled.rotation * bind.rotation.inverse();
            let (change, center) = if let Some(j) = p.parent {
                // Animation can contain extra spine and shoulder bones.
                // Keep physical hinge axes and shared anchor positions exact.
                let local = p.joint_rotation.inverse() * changes[j].inverse() * raw * p.joint_rotation;
                let local = if local.w < 0. { -local } else { local };
                let mut v = local.xyz().to_array();
                for (value, [lo, hi]) in v.iter_mut().zip(p.limits_deg) {
                    *value = value.clamp((0.5 * lo.to_radians()).sin(), (0.5 * hi.to_radians()).sin());
                }
                let v = Vec3::from_array(v);
                let limited = Quat::from_xyzw(v.x, v.y, v.z, (1. - v.length_squared()).max(0.).sqrt()).normalize();
                let change = changes[j] * p.joint_rotation * limited * p.joint_rotation.inverse();
                let center = centers[j] + changes[j] * (p.anchor - self.rig[j].center) - change * (p.anchor - p.center);
                (change, center)
            } else {
                (raw, heading * sampled.translation + raw * (p.center - bind.translation))
            };
            changes.push(change);
            centers.push(center);
            out.push(BodyTransform { center_m: center.to_array(), rotation_xyzw: (change * p.rotation).to_array() });
        }
        Ok(out)
    }

    /// Recover local bone transforms for the armature under an identity
    /// scene root. Unmapped bones retain their local bind offsets.
    pub fn local_pose(&self, bodies: &[BodyTransform]) -> Result<Vec<Transform>, String> {
        if bodies.len() != self.rig.len() {
            return Err("body count mismatch".into());
        }
        let mut globals: Vec<Transform> = Vec::new();
        let mut locals = Vec::new();
        for bone in &self.bones {
            let parent = bone.parent.map_or(Transform::IDENTITY, |j| globals[j]);
            let local = if let Some(i) = bone.part {
                let body = bodies[i];
                let center = Vec3::from_array(body.center_m);
                let rotation = Quat::from_array(body.rotation_xyzw);
                if !center.is_finite() || !rotation.is_normalized() {
                    return Err("invalid solved pose".into());
                }
                let delta = rotation * self.rig[i].rotation.inverse();
                let position = center + delta * (bone.bind.translation - self.rig[i].center);
                Transform::from_translation(parent.rotation.inverse() * (position - parent.translation))
                    .with_rotation(parent.rotation.inverse() * delta * bone.bind.rotation)
            } else {
                bone.local
            };
            globals.push(parent * local);
            locals.push(local);
        }
        Ok(locals)
    }
}

use bevy::math::DVec3;
pub mod acoustics;
pub mod matching;
pub mod replica;
mod sweep;
pub use sweep::{Approach, PredictedContact};

use super::{RoadImpact, RoadVehicle, STEP_SECONDS, recovery::Recovery};
use crate::{
    passers::{BodyGrid, Patrol},
    walk::{RADIUS, WALK},
};
use bevy::prelude::{Entity, Vec3Swizzles, World};
use osage_dynamics::RigStart;

/// One server patrol transferred to the road solver. Keep its replicated
/// entity and stationary avoidance disc while physics owns the movement.
pub struct PatrolImpact {
    entity: Entity,
    impact: RoadImpact,
}

impl HumanMotion {
    /// Call after a fixed walking step, before integrating the car again.
    /// The clip runs at nominal speed at WALK and pauses at a signal.
    pub fn take_patrol(
        &self,
        world: &mut World,
        entity: Entity,
        car: RoadVehicle,
        friction: f32,
    ) -> Result<PatrolImpact, String> {
        let patrol = world.get::<Patrol>(entity).ok_or("missing patrol")?;
        if patrol.gait.suspended || world.get::<BodyGrid>(entity).is_none_or(|body| body.0.radius != RADIUS) {
            return Err("expected active human patrol with standard footprint".into());
        }
        let b = *world.get::<Transform>(entity).ok_or("missing patrol transform")?;
        let (animation, velocity_m_s) = self.patrol_samples(patrol, b)?;
        let start = RigStart { origin_m: b.translation.to_array(), velocity_m_s, animation: Some(&animation) };
        let mut impact = RoadImpact::from_rig(car, &self.rig, start, friction)?;
        impact.recovery = self.recovery.clone();
        world.get_mut::<Patrol>(entity).unwrap().suspend();
        Ok(PatrolImpact { entity, impact })
    }

    fn patrol_samples(&self, patrol: &Patrol, b: Transform) -> Result<(AnimationHandoff, [f32; 3]), String> {
        let a = patrol.gait.previous.ok_or("no fixed patrol step")?;
        let delta = b.translation - a.translation;
        let phase = |distance: f64| (distance / f64::from(WALK)).rem_euclid(f64::from(self.duration)) as f32;
        let previous = self.sample(phase(patrol.gait.distance_m - f64::from(delta.xz().length())))?;
        let current = self.sample(phase(patrol.gait.distance_m))?;
        // Paris walkers look down local -Z. The physical human faces +Z.
        let yaw = |t: Transform| {
            let facing = t.rotation * Vec3::NEG_Z;
            facing.x.atan2(facing.z)
        };
        let animation = self.handoff([(&previous, yaw(a)), (&current, yaw(b))], STEP_SECONDS)?;
        Ok((animation, (delta / STEP_SECONDS).to_array()))
    }
}

pub struct PatrolRecovery {
    return_path: Vec<Vec3>,
    entity: Entity,
    recovery: Recovery,
}

impl PatrolImpact {
    pub fn scene(&self) -> &RoadImpact {
        &self.impact
    }

    /// Keep the disc under the pelvis until a landing is reserved.
    pub fn step(
        &mut self,
        world: &mut World,
        input: super::DriverInput,
        observe: impl FnMut(u8, &RoadImpact, &[super::Witness]),
    ) -> Result<(), String> {
        let grid = world.get::<BodyGrid>(self.entity).ok_or("missing patrol grid")?.0.clone();
        let mut transform = world.get_mut::<Transform>(self.entity).ok_or("missing patrol transform")?;
        self.impact.step(input, observe);
        let pelvis = Vec3::from_array(self.impact.parts().next().unwrap().center);
        transform.translation = Vec3::new(pelvis.x, grid.ground(pelvis.xz()).unwrap_or(pelvis.y), pelvis.z);
        replica::fall(world, self.entity, &self.impact);
        Ok(())
    }

    /// The host checks other occupants and holds the landing. Only reserve
    /// a point from which the original next waypoint is still reachable.
    pub fn try_recover(
        self,
        world: &mut World,
        mut reserve: impl FnMut(super::recovery::Landing) -> bool,
    ) -> Result<PatrolRecovery, Box<Self>> {
        let entity = self.entity;
        let (Some(grid), Some(patrol), Some(_)) =
            (world.get::<BodyGrid>(entity), world.get::<Patrol>(entity), world.get::<Transform>(entity))
        else {
            return Err(Box::new(self));
        };
        let mut return_path = Vec::new();
        let recovery = self
            .impact
            .try_recover(&grid.0, |landing| {
                let Some(path) = patrol.return_path(&grid.0, landing.feet_m.into()) else { return false };
                if !reserve(landing) {
                    return false;
                }
                return_path = path;
                true
            })
            .map_err(|impact| Box::new(Self { entity, impact: *impact }))?;
        let landing = recovery.landing();
        let mut transform = world.get_mut::<Transform>(entity).unwrap();
        transform.translation = landing.feet_m.into();
        transform.rotation = Quat::from_rotation_y(landing.yaw_rad + std::f32::consts::PI);
        replica::rise(world, entity, &recovery);
        Ok(PatrolRecovery { entity, recovery, return_path })
    }
}

impl PatrolRecovery {
    pub fn scene(&self) -> &Recovery {
        &self.recovery
    }

    pub fn step(&mut self, world: &mut World, input: super::DriverInput) {
        self.recovery.step(input);
        replica::rise(world, self.entity, &self.recovery);
    }

    pub fn resume(self, world: &mut World) -> Result<RoadVehicle, Box<Self>> {
        let Some(mut patrol) = world.get_mut::<Patrol>(self.entity) else {
            return Err(Box::new(self));
        };
        if !self.recovery.can_reactivate() || !patrol.gait.suspended {
            return Err(Box::new(self));
        }
        let (car, _) = match self.recovery.finish() {
            Ok(done) => done,
            Err(recovery) => return Err(Box::new(Self { recovery: *recovery, ..self })),
        };
        patrol.gait = Default::default();
        patrol.gait.restarting = true;
        patrol.gait.return_path = self.return_path;
        replica::finish(world, self.entity);
        Ok(car)
    }
}
