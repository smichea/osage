// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

//! Shared visit door, replicated by the region and committed by one writer.

mod authority;
mod physical;
#[cfg(target_os = "linux")]
mod relay;
#[cfg(target_os = "linux")]
mod routing;
#[cfg(test)]
mod tests;

use authority::{Authority, Member, Shared, Stored};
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
    panel: Option<physical::Timeline>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    identity: Option<DoorIdentity>,
    open: bool,
    revision: u64,
    // Sequences increase within each authenticated writer's incarnation.
    writers: BTreeMap<String, BTreeMap<String, VecDeque<Outcome>>>,
}

#[derive(Clone, Serialize, Deserialize, PartialEq, Eq)]
struct DoorIdentity {
    namespace: [u8; 16],
    store: PathBuf,
    entity: std::num::NonZeroU64,
}

#[derive(Clone, Serialize, Deserialize)]
struct Outcome {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    owner_epoch: Option<u64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    owner_region: Option<String>,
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
        Ok(proto::DoorState {
            id: ID.into(),
            open: self.desired,
            revision: self.revision,
            owner_epoch: self.owner_epoch,
            owner_region: self.owner_region.clone(),
        })
    }
}

#[derive(Clone, Resource)]
pub struct DoorStore {
    // Release the listening address before giving up the live region name.
    #[cfg(target_os = "linux")]
    relay: Option<relay::Relay>,
    file: JournalFile,
    member: Option<Member>,
    authority: Option<Authority>,
    journal: Journal,
    hinge: [f32; 3],
    panel_timing: Option<physical::Panel>,
}

impl DoorStore {
    pub fn open(path: PathBuf) -> io::Result<Self> {
        let file = JournalFile::open(path)?;
        let journal = match file.read()? {
            Some(Stored::Shared(_)) => return Err(io::Error::other("door journal requires shared region mode")),
            Some(Stored::Exclusive(journal)) => journal,
            None => Journal::default(),
        };
        Self::with_journal(file, None, journal)
    }

    /// Join the single shared door journal for one mapped visit. The first region
    /// that activates the door commits its identity and ownership together.
    pub fn open_region(path: PathBuf, region: String, manifest_sha256: [u8; 32], ledger: PathBuf) -> io::Result<Self> {
        let file = JournalFile::shared(path)?;
        let member = Member::join(&file, region, manifest_sha256, ledger.canonicalize()?)?;
        Self::with_journal(file, Some(member), Journal::default())
    }

    /// Commit a transfer only after the destination acknowledges the exact live snapshot.
    pub fn transfer(path: PathBuf, from: &str, to: &str, expected_epoch: u64) -> io::Result<u64> {
        authority::transfer(&JournalFile::shared(path)?, from, to, expected_epoch)
    }

    fn with_journal(file: JournalFile, member: Option<Member>, journal: Journal) -> io::Result<Self> {
        #[derive(Deserialize)]
        struct BuiltinDoor {
            hinge: [f32; 3],
        }
        let fixture: BuiltinDoor = serde_json::from_str(include_str!("../../../ville-paris/visit/door.json"))?;
        Ok(Self {
            #[cfg(target_os = "linux")]
            relay: None,
            file,
            member,
            authority: None,
            journal,
            hinge: fixture.hinge,
            panel_timing: None,
        })
    }

    /// Accept and forward door operations over a private, same-host region relay.
    pub fn with_action_relay(self) -> io::Result<Self> {
        let member =
            self.member.as_ref().ok_or_else(|| io::Error::other("door action routing requires a shared region"))?;
        #[cfg(target_os = "linux")]
        {
            let relay = relay::Relay::bind(self.file.path(), &member.name)?;
            Ok(Self { relay: Some(relay), ..self })
        }
        #[cfg(not(target_os = "linux"))]
        {
            let _ = member;
            Err(io::Error::new(io::ErrorKind::Unsupported, "door action routing requires Linux"))
        }
    }

    /// Place the replicated transform at the cooked hinge from the selected visit manifest.
    pub fn at_hinge(mut self, hinge: [f32; 3]) -> Self {
        self.hinge = hinge;
        self
    }

    pub(crate) fn install(&self, app: &mut App) {
        app.insert_resource(self.clone()).add_systems(Startup, spawn.before(crate::handoff::WalkerAdmission));
        if self.has_panel() {
            physical::install(app);
        }
        #[cfg(target_os = "linux")]
        if self.relay.is_some() {
            app.add_systems(Update, routing::handle.in_set(RegionSet::World));
            return;
        }
        app.add_systems(Update, handle.in_set(RegionSet::World));
    }

    #[cfg(test)]
    fn entity(&mut self, ids: &mut EntityIds) -> io::Result<Replicated> {
        self.entity_at(ids, 0)
    }

    fn entity_at(&mut self, ids: &mut EntityIds, tick: u64) -> io::Result<Replicated> {
        if self.member.is_none() {
            let new = self.journal.identity.is_none() && ids.recovery_namespace().is_some();
            let id = self.assign_or_restore(ids, false)?;
            if self.bind_panel(tick)? || new {
                self.file.save(&self.journal)?;
            }
            return Ok(id);
        }
        if ids.recovery_namespace().is_none() {
            return Err(io::Error::other("shared door requires a durable entity ID ledger"));
        }
        let _txn = self.file.transaction()?;
        let member = self.member.as_ref().expect("shared region");
        match self.file.read()? {
            Some(Stored::Shared(record)) => {
                if record.authority.manifest_sha256 != member.manifest_sha256
                    || record.authority.ledger != member.ledger
                    || record.door.identity.is_none()
                {
                    return Err(io::Error::other("shared door manifest, ledger path or identity mismatch"));
                }
                self.file.sync_directory()?;
                self.journal = record.door;
                self.authority = Some(record.authority);
                let id = self.assign_or_restore(ids, true)?;
                if self.bind_panel(tick)? {
                    self.file.save(&Shared { authority: self.authority.clone().unwrap(), door: &self.journal })?;
                }
                self.acknowledge()?;
                Ok(id)
            }
            legacy => {
                if let Some(Stored::Exclusive(journal)) = legacy {
                    self.journal = journal;
                }
                self.authority =
                    Some(Authority::initial(member.name.clone(), member.manifest_sha256, member.ledger.clone()));
                let id = self.assign_or_restore(ids, true)?;
                self.bind_panel(tick)?;
                self.file.save(&Shared { authority: self.authority.clone().unwrap(), door: &self.journal })?;
                self.acknowledge()?;
                Ok(id)
            }
        }
    }

    fn assign_or_restore(&mut self, ids: &mut EntityIds, shared: bool) -> io::Result<Replicated> {
        match (ids.recovery_namespace(), &self.journal.identity) {
            (None, None) => ids.try_next_id(),
            (Some((namespace, prior)), Some(saved)) => {
                if saved.namespace != namespace
                    || saved.store != self.file.path()
                    || (!shared && saved.entity.get() > prior)
                {
                    return Err(io::Error::other(
                        "door journal does not belong to this entity ID ledger, range or store",
                    ));
                }
                if shared {
                    ids.validate_shared_id(saved.namespace, saved.entity.get())?;
                }
                Ok(Replicated(saved.entity.get()))
            }
            (None, Some(_)) => Err(io::Error::other("door journal requires its original entity ID ledger")),
            (Some((namespace, _)), None) => {
                let entity = ids.try_next_id()?;
                self.journal.identity = Some(DoorIdentity {
                    namespace,
                    store: self.file.path().to_owned(),
                    entity: entity.0.try_into().expect("entity allocator issues positive IDs"),
                });
                Ok(entity)
            }
        }
    }

    // Every shared read takes the transaction lock. The region guard prevents an
    // exclusive writer from racing even while no transaction is in progress.
    fn refresh_locked(&mut self) -> io::Result<()> {
        let current = self.authority.as_ref().expect("activated shared door");
        let record: Shared<Journal> =
            self.file.read()?.ok_or_else(|| io::Error::other("missing shared door journal"))?;
        if record.door.identity != self.journal.identity
            || record.authority.manifest_sha256 != current.manifest_sha256
            || record.authority.ledger != current.ledger
            || record.authority.position < current.position
            || record.authority.epoch < current.epoch
        {
            return Err(io::Error::other("shared door journal identity changed or position went backwards"));
        }
        if record.authority.position != current.position {
            // A killed coordinator may have renamed the record immediately before its
            // directory sync. Finish that commit before acknowledging the observed position.
            self.file.sync_directory()?;
        }
        self.journal = record.door;
        self.authority = Some(record.authority);
        Ok(())
    }

    fn acknowledge(&mut self) -> io::Result<()> {
        self.member.as_mut().expect("shared region").acknowledge(
            self.journal.identity.as_ref().expect("activated identity"),
            self.authority.as_ref().expect("shared door"),
        )
    }

    fn refresh(&mut self) -> io::Result<()> {
        if self.member.is_some() {
            let _txn = if self.has_panel() {
                match self.file.try_read_transaction() {
                    Ok(lock) => lock,
                    Err(e) if e.kind() == io::ErrorKind::WouldBlock => return Ok(()),
                    Err(e) => return Err(e),
                }
            } else {
                self.file.transaction()?
            };
            self.refresh_locked()?;
            self.acknowledge()?;
        }
        Ok(())
    }

    fn state(&self) -> proto::DoorState {
        proto::DoorState {
            id: ID.into(),
            open: self.journal.open,
            revision: self.journal.revision,
            owner_epoch: self.authority.as_ref().map(|a| a.epoch.get()),
            owner_region: self.authority.as_ref().map(|a| a.owner.clone()),
        }
    }

    fn apply(&mut self, action: &WorldAction, target: u64) -> Result<proto::DoorState, (ActionStatus, &'static str)> {
        self.apply_at(action, target, None)
    }

    fn apply_at(
        &mut self,
        action: &WorldAction,
        target: u64,
        delivery_epoch: Option<u64>,
    ) -> Result<proto::DoorState, (ActionStatus, &'static str)> {
        authorize(action)?;
        let request = &action.request;
        if request.action != SET {
            return Err((ActionStatus::Rejected, "unknown door action"));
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
        // This guard encompasses the live owner/epoch check, deduplication, journal
        // rename and durable completion. The coordinator takes the identical lock.
        let _txn = if self.member.is_some() {
            let guard = if self.has_panel() && delivery_epoch.is_none() {
                self.file
                    .try_transaction()
                    .map_err(|_| (ActionStatus::Unknown, "door authority is busy or unavailable"))?
            } else if delivery_epoch.is_some() {
                self.file
                    .routed_transaction()
                    .map_err(|_| (ActionStatus::Unknown, "door authority is busy or unavailable"))?
            } else {
                self.file.transaction().map_err(persistence_error)?
            };
            self.refresh_locked().map_err(|error| {
                if delivery_epoch.is_some() {
                    tracing::error!(%error, "could not verify routed door journal");
                    (ActionStatus::Unknown, "door authority is unavailable")
                } else {
                    persistence_error(error)
                }
            })?;
            let authority = self.authority.as_ref().expect("activated door");
            let local = self.member.as_ref().expect("shared region");
            if !local.live() {
                return Err((ActionStatus::Unknown, "door region incarnation retired"));
            }
            if delivery_epoch.is_some_and(|epoch| epoch != authority.epoch.get() || authority.owner != local.name) {
                return Err((ActionStatus::Unknown, "door routing changed before delivery"));
            }
            if authority.owner != local.name {
                return Err((ActionStatus::Rejected, "door region is not the current owner"));
            }
            Some(guard)
        } else {
            None
        };
        let current_epoch = self.authority.as_ref().is_none_or(|a| args.expected_owner_epoch == Some(a.epoch.get()));
        let stale_epoch = (ActionStatus::Rejected, "stale or missing door owner epoch");
        let sequence = request.request_id;
        if let Some(previous) =
            self.journal.writers.get(&action.principal).and_then(|values| values.get(&args.incarnation))
        {
            if let Some(outcome) = previous.iter().find(|o| o.sequence == sequence) {
                if outcome.desired != desired || outcome.expected != expected {
                    return Err((ActionStatus::Rejected, "operation key reused for different arguments"));
                }
                // A retried command can still carry the epoch of its lost reply.
                // Only the current owner reaches this read-only historical lookup.
                if !current_epoch
                    && (args.expected_owner_epoch.is_none() || args.expected_owner_epoch != outcome.owner_epoch)
                {
                    return Err(stale_epoch);
                }
                return outcome.answer();
            }
            if previous.back().is_some_and(|last| sequence <= last.sequence) {
                return Err((ActionStatus::Rejected, "operation sequence expired"));
            }
        }

        if !current_epoch {
            return Err(stale_epoch);
        }

        let mut next = self.journal.clone();
        let accepted = expected == next.revision;
        if accepted && next.open != desired {
            next.revision = next.revision.checked_add(1).ok_or((ActionStatus::Failed, "door revision exhausted"))?;
            if let Some(history) = &mut next.panel {
                history.commit(desired, next.revision).map_err(persistence_error)?;
            }
            next.open = desired;
        }
        let outcome = Outcome {
            sequence,
            expected,
            desired,
            revision: next.revision,
            accepted,
            owner_epoch: self.authority.as_ref().map(|a| a.epoch.get()),
            owner_region: self.authority.as_ref().map(|a| a.owner.clone()),
        };
        let answer = outcome.answer();
        let records = next.writers.entry(action.principal.clone()).or_default().entry(args.incarnation).or_default();
        records.push_back(outcome);
        if records.len() > RETAINED {
            records.pop_front();
        }
        if let Some(current) = &self.authority {
            let mut authority = current.clone();
            authority.advance().map_err(persistence_error)?;
            self.file.save(&Shared { authority: authority.clone(), door: &next }).map_err(persistence_error)?;
            self.authority = Some(authority);
        } else {
            self.file.save(&next).map_err(persistence_error)?;
        }
        if self.journal.revision != next.revision {
            tracing::trace!(
                target: "osage_door_motion", stage = "decision", revision = next.revision, open = next.open,
            );
        }
        self.journal = next;
        answer
    }
}

fn authorize(action: &WorldAction) -> Result<(), (ActionStatus, &'static str)> {
    if action.kind != SessionKind::Human || action.role != Role::Player || !action.persistent_identity {
        return Err((ActionStatus::Rejected, "the door requires an identified player"));
    }
    Ok(())
}

fn action_result(request_id: u64, outcome: Result<proto::DoorState, (ActionStatus, &'static str)>) -> ActionResult {
    let mut result = ActionResult { request_id, ..default() };
    match outcome {
        Ok(state) => {
            result.status = ActionStatus::Ok.into();
            result.result = state.encode_to_vec();
        }
        Err((status, reason)) => {
            result.status = status.into();
            result.reason = reason.into();
        }
    }
    result
}

fn persistence_error(error: io::Error) -> (ActionStatus, &'static str) {
    tracing::error!(%error, "could not read or commit shared door");
    (ActionStatus::Failed, "door persistence failed")
}

#[derive(Component)]
struct Door;

fn spawn(
    mut commands: Commands,
    mut store: ResMut<DoorStore>,
    schema: Res<Schema>,
    tick: Option<Res<osage_world_module_api::Tick>>,
    grid: Option<Res<crate::Grid>>,
    mut ids: ResMut<EntityIds>,
    #[cfg(target_os = "linux")] walker: Option<Res<crate::handoff::WalkerCoordinator>>,
) {
    let door_type = schema.id(types::DOOR).expect("door registered");
    let tick = tick.map_or(0, |t| t.0);
    let entity = store.entity_at(&mut ids, tick).expect("cannot publish durable visit door");
    if store.has_panel() {
        let grid = grid.expect("physical door requires the walk grid");
        grid.0.set_door_open(store.journal.open);
        store.pin_panel(&grid.0, tick).expect("cannot restore initial panel pose");
    }
    #[cfg(target_os = "linux")]
    if store.relay.is_some() {
        let routed = routing::RoutedDoor::start(store.clone(), entity).expect("cannot start routed door");
        if walker.is_some() {
            commands.insert_resource(routed.independent_action());
        }
        commands.insert_resource(routed);
    }
    commands.spawn((
        Door,
        entity,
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
    let before = (store.journal.revision, store.authority.as_ref().map(|a| a.epoch));
    for action in requests.read().filter(|action| action.request.action == SET) {
        let result = action_result(action.request.request_id, store.apply(action, door.0.0));
        replies.write(WorldActionReply { session: action.session, result });
    }
    store.refresh().expect("cannot refresh shared door");
    if before != (store.journal.revision, store.authority.as_ref().map(|a| a.epoch)) {
        door.1.set(schema.id(types::DOOR).expect("door registered"), &store.state());
    }
}
