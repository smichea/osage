// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

//! One fixed Paris walker, two regional simulations and one durable ownership decision.
mod runtime;

use crate::{
    checkpoint::WalkerCheckpoint,
    journal::{JournalFile, existing_lock_file, lock_file},
};
use bevy::prelude::*;
use osage_world_module_api::{SpatialInterest, TypeSpec, WorldModule};
use prost::Message;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::{
    collections::BTreeMap,
    fs::{File, TryLockError},
    io::{self, Seek, Write},
    path::PathBuf,
    sync::Arc,
};

fn invalid(message: &str) -> io::Error {
    io::Error::new(io::ErrorKind::InvalidData, message)
}

#[derive(Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
enum Format {
    #[serde(rename = "osage-paris-walker-handoff/1")]
    Walker,
}

#[derive(Clone, PartialEq, Eq, Serialize, Deserialize)]
struct Context {
    format: Format,
    journal: PathBuf,
    manifest: [u8; 32],
    ledger: PathBuf,
    clock: PathBuf,
}

#[derive(Default, Serialize, Deserialize)]
struct Mark {
    generation: u64,
    started: u64,
    finished: u64,
}

#[derive(Serialize, Deserialize)]
struct Record {
    context: Context,
    regions: BTreeMap<String, Mark>,
    operation: Option<Operation>,
}

#[derive(Serialize, Deserialize)]
struct Operation {
    source: String,
    target: String,
    actor: u64,
    principal: String,
    capture_tick: u64,
    source_generation: u64,
    source_session: Option<u64>,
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
impl Operation {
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
        if let Some(first) = &self.captured {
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
fn read(file: &JournalFile) -> io::Result<Record> {
    let rec: Record = file.read()?.ok_or_else(|| invalid("walker journal has not been initialized"))?;
    if rec.context.journal != file.path() {
        return Err(invalid("walker journal was moved or copied"));
    }
    Ok(rec)
}
fn live(file: &JournalFile, region: &str, ack: Option<&[u8]>) -> io::Result<bool> {
    use std::io::Read;
    let mut lease = match existing_lock_file(&file.member_path(region)) {
        Ok(f) => f,
        Err(e) if e.kind() == io::ErrorKind::NotFound => return Ok(false),
        Err(e) => return Err(e),
    };
    match lease.try_lock() {
        Ok(()) => Ok(false),
        Err(TryLockError::Error(e)) => Err(e),
        Err(TryLockError::WouldBlock) => {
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
    lease: Arc<File>,
    generation: u64,
}

impl WalkerCoordinator {
    pub fn open(
        path: PathBuf,
        region: String,
        manifest: [u8; 32],
        ledger: PathBuf,
        clock: PathBuf,
    ) -> io::Result<Self> {
        named(&region)?;
        let file = JournalFile::shared(path)?;
        let context = Context {
            format: Format::Walker,
            journal: file.path().to_owned(),
            manifest,
            ledger: ledger.canonicalize()?,
            clock: clock.canonicalize()?,
        };
        let _txn = file.transaction()?;
        let mut record = file.read::<Record>()?.unwrap_or_else(|| Record {
            context: context.clone(),
            regions: BTreeMap::new(),
            operation: None,
        });
        if record.context != context {
            return Err(invalid("walker journal manifest, path, ledger or common clock mismatch"));
        }
        let lease = lock_file(&file.member_path(&region))?;
        lease.try_lock().map_err(|e| io::Error::other(format!("walker regional membership already in use: {e}")))?;
        lease.set_len(0)?;
        let mark = record.regions.entry(region.clone()).or_default();
        mark.generation =
            mark.generation.checked_add(1).ok_or_else(|| invalid("walker region generation exhausted"))?;
        let generation = mark.generation;
        file.save(&record)?;
        Ok(Self { file, region, context, lease: Arc::new(lease), generation })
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
        let file = JournalFile::shared(path)?;
        let _txn = file.transaction()?;
        let mut r = read(&file)?;
        if let Some(op) = &r.operation {
            if (op.source.as_str(), op.target.as_str(), op.actor, op.principal.as_str(), op.capture_tick)
                == (from, to, actor, principal, capture_tick)
            {
                file.sync_directory()?;
                return Ok(());
            }
            return Err(invalid("walker journal already has a different operation"));
        }
        let src = r.regions.get(from).ok_or_else(|| invalid("unknown walker source region"))?;
        if !live(&file, from, None)?
            || src.started >= capture_tick
            || r.regions.get(to).is_some_and(|m| m.started >= capture_tick)
        {
            return Err(invalid("source must be live before the requested capture tick"));
        }
        r.operation = Some(Operation {
            source: from.into(),
            target: to.into(),
            actor,
            principal: principal.into(),
            capture_tick,
            source_generation: src.generation,
            source_session: None,
            captured: None,
            boundary: None,
            ack_generation: None,
            first_target_tick: None,
            batch: None,
            confirmed: None,
            ended: None,
            reason: None,
        });
        file.save(&r)
    }

    pub fn commit(path: PathBuf, first_target_tick: u64) -> io::Result<u64> {
        let file = JournalFile::shared(path)?;
        let _txn = file.transaction()?;
        let mut r = read(&file)?;
        let op = r.operation.as_mut().ok_or_else(|| invalid("no walker transfer request"))?;
        if op.first_target_tick == Some(first_target_tick) {
            file.sync_directory()?;
            return Ok(2);
        }
        if op.first_target_tick.is_some() || op.ended.is_some() {
            return Err(invalid("walker transfer is no longer pending"));
        }
        let src = r.regions.get(&op.source).ok_or_else(|| invalid("missing source"))?;
        let dst = r.regions.get(&op.target).ok_or_else(|| invalid("missing destination"))?;
        if src.generation != op.source_generation || !live(&file, &op.source, None)? {
            return Err(invalid("original walker source is unavailable"));
        }
        if op.ack_generation != Some(dst.generation) || !live(&file, &op.target, Some(&op.ready_image()?.data))? {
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
        file.save(&r)?;
        Ok(2)
    }

    pub fn status(path: PathBuf) -> io::Result<Value> {
        let file = JournalFile::shared(path)?;
        let _txn = file.transaction()?;
        let r = read(&file)?;
        let regions: BTreeMap<_, _> = r.regions.iter().map(|(name, mark)| (name, mark.finished)).collect();
        let Some(op) = r.operation else { return Ok(json!({"phase":"idle","epoch":1,"regions":regions})) };
        let ready = match (&op.boundary, op.ack_generation, r.regions.get(&op.target)) {
            (Some(img), Some(generation), Some(mark)) if generation == mark.generation => {
                live(&file, &op.target, Some(&img.data))?
            }
            _ => false,
        };
        Ok(
            json!({"phase":op.phase(),"epoch":if op.first_target_tick.is_some(){2}else{1},"source":op.source,"target":op.target,"actor":op.actor,"principal":op.principal,"capture_tick":op.capture_tick,"source_checkpoint_tick":op.boundary.as_ref().or(op.captured.as_ref()).map(|s|s.tick),"ack_tick":op.ack_generation.and(op.boundary.as_ref().map(|s|s.tick)),"target_ready":ready,"first_target_tick":op.first_target_tick,"batch_tick":op.batch.as_ref().map(|s|s.tick),"confirmed_tick":op.confirmed.as_ref().map(|s|s.tick),"ended_tick":op.ended,"reason":op.reason,"regions":regions}),
        )
    }

    fn update<T>(&self, f: impl FnOnce(&mut Record) -> io::Result<T>) -> io::Result<T> {
        let _txn = self.file.transaction()?;
        let mut r = read(&self.file)?;
        if r.context != self.context || r.regions.get(&self.region).map(|v| v.generation) != Some(self.generation) {
            return Err(invalid("retired walker membership or journal binding"));
        }
        let result = f(&mut r)?;
        self.file.save(&r)?;
        Ok(result)
    }

    fn acknowledge(&self, image: &Image) -> io::Result<()> {
        let mut lease = &*self.lease;
        lease.set_len(0)?;
        lease.rewind()?;
        lease.write_all(&image.data)?;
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
