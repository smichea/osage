// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

//! Durable, append-only entity ID reservations on one shared, lockable file.
//! The header fixes the world, historical ceiling and normal block size.
//! Complete subsequent lines record the ledger identity and inclusive lease bounds.

use std::{
    fs::{File, OpenOptions},
    io::{self, BufRead, BufReader, Write},
    num::NonZeroU64,
    ops::RangeInclusive,
    path::{Path, PathBuf},
    sync::Arc,
};

use osage_world_module_api::EntityIds;
use same_file::Handle;

pub mod service;

const FORMAT: &str = "osage-entity-ids/1";

fn invalid(detail: &str) -> io::Error {
    io::Error::new(io::ErrorKind::InvalidData, detail)
}

/// Bootstrap a new ledger. The caller supplies the maximum ID ever assigned
/// in the old world, including deleted entities and IDs allocated by plugins.
pub fn initialize(path: &Path, world: &str, legacy_through: u64, block_size: NonZeroU64) -> io::Result<()> {
    if world.is_empty() || legacy_through == u64::MAX {
        return Err(io::Error::new(io::ErrorKind::InvalidInput, "expected a world name and unused ID space"));
    }
    let mut file = OpenOptions::new().create_new(true).write(true).open(path)?;
    file.lock()?;
    serde_json::to_writer(&file, &(FORMAT, world, legacy_through, block_size))?;
    file.write_all(b"\n")?;
    file.sync_all()?;
    sync_parent(path)
}

fn sync_parent(path: &Path) -> io::Result<()> {
    let parent = path.parent().filter(|p| !p.as_os_str().is_empty()).unwrap_or(Path::new("."));
    File::open(parent)?.sync_all()
}

/// Opens an existing ledger for this world. Opening burns a fresh block,
/// including when a previous process stopped with unused IDs in its last block.
pub fn allocator(path: PathBuf, world: String) -> io::Result<EntityIds> {
    let ledger = Arc::new(Ledger::open(path, world)?);
    let (namespace, first) = ledger.reserve(None)?;
    let mut first = Some(first);
    let shared = Arc::clone(&ledger);
    EntityIds::with_shared_reservations(
        namespace,
        move || match first.take() {
            Some(block) => Ok(block),
            None => ledger.reserve(Some(namespace)).map(|(_, block)| block),
        },
        move |entity, local_through| shared.validate(namespace, entity, local_through),
    )
}

struct Ledger {
    path: PathBuf,
    world: String,
    anchor: Handle,
}

impl Ledger {
    fn open(path: PathBuf, world: String) -> io::Result<Self> {
        // Make the ledger name durable even if a region races initial creation.
        let path = path.canonicalize()?;
        sync_parent(&path)?;
        Ok(Self { anchor: Handle::from_path(&path)?, path, world })
    }

    fn ensure_namespace(file: &mut File, existing: Option<[u8; 16]>) -> io::Result<[u8; 16]> {
        if let Some(id) = existing {
            return Ok(id);
        }
        let mut id = [0; 16];
        getrandom::fill(&mut id).map_err(io::Error::other)?;
        writeln!(file, "namespace {}", serde_json::to_string(&id)?)?;
        Ok(id)
    }

    fn open_locked(&self, append: bool) -> io::Result<Handle> {
        let file = OpenOptions::new().read(true).append(append).open(&self.path)?;
        if append {
            file.lock()?;
        } else {
            file.lock_shared()?;
        }
        let handle = Handle::from_file(file)?;
        if handle != self.anchor {
            return Err(invalid("authoritative entity ID ledger was replaced"));
        }
        Ok(handle)
    }

    fn validate(&self, namespace: [u8; 16], entity: u64, local_through: u64) -> io::Result<()> {
        let handle = self.open_locked(false)?;
        let state = read_ledger(handle.as_file(), &self.world)?;
        if state.namespace != Some(namespace)
            || state.through < local_through
            || entity <= state.legacy_through
            || entity > state.through
        {
            return Err(invalid("shared entity ID has no reservation in this ledger"));
        }
        Ok(())
    }

    fn reserve(&self, expected_namespace: Option<[u8; 16]>) -> io::Result<([u8; 16], RangeInclusive<u64>)> {
        let mut handle = self.open_locked(true)?;
        let file = handle.as_file_mut();
        let state = read_ledger(file, &self.world)?;
        let first = state.through.checked_add(1).ok_or_else(|| io::Error::other("world entity ID space exhausted"))?;
        let end = state.through.saturating_add(state.span.get());
        if expected_namespace.is_some() && state.namespace != expected_namespace {
            return Err(invalid("entity ID ledger namespace changed"));
        }
        // Upgrade numeric-only ledgers while holding the same exclusive reservation lock.
        let namespace = Self::ensure_namespace(file, state.namespace)?;
        writeln!(file, "{end}")?;
        file.sync_all()?;
        Ok((namespace, first..=end))
    }
}

struct LedgerState {
    namespace: Option<[u8; 16]>,
    legacy_through: u64,
    through: u64,
    span: NonZeroU64,
}

fn read_ledger(file: &File, world: &str) -> io::Result<LedgerState> {
    let mut reader = BufReader::new(file);
    let mut line = String::new();
    reader.read_line(&mut line)?;
    let header = line.strip_suffix('\n').ok_or_else(|| invalid("incomplete entity ID ledger header"))?;
    let (version, ledger_world, legacy_through, span): (String, String, u64, NonZeroU64) =
        serde_json::from_str(header)?;
    if version != FORMAT || ledger_world != world {
        return Err(invalid("entity ID ledger format or world mismatch"));
    }
    let mut through = legacy_through;
    let mut namespace = None;
    loop {
        line.clear();
        if reader.read_line(&mut line)? == 0 {
            break;
        }
        if let Some(record) = line.strip_suffix('\n').and_then(|entry| entry.strip_prefix("namespace ")) {
            if namespace.replace(serde_json::from_str::<[u8; 16]>(record)?).is_some() {
                return Err(invalid("duplicate entity ID ledger namespace"));
            }
            continue;
        }
        let end = line.strip_suffix('\n').and_then(|s| s.parse::<u64>().ok());
        let expected = through.saturating_add(span.get());
        if through == u64::MAX || end != Some(expected) {
            return Err(invalid("invalid or incomplete entity ID reservation in ledger"));
        }
        through = expected;
    }
    Ok(LedgerState { namespace, legacy_through, through, span })
}
