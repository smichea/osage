// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

//! World Module Interface, phase 1 (D-030, LICENSE-EXCEPTIONS §C): what a
//! world's rules see of the region. These bindings are permissive (MIT OR
//! Apache-2.0): a world module that uses only them, Bevy and its own code may
//! carry the licence of its authors' choice. A world is a Bevy plugin plus the
//! component types it adds to the core ones; the region replicates what it
//! spawns, routes intents to it and tells it who comes and goes. The engine
//! provides these mechanisms; the game is the world's.
//!
//! A world spawns entities with [`Replicated`] (an id from [`EntityIds`]), a
//! `Transform`, and its component values in [`Discrete`] (reliable) and
//! [`Volatile`] (latest value wins, sent as datagrams). An entity with an
//! [`Owner`] receives that session's intents and leaves with it. World
//! systems go in [`RegionSet::World`].

use std::{
    collections::{BTreeMap, BTreeSet},
    num::NonZeroU16,
};

pub mod schema;

use std::{io, ops::RangeInclusive, time::SystemTime};

pub use bevy;
use bevy::prelude::*;
pub use osage_proto;
use osage_proto::{components, v0::Role};
pub use schema::Schema;

/// What kind of participant a session is.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum SessionKind {
    Human,
    Agent,
    Bridge,
}

/// Microseconds since the Unix epoch on the server's clock: the time clients
/// receive in state datagrams and `TimeSync`.
pub fn server_time_us() -> u64 {
    SystemTime::now().duration_since(SystemTime::UNIX_EPOCH).map_or(0, |d| d.as_micros() as u64)
}

/// A world's rules: a Bevy plugin plus the component types it adds.
pub trait WorldModule: Plugin {
    /// Opt into per-session spatial replication. Existing worlds share the full region.
    fn spatial_interest(&self) -> Option<SpatialInterest> {
        None
    }

    /// Reliable actions handled by this world. Unknown names are rejected by the region.
    fn actions(&self) -> &'static [&'static str] {
        &[]
    }

    /// Component types the world adds to the core ones; their ids follow the
    /// core ids, in this order.
    fn component_types(&self) -> Vec<TypeSpec> {
        Vec::new()
    }

    /// Encoded `FileDescriptorSet` with the messages of those types (files the
    /// core already has are ignored).
    fn descriptors(&self) -> Vec<u8> {
        Vec::new()
    }
}

/// A component type announced in the Welcome.
pub struct TypeSpec {
    /// Namespaced and versioned, e.g. `kart.state/1`.
    pub name: String,
    /// Fully qualified protobuf message, e.g. `kart.v1.KartState`.
    pub message_type: String,
    pub volatile: bool,
    /// What it means, and for an intent what sending it does: read by people
    /// and AI agents.
    pub description: String,
}

/// Phases of a region tick: the region handles its inputs, then the world's
/// systems run, then the region replicates what changed.
#[derive(SystemSet, Debug, Clone, PartialEq, Eq, Hash)]
pub enum RegionSet {
    Receive,
    World,
    Replicate,
}

/// World-unique id of a replicated entity, stable across region handoffs
/// (ADR-0002 §5); take it from [`EntityIds`].
#[derive(Component, Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub struct Replicated(pub u64);

/// Offer this entity's unchanged Transform for replication every N
/// regional ticks, staggered by public ID. Changes and ordinary keyframes
/// are still eligible immediately. Audience, bandwidth and transport
/// constraints still apply. Does not refresh other volatile components.
#[derive(Component, Clone, Copy, Debug)]
pub struct TransformRefresh(pub std::num::NonZeroU32);

/// The world's selected reliable source for a presentation-only mirror's Transform.
/// Publication verifies its current tick and exact pose; local controlled bodies are excluded.
#[derive(Component)]
pub struct MirrorTransformSource(pub u32);

/// Issues positive world entity IDs. By default a single region starts at one.
#[derive(Resource)]
pub struct EntityIds {
    recovery: Option<([u8; 16], u64)>,
    shared: Option<SharedValidation>,
    issued: u64,
    through: u64,
    reserve: Option<Box<dyn FnMut() -> io::Result<RangeInclusive<u64>> + Send + Sync>>,
}

struct SharedValidation {
    owned: Vec<RangeInclusive<u64>>,
    validate: Box<dyn Fn(u64, u64) -> io::Result<()> + Send + Sync>,
}

impl Default for EntityIds {
    fn default() -> Self {
        Self { recovery: None, shared: None, issued: 0, through: u64::MAX, reserve: None }
    }
}

impl EntityIds {
    /// Reserve an initial block now, then another only when the previous one is spent.
    /// The provider must commit disjoint, increasing ranges before returning them.
    pub fn with_reservations(
        reserve: impl FnMut() -> io::Result<RangeInclusive<u64>> + Send + Sync + 'static,
    ) -> io::Result<Self> {
        let mut ids = Self { recovery: None, shared: None, issued: 0, through: 0, reserve: Some(Box::new(reserve)) };
        ids.refill()?;
        Ok(ids)
    }

    /// A durable provider also supplies its permanent identity, so a world can
    /// validate a persisted ID against the range preceding the initial block.
    pub fn with_durable_reservations(
        namespace: [u8; 16],
        reserve: impl FnMut() -> io::Result<RangeInclusive<u64>> + Send + Sync + 'static,
    ) -> io::Result<Self> {
        let mut ids = Self::with_reservations(reserve)?;
        ids.recovery = Some((namespace, ids.issued));
        Ok(ids)
    }

    /// A shared ledger can also check IDs reserved by other live allocators.
    /// The validator receives the remote ID and the inclusive end of the latest local reservation.
    pub fn with_shared_reservations(
        namespace: [u8; 16],
        reserve: impl FnMut() -> io::Result<RangeInclusive<u64>> + Send + Sync + 'static,
        validate: impl Fn(u64, u64) -> io::Result<()> + Send + Sync + 'static,
    ) -> io::Result<Self> {
        let mut ids = Self::with_durable_reservations(namespace, reserve)?;
        let first_reservation = ids.issued + 1..=ids.through;
        ids.shared = Some(SharedValidation { owned: vec![first_reservation], validate: Box::new(validate) });
        Ok(ids)
    }

    /// Check the reserved ID of an object that another allocator created.
    /// The object's journal supplies the proof of its identity within that reservation.
    pub fn validate_shared_id(&self, namespace: [u8; 16], entity: u64) -> io::Result<()> {
        let shared = self.shared.as_ref().ok_or_else(|| io::Error::other("shared entity ID validation unavailable"))?;
        if self.recovery_namespace().map(|(id, _)| id) != Some(namespace) || entity == 0 {
            return Err(io::Error::new(io::ErrorKind::InvalidData, "invalid shared entity ID or namespace"));
        }
        let slot = shared.owned.partition_point(|block| *block.end() < entity);
        if shared.owned.get(slot).is_some_and(|block| block.contains(&entity)) {
            return Err(io::Error::new(io::ErrorKind::InvalidData, "shared entity ID belongs to the local allocator"));
        }
        (shared.validate)(entity, self.through)
    }

    /// Durable ledger identity and inclusive limit for restoring IDs from earlier runs.
    pub fn recovery_namespace(&self) -> Option<([u8; 16], u64)> {
        self.recovery
    }

    fn refill(&mut self) -> io::Result<()> {
        let reserve = self.reserve.as_mut().ok_or_else(|| io::Error::other("world entity ID space exhausted"))?;
        let range = reserve()?;
        if range.is_empty() || *range.start() <= self.through {
            return Err(io::Error::new(io::ErrorKind::InvalidData, "invalid or overlapping entity ID reservation"));
        }
        self.issued = range.start() - 1;
        self.through = *range.end();
        if let Some(shared) = &mut self.shared {
            if let Some(last) = shared.owned.last_mut().filter(|last| *last.end() == self.issued) {
                *last = *last.start()..=self.through;
            } else {
                shared.owned.push(range);
            }
        }
        Ok(())
    }

    /// An exhausted or unavailable reservation never falls back to local numbering.
    pub fn try_next_id(&mut self) -> io::Result<Replicated> {
        if self.issued == self.through {
            self.refill()?;
        }
        self.issued += 1;
        Ok(Replicated(self.issued))
    }

    /// Existing spawning systems treat failure to obtain a unique ID as fatal.
    pub fn next_id(&mut self) -> Replicated {
        self.try_next_id().expect("cannot allocate a world entity ID")
    }
}

/// Reliable components of an entity, encoded, by type id: clients receive
/// them on entering and every change after.
#[derive(Component, Clone, Debug, Default)]
pub struct Discrete(pub BTreeMap<u32, Vec<u8>>);

/// Volatile components besides the transform, encoded, by type id: sent in
/// state datagrams when they change, latest value wins.
#[derive(Component, Clone, Debug, Default)]
pub struct Volatile(pub BTreeMap<u32, Vec<u8>>);

macro_rules! encoded_map {
    ($type:ident) => {
        impl $type {
            pub fn with(mut self, type_id: u32, value: &impl prost::Message) -> Self {
                self.0.insert(type_id, value.encode_to_vec());
                self
            }

            pub fn set(&mut self, type_id: u32, value: &impl prost::Message) {
                self.0.insert(type_id, value.encode_to_vec());
            }

            pub fn get<M: prost::Message + Default>(&self, type_id: u32) -> Option<M> {
                M::decode(self.0.get(&type_id)?.as_slice()).ok()
            }
        }
    };
}
encoded_map!(Discrete);
encoded_map!(Volatile);

/// The session whose intents drive this entity; the entity leaves with it.
#[derive(Component, Clone, Copy, Debug, PartialEq, Eq)]
pub struct Owner(pub u64);

/// Spatial replication in the region's local X/Z plane. The square around an
/// anchor includes cells within `radius_cells` on either axis.
#[derive(Clone, Copy, Debug)]
pub struct SpatialInterest {
    pub cell_metres: NonZeroU16,
    pub radius_cells: u8,
}

/// Optional per-session budget for volatile protobuf payloads in a spatial world, in bytes per
/// simulation second. Lifecycle snapshots and discrete events remain on the reliable path.
#[derive(Resource, Clone, Copy, Debug)]
pub struct VolatileBandwidth(pub std::num::NonZeroU32);

/// Optional volatile component type whose pending changes age at half speed
/// away from the session's interest anchor. Requires spatial bandwidth pacing.
/// This changes scheduling only. Visibility and reliable snapshots are unchanged.
#[derive(Resource, Clone, Copy, Debug)]
pub struct BackgroundVolatile(pub u32);

/// Optional presentation projection for one paced volatile type outside the
/// reader's anchor. Called on a private copy at selection, before byte accounting.
/// A deferred value may be evaluated repeatedly. Keep this function pure.
#[derive(Resource)]
pub struct RemoteVolatileProjection {
    pub kind: u32,
    pub project: fn(&mut Vec<u8>, Vec3),
}

/// World-selected audience of a replicated entity. In a spatial world an
/// entity without this component is hidden, including from its owner.
#[derive(Component, Clone, Debug)]
pub struct ReplicatedVisibility {
    pub reach: Reach,
    pub audience: Audience,
}

/// Which selectors can include an authorized entity.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Reach {
    Global,
    Nearby,
    NearbyOrSubscribed,
}

#[derive(Clone, Debug)]
pub enum Audience {
    Everyone,
    Sessions(BTreeSet<u64>),
}

impl Audience {
    pub fn permits(&self, session: u64) -> bool {
        match self {
            Self::Everyone => true,
            Self::Sessions(sessions) => sessions.contains(&session),
        }
    }
}

/// World-selected anchor entity ID per session. The region resolves its
/// authoritative transform and checks its audience before using its cells.
#[derive(Resource, Default)]
pub struct InterestAnchors(pub BTreeMap<u64, u64>);

/// The current region tick, as stamped on state datagrams.
#[derive(Resource, Default, Clone, Copy, Debug)]
pub struct Tick(pub u64);

/// A session joined the world.
#[derive(Message, Clone, Debug)]
pub struct Joined {
    pub session: u64,
    pub kind: SessionKind,
    pub role: Role,
    /// Its `osage.controller/1`: kind and per-world identifier.
    pub controller: components::Controller,
}

/// A registered world action from a session authenticated by the gateway.
#[derive(Message)]
pub struct WorldAction {
    pub session: u64,
    pub kind: SessionKind,
    pub role: Role,
    pub principal: String,
    pub persistent_identity: bool,
    pub request: osage_proto::v0::ActionRequest,
}

/// A bounded, nonblocking submission to a world worker whose authority is independent
/// of simulation time. Install this resource during startup to accept the named action
/// from admitted sessions while the region tick is waiting. The worker must check the
/// live authority at commit and return the result to the original session.
#[derive(Resource)]
pub struct IndependentAction {
    pub name: &'static str,
    pub submit: Box<ActionSubmission>,
}

/// Accept an authenticated request without waiting for the action to complete.
pub type ActionSubmission = dyn Fn(WorldAction, &ActionReplySink) + Send + Sync;

/// A nonblocking route back to the ingress gateway. Retain only for an in-flight action.
pub type ActionReplySink = std::sync::Arc<dyn Fn(WorldActionReply) + Send + Sync>;

/// A world's reply, routed to the originating session.
#[derive(Message)]
pub struct WorldActionReply {
    pub session: u64,
    pub result: osage_proto::v0::ActionResult,
}

/// A session left; the entities it owned are gone.
#[derive(Message, Clone, Copy, Debug)]
pub struct Left {
    pub session: u64,
}

/// An intent from a session, for an entity it owns.
#[derive(Message, Clone, Debug)]
pub struct IntentReceived {
    pub session: u64,
    pub entity: Entity,
    pub sequence: u64,
    pub type_id: u32,
    pub value: Vec<u8>,
}

/// The core encoding of a Bevy transform.
pub fn transform_to_proto(transform: &Transform) -> components::Transform {
    let vec3 = |v: Vec3| osage_proto::math::Vec3 { x: v.x, y: v.y, z: v.z };
    let q = transform.rotation;
    components::Transform {
        translation: Some(vec3(transform.translation)),
        rotation: Some(osage_proto::math::Quat { x: q.x, y: q.y, z: q.z, w: q.w }),
        scale: Some(vec3(transform.scale)),
    }
}

pub fn transform_from_proto(t: &components::Transform) -> Transform {
    let vec3 = |v: Option<osage_proto::math::Vec3>, default: Vec3| v.map_or(default, |v| Vec3::new(v.x, v.y, v.z));
    Transform {
        translation: vec3(t.translation, Vec3::ZERO),
        rotation: t.rotation.map_or(Quat::IDENTITY, |q| Quat::from_xyzw(q.x, q.y, q.z, q.w)),
        scale: vec3(t.scale, Vec3::ONE),
    }
}

/// A built-in shape every client draws (`osage:builtin/…`).
pub fn builtin(uri: &str) -> components::ContentRef {
    components::ContentRef {
        uri: uri.to_owned(),
        kind: components::ContentKind::Builtin.into(),
        tiers: vec![osage_proto::v0::Tier::T0Headless.into()],
        ..default()
    }
}

#[test]
fn an_overlapping_reservation_cannot_reissue_an_entity_id() {
    let mut blocks = [41..=42, 42..=43, 61..=62].into_iter();
    let mut ids = EntityIds::with_durable_reservations([7; 16], move || Ok(blocks.next().unwrap())).unwrap();
    assert_eq!(ids.try_next_id().unwrap().0, 41);
    assert_eq!(ids.try_next_id().unwrap().0, 42);
    assert_eq!(ids.try_next_id().unwrap_err().kind(), io::ErrorKind::InvalidData);
    assert_eq!(ids.try_next_id().unwrap().0, 61);
    assert_eq!(ids.recovery_namespace(), Some(([7; 16], 40)));
}
