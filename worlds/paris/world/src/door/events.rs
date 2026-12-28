// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

//! Bounded decision replay for a visit door with one writer.
use super::*;
use sha2::{Digest, Sha256};

pub(super) const LIMIT: usize = 64;

#[derive(Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub(super) struct Event {
    pub tick: u64,
    // Preserve the digest of logical histories written before panel support.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub panel_tick: Option<u64>,
    pub principal: String,
    pub incarnation: String,
    pub sequence: u64,
    pub expected: u64,
    pub desired: bool,
}

impl Event {
    pub(super) fn validate(&self, journal: &Journal) -> io::Result<()> {
        let previous = journal.writers.get(&self.principal).and_then(|w| w.get(&self.incarnation));
        if self.sequence == 0
            || self.incarnation.is_empty()
            || self.incarnation.len() > 128
            || previous.and_then(|v| v.back()).is_some_and(|last| self.sequence <= last.sequence)
        {
            return Err(io::Error::other("invalid door event order or operation key"));
        }
        Ok(())
    }
}

impl Journal {
    // Admission and retry handling have already selected a new operation.
    pub(super) fn decide(
        &mut self,
        event: Event,
        authority: Option<&Authority>,
    ) -> Result<&Outcome, (ActionStatus, &'static str)> {
        let accepted = event.expected == self.revision;
        let changes = accepted && self.open != event.desired;
        if event.panel_tick.is_some_and(|t| t <= event.tick || !changes || self.panel.is_none()) {
            return Err((ActionStatus::Failed, "unexpected physical door release"));
        }
        if changes {
            self.revision = self.revision.checked_add(1).ok_or((ActionStatus::Failed, "door revision exhausted"))?;
            if let Some(history) = &mut self.panel {
                history.commit(event.panel_tick, event.desired, self.revision).map_err(persistence_error)?;
            }
            self.open = event.desired;
        }
        let records = self.writers.entry(event.principal).or_default().entry(event.incarnation).or_default();
        records.push_back(Outcome {
            sequence: event.sequence,
            expected: event.expected,
            desired: event.desired,
            revision: self.revision,
            accepted,
            owner_epoch: authority.map(|a| a.epoch.get()),
            owner_region: authority.map(|a| a.owner.clone()),
        });
        if records.len() > RETAINED {
            records.pop_front();
        }
        Ok(records.back().unwrap())
    }
}

#[derive(Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub(super) struct History {
    manifest: [u8; 32],
    clock: PathBuf,
    checkpoint_tick: u64,
    checkpoint: Journal,
    events: Vec<Event>,
}

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Record<H> {
    history: H,
    sha256: [u8; 32],
}

impl History {
    pub(super) fn matches_clock(&self, clock: &std::path::Path) -> bool {
        self.clock == clock
    }

    fn digest(&self, journal: &Journal) -> io::Result<[u8; 32]> {
        let mut hash = Sha256::new();
        hash.update(b"osage.paris.door.events/1\0");
        hash.update(serde_json::to_vec(&(self, journal))?);
        Ok(hash.finalize().into())
    }

    fn latest(&self) -> u64 {
        self.events.last().map_or(self.checkpoint_tick, |e| e.tick)
    }

    fn replay(&self) -> io::Result<Journal> {
        if self.events.len() > LIMIT || self.checkpoint.identity.is_none() {
            return Err(io::Error::other("invalid door event checkpoint"));
        }
        let mut journal = self.checkpoint.clone();
        let mut tick = self.checkpoint_tick;
        for event in &self.events {
            if event.tick < tick {
                return Err(io::Error::other("invalid door event order"));
            }
            event.validate(&journal)?;
            journal.decide(event.clone(), None).map_err(|(_, msg)| io::Error::other(msg))?;
            tick = event.tick;
        }
        Ok(journal)
    }

    fn save(&self, file: &JournalFile, journal: &Journal) -> io::Result<()> {
        file.save(&Record { history: self, sha256: self.digest(journal)? })
    }

    pub(super) fn activate(&mut self, file: &JournalFile, journal: &Journal, tick: u64) -> io::Result<()> {
        if journal.identity.is_none() || tick < self.latest() {
            return Err(io::Error::other("door event replay requires a durable identity and a current clock"));
        }
        if self.checkpoint.identity.is_some() && self.checkpoint.panel.is_some() != journal.panel.is_some() {
            return Err(io::Error::other("door event panel mode changed"));
        }
        if self.checkpoint.identity.is_none() {
            let mut initial = self.clone();
            initial.checkpoint = journal.clone();
            initial.checkpoint_tick = tick;
            initial.save(file, journal)?;
            *self = initial;
        }
        Ok(())
    }

    pub(super) fn commit(
        &mut self,
        file: &JournalFile,
        prior: &Journal,
        next: &Journal,
        event: Event,
    ) -> io::Result<()> {
        if event.tick < self.latest() || self.checkpoint.identity.is_none() {
            return Err(io::Error::other("door event clock regression or missing checkpoint"));
        }
        if self.events.len() == LIMIT {
            let staged = Self {
                manifest: self.manifest,
                clock: self.clock.clone(),
                checkpoint_tick: self.latest(),
                checkpoint: prior.clone(),
                events: vec![event],
            };
            staged.save(file, next)?;
            *self = staged;
        } else {
            // The writer is exclusive. Roll back the staged suffix on failure.
            self.events.push(event);
            if let Err(error) = self.save(file, next) {
                self.events.pop();
                return Err(error);
            }
        }
        Ok(())
    }
}

impl DoorStore {
    /// Open an exclusive event file. The legacy snapshot and shared formats remain separate.
    pub fn open_events(path: PathBuf, manifest: [u8; 32], clock: &std::path::Path) -> io::Result<Self> {
        let clock = clock.canonicalize()?;
        let file = JournalFile::open(path)?;
        let (history, journal) = match file.read::<Record<History>>()? {
            Some(record) => {
                let h = record.history;
                if h.clock != clock || h.manifest != manifest {
                    return Err(io::Error::other("door event manifest or clock mismatch"));
                }
                let journal = h.replay()?;
                if record.sha256 != h.digest(&journal)? {
                    return Err(io::Error::other("door event digest mismatch"));
                }
                (h, journal)
            }
            None => (
                History { manifest, clock, checkpoint_tick: 0, checkpoint: Journal::default(), events: Vec::new() },
                Journal::default(),
            ),
        };
        let mut store = Self::with_journal(file, None, journal)?;
        store.events = Some(Box::new(history));
        Ok(store)
    }
}
