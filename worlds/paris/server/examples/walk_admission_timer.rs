// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

//! Offline admission timer and encoded size probe. No component is registered or sent.
use anyhow::{Result, ensure};
use osage_sdk::v0::{Component, EntityComponent, StateDatagram};
use osage_server::world::Harness;
use prost::Message;
use serde::Deserialize;
use serde_json::json;
use std::{io, time::Duration};
use tokio::{
    sync::oneshot,
    time::{Instant, sleep_until},
};

#[derive(Deserialize)]
struct Update {
    tick: u64,
    at_us: u64,
    tail: u64,
}

#[derive(Deserialize)]
struct Drain {
    actor: u64,
    restart: u64,
    first_offer_us: u64,
    updates: Vec<Update>,
}

// A private size fixture. Every cumulative update repeats the original time.
#[derive(Clone, PartialEq, Message)]
struct Notice {
    #[prost(uint64, tag = "1")]
    restart: u64,
    #[prost(uint64, tag = "2")]
    tail: u64,
    #[prost(uint64, tag = "3")]
    admitted_us: u64,
}

fn encode(drain: &Drain, update: &Update) -> Result<Vec<u8>> {
    let notice = Notice { restart: drain.restart, tail: update.tail, admitted_us: drain.updates[0].at_us };
    // Price a one-byte placeholder type ID inside an ordinary state envelope.
    let component = Component { r#type: 127, value: notice.encode_to_vec() };
    let state = StateDatagram {
        tick: update.tick,
        server_time_us: update.at_us,
        values: vec![EntityComponent { entity: drain.actor, component: Some(component) }],
    };
    let (mut packets, fallback) = Harness::split_state(&state, 1200);
    ensure!(packets.len() == 1 && fallback.is_empty(), "unexpected state split");
    Ok(packets.remove(0))
}

async fn probe(bytes: &[u8], busy_us: u64, offset_us: u64, deadline_us: u64) -> Result<[u64; 2]> {
    let (tx, rx) = oneshot::channel();
    let copy = bytes.to_vec();
    // Replay the age of the admission when the gateway first offers state.
    let first = Instant::now() - Duration::from_micros(offset_us);
    let timer = tokio::spawn(async move {
        sleep_until(first + Duration::from_micros(deadline_us)).await;
        let _ = tx.send((first.elapsed(), copy));
    });
    // The writer cannot accept another buffer until this deadline.
    if busy_us != 0 {
        sleep_until(first + Duration::from_micros(busy_us)).await;
    }
    let (wake, received) = rx.await?;
    let dispatch = first.elapsed();
    timer.await?;
    ensure!(received == bytes, "copy changed");
    Ok([wake.as_nanos().try_into()?, dispatch.as_nanos().try_into()?])
}

#[tokio::main(flavor = "multi_thread", worker_threads = 2)]
async fn main() -> Result<()> {
    let drains: Vec<Drain> = serde_json::from_reader(io::stdin().lock())?;
    ensure!(!drains.is_empty(), "empty timer input");
    let mut reports = Vec::new();
    for drain in drains {
        ensure!(drain.actor > 0 && drain.restart > 0 && !drain.updates.is_empty(), "invalid drain");
        let packets = drain.updates.iter().map(|u| encode(&drain, u)).collect::<Result<Vec<_>>>()?;
        let mut trials = Vec::new();
        let mut anchored = Vec::new();
        let offset = drain.first_offer_us;
        ensure!(offset <= 1_000_000, "missing first state offer");
        for _ in 0..10 {
            for busy_us in [0, 21_000, 24_000] {
                let [wake_ns, dispatch_ns] = probe(&packets[0], busy_us, 0, 20_000).await?;
                trials.push(json!({"busy_us": busy_us, "wake_ns": wake_ns, "dispatch_ns": dispatch_ns}));
            }
            for deadline_us in [19_000, 20_000, offset + 20_000] {
                let [wake_ns, dispatch_ns] = probe(&packets[0], 0, offset, deadline_us).await?;
                anchored.push(json!({"deadline_us": deadline_us, "wake_ns": wake_ns, "dispatch_ns": dispatch_ns}));
            }
        }
        reports.push(
            json!({"anchored": anchored, "bytes": packets.iter().map(Vec::len).collect::<Vec<_>>(), "trials": trials}),
        );
    }
    println!("{}", serde_json::to_string(&reports)?);
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use osage_sdk::v0::{ServerMessage, server_message};

    #[test]
    fn later_envelope_keeps_original_clock_and_current_tail() {
        let drain = Drain {
            actor: 1037,
            first_offer_us: 10000,
            restart: 5700,
            updates: vec![
                Update { tick: 4392, at_us: 1_797_197_467_967_348, tail: 5720 },
                Update { tick: 4393, at_us: 1_797_197_468_000_681, tail: 5730 },
            ],
        };
        let later = &drain.updates[1];
        let bytes = encode(&drain, later).unwrap();
        let packet = ServerMessage::decode(bytes.as_slice()).unwrap();
        let Some(server_message::Message::State(state)) = packet.message else { panic!() };
        assert_eq!((state.tick, state.server_time_us), (later.tick, later.at_us));
        assert_eq!(state.values[0].entity, drain.actor);
        let value = &state.values[0].component.as_ref().unwrap().value;
        let notice = Notice::decode(value.as_slice()).unwrap();
        assert_eq!((notice.restart, notice.tail, notice.admitted_us), (5700, 5730, drain.updates[0].at_us));
    }
}
