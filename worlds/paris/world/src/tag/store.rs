// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

use std::{
    collections::{BTreeMap, VecDeque},
    fs::File,
    io::{self, BufReader, Read},
    path::{Path, PathBuf},
    time::{SystemTime, UNIX_EPOCH},
};

use bevy::prelude::Resource;
use prost::Message;
use serde::{Deserialize, Serialize};

use crate::{
    journal::{JournalFile, lock_file},
    proto::{TagPlayer, TagResult, tag_result::Decision},
};

const RETAINED: usize = 64;
// Cap the additional memory retained by a region between simulation ticks.
const MAX_REFRESH_BYTES: u64 = 1024 * 1024;

/// One journal belongs to one immutable sporting course and visit manifest.
#[derive(Resource)]
pub struct TagStore {
    file: JournalFile,
    data: Journal,
    regional: Option<Membership>,
    last_refresh: Option<Vec<u8>>,
}

#[derive(Clone, PartialEq, Eq, Serialize, Deserialize)]
struct Binding {
    path: PathBuf,
    course: String,
    regions: [String; 2],
    ledger: PathBuf,
    clock: PathBuf,
    history: PathBuf,
}

#[derive(PartialEq, Eq, Serialize, Deserialize)]
enum Format {
    #[serde(rename = "osage-paris-regional-score/1")]
    Regional,
}

// The envelope also prevents an old exclusive writer from interpreting a
// shared score as its single-process journal after all member leases close.
#[derive(Serialize, Deserialize)]
struct RegionalRecord {
    format: Format,
    binding: Binding,
    generations: BTreeMap<String, u64>,
    score: Journal,
}

struct Membership {
    binding: Binding,
    name: String,
    generation: u64,
    _lease: File,
}

fn invalid(message: &str) -> io::Error {
    io::Error::new(io::ErrorKind::InvalidData, message)
}
fn named(name: &str) -> bool {
    (1..=64).contains(&name.len()) && name.bytes().all(|b| b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_'))
}

#[derive(Clone, Serialize, Deserialize)]
struct Journal {
    course: String,
    epoch: u64,
    revision: u64,
    players: BTreeMap<String, Player>,
}

#[derive(Clone, Default, Serialize, Deserialize)]
struct Player {
    times_tagged: u64,
    last_tag: u64,
    last_action: u64,
    outcomes: VecDeque<Outcome>,
    // Regional actor IDs survive handoffs; keep the replay floor even after
    // the 64 answered operations retained for this principal have expired.
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    sequences: BTreeMap<u64, u64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    last_played_tick: Option<u64>,
}

#[derive(Clone, Serialize, Deserialize)]
struct Outcome {
    epoch: u64,
    actor: u64,
    sequence: u64,
    arguments: Vec<u8>,
    result: Vec<u8>,
    rejection: String,
}

pub(super) struct Operation<'a> {
    pub principal: &'a str,
    pub epoch: u64,
    pub actor: u64,
    pub sequence: u64,
    pub arguments: &'a [u8],
}

pub(super) type Answer = Result<Vec<u8>, String>;

impl TagStore {
    pub fn open(path: PathBuf, course: String) -> io::Result<Self> {
        let file = JournalFile::open(path)?;
        let mut data = file.read()?.unwrap_or_else(|| Journal {
            course: course.clone(),
            epoch: 0,
            revision: 0,
            players: BTreeMap::new(),
        });
        if data.course != course {
            return Err(io::Error::other("tag journal belongs to another visit or course"));
        }
        data.epoch = data.epoch.checked_add(1).ok_or_else(|| io::Error::other("tag epoch exhausted"))?;
        file.save(&data)?;
        Ok(Self { file, data, regional: None, last_refresh: None })
    }

    pub fn open_regional(
        path: PathBuf,
        course: String,
        region: String,
        peer: String,
        ledger: PathBuf,
        clock: PathBuf,
        history: PathBuf,
    ) -> io::Result<Self> {
        if region == peer || !named(&region) || !named(&peer) {
            return Err(invalid("invalid sporting region name"));
        }
        let mut regions = [region.clone(), peer];
        regions.sort();
        let file = JournalFile::shared(path)?;
        let binding = Binding {
            path: file.path().to_owned(),
            course: course.clone(),
            regions,
            ledger: ledger.canonicalize()?,
            clock: clock.canonicalize()?,
            history: history.canonicalize()?,
        };
        if binding.path == binding.history || binding.path == binding.ledger || binding.path == binding.clock {
            return Err(invalid("regional score needs its own journal"));
        }
        let _txn = file.transaction()?;
        let mut record = file.read::<RegionalRecord>()?.unwrap_or_else(|| RegionalRecord {
            format: Format::Regional,
            binding: binding.clone(),
            generations: BTreeMap::new(),
            score: Journal { course, epoch: 1, revision: 0, players: BTreeMap::new() },
        });
        if record.binding != binding || record.score.course != binding.course {
            return Err(invalid("regional score course, participants or storage binding mismatch"));
        }
        let lease = lock_file(&file.member_path(&region))?;
        lease.try_lock().map_err(|e| io::Error::other(format!("sporting region already registered: {e}")))?;
        let generation = record.generations.entry(region.clone()).or_default();
        *generation = generation.checked_add(1).ok_or_else(|| invalid("sporting region generation exhausted"))?;
        let generation = *generation;
        file.save(&record)?;
        Ok(Self {
            file,
            data: record.score,
            regional: Some(Membership { binding, name: region, generation, _lease: lease }),
            last_refresh: None,
        })
    }

    pub(super) fn path(&self) -> &Path {
        self.file.path()
    }

    pub(super) fn history_path(&self) -> Option<&Path> {
        self.regional.as_ref().map(|m| m.binding.history.as_path())
    }

    fn regional_record(&self, member: &Membership) -> io::Result<RegionalRecord> {
        let r = self.file.read::<RegionalRecord>()?.ok_or_else(|| invalid("missing regional scoreboard"))?;
        Self::validate_record(r, member)
    }

    fn validate_record(r: RegionalRecord, member: &Membership) -> io::Result<RegionalRecord> {
        if r.binding != member.binding
            || r.score.course != member.binding.course
            || r.generations.get(&member.name) != Some(&member.generation)
        {
            return Err(invalid("retired sporting region or mismatched scoreboard"));
        }
        Ok(r)
    }

    /// Called under the same transaction lock as a full read. Only identical, previously
    /// validated bytes can reuse the in-memory score, including its membership generation.
    fn refresh_score(&mut self) -> io::Result<()> {
        let member = self.regional.as_ref().expect("regional refresh");
        let mut file = match File::open(self.file.path()) {
            Err(err) if err.kind() == io::ErrorKind::NotFound => return Err(invalid("missing regional scoreboard")),
            result => result?,
        };
        let size = file.metadata()?.len();
        if size > MAX_REFRESH_BYTES {
            self.last_refresh = None;
            let record = serde_json::from_reader(BufReader::new(file))?;
            self.data = Self::validate_record(record, member)?.score;
        } else {
            let mut bytes = Vec::with_capacity(size as usize);
            file.read_to_end(&mut bytes)?;
            if self.last_refresh.as_ref() != Some(&bytes) {
                let record = serde_json::from_slice(&bytes)?;
                self.data = Self::validate_record(record, member)?.score;
                self.last_refresh = Some(bytes);
            }
        }
        Ok(())
    }

    /// Periodic replication may use the prior fully committed state while a
    /// peer holds the transaction. The action path always rechecks under lock.
    pub(super) fn refresh(&mut self, tick: u64) -> io::Result<()> {
        if self.regional.is_some() {
            let start = super::timing::start();
            let txn = self.file.try_read_transaction();
            if let (Some(before_us), Err(err)) = (start, &txn) {
                let after_us = super::timing::now();
                tracing::trace!(target:"osage_score_read", lock="shared", tick, before_us, after_us, outcome=?err.kind());
            }
            let txn = txn?;
            let begin = start.map(|_| super::timing::now());
            self.refresh_score()?;
            let end = begin.map(|_| super::timing::now());
            drop(txn);
            if let (Some(before_us), Some(read_us), Some(after_us)) = (start, begin, end) {
                tracing::trace!(target:"osage_score_read", lock="shared", tick, before_us, read_us, after_us,
                    epoch=self.data.epoch, revision=self.data.revision, outcome="ok");
            }
        }
        Ok(())
    }

    pub(super) fn epoch(&self) -> u64 {
        self.data.epoch
    }

    pub(crate) fn state(&self, principal: &str) -> TagPlayer {
        let p = self.data.players.get(principal);
        TagPlayer {
            epoch: self.epoch(),
            times_tagged: p.map_or(0, |p| p.times_tagged),
            last_tag_revision: p.map_or(0, |p| p.last_tag),
            last_action_revision: p.map_or(0, |p| p.last_action),
        }
    }

    pub(super) fn previous(&mut self, op: &Operation) -> io::Result<Option<Answer>> {
        if let Some(member) = &self.regional {
            self.last_refresh = None;
            // The read guard ends here. A miss is rechecked under the exclusive
            // commit guard after adjudication, even if a peer wins the race.
            let _txn = self.file.routed_read_transaction()?;
            self.data = self.regional_record(member)?.score;
        }
        Ok(self.data.previous(op))
    }

    /// The same atomic replacement records the answer, the sender revision and the recipient score.
    pub(super) fn commit(
        &mut self,
        op: &Operation,
        tick: u64,
        decision: Result<(Decision, u64, Option<&str>), &str>,
    ) -> io::Result<Answer> {
        if let Some(member) = &self.regional {
            self.last_refresh = None;
            let _txn = self.file.routed_transaction()?;
            let mut record = self.regional_record(member)?;
            let score = &mut record.score;
            if let Some(previous) = score.previous(op) {
                self.data = record.score;
                return Ok(previous);
            }
            if op.epoch != score.epoch {
                return Ok(Err("tag incarnation expired".into()));
            }
            let player = score.players.entry(op.principal.into()).or_default();
            if player.sequences.get(&op.actor).is_some_and(|last| op.sequence <= *last) {
                return Ok(Err("tag sequence expired".into()));
            }
            let decision = if player.last_played_tick.is_some_and(|last| tick.saturating_sub(last) < 3) {
                Err("tag cooldown")
            } else {
                decision
            };
            player.sequences.insert(op.actor, op.sequence);
            if decision.is_ok() {
                player.last_played_tick = Some(tick);
            }
            let answer = score.record(op, tick, decision)?;
            let started = (answer.is_ok() && tracing::enabled!(target: "osage_tag_commit", tracing::Level::TRACE))
                .then(SystemTime::now);
            self.file.save(&record)?;
            let committed = started.map(|_| SystemTime::now());
            drop(_txn);
            if let (Some(started), Some(committed)) = (started, committed)
                && let Ok(committed) = committed.duration_since(UNIX_EPOCH)
                && let Ok(started) = started.duration_since(UNIX_EPOCH)
            {
                // The durable timestamp was captured under the transaction, before releasing other readers.
                tracing::trace!(target: "osage_tag_commit", region = %member.name, epoch = op.epoch, actor = op.actor,
                    sequence = op.sequence, tick, revision = record.score.revision,
                    save_begin_us = %started.as_micros(), committed_us = %committed.as_micros());
            }
            self.data = record.score;
            return Ok(answer);
        }
        let mut data = self.data.clone();
        let answer = data.record(op, tick, decision)?;
        self.file.save(&data)?;
        self.data = data;
        Ok(answer)
    }
}

impl Journal {
    fn previous(&self, op: &Operation) -> Option<Answer> {
        let row = self
            .players
            .get(op.principal)?
            .outcomes
            .iter()
            .find(|row| (row.epoch, row.actor, row.sequence) == (op.epoch, op.actor, op.sequence))?;
        if row.arguments != op.arguments {
            Some(Err("tag sequence reused with different arguments".into()))
        } else if row.rejection.is_empty() {
            Some(Ok(row.result.clone()))
        } else {
            Some(Err(row.rejection.clone()))
        }
    }

    fn record(
        &mut self,
        op: &Operation,
        tick: u64,
        decision: Result<(Decision, u64, Option<&str>), &str>,
    ) -> io::Result<Answer> {
        let answer = match decision {
            Ok((decision, target, recipient)) => {
                self.revision =
                    self.revision.checked_add(1).ok_or_else(|| io::Error::other("tag revision exhausted"))?;
                if let Some(recipient) = recipient {
                    let player = self.players.entry(recipient.into()).or_default();
                    player.times_tagged =
                        player.times_tagged.checked_add(1).ok_or_else(|| io::Error::other("tag score exhausted"))?;
                    player.last_tag = self.revision;
                }
                self.players.entry(op.principal.into()).or_default().last_action = self.revision;
                Ok(TagResult { decision: decision.into(), target, revision: self.revision, commit_tick: tick }
                    .encode_to_vec())
            }
            Err(reason) => Err(reason.to_owned()),
        };
        let outcomes = &mut self.players.entry(op.principal.into()).or_default().outcomes;
        outcomes.push_back(Outcome {
            epoch: op.epoch,
            actor: op.actor,
            sequence: op.sequence,
            arguments: op.arguments.to_vec(),
            result: answer.as_ref().ok().cloned().unwrap_or_default(),
            rejection: answer.as_ref().err().cloned().unwrap_or_default(),
        });
        if outcomes.len() > RETAINED {
            outcomes.pop_front();
        }
        Ok(answer)
    }
}

#[cfg(test)]
mod tests;
