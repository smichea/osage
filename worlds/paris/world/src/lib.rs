// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

//! The Paris world: a walk in a street of Paris, Amazon Lumberyard's Bistro
//! (D-136). A world module (D-030): the engine replicates, the rules are
//! here.
//!
//! Walkers — people and AI agents — stroll on foot over the street's walk
//! grid ([`walk`]), told by `paris.stroll/1` intents where to go and where
//! to face; each client predicts its own with the same steps. Around each
//! walker, its client traces the 9 cubes of 3 m of its block; all else
//! reaches it as the light coming into that block ([`tiles`]), which a
//! server beside the world sends as the walker's place and speed ask —
//! [`Walkers`] tells it where each is.

mod arrivals;
pub mod bollard;
pub mod checkpoint;
pub mod contact;
mod contact_visit;
pub use contact_visit::ContactVisit;
mod fixed_walk;
pub mod handoff;
mod journal;
pub mod tag;
pub use fixed_walk::{FixedParisWalk, WalkTick};
pub mod door;
#[cfg(feature = "road-animation")]
#[path = "../../../ville-paris/src/people/human.rs"]
pub mod human_profile;
mod passers;
pub use passers::roster::ResidentClock;
pub mod road_queue;
pub mod road_vehicle;
pub mod road_visit;
mod spatial;
pub use spatial::SpatialParis;
pub mod tag_geometry;
pub mod tiles;
pub mod walk;
pub mod walk_steps;
mod weather;

use std::{
    collections::HashMap,
    sync::{Arc, Mutex},
    time::Duration,
};

use bevy::prelude::*;
use osage_world_module_api::{
    Discrete, EntityIds, IntentReceived, Owner, RegionSet, Replicated, Schema, Tick, TypeSpec, Volatile, WorldModule,
    osage_proto::types as core,
};
use prost::Message as _;

/// Generated from `proto/paris/v1/paris.proto`.
pub mod proto {
    include!(concat!(env!("OUT_DIR"), "/paris.v1.rs"));
    include!(concat!(env!("OUT_DIR"), "/paris.notice.v1.rs"));
}

/// Encoded descriptor set of the Paris messages.
pub const DESCRIPTORS: &[u8] = include_bytes!(concat!(env!("OUT_DIR"), "/paris_descriptors.bin"));

/// Names of the Paris world's component types.
pub mod types {
    pub const STROLL: &str = "paris.stroll/1";
    pub const WALK_STEPS: &str = "paris.walk_steps/1";
    pub const PRIVATE_OPENING: &str = "paris.private_opening/1";
    pub const WALK_POSE: &str = "paris.walk_pose/1";
    pub const ROAD_SOUND: &str = "paris.road_sound/1";
    pub const ROAD_VEHICLE: &str = "paris.road_vehicle/1";
    pub const WALKER: &str = "paris.walker/1";
    pub const CONTACT: &str = "paris.contact/1";
    pub const DOOR: &str = "paris.door/1";
    pub const WORLD: &str = "paris.world/1";
}

/// Region ticks a second.
pub const TICK_HZ: u32 = 30;
/// A walker stops this long after its last intent.
const INTENT_LIFETIME: Duration = Duration::from_millis(500);

/// Where a walker's eyes are and where it goes, m/s.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Seen {
    pub eyes: Vec3,
    pub velocity: Vec3,
}

/// Every walker as last seen, by its replicated id: for the server that
/// sends them the light, on a thread of its own.
#[derive(Resource, Clone, Default)]
pub struct Walkers(pub Arc<Mutex<HashMap<u64, Seen>>>);

/// The Paris world on a walk grid.
pub struct ParisWorld {
    /// Persistent interaction state for the optional shared visit.
    pub door: Option<door::DoorStore>,
    pub walk: Arc<walk::Walk>,
    pub walkers: Walkers,
    /// The port of the server of light beside the world, announced to
    /// clients (0: none), and how far ahead it sends, seconds.
    pub light_port: u16,
    pub horizon: f32,
    /// Exact manifest bytes of the selected mapped visit.
    pub manifest_sha256: Option<[u8; 32]>,
}

#[derive(Resource)]
struct Grid(Arc<walk::Walk>);

#[derive(Resource, Clone, Copy)]
struct Ids {
    stroll: u32,
    walk_steps: u32,
    walk_pose: u32,
    walker: u32,
    content_ref: u32,
    controller: u32,
}

#[derive(Resource, Clone, Copy)]
struct Light {
    port: u16,
    horizon: f32,
    manifest_sha256: Option<[u8; 32]>,
}

impl Light {
    fn descriptor(&self) -> proto::World {
        let mut world = proto::World { light_port: u32::from(self.port), horizon: self.horizon, ..default() };
        if let Some(digest) = self.manifest_sha256 {
            world.manifest_sha256 = digest.to_vec();
            world.weather = weather::shower();
            world.weather_hz = TICK_HZ;
        }
        world
    }
}

/// A walker's latest stride, and when it came.
#[derive(Component, Default)]
#[require(Volatile)]
struct Striding {
    stride: walk::Stride,
    steps: walk_steps::Authority,
    /// Present only while the handed-off walker consumes an input batch whose
    /// physical door constraint was certified independently of other residents.
    batch_grid: Option<Arc<walk::Walk>>,
    sequenced: bool,
    sequence: u64,
    received: Duration,
    velocity: Vec3,
}

impl Plugin for ParisWorld {
    fn build(&self, app: &mut App) {
        if let Some(door) = &self.door {
            door.install(app);
        }
        app.insert_resource(Grid(self.walk.clone()))
            .insert_resource(self.walkers.clone())
            .insert_resource(Light {
                port: self.light_port,
                horizon: self.horizon,
                manifest_sha256: self.manifest_sha256,
            })
            .add_systems(Startup, (ids, passers::spawn, passers::roster::checkpoint::recover).chain());
        if app.world().contains_resource::<WalkTick>() {
            fixed_walk::install(app);
        } else {
            app.add_systems(
                Update,
                (stroll, step, arrivals::admit, passers::advance, tell).chain().in_set(RegionSet::World),
            );
        }
    }
}

impl WorldModule for ParisWorld {
    fn actions(&self) -> &'static [&'static str] {
        if self.door.is_some() { &[door::SET] } else { &[] }
    }

    fn component_types(&self) -> Vec<TypeSpec> {
        let mut types = vec![
            TypeSpec {
                name: types::STROLL.to_owned(),
                message_type: "paris.v1.Stroll".to_owned(),
                volatile: false,
                description: "Intent for your walker: forward and right (-1..1) relative to where it faces, the \
                              heading it faces (radians about y, 0 facing -z), and whether it runs. It stops 0.5 s \
                              after the last one."
                    .to_owned(),
            },
            TypeSpec {
                name: types::WALKER.to_owned(),
                message_type: "paris.v1.Walker".to_owned(),
                volatile: false,
                description:
                    "The walker’s appearance seed, passer-by status and horizontal collision radius in metres."
                        .to_owned(),
            },
            TypeSpec {
                name: types::WORLD.to_owned(),
                message_type: "paris.v1.World".to_owned(),
                volatile: false,
                description: "The world: the port of its server of light (HTTP: /need?walker=ID, then /h/TILE/...), \
                              how far ahead it sends."
                    .to_owned(),
            },
        ];
        if self.door.is_some() {
            types.push(TypeSpec {
                name: types::DOOR.to_owned(),
                message_type: "paris.v1.DoorState".to_owned(),
                volatile: false,
                description:
                    "Shared visit door. paris.door.set/1 accepts paris.v1.DoorSet and returns paris.v1.DoorState."
                        .into(),
            });
        }
        types.extend([
            TypeSpec {
                name: types::WALK_STEPS.into(),
                message_type: "paris.v1.WalkSteps".into(),
                volatile: false,
                description: "Consecutive 60 Hz strolls for your walker, repeated until acknowledged.".into(),
            },
            TypeSpec {
                name: types::WALK_POSE.into(),
                message_type: "paris.v1.WalkPose".into(),
                volatile: true,
                description: "Authoritative walker feet and last applied input sequence.".into(),
            },
        ]);
        types
    }

    fn descriptors(&self) -> Vec<u8> {
        DESCRIPTORS.to_vec()
    }
}

fn ids(mut commands: Commands, schema: Res<Schema>, mut entity_ids: ResMut<EntityIds>, light: Res<Light>) {
    let id = |name| schema.id(name).unwrap_or_else(|| panic!("{name} is announced"));
    commands.insert_resource(Ids {
        stroll: id(types::STROLL),
        walk_steps: id(types::WALK_STEPS),
        walk_pose: id(types::WALK_POSE),
        walker: id(types::WALKER),
        content_ref: id(core::CONTENT_REF),
        controller: id(core::CONTROLLER),
    });
    let world = light.descriptor();
    commands.spawn((entity_ids.next_id(), Transform::default(), Discrete::default().with(id(types::WORLD), &world)));
}

type ControlledWalker<'a> = (&'a mut Striding, Option<&'a Replicated>, &'a Owner);

/// Takes each walker's newest stroll.
fn stroll(
    time: Res<Time>,
    ids: Res<Ids>,
    tick: Option<Res<Tick>>,
    mut intents: MessageReader<IntentReceived>,
    mut starts: Option<ResMut<fixed_walk::Restarts>>,
    mut walkers: Query<ControlledWalker, Without<checkpoint::WalkerProxy>>,
) {
    for intent in intents.read() {
        let Ok((mut striding, id, owner)) = walkers.get_mut(intent.entity) else { continue };
        // The session may have changed since RegionSet::Receive. Keep
        // accepted steps, but never extend the queue from a stale message.
        if owner.0 != intent.session {
            continue;
        }
        if intent.type_id == ids.walk_steps {
            let empty = striding.steps.pending_count() == 0;
            if let Ok(packet) = proto::WalkSteps::decode(intent.value.as_slice())
                && striding.steps.receive(packet, intent.sequence)
            {
                if empty
                    && striding.steps.pending_count() > 0
                    && let Some(starts) = starts.as_mut()
                {
                    starts.record(intent, &striding.steps);
                }
                striding.sequenced = true;
                tracing::trace!(
                    target: "osage_input_timing", stage = "queued", tick = tick.as_ref().map(|t| t.0),
                    session = intent.session, actor = id.map(|id| id.0), last = intent.sequence,
                    applied = striding.steps.applied, pending = striding.steps.pending_count()
                );
            }
            continue;
        }
        if intent.type_id != ids.stroll || striding.sequenced {
            continue;
        }
        let Ok(stroll) = proto::Stroll::decode(intent.value.as_slice()) else { continue };
        if intent.sequence > striding.sequence {
            striding.stride = walk::Stride {
                forward: stroll.forward.clamp(-1.0, 1.0),
                right: stroll.right.clamp(-1.0, 1.0),
                heading: stroll.heading,
                run: stroll.run,
            };
            striding.sequence = intent.sequence;
            striding.received = time.elapsed();
        }
    }
}

type MovingWalker<'a> = (&'a mut Striding, &'a mut Transform, &'a mut Volatile, Option<&'a Replicated>, Has<Owner>);

type WalkOptions<'w> = (
    Option<Res<'w, fixed_walk::AdmissionHint>>,
    Option<Res<'w, fixed_walk::StrideEvidence>>,
    Option<Res<'w, road_queue::SignalCrossing>>,
);

/// Moves each walker one tick on the walk grid.
fn step(
    time: Res<Time>,
    grid: Res<Grid>,
    ids: Res<Ids>,
    mut walkers: Query<MovingWalker, Without<checkpoint::WalkerProxy>>,
    mut fixed: Option<ResMut<WalkTick>>,
    (hint, evidence, crossing): WalkOptions,
    tick: Option<Res<Tick>>,
) {
    let dt = if fixed.is_some() { walk_steps::DT } else { time.delta_secs() };
    let crossing = crossing.as_deref().filter(|_| fixed.is_some());
    for (mut striding, mut transform, mut volatile, id, owned) in &mut walkers {
        let from = transform.translation;
        if striding.sequenced {
            let batch_grid = striding.batch_grid.clone();
            let walk = batch_grid.as_deref().unwrap_or(&grid.0);
            let steps = &mut striding.steps;
            let before = steps.applied;
            let mode = if fixed.is_none() {
                NumberedMode::Realtime
            } else {
                NumberedMode::Fixed { hint: owned && hint.is_some(), evidence: owned && evidence.is_some(), crossing }
            };
            move_numbered(steps, walk, &mut transform, &mut volatile, ids.walk_pose, dt, mode);
            if fixed.is_some() && steps.applied > before {
                tracing::trace!(
                    target: "osage_door_motion", stage = "step", tick = tick.as_ref().map(|t| t.0),
                    actor = id.map(|id| id.0), seq = steps.applied, panel = ?walk.panel_pose(),
                    x = transform.translation.x, y = transform.translation.y, z = transform.translation.z,
                );
            }
            tracing::trace!(
                target: "osage_input_timing", stage = "applied", tick = tick.as_ref().map(|t| t.0),
                actor = id.map(|id| id.0), first = before.saturating_add(1), last = steps.applied,
                pending = steps.pending_count()
            );
        } else {
            let fresh = time.elapsed().saturating_sub(striding.received) < INTENT_LIFETIME;
            let stride =
                if fresh { striding.stride } else { walk::Stride { forward: 0.0, right: 0.0, ..striding.stride } };
            let to = grid.0.step(from, &stride, dt);
            if !crossing.is_some_and(|gate| gate.blocks(from, to, walk::RADIUS)) {
                transform.translation = to;
            }
            transform.rotation = Quat::from_rotation_y(stride.heading);
        }
        let displacement = transform.translation - from;
        striding.velocity = if dt > 0. { displacement / dt } else { Vec3::ZERO };
        if let Some(tick) = fixed.as_mut() {
            tick.player_steps += 1;
            tick.player_distance_m += f64::from(displacement.length());
        }
    }
}

#[derive(Clone, Copy)]
enum NumberedMode<'a> {
    Realtime,
    Fixed { hint: bool, evidence: bool, crossing: Option<&'a road_queue::SignalCrossing> },
}

// The live ECS schedule and recovery of an interrupted numbered tick use
// exactly the same support grid, rotation and published acknowledgement.
fn move_numbered(
    steps: &mut walk_steps::Authority,
    walk: &walk::Walk,
    transform: &mut Transform,
    volatile: &mut Volatile,
    pose_id: u32,
    dt: f32,
    mode: NumberedMode<'_>,
) {
    let from = transform.translation;
    let before = steps.applied;
    let mut heading = 0.;
    if let NumberedMode::Fixed { crossing, evidence, .. } = mode {
        let target = if evidence { steps.target(from) } else { None };
        if !steps.advance_one(walk, &mut transform.translation, &mut heading) {
            transform.translation = walk.step(from, &walk::Stride::default(), dt);
        }
        if crossing.is_some_and(|gate| gate.blocks(from, transform.translation, walk::RADIUS)) {
            transform.translation = from;
        }
        if evidence {
            steps.record_motion(from, target, transform.translation);
        }
    } else {
        steps.advance(walk, &mut transform.translation, &mut heading, dt);
    }
    if before != steps.applied {
        transform.rotation = Quat::from_rotation_y(heading);
        let mut pose = walk_steps::pose(steps.applied, transform.translation);
        if matches!(mode, NumberedMode::Fixed { hint: true, .. }) {
            pose.admitted_through = Some(steps.admitted_through());
        }
        if matches!(mode, NumberedMode::Fixed { evidence: true, .. }) {
            pose.unimpeded_steps = Some(steps.unimpeded());
        }
        volatile.set(pose_id, &pose);
    }
}

/// Tells the light's server where each walker is.
fn tell(walkers: Res<Walkers>, seen: Query<(&Replicated, &Transform, &Striding)>) {
    let Ok(mut all) = walkers.0.lock() else { return };
    all.clear();
    for (id, transform, striding) in &seen {
        all.insert(id.0, Seen { eyes: transform.translation + Vec3::Y * walk::EYES, velocity: striding.velocity });
    }
}
