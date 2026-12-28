// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

//! Local WebTransport fixture with a test-only grant and three SDK receivers.
use super::*;
use osage_proto::{
    framing::frame,
    v0::{ClientMessage, ComponentType, EntityEnter, Role, SchemaBundle, Tier, Welcome, client_message},
};
use osage_sdk::{SessionReceiver, SessionSender, WebTransportEndpoint, World};
use wtransport::{Connection, Endpoint, Identity, SendStream, ServerConfig, endpoint::endpoint_side::Server};

struct Link {
    outbox: Outgoing,
    host: Connection,
    writer: Writer<SendStream>,
    _sender: SessionSender,
    receiver: SessionReceiver,
    world: World,
}

impl Link {
    async fn open(
        server: &Endpoint<Server>,
        endpoint: &WebTransportEndpoint,
        session: u64,
        role: Role,
        capability: Capability,
        pose_type: u32,
        outbox: Outgoing,
    ) -> Self {
        let hello = osage_sdk::hello("walk-loopback", "1", role, Tier::T0Headless);
        let expected = frame(&ClientMessage { message: Some(client_message::Message::Hello(hello.clone())) });
        let ty = |id, name: &str, volatile| ComponentType { id, name: name.into(), volatile, ..Default::default() };
        let mut types = vec![ty(pose_type, "paris.walk_pose/1", true)];
        if matches!(capability, Capability::Walking) {
            types.extend([ty(91, "fixture.decision/1", false), ty(SAMPLE, "fixture.sample/1", true)]);
        }
        let welcome = Welcome {
            session_id: session,
            protocol_version: osage_proto::PROTOCOL_VERSION.into(),
            schemas: Some(SchemaBundle { types, ..Default::default() }),
            ..Default::default()
        };
        let accept = async {
            let host = server.accept().await.await.unwrap().accept().await.unwrap();
            let (mut sink, mut recv) = host.accept_bi().await.unwrap();
            let mut request = vec![0; expected.len()];
            recv.read_exact(&mut request).await.unwrap();
            assert_eq!(request, expected);
            sink.write_all(&frame(&ServerMessage { message: Some(Message::Welcome(welcome)) })).await.unwrap();
            (host, sink)
        };
        let ((host, sink), client) =
            tokio::join!(accept, osage_sdk::connect_webtransport_timed(endpoint, hello, crate::now_us));
        let (welcome, sender, receiver) = client.unwrap().split();
        assert_eq!(welcome.session_id, session);
        Self {
            outbox,
            host,
            writer: Writer { session, capability, written: None, sink },
            _sender: sender,
            receiver,
            world: World::new(&welcome),
        }
    }

    async fn reliable(&mut self, gate: &Gate, packet: ServerMessage) {
        let actor = gate.0.lock().unwrap().actor.unwrap();
        self.writer.sink.write_all(&frame(&packet)).await.unwrap();
        if let Some(next) = Visibility::transition(self.writer.written, actor, self.writer.session, &packet) {
            self.writer.written = Some(next);
        }
        let received = self.receiver.next_message().await.unwrap().unwrap();
        assert!(self.receiver.last_stream_timing().is_some());
        assert_eq!(received, packet);
        self.world.apply(&received);
    }

    async fn control(&mut self, router: &mut Router<Delivery>, gate: &Gate, control: &ToGateway) {
        let ToGateway::Send { session, message } = control else { panic!("expected companion control") };
        assert_eq!(*session, self.writer.session);
        assert!(gate.observe(control));
        router.deliver(control.clone());
        let packet = ServerMessage::from(self.outbox.recv().await.unwrap());
        assert_eq!(&packet, message);
        self.reliable(gate, packet).await;
    }

    async fn state(&mut self, gate: &Gate, private: Option<&[u8]>) {
        let delivery = self.outbox.recv().await.unwrap();
        let limit = self.host.max_datagram_size().unwrap();
        let mut sent = vec![];
        self.writer.datagrams(gate, delivery, limit, |bytes| {
            self.host.send_datagram(&bytes).unwrap();
            sent.push(bytes);
        });
        assert_eq!(sent.len(), 1 + usize::from(private.is_some()));
        // QUIC datagrams can arrive in either order. The receiver's lane
        // metadata distinguishes them from a reliable fallback.
        while !sent.is_empty() {
            let packet = self.receiver.next_message().await.unwrap().unwrap();
            assert!(self.receiver.last_datagram_timing().is_some());
            let bytes = packet.encode_to_vec();
            let index = sent.iter().position(|v| *v == bytes).expect("unexpected datagram");
            sent.swap_remove(index);
            assert_eq!(self.world.apply(&packet).len(), 1);
        }
        if let Some(bytes) = private {
            let entity = self.writer.written.unwrap().entity;
            assert!(self.world.components(entity).any(|(name, v)| name == "fixture.sample/1" && v == bytes));
        }
    }
}

pub(in crate::outbox::advisory) async fn replay(
    grant: Grant,
    (controls, lifecycle): (&[ToGateway], &[ToGateway]),
    samples: &[MotionSample],
    returned: &MotionSample,
    replacement: &[MotionSample],
    scoped: bool,
    folded: bool,
) {
    let identity = Identity::self_signed(["localhost", "127.0.0.1"]).unwrap();
    let hash = identity.certificate_chain().as_slice()[0].hash();
    let server = Endpoint::server(
        ServerConfig::builder().with_bind_address("127.0.0.1:0".parse().unwrap()).with_identity(identity).build(),
    )
    .unwrap();
    let endpoint = WebTransportEndpoint {
        url: format!("https://{}", server.local_addr().unwrap()),
        certificate_hashes: vec![*hash.as_ref()],
    };
    let mut router = Router::default();
    let mut player = Link::open(
        &server,
        &endpoint,
        grant.session,
        Role::Player,
        Capability::Walking,
        samples[0].1,
        open(&mut router, grant.session, scoped),
    )
    .await;
    let mut observer = Link::open(
        &server,
        &endpoint,
        9,
        Role::Observer,
        Capability::PublicOnly,
        samples[0].1,
        open(&mut router, 9, scoped),
    )
    .await;
    let mut successor = Link::open(
        &server,
        &endpoint,
        10,
        Role::Player,
        Capability::Walking,
        samples[0].1,
        open(&mut router, 10, scoped),
    )
    .await;
    let gate = Gate::default();
    assert!(gate.install(grant));
    for link in [&mut player, &mut observer, &mut successor] {
        link.reliable(
            &gate,
            ServerMessage {
                message: Some(Message::EntityEnter(EntityEnter {
                    entity: grant.actor,
                    snapshot_tick: Some(16),
                    ..Default::default()
                })),
            },
        )
        .await;
    }
    player.control(&mut router, &gate, &controls[0]).await;
    let mut current = grant;
    for row in samples.iter().chain(std::iter::once(returned)) {
        let (tick, _, pose, private) = row;
        if *tick == returned.0 {
            player.control(&mut router, &gate, &controls[1]).await;
            gate.revoke(Grant { generation: 4, ..grant });
            current = Grant { generation: 5, ..grant };
            assert!(gate.install(current));
            player.control(&mut router, &gate, &controls[2]).await;
        }
        publish(&mut router, &gate, current, row);
        observer.state(&gate, None).await;
        successor.state(&gate, None).await;
        assert!(successor.world.entities().eq([grant.actor]));
        player.state(&gate, private.as_deref()).await;
        for link in [&player, &observer, &successor] {
            assert!(link.world.components(grant.actor).eq([("paris.walk_pose/1", pose.as_slice())]));
        }
        assert!(observer.world.entities().eq([grant.actor]));
    }
    player.control(&mut router, &gate, &controls[3]).await;
    assert!(player.world.entities().eq([grant.actor]));
    assert_eq!(player.receiver.datagrams(), 24);
    assert_eq!(observer.receiver.datagrams(), 17);
    println!("walk-quic scoped={scoped} folded={folded} public=17 private=7 observer=17");

    assert_eq!(successor.receiver.datagrams(), 17);
    // Keep every connection and its original writer alive.
    let former = current;
    current = Grant { session: 10, generation: 6, ..grant };
    assert!(gate.install(current));
    assert!(!gate.stage(sample(former, 40).0));
    let mut accepted = vec![];
    let mut movement = vec![];
    for row in replacement {
        let (tick, _, pose, private) = row;
        let tick = *tick;
        if tick == 46 {
            current.generation = 8;
            assert!(gate.install(current));
        }
        if let Some(index) = [40, 41, 42, 44, 45, 47].iter().position(|t| *t == tick) {
            successor.control(&mut router, &gate, &lifecycle[index]).await;
        }
        let visible = matches!(tick,40|42..=44|47..=48);
        publish(&mut router, &gate, current, row);
        player.state(&gate, None).await;
        observer.state(&gate, None).await;
        let allowed = matches!(tick, 43 | 48);
        let expected = allowed.then(|| private.as_deref().unwrap());
        successor.state(&gate, expected).await;
        movement.push(serde_json::json!([tick, pose, expected]));
        for link in [&player, &observer, &successor] {
            assert!(link.world.components(grant.actor).eq([("paris.walk_pose/1", pose.as_slice())]));
        }
        assert!(player.world.entities().eq([grant.actor]));
        assert!(observer.world.entities().eq([grant.actor]));
        let mut ids = successor.world.entities().collect::<Vec<_>>();
        ids.sort_unstable();
        assert_eq!(ids, if visible { vec![grant.actor, 401] } else { vec![grant.actor] });
        if let Some(bytes) = expected {
            assert!(successor.world.components(401).any(|(name, v)| name == "fixture.sample/1" && v == bytes));
            accepted.push(tick);
        }
    }
    let counts = [player.receiver.datagrams(), observer.receiver.datagrams(), successor.receiver.datagrams()];
    assert_eq!(counts, [33, 26, 28]);
    assert_eq!(accepted, [43, 48]);
    println!(
        "walk-replacement={}",
        serde_json::json!({"scoped":scoped,"folded":folded,"datagrams":counts,"ticks":accepted,"movement":movement})
    );
}

fn publish(router: &mut Router<Delivery>, gate: &Gate, current: Grant, row: &MotionSample) {
    let (tick, kind, pose, private) = row;
    let prepared = tick * 1000;
    assert!(gate.stage_sample(
        current,
        *tick,
        private.as_ref().map(|bytes| Pending {
            visibility: None,
            grant: current,
            tick: *tick,
            prepared,
            pose_type: *kind,
            public_pose: pose.clone(),
            private: bytes.clone()
        })
    ));
    broadcast(
        router,
        &ServerMessage {
            message: Some(Message::State(StateDatagram {
                tick: *tick,
                server_time_us: prepared,
                values: vec![EntityComponent {
                    entity: current.actor,
                    component: Some(Component { r#type: *kind, value: pose.clone() }),
                }],
            })),
        },
    );
}
