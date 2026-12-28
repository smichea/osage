// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

//! One public snapshot per owner. The neighbouring region never opens the private journal.
use super::{
    outbox::{Detachment, Stream},
    *,
};
use std::{
    fs,
    sync::{Arc, OnceLock, mpsc},
    thread,
    time::Duration,
};

const PERIOD: Duration = Duration::from_millis(100);

#[derive(Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Snapshot {
    stream: Stream,
    event: Option<Detachment>,
}

impl Snapshot {
    pub(super) fn committed(record: &Record, model: [u8; 32]) -> io::Result<Self> {
        if record.winner.is_some() && record.event.is_none() {
            return Err(io::Error::new(io::ErrorKind::Unsupported, "legacy bollard has no exportable tick"));
        }
        Ok(Self { stream: record.stream(model), event: record.event.clone() })
    }

    pub fn detached(&self) -> bool {
        self.event.is_some()
    }

    fn check(&self, expected: &Stream) -> io::Result<()> {
        if self.stream != *expected || self.event.as_ref().is_some_and(|e| !e.valid(expected)) {
            return Err(io::Error::other("invalid public bollard snapshot"));
        }
        Ok(())
    }
}

fn retry<T>(mut attempt: impl FnMut() -> io::Result<Option<T>>, alive: impl Fn() -> bool) -> Option<T> {
    let mut warned = false;
    while alive() {
        match attempt() {
            Ok(Some(value)) => return Some(value),
            Ok(None) => warned = false,
            Err(e) if !warned => {
                tracing::warn!(%e, "bollard relay unavailable, retrying");
                warned = true;
            }
            Err(_) => (),
        }
        thread::sleep(PERIOD);
    }
    None
}

#[derive(Clone)]
pub(super) struct Publisher {
    file: JournalFile,
    send: Option<mpsc::SyncSender<Detachment>>,
}

impl Publisher {
    pub(super) fn open(path: PathBuf) -> io::Result<Self> {
        Ok(Self { file: JournalFile::open(path)?, send: None })
    }

    pub(super) fn start(&mut self, current: Snapshot) -> io::Result<()> {
        let old = self.file.read::<Snapshot>()?;
        if let Some(previous) = &old {
            previous.check(&current.stream)?;
            if previous.event.is_some() && previous.event != current.event {
                return Err(io::Error::other("conflicting committed bollard snapshot"));
            }
        }
        if old.is_none_or(|s| s.event != current.event) {
            self.file.save(&current)?;
        } else {
            self.file.sync_directory()?;
        }
        if current.event.is_none() {
            let (send, receive) = mpsc::sync_channel(1);
            let file = self.file.clone();
            thread::Builder::new().name("bollard-publish".into()).spawn(move || {
                if let Ok(event) = receive.recv() {
                    let detached = Snapshot { event: Some(event), ..current };
                    retry(
                        || file.save(&detached).map(Some),
                        || !matches!(receive.try_recv(), Err(mpsc::TryRecvError::Disconnected)),
                    );
                }
            })?;
            self.send = Some(send);
        }
        Ok(())
    }

    pub(super) fn publish(&self, event: Detachment) {
        self.send.as_ref().expect("anchored publisher").try_send(event).expect("bollard publisher stopped");
    }
}

#[derive(Clone, Resource)]
pub struct Replica {
    source: Arc<dyn Fn() -> io::Result<Snapshot> + Send + Sync>,
    receipt: PathBuf,
    manifest: [u8; 32],
    model: [u8; 32],
    anchor: Vec3,
    collision: crate::walk::BollardCollision,
    applied: bool,
    ready: Arc<OnceLock<Detachment>>,
}

impl Replica {
    pub fn open(
        source: PathBuf,
        receipt: PathBuf,
        manifest: [u8; 32],
        model: [u8; 32],
        anchor: [f32; 3],
        collision: crate::walk::BollardCollision,
    ) -> io::Result<Self> {
        let source = source.canonicalize()?;
        Self::subscribe(
            move || Ok(serde_json::from_slice(&fs::read(&source)?)?),
            receipt,
            manifest,
            model,
            anchor,
            collision,
        )
    }

    /// The first call supplies the startup snapshot. Later calls run on the relay thread.
    pub fn subscribe(
        source: impl Fn() -> io::Result<Snapshot> + Send + Sync + 'static,
        receipt: PathBuf,
        manifest: [u8; 32],
        model: [u8; 32],
        anchor: [f32; 3],
        collision: crate::walk::BollardCollision,
    ) -> io::Result<Self> {
        let anchor = Vec3::from_array(anchor);
        if !anchor.is_finite() {
            return Err(io::Error::other("invalid replica anchor"));
        }
        Ok(Self {
            source: Arc::new(source),
            receipt,
            manifest,
            model,
            anchor,
            collision,
            applied: false,
            ready: Arc::default(),
        })
    }

    fn start(&self, ids: &EntityIds) -> io::Result<u64> {
        let image = (self.source)()?;
        let stream = Stream { manifest: self.manifest, model: self.model, ..image.stream.clone() };
        image.check(&stream)?;
        let entity = stream.entity;
        ids.validate_shared_id(stream.namespace, entity)?;
        let cache = JournalFile::open(self.receipt.clone())?;
        if let Some(event) = image.event {
            event.install(&cache)?;
            self.ready.set(event).unwrap();
        } else if cache.read::<Detachment>()?.is_some() {
            return Err(io::Error::other("bollard source regressed behind local receipt"));
        } else {
            let source = self.source.clone();
            let mut pending = None;
            let poll = move || -> io::Result<Option<Detachment>> {
                if pending.is_none() {
                    let image = source()?;
                    image.check(&stream)?;
                    pending = image.event;
                }
                // Retry a failed local save even if the publisher has gone away.
                if let Some(event) = &pending {
                    event.install(&cache)?;
                }
                Ok(pending.take())
            };
            let ready = Arc::downgrade(&self.ready);
            thread::Builder::new().name("bollard-follow".into()).spawn(move || {
                thread::sleep(PERIOD);
                if let Some(event) = retry(poll, || ready.strong_count() > 0)
                    && let Some(slot) = ready.upgrade()
                {
                    slot.set(event).unwrap();
                }
            })?;
        }
        Ok(entity)
    }
}

pub(super) fn spawn(mut cmd: Commands, replica: ResMut<Replica>, ids: Res<EntityIds>, schema: Res<Schema>) {
    let entity = replica.start(&ids).expect("cannot recover bollard replica");
    let replica = replica.into_inner();
    let event = replica.ready.get();
    replica.applied = event.is_some();
    replica.collision.set_detached(event.is_some());
    let state = event.map_or_else(
        || proto::BollardState { id: ID.into(), detached: false, revision: 0, model_sha256: replica.model.to_vec() },
        Detachment::state,
    );
    cmd.spawn((
        Bollard,
        Replicated(entity),
        Transform::from_translation(replica.anchor),
        Discrete::default().with(schema.id(TYPE).unwrap(), &state),
    ));
}

pub(super) fn refresh(
    mut replica: ResMut<Replica>,
    schema: Res<Schema>,
    mut entity: Single<&mut Discrete, With<Bollard>>,
) {
    if !replica.applied
        && let Some(event) = replica.ready.get()
    {
        replica.collision.set_detached(true);
        entity.set(schema.id(TYPE).unwrap(), &event.state());
        replica.applied = true;
    }
}
