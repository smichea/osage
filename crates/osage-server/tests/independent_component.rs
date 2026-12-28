// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

use std::{net::TcpListener, time::Duration};

use osage_proto::{
    framing::frame,
    v0::{
        self, ClientMessage, Component, ComponentChanged, ComponentType, EntityEnter, EntityLeave,
        IndependentComponent, Role, SchemaBundle, ServerMessage, Tier, client_message, server_message::Message,
    },
};
use osage_region_link::{RegionEnd, ToGateway, ToRegion, in_process};
use osage_sdk::{connect_websocket, connect_webtransport, discover, hello};
use osage_server::{Config, WebTransportConfig, spawn_gateway};
use prost::Message as _;
use tokio::time::timeout;
use wtransport::{ClientConfig, Endpoint, RecvStream, tls::Sha256Digest};

async fn read<M: prost::Message + Default>(stream: &mut RecvStream) -> M {
    let mut length = 0usize;
    for shift in (0..28).step_by(7) {
        let mut byte = [0];
        stream.read_exact(&mut byte).await.unwrap();
        length |= usize::from(byte[0] & 127) << shift;
        if byte[0] < 128 {
            assert!(length <= 4 << 20);
            let mut bytes = vec![0; length];
            stream.read_exact(&mut bytes).await.unwrap();
            return M::decode(bytes.as_slice()).unwrap();
        }
    }
    panic!("invalid frame length")
}

fn joined(region: &RegionEnd) -> u64 {
    let ToRegion::Join { session, .. } = region.from_gateway.recv_timeout(Duration::from_secs(3)).unwrap() else {
        panic!("expected a join")
    };
    region.to_gateway.send(ToGateway::Joined { session }).unwrap();
    session
}

#[tokio::test(flavor = "multi_thread")]
async fn independent_changes_follow_their_admission_with_a_simultaneous_legacy_reader() {
    timeout(Duration::from_secs(12), exercise()).await.unwrap();
}

async fn exercise() {
    let (gateway, region) = in_process();
    let listen = TcpListener::bind("127.0.0.1:0").unwrap();
    let url = format!("ws://{}", listen.local_addr().unwrap());
    let config = Config {
        projected_transform_source: Some("example.score"),
        webtransport: Some(WebTransportConfig { address: "127.0.0.1:0".parse().unwrap(), certificate: None }),
        ..Default::default()
    };
    let schemas = SchemaBundle {
        types: vec![
            ComponentType { id: 1, name: osage_sdk::types::TRANSFORM.into(), volatile: true, ..Default::default() },
            ComponentType { id: 7, name: "example.score".into(), ..Default::default() },
            ComponentType { id: 8, name: "example.position".into(), volatile: true, ..Default::default() },
        ],
        ..Default::default()
    };
    region.to_gateway.send(ToGateway::Ready { schemas, tick_hz: 30 }).unwrap();
    spawn_gateway(listen, config, gateway).unwrap();
    let endpoint = discover(&url).await.unwrap().unwrap();
    let plain = hello("test", "1", Role::Observer, Tier::T0Headless);
    let mut legacy = connect_webtransport(&endpoint, plain.clone()).await.unwrap();
    assert!(legacy.welcome().independent_components.is_empty());
    joined(&region);

    let mut offered = plain.clone();
    let caps = offered.capabilities.as_mut().unwrap();
    caps.independent_components = vec!["example.score".into(), "example.position".into(), "absent".into()];
    caps.suffix_components = vec!["example.score".into()];
    caps.projected_transform_source = "example.score".into();
    let ws = connect_websocket(&url, offered.clone()).await.unwrap();
    assert!(ws.welcome().independent_components.is_empty());
    assert_eq!(ws.welcome().suffix_components, [7]);
    assert_eq!(ws.welcome().projected_transform_source, 0);
    joined(&region);

    let cfg = ClientConfig::builder()
        .with_bind_default()
        .with_server_certificate_hashes(endpoint.certificate_hashes.iter().map(|h| Sha256Digest::new(*h)))
        .build();
    let client = Endpoint::client(cfg).unwrap();
    let conn = client.connect(&endpoint.url).await.unwrap();
    let (mut send, mut main) = conn.open_bi().await.unwrap().await.unwrap();
    send.write_all(&frame(&ClientMessage { message: Some(client_message::Message::Hello(offered)) })).await.unwrap();
    let Some(Message::Welcome(w)) = read::<ServerMessage>(&mut main).await.message else { panic!("expected Welcome") };
    assert_eq!(w.independent_components, [7]);
    assert!(w.suffix_components.is_empty());
    assert_eq!(w.projected_transform_source, 0);
    assert_eq!(w.session_id, joined(&region));
    // A third reader on the same gateway receives a reliable projection and a
    // separate QUIC datagram. The absolute and independent readers retain their lanes.
    let mut projection_hello = plain;
    projection_hello.capabilities.as_mut().unwrap().projected_transform_source = "example.score".into();
    let mut projected = connect_webtransport(&endpoint, projection_hello).await.unwrap();
    let session = joined(&region);
    assert_eq!(projected.welcome().projected_transform_source, 7);
    let mut world = osage_sdk::World::new(projected.welcome());
    let pose = osage_proto::components::Transform {
        translation: Some(osage_proto::math::Vec3 { x: 3., ..Default::default() }),
        rotation: Some(osage_proto::math::Quat { w: 1., ..Default::default() }),
        scale: Some(osage_proto::math::Vec3 { x: 1., y: 1., z: 1. }),
    };
    let send = |message| {
        region.to_gateway.send(ToGateway::Send { session, message: ServerMessage { message: Some(message) } }).unwrap()
    };
    send(Message::EntityEnter(EntityEnter { entity: 9, snapshot_tick: Some(12), ..Default::default() }));
    world.apply(&projected.next_message().await.unwrap().unwrap());
    let sample = osage_proto::components::TimedTransform { tick: 13, complete: true, pose: Some(pose) };
    send(Message::ComponentChanged(ComponentChanged {
        entity: 9,
        component: Some(Component { r#type: 7, value: sample.encode_to_vec() }),
        projects_transform: true,
        removed: false,
    }));
    send(Message::State(v0::StateDatagram {
        tick: 13,
        values: vec![v0::EntityComponent {
            entity: 9,
            component: Some(Component { r#type: 1, value: pose.encode_to_vec() }),
        }],
        ..Default::default()
    }));
    let mut marked = false;
    let mut clock = false;
    for _ in 0..2 {
        let msg = projected.next_message().await.unwrap().unwrap();
        world.apply(&msg);
        match msg.message.unwrap() {
            Message::ComponentChanged(changed) => {
                assert!(changed.projects_transform);
                marked = true;
            }
            Message::State(state) => {
                assert_eq!(state.tick, 13);
                assert!(state.values.is_empty());
                clock = true;
            }
            other => panic!("unexpected delivery {other:?}"),
        }
    }
    assert!(marked && clock);
    assert_eq!(world.get::<osage_proto::components::Transform>(9, osage_sdk::types::TRANSFORM), Some(pose));
    let snapshot = |value| {
        Message::EntityEnter(EntityEnter {
            entity: 33,
            components: vec![Component { r#type: 7, value: vec![value] }],
            ..Default::default()
        })
    };
    let change = |value| {
        Message::ComponentChanged(ComponentChanged {
            entity: 33,
            component: Some(Component { r#type: 7, value: vec![value] }),
            removed: false,
            projects_transform: false,
        })
    };
    let leave = Message::EntityLeave(EntityLeave { entity: 33, reason: 1 });
    let sequence = [snapshot(2), change(3), leave.clone(), change(99), snapshot(10), change(11), leave.clone()];
    for msg in &sequence {
        region.to_gateway.send(ToGateway::Broadcast { message: ServerMessage { message: Some(msg.clone()) } }).unwrap();
    }
    for msg in &sequence {
        assert_eq!(legacy.next_message().await.unwrap().unwrap().message.as_ref(), Some(msg));
    }
    for msg in [snapshot(2), leave.clone(), snapshot(10), leave] {
        assert_eq!(read::<ServerMessage>(&mut main).await.message, Some(msg));
    }
    let mut side = conn.accept_uni().await.unwrap();
    for (enter, seq, value) in [(1, 1, 3), (2, 2, 11)] {
        let received: IndependentComponent = read(&mut side).await;
        assert_eq!((received.enter, received.sequence), (enter, seq));
        assert_eq!(received.change.map(v0::server_message::Message::ComponentChanged), Some(change(value)));
    }
}

#[tokio::test]
async fn the_rust_sdk_refuses_an_independent_lane_announced_on_websocket() {
    use futures_util::{SinkExt as _, StreamExt as _};
    use tokio_tungstenite::{accept_async, tungstenite::Message as WsMessage};

    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let url = format!("ws://{}", listener.local_addr().unwrap());
    let peer = tokio::spawn(async move {
        let mut socket = accept_async(listener.accept().await.unwrap().0).await.unwrap();
        assert!(matches!(socket.next().await.unwrap().unwrap(), WsMessage::Binary(_)));
        let packet = ServerMessage {
            message: Some(Message::Welcome(v0::Welcome { independent_components: vec![7], ..Default::default() })),
        };
        socket.send(WsMessage::Binary(packet.encode_to_vec().into())).await.unwrap();
    });
    let result = connect_websocket(&url, hello("test", "1", Role::Observer, Tier::T0Headless)).await;
    assert!(result.err().expect("unsupported independent stream").to_string().contains("independent"));
    peer.await.unwrap();
}
