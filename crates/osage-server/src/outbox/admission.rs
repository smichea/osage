// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

//! Offline writer experiment. The timer owns one encoded buffer outside the ordinary queue.
use super::{Outgoing, channel, component, deliver_state};
use osage_proto::v0::{Component, EntityComponent, Goodbye, ServerMessage, StateDatagram, server_message::Message};
use osage_region_link::Delivery;
use prost::Message as _;
use serde_json::{Value, json};
use std::{collections::BTreeMap, time::Duration};
use tokio::time::{Instant as Clock, sleep_until};

const LIMIT_BYTES: usize = 1383;
const COPY: Duration = Duration::from_millis(20);
const LAST: Duration = Duration::from_millis(23);

#[derive(Clone, PartialEq, prost::Message)]
struct Notice {
    #[prost(uint64, tag = "1")]
    restart: u64,
    #[prost(uint64, tag = "2")]
    tail: u64,
    #[prost(uint64, tag = "3")]
    admitted_us: u64,
}

fn notice(actor: u64, tick: u64, first: &Notice) -> StateDatagram {
    let component = Component { r#type: 127, value: first.encode_to_vec() };
    StateDatagram {
        tick,
        server_time_us: first.admitted_us,
        values: vec![EntityComponent { entity: actor, component: Some(component) }],
    }
}

fn packets(state: &StateDatagram) -> Vec<Vec<u8>> {
    let (parts, stream) = crate::webtransport::split_state(state, LIMIT_BYTES);
    assert!(stream.is_empty());
    parts
}

#[derive(Default)]
struct Output {
    ordinary: BTreeMap<u64, (Duration, Vec<Vec<u8>>)>,
    notices: Vec<Vec<u8>>,
    copy: Option<(Duration, Vec<u8>)>,
    reason: &'static str,
}

async fn writer(
    mut rx: Outgoing,
    start: Clock,
    initial: &StateDatagram,
    repeat: bool,
    busy: Duration,
    service: Duration,
) -> Output {
    let mut output = Output::default();
    let mut pending = None;
    let mut armed = false;
    if !busy.is_zero() {
        sleep_until(start + busy).await;
    }
    loop {
        // Drain ready updates and observe closure before committing a due copy.
        let delivery = tokio::select! {
            biased;
            next = rx.recv() => next,
            _ = sleep_until(start + COPY), if pending.is_some() => {
                let elapsed = start.elapsed();
                let bytes = pending.take().unwrap();
                if elapsed <= LAST {
                    output.copy = Some((elapsed, bytes));
                    output.reason = "sent";
                    // Bound the consequences of a writer that waits for the copy.
                    if !service.is_zero() {
                        sleep_until(start + elapsed + service).await;
                    }
                } else {
                    output.reason = "expired";
                }
                continue;
            }
        };
        let Some(delivery) = delivery else {
            if pending.is_some() {
                output.reason = "closed";
            }
            return output;
        };
        let packet = ServerMessage::from(delivery);
        let Some(Message::State(s)) = packet.message else {
            if matches!(packet.message, Some(Message::Goodbye(_))) {
                pending = None;
                armed = true;
                output.reason = "drained";
            }
            continue;
        };
        let mut parts = packets(&s);
        let first = &initial.values[0];
        let key = component(first).unwrap();
        if let Some(value) = s.values.iter().find(|v| component(v) == Some(key)) {
            assert_eq!(s.values.len(), 1);
            assert_eq!(parts.len(), 1);
            let parse = |v: &EntityComponent| Notice::decode(v.component.as_ref().unwrap().value.as_slice()).unwrap();
            let current = parse(value);
            let original = parse(first);
            if current.restart != original.restart || current.tail > original.tail {
                pending = None;
                armed = true;
                output.reason = "superseded";
            } else if repeat && !armed && current == original {
                pending = Some(parts[0].clone());
                armed = true;
            }
            output.notices.append(&mut parts);
        } else {
            assert!(output.ordinary.insert(s.tick, (start.elapsed(), parts)).is_none());
        }
    }
}

fn sample() -> StateDatagram {
    notice(1037, 4392, &Notice { restart: 5700, tail: 5720, admitted_us: 1_797_197_467_967_348 })
}

#[tokio::test]
async fn closure_and_newer_tail_win_over_a_ready_timer() {
    for scoped in [false, true] {
        for reason in ["closed", "drained", "superseded"] {
            let (tx, rx) = channel(scoped);
            let first = sample();
            tx.send(deliver_state(first.clone(), false)).unwrap();
            if reason == "drained" {
                tx.send(Delivery::automatic(ServerMessage { message: Some(Message::Goodbye(Goodbye::default())) }))
                    .unwrap();
            } else if reason == "superseded" {
                let newer =
                    notice(1037, 4393, &Notice { restart: 5700, tail: 5722, admitted_us: first.server_time_us });
                tx.send(deliver_state(newer, false)).unwrap();
            }
            drop(tx);
            let output = writer(rx, Clock::now() - COPY, &first, true, Duration::ZERO, Duration::ZERO).await;
            assert_eq!(output.reason, reason);
            assert!(output.copy.is_none());
        }
    }
}

#[tokio::test]
async fn newer_tail_or_session_drain_cancels_an_armed_copy() {
    for scoped in [false, true] {
        for reason in ["closed", "drained", "superseded"] {
            let (tx, rx) = channel(scoped);
            let first = sample();
            tx.send(deliver_state(first.clone(), false)).unwrap();
            let task = writer(rx, Clock::now() + Duration::from_secs(1), &first, true, Duration::ZERO, Duration::ZERO);
            tokio::pin!(task);
            // Dequeue the initial notice before the second send, even on a scoped queue.
            assert!(futures_util::poll!(&mut task).is_pending());
            match reason {
                "drained" => tx
                    .send(Delivery::automatic(ServerMessage { message: Some(Message::Goodbye(Goodbye::default())) }))
                    .unwrap(),
                "superseded" => {
                    let newer =
                        notice(1037, 4393, &Notice { restart: 5700, tail: 5722, admitted_us: first.server_time_us });
                    tx.send(deliver_state(newer, false)).unwrap();
                }
                _ => {}
            }
            drop(tx);
            let output = task.await;
            assert_eq!(output.notices.len(), if reason == "superseded" { 2 } else { 1 });
            assert_eq!(output.reason, reason);
            assert!(output.copy.is_none());
        }
    }
}

// The recording contains the encoded sizes, not the original component values.
// Use a stable entity per part so the scoped queue can supersede an older tick.
fn ordinary(tick: u64, prepared: u64, sizes: &[usize]) -> StateDatagram {
    let mut state = StateDatagram { tick, server_time_us: prepared, values: Vec::new() };
    for (index, &size) in sizes.iter().enumerate() {
        let entity = 100 + index as u64;
        let mut single = StateDatagram { values: vec![], ..state.clone() };
        let mut value = Component { r#type: 1, value: vec![0; size] };
        single.values.push(EntityComponent { entity, component: Some(value.clone()) });
        let excess = ServerMessage { message: Some(Message::State(single)) }.encoded_len() - size;
        value.value.truncate(size - excess);
        state.values.push(EntityComponent { entity, component: Some(value) });
    }
    assert_eq!(packets(&state).iter().map(Vec::len).collect::<Vec<_>>(), sizes);
    state
}

// Price appending after the ordinary values. Recheck both the split and the
// complete surviving state so a displaced field cannot masquerade as savings.
fn append_cost(batch: &StateDatagram, initial: &StateDatagram) -> usize {
    assert_eq!(batch.tick, initial.tick);
    assert!(batch.server_time_us >= initial.server_time_us);
    let original = packets(batch);
    assert_eq!(original.len(), 2);
    let mut extended = batch.clone();
    extended.values.extend_from_slice(&initial.values);
    let mixed = packets(&extended);
    assert_eq!(mixed.len(), 2);
    assert_eq!(mixed[0], original[0]);
    let decode = |bytes: &[u8]| {
        let Some(Message::State(s)) = ServerMessage::decode(bytes).unwrap().message else { panic!() };
        s
    };
    let mut last = decode(&mixed[1]);
    assert_eq!(last.values.pop().as_ref(), initial.values.first());
    assert_eq!(last, decode(&original[1]));
    mixed[1].len() - original[1].len()
}

#[test]
fn attaching_the_notice_keeps_ordinary_state_and_both_parts() {
    let initial = sample();
    for size in [1378, 1383] {
        let state = ordinary(initial.tick, initial.server_time_us + 5000, &[size, 647]);
        assert_eq!(append_cost(&state, &initial), 26);
    }
}

struct Traffic {
    initial: StateDatagram,
    batches: Vec<(Duration, StateDatagram)>,
}

fn number(v: &Value) -> u64 {
    v.as_u64().expect("unsigned capture field")
}

impl Traffic {
    fn read(visit: &Value) -> Self {
        let drain = &visit["drain"];
        let update = &drain["updates"][0];
        let first = Notice {
            restart: number(&drain["restart"]),
            tail: number(&update["tail"]),
            admitted_us: number(&update["at_us"]),
        };
        let initial = notice(number(&drain["actor"]), number(&update["tick"]), &first);
        assert_eq!(packets(&initial)[0].len() as u64, number(&visit["copy_bytes"]));
        assert!(number(&visit["next_us"]) > LAST.as_micros() as u64);
        let mut batches = Vec::new();
        for row in visit["gateway"]["states"].as_array().unwrap() {
            let time = Duration::from_micros(number(&row["offset_us"]));
            let sizes = row["parts"].as_array().unwrap().iter().map(|n| number(n) as usize).collect::<Vec<_>>();
            batches.push((time, ordinary(number(&row["tick"]), number(&row["prepared_us"]), &sizes)));
        }
        assert!(batches[0].0 < COPY && batches.last().unwrap().0 > LAST);
        Self { initial, batches }
    }

    async fn pair(&self, scoped: bool, busy: Duration, service: Duration) -> Value {
        let (control, baseline) = channel(scoped);
        let (candidate, trial) = channel(scoped);
        let start = Clock::now();
        let feed = async {
            let mut offered = BTreeMap::new();
            for (i, (time, batch)) in self.batches.iter().enumerate() {
                sleep_until(start + *time).await;
                let delivery = deliver_state(batch.clone(), false);
                let mut stamps = Vec::new();
                for tx in [&control, &candidate] {
                    stamps.push(start.elapsed());
                    tx.send(delivery.clone()).unwrap();
                    if i == 0 {
                        tx.send(deliver_state(self.initial.clone(), false)).unwrap();
                    }
                }
                offered.insert(batch.tick, stamps);
            }
            drop((control, candidate));
            offered
        };
        let (offered, base, test) = tokio::join!(
            feed,
            writer(baseline, start, &self.initial, false, busy, Duration::ZERO),
            writer(trial, start, &self.initial, true, busy, service)
        );
        assert_eq!(base.notices, packets(&self.initial));
        assert_eq!(base.notices, test.notices);
        assert!(base.copy.is_none());
        let mut displaced = 0;
        let mut displaced_ticks = Vec::new();
        let mut missing = [0; 2];
        let mut absent = [Vec::new(), Vec::new()];
        let mut delay = Vec::new();
        for (_, batch) in &self.batches {
            let expected = packets(batch);
            let bytes = expected.iter().map(Vec::len).sum::<usize>();
            let mut pair = Vec::new();
            for (i, output) in [&base, &test].iter().enumerate() {
                if let Some((at, parts)) = output.ordinary.get(&batch.tick) {
                    assert_eq!(*parts, expected);
                    pair.push((*at - offered[&batch.tick][i]).as_nanos());
                } else {
                    missing[i] += bytes;
                    absent[i].push(batch.tick);
                }
            }
            if base.ordinary.contains_key(&batch.tick) && !test.ordinary.contains_key(&batch.tick) {
                displaced += bytes;
                displaced_ticks.push(batch.tick);
            }
            if pair.len() == 2 {
                delay.push((batch.tick, pair));
            }
        }
        let copy_ns = test.copy.map(|(at, bytes)| {
            assert_eq!(bytes, test.notices[0]);
            assert!((COPY..=LAST).contains(&at));
            at.as_nanos()
        });
        json!({"scoped": scoped, "busy_ms": busy.as_millis(), "delay_ns": delay, "missing_bytes": missing, "missing_ticks": absent,
               "service_ms": service.as_millis(), "displaced_ticks": displaced_ticks, "displaced_bytes": displaced, "copy_ns": copy_ns, "reason": test.reason})
    }
}

#[tokio::test]
async fn queued_traffic_survives_an_expired_copy() {
    let traffic = Traffic {
        initial: sample(),
        batches: [0, 40]
            .into_iter()
            .map(|ms| (Duration::from_millis(ms), ordinary(4500 + ms, 1_797_197_467_967_400 + ms * 1000, &[1383, 647])))
            .collect(),
    };
    for scoped in [false, true] {
        let row = traffic.pair(scoped, Duration::from_millis(24), Duration::ZERO).await;
        assert!(row["copy_ns"].is_null());
        assert_eq!(row["displaced_bytes"], 0);
    }
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "requires OSAGE_ADMISSION_CAPTURE from check-door-dispatch.py"]
async fn recorded_state_offers() {
    let path = std::env::var("OSAGE_ADMISSION_CAPTURE").unwrap();
    let visits: Vec<Value> = serde_json::from_slice(&std::fs::read(path).unwrap()).unwrap();
    assert!(!visits.is_empty());
    for visit in visits {
        let traffic = Traffic::read(&visit);
        let added = append_cost(&traffic.batches[0].1, &traffic.initial);
        println!("admission-append {}", json!({"trace":visit["trace"],"bytes":added}));
        for scoped in [false, true] {
            for (busy, service) in [(0, 0), (24, 0), (55, 0), (0, 10), (0, 30), (0, 60)] {
                for _ in 0..5 {
                    let result =
                        traffic.pair(scoped, Duration::from_millis(busy), Duration::from_millis(service)).await;
                    println!("admission-outbox {}", json!({"trace":visit["trace"],"result":result}));
                }
            }
        }
    }
}
