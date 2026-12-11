// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

//! Shared visit door, replicated by the region and committed by one writer.

use std::{
    collections::{BTreeMap, VecDeque},
    io,
    path::PathBuf,
};

use bevy::prelude::*;
use osage_world_module_api::{
    Discrete, EntityIds, RegionSet, Replicated, Schema, SessionKind, WorldAction, WorldActionReply,
    osage_proto::v0::{ActionResult, ActionStatus, Role},
};
use prost::Message as _;
use serde::{Deserialize, Serialize};

use crate::{journal::JournalFile, proto, types};

pub const SET: &str = "paris.door.set/1";
const ID: &str = "grenelle-door";
const RETAINED: usize = 64;

#[derive(Default, Clone, Serialize, Deserialize)]
struct Journal {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    identity: Option<DoorIdentity>,
    open: bool,
    revision: u64,
    // Sequences increase within each authenticated writer's incarnation.
    writers: BTreeMap<String, BTreeMap<String, VecDeque<Outcome>>>,
}

#[derive(Clone, Serialize, Deserialize)]
struct DoorIdentity {
    namespace: [u8; 16],
    store: PathBuf,
    entity: std::num::NonZeroU64,
}

#[derive(Clone, Serialize, Deserialize)]
struct Outcome {
    sequence: u64,
    desired: bool,
    expected: u64,
    revision: u64,
    accepted: bool,
}

impl Outcome {
    fn answer(&self) -> Result<proto::DoorState, (ActionStatus, &'static str)> {
        if !self.accepted {
            return Err((ActionStatus::Rejected, "stale door revision"));
        }
        Ok(proto::DoorState { id: ID.into(), open: self.desired, revision: self.revision, ..Default::default() })
    }
}

#[derive(Clone, Resource)]
pub struct DoorStore {
    file: JournalFile,
    journal: Journal,
    hinge: [f32; 3],
}

impl DoorStore {
    pub fn open(path: PathBuf) -> io::Result<Self> {
        let file = JournalFile::open(path)?;
        let journal = file.read()?.unwrap_or_default();
        #[derive(Deserialize)]
        struct BuiltinDoor {
            hinge: [f32; 3],
        }
        let fixture: BuiltinDoor = serde_json::from_str(include_str!("../../../ville-paris/visit/door.json"))?;
        Ok(Self { file, journal, hinge: fixture.hinge })
    }

    /// Place the replicated transform at the cooked hinge from the selected visit manifest.
    pub fn at_hinge(mut self, hinge: [f32; 3]) -> Self {
        self.hinge = hinge;
        self
    }

    pub(crate) fn install(&self, app: &mut App) {
        app.insert_resource(self.clone())
            .add_systems(Startup, spawn)
            .add_systems(Update, handle.in_set(RegionSet::World));
    }

    fn entity(&mut self, ids: &mut EntityIds) -> io::Result<Replicated> {
        match (ids.recovery_namespace(), &self.journal.identity) {
            (None, None) => ids.try_next_id(),
            (Some((namespace, prior)), Some(saved)) => {
                if saved.namespace != namespace
                    || saved.store != self.file.canonical_path()?
                    || saved.entity.get() > prior
                {
                    return Err(io::Error::other(
                        "door journal does not belong to this entity ID ledger, range or store",
                    ));
                }
                Ok(Replicated(saved.entity.get()))
            }
            (None, Some(_)) => Err(io::Error::other("door journal requires its original entity ID ledger")),
            (Some((namespace, _)), None) => {
                let entity = ids.try_next_id()?;
                let mut next = self.journal.clone();
                next.identity = Some(DoorIdentity {
                    namespace,
                    store: self.file.canonical_path()?,
                    entity: entity.0.try_into().expect("entity allocator issues positive IDs"),
                });
                self.file.save(&next)?;
                self.journal = next;
                Ok(entity)
            }
        }
    }

    fn state(&self) -> proto::DoorState {
        proto::DoorState {
            id: ID.into(),
            open: self.journal.open,
            revision: self.journal.revision,
            ..Default::default()
        }
    }

    fn apply(&mut self, action: &WorldAction, target: u64) -> Result<proto::DoorState, (ActionStatus, &'static str)> {
        let request = &action.request;
        if action.kind != SessionKind::Human || action.role != Role::Player || !action.persistent_identity {
            return Err((ActionStatus::Rejected, "the door requires an identified player"));
        }
        let args = proto::DoorSet::decode(request.arguments.as_slice())
            .map_err(|_| (ActionStatus::Rejected, "invalid door arguments"))?;
        let (Some(desired), Some(expected)) = (args.open, args.expected_revision) else {
            return Err((ActionStatus::Rejected, "open and expected revision are required"));
        };
        if request.target != target || args.id != ID {
            return Err((ActionStatus::Rejected, "unknown door"));
        }
        if args.incarnation.is_empty() || args.incarnation.len() > 128 || request.request_id == 0 {
            return Err((ActionStatus::Rejected, "invalid operation key"));
        }
        let sequence = request.request_id;
        if let Some(previous) =
            self.journal.writers.get(&action.principal).and_then(|values| values.get(&args.incarnation))
        {
            if let Some(outcome) = previous.iter().find(|o| o.sequence == sequence) {
                if outcome.desired != desired || outcome.expected != expected {
                    return Err((ActionStatus::Rejected, "operation key reused for different arguments"));
                }
                return outcome.answer();
            }
            if previous.back().is_some_and(|last| sequence <= last.sequence) {
                return Err((ActionStatus::Rejected, "operation sequence expired"));
            }
        }

        let mut next = self.journal.clone();
        let accepted = expected == next.revision;
        if accepted && next.open != desired {
            next.revision = next.revision.checked_add(1).ok_or((ActionStatus::Failed, "door revision exhausted"))?;
            next.open = desired;
        }
        let outcome = Outcome { sequence, expected, desired, revision: next.revision, accepted };
        let answer = outcome.answer();
        let records = next.writers.entry(action.principal.clone()).or_default().entry(args.incarnation).or_default();
        records.push_back(outcome);
        if records.len() > RETAINED {
            records.pop_front();
        }
        self.file.save(&next).map_err(|error| {
            tracing::error!(%error, "could not persist shared door");
            (ActionStatus::Failed, "door persistence failed")
        })?;
        self.journal = next;
        answer
    }
}

#[derive(Component)]
struct Door;

fn spawn(mut commands: Commands, mut store: ResMut<DoorStore>, schema: Res<Schema>, mut ids: ResMut<EntityIds>) {
    let door_type = schema.id(types::DOOR).expect("door registered");
    commands.spawn((
        Door,
        store.entity(&mut ids).expect("cannot publish durable visit door"),
        Transform::from_translation(Vec3::from_array(store.hinge)),
        Discrete::default().with(door_type, &store.state()),
    ));
}

fn handle(
    mut requests: MessageReader<WorldAction>,
    mut replies: MessageWriter<WorldActionReply>,
    mut store: ResMut<DoorStore>,
    mut door: Single<(&Replicated, &mut Discrete), With<Door>>,
    schema: Res<Schema>,
) {
    for action in requests.read().filter(|action| action.request.action == SET) {
        let revision = store.journal.revision;
        let mut result = ActionResult { request_id: action.request.request_id, ..default() };
        match store.apply(action, door.0.0) {
            Ok(state) => {
                result.status = ActionStatus::Ok.into();
                result.result = state.encode_to_vec();
                if store.journal.revision != revision {
                    door.1.set(schema.id(types::DOOR).expect("door registered"), &store.state());
                }
            }
            Err((status, reason)) => {
                result.status = status.into();
                result.reason = reason.into();
            }
        }
        replies.write(WorldActionReply { session: action.session, result });
    }
}
