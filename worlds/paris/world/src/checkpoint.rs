// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

//! A fixed Paris player's state at a full movement tick, independent of a region's local session IDs.
use crate::{
    Ids, Light, Striding, WalkTick, proto,
    walk_steps::{self, Authority},
};
use bevy::prelude::*;
use osage_world_module_api::{
    Discrete, EntityIds, Replicated, Volatile, builtin,
    osage_proto::{components, math, types},
    transform_from_proto, transform_to_proto,
};
use prost::Message;
use std::io;

/// After numbered input reception and player admission, before either movement substep.
#[derive(SystemSet, Clone, Debug, PartialEq, Eq, Hash)]
pub struct BeforeWalk;

/// After both movement substeps, before pose publication and replication.
#[derive(SystemSet, Clone, Debug, PartialEq, Eq, Hash)]
pub struct AfterWalk;

#[derive(Component)]
pub(crate) struct WalkerProxy;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum WalkerRole {
    Simulator,
    Proxy,
}

// Persist semantic component messages. The receiver assigns its own schema type IDs.
// Owner is a process-local routing capability and is deliberately never serialized.
#[derive(Clone, PartialEq, Message)]
pub struct WalkerCheckpoint {
    #[prost(uint64, tag = "1")]
    pub tick: u64,
    #[prost(uint64, tag = "2")]
    pub actor: u64,
    #[prost(bytes = "vec", tag = "3")]
    pub manifest: Vec<u8>,
    #[prost(bytes = "vec", tag = "4")]
    pub namespace: Vec<u8>,
    #[prost(message, required, tag = "5")]
    pub transform: components::Transform,
    #[prost(message, required, tag = "6")]
    pub controller: components::Controller,
    #[prost(message, required, tag = "7")]
    pub walker: proto::Walker,
    #[prost(message, required, tag = "8")]
    pub velocity: math::Vec3,
    #[prost(uint64, tag = "9")]
    pub applied: u64,
    #[prost(message, repeated, tag = "10")]
    pub pending: Vec<proto::Stroll>,
}

fn invalid(message: &'static str) -> io::Error {
    io::Error::new(io::ErrorKind::InvalidData, message)
}

/// A dedicated peer world contains one already-admitted imported actor and cannot allocate IDs.
#[derive(Resource)]
pub(crate) struct ImportedLedger(pub [u8; 16]);

fn binding(world: &World) -> io::Result<([u8; 32], [u8; 16])> {
    if !world.contains_resource::<WalkTick>() {
        return Err(invalid("walker checkpoint requires fixed Paris walking"));
    }
    let manifest = world
        .get_resource::<Light>()
        .and_then(|l| l.manifest_sha256)
        .ok_or_else(|| invalid("missing walker manifest"))?;
    let namespace = world
        .get_resource::<EntityIds>()
        .and_then(|ids| ids.recovery_namespace().map(|(ns, _)| ns))
        .or_else(|| world.get_resource::<ImportedLedger>().map(|binding| binding.0))
        .ok_or_else(|| invalid("missing walker ID ledger"))?;
    Ok((manifest, namespace))
}

fn player(world: &World, entity: Entity) -> io::Result<(components::Controller, proto::Walker)> {
    let ids = world.resource::<Ids>();
    let discrete = world.get::<Discrete>(entity).ok_or_else(|| invalid("walker has no discrete state"))?;
    let bytes = |id| discrete.0.get(&id).map(Vec::as_slice).ok_or_else(|| invalid("missing walker component"));
    let controller = components::Controller::decode(bytes(ids.controller)?)?;
    let walker = proto::Walker::decode(bytes(ids.walker)?)?;
    if components::ContentRef::decode(bytes(ids.content_ref)?)? != builtin(types::BUILTIN_AVATAR) {
        return Err(invalid("unexpected walker content"));
    }
    Ok((controller, walker))
}

pub fn find_actor(world: &mut World, actor: u64) -> io::Result<Option<Entity>> {
    let mut query = world.query_filtered::<(Entity, &Replicated), Without<crate::tag_geometry::display::DisplayOnly>>();
    let mut matching = query.iter(world).filter(|(_, id)| id.0 == actor);
    let entity = matching.next().map(|(e, _)| e);
    if matching.next().is_some() {
        return Err(invalid("duplicate walker ID"));
    }
    Ok(entity)
}

/// Freeze or resume only this player's movement. Its local gateway ownership stays on the same entity.
pub fn set_role(world: &mut World, entity: Entity, role: WalkerRole) -> io::Result<()> {
    if world.get::<Striding>(entity).is_none() {
        return Err(invalid("role target is not a player walker"));
    }
    let mut actor = world.entity_mut(entity);
    match role {
        WalkerRole::Simulator => {
            actor.remove::<WalkerProxy>();
        }
        WalkerRole::Proxy => {
            actor.insert(WalkerProxy);
        }
    }
    Ok(())
}

impl WalkerCheckpoint {
    /// Read this particular actor at the coordinator's completed movement tick.
    pub fn capture(world: &World, entity: Entity, tick: u64) -> io::Result<Self> {
        let (manifest, namespace) = binding(world)?;
        let state = world.get::<Striding>(entity).ok_or_else(|| invalid("checkpoint target is not a player walker"))?;
        if !state.sequenced && state.sequence != 0 {
            return Err(invalid("legacy stroll is not a fixed, numbered input stream"));
        }
        let transform = world.get::<Transform>(entity).ok_or_else(|| invalid("missing walker transform"))?;
        let actor = world.get::<Replicated>(entity).ok_or_else(|| invalid("missing walker ID"))?.0;
        let (controller, walker) = player(world, entity)?;
        let v = state.velocity;
        let checkpoint = Self {
            tick,
            actor,
            manifest: manifest.into(),
            namespace: namespace.into(),
            transform: transform_to_proto(transform),
            controller,
            walker,
            velocity: math::Vec3 { x: v.x, y: v.y, z: v.z },
            applied: state.steps.applied,
            pending: state.steps.queued(),
        };
        checkpoint.validate_fields(actor, &checkpoint.controller.per_world_id)?;
        Ok(checkpoint)
    }

    fn validate_fields(&self, actor: u64, principal: &str) -> io::Result<()> {
        if actor == 0
            || self.actor != actor
            || principal.is_empty()
            || self.controller.per_world_id != principal
            || !matches!(
                components::ControllerKind::try_from(self.controller.kind),
                Ok(components::ControllerKind::Human | components::ControllerKind::Agent)
            )
            || self.walker.passer_by
            || self.walker.collision_radius_m.is_some()
        {
            return Err(invalid("walker identity or controller mismatch"));
        }
        let transform = transform_from_proto(&self.transform);
        if self.transform.translation.is_none()
            || self.transform.rotation.is_none()
            || self.transform.scale.is_none()
            || !transform.translation.is_finite()
            || !transform.rotation.is_normalized()
            || transform.scale != Vec3::ONE
            || !Vec3::new(self.velocity.x, self.velocity.y, self.velocity.z).is_finite()
        {
            return Err(invalid("invalid walker transform or velocity"));
        }
        Ok(())
    }

    /// Admit a relayed packet with the same contiguous window and first-accepted-wins rule as local inputs.
    pub fn accept(&mut self, packet: proto::WalkSteps, last: u64) -> bool {
        let Some(mut steps) = Authority::from_queue(self.applied, &self.pending) else { return false };
        if !steps.receive(packet, last) {
            return false;
        }
        self.pending = steps.queued();
        true
    }

    /// Apply a committed image by replicated ID. A newly imported actor has no local Owner.
    pub fn install(
        &self,
        world: &mut World,
        expected_actor: u64,
        principal: &str,
        role: WalkerRole,
    ) -> io::Result<Entity> {
        let (manifest, namespace) = binding(world)?;
        if self.manifest != manifest || self.namespace != namespace {
            return Err(invalid("walker checkpoint belongs to another manifest or ledger"));
        }
        self.validate_fields(expected_actor, principal)?;
        let steps =
            Authority::from_queue(self.applied, &self.pending).ok_or_else(|| invalid("invalid walker input queue"))?;
        let existing = find_actor(world, self.actor)?;
        if let Some(entity) = existing {
            if world.get::<Striding>(entity).is_none()
                || player(world, entity)? != (self.controller.clone(), self.walker)
            {
                return Err(invalid("walker checkpoint conflicts with a local identity"));
            }
        } else {
            world
                .get_resource::<EntityIds>()
                .ok_or_else(|| invalid("worker cannot admit another walker"))?
                .validate_shared_id(namespace, self.actor)?;
        }
        let transform = transform_from_proto(&self.transform);
        let ids = *world.resource::<Ids>();
        let entity = existing.unwrap_or_else(|| {
            let discrete = Discrete::default()
                .with(ids.walker, &self.walker)
                .with(ids.controller, &self.controller)
                .with(ids.content_ref, &builtin(types::BUILTIN_AVATAR));
            // Promote the display slot in place. The gateway keeps the stable
            // replicated entity through the gain of real simulation authority.
            let mut replicas =
                world.query_filtered::<(Entity, &Replicated), With<crate::tag_geometry::display::DisplayOnly>>();
            let display = replicas.iter(world).find(|(_, id)| id.0 == self.actor).map(|(e, _)| e);
            if let Some(e) = display {
                world.entity_mut(e).remove::<(crate::tag_geometry::display::DisplayOnly, osage_world_module_api::MirrorTransformSource)>().insert(discrete);
                e
            } else {
                world.spawn((Replicated(self.actor), discrete)).id()
            }
        });
        let v = self.velocity;
        world.entity_mut(entity).insert((
            transform,
            Striding { steps, sequenced: true, velocity: Vec3::new(v.x, v.y, v.z), ..Default::default() },
        ));
        world
            .get_mut::<Volatile>(entity)
            .unwrap()
            .set(ids.walk_pose, &walk_steps::pose(self.applied, transform.translation));
        set_role(world, entity, role)?;
        Ok(entity)
    }
}
