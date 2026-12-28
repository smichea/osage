// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

//! One ordered suffix for shared edits and completed ownership decisions.
use super::{events::Event, *};
use sha2::{Digest, Sha256};
use std::path::Path;

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub(super) enum Change {
    Edit { owner: String, epoch: u64, event: Event },
    Transfer { from: String, epoch: u64, to: String, tick: u64 },
}

impl Change {
    fn tick(&self) -> u64 {
        match self {
            Self::Edit { event, .. } => event.tick,
            Self::Transfer { tick, .. } => *tick,
        }
    }

    fn replay(&self, state: &mut Shared<Journal>) -> io::Result<()> {
        let a = &mut state.authority;
        match self {
            Self::Edit { owner, epoch, event } => {
                if *owner != a.owner || *epoch != a.epoch.get() {
                    return Err(io::Error::other("wrong door event owner or epoch"));
                }
                event.validate(&state.door)?;
                if let Some(release) = event.panel_tick
                    && event.tick.checked_add(1) != Some(release)
                {
                    return Err(io::Error::other("invalid shared door collision release"));
                }
                state.door.decide(event.clone(), Some(a)).map_err(|(_, msg)| io::Error::other(msg))?;
                a.advance()
            }
            Self::Transfer { from, epoch, to, .. } => a.handoff(from, to, *epoch),
        }
    }
}

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub(super) struct Log {
    clock: PathBuf,
    checkpoint_tick: u64,
    checkpoint: Shared<Journal>,
    changes: Vec<Change>,
}

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub(super) struct Record<H = Log> {
    shared_history: H,
    sha256: [u8; 32],
}

impl Record {
    pub(super) fn restore(self, clock: Option<&Path>) -> io::Result<(Shared<Journal>, Box<Log>)> {
        let log = self.shared_history;
        if clock.is_some_and(|p| p != log.clock)
            || log.changes.len() > events::LIMIT
            || log.checkpoint.door.identity.is_none()
        {
            return Err(io::Error::other("invalid shared door event checkpoint or clock"));
        }
        let mut state = log.checkpoint.clone();
        let mut tick = log.checkpoint_tick;
        for change in &log.changes {
            if change.tick() < tick {
                return Err(io::Error::other("shared door event tick regression"));
            }
            change.replay(&mut state)?;
            tick = change.tick();
        }
        if self.sha256 != log.digest(&state.authority, &state.door)? {
            return Err(io::Error::other("shared door event digest mismatch"));
        }
        Ok((state, Box::new(log)))
    }
}

impl Log {
    fn digest(&self, authority: &Authority, door: &Journal) -> io::Result<[u8; 32]> {
        let mut hash = Sha256::new();
        hash.update(b"osage.paris.shared-door.events/1\0");
        hash.update(serde_json::to_vec(&(self, authority, door))?);
        Ok(hash.finalize().into())
    }

    fn save(&self, file: &JournalFile, authority: &Authority, door: &Journal) -> io::Result<()> {
        file.save(&Record { shared_history: self, sha256: self.digest(authority, door)? })
    }

    pub(super) fn create(file: &JournalFile, clock: &Path, authority: &Authority, door: &Journal) -> io::Result<()> {
        let log = Self {
            clock: clock.to_owned(),
            checkpoint_tick: physical::released(clock)?,
            checkpoint: Shared { authority: authority.clone(), door: door.clone() },
            changes: Vec::new(),
        };
        log.save(file, authority, door)
    }

    fn latest(&self) -> u64 {
        self.changes.last().map_or(self.checkpoint_tick, Change::tick)
    }

    pub(super) fn released(&self) -> io::Result<u64> {
        let tick = physical::released(&self.clock)?;
        if tick < self.latest() {
            return Err(io::Error::other("shared door clock regressed"));
        }
        Ok(tick)
    }

    // Only the writer holding the shared transaction may append. A failed
    // save drops this local copy and the next writer reopens the durable one.
    pub(super) fn append(
        &mut self,
        file: &JournalFile,
        prior: (&Authority, &Journal),
        change: Change,
        next: (&Authority, &Journal),
    ) -> io::Result<()> {
        if self.changes.len() == events::LIMIT {
            self.checkpoint_tick = self.latest();
            self.checkpoint = Shared { authority: prior.0.clone(), door: prior.1.clone() };
            self.changes.clear();
        }
        self.changes.push(change);
        self.save(file, next.0, next.1)
    }
}

impl DoorStore {
    /// Enable replay on a fresh or previously event-backed shared journal.
    pub fn with_shared_events(mut self, clock: &Path) -> io::Result<Self> {
        if self.member.is_none() || self.has_panel() {
            return Err(io::Error::other("configure shared events before binding the panel"));
        }
        self.shared_clock = Some(clock.canonicalize()?);
        Ok(self)
    }

    pub(super) fn read_shared(&self) -> io::Result<(Shared<Journal>, Option<Box<Log>>)> {
        let missing = || io::Error::other("missing shared door journal");
        if let Some(clock) = &self.shared_clock {
            let record = self.file.read::<Record>()?.ok_or_else(missing)?;
            let (state, log) = record.restore(Some(clock))?;
            Ok((state, Some(log)))
        } else {
            Ok((self.file.read()?.ok_or_else(missing)?, None))
        }
    }
}
