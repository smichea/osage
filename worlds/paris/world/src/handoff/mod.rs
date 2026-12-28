// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

//! One fixed Paris walker with a stable gateway and successive decisions between two regional simulators.
mod runtime;
#[cfg(test)]
mod tests;

use crate::{
    checkpoint::WalkerCheckpoint,
    journal::{JournalFile, JournalGuard, existing_lock_file, lock_file},
};
use bevy::prelude::*;
use osage_world_module_api::{SpatialInterest, TypeSpec, WorldModule};
use prost::Message;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::{
    collections::BTreeMap,
    fs::TryLockError,
    io::{self, Seek, Write},
    path::{Path, PathBuf},
    sync::Arc,
};

/// Rebuild the transferred walker before a dependent store attests its admission state.
#[derive(SystemSet, Clone, Debug, PartialEq, Eq, Hash)]
pub(crate) struct WalkerAdmission;

fn invalid(message: &str) -> io::Error {
    io::Error::new(io::ErrorKind::InvalidData, message)
}

#[derive(Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
enum Format {
    #[serde(rename = "osage-paris-walker-handoff/1")]
    Legacy,
    #[serde(rename = "osage-paris-walker-handoff/2")]
    Walker,
    #[serde(rename = "osage-paris-walker-handoff/3")]
    MovingDoor,
    #[serde(rename = "osage-paris-walker-handoff/4")]
    ReplacedWalker,
    #[serde(rename = "osage-paris-walker-handoff/5")]
    ReplacedMovingDoor,
}

#[derive(Clone, PartialEq, Eq, Serialize, Deserialize)]
struct Context {
    format: Format,
    journal: PathBuf,
    manifest: [u8; 32],
    ledger: PathBuf,
    clock: PathBuf,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    door_journal: Option<PathBuf>,
}

#[derive(Default, Serialize, Deserialize)]
struct Mark {
    generation: u64,
    // Older writers omit this field. Only a member holding this generation's
    // lease can advertise its own reader on a later save.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    replacement_reader: Option<u64>,
    started: u64,
    finished: u64,
}

#[derive(Deserialize)]
struct Record {
    context: Context,
    regions: BTreeMap<String, Mark>,
    operation: Option<Operation>,
    #[serde(default)]
    history_bytes: u64,
}

#[derive(Serialize, Deserialize)]
struct Operation {
    #[serde(default)]
    home: String,
    #[serde(default)]
    home_generation: u64,
    #[serde(alias = "source_session")]
    home_session: Option<u64>,
    // Independent of regional membership and simulation ownership. An
    // unchanged original controller has the same journal shape as before.
    #[serde(default, skip_serializing_if = "original_controller")]
    controller_generation: u64,
    #[serde(default)]
    source_epoch: u64,
    source: String,
    target: String,
    actor: u64,
    principal: String,
    capture_tick: u64,
    source_generation: u64,
    captured: Option<Image>,
    boundary: Option<Image>,
    ack_generation: Option<u64>,
    first_target_tick: Option<u64>,
    batch: Option<Batch>,
    confirmed: Option<Image>,
    ended: Option<u64>,
    reason: Option<String>,
}

#[derive(Serialize, Deserialize)]
struct Batch {
    #[serde(default)]
    epoch: u64,
    /// Selected before the home seals input. An uncertain observation is durable too.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    panel: Option<crate::walk::PanelPose>,
    tick: u64,
    base_tick: u64,
    base_applied: u64,
    inputs: Vec<Input>,
}

#[derive(Clone, Serialize, Deserialize)]
struct Input {
    sequence: u64,
    stroll: Vec<u8>,
}

#[derive(Serialize, Deserialize, Clone, PartialEq, Eq)]
struct Image {
    tick: u64,
    data: Vec<u8>,
}
impl Image {
    fn from(cp: &WalkerCheckpoint) -> Self {
        Self { tick: cp.tick, data: cp.encode_to_vec() }
    }
    fn decode(&self) -> io::Result<WalkerCheckpoint> {
        let cp = WalkerCheckpoint::decode(self.data.as_slice())?;
        if cp.tick != self.tick {
            return Err(invalid("walker image tick mismatch"));
        }
        Ok(cp)
    }
}
fn original_controller(generation: &u64) -> bool {
    *generation == 0
}

impl Operation {
    fn bind_home_session(&mut self, session: u64) -> io::Result<()> {
        if self.home_session.is_some_and(|prior| prior != session) {
            if self.batch.is_some() {
                return Err(io::Error::new(io::ErrorKind::WouldBlock, "walker input lot already sealed"));
            }
            if self.ended.is_some() {
                return Err(invalid("walker session ended"));
            }
            self.controller_generation = self
                .controller_generation
                .checked_add(1)
                .ok_or_else(|| invalid("walker controller generation exhausted"))?;
        }
        self.home_session = Some(session);
        Ok(())
    }

    fn owner(&self) -> &str {
        if self.first_target_tick.is_some() { &self.target } else { &self.source }
    }
    fn epoch(&self) -> u64 {
        self.source_epoch + u64::from(self.first_target_tick.is_some())
    }
    fn key(&self) -> RequestKey {
        RequestKey {
            source: self.source.clone(),
            target: self.target.clone(),
            actor: self.actor,
            principal: self.principal.clone(),
            capture_tick: self.capture_tick,
        }
    }
    fn boundary_tick(&self) -> u64 {
        self.capture_tick + 1
    }
    fn ready_image(&self) -> io::Result<&Image> {
        self.boundary.as_ref().ok_or_else(|| invalid("no final source checkpoint"))
    }
    fn check(&self, cp: &WalkerCheckpoint) -> io::Result<()> {
        if cp.actor != self.actor || cp.controller.per_world_id != self.principal {
            return Err(invalid("walker principal or ID does not match the transfer"));
        }
        if let Some(first) = self.captured.as_ref().or(self.confirmed.as_ref()) {
            let first = first.decode()?;
            if cp.namespace != first.namespace
                || cp.manifest != first.manifest
                || cp.controller != first.controller
                || cp.walker != first.walker
            {
                return Err(invalid("walker identity changed during transfer"));
            }
        }
        Ok(())
    }
    fn phase(&self) -> &'static str {
        if self.ended.is_some() {
            "ended"
        } else if self.first_target_tick.is_some() {
            "committed"
        } else if self.ack_generation.is_some() {
            "prepared"
        } else if self.captured.is_some() {
            "captured"
        } else {
            "requested"
        }
    }
}
fn named(region: &str) -> io::Result<()> {
    if !(1..=64).contains(&region.len())
        || !region.bytes().all(|b| b.is_ascii_alphanumeric() || matches!(b, b'_' | b'-'))
    {
        return Err(invalid("invalid walker region name"));
    }
    Ok(())
}
// A writer that knows only the original format would silently discard a
// new operation field. Change the format in the very same durable write as
// the first replacement, without changing the open participants' context.
impl Serialize for Record {
    fn serialize<S: serde::Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        use serde::ser::SerializeStruct;
        let mut record = serializer.serialize_struct("Record", 4)?;
        if self.operation.as_ref().is_some_and(|op| op.controller_generation != 0) {
            let mut context = self.context.clone();
            context.format = match (context.format, context.door_journal.is_some()) {
                (Format::Walker, false) => Format::ReplacedWalker,
                (Format::MovingDoor, true) => Format::ReplacedMovingDoor,
                _ => return Err(serde::ser::Error::custom("invalid controller replacement context")),
            };
            record.serialize_field("context", &context)?;
        } else {
            record.serialize_field("context", &self.context)?;
        }
        record.serialize_field("regions", &self.regions)?;
        record.serialize_field("operation", &self.operation)?;
        record.serialize_field("history_bytes", &self.history_bytes)?;
        record.end()
    }
}

impl Record {
    // Called under the same journal transaction as the first replacement.
    // A disconnected member's persisted mark is not evidence of a live reader.
    fn require_replacement_readers(&self, file: &JournalFile) -> io::Result<()> {
        let op = self.operation.as_ref().ok_or_else(|| invalid("missing walker operation"))?;
        if self.regions.get(&op.home).map(|m| m.generation) != Some(op.home_generation) {
            return Err(invalid("walker home membership changed before replacement"));
        }
        let required = [&op.source, &op.target];
        if required.iter().any(|name| !self.regions.contains_key(*name)) {
            return Err(invalid("missing walker transfer member"));
        }
        for (name, mark) in &self.regions {
            named(name)?;
            let present = live(file, name, None)?;
            if (!present && required.contains(&name)) || (present && mark.replacement_reader != Some(mark.generation)) {
                return Err(io::Error::new(
                    io::ErrorKind::WouldBlock,
                    format!("walker region {name} has no live replacement reader"),
                ));
            }
        }
        Ok(())
    }

    fn upgrade(mut self) -> io::Result<Self> {
        let replaced = self.operation.as_ref().is_some_and(|op| op.controller_generation != 0);
        match (self.context.format, replaced, self.context.door_journal.is_some()) {
            (Format::ReplacedWalker, true, false) => self.context.format = Format::Walker,
            (Format::ReplacedMovingDoor, true, true) => self.context.format = Format::MovingDoor,
            (Format::Legacy | Format::Walker, false, false) | (Format::MovingDoor, false, true) => {}
            _ => return Err(invalid("walker format conflicts with controller generation or door binding")),
        }
        if replaced && self.operation.as_ref().is_none_or(|op| op.home_session.is_none()) {
            return Err(invalid("missing replacement session"));
        }
        if self.context.format == Format::Legacy {
            if self.history_bytes != 0 {
                return Err(invalid("legacy walker journal contains later decisions"));
            }
            if let Some(op) = &mut self.operation {
                op.home = op.source.clone();
                op.home_generation = op.source_generation;
                op.source_epoch = 1;
                if let Some(batch) = &mut op.batch {
                    batch.epoch = 2;
                }
            }
        }
        if let Some(op) = &self.operation
            && (op.source_epoch == 0
                || op.source_epoch == u64::MAX
                || op.home_generation == 0
                || (op.home != op.source && op.home != op.target)
                || op.source == op.target
                || op.batch.as_ref().is_some_and(|batch| {
                    batch.epoch != op.epoch() || batch.panel.is_some() != self.context.door_journal.is_some()
                }))
        {
            return Err(invalid("invalid walker home or ownership epoch"));
        }
        Ok(self)
    }
}
impl Context {
    fn promote(&mut self, file: &JournalFile, regions: &BTreeMap<String, Mark>) -> io::Result<()> {
        if self.format == Format::Legacy {
            // A v1 process cannot read v2 or attest that it supports the next
            // leg. Never change its live journal format under its session.
            for name in regions.keys() {
                if live(file, name, None)? {
                    return Err(io::Error::new(
                        io::ErrorKind::WouldBlock,
                        "stop all live v1 walker regions before upgrading their journal",
                    ));
                }
            }
            self.format = Format::Walker;
        }
        Ok(())
    }
}
fn read(file: &JournalFile) -> io::Result<Record> {
    let rec = file.read::<Record>()?.ok_or_else(|| invalid("walker journal has not been initialized"))?.upgrade()?;
    if rec.context.journal != file.path() {
        return Err(invalid("walker journal was moved or copied"));
    }
    Ok(rec)
}

#[derive(Serialize, Deserialize, PartialEq, Eq)]
struct RequestKey {
    source: String,
    target: String,
    actor: u64,
    principal: String,
    capture_tick: u64,
}
impl RequestKey {
    fn new(from: &str, to: &str, actor: u64, principal: &str, capture_tick: u64) -> io::Result<Self> {
        named(from)?;
        named(to)?;
        if from == to
            || actor == 0
            || principal.is_empty()
            || principal.len() > 512
            || capture_tick == 0
            || capture_tick.checked_add(2).is_none()
        {
            return Err(invalid("invalid walker transfer request"));
        }
        Ok(Self { source: from.into(), target: to.into(), actor, principal: principal.into(), capture_tick })
    }
}

#[derive(Serialize, Deserialize)]
struct Receipt {
    journal: PathBuf,
    key: RequestKey,
    source_epoch: u64,
    first_target_tick: u64,
}

impl Receipt {
    fn valid_cut(&self) -> bool {
        self.key.capture_tick.checked_add(2).is_some_and(|successor| {
            self.first_target_tick == successor
                // The original single-transfer v1 protocol could leave its
                // source frozen at capture+1 before starting the destination.
                || (self.source_epoch == 1 && self.first_target_tick > successor)
        })
    }

    fn paused_at(&self, tick: u64) -> bool {
        // visit_receipts validated capture+2 before handing this receipt to a reader.
        tick > self.key.capture_tick + 1 && tick < self.first_target_tick
    }
}

fn history_path(file: &JournalFile) -> PathBuf {
    let mut path = file.path().as_os_str().to_owned();
    path.push(".decisions");
    path.into()
}

// Only the prefix referenced by the main journal is committed. A crash after
// appending/fsync and before the main rename may leave a disposable suffix.
// Normal simulation reads and rewrites a journal of constant size per actor.
fn archive(file: &JournalFile, bytes: u64, receipt: &Receipt) -> io::Result<u64> {
    let path = history_path(file);
    let mut history = if bytes == 0 { lock_file(&path)? } else { existing_lock_file(&path)? };
    if history.metadata()?.len() < bytes {
        return Err(invalid("walker decision history was truncated"));
    }
    history.set_len(bytes)?;
    history.seek(io::SeekFrom::Start(bytes))?;
    serde_json::to_writer(&mut history, receipt)?;
    history.write_all(b"\n")?;
    history.sync_all()?;
    if bytes == 0 {
        // Make the sidecar name durable before the journal rename can expose
        // its first receipt, even if the machine stops between the two writes.
        file.sync_directory()?;
    }
    history.stream_position()
}

// Validate the whole committed prefix, including its link to the active leg.
// A partial suffix left by archive() is outside the journal's byte count.
fn visit_receipts(file: &JournalFile, bytes: u64, op: &Operation, mut visit: impl FnMut(Receipt)) -> io::Result<()> {
    use std::io::{BufReader, Read};
    let peer = if op.home == op.source { &op.target } else { &op.source };
    let mut epoch = 1u64;
    let mut previous_cut = 0;
    if bytes > 0 {
        let history = existing_lock_file(&history_path(file))?;
        if history.metadata()?.len() < bytes {
            return Err(invalid("walker decision history was truncated"));
        }
        let prefix = BufReader::new(history.take(bytes));
        for item in serde_json::Deserializer::from_reader(prefix).into_iter::<Receipt>() {
            let receipt = item?;
            let (source, target) = if epoch % 2 == 1 { (&op.home, peer) } else { (peer, &op.home) };
            if receipt.journal != file.path()
                || receipt.key.actor != op.actor
                || receipt.key.principal != op.principal
                || receipt.source_epoch != epoch
                || epoch >= op.source_epoch
                || &receipt.key.source != source
                || &receipt.key.target != target
                || receipt.key.capture_tick <= previous_cut
                || !receipt.valid_cut()
            {
                return Err(invalid("archived walker receipt conflicts with the ownership history"));
            }
            epoch += 1;
            previous_cut = receipt.first_target_tick;
            visit(receipt);
        }
    }
    let owner = if epoch % 2 == 1 { &op.home } else { peer };
    if epoch != op.source_epoch || owner != &op.source || op.capture_tick <= previous_cut {
        return Err(invalid("incomplete or inconsistent walker decision history"));
    }
    Ok(())
}

fn historical(
    file: &JournalFile,
    bytes: u64,
    op: &Operation,
    matches: impl Fn(&Receipt) -> bool,
) -> io::Result<Receipt> {
    let mut found = None;
    visit_receipts(file, bytes, op, |r| {
        if matches(&r) {
            found = Some(r);
        }
    })?;
    found.ok_or_else(|| invalid("no matching historical walker decision"))
}

fn expect_epoch(supplied: Option<u64>, actual: u64, historical: bool) -> io::Result<()> {
    if supplied == Some(actual) || (supplied.is_none() && (historical || actual == 1)) {
        Ok(())
    } else {
        Err(invalid("expected walker owner epoch is missing or stale"))
    }
}

// Preserve the original epoch-one acknowledgement on a v1 upgrade. All
// subsequent acknowledgements bind both the leg and its exact final image.
fn ack_bytes(epoch: u64, image: &Image) -> Vec<u8> {
    if epoch == 1 {
        return image.data.clone();
    }
    let mut bytes = b"osage-walker-ack/2\0".to_vec();
    bytes.extend_from_slice(&epoch.to_le_bytes());
    bytes.extend_from_slice(&image.data);
    bytes
}

fn live(file: &JournalFile, region: &str, ack: Option<&[u8]>) -> io::Result<bool> {
    use std::io::Read;
    let lease = match existing_lock_file(&file.member_path(region)) {
        Ok(f) => f,
        Err(e) if e.kind() == io::ErrorKind::NotFound => return Ok(false),
        Err(e) => return Err(e),
    };
    match JournalGuard::try_exclusive(lease) {
        Ok(_vacant) => Ok(false),
        Err((TryLockError::Error(e), _)) => Err(e),
        Err((TryLockError::WouldBlock, mut lease)) => {
            if let Some(expected) = ack {
                let mut actual = Vec::new();
                (&mut lease).take(expected.len() as u64 + 1).read_to_end(&mut actual)?;
                Ok(actual == expected)
            } else {
                Ok(true)
            }
        }
    }
}

/// The exclusive live name and bindings of this region's shared-journal participant.
#[derive(Resource, Clone)]
pub struct WalkerCoordinator {
    file: JournalFile,
    region: String,
    context: Context,
    lease: Arc<JournalGuard>,
    generation: u64,
    independent_peer: bool,
    fold_confirmations: bool,
    cancel: Option<Arc<std::sync::atomic::AtomicBool>>,
}

impl WalkerCoordinator {
    pub fn open(
        path: PathBuf,
        region: String,
        manifest: [u8; 32],
        ledger: PathBuf,
        clock: PathBuf,
    ) -> io::Result<Self> {
        Self::open_with_panel(path, region, manifest, ledger, clock, None)
    }

    pub fn open_with_panel(
        path: PathBuf,
        region: String,
        manifest: [u8; 32],
        ledger: PathBuf,
        clock: PathBuf,
        panel: Option<PathBuf>,
    ) -> io::Result<Self> {
        named(&region)?;
        let file = JournalFile::shared(path)?;
        let door_journal =
            panel.map(|p| JournalFile::shared(p).map(|journal| journal.path().to_owned())).transpose()?;
        if door_journal.as_deref() == Some(file.path()) {
            return Err(invalid("walker and door require distinct journals"));
        }
        let context = Context {
            format: if door_journal.is_some() { Format::MovingDoor } else { Format::Walker },
            door_journal,
            journal: file.path().to_owned(),
            manifest,
            ledger: ledger.canonicalize()?,
            clock: clock.canonicalize()?,
        };
        let _txn = file.transaction()?;
        let mut record = file.read::<Record>()?.map(Record::upgrade).transpose()?.unwrap_or_else(|| Record {
            context: context.clone(),
            regions: BTreeMap::new(),
            operation: None,
            history_bytes: 0,
        });
        record.context.promote(&file, &record.regions)?;
        if record.context.format == Format::Walker && context.format == Format::MovingDoor && record.operation.is_none()
        {
            for name in record.regions.keys() {
                if live(&file, name, None)? {
                    return Err(invalid("physical panel admission conflicts with live unbound walker region"));
                }
            }
            record.context.format = Format::MovingDoor;
            record.context.door_journal = context.door_journal.clone();
        }
        if record.context != context {
            return Err(invalid("walker journal manifest, path, ledger, door or common clock mismatch"));
        }
        let lease = lock_file(&file.member_path(&region))?;
        let lease = JournalGuard::try_exclusive(lease)
            .map_err(|(e, _)| io::Error::other(format!("walker regional membership already in use: {e}")))?;
        lease.file().set_len(0)?;
        let mark = record.regions.entry(region.clone()).or_default();
        mark.generation =
            mark.generation.checked_add(1).ok_or_else(|| invalid("walker region generation exhausted"))?;
        let generation = mark.generation;
        mark.replacement_reader = Some(generation);
        file.save(&record)?;
        Ok(Self {
            file,
            region,
            context,
            lease: Arc::new(lease),
            generation,
            independent_peer: false,
            fold_confirmations: false,
            cancel: None,
        })
    }

    /// From the first verified remote image, process this non-home member's walker ticks independently.
    pub fn with_independent_peer(mut self, enabled: bool) -> Self {
        self.independent_peer = enabled;
        self
    }

    /// Share the next home commit with a backlogged mirror's exact previous acknowledgement.
    pub fn with_folded_confirmations(mut self, enabled: bool) -> Self {
        self.fold_confirmations = enabled;
        self
    }

    pub fn wrap<W: WorldModule>(self, world: W) -> impl WorldModule {
        Coordinated { config: self, world }
    }

    pub fn request(
        path: PathBuf,
        from: &str,
        to: &str,
        actor: u64,
        principal: &str,
        capture_tick: u64,
    ) -> io::Result<()> {
        Self::request_key(path, RequestKey::new(from, to, actor, principal, capture_tick)?, None)
    }

    pub fn request_at_epoch(
        path: PathBuf,
        from: &str,
        to: &str,
        actor: u64,
        principal: &str,
        capture_tick: u64,
        expected_epoch: u64,
    ) -> io::Result<()> {
        Self::request_key(path, RequestKey::new(from, to, actor, principal, capture_tick)?, Some(expected_epoch))
    }

    fn request_key(path: PathBuf, key: RequestKey, expected: Option<u64>) -> io::Result<()> {
        let file = JournalFile::shared(path)?;
        let _txn = file.transaction()?;
        let mut r = read(&file)?;
        let epoch = r.operation.as_ref().map_or(1, Operation::epoch);
        if let Some(op) = &r.operation {
            if key.capture_tick <= op.capture_tick {
                let (original, source_epoch) = if key.capture_tick == op.capture_tick {
                    (op.key(), op.source_epoch)
                } else {
                    let receipt = historical(&file, r.history_bytes, op, |r| r.key.capture_tick == key.capture_tick)?;
                    (receipt.key, receipt.source_epoch)
                };
                if key != original {
                    return Err(invalid("different walker transfer at this capture tick"));
                }
                expect_epoch(expected, source_epoch, true)?;
                return file.sync_directory();
            }
            if op.ended.is_some()
                || op.first_target_tick.is_none()
                || op.owner() != key.source
                || op.source != key.target
                || key.principal != op.principal
                || key.actor != op.actor
            {
                return Err(invalid("walker transfer conflicts with the active owner or identity"));
            }
            if op.confirmed.as_ref().is_none_or(|cp| cp.tick < op.first_target_tick.unwrap())
                || op.batch.is_some()
                || [&op.source, &op.target].into_iter().any(|name| {
                    r.regions.get(name).is_none_or(|m| {
                        m.started != m.finished || Some(m.finished) != op.confirmed.as_ref().map(|cp| cp.tick)
                    })
                })
            {
                return Err(io::Error::new(
                    io::ErrorKind::WouldBlock,
                    "retry after both regions finish the current confirmed walker tick",
                ));
            }
        }
        r.context.promote(&file, &r.regions)?;
        expect_epoch(expected, epoch, false)?;
        epoch.checked_add(1).ok_or_else(|| invalid("walker owner epoch exhausted"))?;
        let src = r.regions.get(&key.source).ok_or_else(|| invalid("unknown walker source region"))?;
        if !live(&file, &key.source, None)?
            || src.started >= key.capture_tick
            || r.regions.get(&key.target).is_some_and(|m| m.started >= key.capture_tick)
        {
            return Err(invalid("source must be live before the requested capture tick"));
        }
        let source_generation = src.generation;
        let controller_generation = r.operation.as_ref().map_or(0, |op| op.controller_generation);
        let (home, home_generation, home_session, confirmed) = if let Some(previous) = r.operation.take() {
            if r.regions.get(&previous.home).is_none_or(|m| m.generation != previous.home_generation)
                || !live(&file, &previous.home, None)?
            {
                return Err(invalid("original walker source is unavailable"));
            }
            r.history_bytes = archive(
                &file,
                r.history_bytes,
                &Receipt {
                    journal: file.path().to_owned(),
                    key: previous.key(),
                    source_epoch: previous.source_epoch,
                    first_target_tick: previous.first_target_tick.unwrap(),
                },
            )?;
            (previous.home, previous.home_generation, previous.home_session, previous.confirmed)
        } else {
            (key.source.clone(), source_generation, None, None)
        };
        r.operation = Some(Operation {
            source: key.source,
            target: key.target,
            actor: key.actor,
            principal: key.principal,
            capture_tick: key.capture_tick,
            home,
            home_generation,
            home_session,
            controller_generation,
            source_epoch: epoch,
            source_generation,
            captured: None,
            boundary: None,
            ack_generation: None,
            first_target_tick: None,
            batch: None,
            confirmed,
            ended: None,
            reason: None,
        });
        file.save(&r)
    }

    pub fn commit(path: PathBuf, first_target_tick: u64) -> io::Result<u64> {
        Self::commit_key(path, first_target_tick, None)
    }

    pub fn commit_at_epoch(path: PathBuf, first_target_tick: u64, expected_epoch: u64) -> io::Result<u64> {
        Self::commit_key(path, first_target_tick, Some(expected_epoch))
    }

    fn commit_key(path: PathBuf, first_target_tick: u64, expected: Option<u64>) -> io::Result<u64> {
        let file = JournalFile::shared(path)?;
        let _txn = file.transaction()?;
        let mut r = read(&file)?;
        let op = r.operation.as_mut().ok_or_else(|| invalid("no walker transfer request"))?;
        if first_target_tick < op.capture_tick + 2 {
            let receipt = historical(&file, r.history_bytes, op, |r| r.first_target_tick == first_target_tick)?;
            expect_epoch(expected, receipt.source_epoch, true)?;
            file.sync_directory()?;
            return Ok(receipt.source_epoch + 1);
        }
        if op.first_target_tick == Some(first_target_tick) {
            expect_epoch(expected, op.source_epoch, true)?;
            file.sync_directory()?;
            return Ok(op.epoch());
        }
        r.context.promote(&file, &r.regions)?;
        expect_epoch(expected, op.source_epoch, false)?;
        if op.first_target_tick.is_some() || op.ended.is_some() || first_target_tick != op.capture_tick + 2 {
            return Err(invalid("walker transfer is no longer pending at the requested tick"));
        }
        if r.regions.get(&op.home).is_none_or(|m| m.generation != op.home_generation) || !live(&file, &op.home, None)? {
            return Err(invalid("original walker source is unavailable"));
        }
        let src = r.regions.get(&op.source).ok_or_else(|| invalid("missing source"))?;
        let dst = r.regions.get(&op.target).ok_or_else(|| invalid("missing destination"))?;
        if src.generation != op.source_generation || !live(&file, &op.source, None)? {
            return Err(invalid("original walker source is unavailable"));
        }
        if op.ack_generation != Some(dst.generation)
            || !live(&file, &op.target, Some(&ack_bytes(op.source_epoch, op.ready_image()?)))?
        {
            return Err(invalid("destination has not acknowledged the final source image"));
        }
        if src.finished != dst.finished
            || src.started != src.finished
            || dst.started != dst.finished
            || src.finished.checked_add(1) != Some(first_target_tick)
            || op.ready_image()?.tick.checked_add(1) != Some(first_target_tick)
        {
            return Err(invalid("commit requires both regions stopped at the preceding completed tick"));
        }
        op.first_target_tick = Some(first_target_tick);
        let epoch = op.epoch();
        file.save(&r)?;
        Ok(epoch)
    }

    pub(crate) fn contact_binding(&self) -> (&Path, &Path, &Path, [u8; 32]) {
        (&self.context.journal, &self.context.ledger, &self.context.clock, self.context.manifest)
    }

    /// Certify a locally sampled body after the handoff's movement systems have
    /// finished this tick. A region may still publish an older replica on its gateway.
    pub(crate) fn contact_authority(&self, actor: u64, tick: u64) -> io::Result<Option<(String, u64)>> {
        let rec = read(&self.file)?;
        let Some(op) = rec.operation.as_ref().filter(|op| op.actor == actor) else { return Ok(None) };
        if op.ended.is_some_and(|end| end <= tick) {
            return Err(io::Error::new(io::ErrorKind::NotFound, "walker left before contact observation"));
        }
        let before_first_capture = op.source_epoch == 1 && tick < op.capture_tick;
        let has_image = [&op.confirmed, &op.boundary, &op.captured].into_iter().flatten().any(|img| img.tick == tick);
        if !before_first_capture && !has_image {
            return Err(io::Error::new(io::ErrorKind::NotFound, "no authoritative walker image for contact tick"));
        }
        if op.first_target_tick.is_some_and(|first| first <= tick) {
            Ok(Some((op.target.clone(), op.source_epoch + 1)))
        } else {
            Ok(Some((op.source.clone(), op.source_epoch)))
        }
    }

    /// Identify the simulator for one completed actor tick. Checkpoints bound
    /// the contiguous sequence of executed ticks; a decision alone cannot
    /// certify the first tick on the destination. No pose or lease is returned.
    pub fn owner_at(path: PathBuf, actor: u64, tick: u64) -> io::Result<Value> {
        Self::observe(path, false, |file| Self::owner_at_locked(file, actor, tick))
    }

    /// Like owner_at, but report transaction contention without waiting for its holder.
    pub fn try_owner_at(path: PathBuf, actor: u64, tick: u64) -> io::Result<Value> {
        Self::observe(path, true, |file| Self::owner_at_locked(file, actor, tick))
    }

    fn owner_at_locked(file: &JournalFile, actor: u64, tick: u64) -> io::Result<Value> {
        Self::owner_in_record(file, &read(file)?, actor, tick)
    }

    fn validate_execution(rec: &Record, op: &Operation, tick: u64) -> io::Result<WalkerCheckpoint> {
        let unknown_tick = || io::Error::new(io::ErrorKind::NotFound, "walker tick has no confirmed execution");
        let latest = [&op.captured, &op.boundary, &op.confirmed]
            .into_iter()
            .flatten()
            .max_by_key(|image| image.tick)
            .ok_or_else(unknown_tick)?;
        if tick > latest.tick || op.ended.is_some_and(|end| tick > end) {
            return Err(unknown_tick());
        }
        // A restarted region's mark may advance without simulating this actor.
        // Only a durable image captured by the owner certifies the upper bound.
        let checkpoint = latest.decode()?;
        if op.home_session.is_none()
            || checkpoint.actor != op.actor
            || checkpoint.controller.per_world_id != op.principal
            || checkpoint.manifest != rec.context.manifest
            || checkpoint.namespace.len() != 16
            || op.captured.as_ref().is_some_and(|p| p.tick != op.capture_tick)
            || op
                .boundary
                .as_ref()
                .is_some_and(|p| Some(p.tick) != op.capture_tick.checked_add(1) || op.captured.is_none())
        {
            return Err(invalid("walker execution checkpoint conflicts with journal identity or tick"));
        }

        Ok(checkpoint)
    }

    // The transaction must cover both this snapshot and the receipt history it names.
    fn owner_in_record(file: &JournalFile, rec: &Record, actor: u64, tick: u64) -> io::Result<Value> {
        let op = rec
            .operation
            .as_ref()
            .filter(|op| op.actor == actor)
            .ok_or_else(|| io::Error::new(io::ErrorKind::NotFound, "walker absent from journal"))?;
        let unknown_tick = || io::Error::new(io::ErrorKind::NotFound, "walker tick has no confirmed execution");
        Self::validate_execution(rec, op, tick)?;

        let mut first_capture = op.capture_tick;
        let mut paused = false;
        let mut owner = op.home.clone();
        let mut epoch = 1;
        visit_receipts(file, rec.history_bytes, op, |receipt| {
            if receipt.source_epoch == 1 {
                first_capture = receipt.key.capture_tick;
            }
            paused |= receipt.paused_at(tick);
            if receipt.first_target_tick <= tick {
                owner = receipt.key.target;
                epoch = receipt.source_epoch + 1;
            }
        })?;
        if paused || tick < first_capture || (op.source_epoch == 1 && op.captured.is_none()) {
            return Err(unknown_tick());
        }
        if let Some(first) = op.first_target_tick {
            let boundary_tick = op.ready_image()?.tick;
            if first <= boundary_tick {
                return Err(invalid("walker ownership intervals overlap"));
            }
            // Early versions could pause a walker between the boundary and
            // its scheduled transfer. Such a region tick has no actor step.
            if tick > boundary_tick && tick < first {
                return Err(unknown_tick());
            }
            if tick >= first {
                owner = op.target.clone();
                epoch = op.source_epoch + 1;
            }
        }
        Ok(json!({"actor":actor, "tick":tick, "owner":owner, "epoch":epoch}))
    }

    pub fn status(path: PathBuf) -> io::Result<Value> {
        Self::observe(path, false, Self::status_locked)
    }

    /// Like status, but report transaction contention without waiting for its holder.
    pub fn try_status(path: PathBuf) -> io::Result<Value> {
        Self::observe(path, true, Self::status_locked)
    }

    fn observe(
        path: PathBuf,
        try_lock: bool,
        read_view: impl FnOnce(&JournalFile) -> io::Result<Value>,
    ) -> io::Result<Value> {
        let file = JournalFile::shared(path)?;
        let _guard = if try_lock {
            match file.try_transaction() {
                Err(e) if e.kind() == io::ErrorKind::WouldBlock => return Ok(json!({"transaction": "busy"})),
                lock => lock?,
            }
        } else {
            file.transaction()?
        };
        read_view(&file)
    }

    fn status_locked(file: &JournalFile) -> io::Result<Value> {
        let r = read(file)?;
        let regions: BTreeMap<_, _> = r.regions.iter().map(|(name, mark)| (name, mark.finished)).collect();
        let Some(op) = r.operation else { return Ok(json!({"phase":"idle","epoch":1,"regions":regions})) };
        let ready = match (&op.boundary, op.ack_generation, r.regions.get(&op.target)) {
            (Some(img), Some(generation), Some(mark)) if generation == mark.generation => {
                live(file, &op.target, Some(&ack_bytes(op.source_epoch, img)))?
            }
            _ => false,
        };
        Ok(json!({
            "phase": op.phase(), "epoch": op.epoch(), "home": op.home, "owner": op.owner(),
            "source_epoch": op.source_epoch, "source": op.source, "target": op.target,
            "actor": op.actor, "principal": op.principal, "capture_tick": op.capture_tick,
            "source_checkpoint_tick": op.boundary.as_ref().or(op.captured.as_ref()).map(|s| s.tick),
            "ack_tick": op.ack_generation.and(op.boundary.as_ref().map(|s| s.tick)),
            "target_ready": ready, "first_target_tick": op.first_target_tick,
            "batch_tick": op.batch.as_ref().map(|s| s.tick), "confirmed_tick": op.confirmed.as_ref().map(|s| s.tick),
            "ended_tick": op.ended, "reason": op.reason, "regions": regions,
        }))
    }

    fn update<T>(&self, f: impl FnOnce(&mut Record) -> io::Result<T>) -> io::Result<T> {
        self.update_if(|r| Ok((f(r)?, true)))
    }

    fn update_if<T>(&self, f: impl FnOnce(&mut Record) -> io::Result<(T, bool)>) -> io::Result<T> {
        self.update_observed(f, |_| {})
    }

    // Only observe a completed save, still under the transaction. An observer
    // cannot roll back the committed record or report a failed mutation.
    fn update_observed<T>(
        &self,
        f: impl FnOnce(&mut Record) -> io::Result<(T, bool)>,
        after_save: impl FnOnce(&Record),
    ) -> io::Result<T> {
        let opening = tracing::enabled!(target: "osage_walker_io", tracing::Level::DEBUG).then(std::time::Instant::now);
        let txn = if self.cancel.is_some() {
            loop {
                self.check_running()?;
                match self.file.try_transaction() {
                    Err(e) if e.kind() == io::ErrorKind::WouldBlock => {
                        std::thread::sleep(std::time::Duration::from_millis(2))
                    }
                    result => break result?,
                }
            }
        } else {
            self.file.transaction()?
        };
        let acquired = opening.map(|_| std::time::Instant::now());
        let mut r = read(&self.file)?;
        if r.context != self.context || r.regions.get(&self.region).map(|v| v.generation) != Some(self.generation) {
            return Err(invalid("retired walker membership or journal binding"));
        }
        let old = opening.map(|_| (r.regions[&self.region].started, r.regions[&self.region].finished));
        let original = r.operation.as_ref().is_some_and(|op| op.controller_generation == 0);
        let (result, changed_record) = f(&mut r)?;
        if !changed_record {
            return Ok(result);
        }
        // An ordinary save by an older participant can remove every unknown
        // field. Restore only our own claim, never one for a different region.
        r.regions.get_mut(&self.region).unwrap().replacement_reader = Some(self.generation);
        if original && r.operation.as_ref().is_some_and(|op| op.controller_generation != 0) {
            r.require_replacement_readers(&self.file)?;
        }
        let changed = opening.map(|_| std::time::Instant::now());
        let saved = if let Some(time) = changed {
            let stages = self.file.save_observed(&r, || time.elapsed().as_nanos() as u64)?;
            Some((stages, time.elapsed().as_nanos() as u64))
        } else {
            self.file.save(&r)?;
            None
        };
        after_save(&r);
        drop(txn);
        if let (Some(start), Some(acquired), Some(changed), Some((old_start, old_finish)), Some((stages, save_ns))) =
            (opening, acquired, changed, old, saved)
        {
            let mark = &r.regions[&self.region];
            tracing::debug!(target: "osage_walker_io", region=%self.region, old_start, old_finish,
                started=mark.started, finished=mark.finished, lock_us=(acquired-start).as_micros() as u64,
                change_us=(changed-acquired).as_micros() as u64, save_us=save_ns/1000, save_ns,
                create_ns=stages.created, encode_flush_ns=stages.flushed-stages.created,
                file_sync_ns=stages.synced-stages.flushed, rename_ns=stages.renamed-stages.synced,
                directory_sync_ns=stages.committed-stages.renamed, return_ns=save_ns-stages.committed,
                "durable walker transaction");
        }
        Ok(result)
    }

    fn check_running(&self) -> io::Result<()> {
        if self.cancel.as_ref().is_some_and(|flag| flag.load(std::sync::atomic::Ordering::Acquire)) {
            return Err(io::Error::new(io::ErrorKind::Interrupted, "walker peer stopping"));
        }
        Ok(())
    }

    fn acknowledge(&self, epoch: u64, image: &Image) -> io::Result<()> {
        self.write_lease(&ack_bytes(epoch, image))
    }

    fn write_lease(&self, bytes: &[u8]) -> io::Result<()> {
        let mut lease = self.lease.file();
        lease.set_len(0)?;
        lease.rewind()?;
        lease.write_all(bytes)?;
        lease.flush()
    }
}

struct Coordinated<W> {
    config: WalkerCoordinator,
    world: W,
}
impl<W: WorldModule> Plugin for Coordinated<W> {
    fn build(&self, app: &mut App) {
        self.world.build(app);
        app.insert_resource(self.config.clone());
        runtime::install(app);
    }
}
impl<W: WorldModule> WorldModule for Coordinated<W> {
    fn spatial_interest(&self) -> Option<SpatialInterest> {
        self.world.spatial_interest()
    }
    fn actions(&self) -> &'static [&'static str] {
        self.world.actions()
    }
    fn component_types(&self) -> Vec<TypeSpec> {
        self.world.component_types()
    }
    fn descriptors(&self) -> Vec<u8> {
        self.world.descriptors()
    }
}
