// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

//! Owner-side export and durable local projection of a single irreversible change.
use super::{ID, JournalFile, Record, proto};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::{fs::File, io, path::Path};

#[derive(Clone, Debug, Deserialize, Serialize, PartialEq, Eq)]
#[serde(deny_unknown_fields)]
pub struct Stream {
    pub namespace: [u8; 16],
    pub manifest: [u8; 32],
    pub entity: u64,
    pub model: [u8; 32],
}

impl Record {
    pub(super) fn stream(&self, model: [u8; 32]) -> Stream {
        Stream { namespace: self.namespace, manifest: self.manifest, entity: self.entity, model }
    }

    pub(super) fn valid(&self, path: &Path, model: [u8; 32]) -> bool {
        self.store == path
            && self.entity != 0
            && self.winner.as_ref().is_none_or(|w| {
                !w.principal.is_empty() && !w.incarnation.is_empty() && w.incarnation.len() <= 128 && w.request != 0
            })
            && match (self.version, &self.event) {
                (1, None) => true,
                (2, Some(event)) => self.winner.is_some() && event.valid(&self.stream(model)),
                _ => false,
            }
    }
}

#[derive(Clone, Debug, Deserialize, Serialize, PartialEq, Eq)]
#[serde(deny_unknown_fields)]
pub struct Detachment {
    pub stream: Stream,
    pub tick: u64,
    pub revision: u64,
    checksum: [u8; 32],
}

impl Detachment {
    pub(super) fn new(stream: Stream, tick: u64) -> Self {
        let mut event = Self { stream, tick, revision: 1, checksum: [0; 32] };
        event.checksum = event.digest();
        event
    }

    fn digest(&self) -> [u8; 32] {
        Sha256::new()
            .chain_update(b"osage/paris/grenelle-bollard/detached/1")
            .chain_update(self.stream.namespace)
            .chain_update(self.stream.manifest)
            .chain_update(self.stream.entity.to_le_bytes())
            .chain_update(self.stream.model)
            .chain_update(self.tick.to_le_bytes())
            .chain_update(self.revision.to_le_bytes())
            .finalize()
            .into()
    }

    pub(super) fn valid(&self, expected: &Stream) -> bool {
        self.revision == 1 && self.stream.entity != 0 && &self.stream == expected && self.checksum == self.digest()
    }

    /// Run on the owner. Only the returned event may leave the private journal.
    pub fn read(path: &Path, expected: &Stream) -> io::Result<Option<Self>> {
        let parent = path.parent().filter(|p| !p.as_os_str().is_empty()).unwrap_or(Path::new(".")).canonicalize()?;
        let path = parent.join(path.file_name().ok_or_else(|| io::Error::other("missing journal filename"))?);
        let file = match File::open(&path) {
            Ok(file) => file,
            Err(e) if e.kind() == io::ErrorKind::NotFound => return Ok(None),
            Err(e) => return Err(e),
        };
        let record: Record = serde_json::from_reader(io::BufReader::new(file))?;
        if !record.valid(&path, expected.model) || record.stream(expected.model) != *expected {
            return Err(io::Error::from(io::ErrorKind::InvalidData));
        }
        if record.winner.is_some() && record.event.is_none() {
            return Err(io::Error::new(io::ErrorKind::Unsupported, "legacy winner has no recorded tick"));
        }
        // The owner synced the file before rename. Complete any interrupted directory sync.
        if record.event.is_some() {
            File::open(parent)?.sync_all()?;
        }
        Ok(record.event)
    }

    /// The caller supplies the trusted stream independently of the delivered event.
    /// True means this call installed the projection. False acknowledges a retry.
    pub fn apply(&self, expected: &Stream, path: &Path) -> io::Result<bool> {
        if !self.valid(expected) {
            return Err(io::Error::from(io::ErrorKind::InvalidData));
        }
        self.install(&JournalFile::open(path.to_owned())?)
    }

    // Called after checking the event against the trusted stream.
    pub(super) fn install(&self, file: &JournalFile) -> io::Result<bool> {
        match file.read::<Self>()? {
            None => {
                file.save(self)?;
                Ok(true)
            }
            Some(previous) if previous == *self => {
                file.sync_directory()?;
                Ok(false)
            }
            Some(_) => Err(io::Error::other("conflicting bollard projection")),
        }
    }

    pub fn state(&self) -> proto::BollardState {
        proto::BollardState {
            id: ID.into(),
            detached: true,
            revision: self.revision,
            model_sha256: self.stream.model.to_vec(),
        }
    }
}
