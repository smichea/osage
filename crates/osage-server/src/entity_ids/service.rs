// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

//! One durable ledger authority for workers without access to the ledger file.
//! Commands are single-use. A disconnected client must abandon an uncertain grant.
use super::{Ledger, invalid, read_ledger};
use osage_world_module_api::EntityIds;
use serde::{Deserialize, Serialize};
use std::{
    fs::File,
    io::{self, Read, Write},
    net::{SocketAddr, TcpStream},
    path::{Path, PathBuf},
    sync::Arc,
    time::{Duration, Instant},
};
use tokio::{
    io::{AsyncReadExt, AsyncWriteExt},
    net::TcpListener,
    sync::Semaphore,
    time::timeout,
};

mod prefetch;
pub use prefetch::prefetching_allocator;

const VERSION: u32 = 1;
const LIMIT: usize = 4096;
const WAIT: Duration = Duration::from_secs(2);

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(deny_unknown_fields)]
struct Source {
    version: u32,
    world: String,
    namespace: [u8; 16],
    address: SocketAddr,
}

#[derive(Clone, Copy, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(deny_unknown_fields)]
enum Operation {
    Reserve,
    Validate { entity: u64, local_through: u64 },
}

#[derive(Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(deny_unknown_fields)]
struct Request {
    source: Source,
    operation: Operation,
    nonce: [u8; 16],
}

#[derive(Debug, Serialize, Deserialize)]
enum Outcome {
    Reserved { first: u64, through: u64 },
    Valid,
    Refused,
}

fn local(address: SocketAddr) -> io::Result<()> {
    if !address.ip().is_loopback() {
        return Err(invalid("entity ID service requires a trusted loopback address"));
    }
    Ok(())
}

fn frame(value: &impl Serialize) -> io::Result<Vec<u8>> {
    let mut bytes = vec![0; 4];
    serde_json::to_writer(&mut bytes, value)?;
    let len = bytes.len() - 4;
    if len > LIMIT {
        return Err(invalid("entity ID frame too large"));
    }
    bytes[..4].copy_from_slice(&(len as u32).to_be_bytes());
    Ok(bytes)
}

impl Source {
    fn call(&self, operation: Operation) -> io::Result<Outcome> {
        let mut nonce = [0; 16];
        getrandom::fill(&mut nonce).map_err(io::Error::other)?;
        let request = Request { source: self.clone(), operation, nonce };
        let mut socket = TcpStream::connect_timeout(&self.address, WAIT)?;
        socket.set_write_timeout(Some(WAIT))?;
        socket.write_all(&frame(&request)?)?;
        let deadline = Instant::now() + WAIT;
        let mut read = |mut bytes: &mut [u8]| -> io::Result<()> {
            while !bytes.is_empty() {
                let left = deadline.checked_duration_since(Instant::now()).ok_or(io::ErrorKind::TimedOut)?;
                socket.set_read_timeout(Some(left))?;
                let count = socket.read(bytes)?;
                if count == 0 {
                    return Err(io::ErrorKind::UnexpectedEof.into());
                }
                bytes = &mut bytes[count..];
            }
            Ok(())
        };
        let mut header = [0; 4];
        read(&mut header)?;
        let mut body = [0; LIMIT];
        let body = body
            .get_mut(..u32::from_be_bytes(header) as usize)
            .ok_or_else(|| invalid("oversized entity ID response"))?;
        read(body)?;
        let (echo, outcome): (Request, Outcome) = serde_json::from_slice(body)?;
        if echo != request {
            return Err(invalid("entity ID response does not match request"));
        }
        Ok(outcome)
    }

    fn open(path: &Path, world: &str) -> io::Result<Self> {
        let mut bytes = Vec::new();
        File::open(path)?.take((LIMIT + 1) as u64).read_to_end(&mut bytes)?;
        if bytes.len() > LIMIT {
            return Err(invalid("oversized entity ID descriptor"));
        }
        let source: Source = serde_json::from_slice(&bytes)?;
        local(source.address)?;
        if source.version != VERSION || source.world != world || source.address.port() == 0 {
            return Err(invalid("entity ID service version, world or endpoint mismatch"));
        }
        Ok(source)
    }

    fn reserve(&self) -> io::Result<std::ops::RangeInclusive<u64>> {
        match self.call(Operation::Reserve)? {
            Outcome::Reserved { first, through } if first > 0 && first <= through => Ok(first..=through),
            _ => Err(invalid("entity ID reservation refused")),
        }
    }

    fn validate(&self, entity: u64, local_through: u64) -> io::Result<()> {
        match self.call(Operation::Validate { entity, local_through })? {
            Outcome::Valid => Ok(()),
            _ => Err(invalid("entity ID validation refused")),
        }
    }
}

/// A descriptor is a local copy of the authority's announcement, never a copy of the ledger.
pub fn allocator(path: &Path, world: &str) -> io::Result<EntityIds> {
    let source = Source::open(path, world)?;
    let reserve = source.clone();
    EntityIds::with_shared_reservations(
        source.namespace,
        move || reserve.reserve(),
        move |entity, local_through| source.validate(entity, local_through),
    )
}

struct Authority {
    ledger: Ledger,
    source: Source,
}

impl Authority {
    fn execute(&self, request: &Request) -> io::Result<Outcome> {
        if self.source != request.source {
            return Err(invalid("wrong entity ID authority"));
        }
        let namespace = self.source.namespace;
        match request.operation {
            Operation::Reserve => {
                let (_, range) = self.ledger.reserve(Some(namespace))?;
                Ok(Outcome::Reserved { first: *range.start(), through: *range.end() })
            }
            Operation::Validate { entity, local_through } => {
                self.ledger.validate(namespace, entity, local_through)?;
                Ok(Outcome::Valid)
            }
        }
    }

    async fn handle(self: Arc<Self>, mut socket: tokio::net::TcpStream) -> io::Result<()> {
        let request: Request = timeout(WAIT, async {
            let len = socket.read_u32().await? as usize;
            let mut body = [0; LIMIT];
            let bytes = body.get_mut(..len).ok_or_else(|| invalid("oversized entity ID request"))?;
            socket.read_exact(bytes).await?;
            Ok::<_, io::Error>(serde_json::from_slice(bytes)?)
        })
        .await??;
        let response = tokio::task::spawn_blocking(move || {
            let outcome = self.execute(&request).unwrap_or_else(|e| {
                tracing::warn!(%e, "entity ID operation refused");
                Outcome::Refused
            });
            frame(&(request, outcome))
        })
        .await??;
        timeout(WAIT, socket.write_all(&response)).await??;
        Ok(())
    }
}

/// Run the ledger authority on a trusted host. Announce the descriptor only after
/// synchronizing the permanent namespace. Service startup never reserves a block.
pub fn serve(path: PathBuf, world: String, address: SocketAddr) -> io::Result<()> {
    local(address)?;
    let ledger = Ledger::open(path, world.clone())?;
    let namespace = {
        let mut handle = ledger.open_locked(true)?;
        let file = handle.as_file_mut();
        let state = read_ledger(file, &world)?;
        let namespace = Ledger::ensure_namespace(file, state.namespace)?;
        file.sync_all()?;
        namespace
    };
    tokio::runtime::Builder::new_current_thread().enable_all().build()?.block_on(async move {
        let listener = TcpListener::bind(address).await?;
        let source = Source { version: VERSION, world, namespace, address: listener.local_addr()? };
        let authority = Arc::new(Authority { ledger, source });
        println!("entity ID source {}", serde_json::to_string(&authority.source)?);
        let capacity = Arc::new(Semaphore::new(32));
        loop {
            let permit = capacity.clone().acquire_owned().await.map_err(io::Error::other)?;
            let (socket, _) = listener.accept().await?;
            let authority = authority.clone();
            tokio::spawn(async move {
                let _permit = permit;
                if let Err(e) = authority.handle(socket).await {
                    tracing::debug!(%e, "entity ID connection ended");
                }
            });
        }
    })
}
