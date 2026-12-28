// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

//! Private offline recovery. Never serialize this delta on the public outbox.
use super::{BollardStore, JournalFile, Record, Winner, outbox::Detachment};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::{fs, io, path::PathBuf};

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct PrivateChange {
    event: Detachment,
    winner: Winner,
}

fn digest(bytes: &[u8]) -> String {
    Sha256::digest(bytes).iter().map(|byte| format!("{byte:02x}")).collect()
}

fn invalid() -> io::Error {
    io::Error::new(io::ErrorKind::InvalidData, "invalid private bollard replay or state digest")
}

impl BollardStore {
    /// Extract only the committed change and the original retry key under the owner lock.
    /// Keep the returned bytes private. Pin the returned state digest separately.
    pub fn private_change(path: PathBuf) -> io::Result<(Vec<u8>, String)> {
        let file = JournalFile::open(path)?;
        let bytes = fs::read(file.path())?;
        let record: Record = serde_json::from_slice(&bytes)?;
        let model = record.event.as_ref().ok_or_else(invalid)?.stream.model;
        if !record.valid(file.path(), model) || serde_json::to_vec(&record)? != bytes {
            return Err(invalid());
        }
        let change =
            PrivateChange { event: record.event.ok_or_else(invalid)?, winner: record.winner.ok_or_else(invalid)? };
        file.sync_directory()?;
        Ok((serde_json::to_vec(&change)?, digest(&bytes)))
    }

    /// Validate private inputs now. Activation checks the allocator before installing the result.
    pub fn with_replay(mut self, snapshot: &[u8], change: &[u8], expected_sha256: &str) -> io::Result<Self> {
        let base: Record = serde_json::from_slice(snapshot)?;
        if base.version != 1
            || base.winner.is_some()
            || !base.valid(self.file.path(), self.model)
            || base.ledger != self.ledger
            || base.manifest != self.manifest
            || serde_json::to_vec(&base)? != snapshot
        {
            return Err(invalid());
        }
        let delta: PrivateChange = serde_json::from_slice(change)?;
        if serde_json::to_vec(&delta)? != change {
            return Err(invalid());
        }
        let restored = Record { version: 2, event: Some(delta.event), winner: Some(delta.winner), ..base };
        let bytes = serde_json::to_vec(&restored)?;
        if !restored.valid(self.file.path(), self.model) || digest(&bytes) != expected_sha256 {
            return Err(invalid());
        }
        match fs::symlink_metadata(self.file.path()) {
            Ok(meta) if meta.is_file() => {
                let current = fs::read(self.file.path())?;
                if current == bytes {
                    return Ok(self);
                }
                if current != snapshot {
                    return Err(invalid());
                }
            }
            Err(e) if e.kind() == io::ErrorKind::NotFound => {}
            Err(e) => return Err(e),
            _ => return Err(invalid()),
        }
        self.record = Some(restored);
        self.install_replay = true;
        Ok(self)
    }
}
