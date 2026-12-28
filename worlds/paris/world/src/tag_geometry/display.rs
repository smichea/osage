// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

//! Reliable sporting poses for an exact, fully assembled regional tick.
use super::{Geometry, RegionalTagHistory};
use crate::{proto, tag, types};
use bevy::prelude::*;
use osage_world_module_api::{
    Audience, Discrete, Reach, Replicated, ReplicatedVisibility, Schema, Tick, builtin, osage_proto::types as core,
    transform_to_proto,
};
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, HashMap};

#[derive(Clone, Copy, PartialEq, Serialize, Deserialize)]
pub(super) struct AvatarVisual {
    pub look: u64,
    pub orientation: [f32; 4],
    pub scale: [f32; 3],
}

#[derive(Clone, Copy, PartialEq, Serialize, Deserialize)]
pub(super) struct GateVisual {
    pub id: u64,
    pub bounds: [f32; 3],
    pub scale: [f32; 3],
}

/// This replica participates only in presentation, never in movement or adjudication.
#[derive(Component)]
pub(crate) struct DisplayOnly;

enum Shape {
    Walker { look: u64, score: proto::TagPlayer },
    Gate([f32; 3]),
}

struct Object {
    pose: Transform,
    shape: Shape,
}

impl Geometry {
    fn objects(self, store: &tag::TagStore) -> Option<BTreeMap<u64, Object>> {
        let mut objects = BTreeMap::new();
        for avatar in self.avatars {
            let visual = avatar.visual?;
            let score = store.state(avatar.principal.as_deref()?);
            let pose = Transform {
                translation: avatar.feet.into(),
                rotation: Quat::from_array(visual.orientation),
                scale: visual.scale.into(),
            };
            let shape = Shape::Walker { look: visual.look, score };
            if objects.insert(avatar.id, Object { pose, shape }).is_some() {
                return None;
            }
        }
        for gate in self.blockers? {
            let visual = gate.visual?;
            let pose = Transform {
                translation: gate.centre.into(),
                rotation: Quat::from_array(gate.orientation),
                scale: visual.scale.into(),
            };
            if objects.insert(visual.id, Object { pose, shape: Shape::Gate(visual.bounds) }).is_some() {
                return None;
            }
        }
        Some(objects)
    }
}

struct Ids {
    walker: u32,
    player: u32,
    gate: u32,
    display: u32,
    content: u32,
    world: u32,
}
impl Ids {
    fn new(schema: &Schema) -> Self {
        let id = |name| schema.id(name).expect("regional sporting presentation schema");
        Self {
            walker: id(types::WALKER),
            player: id(tag::PLAYER),
            gate: id(tag::GATE),
            display: id(tag::DISPLAY),
            content: id(core::CONTENT_REF),
            world: id(types::WORLD),
        }
    }
}

impl Object {
    fn components(&self, ids: &Ids) -> (Discrete, Reach) {
        match &self.shape {
            Shape::Walker { look, score } => (
                Discrete::default()
                    .with(ids.content, &builtin(core::BUILTIN_AVATAR))
                    .with(ids.walker, &proto::Walker { look: *look, passer_by: false, collision_radius_m: None })
                    .with(ids.player, score),
                Reach::Nearby,
            ),
            Shape::Gate([x, y, z]) => (
                Discrete::default().with(
                    ids.gate,
                    &proto::TagGate { half_extents: Some(proto::tag_attempt::Point { x: *x, y: *y, z: *z }) },
                ),
                Reach::Global,
            ),
        }
    }
}

pub(crate) fn publish(world: &mut World) {
    let begin = tracing::enabled!(target: "osage_update_stages", tracing::Level::TRACE).then(tag::timing::now);
    let tick = world.resource::<Tick>().0;
    let ids = Ids::new(world.resource::<Schema>());
    let objects = world
        .resource::<RegionalTagHistory>()
        .wait_frame(tick, true)
        .ok()
        .and_then(|view| view.objects(world.resource::<tag::TagStore>()));
    let assembled_us = begin.map(|_| tag::timing::now());
    let mut present = HashMap::new();
    let mut scene = None;
    let mut obsolete = Vec::new();
    let mut clear = Vec::new();
    let mut compatible = true;
    let mut q = world.query::<(Entity, &Replicated, Option<&Discrete>, Has<DisplayOnly>)>();
    for (entity, id, d, mirror) in q.iter(world) {
        let has = |ty| d.is_some_and(|values| values.0.contains_key(&ty));
        if has(ids.world) {
            compatible &= !objects.as_ref().is_some_and(|all| all.contains_key(&id.0));
            assert!(scene.replace(entity).is_none(), "multiple Paris scenes");
            continue;
        }
        if let Some(object) = objects.as_ref().and_then(|all| all.get(&id.0)) {
            let known = match object.shape {
                Shape::Walker { .. } => has(ids.walker),
                Shape::Gate(_) => has(ids.gate),
            };
            compatible &= known && present.insert(id.0, (entity, mirror)).is_none();
        }
        if mirror {
            obsolete.push((entity, id.0));
        } else if has(ids.display) {
            clear.push((entity, id.0));
        }
    }
    let objects = objects.filter(|_| compatible);
    let retained = |id: &u64| objects.as_ref().is_some_and(|all| all.contains_key(id));
    for (entity, id) in obsolete {
        if !retained(&id) {
            world.despawn(entity);
        }
    }
    for (entity, id) in clear {
        if !retained(&id) {
            world.get_mut::<Discrete>(entity).unwrap().0.remove(&ids.display);
        }
    }
    let complete = objects.is_some();
    for (id, object) in objects.into_iter().flatten() {
        let pose = transform_to_proto(&object.pose);
        let marker = proto::TagDisplay {
            tick,
            complete: true,
            pose: Some(proto::tag_display::Pose {
                translation: pose.translation,
                rotation: pose.rotation,
                scale: if object.pose.scale == Vec3::ONE { None } else { pose.scale },
            }),
        };
        match present.get(&id) {
            Some(&(entity, false)) => {
                world.get_mut::<Discrete>(entity).unwrap().set(ids.display, &marker);
            }
            entity => {
                let (mut discrete, reach) = object.components(&ids);
                discrete.set(ids.display, &marker);
                let change = match &object.shape {
                    Shape::Walker { score, .. }
                        if tracing::enabled!(target:"osage_score_component",tracing::Level::TRACE)
                            && entity.is_none_or(|(entity, _)| {
                                world
                                    .get::<Discrete>(*entity)
                                    .and_then(|d| d.get::<proto::TagPlayer>(ids.player))
                                    .as_ref()
                                    != Some(score)
                            }) =>
                    {
                        Some((tag::timing::now(), score))
                    }
                    _ => None,
                };
                let projecting = matches!(object.shape, Shape::Walker { .. });
                let mirror = if let Some(&(entity, true)) = entity {
                    world.entity_mut(entity).insert((object.pose, discrete)).id()
                } else {
                    world
                        .spawn((
                            Replicated(id),
                            DisplayOnly,
                            object.pose,
                            discrete,
                            ReplicatedVisibility { reach, audience: Audience::Everyone },
                        ))
                        .id()
                };
                if projecting && !world.entity(mirror).contains::<osage_world_module_api::MirrorTransformSource>() {
                    world.entity_mut(mirror).insert(osage_world_module_api::MirrorTransformSource(ids.display));
                }
                if let Some((start, score)) = change {
                    tag::timing::component(id, tick, score, "mirror", start);
                }
            }
        }
    }
    world
        .get_mut::<Discrete>(scene.expect("Paris scene for regional sporting presentation"))
        .unwrap()
        .set(ids.display, &proto::TagDisplay { tick, complete, pose: None });
    if let Some(begin_us) = begin {
        tracing::trace!(target: "osage_update_stages", stage = "display", tick,
            begin_us, assembled_us, end_us = tag::timing::now(), complete);
    }
}
