// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

//! Shared visit door, replicated by the region and committed by one writer.

mod authority;
mod events;
pub mod outbox;
mod physical;
#[cfg(target_os = "linux")]
mod relay;
pub mod replica;
#[cfg(target_os = "linux")]
mod routing;
mod shared_events;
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
    events: Option<Box<events::History>>,
    owner_failover: bool,
    shared_clock: Option<PathBuf>,
    hinge: [f32; 3],
    panel_timing: Option<physical::Panel>,
    #[cfg(feature = "road-animation")]
    passage: Option<std::sync::Arc<crate::road_vehicle::impact::animation::replica::Passage>>,
}

impl DoorStore {
    #[cfg(feature = "road-animation")]
    pub fn with_acoustics(mut self, bytes: &[u8]) -> io::Result<Self> {
        let p =
            crate::road_vehicle::impact::animation::replica::Passage::from_recipe(bytes).map_err(io::Error::other)?;
        if p.door_id != ID {
            return Err(io::Error::other("unexpected acoustic door"));
        }
        self.passage = Some(std::sync::Arc::new(p));
        Ok(self)
    }

    pub fn open(path: PathBuf) -> io::Result<Self> {
        let file = JournalFile::open(path)?;
        let journal = match file.read()? {
            Some(Stored::Shared(_) | Stored::Replay(_)) => {
                return Err(io::Error::other("door journal requires shared region mode"));
            }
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

    fn builtin_hinge() -> io::Result<[f32; 3]> {
        #[derive(Deserialize)]
        struct BuiltinDoor {
            hinge: [f32; 3],
        }
        let fixture: BuiltinDoor = serde_json::from_str(include_str!("../../../ville-paris/visit/door.json"))?;
        Ok(fixture.hinge)
    }

    fn with_journal(file: JournalFile, member: Option<Member>, journal: Journal) -> io::Result<Self> {
        Ok(Self {
            #[cfg(target_os = "linux")]
            relay: None,
            file,
            member,
            authority: None,
            journal,
            events: None,
            owner_failover: false,
            shared_clock: None,
            hinge: Self::builtin_hinge()?,
            panel_timing: None,
            #[cfg(feature = "road-animation")]
            passage: None,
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
            let bound = self.bind_panel(tick)?;
            if let Some(events) = &mut self.events {
                events.activate(&self.file, &self.journal, tick)?;
            } else if bound || new {
                self.file.save(&self.journal)?;
            }
            return Ok(id);
        }
        if ids.recovery_namespace().is_none() {
            return Err(io::Error::other("shared door requires a durable entity ID ledger"));
        }
        let _txn = self.file.transaction()?;
        let member = self.member.as_ref().expect("shared region");
        let stored = match (self.file.read()?, &self.shared_clock) {
            (Some(Stored::Replay(record)), Some(clock)) => {
                let (state, log) = record.restore(Some(clock))?;
                log.released()?;
                if state.door.panel.is_some() != self.has_panel() {
                    return Err(io::Error::other("shared door event panel mode changed"));
                }
                Some(Stored::Shared(state))
            }
            (Some(Stored::Replay(_)), None) | (Some(_), Some(_)) => {
                return Err(io::Error::other("shared door storage mode mismatch"));
            }
            (stored, _) => stored,
        };
        match stored {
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
                let authority = self.authority.as_ref().unwrap();
                if let Some(clock) = &self.shared_clock {
                    shared_events::Log::create(&self.file, clock, authority, &self.journal)?;
                } else {
                    self.file.save(&Shared { authority: authority.clone(), door: &self.journal })?;
                }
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
    fn refresh_locked(&mut self) -> io::Result<Option<Box<shared_events::Log>>> {
        let current = self.authority.as_ref().expect("activated shared door");
        let (record, log) = self.read_shared()?;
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
        Ok(log)
    }

    fn acknowledge(&mut self) -> io::Result<()> {
        self.member.as_mut().expect("shared region").acknowledge(
            self.journal.identity.as_ref().expect("activated identity"),
            self.authority.as_ref().expect("shared door"),
        )
    }

    fn refresh(&mut self) -> io::Result<()> {
        if self.member.is_some() {
            let guard = if self.has_panel() {
                match self.file.try_read_transaction() {
                    Ok(lock) => lock,
                    Err(e) if e.kind() == io::ErrorKind::WouldBlock => return Ok(()),
                    Err(e) => return Err(e),
                }
            } else {
                self.file.transaction()?
            };
            self.refresh_member(guard)?;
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

    #[cfg(test)]
    fn apply(&mut self, action: &WorldAction, target: u64) -> Result<proto::DoorState, (ActionStatus, &'static str)> {
        self.apply_at(action, target, None)
    }

    #[cfg(any(test, target_os = "linux"))]
    fn apply_at(
        &mut self,
        action: &WorldAction,
        target: u64,
        delivery_epoch: Option<u64>,
    ) -> Result<proto::DoorState, (ActionStatus, &'static str)> {
        self.apply_timed(action, target, delivery_epoch, 0)
    }

    fn apply_timed(
        &mut self,
        action: &WorldAction,
        target: u64,
        delivery_epoch: Option<u64>,
        tick: u64,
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
        let mut shared_log = None;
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
            shared_log = self.refresh_locked().map_err(|error| {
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
        // The coordinator may have released several ticks beyond this decision.
        // Sample once, then use the same release in the timeline and the log.
        let tick = match &shared_log {
            Some(log) => log.released().map_err(persistence_error)?,
            None => tick,
        };
        let panel_tick = match &next.panel {
            Some(_) if shared_log.is_some() && expected == next.revision && desired != next.open => {
                Some(tick.checked_add(1).ok_or((ActionStatus::Failed, "door release tick exhausted"))?)
            }
            Some(panel) if expected == next.revision && desired != next.open => {
                panel.next_release().map_err(persistence_error)?
            }
            _ => None,
        };
        let event = events::Event {
            tick,
            panel_tick,
            principal: action.principal.clone(),
            incarnation: args.incarnation,
            sequence,
            expected,
            desired,
        };
        let logged = self.events.as_mut().map(|history| (history, event.clone()));
        let shared_edit = shared_log.map(|log| (log, event.clone()));
        let answer = next.decide(event, self.authority.as_ref())?.answer();
        if let Some(current) = &self.authority {
            let mut authority = current.clone();
            authority.advance().map_err(persistence_error)?;
            if let Some((mut log, event)) = shared_edit {
                let change =
                    shared_events::Change::Edit { owner: current.owner.clone(), epoch: current.epoch.get(), event };
                log.append(&self.file, (current, &self.journal), change, (&authority, &next))
                    .map_err(persistence_error)?;
            } else {
                self.file.save(&Shared { authority: authority.clone(), door: &next }).map_err(persistence_error)?;
            }
            self.authority = Some(authority);
        } else if let Some((events, event)) = logged {
            events.commit(&self.file, &self.journal, &next, event).map_err(persistence_error)?;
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
pub(crate) struct Door;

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
    let values = Discrete::default().with(door_type, &store.state());
    #[cfg(feature = "road-animation")]
    let values = match &store.passage {
        Some(p) => values.with(
            schema.id(crate::road_vehicle::impact::animation::replica::PASSAGE).expect("impact passage registered"),
            p.as_ref(),
        ),
        None => values,
    };
    commands.spawn((Door, entity, Transform::from_translation(Vec3::from_array(store.hinge)), values));
}

fn handle(
    tick: Option<Res<osage_world_module_api::Tick>>,
    mut requests: MessageReader<WorldAction>,
    mut replies: MessageWriter<WorldActionReply>,
    mut store: ResMut<DoorStore>,
    mut door: Single<(&Replicated, &mut Discrete), With<Door>>,
    schema: Res<Schema>,
) {
    let before = (store.journal.revision, store.authority.as_ref().map(|a| a.epoch));
    for action in requests.read().filter(|action| action.request.action == SET) {
        let result = action_result(
            action.request.request_id,
            store.apply_timed(action, door.0.0, None, tick.as_ref().map_or(0, |t| t.0)),
        );
        replies.write(WorldActionReply { session: action.session, result });
    }
    store.refresh().expect("cannot refresh shared door");
    if before != (store.journal.revision, store.authority.as_ref().map(|a| a.epoch)) {
        door.1.set(schema.id(types::DOOR).expect("door registered"), &store.state());
        tracing::trace!(
            target: "osage_door_motion", stage = "published", revision = store.journal.revision,
            open = store.journal.open, door = door.0.0,
        );
    }
}
