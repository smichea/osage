// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

//! The ECS tick enqueues operations and drains original-session replies. The
//! journal worker performs durable work and checks the route again at commit.
use super::{
    Door, DoorStore, SET, action_result, authorize, proto,
    relay::{Binding, Relay},
    types,
};
use bevy::prelude::*;
use crossbeam_channel::{Receiver, RecvTimeoutError, bounded};
use osage_world_module_api::{
    Discrete, Replicated, Schema, WorldAction, WorldActionReply, osage_proto::v0::ActionStatus,
};
use std::{
    io,
    sync::{
        Arc, RwLock,
        atomic::{AtomicBool, Ordering},
    },
    thread::{self, JoinHandle},
    time::Duration,
};

const DRAIN_LIMIT: usize = 32;
const REFRESH_INTERVAL: Duration = Duration::from_millis(16);

#[derive(Resource)]
pub(super) struct RoutedDoor {
    relay: Relay,
    binding: Binding,
    member: super::authority::Member,
    visible: proto::DoorState,
    published: Arc<RwLock<proto::DoorState>>,
    stop: Arc<AtomicBool>,
    worker: Option<JoinHandle<()>>,
    finished: Receiver<()>,
}

impl RoutedDoor {
    pub(super) fn start(mut store: DoorStore, entity: Replicated) -> io::Result<Self> {
        let relay = store.relay.take().expect("relay configured");
        let identity = store.journal.identity.as_ref().expect("activated shared door");
        let authority = store.authority.as_ref().expect("activated shared region");
        let binding = Binding {
            manifest: authority.manifest_sha256,
            namespace: identity.namespace,
            entity: entity.0,
            epoch: authority.epoch.get(),
        };
        let member = store.member.clone().expect("routed shared region");
        let visible = store.state();
        let published = Arc::new(RwLock::new(visible.clone()));
        let stop = Arc::new(AtomicBool::new(false));
        let (exit, finished) = bounded::<()>(0);
        let worker = {
            let stop = Arc::clone(&stop);
            let published = Arc::clone(&published);
            let endpoint = relay.clone();
            thread::Builder::new().name("paris-door-journal".into()).spawn(move || {
                let _finished = exit;
                let _active = ActiveMember(store.member.clone().expect("routed shared region"));
                run(&mut store, &endpoint, binding, &published, &stop);
            })?
        };
        Ok(Self { relay, binding, member, visible, published, stop, worker: Some(worker), finished })
    }

    // The opaque transport correlation belongs to the ingress session, even
    // when an authenticated writer uses the same operation sequence elsewhere.
    fn submit(&self, action: &WorldAction) -> Result<(), (ActionStatus, &'static str)> {
        authorize(action)?;
        if action.request.target != self.binding.entity {
            return Err((ActionStatus::Rejected, "unknown door"));
        }
        let owner = self.visible.owner_region.as_deref().expect("shared owner");
        self.relay
            .forward(owner, self.binding, action)
            .map_err(|_| (ActionStatus::Unknown, "door relay is unavailable or at capacity"))
    }
}

struct ActiveMember(super::authority::Member);

impl Drop for ActiveMember {
    fn drop(&mut self) {
        self.0.retire();
    }
}

impl Drop for RoutedDoor {
    fn drop(&mut self) {
        self.stop.store(true, Ordering::Release);
        self.member.try_retire();
        if let Some(worker) = self.worker.take() {
            worker.thread().unpark();
            // A filesystem call may be waiting in the OS. In that case the
            // worker retains the member lease until its in-flight commit ends.
            if self.finished.recv_timeout(Duration::from_millis(250)) != Err(RecvTimeoutError::Timeout) {
                let _ = worker.join();
            }
        }
    }
}

fn run(
    store: &mut DoorStore,
    relay: &Relay,
    registered: Binding,
    published: &RwLock<proto::DoorState>,
    stop: &AtomicBool,
) {
    while !stop.load(Ordering::Acquire) {
        for _ in 0..DRAIN_LIMIT {
            if stop.load(Ordering::Acquire) {
                return;
            }
            let Some(incoming) = relay.incoming() else { break };
            // epoch is checked inside the writer's transaction. The other
            // identities are immutable throughout this region incarnation.
            let delivery = incoming.binding;
            let outcome = if delivery.manifest == registered.manifest
                && delivery.namespace == registered.namespace
                && delivery.entity == registered.entity
            {
                store.apply_at(&incoming.action, registered.entity, Some(delivery.epoch))
            } else {
                Err((ActionStatus::Rejected, "relayed action belongs to a different door"))
            };
            incoming.reply.send(action_result(incoming.action.request.request_id, outcome));
        }
        // A stopped peer may hold the transaction lock. Continue servicing the
        // relay and leave the last advertised snapshot available to local players.
        match store.file.try_transaction() {
            Ok(_guard) => {
                if let Err(error) = store.refresh_locked().and_then(|()| store.acknowledge()) {
                    tracing::error!(%error, "could not refresh routed door");
                    return;
                }
                let state = store.state();
                let mut latest = published.write().expect("door state publication");
                if *latest != state {
                    *latest = state;
                }
            }
            Err(error) if error.kind() == io::ErrorKind::WouldBlock => (),
            Err(error) => {
                tracing::error!(%error, "could not access routed door journal");
                return;
            }
        }
        thread::park_timeout(REFRESH_INTERVAL);
    }
}

pub(super) fn handle(
    mut requests: MessageReader<WorldAction>,
    mut replies: MessageWriter<WorldActionReply>,
    mut routed: ResMut<RoutedDoor>,
    mut door: Single<&mut Discrete, With<Door>>,
    schema: Res<Schema>,
) {
    assert!(
        !routed.worker.as_ref().is_some_and(|worker| worker.is_finished()),
        "routed door journal worker stopped; its region membership has been withdrawn"
    );
    let snapshot =
        routed.published.try_read().ok().and_then(|latest| (*latest != routed.visible).then(|| latest.clone()));
    if let Some(state) = snapshot {
        routed.binding.epoch = state.owner_epoch.expect("shared epoch");
        door.set(schema.id(types::DOOR).expect("door registered"), &state);
        routed.visible = state;
    }
    for action in requests.read().filter(|action| action.request.action == SET) {
        if let Err(reason) = routed.submit(action) {
            replies.write(WorldActionReply {
                session: action.session,
                result: action_result(action.request.request_id, Err(reason)),
            });
        }
    }
    for _ in 0..DRAIN_LIMIT {
        let Some(reply) = routed.relay.completed() else { break };
        replies.write(reply);
    }
}
