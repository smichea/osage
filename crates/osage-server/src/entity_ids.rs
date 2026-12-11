// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

//! Durable, append-only entity ID reservations on one shared, lockable file.
//! The header fixes the world, historical ceiling and normal block size.
//! A complete subsequent line records the inclusive upper bound of one lease.

use std::{
    fs::{File, OpenOptions},
    io::{self, BufRead, BufReader, Write},
    num::NonZeroU64,
    ops::RangeInclusive,
    path::{Path, PathBuf},
};

use osage_world_module_api::EntityIds;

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
    // Make the ledger name durable even if a region races initial creation.
    let path = path.canonicalize()?;
    sync_parent(&path)?;
    EntityIds::with_reservations(move || reserve(&path, &world))
}

fn reserve(path: &Path, world: &str) -> io::Result<RangeInclusive<u64>> {
    let mut file = OpenOptions::new().read(true).append(true).open(path)?;
    file.lock()?;
    let mut reader = BufReader::new(&file);
    let mut line = String::new();
    reader.read_line(&mut line)?;
    let header = line.strip_suffix('\n').ok_or_else(|| invalid("incomplete entity ID ledger header"))?;
    let (version, ledger_world, mut through, span): (String, String, u64, NonZeroU64) = serde_json::from_str(header)?;
    if version != FORMAT || ledger_world != world {
        return Err(invalid("entity ID ledger format or world mismatch"));
    }
    loop {
        line.clear();
        if reader.read_line(&mut line)? == 0 {
            break;
        }
        let end = line.strip_suffix('\n').and_then(|s| s.parse::<u64>().ok());
        let expected = through.saturating_add(span.get());
        if through == u64::MAX || end != Some(expected) {
            return Err(invalid("invalid or incomplete entity ID reservation in ledger"));
        }
        through = expected;
    }
    let first = through.checked_add(1).ok_or_else(|| io::Error::other("world entity ID space exhausted"))?;
    let end = through.saturating_add(span.get());
    writeln!(file, "{end}")?;
    file.sync_all()?;
    Ok(first..=end)
}
