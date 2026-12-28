// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

//! One request per private same-user Unix connection. The owner tick decides the action.
use std::{
    fs::{self, File, OpenOptions},
    io::{self, ErrorKind},
    os::{
        fd::AsRawFd,
        unix::{
            ffi::OsStrExt,
            fs::{DirBuilderExt, FileTypeExt, MetadataExt, OpenOptionsExt},
            net::UnixListener as StdListener,
        },
    },
    path::{Path, PathBuf},
    sync::Arc,
    thread,
    time::Duration,
};

use crossbeam_channel::{Receiver, Sender, bounded};
use osage_world_module_api::{
    ActionReplySink, SessionKind, WorldAction, WorldActionReply,
    osage_proto::v0::{ActionRequest, ActionResult, ActionStatus, Role},
};
use prost::Message;
use sha2::{Digest, Sha256};
use tokio::{
    io::{AsyncReadExt, AsyncWriteExt},
    net::{UnixListener, UnixStream},
    sync::{OwnedSemaphorePermit, Semaphore, mpsc, oneshot},
    time::{Instant, timeout, timeout_at},
};

const CAPACITY: usize = 16;
const MAX_FRAME: usize = 64 * 1024;
const DEADLINE: Duration = Duration::from_secs(5);

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(super) struct Binding {
    pub manifest: [u8; 32],
    pub namespace: [u8; 16],
    pub entity: u64,
    pub epoch: u64,
}

#[derive(Clone, PartialEq, Message)]
struct Envelope {
    #[prost(bytes = "vec", tag = "1")]
    manifest: Vec<u8>,
    #[prost(bytes = "vec", tag = "2")]
    namespace: Vec<u8>,
    #[prost(uint64, tag = "3")]
    entity: u64,
    #[prost(uint64, tag = "4")]
    epoch: u64,
    #[prost(uint64, tag = "5")]
    session: u64,
    #[prost(uint32, tag = "6")]
    kind: u32,
    #[prost(int32, tag = "7")]
    role: i32,
    #[prost(string, tag = "8")]
    principal: String,
    #[prost(bool, tag = "9")]
    persistent_identity: bool,
    #[prost(message, optional, tag = "10")]
    request: Option<ActionRequest>,
}

fn invalid(what: &'static str) -> io::Error {
    io::Error::new(ErrorKind::InvalidData, what)
}

impl Envelope {
    fn encode_action(binding: Binding, action: &WorldAction) -> io::Result<Vec<u8>> {
        if action.principal.len() > MAX_FRAME || action.request.encoded_len() > MAX_FRAME {
            return Err(invalid("door relay request exceeds frame limit"));
        }
        let message = Self {
            manifest: binding.manifest.to_vec(),
            namespace: binding.namespace.to_vec(),
            entity: binding.entity,
            epoch: binding.epoch,
            session: action.session,
            kind: match action.kind {
                SessionKind::Human => 1,
                SessionKind::Agent => 2,
                SessionKind::Bridge => 3,
            },
            role: action.role as i32,
            principal: action.principal.clone(),
            persistent_identity: action.persistent_identity,
            request: Some(action.request.clone()),
        };
        if message.encoded_len() > MAX_FRAME {
            return Err(invalid("door relay request exceeds frame limit"));
        }
        Ok(message.encode_to_vec())
    }

    fn unpack(self) -> io::Result<(Binding, WorldAction)> {
        let binding = Binding {
            manifest: self.manifest.try_into().map_err(|_| invalid("invalid door relay manifest"))?,
            namespace: self.namespace.try_into().map_err(|_| invalid("invalid door relay namespace"))?,
            entity: self.entity,
            epoch: self.epoch,
        };
        let action = WorldAction {
            session: self.session,
            kind: match self.kind {
                1 => SessionKind::Human,
                2 => SessionKind::Agent,
                3 => SessionKind::Bridge,
                _ => return Err(invalid("invalid door relay session kind")),
            },
            role: Role::try_from(self.role).map_err(|_| invalid("invalid door relay role"))?,
            principal: self.principal,
            persistent_identity: self.persistent_identity,
            request: self.request.ok_or_else(|| invalid("missing door relay request"))?,
        };
        Ok((binding, action))
    }
}

pub(super) struct Incoming {
    pub binding: Binding,
    pub action: WorldAction,
    pub reply: Responder,
}

pub(super) struct Responder(oneshot::Sender<ActionResult>);

impl Responder {
    pub fn send(self, result: ActionResult) {
        let _ = self.0.send(result);
    }
}

struct Outbound {
    address: PathBuf,
    frame: Vec<u8>,
    session: u64,
    request_id: u64,
    deadline: Instant,
    permit: OwnedSemaphorePermit,
    reply: Option<ActionReplySink>,
}

type Completion = (WorldActionReply, OwnedSemaphorePermit);

#[derive(Clone)]
pub(super) struct Relay(Arc<RelayState>);

struct RelayState {
    directory: File,
    journal: PathBuf,
    outgoing: mpsc::Sender<Outbound>,
    capacity: Arc<Semaphore>,
    incoming: Receiver<Incoming>,
    completed: Receiver<Completion>,
    stop: Option<oneshot::Sender<()>>,
    worker: Option<thread::JoinHandle<()>>,
}

impl Drop for RelayState {
    fn drop(&mut self) {
        if let Some(stop) = self.stop.take() {
            let _ = stop.send(());
        }
        if let Some(worker) = self.worker.take() {
            let _ = worker.join();
        }
    }
}

fn private_directory(path: &Path, uid: u32) -> io::Result<File> {
    match fs::DirBuilder::new().mode(0o700).create(path) {
        Ok(()) => (),
        Err(e) if e.kind() == ErrorKind::AlreadyExists => (),
        Err(e) => return Err(e),
    }
    let directory = OpenOptions::new().read(true).custom_flags(libc::O_DIRECTORY | libc::O_NOFOLLOW).open(path)?;
    let metadata = directory.metadata()?;
    if metadata.uid() != uid || metadata.mode() & 0o7777 != 0o700 {
        return Err(io::Error::new(
            ErrorKind::PermissionDenied,
            "door relay directory must be owned by this user and mode 0700",
        ));
    }
    Ok(directory)
}

fn address(directory: &File, journal: &Path, region: &str) -> io::Result<PathBuf> {
    if region.is_empty() || region.len() > 64 {
        return Err(invalid("invalid door relay region name"));
    }
    let mut hash = Sha256::new();
    hash.update(journal.as_os_str().as_bytes());
    hash.update([0]);
    hash.update(region.as_bytes());
    // Both peers resolve this pathname relative to their own pinned directory
    // descriptor. Even a long absolute journal path fits in sockaddr_un.
    let digest: String = hash.finalize().iter().map(|byte| format!("{byte:02x}")).collect();
    Ok(PathBuf::from(format!("/proc/self/fd/{}/{digest}.sock", directory.as_raw_fd())))
}

struct Endpoint {
    path: PathBuf,
    _lock: crate::journal::JournalGuard,
}

impl Endpoint {
    fn bind(path: PathBuf) -> io::Result<(Self, StdListener)> {
        let lock = OpenOptions::new()
            .read(true)
            .write(true)
            .create(true)
            .truncate(false)
            .mode(0o600)
            .custom_flags(libc::O_NOFOLLOW)
            .open(path.with_extension("lock"))?;
        if !lock.metadata()?.is_file() {
            return Err(invalid("invalid door relay lock"));
        }
        let lock = crate::journal::JournalGuard::try_exclusive(lock).map_err(|(e, _)| io::Error::other(e))?;
        match fs::symlink_metadata(&path) {
            Ok(m) if m.file_type().is_socket() => fs::remove_file(&path)?,
            Ok(_) => return Err(invalid("door relay endpoint is not a Unix socket")),
            Err(e) if e.kind() == ErrorKind::NotFound => (),
            Err(e) => return Err(e),
        }
        let listener = StdListener::bind(&path)?;
        let endpoint = Self { path, _lock: lock };
        listener.set_nonblocking(true)?;
        Ok((endpoint, listener))
    }
}

impl Drop for Endpoint {
    fn drop(&mut self) {
        let _ = fs::remove_file(&self.path);
    }
}

impl Relay {
    pub fn bind(journal: &Path, region: &str) -> io::Result<Self> {
        // SAFETY: geteuid() has no arguments, pointers or side effects.
        let uid = unsafe { libc::geteuid() };
        let directory = private_directory(&PathBuf::from(format!("/tmp/osage-door-relay-{uid}")), uid)?;
        let name = journal.file_name().ok_or_else(|| invalid("missing door relay journal name"))?;
        let parent = journal.parent().filter(|dir| !dir.as_os_str().is_empty()).unwrap_or(Path::new("."));
        let journal = parent.canonicalize()?.join(name);
        let (endpoint, listener) = Endpoint::bind(address(&directory, &journal, region)?)?;
        let runtime = tokio::runtime::Builder::new_current_thread().enable_io().enable_time().build()?;
        let listener = {
            let _guard = runtime.enter();
            UnixListener::from_std(listener)?
        };
        let (outgoing, mut work) = mpsc::channel::<Outbound>(CAPACITY);
        let (deliver, incoming) = bounded(CAPACITY);
        let (answers, completed) = bounded(CAPACITY);
        let (stop_tx, mut stop) = oneshot::channel();
        let worker = thread::Builder::new().name("paris-door-relay".into()).spawn(move || {
            let _endpoint = endpoint;
            let slots = Arc::new(Semaphore::new(CAPACITY));
            runtime.block_on(async move {
                loop {
                    tokio::select! {
                        _ = &mut stop => break,
                        Some(item) = work.recv() => {
                            tokio::spawn(forward_one(item, uid, answers.clone()));
                        },
                        accepted = listener.accept() => match accepted {
                            Ok((stream, _)) => {
                                if let Ok(slot) = slots.clone().try_acquire_owned() {
                                    let deliver = deliver.clone();
                                    tokio::spawn(async move {
                                        let _slot = slot;
                                        let _ = timeout(DEADLINE, receive_one(stream, uid, deliver)).await;
                                    });
                                }
                            }
                            Err(_) => tokio::time::sleep(Duration::from_millis(10)).await,
                        }
                    }
                }
            });
        })?;
        Ok(Self(Arc::new(RelayState {
            directory,
            journal,
            outgoing,
            capacity: Arc::new(Semaphore::new(CAPACITY)),
            incoming,
            completed,
            stop: Some(stop_tx),
            worker: Some(worker),
        })))
    }

    pub fn forward(
        &self,
        owner: &str,
        binding: Binding,
        action: &WorldAction,
        reply: Option<ActionReplySink>,
    ) -> io::Result<()> {
        let permit = self.0.capacity.clone().try_acquire_owned().map_err(|_| io::Error::other("door relay is busy"))?;
        let item = Outbound {
            address: address(&self.0.directory, &self.0.journal, owner)?,
            frame: Envelope::encode_action(binding, action)?,
            session: action.session,
            request_id: action.request.request_id,
            deadline: Instant::now() + DEADLINE,
            permit,
            reply,
        };
        self.0.outgoing.try_send(item).map_err(|_| io::Error::other("door relay unavailable"))
    }

    pub fn incoming(&self) -> Option<Incoming> {
        self.0.incoming.try_iter().find(|message| !message.reply.0.is_closed())
    }

    pub fn completed(&self) -> Option<WorldActionReply> {
        self.0.completed.try_recv().ok().map(|(reply, _permit)| reply)
    }
}

fn same_user(stream: &UnixStream, uid: u32) -> io::Result<()> {
    if stream.peer_cred()?.uid() != uid {
        return Err(io::Error::new(ErrorKind::PermissionDenied, "door relay peer has another Unix identity"));
    }
    Ok(())
}

async fn read_frame(stream: &mut UnixStream) -> io::Result<Vec<u8>> {
    let len = stream.read_u32().await? as usize;
    if len == 0 || len > MAX_FRAME {
        return Err(invalid("invalid door relay frame length"));
    }
    let mut frame = vec![0; len];
    stream.read_exact(&mut frame).await?;
    Ok(frame)
}

async fn write_frame(stream: &mut UnixStream, bytes: &[u8]) -> io::Result<()> {
    stream.write_u32(bytes.len() as u32).await?;
    stream.write_all(bytes).await
}

async fn forward_one(item: Outbound, uid: u32, answers: Sender<Completion>) {
    let exchange = async {
        let mut stream = UnixStream::connect(&item.address).await?;
        same_user(&stream, uid)?;
        write_frame(&mut stream, &item.frame).await?;
        let result = ActionResult::decode(read_frame(&mut stream).await?.as_slice())?;
        if result.request_id != item.request_id {
            return Err(invalid("unexpected door relay response ID"));
        }
        Ok(result)
    };
    let result = match timeout_at(item.deadline, exchange).await {
        Ok(Ok(result)) => result,
        _ => ActionResult {
            request_id: item.request_id,
            status: ActionStatus::Unknown.into(),
            reason: "door owner unavailable or reply lost".into(),
            ..Default::default()
        },
    };
    let reply = WorldActionReply { session: item.session, result };
    if let Some(send) = item.reply {
        send(reply);
    } else {
        // The permit reserves a slot until the originating ECS tick drains it.
        let _ = answers.try_send((reply, item.permit));
    }
}

async fn receive_one(mut stream: UnixStream, uid: u32, deliver: Sender<Incoming>) -> io::Result<()> {
    same_user(&stream, uid)?;
    let (binding, action) = Envelope::decode(read_frame(&mut stream).await?.as_slice())?.unpack()?;
    let (send, reply) = oneshot::channel();
    deliver
        .try_send(Incoming { binding, action, reply: Responder(send) })
        .map_err(|_| io::Error::other("door owner queue full"))?;
    let result = reply.await.map_err(|_| io::Error::other("door owner stopped"))?;
    if result.encoded_len() > MAX_FRAME {
        return Err(invalid("door relay response exceeds frame limit"));
    }
    write_frame(&mut stream, &result.encode_to_vec()).await
}

#[cfg(test)]
mod tests;
