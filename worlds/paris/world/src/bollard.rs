// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

//! A region-owned, one-way visit mutation. Its sole durable winner is also its retry receipt.
use crate::{door, journal::JournalFile, proto, tag};
use bevy::prelude::*;
use osage_world_module_api::{
    Discrete, EntityIds, Owner, RegionSet, Replicated, Schema, SessionKind, SpatialInterest, TypeSpec, WorldAction,
    WorldActionReply, WorldModule,
    osage_proto::{
        components::Controller,
        types as core,
        v0::{ActionResult, ActionStatus, Role},
    },
};
use prost::Message;
use serde::{Deserialize, Serialize};
use std::{io, path::PathBuf};

pub const TYPE: &str = "paris.bollard/1";
pub const DETACH: &str = "paris.detach_bollard/1";
pub const ID: &str = "grenelle-bollard";
const REACH_M: f32 = 3.;

#[derive(Clone, Deserialize, Serialize, PartialEq, Eq)]
struct Winner {
    principal: String,
    incarnation: String,
    request: u64,
}

#[derive(Clone, Deserialize, Serialize)]
struct Record {
    version: u32,
    manifest: [u8; 32],
    namespace: [u8; 16],
    store: PathBuf,
    ledger: PathBuf,
    entity: u64,
    winner: Option<Winner>,
}

#[derive(Clone, Resource)]
pub struct BollardStore {
    file: JournalFile,
    ledger: PathBuf,
    manifest: [u8; 32],
    model: [u8; 32],
    anchor: Vec3,
    record: Option<Record>,
    collision: Option<crate::walk::BollardCollision>,
}

impl BollardStore {
    pub fn open(
        path: PathBuf,
        ledger: PathBuf,
        manifest: [u8; 32],
        model: [u8; 32],
        anchor: [f32; 3],
    ) -> io::Result<Self> {
        let anchor = Vec3::from_array(anchor);
        if !anchor.is_finite() {
            return Err(io::Error::other("invalid bollard anchor"));
        }
        let ledger = ledger.canonicalize()?;
        let file = JournalFile::open(path)?;
        if file.path() == ledger {
            return Err(io::Error::other("bollard store cannot be its entity ledger"));
        }
        let record: Option<Record> = file.read()?;
        if let Some(r) = &record
            && (r.version != 1
                || r.manifest != manifest
                || r.ledger != ledger
                || r.store != file.path()
                || r.entity == 0
                || r.winner.as_ref().is_some_and(|w| {
                    w.principal.is_empty() || w.incarnation.is_empty() || w.incarnation.len() > 128 || w.request == 0
                }))
        {
            return Err(io::Error::other("invalid bollard journal or manifest/ledger/store binding"));
        }
        Ok(Self { file, ledger, manifest, model, anchor, record, collision: None })
    }

    pub fn with_collision(mut self, mesh: crate::walk::BollardCollision) -> Self {
        self.collision = Some(mesh);
        self
    }

    fn activate(&mut self, ids: &mut EntityIds) -> io::Result<Replicated> {
        let (namespace, previous) =
            ids.recovery_namespace().ok_or_else(|| io::Error::other("bollard requires a durable entity ledger"))?;
        if let Some(r) = &self.record {
            if r.namespace != namespace || r.entity > previous {
                return Err(io::Error::other("bollard identity is outside its original ledger"));
            }
            if let Some(mesh) = &self.collision {
                mesh.set_detached(r.winner.is_some());
            }
            return Ok(Replicated(r.entity));
        }
        let id = ids.try_next_id()?;
        let record = Record {
            version: 1,
            manifest: self.manifest,
            namespace,
            ledger: self.ledger.clone(),
            store: self.file.path().to_owned(),
            entity: id.0,
            winner: None,
        };
        self.file.save(&record)?;
        self.record = Some(record);
        if let Some(mesh) = &self.collision {
            mesh.set_detached(false);
        }
        Ok(id)
    }

    fn state(&self) -> proto::BollardState {
        let detached = self.record.as_ref().expect("activated bollard").winner.is_some();
        proto::BollardState {
            id: ID.into(),
            detached,
            revision: u64::from(detached),
            model_sha256: self.model.to_vec(),
        }
    }

    fn detach(&mut self, action: &WorldAction, near: bool) -> Result<bool, (ActionStatus, &'static str)> {
        let reject = |reason| (ActionStatus::Rejected, reason);
        if action.kind != SessionKind::Human
            || action.role != Role::Player
            || !action.persistent_identity
            || action.principal.is_empty()
        {
            return Err(reject("the bollard requires an identified player"));
        }
        let args = proto::DetachBollard::decode(action.request.arguments.as_slice())
            .map_err(|_| reject("invalid bollard arguments"))?;
        let record = self.record.as_ref().expect("activated bollard");
        if action.request.target != record.entity || args.id != ID {
            return Err(reject("unknown bollard"));
        }
        if args.expected_revision != Some(0)
            || args.incarnation.is_empty()
            || args.incarnation.len() > 128
            || action.request.request_id == 0
        {
            return Err(reject("expected anchored revision and nonempty operation key"));
        }
        let key = Winner {
            principal: action.principal.clone(),
            incarnation: args.incarnation,
            request: action.request.request_id,
        };
        if let Some(winner) = &record.winner {
            return if *winner == key { Ok(false) } else { Err(reject("bollard is already detached")) };
        }
        if !near {
            return Err(reject("walk within three metres of the bollard"));
        }
        let next = Record { winner: Some(key), ..record.clone() };
        self.file.save(&next).map_err(|e| {
            tracing::error!(%e,"failed to commit bollard");
            (ActionStatus::Unknown, "bollard storage unavailable")
        })?;
        self.record = Some(next);
        if let Some(mesh) = &self.collision {
            mesh.set_detached(true);
        }
        Ok(true)
    }
}

#[derive(Component)]
struct Bollard;

fn spawn(mut cmd: Commands, mut store: ResMut<BollardStore>, mut ids: ResMut<EntityIds>, schema: Res<Schema>) {
    let id = store.activate(&mut ids).expect("cannot publish durable bollard");
    cmd.spawn((
        Bollard,
        id,
        Transform::from_translation(store.anchor),
        Discrete::default().with(schema.id(TYPE).unwrap(), &store.state()),
    ));
}

fn handle(
    mut requests: MessageReader<WorldAction>,
    mut replies: MessageWriter<WorldActionReply>,
    mut store: ResMut<BollardStore>,
    schema: Res<Schema>,
    mut entity: Single<&mut Discrete, With<Bollard>>,
    actors: Query<(&Owner, &Discrete, &Transform), Without<Bollard>>,
) {
    for action in requests.read().filter(|a| a.request.action == DETACH) {
        let near = actors.iter().any(|(o, d, p)| {
            o.0 == action.session
                && p.translation.distance_squared(store.anchor) <= REACH_M * REACH_M
                && d.get::<Controller>(schema.id(core::CONTROLLER).unwrap())
                    .is_some_and(|c| c.per_world_id == action.principal)
        });
        let mut result = ActionResult { request_id: action.request.request_id, ..default() };
        match store.detach(action, near) {
            Ok(changed) => {
                let state = store.state();
                if changed {
                    entity.set(schema.id(TYPE).unwrap(), &state);
                }
                result.status = ActionStatus::Ok.into();
                result.result = state.encode_to_vec();
            }
            Err((status, reason)) => {
                result.status = status.into();
                result.reason = reason.into();
            }
        }
        replies.write(WorldActionReply { session: action.session, result });
    }
}

/// Composes with the four action sets offered by the plain and sporting Paris visits.
pub struct BollardVisit<W> {
    world: W,
    store: Option<BollardStore>,
    actions: &'static [&'static str],
}

impl<W: WorldModule> BollardVisit<W> {
    pub fn new(world: W, store: Option<BollardStore>) -> io::Result<Self> {
        let actions: &'static [&'static str] = match (store.is_some(), world.actions()) {
            (false, actions) => actions,
            (true, []) => &[DETACH],
            (true, [door::SET]) => &[door::SET, DETACH],
            (true, [tag::TAG]) => &[tag::TAG, DETACH],
            (true, [door::SET, tag::TAG]) => &[door::SET, tag::TAG, DETACH],
            _ => return Err(io::Error::other("unsupported Paris action set for mutable bollard")),
        };
        Ok(Self { world, store, actions })
    }
}
impl<W: WorldModule> Plugin for BollardVisit<W> {
    fn build(&self, app: &mut App) {
        self.world.build(app);
        if let Some(store) = &self.store {
            app.insert_resource(store.clone())
                .add_systems(Startup, spawn)
                .add_systems(Update, handle.after(crate::tell).in_set(RegionSet::World));
        }
    }
}
impl<W: WorldModule> WorldModule for BollardVisit<W> {
    fn spatial_interest(&self) -> Option<SpatialInterest> {
        self.world.spatial_interest()
    }
    fn actions(&self) -> &'static [&'static str] {
        self.actions
    }
    fn descriptors(&self) -> Vec<u8> {
        self.world.descriptors()
    }
    fn component_types(&self) -> Vec<TypeSpec> {
        let mut all = self.world.component_types();
        if self.store.is_some() {
            all.push(TypeSpec {
                name: TYPE.into(),
                message_type: "paris.v1.BollardState".into(),
                description: "Durable visit bollard; revision 0 is anchored, revision 1 is detached.".into(),
                volatile: false,
            });
        }
        all
    }
}
