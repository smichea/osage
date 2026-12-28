// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

//! Test-only opt-in for one addressed writer. No production Hello extension.
pub(super) mod quic;
use super::*;
use crate::websocket::write_frame;
use futures_util::{FutureExt, SinkExt, StreamExt};
use tokio::io::DuplexStream;
use tokio_tungstenite::{
    WebSocketStream,
    tungstenite::{Message as Frame, protocol::Role},
};

const SAMPLE: u32 = 92;
type Socket = WebSocketStream<DuplexStream>;

#[derive(Clone, Copy)]
pub(super) enum Capability {
    PublicOnly,
    Walking,
}

pub(super) struct Writer<S = futures_util::stream::SplitSink<Socket, Frame>> {
    session: u64,
    capability: Capability,
    written: Option<Visibility>,
    sink: S,
}

pub(super) struct Peer {
    writer: Writer,
    reader: Socket,
}

impl Peer {
    pub(super) async fn new(session: u64, capability: Capability) -> Self {
        let (server, client) = tokio::io::duplex(8192);
        let (sink, _) = Socket::from_raw_socket(server, Role::Server, None).await.split();
        let reader = Socket::from_raw_socket(client, Role::Client, None).await;
        Self { writer: Writer { session, capability, written: None, sink }, reader }
    }

    pub(super) async fn control(&mut self, gate: &Gate, control: &ToGateway) {
        let ToGateway::Send { session, message } = control else { panic!("expected addressed control") };
        assert_eq!(*session, self.writer.session);
        let sent = self.write(gate, Delivery::automatic(message.clone())).await;
        assert_eq!(sent, [message.encode_to_vec()]);
    }

    async fn read(&mut self) -> Vec<u8> {
        let Some(Ok(Frame::Binary(bytes))) = self.reader.next().await else { panic!("expected binary frame") };
        bytes.to_vec()
    }

    pub(super) async fn write(&mut self, gate: &Gate, delivery: Delivery) -> Vec<Vec<u8>> {
        let private = self.writer.send(gate, delivery).await;
        let mut frames = vec![self.read().await];
        if private {
            frames.push(self.read().await);
        }
        assert!(self.reader.next().now_or_never().is_none());
        frames
    }
}

impl Peer {
    pub(super) async fn public(&mut self, gate: &Gate, delivery: Delivery) -> Pending {
        let expected = ServerMessage::from(delivery.clone()).encode_to_vec();
        let held = self.writer.public(gate, delivery).await.unwrap();
        assert_eq!(self.read().await, expected);
        assert!(self.reader.next().now_or_never().is_none());
        held
    }

    pub(super) async fn resume(&mut self, gate: &Gate, held: Pending, expected: bool) -> Option<Vec<u8>> {
        let packet = private_state(&held).unwrap();
        assert_eq!(self.writer.private(gate, held).await, expected);
        let received = if expected {
            let frame = ServerMessage { message: Some(Message::State(packet)) };
            let bytes = self.read().await;
            assert_eq!(bytes, frame.encode_to_vec());
            let Some(Message::State(mut state)) = ServerMessage::decode(bytes.as_slice()).unwrap().message else {
                panic!("expected private State")
            };
            Some(state.values.pop().unwrap().component.unwrap().value)
        } else {
            None
        };
        assert!(self.reader.next().now_or_never().is_none());
        received
    }

    // Capture the packetizer output at the synchronous datagram handoff.
    // An optional sample never falls back to the reliable stream.
    pub(super) async fn state(&mut self, gate: &Gate, delivery: Delivery, datagram: bool) -> Vec<Vec<u8>> {
        if !datagram {
            return self.write(gate, delivery).await;
        }
        let mut packets = vec![];
        self.writer.datagrams(gate, delivery, 1200, |bytes| packets.push(bytes));
        packets
    }
}

fn private_state(ready: &Pending) -> Option<StateDatagram> {
    let scope = ready.visibility?;
    if !scope.visible
        || !scope.home
        || scope.grant != ready.grant
        || ready.tick <= scope.snapshot
        || ready.tick < scope.first_tick
    {
        return None;
    }
    Some(StateDatagram {
        tick: ready.tick,
        server_time_us: ready.prepared,
        values: vec![EntityComponent {
            entity: scope.entity,
            component: Some(Component { r#type: SAMPLE, value: ready.private.clone() }),
        }],
    })
}

impl<S> Writer<S> {
    fn prepare(&self, gate: &Gate, delivery: &Delivery) -> Option<Pending> {
        match self.capability {
            Capability::PublicOnly => None,
            Capability::Walking => {
                gate.prepare_if(self.session, delivery, |scope| scope.is_some() && scope == self.written)
            }
        }
    }

    fn datagrams(&self, gate: &Gate, delivery: Delivery, limit: usize, mut send: impl FnMut(Vec<u8>)) {
        let ready = self.prepare(gate, &delivery);
        let Some(Message::State(public)) = ServerMessage::from(delivery).message else { panic!("expected state") };
        let (packets, oversized) = crate::webtransport::split_state(&public, limit);
        for packet in packets {
            send(packet);
        }
        if !oversized.is_empty() {
            return;
        }
        let Some(ready) = ready else { return };
        let Some(private) = private_state(&ready) else { return };
        let (mut packets, oversized) = crate::webtransport::split_state(&private, limit);
        if oversized.is_empty() && packets.len() == 1 {
            gate.commit_with(self.session, ready, |_| send(packets.pop().unwrap()));
        }
    }
}

impl<S: futures_util::Sink<Frame, Error = tokio_tungstenite::tungstenite::Error> + Unpin> Writer<S> {
    pub(super) fn walking(session: u64, sink: S) -> Self {
        Self { session, capability: Capability::Walking, written: None, sink }
    }

    pub(super) async fn private(&mut self, gate: &Gate, ready: Pending) -> bool {
        let Some(state) = private_state(&ready) else { return false };
        let packet = ServerMessage { message: Some(Message::State(state)) };
        let mut sent = false;
        write_frame(&mut self.sink, packet, |sink, frame| {
            let mut result = Ok(());
            gate.commit_with(self.session, ready, |_| {
                result = sink.start_send_unpin(frame);
                sent = result.is_ok();
            });
            result
        })
        .await
        .unwrap();
        sent
    }

    pub(super) async fn public(&mut self, gate: &Gate, delivery: Delivery) -> Option<Pending> {
        let ready = self.prepare(gate, &delivery);
        let packet = ServerMessage::from(delivery);
        let actor = gate.0.lock().unwrap().actor;
        let next = actor.and_then(|id| Visibility::transition(self.written, id, self.session, &packet));
        write_frame(&mut self.sink, packet, SinkExt::start_send_unpin).await.unwrap();
        if let Some(scope) = next {
            self.written = Some(scope);
        }
        ready
    }

    async fn send(&mut self, gate: &Gate, delivery: Delivery) -> bool {
        match self.public(gate, delivery).await {
            Some(value) => self.private(gate, value).await,
            None => false,
        }
    }
}

// Stall a real public write, change membership, then drain the socket.
async fn interrupted(peer: &mut Peer, gate: &Gate, packet: &ServerMessage, during: impl FnOnce()) {
    let mut large = packet.clone();
    let Some(Message::State(state)) = &mut large.message else { unreachable!() };
    let tick = state.tick;
    state.values.push(EntityComponent { entity: 99, component: Some(Component { r#type: 4, value: vec![0; 16384] }) });
    let large_bytes = large.encode_to_vec();
    let attempt = peer.writer.send(gate, Delivery::automatic(large));
    tokio::pin!(attempt);
    assert!(attempt.as_mut().now_or_never().is_none());
    assert_eq!(gate.0.lock().unwrap().ready, Some(tick));
    during();
    let (sent, received) = tokio::join!(attempt, peer.reader.next());
    assert!(!sent);
    assert_eq!(received.unwrap().unwrap(), Frame::binary(large_bytes));
    assert!(peer.reader.next().now_or_never().is_none());
}

#[tokio::test]
async fn fallback_and_revocation_at_the_websocket_handoff() {
    let grant = Grant { generation: 3, actor: 2, session: 7 };
    let (owner, successor) = authority::exercise(grant, &[(3, true, 16), (4, false, 35), (5, true, 38)]);
    let gate = Gate::default();
    assert!(gate.install(grant));
    let mut stalled = Peer::new(grant.session, Capability::Walking).await;
    let (pending, packet) = sample(grant, 17);
    assert!(gate.stage(pending));
    assert_eq!(stalled.write(&gate, Delivery::automatic(packet.clone())).await, [packet.encode_to_vec()]);
    assert!(gate.observe(&owner[0]));
    stalled.control(&gate, &owner[0]).await;
    let (pending, packet) = sample(grant, 18);
    assert!(gate.stage(pending));
    let delivery = Delivery::automatic(packet.clone());
    let mut plain = Peer::new(grant.session, Capability::PublicOnly).await;
    assert_eq!(plain.write(&gate, delivery.clone()).await, [packet.encode_to_vec()]);
    // Even an opted-in socket with the same session has no written entry.
    // It must neither release the sample nor consume it ahead of the owner.
    let mut unwritten = Peer::new(grant.session, Capability::Walking).await;
    assert_eq!(unwritten.write(&gate, delivery.clone()).await, [packet.encode_to_vec()]);
    let next = Grant { session: 10, generation: 6, ..grant };
    interrupted(&mut stalled, &gate, &packet, || {
        assert!(gate.observe(&owner[3]));
        assert!(!gate.observe(&owner[0]));
        assert!(gate.observe(&successor[0]));
        assert!(!gate.stage(sample(next, 41).0));
        assert!(gate.install(next));
    })
    .await;
    assert_eq!(stalled.write(&gate, delivery).await, [packet.encode_to_vec()]);

    let mut replacement = Peer::new(next.session, Capability::Walking).await;
    replacement.control(&gate, &successor[0]).await;
    let (pending, packet) = sample(next, 41);
    assert!(gate.stage(pending));
    interrupted(&mut replacement, &gate, &packet, || {
        assert!(gate.observe(&successor[1]));
        assert!(!gate.observe(&successor[0]));
        assert!(!gate.observe(&successor[3]));
        assert!(gate.observe(&successor[2]));
        assert!(!gate.observe(&owner[3]));
    })
    .await;
    replacement.control(&gate, &successor[1]).await;
    replacement.control(&gate, &successor[2]).await;
    // The new snapshot covers tick 42. A same-epoch sample must be later.
    for tick in [42, 43] {
        let (pending, packet) = sample(next, tick);
        assert!(gate.stage(pending));
        let sent = replacement.write(&gate, Delivery::automatic(packet)).await;
        if tick == 42 {
            assert_eq!(sent.len(), 1);
        } else {
            check_companion(&sent, 401);
        }
    }
    // A transfer can invalidate the companion before the coordinator
    // revocation reaches this gateway. Either event must suffice.
    let (pending, packet) = sample(next, 44);
    assert!(gate.stage(pending));
    interrupted(&mut replacement, &gate, &packet, || {
        assert!(gate.observe(&successor[3]));
    })
    .await;
    assert!(gate.observe(&successor[4]));
    let (pending, packet) = sample(next, 45);
    assert!(gate.stage(pending));
    assert_eq!(replacement.write(&gate, Delivery::automatic(packet)).await.len(), 1);
    assert!(gate.observe(&successor[5]));
    for control in &successor[3..] {
        replacement.control(&gate, control).await;
    }
    let latest = Grant { generation: 8, ..next };
    assert!(gate.install(latest));
    let (pending, packet) = sample(latest, 48);
    assert!(gate.stage(pending));
    let delivery = Delivery::automatic(packet.clone());
    assert_eq!(stalled.write(&gate, delivery.clone()).await, [packet.encode_to_vec()]);
    check_companion(&replacement.write(&gate, delivery).await, 401);
}

fn check_companion(frames: &[Vec<u8>], entity: u64) {
    assert_eq!(frames.len(), 2);
    let sample = ServerMessage::decode(frames[1].as_slice()).unwrap();
    let Some(Message::State(state)) = sample.message else { panic!("missing private state") };
    assert_eq!(state.values.len(), 1);
    assert_eq!(state.values[0].entity, entity);
    assert_eq!(state.values[0].component.as_ref().unwrap().r#type, SAMPLE);
}

#[tokio::test]
async fn datagrams_require_written_membership_and_a_current_grant() {
    let grant = Grant { generation: 3, actor: 2, session: 7 };
    let (owner, _) = authority::exercise(grant, &[(3, true, 16), (4, false, 35), (5, true, 38)]);
    let gate = Gate::default();
    assert!(gate.install(grant));
    assert!(gate.observe(&owner[0]));
    let mut peer = Peer::new(grant.session, Capability::Walking).await;
    let (pending, packet) = sample(grant, 17);
    assert!(gate.stage(pending));
    let delivery = Delivery::automatic(packet.clone());
    assert_eq!(peer.state(&gate, delivery.clone(), true).await, [packet.encode_to_vec()]);
    peer.control(&gate, &owner[0]).await;
    // The public envelope fits exactly. The longer optional component
    // must not leak onto the reliable stream or block the next tick.
    let mut small = vec![];
    peer.writer.datagrams(&gate, delivery, packet.encoded_len(), |bytes| small.push(bytes));
    assert_eq!(small, [packet.encode_to_vec()]);
    assert!(peer.reader.next().now_or_never().is_none());
    let (pending, packet) = sample(grant, 18);
    assert!(gate.stage(pending));
    let delivery = Delivery::automatic(packet.clone());
    let mut packets = vec![];
    peer.writer.datagrams(&gate, delivery, 1200, |bytes| {
        packets.push(bytes);
        if packets.len() == 1 {
            assert!(gate.observe(&owner[3]));
        }
    });
    assert_eq!(packets, [packet.encode_to_vec()]);
}
