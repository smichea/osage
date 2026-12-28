// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

//! One durable decision and ephemeral, incarnation-specific shadow acknowledgements.
use std::{
    fs::TryLockError,
    io::{self, Seek, Write},
    num::NonZeroU64,
    path::PathBuf,
    sync::{Arc, Mutex},
};

use serde::{Deserialize, Serialize};

use super::{DoorIdentity, DoorStore, Journal, shared_events};
use crate::journal::{JournalFile, JournalGuard, existing_lock_file, lock_file};

#[derive(Clone, Copy, Deserialize, Serialize)]
enum Format {
    #[serde(rename = "osage-paris-shared-door/1")]
    SharedDoor,
    #[serde(rename = "osage-paris-shared-door/2")]
    SharedPhysicalDoor,
}

#[derive(Clone, Deserialize, Serialize)]
pub(super) struct Authority {
    format: Format,
    pub manifest_sha256: [u8; 32],
    pub ledger: PathBuf,
    pub owner: String,
    pub epoch: NonZeroU64,
    previous_owner: Option<String>,
    // Every journal write, including a new rejection or an unchanged desired state.
    pub position: u64,
}

#[derive(Clone, Deserialize, Serialize)]
pub(super) struct Shared<J> {
    #[serde(flatten)]
    pub authority: Authority,
    pub door: J,
}

pub(super) enum Stored {
    Replay(Box<super::shared_events::Record>),
    Shared(Shared<Journal>),
    Exclusive(Journal),
}

// Select the envelope before decoding. The untagged serde buffer loses JSON's
// string-to-integer map-key handling for the tick-indexed physical timeline.
impl<'de> Deserialize<'de> for Stored {
    fn deserialize<D: serde::Deserializer<'de>>(data: D) -> Result<Self, D::Error> {
        let value = serde_json::Value::deserialize(data)?;
        if value.get("shared_history").is_some() {
            serde_json::from_value(value).map(Self::Replay)
        } else if value.get("format").is_some() || value.get("door").is_some() {
            serde_json::from_value(value).map(Self::Shared)
        } else {
            serde_json::from_value(value).map(Self::Exclusive)
        }
        .map_err(serde::de::Error::custom)
    }
}

impl Authority {
    pub fn initial(owner: String, manifest_sha256: [u8; 32], ledger: PathBuf) -> Self {
        Self {
            format: Format::SharedDoor,
            manifest_sha256,
            ledger,
            owner,
            epoch: NonZeroU64::MIN,
            previous_owner: None,
            position: 0,
        }
    }

    pub(super) fn bind_panel(&mut self) -> io::Result<()> {
        self.format = Format::SharedPhysicalDoor;
        self.advance()
    }

    pub(super) fn handoff(&mut self, from: &str, to: &str, epoch: u64) -> io::Result<()> {
        named(to)?;
        if from == to || self.owner != from || self.epoch.get() != epoch {
            return Err(io::Error::other("invalid door transfer owner or epoch"));
        }
        self.epoch = self.epoch.checked_add(1).ok_or_else(|| io::Error::other("door owner epoch exhausted"))?;
        self.previous_owner = Some(std::mem::replace(&mut self.owner, to.to_owned()));
        self.advance()
    }

    pub fn advance(&mut self) -> io::Result<()> {
        self.position =
            self.position.checked_add(1).ok_or_else(|| io::Error::other("door journal position exhausted"))?;
        Ok(())
    }
}

pub(super) fn named(region: &str) -> io::Result<()> {
    if (1..=64).contains(&region.len()) && region.bytes().all(|c| c.is_ascii_alphanumeric() || matches!(c, b'_' | b'-'))
    {
        Ok(())
    } else {
        Err(io::Error::new(
            io::ErrorKind::InvalidInput,
            "expected a 1-64 character region name using ASCII letters, digits, hyphen or underscore",
        ))
    }
}

#[derive(Serialize, Deserialize, PartialEq, Eq)]
struct Prepared {
    manifest_sha256: [u8; 32],
    namespace: [u8; 16],
    entity: NonZeroU64,
    epoch: NonZeroU64,
    position: u64,
}

impl Prepared {
    fn new(identity: &DoorIdentity, authority: &Authority) -> Self {
        Self {
            manifest_sha256: authority.manifest_sha256,
            namespace: identity.namespace,
            entity: identity.entity,
            epoch: authority.epoch,
            position: authority.position,
        }
    }
}

#[derive(Clone)]
pub(super) struct Member {
    pub name: String,
    pub manifest_sha256: [u8; 32],
    pub ledger: PathBuf,
    lease: Arc<Mutex<Option<JournalGuard>>>,
    acknowledged: Option<(NonZeroU64, u64)>,
}

impl Member {
    pub fn join(file: &JournalFile, name: String, manifest_sha256: [u8; 32], ledger: PathBuf) -> io::Result<Self> {
        named(&name)?;
        let _txn = file.transaction()?;
        let lease = lock_file(&file.member_path(&name))?;
        let lease = JournalGuard::try_exclusive(lease)
            .map_err(|(e, _)| io::Error::other(format!("cannot claim live door region {name}: {e}")))?;
        // An old incarnation may have left its last acknowledgement in the file.
        lease.file().set_len(0)?;
        Ok(Self { name, manifest_sha256, ledger, lease: Arc::new(Mutex::new(Some(lease))), acknowledged: None })
    }

    #[cfg(target_os = "linux")]
    pub fn retire(&self) {
        // Configuration and the ECS may still have clones. Dropping the
        // shared guard invalidates the old ready acknowledgement for all.
        self.lease.lock().expect("door region lease").take();
    }

    #[cfg(target_os = "linux")]
    pub fn try_retire(&self) {
        // The worker will finish retirement if an acknowledgement is in progress.
        if let Ok(mut lease) = self.lease.try_lock() {
            lease.take();
        }
    }

    #[cfg(all(test, target_os = "linux"))]
    pub(super) fn duplicate_lease(&self) -> std::fs::File {
        self.lease.lock().unwrap().as_ref().unwrap().file().try_clone().unwrap()
    }

    pub fn live(&self) -> bool {
        self.lease.lock().expect("door region lease").is_some()
    }

    pub(super) fn ensure_previous_members_offline(&self, file: &JournalFile) -> io::Result<()> {
        // Older journal formats have no member list. An admitted incarnation
        // holds a lease with a nonempty receipt until it shuts down. Admissions
        // and receipt changes are serialized by the same transaction as migration.
        let prefix = file.member_path("");
        let prefix = prefix.file_name().unwrap().as_encoded_bytes();
        let own = file.member_path(&self.name);
        for entry in std::fs::read_dir(own.parent().unwrap())? {
            let entry = entry?;
            if !entry.file_name().as_encoded_bytes().starts_with(prefix) || entry.path() == own {
                continue;
            }
            let lease = existing_lock_file(&entry.path())?;
            if lease.metadata()?.len() == 0 {
                continue;
            }
            match JournalGuard::try_exclusive(lease) {
                Ok(_vacant) => (),
                Err((TryLockError::WouldBlock, _)) => {
                    return Err(io::Error::new(
                        io::ErrorKind::WouldBlock,
                        "physical door upgrade requires previously admitted regions to stop",
                    ));
                }
                Err((TryLockError::Error(e), _)) => return Err(e),
            }
        }
        Ok(())
    }

    /// Called under the journal transaction after this process accepts the snapshot.
    pub fn acknowledge(&mut self, identity: &DoorIdentity, authority: &Authority) -> io::Result<()> {
        let guard = self.lease.lock().expect("door region lease");
        let mut lease = guard.as_ref().ok_or_else(|| io::Error::other("door region incarnation retired"))?.file();
        let tick = (authority.epoch, authority.position);
        if self.acknowledged != Some(tick) {
            lease.set_len(0)?;
            lease.rewind()?;
            serde_json::to_writer(&mut lease, &Prepared::new(identity, authority))?;
            lease.flush()?;
            self.acknowledged = Some(tick);
        }
        Ok(())
    }
}

pub(super) fn transfer(file: &JournalFile, from: &str, to: &str, expected_epoch: u64) -> io::Result<u64> {
    named(from)?;
    named(to)?;
    if from == to {
        return Err(io::Error::other("door transfer needs two different regions"));
    }
    let _txn = file.transaction()?;
    let (record, history) = match file.read()? {
        Some(Stored::Shared(state)) => (state, None),
        Some(Stored::Replay(record)) => {
            let (state, log) = record.restore(None)?;
            (state, Some(log))
        }
        _ => return Err(io::Error::other("missing shared door journal")),
    };
    let identity = record.door.identity.as_ref().ok_or_else(|| io::Error::other("missing durable door identity"))?;
    if identity.store != file.path() {
        return Err(io::Error::other("door transfer journal path differs from durable identity"));
    }
    let authority = &record.authority;
    if authority.owner == to
        && authority.previous_owner.as_deref() == Some(from)
        && expected_epoch.checked_add(1) == Some(authority.epoch.get())
    {
        file.sync_directory()?;
        return Ok(authority.epoch.get());
    }
    if authority.owner != from || authority.epoch.get() != expected_epoch {
        return Err(io::Error::other("stale door transfer owner or epoch"));
    }
    // A live ready process holds this file all the way through shutdown. An
    // unlocked file may contain bytes from a process killed before this check.
    let lease = existing_lock_file(&file.member_path(to))
        .map_err(|e| io::Error::other(format!("door destination not ready: {e}")))?;
    let lease = match JournalGuard::try_exclusive(lease) {
        Err((TryLockError::WouldBlock, lease)) => lease,
        Err((TryLockError::Error(e), _)) => return Err(e),
        Ok(_vacant) => return Err(io::Error::other("door destination not ready: region is offline")),
    };
    let prepared: Prepared =
        serde_json::from_reader(lease).map_err(|e| io::Error::other(format!("door destination not ready: {e}")))?;
    if prepared != Prepared::new(identity, authority) {
        return Err(io::Error::other("door destination not ready: stale snapshot"));
    }
    Ok(commit(file, authority, &record.door, history, to)?.epoch.get())
}

// Both paths have validated a live destination at this exact position
// and hold the exclusive transaction through durable replacement.
fn commit(
    file: &JournalFile,
    prior: &Authority,
    door: &Journal,
    history: Option<Box<shared_events::Log>>,
    to: &str,
) -> io::Result<Authority> {
    let mut authority = prior.clone();
    authority.handoff(&prior.owner, to, prior.epoch.get())?;
    if let Some(mut log) = history {
        let change = shared_events::Change::Transfer {
            from: prior.owner.clone(),
            epoch: prior.epoch.get(),
            to: to.to_owned(),
            tick: log.released()?,
        };
        log.append(file, (prior, door), change, (&authority, door))?;
    } else {
        file.save(&Shared { authority: authority.clone(), door })?;
    }
    Ok(authority)
}

fn vacant(file: &JournalFile, owner: &str) -> io::Result<Option<JournalGuard>> {
    named(owner)?;
    let lease = existing_lock_file(&file.member_path(owner))?;
    match JournalGuard::try_exclusive(lease) {
        Ok(guard) => Ok(Some(guard)),
        Err((TryLockError::WouldBlock, _)) => Ok(None),
        Err((TryLockError::Error(e), _)) => Err(e),
    }
}

impl DoorStore {
    /// Allow a live shared member to succeed an owner whose process lease has closed.
    pub fn with_owner_failover(mut self) -> io::Result<Self> {
        if self.member.is_none() {
            return Err(io::Error::other("door failover requires a shared region"));
        }
        self.owner_failover = true;
        Ok(self)
    }

    pub(super) fn refresh_member(&mut self, guard: crate::journal::JournalGuard) -> io::Result<()> {
        self.refresh_locked()?;
        self.acknowledge()?;
        let current = self.authority.as_ref().expect("activated shared door");
        if !self.owner_failover
            || current.owner == self.member.as_ref().unwrap().name
            || vacant(&self.file, &current.owner)?.is_none()
        {
            return Ok(());
        }
        // Never upgrade a reader in place. Another shadow or a returning
        // incarnation may win the gap. A busy journal waits for the next poll.
        let observed_epoch = current.epoch;
        drop(guard);
        let _txn = match self.file.try_transaction() {
            Ok(guard) => guard,
            Err(e) if e.kind() == io::ErrorKind::WouldBlock => return Ok(()),
            Err(e) => return Err(e),
        };
        let history = self.refresh_locked()?;
        self.acknowledge()?;
        let prior = self.authority.as_ref().unwrap();
        if prior.epoch != observed_epoch {
            return Ok(());
        }
        let Some(_vacancy) = vacant(&self.file, &prior.owner)? else { return Ok(()) };
        let member = self.member.as_ref().unwrap();
        // Keep this incarnation alive even if the relay is being retired.
        let live = member.lease.lock().expect("door region lease");
        if live.is_none() {
            return Ok(());
        }
        self.authority = Some(commit(&self.file, prior, &self.journal, history, &member.name)?);
        drop(live);
        self.acknowledge()
    }
}
