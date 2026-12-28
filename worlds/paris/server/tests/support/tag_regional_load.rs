// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

//! Measure two regional Paris gateways with real, independently authenticated players.
use super::{Peer, Role, Trial, course, launch_configured, proto, score, server_message};
use osage_sdk::{TypeTable, v0::ServerMessage};
use osage_world_paris::{tag, types};
#[path = "tag_regional_bytes.rs"]
mod bytes;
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

struct SocketSample {
    first: u64,
    actor: Option<u64>,
    rotations: BTreeSet<[u32; 4]>,
    deltas: usize,
    corpus: Option<Vec<u8>>,
    state_corpus: Option<Vec<u8>>,
    seed_messages: usize,
    rows: Vec<Traffic>,
    attribution: bytes::Attribution,
}

impl SocketSample {
    fn new(first: u64, actor: Option<u64>, capture: bool, capture_state: bool) -> Self {
        Self {
            first,
            actor,
            rotations: BTreeSet::new(),
            deltas: 0,
            corpus: capture.then(Vec::new),
            state_corpus: capture_state.then(Vec::new),
            seed_messages: 0,
            rows: (0..TICKS).map(|_| Traffic::default()).collect(),
            attribution: Default::default(),
        }
    }

    fn receive(&mut self, read_tick: u64, table: &TypeTable, packet: &ServerMessage, wire: usize) {
        let stamp = match packet.message.as_ref() {
            Some(server_message::Message::State(s)) => s.tick,
            _ => read_tick,
        };
        let Some(row) = stamp.checked_sub(self.first).and_then(|i| self.rows.get_mut(usize::try_from(i).ok()?)) else {
            return;
        };
        self.attribution.record(table, packet, wire);
        if let Some(bytes) = &mut self.corpus
            && !matches!(packet.message, Some(server_message::Message::State(_)))
        {
            packet.encode_length_delimited(bytes).unwrap();
            self.seed_messages += usize::from(stamp == self.first);
        }
        if matches!(packet.message, Some(server_message::Message::ComponentSuffix(_))) {
            self.deltas += 1;
            row.display += wire as u64;
        }
        match packet.message.as_ref() {
            Some(server_message::Message::State(s)) => {
                if let Some(bytes) = &mut self.state_corpus {
                    packet.encode_length_delimited(bytes).unwrap();
                }
                row.state += wire as u64;
                let transform = table.id(osage_sdk::types::TRANSFORM);
                for v in s.values.iter().filter(|v| Some(v.entity) == self.actor) {
                    if let Some(c) = v.component.as_ref().filter(|c| Some(c.r#type) == transform) {
                        let t = osage_sdk::components::Transform::decode(c.value.as_slice()).unwrap();
                        let q = t.rotation.unwrap();
                        self.rotations.insert([q.x, q.y, q.z, q.w].map(f32::to_bits));
                    }
                }
            }
            change => {
                row.reliable += wire as u64;
                if let Some(server_message::Message::ComponentChanged(c)) = change
                    && !c.removed
                    && c.component.as_ref().is_some_and(|c| Some(c.r#type) == table.id(DISPLAY))
                {
                    row.display += wire as u64;
                }
            }
        }
    }
}

// The clock stays held until every socket has the frame (or an explicit incomplete marker).
// Counting from one completed frame to the next keeps untimestamped lifecycle traffic on
// the same continuous socket interval. Count State separately even over WebSocket.
async fn frame(peer: &mut Peer, tick: u64, visible_players: usize, mut sample: Option<&mut SocketSample>) -> bool {
    let mut poses = BTreeSet::new();
    let mut marker = None;
    let ty = peer.world.types().id(DISPLAY).unwrap();
    timeout(Duration::from_secs(8), async {
        loop {
            let (packet, _) = peer
                .session
                .next_message_observed(|packet, wire| {
                    if let Some(sample) = sample.as_deref_mut() {
                        sample.receive(tick, peer.world.types(), packet, wire);
                    }
                })
                .await
                .unwrap()
                .expect("live SDK channel");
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
                if marker == Some(true) {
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
    marker.unwrap()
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

fn heading(step: u64, turns: bool) -> f32 {
    if turns { [0., 0.93, -0.47][((step - 1) / 16 % 3) as usize] } else { 0. }
}

// Keep the world-space walk direction while turning the body every eight ticks.
fn commands(axis: super::Vec2, first: u64, count: u64, turns: bool) -> Vec<proto::Stroll> {
    (first..first + count)
        .map(|step| {
            let heading = heading(step, turns);
            let (sin, cos) = heading.sin_cos();
            proto::Stroll {
                forward: 0.3 * axis.dot(super::Vec2::new(-sin, -cos)),
                right: 0.3 * axis.dot(super::Vec2::new(cos, -sin)),
                heading,
                run: true,
            }
        })
        .collect()
}

// Copy the gateway's unchanged pre-filter envelope for this exact recipient and
// bounded interval. The log is opt-in and each copied envelope checks its tick.
fn reference_state(log: &str, session: u64, first: u64, file: &std::path::Path) -> Value {
    let last = first + TICKS - 1;
    let mut bytes = Vec::new();
    let mut frames = 0;
    for line in log.lines().filter(|line| line.contains("osage_state_selection")) {
        let field = |name| line.split_whitespace().find_map(|s| s.strip_prefix(name)).unwrap();
        if field("session=").parse::<u64>().unwrap() != session {
            continue;
        }
        let tick = field("tick=").parse::<u64>().unwrap();
        if !(first..=last).contains(&tick) {
            continue;
        }
        let hex = field("frame=");
        let (pairs, remainder) = hex.as_bytes().as_chunks::<2>();
        assert!(remainder.is_empty());
        let framed = pairs
            .iter()
            .map(|pair| u8::from_str_radix(std::str::from_utf8(pair).unwrap(), 16).unwrap())
            .collect::<Vec<_>>();
        assert_eq!(hex.len(), framed.len() * 2);
        let packet = ServerMessage::decode_length_delimited(&framed[..]).unwrap();
        assert!(matches!(packet.message,Some(server_message::Message::State(s)) if s.tick==tick));
        bytes.extend(framed);
        frames += 1;
    }
    let mut out = fs::File::create_new(file).unwrap();
    std::io::Write::write_all(&mut out, &bytes).unwrap();
    json!({"file":file.file_name().unwrap().to_str().unwrap(), "session":session, "first_tick":first,"last_tick":last,
        "framed_bytes":bytes.len(),"frames":frames})
}

async fn population(scoped: bool, players: usize, turns: bool, encoding: &str, projection: &str) -> Value {
    let mut site = Trial::with_fixture(|root| crate::fixture_with_grid(root, 224, 20));
    let axis = course(&site);
    let mut sockets = Vec::new();
    let witness = std::env::var_os("OSAGE_POSE_REFERENCE_CORPUS").map(std::path::PathBuf::from);
    if let Some(directory) = &witness {
        fs::create_dir_all(directory).unwrap();
    }
    let mut regions = Vec::new();
    let mut logs = Vec::new();
    for label in ["A", "B"] {
        let log = site.clock.with_file_name(format!("region-{label}.log"));
        let (mut region, addr) = launch_configured(&site, label, scoped, |cmd| {
            let file = fs::File::create(&log).unwrap();
            cmd.env(
                "RUST_LOG",
                if witness.is_some() {
                    "osage_server::shared_tick=debug,osage_state_selection=trace"
                } else {
                    "osage_server::shared_tick=debug"
                },
            )
            .env("NO_COLOR", "1")
            .stdout(file.try_clone().unwrap())
            .stderr(file);
        });
        for i in 0..=players / 2 {
            let observer = i == players / 2;
            let compact = encoding == "all" || (encoding == "mixed" && (i % 2 == usize::from(label == "B")));
            let project = projection == "all" || (projection == "mixed" && i % 2 == usize::from(label == "B"));
            let peer = Peer::connect_reader(
                &mut region,
                addr,
                if observer { Role::Observer } else { Role::Player },
                &format!("load-{label}-{i}"),
                compact,
                project,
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
            warm &= frame(peer, site.tick, visible(*observer), None).await;
        }
    }
    assert!(warm, "complete regional admission");
    let initial = commands(axis, 1, 24, turns);
    let mut ids = BTreeSet::new();
    for (peer, observer, _) in &mut sockets {
        if !*observer {
            let id = peer.actor(&peer.identity);
            assert!(ids.insert(id), "one body per authenticated player");
            assert_eq!(score(peer, id).times_tagged, 0);
            peer.steps(id, 1, &initial).await;
        }
    }
    assert_eq!(ids.len(), players);
    let first = site.tick + 1;
    // Two substeps per released tick. Refill while four ticks of inputs remain.
    let mut next_step = 25;
    let capture = std::env::var_os("OSAGE_CODEC_CORPUS").map(std::path::PathBuf::from);
    let capture_state = std::env::var_os("OSAGE_POSE_STATE_CORPUS").map(std::path::PathBuf::from);
    if let Some(directory) = &capture_state {
        assert!(capture.is_some(), "pair the state corpus with OSAGE_CODEC_CORPUS");
        fs::create_dir_all(directory).unwrap();
    }
    if let Some(directory) = &capture {
        assert_eq!(encoding, "off", "capture an absolute source stream");
        fs::create_dir_all(directory).unwrap();
    }
    let mut samples: Vec<_> = sockets
        .iter()
        .map(|(peer, observer, _)| {
            SocketSample::new(
                first,
                (!*observer).then(|| peer.actor(&peer.identity)),
                capture.is_some(),
                capture_state.is_some(),
            )
        })
        .collect();
    for t in 0..TICKS {
        if t > 0 && t % 8 == 0 {
            let next = commands(axis, next_step, 16, turns);
            for (peer, observer, _) in &mut sockets {
                if !*observer {
                    peer.queue_steps(peer.actor(&peer.identity), next_step, &next).await;
                }
            }
            next_step += 16;
        }
        site.release();
        for ((peer, observer, _), row) in sockets.iter_mut().zip(&mut samples) {
            row.rows[t as usize].complete = frame(peer, site.tick, visible(*observer), Some(row)).await;
        }
    }
    // Release a further update to flush final timing/pose messages out of the measured interval.
    site.release();
    for ((peer, observer, _), sample) in sockets.iter_mut().zip(&mut samples) {
        frame(peer, site.tick, visible(*observer), Some(sample)).await;
        if !*observer {
            peer.at(site.tick).await;
            let id = peer.actor(&peer.identity);
            let (walk, transform) = peer.pose(id);
            assert!(walk.applied >= 2 * TICKS, "each participant's numbered inputs were executed");
            let q = transform.rotation.unwrap();
            let expected = osage_server::world::bevy::math::Quat::from_rotation_y(heading(walk.applied, turns));
            assert_eq!([q.x, q.y, q.z, q.w], expected.to_array());
            assert_eq!(score(peer, id).times_tagged, 0);
        }
    }
    let reference_logs =
        witness.as_ref().map(|_| logs.iter().map(|p| fs::read_to_string(p).unwrap()).collect::<Vec<_>>());
    let per_socket: Vec<_> = sockets
        .iter()
        .zip(&samples)
        .enumerate().map(|(index, ((peer, observer, region), sample))| {
            let row = &sample.rows;
            assert_eq!(sample.attribution.reliable.sum(), row.iter().map(|t| t.reliable).sum::<u64>());
            assert_eq!(sample.attribution.state.sum(), row.iter().map(|t| t.state).sum::<u64>());
            let actor = sample.actor;
            if actor.is_some() {
                let expected: BTreeSet<_> = [1, 17, 33].map(|step| {
                    let q = osage_server::world::bevy::math::Quat::from_rotation_y(heading(step, turns));
                    q.to_array().map(f32::to_bits)
                }).into_iter().collect();
                assert_eq!(sample.rotations, expected, "each player received every scheduled heading on its movement channel");
            }
            let entities: std::collections::BTreeMap<_, _> = peer
                .world
                .entities()
                .map(|id| {
                    let kind = if peer.world.get::<proto::TagPlayer>(id, tag::PLAYER).is_some() {
                        "player"
                    } else if peer.world.get::<proto::TagGate>(id, tag::GATE).is_some() {
                        "gate"
                    } else if peer.world.get::<proto::World>(id, types::WORLD).is_some() {
                        "world"
                    } else {
                        "scene"
                    };
                    (id, kind)
                })
                .collect();
            let compact = !peer.session.welcome().suffix_components.is_empty();
            assert_eq!(sample.deltas > 0, compact, "wire matches this session's negotiation");
            let mut result = json!({
                "projected_mirrors":peer.session.welcome().projected_transform_source!=0,"projected_source_id":peer.session.welcome().projected_transform_source,"compact":compact,"suffix_messages":sample.deltas,"controlled_actor": actor, "received_quaternion_bits": sample.rotations, "entities": entities, "wire_breakdown": sample.attribution,
                "region": region, "session_id":peer.session.welcome().session_id,
                "role": if *observer { "observer" } else { "player" },
                "expected_visible_players": visible(*observer),
                "complete_frames": row.iter().filter(|t| t.complete).count(),
                "reliable_bytes": distribution(row.iter().map(|t| t.reliable).collect()),
                "display_change_bytes": distribution(row.iter().map(|t| t.display).collect()),
                "state_bytes": distribution(row.iter().map(|t| t.state).collect()),
            });
            if let Some(dir) = &capture {
                let scope = if scoped { "scoped" } else { "public" };
                let file = format!("{scope}-{players}-{region}-{index}.pb");
                assert!(row.iter().all(|t| t.complete));
                if let (Some(directory),Some(logs))=(&witness,&reference_logs) {
                    let log=&logs[usize::from(*region=="B")];
                    result["reference_state"]=reference_state(log,peer.session.welcome().session_id,first,&directory.join(format!("before-{file}")));
                }
                let mut output = fs::File::create_new(dir.join(&file)).unwrap();
                std::io::Write::write_all(&mut output, sample.corpus.as_ref().unwrap()).unwrap();
                if let Some(directory) = &capture_state {
                    let state_file = format!("state-{file}");
                    let mut output = fs::File::create_new(directory.join(&state_file)).unwrap();
                    std::io::Write::write_all(&mut output, sample.state_corpus.as_ref().unwrap()).unwrap();
                    result["state_corpus"] = json!({
                        "file": state_file, "transform":peer.world.types().id(osage_sdk::types::TRANSFORM).unwrap(),
                        "walk_pose":peer.world.types().id(types::WALK_POSE).unwrap()
                    });
                }
                result["corpus"] = json!({
                    "file": file,
                    "display": peer.world.types().id(DISPLAY).unwrap(),
                    "seed_messages": sample.seed_messages,
                });
            }
            result
        })
        .collect();
    let per_tick = |f: fn(&Traffic) -> u64| {
        distribution((0..TICKS as usize).map(|t| samples.iter().map(|s| f(&s.rows[t])).sum()).collect())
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
#[ignore = "explicit two-server, six-cell sporting load measurement"]
async fn sdk_player_density_and_replication_cost() {
    let turns = match std::env::var("OSAGE_REGIONAL_LOAD_TURNS").as_deref() {
        Err(std::env::VarError::NotPresent) | Ok("0") => false,
        Ok("1") => true,
        _ => panic!("OSAGE_REGIONAL_LOAD_TURNS must be 0 or 1"),
    };
    let encoding = std::env::var("OSAGE_REGIONAL_LOAD_SUFFIX").unwrap_or_else(|_| "off".into());
    assert!(matches!(encoding.as_str(), "all" | "off" | "mixed"));
    let projection = std::env::var("OSAGE_REGIONAL_LOAD_PROJECT").unwrap_or_else(|_| "off".into());
    assert!(matches!(projection.as_str(), "all" | "mixed" | "off"));
    let mut cells = Vec::new();
    for scoped in [false, true] {
        for players in [2, 8, 16] {
            let cell = population(scoped, players, turns, &encoding, &projection).await;
            eprintln!(
                "{} · {} players: {} reliable B/tick",
                cell["scope"], players, cell["all_reliable_bytes_per_tick"]["mean"]
            );
            cells.push(cell);
        }
    }
    let report = json!({"version":3,"projection":projection,"suffix_encoding":encoding,"turn_every_eight_ticks":turns,"transport":"WebSocket loopback; received protobuf envelope bytes","cells":cells});
    if let Some(path) = std::env::var_os("OSAGE_REGIONAL_LOAD_REPORT") {
        fs::write(path, serde_json::to_vec_pretty(&report).unwrap()).unwrap();
    } else {
        println!("{report}");
    }
}
