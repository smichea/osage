// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

//! Independent world actions use the authenticated region link. The tick
//! still receives all simulation messages in their original FIFO order.

use std::{
    collections::{HashMap, VecDeque},
    sync::Arc,
    thread,
    time::{Duration, Instant},
};

use bevy::prelude::World;
use crossbeam_channel::{Receiver, Sender, bounded, select_biased, unbounded};
use osage_proto::v0::{ActionRequest, ActionResult, ActionStatus, ServerMessage, client_message, server_message};
use osage_region_link::{Member, ToGateway, ToRegion};
use osage_world_module_api::{ActionReplySink, IndependentAction, WorldActionReply};
use prost::Message;

use super::{Inbox, Sessions, world_action};

const MAX_WAITING: usize = 16;
const MAX_REQUEST_BYTES: usize = 64 * 1024;
const MAX_WAIT: Duration = Duration::from_secs(5);

enum Notice {
    Joined(u64),
    Completed(WorldActionReply),
}

pub(super) struct Ingress {
    notices: Sender<Notice>,
    stop: Sender<()>,
    thread: Option<thread::JoinHandle<()>>,
}

impl Ingress {
    pub(super) fn joined(&self, session: u64) {
        let _ = self.notices.send(Notice::Joined(session));
    }
}

impl Drop for Ingress {
    fn drop(&mut self) {
        let _ = self.stop.try_send(());
        if let Some(thread) = self.thread.take() {
            let _ = thread.join();
        }
    }
}

pub(super) fn install(world: &mut World) {
    let Some(service) = world.remove_resource::<IndependentAction>() else { return };
    assert!(world.resource::<super::WorldActions>().0.contains(&service.name), "unregistered independent action");
    let gateway = world.resource::<Sessions>().gateway.clone();
    let reply: ActionReplySink = Arc::new(move |reply| {
        let message = ServerMessage { message: Some(server_message::Message::ActionResult(reply.result)) };
        let _ = gateway.send(ToGateway::Send { session: reply.session, message });
    });
    let mut inbox = world.resource_mut::<Inbox>();
    let (tick_tx, tick_rx) = unbounded();
    let incoming = std::mem::replace(&mut inbox.incoming, tick_rx);
    let (stop_tx, stop) = bounded(1);
    let (notices, events) = unbounded();
    let finished = notices.clone();
    let completed: ActionReplySink = Arc::new(move |reply| {
        let _ = finished.send(Notice::Completed(reply));
    });
    let mut dispatcher = Dispatcher { service, reply, completed, sessions: HashMap::new(), waiting: VecDeque::new() };
    let thread = thread::Builder::new()
        .name("osage-region-actions".into())
        .spawn(move || dispatcher.run(incoming, tick_tx, events, stop))
        .expect("start independent region actions");
    inbox.independent = Some(Ingress { notices, stop: stop_tx, thread: Some(thread) });
}

struct Session {
    member: Member,
    admitted: bool,
    busy: bool,
}

struct Waiting {
    session: u64,
    request: ActionRequest,
    expires: Instant,
}

struct Dispatcher {
    service: IndependentAction,
    reply: ActionReplySink,
    completed: ActionReplySink,
    sessions: HashMap<u64, Session>,
    // FIFO across requests, retained only before Join or behind this session's in-flight action.
    waiting: VecDeque<Waiting>,
}

impl Dispatcher {
    fn run(
        &mut self,
        incoming: Receiver<ToRegion>,
        tick: Sender<ToRegion>,
        events: Receiver<Notice>,
        stop: Receiver<()>,
    ) {
        loop {
            self.expire(Instant::now());
            let timeout =
                self.waiting.front().map_or_else(crossbeam_channel::never, |w| crossbeam_channel::at(w.expires));
            select_biased! {
                recv(stop) -> _ => break,
                recv(events) -> notice => match notice {
                    Ok(notice) => self.notice(notice, Instant::now()),
                    Err(_) => break,
                },
                recv(timeout) -> _ => (),
                recv(incoming) -> input => match input {
                    Ok(input) => {
                        if let Some(input) = self.input(input, Instant::now()) && tick.send(input).is_err() { break; }
                    }
                    Err(_) => break,
                },
            }
        }
    }

    fn input(&mut self, input: ToRegion, now: Instant) -> Option<ToRegion> {
        match input {
            ToRegion::Join { session, ref member } => {
                self.sessions.insert(session, Session { member: member.clone(), admitted: false, busy: false });
            }
            ToRegion::Leave { session } => {
                self.sessions.remove(&session);
                self.waiting.retain(|w| w.session != session);
            }
            ToRegion::Client { session, message: client_message::Message::ActionRequest(request) }
                if request.action == self.service.name =>
            {
                let Some(entry) = self.sessions.get_mut(&session) else {
                    self.error(session, request.request_id, ActionStatus::Rejected, "session has left the region");
                    return None;
                };
                if request.encoded_len() > MAX_REQUEST_BYTES {
                    self.error(session, request.request_id, ActionStatus::Rejected, "independent action too large");
                } else if entry.admitted && !entry.busy {
                    entry.busy = true;
                    (self.service.submit)(world_action(session, &entry.member, request), &self.completed);
                } else if self.waiting.len() < MAX_WAITING {
                    self.waiting.push_back(Waiting { session, request, expires: now + MAX_WAIT });
                } else {
                    self.error(session, request.request_id, ActionStatus::Unknown, "independent action queue is full");
                }
                return None;
            }
            _ => (),
        }
        Some(input)
    }

    fn notice(&mut self, notice: Notice, now: Instant) {
        self.expire(now);
        let session = match notice {
            Notice::Joined(session) => {
                // A departure can arrive before the tick consumes its earlier Join.
                let Some(entry) = self.sessions.get_mut(&session) else { return };
                entry.admitted = true;
                session
            }
            Notice::Completed(reply) => {
                let session = reply.session;
                let Some(entry) = self.sessions.get_mut(&session) else { return };
                entry.busy = false;
                (self.reply)(reply);
                session
            }
        };
        let entry = self.sessions.get_mut(&session).expect("live admission");
        if entry.admitted
            && !entry.busy
            && let Some(index) = self.waiting.iter().position(|w| w.session == session)
        {
            let queued = self.waiting.remove(index).expect("queued action");
            entry.busy = true;
            (self.service.submit)(world_action(session, &entry.member, queued.request), &self.completed);
        }
    }

    fn error(&self, session: u64, request_id: u64, status: ActionStatus, reason: &str) {
        (self.reply)(WorldActionReply {
            session,
            result: ActionResult { request_id, status: status.into(), reason: reason.into(), ..Default::default() },
        });
    }

    fn expire(&mut self, now: Instant) {
        while self.waiting.front().is_some_and(|w| w.expires <= now) {
            let w = self.waiting.pop_front().expect("expired action");
            self.error(
                w.session,
                w.request.request_id,
                ActionStatus::Unknown,
                "independent action admission timed out",
            );
        }
    }
}

#[cfg(test)]
mod tests;
