// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

//! Experimental loopback only. Bounded windows of outstanding States, no transport extensions.
use super::{Message, Packing, Prepared, ServerMessage, Slots, StateDatagram, codec, frame, hex, packet, replay};
use osage_proto::framing::FrameReader;
use prost::Message as _;
use serde_json::{Value, json};
use std::collections::HashSet;
use std::time::{Duration, Instant};
use wtransport::{ClientConfig, Endpoint, Identity, ServerConfig};

#[derive(Clone, Copy, PartialEq)]
pub(super) enum Schedule {
    Single,
    Batch,
    Interleaved,
    Continuous,
    Yield,
    Unsplit,
    Ordinary,
    PackedAfter,
    PackedThree,
    PackedFull,
}

// Restricted to fixtures with one transform per entity and no stream fallback.
// The previous tail is the last packet actually scheduled, across windows.
fn least_overlap(packets: &[Vec<u8>], ty: u32, tail: &mut HashSet<u64>) -> Vec<usize> {
    let mut seen = HashSet::new();
    let groups: Vec<Vec<u64>> = packets
        .iter()
        .map(|bytes| {
            let raw = codec::decode(bytes, ty).unwrap();
            let msg = ServerMessage::decode(raw.as_slice()).unwrap();
            let Some(Message::State(state)) = msg.message else { panic!("expected State") };
            state
                .values
                .into_iter()
                .map(|v| {
                    assert_eq!(v.component.unwrap().r#type, ty);
                    assert!(seen.insert(v.entity), "duplicate transform");
                    v.entity
                })
                .collect()
        })
        .collect();
    let first =
        groups.iter().enumerate().min_by_key(|(_, ids)| ids.iter().filter(|id| tail.contains(*id)).count()).unwrap().0;
    let mut order: Vec<_> = (0..packets.len()).collect();
    order[..=first].rotate_right(1);
    tail.clear();
    tail.extend(&groups[*order.last().unwrap()]);
    order
}

pub(super) fn run(
    states: &[StateDatagram],
    ty: u32,
    limits: &[usize],
    schedule: Schedule,
    overlap: bool,
) -> Vec<Vec<Value>> {
    tokio::runtime::Builder::new_current_thread().enable_all().build().unwrap().block_on(async {
        let mut rows = vec![vec![]; states.len()];
        for &limit in limits {
            tokio::time::timeout(Duration::from_secs(60), session(states, ty, limit, &mut rows, schedule, overlap))
                .await
                .expect("loopback timed out before all expected packets arrived");
        }
        rows
    })
}

async fn session(
    states: &[StateDatagram],
    ty: u32,
    limit: usize,
    rows: &mut [Vec<Value>],
    schedule: Schedule,
    overlap: bool,
) {
    let window = if schedule == Schedule::Single { 1 } else { 8 };
    let baseline = matches!(
        schedule,
        Schedule::Unsplit | Schedule::Ordinary | Schedule::PackedAfter | Schedule::PackedThree | Schedule::PackedFull
    );
    let concurrent = baseline || matches!(schedule, Schedule::Continuous | Schedule::Yield);
    let identity = Identity::self_signed(["127.0.0.1"]).unwrap();
    let fingerprint = identity.certificate_chain().as_slice()[0].hash();
    let server = Endpoint::server(
        ServerConfig::builder().with_bind_address("127.0.0.1:0".parse().unwrap()).with_identity(identity).build(),
    )
    .unwrap();
    let client = Endpoint::client(
        ClientConfig::builder()
            .with_bind_address("127.0.0.1:0".parse().unwrap())
            .with_server_certificate_hashes([fingerprint])
            .build(),
    )
    .unwrap();
    let url = format!("https://{}", server.local_addr().unwrap());
    let (host, peer) =
        tokio::join!(async { server.accept().await.await.unwrap().accept().await.unwrap() }, client.connect(&url));
    let peer = peer.unwrap();
    assert!(host.max_datagram_size().unwrap() >= limit);
    let mut tx = host.open_uni().await.unwrap().await.unwrap();
    let mut rx = None;
    let mut history = Slots::new();
    let mut control = Slots::new();
    let cap = if schedule == Schedule::PackedFull { usize::MAX } else { 3 };
    let policy = Packing { cap, suffix: false, cached: false };
    let mut tail_ids = HashSet::new();
    for (batch, states) in states.chunks(window).enumerate() {
        let base = batch * window;
        let mut outgoing = vec![vec![]; states.len()];
        let started = std::cell::Cell::new(0);
        let mut at_delivery = vec![];
        let mut pending = vec![];
        let mut reliable = vec![];
        let mut stream = vec![];
        let mut writes = 0usize;
        let mut datagrams = vec![];
        let mut received = vec![None; states.len()];
        let mut orders = vec![Vec::<i64>::new(); states.len()];
        let mut reads = vec![];
        let mut order = vec![];
        for (i, state) in states.iter().enumerate() {
            if matches!(schedule, Schedule::Unsplit | Schedule::Ordinary | Schedule::PackedAfter) {
                let (mut packets, large) = if schedule == Schedule::Unsplit {
                    let bytes = ServerMessage { message: Some(Message::State(state.clone())) }.encode_to_vec();
                    assert!(bytes.len() <= limit, "unsplit control exceeds the datagram budget");
                    (vec![bytes], vec![])
                } else {
                    packet::split_state(state, limit)
                };
                // Keep exactly the ordinary loss groups, including the reliable
                // remainder. Compress only the completed datagrams.
                if schedule == Schedule::PackedAfter {
                    for packet in &mut packets {
                        *packet = codec::encode(packet, ty);
                    }
                }
                datagrams.push(vec![None; packets.len()]);
                for (j, bytes) in packets.iter().enumerate() {
                    assert!(bytes.len() <= limit);
                    pending.push((i, j, hex(bytes)));
                }
                outgoing[i] = packets;
                if let Some(msg) = packet::fallback(state, large, vec![]) {
                    let bytes = frame(&msg);
                    reliable.push((i, bytes.len()));
                    stream.extend(bytes);
                }
                continue;
            }
            let inject = !baseline && (base + i).is_multiple_of(17);
            let expected = replay(state, ty, limit, inject, Some(policy), Some(&mut control));
            let plan = Prepared::new(state, ty, limit, cap, &history);
            let rest = plan.send(state, ty, limit, &mut history, |j, wire| {
                if inject && j.is_multiple_of(2) {
                    return false;
                }
                if concurrent {
                    outgoing[i].push(wire.to_vec());
                } else {
                    host.send_datagram(wire).expect("unexpected local datagram failure");
                }
                true
            });
            assert_eq!(history, control);
            let parts = expected[0].as_array().unwrap();
            datagrams.push(vec![None; parts.len()]);
            for (j, p) in parts.iter().enumerate() {
                pending.push((i, j, p.as_str().unwrap().to_owned()));
            }
            if let Some(msg) = rest {
                let bytes = frame(&msg);
                assert_eq!(hex(&bytes), expected[1]);
                reliable.push((i, bytes.len()));
                if schedule == Schedule::Interleaved {
                    // Submit this remainder before the next State's datagrams.
                    // No receiver barrier or extra pacing between States.
                    tx.write_all(&bytes).await.unwrap();
                    writes += 1;
                }
                stream.extend(bytes);
            } else {
                assert!(expected[1].is_null());
            }
        }
        let mut submitted = vec![];
        if overlap {
            assert!(reliable.is_empty());
            for packets in &outgoing {
                submitted.push(least_overlap(packets, ty, &mut tail_ids));
            }
        }
        // Exclude packet preparation, session setup and receipt serialization.
        let mut first_ns = None;
        let mut submitted_ns = 0;
        let start = Instant::now();
        let send = async {
            if concurrent {
                // Submit the prepared bytes in State order, including one
                // write per remainder. Only Yield adds a scheduling point.
                let mut frames = reliable.iter().copied().peekable();
                let mut offset = 0;
                for (i, packets) in outgoing.iter().enumerate() {
                    started.set(i + 1);
                    for (j, original) in packets.iter().enumerate() {
                        let wire = if overlap { &packets[submitted[i][j]] } else { original };
                        host.send_datagram(wire.as_slice()).expect("unexpected local datagram failure");
                    }
                    if let Some((_, len)) = frames.next_if(|&(index, _)| index == i) {
                        tx.write_all(&stream[offset..offset + len]).await.unwrap();
                        offset += len;
                        writes += 1;
                    }
                    if schedule == Schedule::Yield && i + 1 < states.len() {
                        tokio::task::yield_now().await;
                    }
                }
                submitted_ns = start.elapsed().as_nanos();
                assert_eq!(offset, stream.len());
            } else if schedule != Schedule::Interleaved && !stream.is_empty() {
                tx.write_all(&stream).await.unwrap();
                writes += 1;
            }
        };
        let receive = async {
            let mut reader = FrameReader::default();
            let mut buf = [0u8; 509];
            let mut next = 0;
            let mut buffered = vec![];
            while !pending.is_empty() || next < reliable.len() {
                let before_select = order.len();
                tokio::select! {
                    packet = peer.receive_datagram(), if !pending.is_empty() => {
                        let bytes = packet.unwrap().payload();
                        assert!(bytes.len() <= limit && codec::decode(&bytes,ty).is_some());
                        let data = hex(&bytes);
                        let pos = pending.iter().position(|(_,_,p)| *p == data).expect("unexpected datagram");
                        let (i,j,_) = pending.remove(pos);
                        datagrams[i][j] = Some(data);
                        orders[i].push(j as i64);
                        order.push((i,j as i64));
                    }
                    chunk = async {
                        if rx.is_none() { rx = Some(peer.accept_uni().await.unwrap()); }
                        let size = if window == 1 {97} else {buf.len()};
                        rx.as_mut().unwrap().read(&mut buf[..size]).await.unwrap()
                    }, if next < reliable.len() => {
                        let n = chunk.expect("premature end of stream");
                        buffered.extend_from_slice(&buf[..n]);
                        reader.push(&buf[..n]);
                        let before = next;
                        while let Some(payload) = reader.next_frame().unwrap() {
                            let (i,len) = reliable[next];
                            assert_eq!(super::wrapped(payload.len())-1,len);
                            received[i] = Some(hex(&buffered.drain(..len).collect::<Vec<_>>()));
                            orders[i].push(-1);
                            order.push((i,-1));
                            next += 1;
                        }
                        reads.push((n,next-before));
                    }
                }
                if concurrent {
                    if first_ns.is_none() && !order.is_empty() {
                        first_ns = Some(start.elapsed().as_nanos());
                    }
                    at_delivery.resize(order.len(), started.get());
                    assert!(order[before_select..].iter().all(|&(i, _)| i < started.get()));
                }
            }
            assert!(buffered.is_empty());
        };
        tokio::join!(send, receive);
        let drain_ns = start.elapsed().as_nanos();
        let mut offset = 0;
        for (i, len) in reliable {
            assert_eq!(received[i].as_ref().unwrap(), &hex(&stream[offset..offset + len]));
            offset += len;
        }
        for i in 0..states.len() {
            let mut row = json!([datagrams[i], received[i], orders[i]]);
            if window > 1 && i + 1 == states.len() {
                let mut receipt = json!({"order":order,"reads":reads,"writes":writes});
                if concurrent {
                    receipt["started"] = json!(at_delivery);
                    if overlap {
                        receipt["submissionOrder"] = json!(submitted);
                    }
                    receipt["timingNs"] = json!({
                        "first":first_ns.expect("no complete message in window"),
                        "submitted":submitted_ns,
                        "drain":drain_ns
                    });
                }
                row.as_array_mut().unwrap().push(receipt);
            }
            rows[base + i].push(row);
        }
    }
    let (finished, tail) = tokio::join!(tx.finish(), async {
        let mut stream = match rx {
            Some(rx) => rx,
            None => peer.accept_uni().await.unwrap(),
        };
        stream.read(&mut [0; 1]).await.unwrap()
    });
    finished.unwrap();
    assert!(tail.is_none());
}
