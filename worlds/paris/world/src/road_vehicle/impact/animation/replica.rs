// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

//! Spatial publication of the Paris human on the 60 Hz vehicle clock.
use super::{HumanMotion, RoadImpact};
use crate::road_vehicle::impact::{
    Posture,
    recovery::{Clip, NAMES, Recovery},
};
use crate::road_vehicle::impact::{SUBSTEPS, sound::StrikeEvent};
use bevy::prelude::*;
use osage_dynamics::BodyTransform;
use osage_world_module_api::{
    Audience, EntityIds, InterestAnchors, Reach, RegionSet, Replicated, ReplicatedVisibility, Schema, SpatialInterest,
    TypeSpec, Volatile, WorldModule,
};

include!(concat!(env!("OUT_DIR"), "/paris.impact.v1.rs"));
use root::Mode;

pub(crate) mod footfalls;
pub const FOOTFALL: &str = "paris.impact_footfall/1";
pub const PASSAGE: &str = "paris.impact_passage/1";
pub const ROOT: &str = "paris.impact_root/1";
pub const LIMBS: &str = "paris.impact_limbs/1";
pub const DETAIL_METRES: f32 = 12.;

/// Opt in only on a spatial region. Ordinary walkers keep their existing schema.
pub struct ImpactVisit<W>(pub W);

impl<W: WorldModule> WorldModule for ImpactVisit<W> {
    fn spatial_interest(&self) -> Option<SpatialInterest> {
        self.0.spatial_interest()
    }
    fn actions(&self) -> &'static [&'static str] {
        self.0.actions()
    }
    fn descriptors(&self) -> Vec<u8> {
        let mut bytes = self.0.descriptors();
        bytes.extend_from_slice(include_bytes!(concat!(env!("OUT_DIR"), "/impact_descriptors.bin")));
        bytes
    }
    fn component_types(&self) -> Vec<TypeSpec> {
        let mut types = self.0.component_types();
        for (name, message, description) in [
            (FOOTFALL, "Footfall", "Grounded heel, step sequence and material at the regional tick."),
            (ROOT, "Root", "Physical pelvis, posture and phase of a walking actor."),
            (LIMBS, "Limbs", "Nearby physical human body transforms relative to the pelvis."),
            (PASSAGE, "Passage", "Two acoustic cells and the two poses of their shared door."),
        ] {
            types.push(TypeSpec {
                name: name.into(),
                message_type: format!("paris.impact.v1.{message}"),
                description: description.into(),
                volatile: name != PASSAGE,
            });
        }
        types
    }
}

#[derive(Resource)]
struct Publishing;
#[derive(Component)]
struct Detail(Entity);
#[derive(Component)]
struct Source(Entity);

impl<W: WorldModule> Plugin for ImpactVisit<W> {
    fn build(&self, app: &mut App) {
        assert!(self.spatial_interest().is_some(), "impact detail requires spatial membership");
        self.0.build(app);
        app.insert_resource(Publishing)
            .add_systems(Update, (scope, footfalls::publish).after(RegionSet::World).before(RegionSet::Replicate));
    }
}

// Use the same cell as the source, then narrow the audience to permitted
// anchors inside the detail radius. Recompute even for a sleeping body.
fn scope(world: &mut World) {
    let details = world.query::<(Entity, &Source)>().iter(world).map(|(e, s)| (e, s.0)).collect::<Vec<_>>();
    if details.is_empty() {
        return;
    }
    let anchors = world.resource::<InterestAnchors>();
    let mut positions = std::collections::BTreeMap::new();
    for (&session, &id) in &anchors.0 {
        positions.entry(id).or_insert_with(Vec::new).push(session);
    }
    let mut observers = Vec::new();
    for (id, t, vis) in world.query::<(&Replicated, &Transform, &ReplicatedVisibility)>().iter(world) {
        if let Some(sessions) = positions.get(&id.0) {
            for &session in sessions {
                if vis.audience.permits(session) {
                    observers.push((session, t.translation));
                }
            }
        }
    }
    for (detail, source) in details {
        let Some(pose) = world.get::<Transform>(source).copied() else {
            world.despawn(detail);
            continue;
        };
        let sessions = observers
            .iter()
            .filter_map(|&(session, at)| {
                let vis = world.get::<ReplicatedVisibility>(source)?;
                (vis.audience.permits(session)
                    && at.distance_squared(pose.translation) <= DETAIL_METRES * DETAIL_METRES)
                    .then_some(session)
            })
            .collect();
        world
            .entity_mut(detail)
            .insert((pose, ReplicatedVisibility { reach: Reach::Nearby, audience: Audience::Sessions(sessions) }));
    }
}

const WINDOW: u64 = 6;

#[derive(Component)]
struct Audio {
    vehicle: u64,
    recent: Vec<Onset>,
}

pub(crate) fn track_vehicle(world: &mut World, walker: Entity, vehicle: u64) {
    if world.contains_resource::<Publishing>() {
        world.entity_mut(walker).insert(Audio { vehicle, recent: Vec::new() });
    }
}

/// Keep one cursor per replicated walker for the lifetime of the visit.
/// Consume an entire validated batch atomically, even after a skipped snapshot.
pub struct StrikeCursor {
    walker: u64,
    through: u64,
}

impl StrikeCursor {
    pub fn new(walker: u64) -> Self {
        Self { walker, through: 0 }
    }

    pub fn read(&mut self, snapshot: &Limbs) -> Option<Vec<StrikeEvent>> {
        if self.walker == 0 || self.walker != snapshot.walker || snapshot.onsets.len() > WINDOW as usize {
            return None;
        }
        let mut events = Vec::new();
        let mut previous = 0;
        for o in &snapshot.onsets {
            let point_m: [f32; 3] = o.point_m.as_slice().try_into().ok()?;
            if o.vehicle == 0
                || o.vehicle == self.walker
                || o.tick <= previous
                || snapshot.tick.checked_sub(o.tick)? >= WINDOW
                || o.substep >= u32::from(SUBSTEPS)
                || o.part as usize >= NAMES.len()
                || !Vec3::from_array(point_m).is_finite()
                || !o.work_j.is_finite()
                || o.work_j < 0.
            {
                return None;
            }
            previous = o.tick;
            if o.tick > self.through {
                events.push(StrikeEvent {
                    vehicle: o.vehicle,
                    walker: self.walker,
                    tick: o.tick,
                    substep: o.substep as u8,
                    part: o.part as usize,
                    point_m,
                    work_j: o.work_j,
                });
            }
        }
        self.through = self.through.max(snapshot.tick);
        Some(events)
    }
}

pub(super) fn fall(world: &mut World, entity: Entity, scene: &RoadImpact) {
    if !world.contains_resource::<Publishing>() {
        return;
    }
    if let Some(cue) = scene.impact_cue()
        && let Some(mut audio) = world.get_mut::<Audio>(entity)
    {
        let w = cue.witness;
        let vehicle = audio.vehicle;
        audio.recent.push(Onset {
            vehicle,
            tick: w.tick,
            substep: u32::from(w.substep),
            part: w.part as u32,
            point_m: cue.point_m.into(),
            work_j: cue.work_j,
        });
    }
    let (mode, phase) = match scene.posture() {
        Posture::Driven => (Mode::Driven, 0.),
        Posture::Releasing { strength } => (Mode::Releasing, 1. - strength),
        Posture::Free => (Mode::Free, 0.),
    };
    let parts = scene.parts().map(|p| BodyTransform { center_m: p.center, rotation_xyzw: p.rotation_xyzw });
    publish(world, entity, scene.chassis().tick, mode, phase, parts);
}

pub(super) fn rise(world: &mut World, entity: Entity, scene: &Recovery) {
    if !world.contains_resource::<Publishing>() {
        return;
    }
    let mode = if scene.animated() {
        Mode::Cooldown
    } else {
        match scene.landing().clip {
            Clip::FaceUp => Mode::RiseUp,
            Clip::FaceDown => Mode::RiseDown,
        }
    };
    publish(world, entity, scene.chassis().tick, mode, scene.phase(), scene.parts().iter().copied());
}

fn publish(
    world: &mut World,
    entity: Entity,
    tick: u64,
    mode: Mode,
    phase: f32,
    mut parts: impl Iterator<Item = BodyTransform>,
) {
    let Some(&Replicated(walker)) = world.get(entity) else { return };
    let schema = world.resource::<Schema>();
    let (root_id, limbs_id) = (schema.id(ROOT).unwrap(), schema.id(LIMBS).unwrap());
    let Some(p) = parts.next() else { return };
    let root = Root {
        walker,
        tick,
        mode: mode as i32,
        phase,
        pelvis: p.center_m.into_iter().chain(p.rotation_xyzw).collect(),
    };
    let mut bodies = Vec::with_capacity(196);
    for part in parts {
        let delta = (Vec3::from_array(part.center_m) - Vec3::from_array(p.center_m)) * 1000.;
        let rotation = part.rotation_xyzw.map(|v| v * 32767.);
        for v in delta.to_array().into_iter().chain(rotation) {
            if !v.is_finite() || v.abs() > 32767.5 {
                finish(world, entity);
                return;
            }
            bodies.extend_from_slice(&(v.round() as i16).to_le_bytes());
        }
    }
    if bodies.len() != 196 {
        finish(world, entity);
        return;
    }
    world.entity_mut(entity).entry::<Volatile>().or_default().into_mut().set(root_id, &root);
    let detail = if let Some(detail) = world.get::<Detail>(entity) {
        detail.0
    } else {
        let id = world.resource_mut::<EntityIds>().next_id();
        let child = world.spawn((id, Source(entity))).id();
        world.entity_mut(entity).insert(Detail(child));
        child
    };
    let onsets = world
        .get_mut::<Audio>(entity)
        .map(|mut audio| {
            audio.recent.retain(|o| tick.saturating_sub(o.tick) < WINDOW);
            audio.recent.clone()
        })
        .unwrap_or_default();
    world.entity_mut(detail).insert(Volatile::default().with(limbs_id, &Limbs { walker, tick, bodies, onsets }));
}

pub(super) fn finish(world: &mut World, entity: Entity) {
    world.entity_mut(entity).remove::<Audio>();
    if let Some(Detail(child)) = world.entity_mut(entity).take::<Detail>() {
        world.despawn(child);
        let id = world.resource::<Schema>().id(ROOT).unwrap();
        if let Some(mut values) = world.get_mut::<Volatile>(entity) {
            values.0.remove(&id);
        }
    }
}

impl HumanMotion {
    /// Decode a matched snapshot under an identity scene root. Never combine
    /// volatile values from different walkers or different solver ticks.
    pub fn replica_pose(&self, root: &Root, limbs: &Limbs) -> Result<Vec<Transform>, String> {
        if root.walker != limbs.walker || root.tick != limbs.tick || limbs.bodies.len() != 196 {
            return Err("unmatched physical human snapshot".into());
        }
        let pelvis = self.decode_pelvis(root)?;
        let mut parts = vec![pelvis];
        for chunk in limbs.bodies.as_chunks::<14>().0 {
            let v: [f32; 7] = std::array::from_fn(|i| f32::from(i16::from_le_bytes([chunk[i * 2], chunk[i * 2 + 1]])));
            let center = Vec3::from_array(pelvis.center_m) + Vec3::new(v[0], v[1], v[2]) / 1000.;
            let q = Quat::from_xyzw(v[3], v[4], v[5], v[6]) / 32767.;
            if !q.is_normalized() {
                return Err("invalid limb rotation".into());
            }
            parts.push(BodyTransform { center_m: center.into(), rotation_xyzw: q.normalize().to_array() });
        }
        self.local_pose(&parts)
    }
}

impl Root {
    fn checked_pelvis(&self) -> Result<BodyTransform, String> {
        if self.walker == 0
            || self.pelvis.len() != 7
            || Mode::try_from(self.mode).is_err()
            || !(0.0..=1.).contains(&self.phase)
        {
            return Err("unmatched or invalid physical human snapshot".into());
        }
        let pelvis = BodyTransform {
            center_m: self.pelvis[..3].try_into().unwrap(),
            rotation_xyzw: self.pelvis[3..].try_into().unwrap(),
        };
        if !Vec3::from_array(pelvis.center_m).is_finite() || !Quat::from_array(pelvis.rotation_xyzw).is_normalized() {
            return Err("invalid physical pelvis".into());
        }
        Ok(pelvis)
    }

    /// One horizon-stable focus for both landing orientations, including the handoff to gait.
    pub fn recovery_focus(&self) -> Option<Vec3> {
        if !matches!(self.mode(), Mode::RiseUp | Mode::RiseDown | Mode::Cooldown) {
            return None;
        }
        let pelvis = self.checked_pelvis().ok()?;
        Some(Vec3::from_array(pelvis.center_m) + Vec3::Y * 0.28)
    }
}

impl HumanMotion {
    fn decode_pelvis(&self, root: &Root) -> Result<BodyTransform, String> {
        if !self.rig.iter().map(|p| p.name.as_str()).eq(NAMES) {
            return Err("unmatched or invalid physical human snapshot".into());
        }
        root.checked_pelvis()
    }

    /// Apply a world-space snapshot under the client's interpolated actor.
    /// Input and output use local node transforms in names() order. If detail
    /// is absent or stale, keep the current animation below the pelvis.
    pub fn display_pose(
        &self,
        actor: Transform,
        animated: &[Transform],
        root: &Root,
        detail: Option<&Limbs>,
    ) -> Result<Vec<Transform>, String> {
        if animated.len() != self.bones.len()
            || !actor.translation.is_finite()
            || !actor.rotation.is_normalized()
            || !super::unit(actor.scale)
        {
            return Err("invalid visual skeleton parent".into());
        }
        let mut locals = if let Some(detail) = detail.filter(|d| d.walker == root.walker && d.tick == root.tick) {
            let mut pose = self.replica_pose(root, detail)?;
            // The physical palm ends the chain. Retain the animated curl
            // below it without changing segment lengths or solved wrists.
            for ((bone, local), gait) in self.bones.iter().zip(&mut pose).zip(animated) {
                if bone.in_hand && bone.part.is_none() && gait.rotation.is_normalized() {
                    local.rotation = gait.rotation;
                }
            }
            pose
        } else {
            let pelvis = self.decode_pelvis(root)?;
            let index = self.indices[0];
            let bind = self.bones[index].bind;
            let delta = Quat::from_array(pelvis.rotation_xyzw) * self.rig[0].rotation.inverse();
            let position = Vec3::from_array(pelvis.center_m) + delta * (bind.translation - self.rig[0].center);
            let mut parent = Transform::IDENTITY;
            let mut ancestor = self.bones[index].parent;
            while let Some(i) = ancestor {
                parent = animated[i] * parent;
                ancestor = self.bones[i].parent;
            }
            let mut locals = animated.to_vec();
            locals[index] = Transform::from_translation(parent.rotation.inverse() * (position - parent.translation))
                .with_rotation(parent.rotation.inverse() * delta * bind.rotation);
            locals
        };
        let armature = locals[0];
        let inverse = actor.rotation.inverse();
        locals[0].translation = inverse * (armature.translation - actor.translation);
        locals[0].rotation = inverse * armature.rotation;
        Ok(locals)
    }
}
