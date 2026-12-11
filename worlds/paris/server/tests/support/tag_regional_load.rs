// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

//! Measure two regional Paris gateways with real, independently authenticated players.
use super::{Peer, Role, Trial, course, launch_configured, proto, score, server_message};
use osage_world_paris::tag;
use prost::Message;
use serde_json::{Value, json};
use std::{collections::BTreeSet, fs, time::Duration};
use tokio::time::timeout;

const DISPLAY: &str = "paris.tag_display/1";
const WARMUP: u64 = 12;
const TICKS: u64 = 48;

#[derive(Default)]
struct Traffic {
    reliable: u64,
    state: u64,
    display: u64,
    complete: bool,
}

// The clock stays held until every socket has the frame (or an explicit incomplete marker).
// Counting from one completed frame to the next keeps untimestamped lifecycle traffic on
// the same continuous socket interval. Count State separately even over WebSocket.
async fn frame(peer: &mut Peer, tick: u64, visible_players: usize) -> Traffic {
    let mut traffic = Traffic::default();
    let mut poses = BTreeSet::new();
    let mut marker = None;
    let ty = peer.world.types().id(DISPLAY).unwrap();
    timeout(Duration::from_secs(8), async {
        loop {
            let packet = peer.session.next_message().await.unwrap().expect("live SDK channel");
            let bytes = packet.encoded_len() as u64;
            if matches!(packet.message, Some(server_message::Message::State(_))) {
                traffic.state += bytes;
            } else {
                traffic.reliable += bytes;
            }
            peer.world.apply(&packet);
            let mut observe = |id, c: &osage_sdk::v0::Component| {
                if c.r#type != ty {
                    return;
                }
                let v = proto::TagDisplay::decode(c.value.as_slice()).unwrap();
                if v.tick != tick {
                    return;
                }
                if v.pose.is_some() {
                    assert!(v.complete);
                    poses.insert(id);
                } else {
                    marker = Some(v.complete);
                }
            };
            match packet.message {
                Some(server_message::Message::ComponentChanged(change)) if !change.removed => {
                    let c = change.component.as_ref().unwrap();
                    if c.r#type == ty {
                        traffic.display += bytes;
                    }
                    observe(change.entity, c);
                }
                Some(server_message::Message::EntityEnter(enter)) => {
                    for c in &enter.components {
                        observe(enter.entity, c);
                    }
                }
                _ => {}
            }
            if marker == Some(false) || (marker == Some(true) && poses.len() > visible_players) {
                traffic.complete = marker.unwrap();
                if traffic.complete {
                    let visible = peer
                        .world
                        .entities()
                        .filter(|&id| peer.world.get::<proto::TagPlayer>(id, tag::PLAYER).is_some())
                        .count();
                    assert_eq!(visible, visible_players, "anchored players and unanchored observers");
                    assert_eq!(poses.len(), visible_players + 1, "one global gate");
                }
                break;
            }
        }
    })
    .await
    .unwrap_or_else(|_| {
        panic!(
            "{} tick {tick}, marker {marker:?}, poses {poses:?}, expected {} bodies",
            peer.identity,
            visible_players + 1
        )
    });
    traffic
}

fn distribution(mut data: Vec<u64>) -> Value {
    assert!(!data.is_empty());
    data.sort_unstable();
    let n = data.len();
    let sum: u64 = data.iter().sum();
    json!({
        "n": n,
        "sum": sum,
        "mean": sum as f64 / n as f64,
        "p50": data[n.div_ceil(2) - 1],
        "p95": data[(n * 95).div_ceil(100) - 1],
        "max": data[n - 1],
    })
}

fn update_costs(text: &str, first: u64) -> Value {
    let mut samples = std::collections::BTreeMap::new();
    for line in text.lines().filter(|l| l.contains("shared region update")) {
        let field =
            |name: &str| line.split_whitespace().find_map(|s| s.strip_prefix(name)).unwrap().parse::<u64>().unwrap();
        let tick = field("tick=");
        if (first..first + TICKS).contains(&tick) {
            assert!(samples.insert(tick, field("update_us=")).is_none());
        }
    }
    assert_eq!(samples.len() as u64, TICKS, "exact server-update interval");
    distribution(samples.into_values().collect())
}

async fn population(scoped: bool, players: usize) -> Value {
    let mut site = Trial::with_fixture(|root| crate::fixture_with_grid(root, 224, 20));
    let axis = course(&site);
    let mut sockets = Vec::new();
    let mut regions = Vec::new();
    let mut logs = Vec::new();
    for label in ["A", "B"] {
        let log = site.clock.with_file_name(format!("region-{label}.log"));
        let (mut region, addr) = launch_configured(&site, label, scoped, |cmd| {
            let file = fs::File::create(&log).unwrap();
            cmd.env("RUST_LOG", "osage_server::shared_tick=debug")
                .env("NO_COLOR", "1")
                .stdout(file.try_clone().unwrap())
                .stderr(file);
        });
        for i in 0..=players / 2 {
            let observer = i == players / 2;
            let peer = Peer::connect(
                &mut region,
                addr,
                if observer { Role::Observer } else { Role::Player },
                &format!("load-{label}-{i}"),
            )
            .await;
            sockets.push((peer, observer, label));
        }
        regions.push(region);
        logs.push(log);
    }
    let visible = |observer: bool| if observer && scoped { 0 } else { players };
    // Admission and both incarnations' first captures precede the measured interval.
    let mut warm = false;
    for _ in 0..WARMUP {
        site.release();
        warm = true;
        for (peer, observer, _) in &mut sockets {
            warm &= frame(peer, site.tick, visible(*observer)).await.complete;
        }
    }
    assert!(warm, "complete regional admission");
    let stride = proto::Stroll { forward: -axis.y * 0.3, right: axis.x * 0.3, heading: 0., run: true };
    let mut ids = BTreeSet::new();
    for (peer, observer, _) in &mut sockets {
        if !*observer {
            let id = peer.actor(&peer.identity);
            assert!(ids.insert(id), "one body per authenticated player");
            assert_eq!(score(peer, id).times_tagged, 0);
            peer.steps(id, 1, &[stride; 24]).await;
        }
    }
    assert_eq!(ids.len(), players);
    let first = site.tick + 1;
    // Two substeps per released tick. Refill while four ticks of inputs remain.
    let mut next_step = 25;
    let mut samples: Vec<Vec<Traffic>> = sockets.iter().map(|_| Vec::new()).collect();
    for t in 0..TICKS {
        if t > 0 && t % 8 == 0 {
            for (peer, observer, _) in &mut sockets {
                if !*observer {
                    peer.queue_steps(peer.actor(&peer.identity), next_step, &[stride; 16]).await;
                }
            }
            next_step += 16;
        }
        site.release();
        for ((peer, observer, _), row) in sockets.iter_mut().zip(&mut samples) {
            row.push(frame(peer, site.tick, visible(*observer)).await);
        }
    }
    // Release a further update to flush final timing/pose messages out of the measured interval.
    site.release();
    for (peer, observer, _) in &mut sockets {
        frame(peer, site.tick, visible(*observer)).await;
        if !*observer {
            peer.at(site.tick).await;
            let id = peer.actor(&peer.identity);
            assert!(peer.pose(id).0.applied >= 2 * TICKS, "each participant's numbered inputs were executed");
            assert_eq!(score(peer, id).times_tagged, 0);
        }
    }
    let per_socket: Vec<_> = sockets
        .iter()
        .zip(&samples)
        .map(|((_, observer, region), row)| {
            json!({
                "region": region,
                "role": if *observer { "observer" } else { "player" },
                "expected_visible_players": visible(*observer),
                "complete_frames": row.iter().filter(|t| t.complete).count(),
                "reliable_bytes": distribution(row.iter().map(|t| t.reliable).collect()),
                "display_change_bytes": distribution(row.iter().map(|t| t.display).collect()),
                "state_bytes": distribution(row.iter().map(|t| t.state).collect()),
            })
        })
        .collect();
    let per_tick = |f: fn(&Traffic) -> u64| {
        distribution((0..TICKS as usize).map(|t| samples.iter().map(|s| f(&s[t])).sum()).collect())
    };
    assert!(regions.iter_mut().all(|r| r.0.try_wait().unwrap().is_none()));
    json!({"scope":if scoped{"scoped"}else{"public"}, "players":players,"observers":2,
           "first_tick":first,"ticks":TICKS,"manifest":site.manifest.file_stem().unwrap().to_str().unwrap(),
           "server_update_us":{"A":update_costs(&fs::read_to_string(&logs[0]).unwrap(),first),
                                "B":update_costs(&fs::read_to_string(&logs[1]).unwrap(),first)},
           "all_reliable_bytes_per_tick":per_tick(|t|t.reliable),
           "all_state_bytes_per_tick":per_tick(|t|t.state),"sockets":per_socket})
}

#[tokio::test]
#[ignore = "explicit two-server, four-cell sporting load measurement"]
async fn sdk_player_density_and_replication_cost() {
    let mut cells = Vec::new();
    for scoped in [false, true] {
        for players in [2, 8] {
            let cell = population(scoped, players).await;
            eprintln!(
                "{} · {} players: {} reliable B/tick",
                cell["scope"], players, cell["all_reliable_bytes_per_tick"]["mean"]
            );
            cells.push(cell);
        }
    }
    let report = json!({"version":1,"transport":"WebSocket loopback; protobuf envelope bytes","cells":cells});
    if let Some(path) = std::env::var_os("OSAGE_REGIONAL_LOAD_REPORT") {
        fs::write(path, serde_json::to_vec_pretty(&report).unwrap()).unwrap();
    }
    println!("{report}");
}
