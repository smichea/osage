// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

//! Two browser sessions drive the same walker in a separate Paris test process.
use super::*;
use crate::outbox::advisory::writer::Writer;
use futures_util::{SinkExt, StreamExt};
use osage_proto::v0::{
    AssuranceLevel, ClientMessage, ComponentType, EntityEnter, Role, SchemaBundle, SessionIdentity, Welcome,
    client_message,
};
use osage_region_link::ToRegion;
use tokio_tungstenite::tungstenite::Message as Frame;

async fn accept(listener: &tokio::net::TcpListener) -> tokio_tungstenite::WebSocketStream<tokio::net::TcpStream> {
    let (stream, _) = listener.accept().await.unwrap();
    // Mirror the optional gateway setting on the browser leg only.
    if std::env::var("OSAGE_BROWSER_NODELAY").as_deref() == Ok("1") {
        stream.set_nodelay(true).unwrap();
    }
    let socket = tokio_tungstenite::accept_async(stream).await.unwrap();
    let mut socket = socket;
    let Some(Ok(Frame::Binary(bytes))) = socket.next().await else { panic!("expected Hello") };
    let Some(client_message::Message::Hello(hello)) = ClientMessage::decode(bytes).unwrap().message else {
        panic!("expected Hello")
    };
    assert_eq!(hello.role(), Role::Player);
    assert!(hello.protocol_versions.iter().any(|v| v == osage_proto::PROTOCOL_VERSION));
    socket
}

pub(in crate::outbox) async fn browser_walk() {
    let binary = std::env::var_os("OSAGE_PARIS_WORLD_TEST").unwrap();
    let listener = tokio::net::TcpListener::bind(("127.0.0.1", 0)).await.unwrap();
    println!("browser-port={}", listener.local_addr().unwrap().port());
    std::io::stdout().flush().unwrap();
    let grant = Grant { actor: 2, session: 7, generation: 3 };
    let (owner, _) = exercise(grant, &[(3, true, 16), (4, false, 35), (5, true, 38)]);
    for (direction, cut, intake) in [
        (1, "browser", None),
        (-1, "browser", None),
        (1, "browser-long", None),
        (1, "browser-timed", None),
        (1, "browser-clock", Some(false)),
        (1, "browser-clock", Some(true)),
    ] {
        let timed = cut == "browser-timed";
        let long = timed || cut == "browser-long";
        let last = if long { 32 } else { 24 };
        let end = if cut == "browser-long" { 53 } else { last };
        let mut baseline = None;
        for delayed in [false, true] {
            for tcp in [false, true] {
                let mut trace = Vec::new();
                let mut withheld = Vec::new();
                let (mut sink, mut source) = accept(&listener).await.split();
                let mut home = Command::new(&binary)
                    .args([
                        "--exact",
                        "handoff::tests::history::live_gateway_home",
                        "--ignored",
                        "--nocapture",
                        "--test-threads=1",
                    ])
                    .env("OSAGE_APPROVAL_CUT", cut)
                    .stdin(Stdio::piped())
                    .stdout(Stdio::piped())
                    .spawn()
                    .unwrap();
                let input = home.stdin.as_mut().unwrap();
                let mut lines = BufReader::new(home.stdout.take().unwrap()).lines().map(Result::unwrap);
                let row = lines.find_map(|s| s.split_once("browser-home=").map(|(_, row)| row.to_owned())).unwrap();
                type Bootstrap = (PathBuf, PathBuf, Vec<u8>, Vec<u8>, Vec<u8>);
                let (journal, lease, schema, section, actor): Bootstrap = serde_json::from_str(&row).unwrap();
                let mut schemas = SchemaBundle::decode(schema.as_slice()).unwrap();
                let id = |name| schemas.types.iter().find(|t| t.name == name).unwrap().id;
                let controller = id(osage_proto::types::CONTROLLER);
                let steps = id("paris.walk_steps/1");
                let pose = id("paris.walk_pose/1");
                for (id, name, message_type, volatile) in [
                    (91, "fixture.decision/1", "fixture.Decision", false),
                    (92, "fixture.sample/1", "fixture.Sample", true),
                ] {
                    assert!(schemas.types.iter().all(|t| t.id != id));
                    schemas.types.push(ComponentType {
                        id,
                        name: name.into(),
                        message_type: message_type.into(),
                        volatile,
                        ..Default::default()
                    });
                }
                let lock = File::open(journal.with_extension("json.transaction.lock")).unwrap();
                let gate = Gate(Mutex::default(), Confirmation::SharedJournal(Approval { journal, lease }));
                assert!(gate.install(grant));
                assert!(gate.observe(&owner[0]));
                let ToGateway::Send { message, .. } = &owner[0] else { panic!("missing entry") };
                // This isolated test assigns a known walker without an issuer.
                let welcome = Welcome {
                    session_id: grant.session,
                    protocol_version: osage_proto::PROTOCOL_VERSION.into(),
                    identity: Some(SessionIdentity {
                        per_world_id: "shadow-walker".into(),
                        level: AssuranceLevel::A1.into(),
                        ..Default::default()
                    }),
                    schemas: Some(schemas),
                    ..Default::default()
                };
                let section = EntityEnter::decode(section.as_slice()).unwrap();
                let mut actor = EntityEnter::decode(actor.as_slice()).unwrap();
                for packet in [
                    Message::Welcome(welcome.clone()),
                    Message::EntityEnter(section.clone()),
                    Message::EntityEnter(actor.clone()),
                ] {
                    sink.send(Frame::binary(ServerMessage { message: Some(packet) }.encode_to_vec())).await.unwrap();
                }
                if let Some(hold_input) = intake {
                    let clock = ClockTrial { tcp, hold_input, delayed, grant, steps, pose, controller };
                    clock.run(sink.reunite(source).unwrap(), input, lines.by_ref()).await;
                    // Keep stdout open through the test harness summary.
                    lines.for_each(drop);
                    assert!(home.wait().unwrap().success());
                    continue;
                }
                let (mut second_sink, mut second_source) = accept(&listener).await.split();
                let index = actor.components.iter().position(|c| c.r#type == controller).unwrap();
                let binding = actor.components.remove(index);
                let next_session = 10;
                for packet in [
                    Message::Welcome(Welcome { session_id: next_session, ..welcome }),
                    Message::EntityEnter(section),
                    Message::EntityEnter(actor),
                ] {
                    second_sink
                        .send(Frame::binary(ServerMessage { message: Some(packet) }.encode_to_vec()))
                        .await
                        .unwrap();
                }
                let (mut gateway, region) = link(tcp);
                let mut router = Router::default();
                let mut rx = open(&mut router, grant.session, true);
                let mut writer = Writer::walking(grant.session, &mut sink);
                assert!(writer.public(&gate, Delivery::automatic(message.clone())).await.is_none());
                let mut incoming = source.next().await;
                let mut second_rx = open(&mut router, next_session, true);
                let mut second_writer = Writer::walking(next_session, &mut second_sink);
                let mut active = grant;
                for tick in 17..=end {
                    if tick == 22 {
                        writeln!(input, "replace").unwrap();
                        let row = lines.next().unwrap();
                        let replacement = serde_json::from_str(row.strip_prefix("browser-replaced=").unwrap()).unwrap();
                        let (next, saved_tick) = decision(&replacement);
                        assert_eq!((next.actor, next.session, next.generation, saved_tick), (grant.actor, 10, 4, 21));
                        assert!(gate.install(next));
                        let leave = owner.last().unwrap().clone();
                        region.to_gateway.send(leave).unwrap();
                        let leave = gateway.from_region.recv().await.unwrap();
                        assert!(gate.observe(&leave));
                        router.deliver(leave);
                        assert!(writer.public(&gate, rx.recv().await.unwrap()).await.is_none());
                        // Withdraw the former controller component after permission loss.
                        let removal = Message::ComponentChanged(osage_proto::v0::ComponentChanged {
                            entity: grant.actor,
                            component: Some(Component { r#type: controller, value: Vec::new() }),
                            removed: true,
                            ..Default::default()
                        });
                        region
                            .to_gateway
                            .send(ToGateway::Send {
                                session: grant.session,
                                message: ServerMessage { message: Some(removal) },
                            })
                            .unwrap();
                        router.deliver(gateway.from_region.recv().await.unwrap());
                        assert!(writer.public(&gate, rx.recv().await.unwrap()).await.is_none());

                        let assigned = Message::ComponentChanged(osage_proto::v0::ComponentChanged {
                            entity: next.actor,
                            component: Some(binding.clone()),
                            ..Default::default()
                        });
                        let decision = Decision {
                            actor: next.actor,
                            session: next.session,
                            epoch: next.generation,
                            home: true,
                            first_tick: saved_tick,
                        };
                        let entry = Message::EntityEnter(EntityEnter {
                            entity: COMPANION + 1,
                            snapshot_tick: Some(saved_tick),
                            components: vec![Component { r#type: AUTHORITY, value: decision.encode_to_vec() }],
                        });
                        for message in [assigned, entry] {
                            region
                                .to_gateway
                                .send(ToGateway::Send {
                                    session: next.session,
                                    message: ServerMessage { message: Some(message) },
                                })
                                .unwrap();
                            let control = gateway.from_region.recv().await.unwrap();
                            let entered = matches!(
                                &control,
                                ToGateway::Send {
                                    message: ServerMessage { message: Some(Message::EntityEnter(_)) },
                                    ..
                                }
                            );
                            if entered {
                                assert!(gate.observe(&control));
                            }
                            router.deliver(control);
                            assert!(second_writer.public(&gate, second_rx.recv().await.unwrap()).await.is_none());
                        }
                        active = next;
                        incoming = second_source.next().await;
                    }
                    let grant = active;
                    let (writer, rx, other, other_rx, source) = if tick < 22 {
                        (&mut writer, &mut rx, &mut second_writer, &mut second_rx, &mut source)
                    } else {
                        (&mut second_writer, &mut second_rx, &mut writer, &mut rx, &mut second_source)
                    };

                    let count = if timed && tick == 21 {
                        24
                    } else if (timed && tick > 21) || tick > 32 {
                        2
                    } else {
                        1
                    };
                    let mut batch = Vec::new();
                    for i in 0..count {
                        if i > 0 {
                            incoming = source.next().await;
                        }
                        let Some(Ok(Frame::Binary(bytes))) = incoming.take() else { panic!("expected WalkSteps") };
                        let Some(msg @ client_message::Message::Intent(_)) =
                            ClientMessage::decode(bytes).unwrap().message
                        else {
                            panic!("expected Intent")
                        };
                        gateway.to_region.send(ToRegion::Client { session: grant.session, message: msg }).unwrap();
                        let ToRegion::Client { session, message: client_message::Message::Intent(intent) } =
                            region.from_gateway.recv_timeout(Duration::from_secs(3)).unwrap()
                        else {
                            panic!("wrong input route")
                        };
                        let sequence = if tick > 32 {
                            33 + 2 * (tick - 33) + i
                        } else if timed && tick >= 21 {
                            if tick == 21 { 9 + i } else { 11 + (tick - 22) * 2 + i }
                        } else if long && tick >= 21 {
                            32
                        } else if tick == 20 || tick == last {
                            2 * (tick - 16)
                        } else {
                            2 * (tick - 15)
                        };
                        assert_eq!((session, intent.entity, intent.sequence), (grant.session, grant.actor, sequence));
                        let command = intent.input.unwrap();
                        assert_eq!(command.r#type, steps);
                        batch.push(command.value);
                    }
                    writeln!(input, "{}", serde_json::json!(batch)).unwrap();
                    let row = lines.next().unwrap();
                    let (binding, version, frame): (serde_json::Value, Vec<u8>, MotionSample) =
                        serde_json::from_str(row.strip_prefix("browser-frame=").unwrap()).unwrap();
                    assert!(decision(&binding) == (grant, tick));
                    assert_eq!((frame.0, frame.1), (tick, pose));
                    let (pending, state) = motion_packet(grant, tick, pose, &frame.2, &frame.3);
                    // ACK timing changes the length of successor retries.
                    // Paris checks every decoded prefix against the saved history.
                    if (timed && tick > 21) || tick > 32 {
                        batch.clear();
                    }
                    trace.push((batch, frame));
                    let public_only = long && (22..32).contains(&tick);
                    if public_only {
                        assert!(pending.is_none() && version.is_empty());
                    } else {
                        assert!(gate.stage_sample(grant, tick, pending));
                    }
                    region.to_gateway.send(ToGateway::Broadcast { message: state }).unwrap();
                    if !public_only {
                        region.to_gateway.send(versioned_verdict(grant, tick, false, Some(version))).unwrap();
                    }
                    router.deliver(gateway.from_region.recv().await.unwrap());
                    assert!(other.public(&gate, other_rx.recv().await.unwrap()).await.is_none());
                    let delivery = rx.recv().await.unwrap();
                    let held = if delayed && ((timed && public_only) || (tick > 32 && tick < end && tick % 4 != 0)) {
                        withheld.push(delivery);
                        None
                    } else {
                        for prior in withheld.drain(..) {
                            assert!(writer.public(&gate, prior).await.is_none());
                        }
                        writer.public(&gate, delivery).await
                    };
                    // Require the browser to advance on public state alone. No
                    // private verdict has been consumed for this tick yet.
                    if tick != 21 && tick != end {
                        incoming = source.next().await;
                        assert!(matches!(incoming, Some(Ok(Frame::Binary(_)))));
                    }
                    if public_only {
                        assert!(held.is_none());
                        continue;
                    }
                    assert_eq!(gate.read_verdict(&mut gateway, grant, Duration::from_secs(3)).await, Ok(true));
                    assert_eq!(held.is_some(), tick != 20 && tick < last);
                    if let Some(value) = held {
                        assert!(gate.verify_journal(grant, tick, || {}).await);
                        if tick == 17 {
                            lock.try_lock().unwrap();
                        }
                        assert_eq!(writer.private(&gate, value).await, tick != 17);
                        if tick == 17 {
                            lock.unlock().unwrap();
                        }
                    }
                }
                for source in [&mut source, &mut second_source] {
                    let Some(Ok(Frame::Binary(bytes))) = source.next().await else { panic!("missing SDK Goodbye") };
                    let Some(client_message::Message::Goodbye(bye)) = ClientMessage::decode(bytes).unwrap().message
                    else {
                        panic!("expected SDK Goodbye")
                    };
                    assert_eq!(bye.reason(), osage_proto::v0::GoodbyeReason::Normal);
                    assert!(matches!(source.next().await, Some(Ok(Frame::Close(_)))));
                }
                let report = serde_json::json!([direction, tcp, delayed, long, timed]);
                if let Some(expected) = &baseline {
                    assert_eq!(expected, &trace);
                } else {
                    baseline = Some(trace);
                }
                writeln!(input, "done").unwrap();
                assert!(home.wait().unwrap().success());
                println!("browser-walk={report}");
                sink.flush().await.unwrap();
                second_sink.flush().await.unwrap();
            }
        }
    }
}

// Use the same WebSocket bootstrap and regional link. The clock closes each
// batch even when no command arrives. The two delays act on opposite legs.
struct ClockTrial {
    tcp: bool,
    hold_input: bool,
    delayed: bool,
    grant: Grant,
    steps: u32,
    pose: u32,
    controller: u32,
}

impl ClockTrial {
    async fn run(
        self,
        mut socket: tokio_tungstenite::WebSocketStream<tokio::net::TcpStream>,
        input: &mut impl Write,
        mut lines: impl Iterator<Item = String>,
    ) {
        let (mut gateway, region) = link(self.tcp);
        let mut batch = Vec::new();
        let mut queued = Vec::new();
        let mut received = 0;
        let mut history = Vec::new();
        let start = tokio::time::Instant::now();
        let mut clock =
            tokio::time::interval_at(start + Duration::from_secs_f64(1. / 30.), Duration::from_secs_f64(1. / 30.));
        loop {
            tokio::select! {
                biased;
                _ = clock.tick() => {}
                frame = socket.next(), if received < 24 => {
                    let Some(Ok(Frame::Binary(bytes))) = frame else { panic!("missing timed input") };
                    let msg = ClientMessage::decode(bytes).unwrap().message.unwrap();
                    gateway.to_region.send(ToRegion::Client { session: self.grant.session, message: msg }).unwrap();
                    let ToRegion::Client { session, message: client_message::Message::Intent(intent) } =
                        region.from_gateway.recv_timeout(Duration::from_secs(3)).unwrap()
                    else { panic!("expected numbered steps") };
                    assert!(intent.sequence > received && intent.sequence <= 24);
                    received = intent.sequence;
                    assert_eq!((session, intent.entity), (self.grant.session, self.grant.actor));
                    let command = intent.input.unwrap();
                    assert_eq!(command.r#type,self.steps);
                    batch.push(command.value);
                    continue;
                }
            }
            let elapsed = start.elapsed().as_micros();
            assert!(elapsed < 5_000_000, "clocked browser input timed out");
            let accepted = if self.hold_input && received < 24 { Vec::new() } else { std::mem::take(&mut batch) };
            writeln!(input, "{}", serde_json::json!(accepted)).unwrap();
            let line = lines.next().unwrap();
            let (tick, tail, applied, pose): (u64, u64, u64, Option<Vec<u8>>) =
                serde_json::from_str(line.strip_prefix("clock-frame=").unwrap()).unwrap();
            assert_eq!(tail, if self.hold_input && received < 24 { 0 } else { received });
            history.push((tick, elapsed, received, tail, applied));
            if let Some(bytes) = pose {
                let (_, message) = motion_packet(self.grant, tick, self.pose, &bytes, &None);
                region.to_gateway.send(ToGateway::Broadcast { message }).unwrap();
                let ToGateway::Broadcast { message } = gateway.from_region.recv().await.unwrap() else {
                    panic!("missing pose")
                };
                queued.push(message);
            }
            if !self.delayed || received == 24 {
                for message in queued.drain(..) {
                    socket.send(Frame::binary(message.encode_to_vec())).await.unwrap();
                }
            }
            if received == 24 {
                break;
            }
        }
        let removal = Message::ComponentChanged(osage_proto::v0::ComponentChanged {
            entity: self.grant.actor,
            component: Some(Component { r#type: self.controller, value: Vec::new() }),
            removed: true,
            ..Default::default()
        });
        socket.send(Frame::binary(ServerMessage { message: Some(removal) }.encode_to_vec())).await.unwrap();
        let Some(Ok(Frame::Binary(bytes))) = socket.next().await else { panic!("missing goodbye") };
        assert!(matches!(ClientMessage::decode(bytes).unwrap().message, Some(client_message::Message::Goodbye(_))));
        assert!(matches!(socket.next().await, Some(Ok(Frame::Close(_)))));
        println!("browser-clock={}", serde_json::json!([self.hold_input, self.delayed, self.tcp, history]));
    }
}

// The page advances the script only after observing each phase on screen.
// This fixture transports the real SDK messages without a regional clock.
pub(in crate::outbox) async fn door_recovery() {
    let listener = tokio::net::TcpListener::bind(("127.0.0.1", 0)).await.unwrap();
    println!("door-port={}", listener.local_addr().unwrap().port());
    std::io::stdout().flush().unwrap();
    let mut lines = std::io::stdin().lock().lines();
    for _ in 0..4 {
        let mut socket = accept(&listener).await;
        loop {
            let line = lines.next().unwrap().unwrap();
            if line == "done" {
                break;
            }
            let bytes: Vec<u8> = serde_json::from_str(&line).unwrap();
            let envelope = ServerMessage::decode(bytes.as_slice()).unwrap();
            socket.send(Frame::binary(envelope.encode_to_vec())).await.unwrap();
        }
        let mut offers = Vec::new();
        loop {
            let Some(Ok(Frame::Binary(bytes))) = socket.next().await else { panic!("missing SDK message") };
            match ClientMessage::decode(bytes).unwrap().message.unwrap() {
                client_message::Message::Intent(intent) => {
                    let command = intent.input.unwrap();
                    assert_eq!((intent.entity, command.r#type), (9, 5));
                    if matches!(intent.sequence, 34 | 58) {
                        offers.push((intent.sequence, command.value));
                    }
                }
                client_message::Message::Goodbye(bye) => {
                    assert_eq!(bye.reason(), osage_proto::v0::GoodbyeReason::Normal);
                    break;
                }
                _ => panic!("unexpected walking message"),
            }
        }
        assert!(matches!(socket.next().await, Some(Ok(Frame::Close(_)))));
        println!("door-offers={}", serde_json::json!(offers));
        std::io::stdout().flush().unwrap();
    }
}
