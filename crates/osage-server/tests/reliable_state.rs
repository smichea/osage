// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

//! The private region link can request ordered state without a new client message.

use std::{
    net::{TcpListener, TcpStream},
    time::Duration,
};

use osage_region_link::{GatewayEnd, RegionEnd, ToGateway, ToRegion, in_process, network};
use osage_sdk::{
    SessionReceiver, connect_websocket, connect_webtransport, discover, hello,
    v0::{Component, EntityComponent, EntityLeave, Role, ServerMessage, StateDatagram, Tier, server_message::Message},
};
use osage_server::{Config, WebTransportConfig, spawn_gateway};
use tokio::time::timeout;

fn tcp_link() -> (GatewayEnd, RegionEnd) {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let gateway = TcpStream::connect(listener.local_addr().unwrap()).unwrap();
    (network::gateway_end(gateway).unwrap(), network::region_end(listener.accept().unwrap().0).unwrap())
}

fn joined(region: &RegionEnd, floor: bool) -> u64 {
    let ToRegion::Join { session, member } = region.from_gateway.recv_timeout(Duration::from_secs(5)).unwrap() else {
        panic!("expected Join")
    };
    assert_eq!(member.snapshot_tick_floor, floor);
    region.to_gateway.send(ToGateway::Joined { session }).unwrap();
    session
}

fn state(tick: u64) -> StateDatagram {
    StateDatagram {
        tick,
        server_time_us: 123_456,
        values: vec![EntityComponent { entity: 7, component: Some(Component { r#type: 3, value: vec![9, 8] }) }],
    }
}

fn envelope(message: Message) -> ServerMessage {
    ServerMessage { message: Some(message) }
}

async fn next(rx: &mut SessionReceiver) -> Message {
    timeout(Duration::from_secs(5), rx.next_message()).await.unwrap().unwrap().unwrap().message.unwrap()
}

async fn exercise((gateway, region): (GatewayEnd, RegionEnd)) {
    let clients = TcpListener::bind("127.0.0.1:0").unwrap();
    let url = format!("ws://{}", clients.local_addr().unwrap());
    let config = Config {
        webtransport: Some(WebTransportConfig { address: "127.0.0.1:0".parse().unwrap(), certificate: None }),
        ..Config::default()
    };
    region.to_gateway.send(ToGateway::Ready { schemas: Default::default(), tick_hz: 30 }).unwrap();
    spawn_gateway(clients, config, gateway).unwrap();

    let mut legacy = hello("legacy", "0", Role::Observer, Tier::T0Headless);
    legacy.capabilities = None;
    let endpoint = discover(&url).await.unwrap().unwrap();
    let (_, _wt_tx, mut wt) = connect_webtransport(&endpoint, legacy).await.unwrap().split();
    let wt_id = joined(&region, false);
    let modern = hello("modern", "0", Role::Observer, Tier::T0Headless);
    let (_, _ws_tx, mut ws) = connect_websocket(&url, modern).await.unwrap().split();
    let ws_id = joined(&region, true);

    // Different ticks per recipient make an accidental broadcast observable.
    for (id, tick) in [(wt_id, 17), (ws_id, 23)] {
        region.to_gateway.send(ToGateway::SendReliableState { session: id, state: state(tick) }).unwrap();
    }
    let leave = Message::EntityLeave(EntityLeave { entity: 7, ..Default::default() });
    region.to_gateway.send(ToGateway::Broadcast { message: envelope(leave.clone()) }).unwrap();
    for (rx, tick) in [(&mut wt, 17), (&mut ws, 23)] {
        assert_eq!(next(rx).await, Message::State(state(tick)));
        assert_eq!(next(rx).await, leave);
        assert_eq!(rx.datagrams(), 0, "ordered state arrived over the stream");
    }

    // The same sockets still use the public world's ordinary broadcast path.
    region.to_gateway.send(ToGateway::Broadcast { message: envelope(Message::State(state(24))) }).unwrap();
    assert_eq!(next(&mut wt).await, Message::State(state(24)));
    assert_eq!(wt.datagrams(), 1, "automatic state still uses a QUIC datagram");
    assert_eq!(next(&mut ws).await, Message::State(state(24)));
    assert_eq!(ws.datagrams(), 0);
}

#[tokio::test]
async fn addressed_state_uses_both_real_transports_from_a_local_region() {
    exercise(in_process()).await;
}

#[tokio::test]
async fn addressed_state_uses_both_real_transports_from_a_tcp_region() {
    exercise(tcp_link()).await;
}
