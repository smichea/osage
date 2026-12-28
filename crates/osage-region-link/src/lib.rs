// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

//! The contract between the replication gateway and a region server (D-037):
//! everything they say to each other is one of the messages here, and
//! nothing else passes between them — no shared state, no handle on a
//! session. In one process the messages go through the channels of
//! [`in_process`]; across machines, the same messages go over a connection
//! ([`network`]), encoded by [`ToRegion::encode`] and [`ToGateway::encode`].
//!
//! The gateway owns sessions: it authenticates them, tells the region who
//! joined and left, and relays what they send. The region owns the world: it
//! answers with messages addressed to one session or to all its members, and
//! the gateway's [`Router`] carries them to the sessions' connections.
//!
//! Order is part of the contract. Each direction is one ordered stream. The
//! region announces a session with [`ToGateway::Joined`] before anything it
//! sends that session, and a [`ToGateway::Broadcast`] reaches exactly the
//! sessions the region had joined and not yet let go ([`ToGateway::Left`])
//! when it sent it: a session never gets a broadcast from before it joined.

pub mod network;

use std::collections::HashMap;

use anyhow::{Result, anyhow};
use osage_proto::{
    components::Controller,
    v0::{ClientMessage, Role, SchemaBundle, ServerMessage, StateDatagram, client_message, server_message},
};
use prost::Message as _;
use tokio::sync::mpsc::{UnboundedReceiver, UnboundedSender, unbounded_channel};

/// What kind of participant a session is, as the gateway authenticated it.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum SessionKind {
    Human,
    Agent,
    Bridge,
}

/// Who a session is, as far as the region needs to know.
#[derive(Clone, Debug, PartialEq)]
pub struct Member {
    pub kind: SessionKind,
    pub role: Role,
    /// The gateway verified an identity that persists across connections.
    pub persistent_identity: bool,
    /// The peer can reject datagrams covered by a reliable snapshot.
    pub snapshot_tick_floor: bool,
    /// This reader restores omitted identity fields in volatile transforms.
    pub state_identity_defaults: bool,
    /// Sole negotiated independent component which may receive a regional tick group.
    pub tick_group_component: Option<u32>,
    pub projected_transform_source: u32,
    pub controller: Controller,
    /// For a bridge: the per-world identifier of the devices' owner.
    pub owner: String,
}

/// What the gateway tells a region.
#[derive(Clone, Debug, PartialEq)]
pub enum ToRegion {
    /// A session was admitted and enters the region.
    Join { session: u64, member: Member },
    /// The session is gone, however it went.
    Leave { session: u64 },
    /// A message the session sent, for the region.
    Client { session: u64, message: client_message::Message },
}

/// What a region tells the gateway.
#[derive(Clone, Debug, PartialEq)]
pub enum ToGateway {
    /// The region is up: the schemas of its world and its tick rate, which
    /// the gateway gives every session in its `Welcome`. Sent once, first.
    Ready { schemas: SchemaBundle, tick_hz: u32 },
    /// A scoped region needs a gateway that can carry addressed reliable State.
    /// Older gateway decoders reject this handshake before admitting sessions.
    ReadySpatial { schemas: SchemaBundle, tick_hz: u32 },
    /// The region has taken the session in: from here on it receives
    /// broadcasts.
    Joined { session: u64 },
    /// The region has let the session go: nothing more is sent to it.
    Left { session: u64 },
    /// A message for one session.
    Send { session: u64, message: ServerMessage },
    /// Two ordered ordinary changes authorized for one member at one simulation tick.
    SendPair { session: u64, tick: u64, first: Box<ServerMessage>, second: Box<ServerMessage> },
    /// State for one session, ordered on the same stream as its enters and leaves.
    SendReliableState { session: u64, state: StateDatagram },
    /// A message for every session the region has joined.
    Broadcast { message: ServerMessage },
}

/// The gateway's end of a link to a region.
pub struct GatewayEnd {
    pub to_region: crossbeam_channel::Sender<ToRegion>,
    pub from_region: UnboundedReceiver<ToGateway>,
}

/// A region's end of a link to the gateway. The region reads without
/// waiting, once a tick; the gateway, asynchronously.
pub struct RegionEnd {
    pub from_gateway: crossbeam_channel::Receiver<ToRegion>,
    pub to_gateway: UnboundedSender<ToGateway>,
}

/// A link inside one process: two channels.
pub fn in_process() -> (GatewayEnd, RegionEnd) {
    let (to_region, from_gateway) = crossbeam_channel::unbounded();
    let (to_gateway, from_region) = unbounded_channel();
    (GatewayEnd { to_region, from_region }, RegionEnd { from_gateway, to_gateway })
}

/// An outbound message with its delivery instruction, internal to the gateway.
/// Only ordinary state may take the datagram path on a capable transport.
#[derive(Clone, Debug, PartialEq)]
pub enum Delivery {
    TickPart { message: Box<ServerMessage>, part: TickPart },
    Automatic(Box<ServerMessage>),
    ReliableState(StateDatagram),
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum TickPart {
    First(u64),
    Second(u64),
}

impl Delivery {
    pub fn automatic(message: ServerMessage) -> Self {
        Self::Automatic(Box::new(message))
    }
}

impl From<Delivery> for ServerMessage {
    fn from(delivery: Delivery) -> Self {
        match delivery {
            Delivery::Automatic(message) | Delivery::TickPart { message, .. } => *message,
            Delivery::ReliableState(state) => Self { message: Some(server_message::Message::State(state)) },
        }
    }
}

/// Carries a region's messages to the sessions' connections, as the contract
/// orders: [`Router::open`] a session's connection before telling the region
/// it joined, then [`Router::deliver`] what the region sends, in order.
pub struct Router<T = ServerMessage> {
    routes: HashMap<u64, Route<T>>,
}

impl<T> Default for Router<T> {
    fn default() -> Self {
        Self { routes: HashMap::new() }
    }
}

struct Route<T> {
    out: Box<dyn Fn(T) -> bool + Send>,
    joined: bool,
    snapshot_tick_floor: bool,
}

impl<T: From<Delivery>> Route<T> {
    fn prepare(&self, mut message: ServerMessage) -> T {
        if !self.snapshot_tick_floor
            && let Some(osage_proto::v0::server_message::Message::EntityEnter(enter)) = &mut message.message
        {
            enter.snapshot_tick = None;
        }
        Delivery::automatic(message).into()
    }
}

impl<T: From<Delivery> + Send + 'static> Router<T> {
    /// Where the session's messages go. The route closes when the region
    /// lets the session go, dropping its sender.
    pub fn open(&mut self, session: u64, out: UnboundedSender<T>) {
        self.open_with_snapshot_tick_floor(session, out, false);
    }

    /// Open a route with the snapshot capability offered by this session's Hello.
    pub fn open_with_snapshot_tick_floor(&mut self, session: u64, out: UnboundedSender<T>, enabled: bool) {
        self.open_with_sink(session, enabled, move |message| {
            let _ = out.send(message);
        });
    }

    /// Install a transport-specific synchronous queue. The sink must never wait for network I/O.
    pub fn open_with_sink(&mut self, session: u64, enabled: bool, sink: impl Fn(T) + Send + 'static) {
        self.open_with_checked_sink(session, enabled, move |value| {
            sink(value);
            true
        });
    }

    /// Open a route whose sink reports whether it accepted the delivery.
    pub fn open_with_checked_sink(&mut self, session: u64, enabled: bool, sink: impl Fn(T) -> bool + Send + 'static) {
        self.routes.insert(session, Route { out: Box::new(sink), joined: false, snapshot_tick_floor: enabled });
    }

    /// Carries one message from the region. `Ready` is not for sessions and
    /// is ignored here.
    pub fn deliver(&mut self, message: ToGateway) {
        self.deliver_with(message, |_, sink, value| {
            sink(value);
        });
    }

    /// Deliver through the normal recipient selection and capability conversion. The caller can
    /// bracket a sink invocation without changing the message or opening a second route.
    pub fn deliver_with(&mut self, message: ToGateway, mut send: impl FnMut(u64, &dyn Fn(T) -> bool, T)) {
        match message {
            ToGateway::Ready { .. } | ToGateway::ReadySpatial { .. } => {}
            ToGateway::Joined { session } => {
                if let Some(route) = self.routes.get_mut(&session) {
                    route.joined = true;
                }
            }
            ToGateway::Left { session } => {
                self.routes.remove(&session);
            }
            ToGateway::Send { session, message } => {
                if let Some(route) = self.routes.get(&session) {
                    send(session, &route.out, route.prepare(message));
                }
            }
            ToGateway::SendPair { session, tick, first, second } => {
                if let Some(route) = self.routes.get(&session).filter(|r| r.joined) {
                    for (message, part) in [(first, TickPart::First(tick)), (second, TickPart::Second(tick))] {
                        send(session, &route.out, Delivery::TickPart { message, part }.into());
                    }
                }
            }
            ToGateway::SendReliableState { session, state } => {
                if let Some(route) = self.routes.get(&session) {
                    send(session, &route.out, Delivery::ReliableState(state).into());
                }
            }
            ToGateway::Broadcast { message } => {
                for (&session, route) in self.routes.iter().filter(|(_, r)| r.joined) {
                    send(session, &route.out, route.prepare(message.clone()));
                }
            }
        }
    }

    /// Sessions with an open route, joined or not.
    pub fn len(&self) -> usize {
        self.routes.len()
    }

    pub fn is_empty(&self) -> bool {
        self.routes.is_empty()
    }
}

impl ToRegion {
    pub fn encode(&self) -> Vec<u8> {
        use wire::to_region::Kind;
        let kind = match self.clone() {
            Self::Join { session, member } => Kind::Join(wire::Join {
                session,
                kind: member.kind as u32,
                role: member.role.into(),
                controller: Some(member.controller),
                owner: member.owner,
                persistent_identity: member.persistent_identity,
                snapshot_tick_floor: member.snapshot_tick_floor,
                tick_group_component: member.tick_group_component,
                projected_transform_source: member.projected_transform_source,
                state_identity_defaults: member.state_identity_defaults,
            }),
            Self::Leave { session } => Kind::Leave(session),
            Self::Client { session, message } => {
                Kind::Client(wire::Client { session, message: Some(ClientMessage { message: Some(message) }) })
            }
        };
        wire::ToRegion { kind: Some(kind) }.encode_to_vec()
    }

    pub fn decode(bytes: &[u8]) -> Result<Self> {
        use wire::to_region::Kind;
        Ok(match wire::ToRegion::decode(bytes)?.kind.ok_or_else(|| anyhow!("empty message to a region"))? {
            Kind::Join(join) => Self::Join {
                session: join.session,
                member: Member {
                    kind: match join.kind {
                        0 => SessionKind::Human,
                        1 => SessionKind::Agent,
                        2 => SessionKind::Bridge,
                        other => return Err(anyhow!("unknown session kind {other}")),
                    },
                    role: Role::try_from(join.role).map_err(|_| anyhow!("unknown role {}", join.role))?,
                    controller: join.controller.unwrap_or_default(),
                    owner: join.owner,
                    persistent_identity: join.persistent_identity,
                    snapshot_tick_floor: join.snapshot_tick_floor,
                    tick_group_component: join.tick_group_component,
                    projected_transform_source: join.projected_transform_source,
                    state_identity_defaults: join.state_identity_defaults,
                },
            },
            Kind::Leave(session) => Self::Leave { session },
            Kind::Client(client) => Self::Client {
                session: client.session,
                message: client.message.and_then(|m| m.message).ok_or_else(|| anyhow!("empty client message"))?,
            },
        })
    }
}

impl ToGateway {
    pub fn encode(&self) -> Vec<u8> {
        use wire::to_gateway::Kind;
        let kind = match self.clone() {
            Self::Ready { schemas, tick_hz } => Kind::Ready(wire::Ready { schemas: Some(schemas), tick_hz }),
            Self::ReadySpatial { schemas, tick_hz } => {
                Kind::ReadySpatial(wire::Ready { schemas: Some(schemas), tick_hz })
            }
            Self::Joined { session } => Kind::Joined(session),
            Self::Left { session } => Kind::Left(session),
            Self::Send { session, message } => Kind::Send(wire::Send { session, message: Some(message) }),
            Self::SendReliableState { session, state } => {
                Kind::ReliableState(wire::ReliableState { session, state: Some(state) })
            }
            Self::SendPair { session, tick, first, second } => {
                Kind::Pair(Box::new(wire::Pair { session, tick, first: Some(*first), second: Some(*second) }))
            }
            Self::Broadcast { message } => Kind::Broadcast(message),
        };
        wire::ToGateway { kind: Some(kind) }.encode_to_vec()
    }

    pub fn decode(bytes: &[u8]) -> Result<Self> {
        use wire::to_gateway::Kind;
        Ok(match wire::ToGateway::decode(bytes)?.kind.ok_or_else(|| anyhow!("empty message to the gateway"))? {
            Kind::Ready(ready) => Self::Ready { schemas: ready.schemas.unwrap_or_default(), tick_hz: ready.tick_hz },
            Kind::ReadySpatial(ready) => {
                Self::ReadySpatial { schemas: ready.schemas.unwrap_or_default(), tick_hz: ready.tick_hz }
            }
            Kind::Joined(session) => Self::Joined { session },
            Kind::Left(session) => Self::Left { session },
            Kind::Send(send) => Self::Send {
                session: send.session,
                message: send.message.ok_or_else(|| anyhow!("empty message for a session"))?,
            },
            Kind::ReliableState(send) => Self::SendReliableState {
                session: send.session,
                state: send.state.ok_or_else(|| anyhow!("empty reliable state for a session"))?,
            },
            Kind::Pair(pair) => Self::SendPair {
                session: pair.session,
                tick: pair.tick,
                first: Box::new(pair.first.ok_or_else(|| anyhow!("empty first tick component"))?),
                second: Box::new(pair.second.ok_or_else(|| anyhow!("empty second tick component"))?),
            },
            Kind::Broadcast(message) => Self::Broadcast { message },
        })
    }
}

/// The messages on the wire: Protocol Buffers, like the client protocol, so
/// that a session's messages are carried as they are.
mod wire {
    use osage_proto::{
        components::Controller,
        v0::{ClientMessage, SchemaBundle, ServerMessage},
    };

    #[derive(Clone, PartialEq, prost::Message)]
    pub struct ToRegion {
        #[prost(oneof = "to_region::Kind", tags = "1, 2, 3")]
        pub kind: Option<to_region::Kind>,
    }

    pub mod to_region {
        #[derive(Clone, PartialEq, prost::Oneof)]
        pub enum Kind {
            #[prost(message, tag = "1")]
            Join(super::Join),
            #[prost(uint64, tag = "2")]
            Leave(u64),
            #[prost(message, tag = "3")]
            Client(super::Client),
        }
    }

    #[derive(Clone, PartialEq, prost::Message)]
    pub struct Join {
        #[prost(uint64, tag = "1")]
        pub session: u64,
        #[prost(uint32, tag = "2")]
        pub kind: u32,
        #[prost(int32, tag = "3")]
        pub role: i32,
        #[prost(message, optional, tag = "4")]
        pub controller: Option<Controller>,
        #[prost(string, tag = "5")]
        pub owner: String,
        #[prost(bool, tag = "6")]
        pub persistent_identity: bool,
        #[prost(bool, tag = "7")]
        pub snapshot_tick_floor: bool,
        #[prost(uint32, optional, tag = "8")]
        pub tick_group_component: Option<u32>,
        #[prost(uint32, tag = "9")]
        pub projected_transform_source: u32,
        #[prost(bool, tag = "10")]
        pub state_identity_defaults: bool,
    }

    #[derive(Clone, PartialEq, prost::Message)]
    pub struct Client {
        #[prost(uint64, tag = "1")]
        pub session: u64,
        #[prost(message, optional, tag = "2")]
        pub message: Option<ClientMessage>,
    }

    #[derive(Clone, PartialEq, prost::Message)]
    pub struct ToGateway {
        #[prost(oneof = "to_gateway::Kind", tags = "1, 2, 3, 4, 5, 6, 7, 8")]
        pub kind: Option<to_gateway::Kind>,
    }

    pub mod to_gateway {
        #[derive(Clone, PartialEq, prost::Oneof)]
        pub enum Kind {
            #[prost(message, tag = "1")]
            Ready(super::Ready),
            #[prost(message, tag = "7")]
            ReadySpatial(super::Ready),
            #[prost(message, boxed, tag = "8")]
            Pair(Box<super::Pair>),
            #[prost(uint64, tag = "2")]
            Joined(u64),
            #[prost(uint64, tag = "3")]
            Left(u64),
            #[prost(message, tag = "4")]
            Send(super::Send),
            #[prost(message, tag = "5")]
            Broadcast(osage_proto::v0::ServerMessage),
            #[prost(message, tag = "6")]
            ReliableState(super::ReliableState),
        }
    }

    #[derive(Clone, PartialEq, prost::Message)]
    pub struct Pair {
        #[prost(uint64, tag = "1")]
        pub session: u64,
        #[prost(uint64, tag = "2")]
        pub tick: u64,
        #[prost(message, optional, tag = "3")]
        pub first: Option<ServerMessage>,
        #[prost(message, optional, tag = "4")]
        pub second: Option<ServerMessage>,
    }

    #[derive(Clone, PartialEq, prost::Message)]
    pub struct ReliableState {
        #[prost(uint64, tag = "1")]
        pub session: u64,
        #[prost(message, optional, tag = "2")]
        pub state: Option<osage_proto::v0::StateDatagram>,
    }

    #[derive(Clone, PartialEq, prost::Message)]
    pub struct Ready {
        #[prost(message, optional, tag = "1")]
        pub schemas: Option<SchemaBundle>,
        #[prost(uint32, tag = "2")]
        pub tick_hz: u32,
    }

    #[derive(Clone, PartialEq, prost::Message)]
    pub struct Send {
        #[prost(uint64, tag = "1")]
        pub session: u64,
        #[prost(message, optional, tag = "2")]
        pub message: Option<ServerMessage>,
    }
}

#[cfg(test)]
mod tests {
    use osage_proto::v0::{Goodbye, Intent, TimeSync, server_message};

    use super::*;

    fn member(kind: SessionKind) -> Member {
        let controller = Controller { per_world_id: "guest-7".to_owned(), ..Default::default() };
        Member {
            kind,
            role: Role::Player,
            persistent_identity: true,
            snapshot_tick_floor: true,
            tick_group_component: Some(42),
            projected_transform_source: 61,
            state_identity_defaults: true,
            controller,
            owner: "owner-1".to_owned(),
        }
    }

    fn server(detail: &str) -> ServerMessage {
        let goodbye = Goodbye { detail: detail.to_owned(), ..Default::default() };
        ServerMessage { message: Some(server_message::Message::Goodbye(goodbye)) }
    }

    #[test]
    fn every_message_crosses_the_wire_unchanged() {
        let to_region = [
            ToRegion::Join { session: 1, member: member(SessionKind::Human) },
            ToRegion::Join { session: 2, member: member(SessionKind::Agent) },
            ToRegion::Join { session: 3, member: member(SessionKind::Bridge) },
            ToRegion::Leave { session: 1 },
            ToRegion::Client {
                session: 2,
                message: client_message::Message::Intent(Intent { entity: 9, sequence: 4, ..Default::default() }),
            },
            ToRegion::Client {
                session: 2,
                message: client_message::Message::TimeSync(TimeSync { client_time_us: 5, ..Default::default() }),
            },
        ];
        for message in to_region {
            assert_eq!(ToRegion::decode(&message.encode()).unwrap(), message);
        }
        let to_gateway = [
            ToGateway::Ready { schemas: SchemaBundle { url: "u".to_owned(), ..Default::default() }, tick_hz: 30 },
            ToGateway::ReadySpatial { schemas: Default::default(), tick_hz: 30 },
            ToGateway::Joined { session: 1 },
            ToGateway::Left { session: 1 },
            ToGateway::Send { session: 4, message: server("one") },
            ToGateway::Broadcast { message: server("all") },
            ToGateway::SendPair {
                session: 4,
                tick: 48,
                first: Box::new(server("first")),
                second: Box::new(server("second")),
            },
            ToGateway::SendReliableState { session: 4, state: StateDatagram { tick: 80, ..Default::default() } },
        ];
        for message in to_gateway {
            assert_eq!(ToGateway::decode(&message.encode()).unwrap(), message);
        }
    }

    #[test]
    fn source_pair_only_reaches_its_joined_route_in_order() {
        let (a, mut rx) = unbounded_channel();
        let (b, mut other) = unbounded_channel();
        let mut router = Router::<ServerMessage>::default();
        router.open(1, a);
        router.open(2, b);
        router.deliver(ToGateway::Joined { session: 2 });
        let pair = ToGateway::SendPair {
            session: 1,
            tick: 19,
            first: Box::new(server("action")),
            second: Box::new(server("target")),
        };
        router.deliver(pair.clone());
        assert!(rx.try_recv().is_err());
        router.deliver(ToGateway::Joined { session: 1 });
        router.deliver(pair.clone());
        assert_eq!(rx.try_recv().unwrap(), server("action"));
        assert_eq!(rx.try_recv().unwrap(), server("target"));
        router.deliver(ToGateway::Left { session: 1 });
        router.deliver(pair);
        assert!(rx.try_recv().is_err());
        assert!(other.try_recv().is_err());
    }

    #[test]
    fn what_is_not_a_message_is_refused() {
        assert!(ToRegion::decode(&[]).is_err(), "an empty message");
        assert!(ToGateway::decode(&[0xff, 0xff, 0xff]).is_err(), "garbage");
        let unknown_kind = wire::ToRegion {
            kind: Some(wire::to_region::Kind::Join(wire::Join { session: 1, kind: 9, ..Default::default() })),
        };
        assert!(ToRegion::decode(&unknown_kind.encode_to_vec()).is_err(), "an unknown session kind");
    }

    fn drain(messages: &mut UnboundedReceiver<ServerMessage>) -> Vec<String> {
        std::iter::from_fn(|| messages.try_recv().ok())
            .map(|m| match m.message {
                Some(server_message::Message::Goodbye(goodbye)) => goodbye.detail,
                other => panic!("unexpected {other:?}"),
            })
            .collect()
    }

    #[test]
    fn a_broadcast_reaches_the_sessions_joined_when_it_was_sent() {
        let mut router = Router::default();
        let (alice, mut to_alice) = unbounded_channel();
        let (bob, mut to_bob) = unbounded_channel();
        router.open(1, alice);
        router.deliver(ToGateway::Joined { session: 1 });
        // Bob's connection is open, but the region has not taken him in yet.
        router.open(2, bob);
        router.deliver(ToGateway::Broadcast { message: server("before bob") });
        router.deliver(ToGateway::Send { session: 2, message: server("bob's snapshot") });
        router.deliver(ToGateway::Joined { session: 2 });
        router.deliver(ToGateway::Broadcast { message: server("after bob") });
        router.deliver(ToGateway::Left { session: 1 });
        router.deliver(ToGateway::Broadcast { message: server("after alice") });
        router.deliver(ToGateway::Send { session: 1, message: server("too late") });

        assert_eq!(drain(&mut to_alice), ["before bob", "after bob"]);
        assert_eq!(drain(&mut to_bob), ["bob's snapshot", "after bob", "after alice"]);
        assert!(to_alice.is_closed() || to_alice.try_recv().is_err(), "alice's route is closed");
        assert_eq!(router.len(), 1);
    }
    #[test]
    fn observing_a_broadcast_preserves_recipients_content_and_sink_results() {
        let mut router = Router::<ServerMessage>::default();
        for (session, accepted) in [(3, true), (5, false)] {
            router.open_with_checked_sink(session, true, move |value| {
                assert_eq!(value, server("score"));
                accepted
            });
            router.deliver(ToGateway::Joined { session });
        }
        router.open_with_checked_sink(8, true, |_| panic!("unjoined session got the broadcast"));
        let mut observed = Vec::new();
        router.deliver_with(ToGateway::Broadcast { message: server("score") }, |session, sink, value| {
            observed.push((session, sink(value)));
        });
        observed.sort_unstable();
        assert_eq!(observed, [(3, true), (5, false)]);
    }
}
