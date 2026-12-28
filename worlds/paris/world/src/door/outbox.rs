// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

//! Compacted outbox for logical DoorState replicas. Only the publisher
//! opens the private record. Each recipient retains one checked projection.
use super::{ID, JournalFile, Stored, authority, proto};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::{io, path::Path};

#[derive(Clone, Debug, Deserialize, Serialize, PartialEq, Eq)]
#[serde(deny_unknown_fields)]
pub struct Stream {
    pub namespace: [u8; 16],
    pub manifest: [u8; 32],
    pub entity: u64,
}

#[derive(Clone, Debug, Deserialize, Serialize, PartialEq, Eq)]
#[serde(deny_unknown_fields)]
pub struct Projection {
    stream: Stream,
    owner: String,
    epoch: u64,
    revision: u64,
    open: bool,
    checksum: [u8; 32],
}

fn invalid(message: &'static str) -> io::Error {
    io::Error::new(io::ErrorKind::InvalidData, message)
}

impl Projection {
    fn digest(&self) -> [u8; 32] {
        Sha256::new()
            .chain_update(b"osage/paris/grenelle-door/state/1")
            .chain_update(self.stream.namespace)
            .chain_update(self.stream.manifest)
            .chain_update(self.stream.entity.to_le_bytes())
            .chain_update(self.epoch.to_le_bytes())
            .chain_update(self.revision.to_le_bytes())
            .chain_update([u8::from(self.open)])
            .chain_update(self.owner.as_bytes())
            .finalize()
            .into()
    }

    fn validate(&self, expected: &Stream) -> io::Result<()> {
        authority::named(&self.owner)?;
        // The door starts closed and only a toggle changes its revision.
        if self.stream != *expected
            || self.stream.entity == 0
            || self.epoch == 0
            || self.open != (self.revision % 2 == 1)
            || self.checksum != self.digest()
        {
            return Err(invalid("invalid door projection or stream"));
        }
        Ok(())
    }

    /// Export the last committed state even after every region has exited.
    pub fn read(path: &Path, expected: &Stream) -> io::Result<Self> {
        let file = JournalFile::shared(path.to_owned())?;
        let _guard = file.routed_read_transaction()?;
        let record = match file.read()? {
            Some(Stored::Shared(state)) => state,
            Some(Stored::Replay(record)) => record.restore(None)?.0,
            _ => return Err(invalid("expected a shared door journal")),
        };
        let identity = record.door.identity.ok_or_else(|| invalid("missing shared door identity"))?;
        if identity.store != file.path() {
            return Err(invalid("door journal path mismatch"));
        }
        let mut value = Self {
            stream: Stream {
                namespace: identity.namespace,
                manifest: record.authority.manifest_sha256,
                entity: identity.entity.get(),
            },
            owner: record.authority.owner,
            epoch: record.authority.epoch.get(),
            revision: record.door.revision,
            open: record.door.open,
            checksum: [0; 32],
        };
        value.checksum = value.digest();
        value.validate(expected)?;
        // Complete the directory sync if the owner died after rename.
        file.sync_directory()?;
        Ok(value)
    }

    // Both images must already have been validated against the same stream.
    pub(super) fn advances(&self, old: &Self) -> io::Result<bool> {
        if (self.epoch == old.epoch && self.owner != old.owner)
            || (self.epoch.abs_diff(old.epoch) == 1 && self.owner == old.owner)
            || (self.epoch > old.epoch && self.revision < old.revision)
            || (self.epoch < old.epoch && self.revision > old.revision)
        {
            return Err(invalid("conflicting door projection"));
        }
        Ok(self.epoch > old.epoch || self.revision > old.revision)
    }

    /// Return true only if this delivery advanced the recipient's durable state.
    pub fn apply(&self, expected: &Stream, path: &Path) -> io::Result<bool> {
        self.validate(expected)?;
        let file = JournalFile::open(path.to_owned())?;
        if let Some(old) = file.read::<Self>()? {
            old.validate(expected)?;
            if !self.advances(&old)? {
                file.sync_directory()?;
                return Ok(false);
            }
        }
        file.save(self)?;
        Ok(true)
    }

    /// Validate the projection against a separately provisioned identity.
    /// This component describes a logical door, never a physical release.
    pub fn state(&self, expected: &Stream) -> io::Result<proto::DoorState> {
        self.validate(expected)?;
        Ok(proto::DoorState {
            id: ID.into(),
            open: self.open,
            revision: self.revision,
            owner_epoch: Some(self.epoch),
            owner_region: Some(self.owner.clone()),
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn door_outbox_refuses_incomparable_histories_with_valid_checksums() {
        let stream = Stream { namespace: [3; 16], manifest: [4; 32], entity: 5 };
        let projection = |owner: &str, epoch, revision| {
            let mut value = Projection {
                stream: stream.clone(),
                owner: owner.to_owned(),
                epoch,
                revision,
                open: revision % 2 == 1,
                checksum: [0; 32],
            };
            value.checksum = value.digest();
            value
        };
        let previous = projection("A", 2, 4);
        let root = std::env::temp_dir().join(format!("osage-door-projection-{}", std::process::id()));
        std::fs::create_dir(&root).unwrap();
        let path = root.join("projection");
        assert!(previous.apply(&stream, &path).unwrap());
        for conflicting in [projection("B", 2, 4), projection("A", 3, 4), projection("B", 3, 3), projection("B", 1, 5)]
        {
            assert!(conflicting.apply(&stream, &path).is_err());
        }
        assert_eq!(std::fs::read(&path).unwrap(), serde_json::to_vec(&previous).unwrap());
        assert!(projection("A", 4, 4).apply(&stream, &path).unwrap());
        std::fs::remove_dir_all(root).unwrap();
    }
}
