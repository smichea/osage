// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

//! Each member seals one complete tick in its own ring. Readers validate both
//! original ticks and memberships before using the two sets of shapes together.
use super::{Geometry, MAX_FRAMES, TagError};
use crate::journal::{JournalFile, existing_lock_file, lock_file};
use bevy::prelude::Resource;
use serde::{Deserialize, Serialize};
use std::{
    fs::{File, TryLockError},
    io,
    path::{Path, PathBuf},
    sync::Arc,
};

#[derive(Serialize, Deserialize, Clone, PartialEq, Eq)]
struct Binding {
    path: PathBuf,
    regions: [String; 2],
    course: [u8; 32],
    ledger: PathBuf,
    clock: PathBuf,
    score: PathBuf,
}

#[derive(Serialize, Deserialize)]
struct Membership {
    binding: Binding,
    namespace: Option<[u8; 16]>,
    generations: [u64; 2],
}

#[derive(Serialize, Deserialize)]
struct Snapshot {
    binding: Binding,
    writer: usize,
    generation: u64,
    tick: u64,
    namespace: [u8; 16],
    geometry: Option<Geometry>,
}

fn invalid(reason: &'static str) -> io::Error {
    io::Error::new(io::ErrorKind::InvalidData, reason)
}

/// Two named regional writers share an exact-tick geometry history on one host.
/// Keep the handle in the running region for its entire membership.
#[derive(Resource, Clone)]
pub struct RegionalTagHistory {
    file: JournalFile,
    binding: Binding,
    index: usize,
    generation: u64,
    _lease: Arc<File>,
}

impl RegionalTagHistory {
    pub fn open(
        path: PathBuf,
        region: String,
        peer: String,
        course_binding: [u8; 32],
        ledger: PathBuf,
        clock: PathBuf,
        score: PathBuf,
    ) -> io::Result<Self> {
        let valid_name = |s: &str| {
            (1..=64).contains(&s.len()) && s.bytes().all(|b| b.is_ascii_alphanumeric() || matches!(b, b'_' | b'-'))
        };
        if region == peer || !valid_name(&region) || !valid_name(&peer) {
            return Err(invalid("tag history needs two distinct named regions"));
        }
        let index = usize::from(region > peer);
        let mut regions = [region, peer];
        regions.sort();
        let file = JournalFile::shared(path)?;
        let binding = Binding {
            path: file.path().to_owned(),
            regions,
            course: course_binding,
            ledger: ledger.canonicalize()?,
            clock: clock.canonicalize()?,
            score: JournalFile::shared(score)?.path().to_owned(),
        };
        let paths = [&binding.path, &binding.score, &binding.ledger, &binding.clock];
        if paths.iter().enumerate().any(|(i, p)| paths[..i].contains(p)) {
            return Err(invalid("tag history, score, ledger and clock require distinct files"));
        }
        let admission = lock_file(&file.member_path("admission"))?;
        admission.lock()?;
        let mut m = file.read()?.unwrap_or_else(|| Membership {
            binding: binding.clone(),
            namespace: None,
            generations: [0; 2],
        });
        if m.binding != binding {
            return Err(invalid("regional tag geometry binding mismatch"));
        }
        let lease = lock_file(&file.member_path(&index.to_string()))?;
        lease.try_lock().map_err(io::Error::other)?;
        let generation =
            m.generations[index].checked_add(1).ok_or_else(|| invalid("tag region generation exhausted"))?;
        m.generations[index] = generation;
        file.save(&m)?;
        Ok(Self { file, binding, index, generation, _lease: Arc::new(lease) })
    }

    pub fn course_binding(&self) -> [u8; 32] {
        self.binding.course
    }
    pub fn score_path(&self) -> &Path {
        &self.binding.score
    }
    pub fn journal_path(&self) -> &Path {
        self.file.path()
    }

    fn membership(&self) -> io::Result<Membership> {
        let m: Membership = self.file.read()?.ok_or_else(|| invalid("tag history membership missing"))?;
        if m.binding != self.binding || m.generations[self.index] != self.generation {
            return Err(invalid("tag region membership or course changed"));
        }
        Ok(m)
    }

    fn slot(&self, index: usize, tick: u64) -> io::Result<JournalFile> {
        let slot = tick % (MAX_FRAMES as u64);
        JournalFile::shared(self.file.member_path(&format!("frames-{index}-{slot}")))
    }

    pub(super) fn record(&self, tick: u64, namespace: [u8; 16], geometry: &Geometry) -> io::Result<()> {
        let mut m = self.membership()?;
        if m.namespace.is_none() {
            let admission = lock_file(&self.file.member_path("admission"))?;
            admission.lock()?;
            m = self.membership()?;
            if m.namespace.is_none() {
                m.namespace = Some(namespace);
                self.file.save(&m)?;
            }
        }
        if m.namespace != Some(namespace) {
            return Err(invalid("tag geometry entity ledger namespace changed"));
        }
        let slot = self.slot(self.index, tick)?;
        if let Some(old) = slot.read::<Snapshot>()?
            && old.tick >= tick
        {
            return Err(invalid("tag geometry tick was sealed or is no longer retained"));
        }
        let valid =
            geometry.avatars.iter().all(|a| a.feet.iter().all(|v| v.is_finite()) && a.id != 0 && a.principal.is_some())
                && geometry.avatars.windows(2).all(|p| p[0].id < p[1].id);
        slot.save(&Snapshot {
            binding: self.binding.clone(),
            writer: self.index,
            tick,
            namespace,
            generation: self.generation,
            geometry: valid.then(|| geometry.clone()),
        })
    }

    fn live(&self, index: usize) -> Result<(), TagError> {
        let lease =
            existing_lock_file(&self.file.member_path(&index.to_string())).map_err(|_| TagError::UnknownTick)?;
        match lease.try_lock_shared() {
            Err(TryLockError::WouldBlock) => Ok(()),
            Ok(()) => Err(TagError::UnknownTick),
            Err(_) => Err(TagError::Geometry),
        }
    }

    pub(super) fn assemble(&self, tick: u64) -> Result<Geometry, TagError> {
        // The lifetime lease of a restarting peer becomes locked just before it
        // publishes its new generation. Never accept its predecessor during that interval.
        let admission = existing_lock_file(&self.file.member_path("admission")).map_err(|_| TagError::Geometry)?;
        admission.try_lock_shared().map_err(|e| match e {
            TryLockError::WouldBlock => TagError::UnknownTick,
            TryLockError::Error(_) => TagError::Geometry,
        })?;
        let m = self.membership().map_err(|_| TagError::Geometry)?;
        let mut avatars = Vec::new();
        let mut blockers = Vec::new();
        for (index, generation) in m.generations.into_iter().enumerate() {
            if generation == 0 {
                return Err(TagError::UnknownTick);
            }
            self.live(index)?;
            let snapshot: Snapshot = self
                .slot(index, tick)
                .and_then(|f| f.read())
                .map_err(|_| TagError::Geometry)?
                .ok_or(TagError::UnknownTick)?;
            if snapshot.tick != tick || snapshot.generation != generation {
                return Err(TagError::UnknownTick);
            }
            if Some(snapshot.namespace) != m.namespace || snapshot.binding != self.binding || snapshot.writer != index {
                return Err(TagError::Geometry);
            }
            let geometry = snapshot.geometry.ok_or(TagError::Geometry)?;
            avatars.extend(geometry.avatars);
            blockers.extend(geometry.blockers.ok_or(TagError::Geometry)?);
        }
        avatars.sort_unstable_by_key(|a| a.id);
        if avatars.windows(2).any(|p| p[0].id == p[1].id) {
            return Err(TagError::Geometry);
        }
        Ok(Geometry { avatars, blockers: Some(blockers) })
    }
}
