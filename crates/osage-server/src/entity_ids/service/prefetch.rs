// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

//! Single-slot lookahead for a durable reservation service.
use super::{Source, invalid};
use crossbeam_channel::{Receiver, Sender, bounded};
use osage_world_module_api::EntityIds;
use std::{io, ops::RangeInclusive, path::Path, thread};

type Block = RangeInclusive<u64>;

enum Command {
    Prepare,
    Take(Sender<io::Result<Block>>),
    Validate(u64, Sender<io::Result<()>>),
}

fn stopped<T>(_: T) -> io::Error {
    io::Error::other("entity ID reservation worker stopped")
}

fn request<T>(commands: &Sender<Command>, build: impl FnOnce(Sender<io::Result<T>>) -> Command) -> io::Result<T> {
    let (send, receive) = bounded(1);
    commands.send(build(send)).map_err(stopped)?;
    receive.recv().map_err(stopped)?
}

// The worker serializes validation with every reservation, including an in-flight
// prepare. EntityIds itself remembers all earlier grants once issued to its counter.
fn run(source: Source, commands: Receiver<Command>) {
    let mut current: Option<Block> = None;
    let mut ready: Option<Block> = None;
    while let Ok(command) = commands.recv() {
        match command {
            Command::Prepare => {
                if ready.is_none() {
                    match source.reserve() {
                        Ok(range) => ready = Some(range),
                        Err(error) => tracing::debug!(%error, "entity ID preparation failed, retry on demand"),
                    }
                }
            }
            Command::Take(reply) => {
                let next = ready.take().map_or_else(|| source.reserve(), Ok).and_then(|range| {
                    if current.as_ref().is_some_and(|last| range.start() <= last.end()) {
                        return Err(invalid("overlapping entity ID grant"));
                    }
                    current = Some(range.clone());
                    Ok(range)
                });
                let _ = reply.send(next);
            }
            Command::Validate(entity, reply) => {
                let result = if current.iter().chain(&ready).any(|range| range.contains(&entity)) {
                    Err(invalid("entity ID belongs to a local or prepared block"))
                } else {
                    let through = ready.as_ref().or(current.as_ref()).expect("initial grant before validation").end();
                    source.validate(entity, *through)
                };
                let _ = reply.send(result);
            }
        }
    }
}

/// Split the committed grant only in memory. Entering the tail is the signal
/// to start the next remote reservation, without a callback on each allocation.
fn split(range: Block) -> (Block, Option<Block>) {
    let (&first, &last) = (range.start(), range.end());
    if first == last || last == u64::MAX {
        return (range, None);
    }
    let cut = last - (last - first + 1).div_ceil(4);
    (first..=cut, Some(cut + 1..=last))
}

/// Open a remote allocator that may spend one additional block on a crash.
/// A failed speculative request never invalidates the current reservation.
pub fn prefetching_allocator(path: &Path, world: &str) -> io::Result<EntityIds> {
    let source = Source::open(path, world)?;
    let namespace = source.namespace;
    let (commands, receive) = bounded(2);
    thread::Builder::new().name("entity-id-reserve".into()).spawn(move || run(source, receive))?;
    let validation = commands.clone();
    let mut tail = None;
    EntityIds::with_shared_reservations(
        namespace,
        move || {
            if let Some(range) = tail.take() {
                // Even if preparation fails these IDs are already durable.
                let _ = commands.try_send(Command::Prepare);
                return Ok(range);
            }
            let (prefix, rest) = split(request(&commands, Command::Take)?);
            tail = rest;
            Ok(prefix)
        },
        move |entity, _| request(&validation, |reply| Command::Validate(entity, reply)),
    )
}
