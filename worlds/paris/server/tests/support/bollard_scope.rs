// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

use super::*;
use crate::bollard::{request, with_bollard};
use osage_world_paris::bollard::TYPE;
use prost::Message as _;

#[derive(Debug, PartialEq)]
enum Event {
    Enter(proto::BollardState),
    Change(proto::BollardState),
    Leave,
}

async fn observe(peer: &mut Peer, tick: u64, target: u64, events: &mut Vec<Event>) {
    let ty = peer.world.types().id(TYPE).unwrap();
    timeout(Duration::from_secs(12), async {
        while peer.world.tick() < tick {
            let packet = peer.session.next_message().await.unwrap().unwrap();
            match &packet.message {
                Some(server_message::Message::EntityLeave(leave)) if leave.entity == target => {
                    assert_eq!(leave.reason(), osage_sdk::v0::LeaveReason::OutOfScope);
                    events.push(Event::Leave);
                }
                Some(server_message::Message::EntityEnter(enter)) if enter.entity == target => {
                    let value = enter.components.iter().find(|c| c.r#type == ty).expect("complete furniture snapshot");
                    events.push(Event::Enter(proto::BollardState::decode(value.value.as_slice()).unwrap()));
                }
                Some(server_message::Message::ComponentChanged(change)) if change.entity == target => {
                    if let Some(c) = &change.component
                        && c.r#type == ty
                    {
                        assert!(!change.removed);
                        events.push(Event::Change(proto::BollardState::decode(c.value.as_slice()).unwrap()));
                    }
                }
                _ => (),
            }
            peer.world.apply(&packet);
        }
    })
    .await
    .expect("both SDK replicas must finish the released ticks");
}

fn xz(peer: &Peer, id: u64) -> [f32; 2] {
    let p = peer.world.get::<components::Transform>(id, core::TRANSFORM).unwrap().translation.unwrap();
    [p.x, p.z]
}
fn distance(a: [f32; 2], b: [f32; 2]) -> f32 {
    (a[0] - b[0]).hypot(a[1] - b[1])
}

// Complete the cooked Grenelle itinerary; when explicitly requested, also cross the
// upgraded bridge grid to the returning probe's certified geospatial checkpoint.
fn excursions(path: Option<&Path>, start: [f32; 2]) -> Vec<Vec<[f32; 2]>> {
    let Some(p) = path else {
        return vec![vec![[start[0] + 70., start[1]]]];
    };
    let manifest: serde_json::Value = serde_json::from_slice(&fs::read(p).unwrap()).unwrap();
    let object = |role: &str| -> serde_json::Value {
        let record = &manifest["files"][role];
        let bytes = fs::read(p.parent().unwrap().parent().unwrap().join(record["path"].as_str().unwrap())).unwrap();
        assert_eq!(crate::digest_hex(&bytes), record["sha256"].as_str().unwrap());
        serde_json::from_slice(&bytes).unwrap()
    };
    let cooked = object("route");
    let point = |v: &serde_json::Value| [v[0].as_f64().unwrap() as f32, v[1].as_f64().unwrap() as f32];
    let stations: Vec<_> = cooked["route"].as_array().unwrap().iter().map(|s| point(&s["xz"])).collect();
    assert!(stations.len() >= 2);
    let mut result = vec![stations.clone()];
    if manifest["files"].get("courtyard").is_some() {
        let courtyard = object("courtyard");
        assert_eq!(courtyard["version"], 1);
        assert_eq!(courtyard["support_id"], "courtyard-floor");
        let approach: Vec<_> = courtyard["route_xz"].as_array().unwrap().iter().map(point).collect();
        assert!(approach.len() >= 2);
        assert_eq!(approach.last(), Some(&point(&courtyard["arrival_xz"])));
        let branch = stations
            .iter()
            .position(|&s| distance(s, approach[0]) < 0.01)
            .expect("courtyard route starts on the cooked Grenelle walk");
        let mut itinerary = stations[..branch].to_vec();
        itinerary.extend(approach);
        result.push(itinerary);
    }
    if std::env::var_os("OSAGE_BOLLARD_CROSS_PASSY").is_some() {
        let dir = point(&cooked["bridge_direction_xz"]);
        assert!((dir[0].hypot(dir[1]) - 1.).abs() < 0.0001);
        let origin = stations[0];
        result.push(vec![origin, [origin[0] - 200. * dir[0], origin[1] - 200. * dir[1]]]);
    }
    result
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn bollard_leaves_interest_and_returns_detached_on_the_original_player_socket() {
    let actual = std::env::var_os("OSAGE_BOLLARD_TEST_MANIFEST").map(PathBuf::from);
    let mut site = Trial::with_manifest(|root| actual.clone().unwrap_or_else(|| with_bollard(root, [-1., 0., 1.])));
    let store = site._directory.path().join("bollard");
    let opts = |cmd: &mut Command| {
        cmd.arg("--visit-spatial-interest").arg("--visit-bollard-store").arg(&store);
    };
    let (mut server, mut traveler, address) = site.start_with(None, "scoped-bollard", opts).await;
    // A second player has a real, stationary interest anchor. A role-only observer
    // with no spatial anchor would not exercise nearby subscription at the bollard.
    let mut witness = Peer::connect(&mut server, address, Role::Player, "scoped-witness").await;
    site.release_through(site.tick + 2);
    traveler.at(site.tick).await;
    let actor = traveler.actor(&traveler.identity);
    let target =
        traveler.world.entities().find(|&id| traveler.world.get::<proto::BollardState>(id, TYPE).is_some()).unwrap();
    let anchored = traveler.world.get::<proto::BollardState>(target, TYPE).unwrap();
    assert!(!anchored.detached && anchored.revision == 0);
    let detached = proto::BollardState { revision: 1, detached: true, ..anchored.clone() };
    let mut observed = Vec::new();
    observe(&mut witness, site.tick, target, &mut observed).await;
    let resident = witness.actor(&witness.identity);
    let witness_position = xz(&witness, resident);
    let post = xz(&witness, target);
    assert!(distance(witness_position, post) < 3.);
    assert!(actor != resident && resident != target && actor != target);
    assert_ne!(witness.session.welcome().session_id, traveler.session.welcome().session_id);
    let win = request(target, 1, 0);
    traveler.session.send(client_message::Message::ActionRequest(win.clone())).await.unwrap();
    traveler.ingress_barrier().await;
    site.release_through(site.tick + 2);
    let mut traveled = vec![];
    tokio::join!(
        observe(&mut traveler, site.tick, target, &mut traveled),
        observe(&mut witness, site.tick, target, &mut observed)
    );
    assert_eq!(observed, [Event::Enter(anchored.clone()), Event::Change(detached.clone())]);
    assert_eq!(traveled, [Event::Change(detached.clone())]);
    let committed = fs::read(&store).unwrap();
    let start = xz(&traveler, actor);
    let legs = excursions(actual.as_deref(), start);
    let mut seq = 1;
    let mut pos = start;
    let mut walked = 0.;
    let mut turns = vec![];
    for outward in &legs {
        let turn = *outward.last().unwrap();
        let goals = outward.iter().copied().chain(outward.iter().copied().rev().skip(1)).chain([start]);
        for (index, goal) in goals.enumerate() {
            let first = seq;
            while distance(goal, pos) > 0.03 {
                let dx = goal[0] - pos[0];
                let dz = goal[1] - pos[1];
                let d = dx.hypot(dz);
                const STEP: f32 = osage_world_paris::walk::RUN / 60.;
                let n = ((d / (2. * STEP)).ceil() as usize).clamp(1, 12) * 2;
                let amplitude = (d / (STEP * n as f32)).min(1.);
                let input = proto::Stroll {
                    right: dx / d * amplitude,
                    forward: -dz / d * amplitude,
                    run: true,
                    ..Default::default()
                };
                assert!(seq - first < 12_000, "blocked approaching {goal:?} from {pos:?}");
                traveler.steps(actor, seq, &vec![input; n]).await;
                seq += n as u64;
                site.release_through(site.tick + n as u64 / 2);
                tokio::join!(
                    observe(&mut traveler, site.tick, target, &mut traveled),
                    observe(&mut witness, site.tick, target, &mut observed)
                );
                let (p, _) = traveler.pose(actor);
                assert_eq!(p.applied, seq - 1);
                let next = [p.x, p.z];
                let moved = distance(next, pos);
                assert!(moved > 0.01, "blocked between {pos:?} and {goal:?} at {p:?}");
                walked += moved;
                pos = next;
                assert_eq!(witness.world.get::<proto::BollardState>(target, TYPE), Some(detached.clone()));
                assert!(distance(xz(&witness, resident), witness_position) < 0.01);
                assert_eq!(witness.actor(&witness.identity), resident);
            }
            if index + 1 == outward.len() {
                assert!(distance(pos, turn) <= 0.03);
                assert!(!traveler.world.entities().any(|id| id == target), "turn still subscribed to post at {turn:?}");
                assert!(
                    !witness.world.entities().any(|id| id == actor),
                    "traveler still in stationary view at {turn:?}"
                );
                turns.push(pos);
            }
        }
        assert!(distance(pos, start) <= 0.03 && distance(pos, post) < 3.);
        assert_eq!(traveler.world.get::<proto::BollardState>(target, TYPE), Some(detached.clone()));
        assert_eq!(witness.actor(&traveler.identity), actor);
    }
    let mut expected = vec![Event::Change(detached.clone())];
    for _ in &legs {
        expected.extend([Event::Leave, Event::Enter(detached.clone())]);
    }
    assert_eq!(traveled, expected);
    assert_eq!(observed, [Event::Enter(anchored), Event::Change(detached.clone())]);
    assert_eq!(fs::read(&store).unwrap(), committed);
    let socket = traveler.session.welcome().session_id;
    let stationary_socket = witness.session.welcome().session_id;
    let who = traveler.identity.clone();
    drop(traveler);
    drop(witness);
    drop(server);
    let (_restarted, mut returned, _) = site.start_with(None, "scoped-bollard", opts).await;
    site.release_through(site.tick + 2);
    returned.at(site.tick).await;
    assert_eq!(returned.identity, who);
    assert_eq!(returned.world.get::<proto::BollardState>(target, TYPE), Some(detached.clone()));
    returned.session.send(client_message::Message::ActionRequest(win)).await.unwrap();
    returned.ingress_barrier().await;
    site.release_through(site.tick + 2);
    let ack = crate::reply(&mut returned.session, 1).await;
    assert_eq!(ack.status(), ActionStatus::Ok);
    assert_eq!(proto::BollardState::decode(ack.result.as_slice()).unwrap(), detached);
    assert_eq!(fs::read(&store).unwrap(), committed);
    println!(
        "scoped SDK journey: traveler session={socket} actor={actor}, stationary session={stationary_socket} actor={resident}, post={target}, revision=1, sequences={}, steps_distance_m={walked:.3}, start={start:?} turns={turns:?} returned={pos:?}; witness saw only Enter(0), Change(1); original winner recovered after restart",
        seq - 1
    );
}
